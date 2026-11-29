-- Private account IDs authorize a conversation only through an actual order.
create function public.sn_order_chat_peers(actor uuid, other uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select actor is distinct from other and (
    exists(select 1
      from public.sn_driver_dispatch d
      left join public.vendors v on v.id=d.payload#>>'{vendor,id}'
      where d.state in ('accepted','paid','done')
        and actor in (d.buyer,d.driver,v.owner_id) and other in (d.buyer,d.driver,v.owner_id))
    or exists(select 1
      from public.orders o left join public.vendors v on v.id=o.vendor_id
      where actor in (o.customer_id,o.driver_id,v.owner_id)
        and other in (o.customer_id,o.driver_id,v.owner_id)));
$$;
revoke all on function public.sn_order_chat_peers(uuid,uuid) from public,anon,authenticated;

create or replace function public.sn_profile_chat(data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); peer uuid; rows jsonb; unread bigint; can_send boolean;
begin
 if me is null then raise insufficient_privilege; end if;
 if data->>'kind'='chat-list' then
   return jsonb_build_object('ok',true,'threads',(select coalesce(jsonb_agg(to_jsonb(t) order by recent desc),'[]') from (
     select case when d.sender=me then d.recipient else d.sender end as peer,
       coalesce(nullif(u.raw_user_meta_data->>'full_name',''),'SpaceNet user') as name,
       max(d.created_at) as recent,count(*) filter(where d.recipient=me and d.read_at is null) as unread
     from public.sn_direct_messages d join auth.users u on u.id=case when d.sender=me then d.recipient else d.sender end
     where d.sender=me or d.recipient=me group by 1,2) t));
 end if;
 if data->>'vendor' is not null then
   select owner_id into peer from public.vendors where id=data->>'vendor' and is_active;
 elsif data->>'peer' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
   select id into peer from auth.users where id=(data->>'peer')::uuid;
 end if;
 if peer is null or peer=me then return jsonb_build_object('ok',true,'linked',false); end if;
 can_send:=data->>'vendor' is not null or public.sn_order_chat_peers(me,peer);
 if not can_send and (data->>'kind'='chat-send' or not exists(
   select 1 from public.sn_direct_messages d where (d.sender,d.recipient) in ((me,peer),(peer,me)))) then
   return jsonb_build_object('ok',true,'linked',false);
 end if;
 if data->>'kind'='chat-send' then
   if length(btrim(coalesce(data->>'text',''))) not between 1 and 1000 then raise invalid_parameter_value; end if;
   insert into public.sn_direct_messages(sender,recipient,body) values(me,peer,btrim(data->>'text'));
 end if;
 select count(*) into unread from public.sn_direct_messages where sender=peer and recipient=me and read_at is null;
 if data->>'kind'<>'chat-count' then
   select coalesce(jsonb_agg(to_jsonb(t) order by created_at,id),'[]') into rows from (
     select id,body,created_at,sender=me as outgoing from public.sn_direct_messages
     where ((sender=peer and recipient=me) or (sender=me and recipient=peer))
     and (data->>'before_time' is null or (created_at,id)<((data->>'before_time')::timestamptz,(data->>'before_id')::uuid))
     order by created_at desc,id desc limit 50) t;
   update public.sn_direct_messages set read_at=now() where sender=peer and recipient=me and read_at is null
   and id in (select (v->>'id')::uuid from jsonb_array_elements(rows) v);
 end if;
 return jsonb_build_object('ok',true,'linked',true,'unread',unread,'rows',rows);
end $$;
revoke all on function public.sn_profile_chat(jsonb) from public,anon;
grant execute on function public.sn_profile_chat(jsonb) to authenticated;

-- Apply the same restrictions to the older notifications writer.
create or replace function public.sn_notifications(data jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); admin boolean; who uuid; team text; updates integer;
begin
 if actor is null then raise insufficient_privilege; end if;
 select coalesce(raw_app_meta_data->>'role' in ('admin','super_admin','owner'),false)
 or coalesce((raw_app_meta_data->'roles') ?| array['admin','super_admin','owner'],false)
 or (email_confirmed_at is not null and lower(email)='notisastranov@gmail.com') into admin from auth.users where id=actor;
 if data->>'kind'='message' then
   team:=data->>'team';
   if team is not null then
     if not coalesce(admin,false) or team not in ('ambassador','admin','owner') then raise insufficient_privilege; end if;
   else
     if data->>'vendor' is not null then
       select owner_id into who from public.vendors where id=data->>'vendor' and is_active;
     else
       who:=(data->>'recipient')::uuid;
       if not public.sn_order_chat_peers(actor,who) then raise insufficient_privilege; end if;
     end if;
     if who is null or who=actor then raise insufficient_privilege; end if;
   end if;
   insert into public.sn_direct_messages(sender,recipient,body)
   select actor,id,btrim(data->>'text') from auth.users where id=who or
    (team is not null and (raw_app_meta_data->>'role'=team or (raw_app_meta_data->'roles') ? team
    or team='admin' and (raw_app_meta_data->>'role'='super_admin' or (raw_app_meta_data->'roles') ? 'super_admin')
    or team='owner' and lower(email)='notisastranov@gmail.com' and email_confirmed_at is not null));
   get diagnostics updates=row_count;
   if updates=0 then raise exception 'Recipient unavailable'; end if;
   return '{"ok":true}';
 elsif data->>'kind'='message-read' then
   update public.sn_direct_messages set read_at=now() where id=(data->>'id')::uuid and recipient=actor;
 elsif data->>'kind'='order-status' then
   if data->>'status' not in ('accepted','declined') then raise exception 'Invalid status'; end if;
   update public.orders o set status=case when o.delivery_deadline<=now() then 'spoiled' else data->>'status' end
   from public.vendors v where o.id=(data->>'id')::uuid and o.vendor_id=v.id and o.status='pending'
   and o.channel='listing_request' and (v.owner_id=actor or admin);
   if not found then raise insufficient_privilege; end if;
 end if;
 return jsonb_build_object('ok',true,'messages',(select coalesce(jsonb_agg(to_jsonb(m)),'[]') from
  (select d.id,d.sender,d.body,d.created_at,coalesce(nullif(u.raw_user_meta_data->>'full_name',''),'SpaceNet user') as name
   from public.sn_direct_messages d join auth.users u on u.id=d.sender where recipient=actor and read_at is null order by d.created_at desc limit 50) m),
  'thread',(select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc),'[]') from
   (select id,body,created_at,sender=actor as outgoing from public.sn_direct_messages
    where (sender=actor and recipient=(select owner_id from public.vendors where id=data->>'vendor')) or
    (recipient=actor and sender=(select owner_id from public.vendors where id=data->>'vendor'))
    or (sender=actor and recipient::text=data->>'peer') or (recipient=actor and sender::text=data->>'peer')
    order by created_at desc limit 40) t),
  'counts',(select coalesce(jsonb_object_agg(vendor_id,n),'{}') from
   (select o.vendor_id,count(*) n from public.orders o join public.vendors v on v.id=o.vendor_id where (admin or v.owner_id=actor)
    and o.status='pending' group by o.vendor_id) c),
  'pending',(select coalesce(jsonb_agg(to_jsonb(p)),'[]') from
   (select o.id,o.created_at,o.items,o.channel,o.delivery_deadline from public.orders o join public.vendors v on v.id=o.vendor_id
   where o.vendor_id=data->>'vendor' and o.status='pending' and (admin or v.owner_id=actor) order by o.created_at desc limit 100) p));
end;
$$;
revoke all on function public.sn_notifications(jsonb) from public,anon;
grant execute on function public.sn_notifications(jsonb) to authenticated;
