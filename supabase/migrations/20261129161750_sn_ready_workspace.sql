-- Live team pins are independent of dispatch eligibility.
create table public.sn_fleet_pin_preferences (
  account uuid primary key references auth.users(id) on delete cascade,
  emoji text not null default '🚴',
  photo text not null default '',
  share_guest boolean not null default false
);
create table public.sn_fleet_map_positions (
  account uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('guest','client')),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  seen timestamptz not null default now(),
  primary key(account,kind)
);
alter table public.sn_fleet_pin_preferences enable row level security;
alter table public.sn_fleet_map_positions enable row level security;
revoke all on public.sn_fleet_pin_preferences,public.sn_fleet_map_positions from public,anon,authenticated;

create function public.sn_approved_pin_photo(image text, max_length integer)
returns boolean language sql immutable set search_path='' as $$
 select length(coalesce(image,''))<=max_length and
   (coalesce(image,'')='' or image ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$'
     or image ~ '^https://[^[:space:]<>]+$');
$$;

create function public.sn_fleet_map(data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 me uuid:=auth.uid(); action text:=data->>'kind'; roles jsonb; is_owner boolean; can_view boolean;
 preferences public.sn_fleet_pin_preferences%rowtype; coords jsonb:=data->'position'; rows jsonb; customers jsonb;
begin
 if me is null then raise insufficient_privilege; end if;
 select raw_app_meta_data,coalesce(email_confirmed_at is not null and lower(email)='notisastranov@gmail.com',false)
 into roles,is_owner from auth.users where id=me;
 can_view:=is_owner or public.sn_map_admin(me) or public.sn_driver_approved(me) or coalesce(
   (roles->>'role'='ambassador' or roles->'roles' ? 'ambassador')
   and roles#>>'{role_switches,ambassador}' is distinct from 'false',false);
 if action='fleet-pin-save' then
   if length(coalesce(data->>'emoji','')) not between 1 and 12 or data->>'emoji' ~ '[[:alnum:]<>[:cntrl:]]'
     or not public.sn_approved_pin_photo(data->>'photo',12000)
     or jsonb_typeof(data->'share_guest') is distinct from 'boolean' then raise invalid_parameter_value; end if;
   insert into public.sn_fleet_pin_preferences(account,emoji,photo,share_guest)
   values(me,data->>'emoji',coalesce(data->>'photo',''),(data->>'share_guest')::boolean)
   on conflict(account) do update set emoji=excluded.emoji,photo=excluded.photo,share_guest=excluded.share_guest;
   if (data->>'share_guest')::boolean is false then
     delete from public.sn_fleet_map_positions where account=me and kind='guest';
   end if;
 end if;
 select * into preferences from public.sn_fleet_pin_preferences where account=me;
 if action in ('fleet-map','fleet-client-position') and coords is not null and coords<>'null'::jsonb then
   if not coalesce((coords->>'lat')::float8 between -90 and 90 and (coords->>'lng')::float8 between -180 and 180,false)
     then raise invalid_parameter_value; end if;
   if action='fleet-client-position' or (preferences.share_guest and not public.sn_driver_approved(me)) then
     insert into public.sn_fleet_map_positions(account,kind,lat,lng)
     values(me,case when action='fleet-client-position' then 'client' else 'guest' end,(coords->>'lat')::float8,(coords->>'lng')::float8)
     on conflict(account,kind) do update set lat=excluded.lat,lng=excluded.lng,seen=now();
   end if;
 end if;
 if action='fleet-pause-driver' then
   delete from public.sn_fleet_map_positions where account=me and kind='guest';
 end if;
 if action='fleet-hide-client' then
   delete from public.sn_fleet_map_positions where account=me and kind='client';
 end if;
 if action='fleet-map' and can_view then
   select coalesce(jsonb_agg(to_jsonb(t)),'[]') into rows from (
     select p.account,p.lat,p.lng,left(coalesce(u.raw_user_meta_data->>'full_name','Delivery driver'),100) name,
       case when public.sn_driver_approved(p.account) then 'native'
        when u.raw_app_meta_data->>'role' in ('partner','partner_driver')
          or u.raw_app_meta_data->'roles' ?| array['partner','partner_driver'] then 'partner' else 'guest' end as team,
       coalesce(pref.emoji,'🚴') emoji,coalesce(pref.photo,'') photo
     from (
       select account,lat,lng,seen from public.sn_driver_presence where seen>now()-interval '45 seconds'
       union all select account,lat,lng,seen from public.sn_fleet_map_positions where kind='guest' and seen>now()-interval '2 minutes'
         and not public.sn_driver_approved(account)
     ) p join auth.users u on u.id=p.account
     left join public.sn_fleet_pin_preferences pref on pref.account=p.account
     where (p.account<>me or data->>'include_self'='true') and p.lat between (data->>'south')::float8 and (data->>'north')::float8
       and ((data->>'west')::float8<=(data->>'east')::float8 and p.lng between (data->>'west')::float8 and (data->>'east')::float8
         or (data->>'west')::float8>(data->>'east')::float8 and (p.lng>=(data->>'west')::float8 or p.lng<=(data->>'east')::float8))
     order by p.seen desc limit 200
   ) t;
 end if;
 if action='fleet-map' and is_owner then
   select coalesce(jsonb_agg(to_jsonb(c)),'[]') into customers from (
    select p.account,p.lat,p.lng,left(coalesce(u.raw_user_meta_data->>'full_name','Customer'),100) name,
      coalesce(pref.emoji,'👤') emoji,coalesce(pref.photo,'') photo,p.order_id
    from (
      select distinct on (account) account,lat,lng,order_id from (
        select account,lat,lng,seen,null::uuid order_id from public.sn_fleet_map_positions where kind='client' and seen>now()-interval '20 minutes'
        union all
        select buyer,(payload#>>'{drop,lat}')::float8,(payload#>>'{drop,lng}')::float8,created,id from public.sn_driver_dispatch
          where state in ('waiting','offered','accepted','paid')
      ) stops order by account,order_id is null,seen desc
    ) p join auth.users u on u.id=p.account
    left join public.sn_fleet_pin_preferences pref on pref.account=p.account
    where p.lat between (data->>'south')::float8 and (data->>'north')::float8 and
      ((data->>'west')::float8<=(data->>'east')::float8 and p.lng between (data->>'west')::float8 and (data->>'east')::float8
      or (data->>'west')::float8>(data->>'east')::float8 and (p.lng>=(data->>'west')::float8 or p.lng<=(data->>'east')::float8))
    limit 200
   ) c;
 end if;
 if action not in ('fleet-map','fleet-pin-save','fleet-client-position','fleet-hide-client','fleet-pause-driver') then raise invalid_parameter_value; end if;
 return jsonb_build_object('ok',true,'visibility',can_view,'preferences',jsonb_build_object('emoji',preferences.emoji,
   'photo',preferences.photo,'share_guest',coalesce(preferences.share_guest,false)),'drivers',coalesce(rows,'[]'),
   'customers',coalesce(customers,'[]'));
end $$;
revoke all on function public.sn_fleet_map(jsonb) from public,anon,authenticated;
grant execute on function public.sn_fleet_map(jsonb) to authenticated;

alter table public.sn_resource_devices
 add column form_factor text not null default 'browser' check(form_factor in ('browser','phone','tablet','desktop')),
 add column device_role text not null default 'unassigned' check(device_role in ('unassigned','carry-on','healthcare','flip','data-center','mining-rig')),
 add column installed boolean not null default false,
 add column follow_fleet boolean not null default true;
alter function public.sn_resource_fleet(text,jsonb) rename to sn_resource_fleet_before_devices;
revoke all on function public.sn_resource_fleet_before_devices(text,jsonb) from public,anon,authenticated;
create function public.sn_resource_fleet(action text,details jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); current_device uuid:=(details->>'device')::uuid; target uuid; result jsonb;
 local_device public.sn_resource_devices%rowtype;
begin
 if me is null then raise insufficient_privilege; end if;
 result:=public.sn_resource_fleet_before_devices(case when action='device-settings' then 'heartbeat' else action end,details);
 if details->>'form_factor' in ('phone','tablet','desktop','browser') then
   update public.sn_resource_devices set form_factor=details->>'form_factor', installed=coalesce(details->>'installed'='true',false)
   where (account,device)=(me,current_device);
 end if;
 if action='device-settings' then
   target:=(details->>'target')::uuid;
   if coalesce(details->>'device_role','') not in ('unassigned','carry-on','healthcare','flip','data-center','mining-rig')
    or length(btrim(coalesce(details->>'nickname',''))) not between 1 and 40
    or jsonb_typeof(details->'limits') is distinct from 'object' or (select count(*) from jsonb_each(details->'limits'))<>5
    or not (details->'limits' ?& array['battery','ram','cpu','network','storage'])
    or exists(select 1 from jsonb_each(details->'limits') p where jsonb_typeof(p.value)<>'number' or p.value::text !~ '^(100|[0-9]{1,2})$')
     then raise invalid_parameter_value; end if;
   update public.sn_resource_devices set label=btrim(details->>'nickname'),device_role=details->>'device_role',
     limits=details->'limits',linked=details->>'linked'='true',available=details->>'available'='true',
     follow_fleet=coalesce(details->>'follow_fleet'='true',true)
   where (account,device)=(me,target);
   if not found then raise insufficient_privilege; end if;
 end if;
 select * into local_device from public.sn_resource_devices where (account,device)=(me,current_device);
 if not local_device.follow_fleet then result:=result||jsonb_build_object('effectiveLimits',local_device.limits,'fleetManaged',false); end if;
 return result||jsonb_build_object('mesh',(select coalesce(jsonb_agg(to_jsonb(x) order by x.current desc,x.last_seen desc),'[]') from (
   select device,label,limits,linked,available,background,last_seen,last_seen>now()-interval '2 minutes' online,
     device=current_device as current,form_factor,device_role,installed,follow_fleet
   from public.sn_resource_devices where account=me order by (device=current_device) desc,last_seen desc limit 50
 ) x));
end $$;
revoke all on function public.sn_resource_fleet(text,jsonb) from public,anon,authenticated;
grant execute on function public.sn_resource_fleet(text,jsonb) to authenticated;

-- Publication time is server-owned. Edits to an existing offer retain its place in the feed.
create table public.sn_vendor_offers (
  id uuid primary key,
  vendor_ref text not null references public.vendors(id) on delete cascade,
  published_at timestamptz not null,
  vendor_name text not null,
  lat double precision not null,
  lng double precision not null,
  item jsonb not null
);
create index on public.sn_vendor_offers(published_at desc,id desc);
create index on public.sn_vendor_offers(vendor_ref);
alter table public.sn_vendor_offers enable row level security;
create policy sn_read_vendor_offers on public.sn_vendor_offers for select using (true);
revoke all on public.sn_vendor_offers from public,anon,authenticated;
grant select on public.sn_vendor_offers to anon,authenticated;

create function public.sn_stamp_vendor_offers() returns trigger
language plpgsql set search_path='' as $$
declare
 product jsonb; known jsonb; out_items jsonb:='[]'; old_items jsonb:='[]'; feed_ids uuid[]:='{}';
 key uuid; created timestamptz; price text; image text;
begin
 if tg_op='UPDATE' then old_items:=coalesce(old.items,'[]'); end if;
 if new.owner_id is null or not coalesce(new.is_active,true)
   or not coalesce(new.lat between -90 and 90 and new.lng between -180 and 180,false)
   or jsonb_typeof(new.items) is distinct from 'array' then return new; end if;
 for product in select value from jsonb_array_elements(new.items) loop
   price:=coalesce(product->>'price','');
   image:=coalesce(product->>'photo','');
   if jsonb_typeof(product)='object' and product->>'sample' is distinct from 'true'
     and length(btrim(coalesce(product->>'name',''))) between 1 and 80
     and price ~ '^[0-9]{1,4}(\.[0-9]{1,2})?$' and price::numeric>=0.01
     and public.sn_approved_pin_photo(image,140000) then
     select value into known from jsonb_array_elements(old_items)
     where value->>'offer_id'=product->>'offer_id' and product->>'offer_id' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
       and not (value->>'offer_id')::uuid=any(feed_ids) limit 1;
     if known is not null then
       key:=(known->>'offer_id')::uuid; created:=(known->>'published_at')::timestamptz;
     elsif not (old_items @> jsonb_build_array(product)) or (tg_op='UPDATE' and old.owner_id is null) then
       key:=gen_random_uuid(); created:=clock_timestamp();
     else
       key:=null;
     end if;
     product:=product-'offer_id'-'published_at';
     if key is not null then
       product:=product||jsonb_build_object('offer_id',key,'published_at',created);
       feed_ids:=array_append(feed_ids,key);
     end if;
   elsif jsonb_typeof(product)='object' then
     product:=product-'offer_id'-'published_at';
   end if;
   out_items:=out_items||jsonb_build_array(product);
 end loop;
 new.items:=out_items;
 return new;
end $$;

create function public.sn_index_vendor_offers() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.owner_id is null or not coalesce(new.is_active,true) or
   not coalesce(new.lat between -90 and 90 and new.lng between -180 and 180,false) or
   jsonb_typeof(new.items) is distinct from 'array' then
   delete from public.sn_vendor_offers where vendor_ref=new.id;
   return new;
 end if;
 delete from public.sn_vendor_offers o where o.vendor_ref=new.id and not exists (
   select 1 from jsonb_array_elements(new.items) p where p->>'offer_id'=o.id::text);
 insert into public.sn_vendor_offers(id,vendor_ref,published_at,vendor_name,lat,lng,item)
 select (p->>'offer_id')::uuid,new.id,(p->>'published_at')::timestamptz,left(new.name,100),new.lat,new.lng,
   jsonb_build_object('name',p->>'name','price',(p->>'price')::numeric,'photo',p->>'photo',
     'description',left(p->>'note',300),'type',p->>'offer_type')
 from jsonb_array_elements(new.items) p
 where p ? 'offer_id' and p->>'quantity' is distinct from '0'
 on conflict(id) do update set vendor_name=excluded.vendor_name,lat=excluded.lat,lng=excluded.lng,item=excluded.item;
 delete from public.sn_vendor_offers o where o.vendor_ref=new.id and exists (
   select 1 from jsonb_array_elements(new.items) p where p->>'offer_id'=o.id::text and p->>'quantity'='0');
 return new;
end $$;
create trigger sn_stamp_vendor_offers before insert or update of items,owner_id,is_active on public.vendors
 for each row execute function public.sn_stamp_vendor_offers();
create trigger sn_index_vendor_offers after insert or update of items,owner_id,name,lat,lng,is_active on public.vendors
 for each row execute function public.sn_index_vendor_offers();

create or replace function public.sn_replace_menu_item(vendor_ref text,position_idx int,previous jsonb,product jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare updated jsonb;
begin
 if not public.sn_can_edit_menu(vendor_ref) then raise insufficient_privilege; end if;
 if position_idx<0 or jsonb_typeof(product) is distinct from 'object' or pg_column_size(product)>150000
   or not public.sn_approved_pin_photo(product->>'photo',140000) then raise invalid_parameter_value; end if;
 product:=product-'offer_id'-'published_at';
 if previous ? 'offer_id' then product:=product||jsonb_build_object('offer_id',previous->'offer_id'); end if;
 update public.vendors set items=jsonb_set(items,array[position_idx::text],product,false)
 where id=vendor_ref and items->position_idx=previous returning items into strict updated;
 return updated;
end $$;

alter function public.sn_map_workspace(jsonb) rename to sn_map_workspace_before_offer_photo;
revoke all on function public.sn_map_workspace_before_offer_photo(jsonb) from public,anon,authenticated;
create function public.sn_map_workspace(data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare item jsonb:=data->'item'; photo text:=coalesce(item->>'photo',''); result jsonb;
begin
 if data->>'kind' <> 'map-vendor-save' then return public.sn_map_workspace_before_offer_photo(data); end if;
 if not public.sn_approved_pin_photo(photo,140000) or coalesce(item->>'offer_type','goods') not in ('goods','service','support','other') then
   raise invalid_parameter_value;
 end if;
 result:=public.sn_map_workspace_before_offer_photo(jsonb_set(data,'{item,photo}','""'::jsonb));
 if result->>'ok'='true' then
   update public.vendors set items=jsonb_set(items,'{0}',(items->0) ||
      jsonb_build_object('photo',photo,'offer_type',coalesce(item->>'offer_type','goods')))
     where id=result->>'vendor' and owner_id=auth.uid();
 end if;
 return result;
end $$;
revoke all on function public.sn_map_workspace(jsonb) from public,anon,authenticated;
grant execute on function public.sn_map_workspace(jsonb) to authenticated;
