-- The public map is for listings. Private locations are returned with a delivery context.
drop policy if exists sn_listings_read on public.sn_listings;
create policy sn_listings_read on public.sn_listings for select using (kind not in ('driver','drop','job','peer'));
drop policy if exists sn_listings_insert on public.sn_listings;
create policy sn_listings_insert on public.sn_listings for insert with check (kind not in ('driver','drop','job','peer'));
drop policy if exists sn_listings_update on public.sn_listings;
create policy sn_listings_update on public.sn_listings for update
using (kind not in ('driver','drop','job','peer')) with check (kind not in ('driver','drop','job','peer'));

create function public.sn_map_admin(account uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from auth.users u where u.id=account and (
   (u.email_confirmed_at is not null and lower(u.email)='notisastranov@gmail.com')
   or u.raw_app_meta_data->>'role' in ('admin','super_admin','owner')
   or u.raw_app_meta_data->'roles' ?| array['admin','super_admin','owner']));
$$;

create function public.sn_driver_approved(account uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from auth.users u where u.id=account and (
   (u.email_confirmed_at is not null and lower(u.email)='notisastranov@gmail.com') or (
   coalesce(u.raw_app_meta_data#>>'{role_switches,driver}','true')<>'false'
   and (u.raw_app_meta_data->>'role' in ('driver','delivery_driver')
   or u.raw_app_meta_data->'roles' ?| array['driver','delivery_driver']))));
$$;

create index sn_map_dispatch_vendor on public.sn_driver_dispatch ((payload#>>'{vendor,id}'));
create function public.sn_map_orders(viewer uuid) returns table(
 id uuid, state text, created timestamptz, picked_up_at timestamptz, mine boolean, vendor jsonb, drop jsonb,
 driver jsonb, vendor_account uuid, buyer_account uuid, driver_account uuid, buyer_name text, driver_name text
) language sql volatile security definer set search_path='' as $$
 select d.id,d.state,d.created,d.picked_up_at,d.buyer=viewer,d.payload->'vendor',
   case when d.buyer=viewer or (d.driver=viewer or v.owner_id=viewer) and d.state in ('accepted','paid','done') or public.sn_map_admin(viewer)
     then d.payload->'drop' end,
   case when d.state in ('accepted','paid') and p.seen>now()-interval '30 seconds'
     then jsonb_build_object('lat',p.lat,'lng',p.lng) end,
   v.owner_id,
   case when d.driver=viewer and d.state in ('accepted','paid','done') or v.owner_id=viewer or public.sn_map_admin(viewer) then d.buyer end,
   case when d.state in ('accepted','paid','done') then d.driver end,
   case when d.driver=viewer and d.state in ('accepted','paid','done') or v.owner_id=viewer or public.sn_map_admin(viewer)
     then left(b.raw_user_meta_data->>'full_name',100) end,
   case when d.state in ('accepted','paid','done') then left(dr.raw_user_meta_data->>'full_name',100) end
 from public.sn_driver_dispatch d
 left join public.vendors v on v.id=d.payload#>>'{vendor,id}'
 left join public.sn_driver_presence p on p.account=d.driver
 left join auth.users b on b.id=d.buyer
 left join auth.users dr on dr.id=d.driver
 where viewer is not null and (
   d.buyer=viewer or v.owner_id=viewer
   or d.driver=viewer and d.state in ('accepted','paid','done')
   or public.sn_map_admin(viewer))
$$;

alter function public.sn_dispatch(text,jsonb) rename to sn_dispatch_before_map_workspace;
revoke all on function public.sn_dispatch_before_map_workspace(text,jsonb) from public,anon,authenticated;
create function public.sn_dispatch(action text,details jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); result jsonb; approved boolean;
begin
 if me is null then raise insufficient_privilege; end if;
 approved:=public.sn_driver_approved(me);
 if not approved and action='presence' and details->>'active'='true' then
   return jsonb_build_object('error','driver_approval_required');
 end if;
 if not approved and action='create' then details:=details-'driver_position'; end if;
 result:=public.sn_dispatch_before_map_workspace(action,details);
 if result ? 'error' then return result; end if;
 return result || jsonb_build_object('tracking',(select coalesce(jsonb_agg(to_jsonb(t) order by t.created desc),'[]') from (
  select * from public.sn_map_orders(me) x where x.state in ('waiting','offered','accepted','paid','pickup') or x.created>now()-interval '1 day'
  order by (x.mine or x.driver_account=me or x.vendor_account=me) desc nulls last, x.created desc limit 50
 ) t));
end $$;
update public.sn_driver_presence set seen='-infinity'
where not public.sn_driver_approved(account) and seen > '-infinity'::timestamptz;
update public.sn_driver_dispatch set driver=null,state='waiting'
where state='offered' and not public.sn_driver_approved(driver);
revoke all on function public.sn_map_admin(uuid),public.sn_driver_approved(uuid),public.sn_map_orders(uuid),public.sn_dispatch(text,jsonb) from public,anon,authenticated;
grant execute on function public.sn_dispatch(text,jsonb) to authenticated;

create table public.sn_role_requests (
 account uuid not null references auth.users(id) on delete cascade,
 role text not null check (role in ('driver','ambassador','support')),
 applicant text not null,
 contact text not null,
 details text not null,
 state text not null default 'requested' check (state in ('requested','approved')),
 signed_reference text,
 created_at timestamptz not null default now(),
 approved_at timestamptz,
 approved_by uuid references auth.users(id),
 primary key(account,role)
);
create table public.sn_map_corrections (
 id uuid primary key default gen_random_uuid(),
 vendor_ref text not null,
 account uuid not null references auth.users(id),
 patch jsonb not null,
 created_at timestamptz not null default now(),
 approved_at timestamptz,
 approved_by uuid references auth.users(id)
);
create table public.sn_support_cases (
 id uuid primary key default gen_random_uuid(),
 requester uuid not null references auth.users(id) on delete cascade,
 agent uuid references auth.users(id) on delete set null,
 subject text not null check(length(subject) between 5 and 100),
 body text not null check(length(body) between 10 and 1000),
 state text not null default 'open' check(state in ('open','assigned','closed')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index on public.sn_support_cases(state,created_at);
alter table public.sn_support_cases enable row level security;
revoke all on public.sn_support_cases from public,anon,authenticated;
create table public.sn_map_voice (
 id uuid primary key default gen_random_uuid(),
 sender uuid not null references auth.users(id),
 recipient uuid not null references auth.users(id),
 media text not null,
 created_at timestamptz not null default now()
);
create table public.sn_map_calls (
 id uuid primary key default gen_random_uuid(),
 sender uuid not null references auth.users(id),
 recipient uuid not null references auth.users(id),
 mode text not null check (mode in ('voice','video')),
 state text not null default 'ringing' check (state in ('ringing','connecting','connected','declined','ended','failed','missed')),
 offer text,
 answer text,
 created_at timestamptz not null default now(),
 connected_at timestamptz,
 ended_at timestamptz
);
create index on public.sn_map_voice (recipient,sender,created_at desc);
create index on public.sn_map_calls (recipient,sender,created_at desc);
create index on public.sn_map_calls (sender,created_at desc);
create index on public.sn_map_corrections (vendor_ref) where approved_at is null;
alter table public.sn_role_requests enable row level security;
alter table public.sn_map_corrections enable row level security;
alter table public.sn_map_voice enable row level security;
alter table public.sn_map_calls enable row level security;
revoke all on public.sn_role_requests,public.sn_map_corrections,public.sn_map_voice,public.sn_map_calls from public,anon,authenticated;

create function public.sn_map_apply_correction(ref text, patch jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
 update public.vendors set name=patch->>'name', lat=(patch->>'lat')::float8,lng=(patch->>'lng')::float8,
   category=coalesce(nullif(patch->>'category',''),category),
   address=coalesce(address,'{}') || jsonb_strip_nulls(jsonb_build_object('phone',patch->>'phone','website',patch->>'website',
     'email',patch->>'email','street',patch->>'street')),
   tags=coalesce(tags,'{}') || jsonb_strip_nulls(jsonb_build_object('opening_hours',patch->>'hours','map_corrected',true)),updated_at=now()
 where id=ref or osm_id=ref;
 if found then return; end if;
 insert into public.vendors(id,osm_id,name,lat,lng,category,address,tags)
 values(ref,case when ref ~ '^osm_([wr]_)?[0-9]+$' then ref end,patch->>'name',
   (patch->>'lat')::float8,(patch->>'lng')::float8,coalesce(nullif(patch->>'category',''),'shop'),
   jsonb_build_object('phone',patch->>'phone','website',patch->>'website','email',patch->>'email','street',patch->>'street'),
   jsonb_build_object('opening_hours',patch->>'hours','map_corrected',true));
end $$;
revoke all on function public.sn_map_apply_correction(text,jsonb) from public,anon,authenticated;

create function public.sn_map_workspace(data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 me uuid:=auth.uid(); action text:=data->>'kind'; is_admin boolean; peer uuid; founder uuid;
 ref text:=data->>'vendor'; role_name text:=data->>'role'; patch jsonb:=data->'patch'; rows jsonb; item jsonb;
 uid uuid; support_case public.sn_support_cases%rowtype; has_support boolean; call_row public.sn_map_calls%rowtype; correction public.sn_map_corrections%rowtype;
 recipient_allowed boolean; cursor_time timestamptz; cursor_id uuid;
begin
 if me is null then raise insufficient_privilege; end if;
 is_admin:=public.sn_map_admin(me);
 select id into founder from auth.users where email_confirmed_at is not null and lower(email)='notisastranov@gmail.com' limit 1;

 if action in ('map-support-list','map-support-claim','map-support-close','map-support-request') then
   select is_admin or coalesce(raw_app_meta_data#>>'{role_switches,support}','true')<>'false' and
     (raw_app_meta_data->>'role'='support' or raw_app_meta_data->'roles' ? 'support')
   into has_support from auth.users where id=me;
   if action='map-support-request' then
     insert into public.sn_support_cases(requester,subject,body)
     values(me,btrim(data->>'subject'),btrim(data->>'body')) returning * into support_case;
   elsif action='map-support-claim' then
     if not coalesce(has_support,false) then raise insufficient_privilege; end if;
     update public.sn_support_cases set agent=me,state='assigned',updated_at=now()
     where id=(data->>'id')::uuid and state='open' and requester<>me returning * into support_case;
     if not found then return jsonb_build_object('ok',false); end if;
     insert into public.sn_direct_messages(sender,recipient,body)
     values(support_case.requester,me,left('Support request · '||support_case.subject||': '||support_case.body,1000));
   elsif action='map-support-close' then
     update public.sn_support_cases set state='closed',updated_at=now()
     where id=(data->>'id')::uuid and state<>'closed' and (me in (requester,agent) or is_admin) returning * into support_case;
     if not found then return jsonb_build_object('ok',false); end if;
   end if;
   return jsonb_build_object('ok',true,'staff',coalesce(has_support,false),'cases',(select coalesce(jsonb_agg(to_jsonb(c) order by c.created_at desc),'[]') from (
     select id,requester,agent,subject,body,state,created_at,updated_at from public.sn_support_cases
     where requester=me or agent=me or is_admin or (has_support and state='open')
     order by created_at desc limit 60) c));
 end if;

 if action='map-role-list' then
   return jsonb_build_object('ok',true,'founder',founder,'roles',(select coalesce(jsonb_agg(to_jsonb(r)),'[]')
     from public.sn_role_requests r where r.account=me),'owner',is_admin,'vendor',(
     select id from public.vendors where owner_id=me and is_active order by created_at limit 1));
 elsif action='map-role-request' then
   if role_name not in ('driver','ambassador','support') or founder is null or founder=me
     or length(btrim(coalesce(data->>'name',''))) not between 2 and 120
     or length(btrim(coalesce(data->>'contact',''))) not between 5 and 200
     or length(btrim(coalesce(data->>'details',''))) not between 10 and 1200 then raise invalid_parameter_value; end if;
   insert into public.sn_role_requests(account,role,applicant,contact,details)
   values(me,role_name,btrim(data->>'name'),btrim(data->>'contact'),btrim(data->>'details')) on conflict do nothing;
   if found then
     insert into public.sn_direct_messages(sender,recipient,body)
     values(me,founder,left('I am requesting a '||case when role_name='driver' then 'delivery driver' else role_name end||
       ' service contract. '||btrim(data->>'name')||' · '||btrim(data->>'contact')||' · '||btrim(data->>'details'),1000));
   end if;
   return jsonb_build_object('ok',true,'peer',founder);
 elsif action='map-role-approve' then
   if me is distinct from founder then raise insufficient_privilege; end if;
   if role_name not in ('driver','ambassador','support') or length(btrim(coalesce(data->>'reference',''))) not between 6 and 200
     then raise invalid_parameter_value; end if;
   uid:=(data->>'account')::uuid;
   update public.sn_role_requests set state='approved',approved_at=now(),approved_by=me,signed_reference=btrim(data->>'reference')
   where account=uid and role=role_name and state='requested';
   if not found then return jsonb_build_object('ok',false); end if;
   perform public.sn_owner_roles(jsonb_build_object('kind','owner-role-set','account',uid,'role',role_name,'enabled',true));
   insert into public.sn_direct_messages(sender,recipient,body) values(me,uid,'Your '||role_name||' agreement has been verified. You can now use this role.');
   return jsonb_build_object('ok',true);
 elsif action='map-admin-activity' then
   if not is_admin then raise insufficient_privilege; end if;
   return jsonb_build_object('ok',true,'canApprove',me=founder,'orders',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
     select * from public.sn_map_orders(me) where data->>'before' is null or (created,id)<((data->>'before')::timestamptz,(data->>'before_id')::uuid)
     order by created desc,id desc limit 30) x),
     'accounts',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
     select id,coalesce(raw_user_meta_data->>'full_name',email,'SpaceNet account') name,created_at,last_sign_in_at
     from auth.users where data->>'account_query' is null or concat_ws(' ',raw_user_meta_data->>'full_name',email,id::text)
       ilike '%'||left(data->>'account_query',100)||'%'
     order by last_sign_in_at desc nulls last limit 30) x),
     'support',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
     select id,subject,state,created_at from public.sn_support_cases order by created_at desc limit 30) x),
     'roles',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
     select * from public.sn_role_requests where state='requested' order by created_at limit 100) x),
     'corrections',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
     select * from public.sn_map_corrections where approved_at is null order by created_at limit 100) x));
 elsif action='map-vendor-save' then
   item:=data->'item';
   if length(btrim(coalesce(data->>'name',''))) not between 2 and 100
    or length(btrim(coalesce(data->>'category',''))) not between 2 and 60
    or not coalesce((data->>'lat')::float8 between -90 and 90 and (data->>'lng')::float8 between -180 and 180,false)
    or coalesce(data->>'phone','') !~ '^[+0-9 ()-]{7,35}$'
    or (coalesce(data->>'website','')<>'' and data->>'website' !~ '^https?://[^[:space:]]+$')
    or length(coalesce(data->>'website',''))>400
    or length(btrim(coalesce(item->>'name',''))) not between 1 and 80
    or length(coalesce(item->>'note',''))>300
    or length(coalesce(item->>'photo',''))>1000 or (coalesce(item->>'photo','')<>'' and item->>'photo' !~ '^https://[^[:space:]]+$')
    or coalesce(item->>'price','') !~ '^[0-9]{1,4}(\.[0-9]{1,2})?$' or (item->>'price')::numeric<0.01
    or jsonb_typeof(item->'days') is distinct from 'array' or jsonb_array_length(item->'days') not between 1 and 7
    or exists(select 1 from jsonb_array_elements(item->'days') day where day::text !~ '^[0-6]$')
    or coalesce(item->>'from','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or coalesce(item->>'until','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise invalid_parameter_value; end if;
   perform pg_advisory_xact_lock(hashtextextended(me::text,0));
   select id into ref from public.vendors where owner_id=me and is_active order by created_at limit 1;
   if ref is not null then return jsonb_build_object('ok',false,'error','vendor_exists','vendor',ref); end if;
   ref:='sn-vendor-'||gen_random_uuid();
   insert into public.vendors(id,owner_id,name,lat,lng,category,address,tags,items,is_active,delivery_enabled)
   values(ref,me,btrim(data->>'name'),(data->>'lat')::float8,(data->>'lng')::float8,btrim(data->>'category'),
   jsonb_build_object('phone',data->>'phone','website',data->>'website'),
   jsonb_build_object('source','spacenet','opening_hours',(item->>'from')||'–'||(item->>'until')),
   jsonb_build_array(jsonb_build_object('name',btrim(item->>'name'),'note',item->>'note','category',btrim(data->>'category'),
   'photo',item->>'photo','price',(item->>'price')::numeric,'days',item->'days','from',item->>'from','until',item->>'until')),true,true);
   return jsonb_build_object('ok',true,'vendor',ref);
 elsif action='map-vendor-location' then
   select jsonb_build_object('id',v.id,'name',v.name,'lat',v.lat,'lng',v.lng) into item
   from public.vendors v where v.id=ref and v.owner_id=me;
   if item is null then raise insufficient_privilege; end if;
   return jsonb_build_object('ok',true,'vendor',item);
 elsif action='map-correction' then
   if coalesce(ref,'') !~ '^[[:alnum:]_:-]{1,128}$' or jsonb_typeof(patch) is distinct from 'object'
    or length(btrim(coalesce(patch->>'name',''))) not between 1 and 100
    or not coalesce((patch->>'lat')::float8 between -90 and 90 and (patch->>'lng')::float8 between -180 and 180,false)
    or length(coalesce(patch->>'phone',''))>35 or length(coalesce(patch->>'website',''))>400
    or (coalesce(patch->>'website','')<>'' and patch->>'website' !~ '^https?://[^[:space:]]+$')
    or length(coalesce(patch->>'email',''))>200 or length(coalesce(patch->>'street',''))>250
    or length(coalesce(patch->>'hours',''))>200 or length(coalesce(patch->>'category',''))>60
    then raise invalid_parameter_value; end if;
   patch:=patch - array(select jsonb_object_keys(patch) except
     select unnest(array['name','lat','lng','category','phone','website','email','street','hours']));
   recipient_allowed:=is_admin or exists(select 1 from public.vendors where (id=ref or osm_id=ref) and owner_id=me);
   if recipient_allowed then perform public.sn_map_apply_correction(ref,patch); end if;
   insert into public.sn_map_corrections(vendor_ref,account,patch,approved_at,approved_by)
   values(ref,me,patch,case when recipient_allowed then now() end,case when recipient_allowed then me end);
   return jsonb_build_object('ok',true,'applied',recipient_allowed);
 elsif action='map-correction-approve' then
   select * into correction from public.sn_map_corrections where id=(data->>'id')::uuid and approved_at is null for update;
   if not found then return jsonb_build_object('ok',false); end if;
   if not (is_admin or exists(select 1 from public.vendors where (id=correction.vendor_ref or osm_id=correction.vendor_ref) and owner_id=me))
     then raise insufficient_privilege; end if;
   perform public.sn_map_apply_correction(correction.vendor_ref,correction.patch);
   update public.sn_map_corrections set approved_at=now(),approved_by=me where id=correction.id;
   return jsonb_build_object('ok',true);
 end if;

 if action='map-calls-incoming' then
   update public.sn_map_calls set state='missed',ended_at=now(),offer=null,answer=null
   where me in (sender,recipient) and state='ringing' and created_at<now()-interval '75 seconds';
   return jsonb_build_object('ok',true,'rows',(select coalesce(jsonb_agg(to_jsonb(c)),'[]') from (
     select m.id,m.sender,m.mode,m.created_at,coalesce(u.raw_user_meta_data->>'full_name','SpaceNet user') as name
     from public.sn_map_calls m join auth.users u on u.id=m.sender
     where m.recipient=me and m.state='ringing' order by m.created_at desc limit 8)c));
 end if;
 if action in ('map-call-status','map-call-answer','map-call-connect','map-call-end') then
   select * into call_row from public.sn_map_calls where id=(data->>'id')::uuid and me in (sender,recipient) for update;
   if not found then raise insufficient_privilege; end if;
   if call_row.state='ringing' and call_row.created_at<now()-interval '75 seconds' then
     update public.sn_map_calls set state='missed',ended_at=now(),offer=null,answer=null where id=call_row.id returning * into call_row;
   elsif call_row.state='connecting' and call_row.created_at<now()-interval '95 seconds' then
     update public.sn_map_calls set state='failed',ended_at=now(),offer=null,answer=null where id=call_row.id returning * into call_row;
   elsif action='map-call-answer' then
     if me<>call_row.recipient or call_row.state<>'ringing' or length(coalesce(data->>'sdp','')) not between 4 and 15000
       then raise invalid_parameter_value; end if;
     update public.sn_map_calls set answer=data->>'sdp',state='connecting' where id=call_row.id returning * into call_row;
   elsif action='map-call-connect' and call_row.state='connecting' then
     update public.sn_map_calls set state='connected',connected_at=now() where id=call_row.id returning * into call_row;
   elsif action='map-call-end' and call_row.state in ('ringing','connecting','connected') then
     update public.sn_map_calls set state=case when call_row.state='ringing' and me=call_row.recipient then 'declined'
       when data->>'failed'='true' and call_row.state<>'connected' then 'failed' else 'ended' end,
       ended_at=now(),offer=null,answer=null where id=call_row.id returning * into call_row;
   end if;
   return jsonb_build_object('ok',true,'call',to_jsonb(call_row));
 end if;
 if ref is not null then
   select owner_id into peer from public.vendors where id=ref;
 elsif data->>'peer' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
   select id into peer from auth.users where id=(data->>'peer')::uuid;
 end if;
 if peer is null or peer=me then return jsonb_build_object('ok',true,'linked',false); end if;
 recipient_allowed:=exists(select 1 from public.vendors where owner_id=peer and is_active)
   or exists(select 1 from public.sn_map_orders(me) o where peer in (o.vendor_account,o.buyer_account,o.driver_account))
   or exists(select 1 from public.sn_role_requests r where (r.account=me and peer=founder) or (r.account=peer and me=founder))
   or exists(select 1 from public.sn_support_cases sc where (sc.requester,sc.agent) in ((me,peer),(peer,me)))
   or exists(select 1 from public.sn_direct_messages d where (d.sender,d.recipient)=(me,peer) or (d.sender,d.recipient)=(peer,me));
 if not recipient_allowed then return jsonb_build_object('ok',true,'linked',false); end if;

 if action='map-message' then
   if length(btrim(coalesce(data->>'text',''))) not between 1 and 1000 then raise invalid_parameter_value; end if;
   insert into public.sn_direct_messages(sender,recipient,body) values(me,peer,btrim(data->>'text'));
 elsif action='map-voice' then
   if length(coalesce(data->>'media','')) not between 48 and 650000 or
     data->>'media' !~ '^data:audio/(webm|ogg|mp4|aac|mpeg)(;codecs=[[:alnum:]._-]+)?;base64,[a-zA-Z0-9+/]+={0,2}$'
     then raise invalid_parameter_value; end if;
   insert into public.sn_map_voice(sender,recipient,media) values(me,peer,data->>'media');
 elsif action='map-voice-read' then
   select jsonb_build_object('ok',true,'media',media) into item from public.sn_map_voice where id=(data->>'id')::uuid
    and ((sender,recipient)=(me,peer) or (sender,recipient)=(peer,me));
   if item is null then raise insufficient_privilege; end if;
   return item;
 elsif action='map-call-start' then
   if data->>'mode' not in ('voice','video') or length(coalesce(data->>'sdp','')) not between 4 and 15000 then raise invalid_parameter_value; end if;
   perform pg_advisory_xact_lock(hashtextextended(least(me,peer)::text||greatest(me,peer)::text,0));
   if exists(select 1 from public.sn_map_calls where state in ('ringing','connecting','connected') and
     created_at>now()-interval '75 seconds' and ((sender,recipient)=(me,peer) or (sender,recipient)=(peer,me)))
     then return jsonb_build_object('ok',false,'error','call_pending'); end if;
   insert into public.sn_map_calls(sender,recipient,mode,offer) values(me,peer,data->>'mode',data->>'sdp') returning id into uid;
   return jsonb_build_object('ok',true,'id',uid);
 elsif action<>'map-conversation' then raise invalid_parameter_value;
 end if;
 cursor_time:=(data->>'before')::timestamptz;
 cursor_id:=(data->>'before_id')::uuid;
 select coalesce(jsonb_agg(to_jsonb(t) order by created_at,id),'[]') into rows from (
   select * from (
     select id,'text'::text as kind,sender=me as outgoing,created_at,body,null::text as mode,null::text as state,null::timestamptz as ended_at,
       null::timestamptz as connected_at from public.sn_direct_messages where (sender,recipient)=(me,peer) or (sender,recipient)=(peer,me)
     union all select id,'voice',sender=me,created_at,null,null,null,null,null from public.sn_map_voice
       where (sender,recipient)=(me,peer) or (sender,recipient)=(peer,me)
     union all select id,'call',sender=me,created_at,null,mode,state,ended_at,connected_at from public.sn_map_calls
       where (sender,recipient)=(me,peer) or (sender,recipient)=(peer,me)
   ) entries where cursor_time is null or (created_at,id)<(cursor_time,cursor_id)
   order by created_at desc,id desc limit 50
 ) t;
 update public.sn_direct_messages set read_at=now() where sender=peer and recipient=me and read_at is null and id in
 (select (entry->>'id')::uuid from jsonb_array_elements(rows) entry where entry->>'kind'='text');
 return jsonb_build_object('ok',true,'linked',true,'peer',peer,'rows',rows);
end $$;
revoke all on function public.sn_map_workspace(jsonb) from public,anon,authenticated;
grant execute on function public.sn_map_workspace(jsonb) to authenticated;
