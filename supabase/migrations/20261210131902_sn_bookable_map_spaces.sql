create table public.sn_map_space_plans (
 vendor_ref text primary key references public.vendors(id),
 boundary jsonb not null,
 spaces jsonb not null,
 revision int not null default 1,
 changed_at timestamptz not null default now()
);
create table public.sn_map_space_reservations (
 id uuid primary key,
 vendor_ref text not null references public.sn_map_space_plans(vendor_ref),
 customer uuid not null references auth.users(id),
 space_id uuid not null,
 label text not null,
 kind text not null check (kind in ('car','boat','space')),
 starts_at timestamptz not null,
 ends_at timestamptz not null check (ends_at>starts_at),
 quoted_cents bigint not null check (quoted_cents>=0),
 state text not null check (state in ('pending','confirmed','declined','cancelled')),
 created timestamptz not null default now()
);
create index sn_map_space_reservations_active on public.sn_map_space_reservations(vendor_ref,space_id,starts_at,ends_at)
 where state in ('pending','confirmed');
create index sn_map_space_reservations_customer on public.sn_map_space_reservations(customer,created desc);
alter table public.sn_map_space_plans enable row level security;
alter table public.sn_map_space_reservations enable row level security;
revoke all on public.sn_map_space_plans,public.sn_map_space_reservations from public,anon,authenticated;

create function public.sn_map_space_outline(vertices jsonb) returns polygon
language plpgsql immutable set search_path='' as $$
declare
 outline polygon;
 first_lat float8:=(vertices#>>'{0,0}')::float8;
 first_lng float8:=(vertices#>>'{0,1}')::float8;
 last_index integer;
 signed_area float8;
begin
 if jsonb_typeof(vertices) is distinct from 'array' or jsonb_array_length(vertices) not between 3 and 48 then
   raise invalid_parameter_value;
 end if;
 if exists(select 1 from jsonb_array_elements(vertices) v where not coalesce(
   jsonb_typeof(v)='array' and jsonb_typeof(v->0)='number' and jsonb_typeof(v->1)='number'
   and (v->>0)::float8 between -85 and 85 and (v->>1)::float8 between -180 and 180,false))
   then raise invalid_parameter_value; end if;
 last_index:=jsonb_array_length(vertices)-1;
 with edges as (
   select i,(vertices#>>array[i::text,'0'])::float8 as y,(vertices#>>array[i::text,'1'])::float8 as x,
     (vertices#>>array[((i+1)%(last_index+1))::text,'0'])::float8 as y2,
     (vertices#>>array[((i+1)%(last_index+1))::text,'1'])::float8 as x2
   from generate_series(0,last_index) i
 )
 select ('('||string_agg('('||x||','||y||')',',' order by i)||')')::polygon,
   sum((x-first_lng)*(y2-first_lat)-(x2-first_lng)*(y-first_lat))
 into outline,signed_area from edges
 having count(distinct (x,y))=last_index+1;
 if outline is null or abs(signed_area)<1e-12 then raise invalid_parameter_value; end if;
 if exists (
   with segments as (
     select i,lseg(point((vertices#>>array[i::text,'1'])::float8,(vertices#>>array[i::text,'0'])::float8),
       point((vertices#>>array[((i+1)%(last_index+1))::text,'1'])::float8,
             (vertices#>>array[((i+1)%(last_index+1))::text,'0'])::float8)) as edge
     from generate_series(0,last_index) i
   )
   select 1 from segments a join segments b on b.i>a.i+1 and not (a.i=0 and b.i=last_index) and a.edge ?# b.edge
 ) then raise invalid_parameter_value; end if;
 return outline;
end $$;
revoke all on function public.sn_map_space_outline(jsonb) from public,anon,authenticated;

create function public.sn_map_booking(data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 viewer uuid:=auth.uid();
 action text:=data->>'action';
 ref text:=data->>'vendor';
 shop public.vendors%rowtype;
 plan public.sn_map_space_plans%rowtype;
 booking public.sn_map_space_reservations%rowtype;
 owner0 boolean;
 instant0 boolean;
 perimeter polygon;
 units jsonb:=data->'spaces';
 normalized jsonb;
 space0 jsonb;
 starts0 timestamptz;
 ends0 timestamptz;
 id0 uuid;
 slot0 uuid;
 state0 text;
 cents bigint;
 spots jsonb;
begin
 if ref is null or ref !~ '^[[:alnum:]_:-]{1,128}$' or pg_column_size(data)>100000 then raise invalid_parameter_value; end if;
 select * into shop from public.vendors v where v.id=ref and v.is_active is distinct from false;
 if not found then return jsonb_build_object('error','listing_unavailable'); end if;
 owner0:=coalesce(shop.owner_id=viewer,false);
 if action in ('map_save','map_book','map_respond') then
   if viewer is null or (action='map_save' and not owner0) then raise insufficient_privilege; end if;
   -- Serialize reservations and edits to the same listing. Always recheck ownership under the lock.
   perform 1 from public.vendors v where v.id=ref and v.owner_id is not distinct from shop.owner_id
     and v.is_active is distinct from false for update;
   if not found then return jsonb_build_object('error','listing_unavailable'); end if;
 end if;
 select * into plan from public.sn_map_space_plans p where p.vendor_ref=ref;
 if action='map_get' then
   return jsonb_build_object('ok',true,'can_manage',owner0,'plan',
     case when plan.vendor_ref is not null then to_jsonb(plan)-'vendor_ref' end);
 end if;
 if action='map_save' then
   if coalesce(plan.revision,0) is distinct from (data->>'revision')::int then return jsonb_build_object('error','layout_changed'); end if;
   perimeter:=public.sn_map_space_outline(data->'boundary');
   if jsonb_typeof(units) is distinct from 'array' or jsonb_array_length(units) not between 1 and 160
     then raise invalid_parameter_value; end if;
   if exists(select 1 from jsonb_array_elements(units) u where not coalesce(
     u->>'id' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' and length(btrim(u->>'label')) between 1 and 40
     and u->>'kind' in ('car','boat','space') and (u->>'width')::numeric between .5 and 100
     and (u->>'length')::numeric between .5 and 200 and (u->>'bearing')::int between 0 and 359 and u->>'rate_cents' ~ '^[0-9]{1,6}$'
     and jsonb_array_length(u->'outline')=4,false))
     then raise invalid_parameter_value; end if;
   if (select count(distinct u->>'id') from jsonb_array_elements(units) u)<>jsonb_array_length(units)
     then raise invalid_parameter_value; end if;
   if exists (
     with shapes as materialized (
       select e.position,public.sn_map_space_outline(e.unit->'outline') as outline
       from jsonb_array_elements(units) with ordinality as e(unit,position)
     )
     select 1 from shapes a where not(a.outline <@ perimeter)
       or exists(select 1 from shapes b where b.position>a.position and a.outline && b.outline)
   ) then return jsonb_build_object('error','spaces_overlap_or_outside'); end if;
   select jsonb_agg(jsonb_build_object('id',u->'id','label',btrim(u->>'label'),'kind',u->'kind','width',(u->>'width')::numeric,
     'length',(u->>'length')::numeric,'bearing',(u->>'bearing')::int,'rate_cents',(u->>'rate_cents')::int,'outline',u->'outline') order by position) into normalized
   from jsonb_array_elements(units) with ordinality as e(u,position);
   if exists (
     select 1 from public.sn_map_space_reservations r where r.vendor_ref=ref and r.ends_at>now() and
       (r.state='confirmed' or r.state='pending' and r.created>=now()-interval '24 hours' and r.starts_at>now())
       and not exists (
         select 1 from jsonb_array_elements(normalized) incoming
         join jsonb_array_elements(plan.spaces) previous on previous->>'id'=incoming->>'id'
         where incoming->>'id'=r.space_id::text and (incoming-'rate_cents')=(previous-'rate_cents')
       )
   ) then return jsonb_build_object('error','reserved_spaces_changed'); end if;
   insert into public.sn_map_space_plans(vendor_ref,boundary,spaces) values(ref,data->'boundary',normalized)
   on conflict(vendor_ref) do update set boundary=excluded.boundary,spaces=excluded.spaces,
     revision=public.sn_map_space_plans.revision+1,changed_at=now() returning * into plan;
   return jsonb_build_object('ok',true,'can_manage',true,'plan',to_jsonb(plan)-'vendor_ref');
 end if;
 if action='map_bookings' then
   if viewer is null then raise insufficient_privilege; end if;
   return jsonb_build_object('ok',true,'can_manage',owner0,'bookings',coalesce((
     select jsonb_agg(to_jsonb(row0) order by row0.created desc) from (
       select r.id,r.label,r.kind,r.starts_at,r.ends_at,r.quoted_cents,r.created,
         case when r.state='pending' and (r.created<now()-interval '24 hours' or r.starts_at<=now()) then 'expired'
              when r.state='confirmed' and r.ends_at<=now() then 'completed' else r.state end as state,
         case when owner0 then left(coalesce(u.raw_user_meta_data->>'full_name',u.raw_user_meta_data->>'name','SpaceNet customer'),100) end as customer_name
       from public.sn_map_space_reservations r join auth.users u on u.id=r.customer
       where r.vendor_ref=ref and (owner0 or r.customer=viewer)
       order by r.created desc limit 100
     ) row0
   ),'[]'));
 end if;
 if plan.vendor_ref is null then return jsonb_build_object('error','layout_missing'); end if;
 if action='map_respond' then
   id0:=(data->>'id')::uuid;state0:=data->>'state';
   select * into booking from public.sn_map_space_reservations r where r.vendor_ref=ref and r.id=id0;
   if booking.id is null or not (owner0 or booking.customer=viewer and state0='cancelled') then raise insufficient_privilege; end if;
   if state0=booking.state then return jsonb_build_object('ok',true,'state',state0); end if;
   if booking.starts_at>now() and ((state0='cancelled' and booking.state in ('pending','confirmed'))
     or (owner0 and state0 in ('confirmed','declined') and booking.state='pending' and booking.created>=now()-interval '24 hours')) then
     update public.sn_map_space_reservations set state=state0 where id=id0;
     return jsonb_build_object('ok',true,'state',state0);
   end if;
   return jsonb_build_object('error','booking_changed');
 end if;

 if action not in ('map_availability','map_book') then raise invalid_parameter_value; end if;
 starts0:=(data->>'starts_at')::timestamptz;ends0:=(data->>'ends_at')::timestamptz;
 if action='map_book' then
   slot0:=(data->>'space_id')::uuid; id0:=(data->>'id')::uuid;
   if id0 is null or slot0 is null then raise invalid_parameter_value; end if;
   select * into booking from public.sn_map_space_reservations r where r.id=id0 and r.vendor_ref=ref;
   if booking.id is not null then
     if booking.customer=viewer and booking.space_id=slot0 and booking.starts_at=starts0 and booking.ends_at=ends0 then
       return jsonb_build_object('ok',true,'state',booking.state,'quoted_cents',booking.quoted_cents);
     end if;
     raise unique_violation;
   end if;
 end if;
 if not coalesce(starts0>=now() and starts0<now()+interval '1 year'
   and ends0-starts0 between interval '15 minutes' and interval '60 days',false)
   then return jsonb_build_object('error','invalid_times'); end if;
 if action='map_availability' then
   select coalesce(jsonb_agg(distinct r.space_id),'[]') into spots from public.sn_map_space_reservations r
   where r.vendor_ref=ref and r.starts_at<ends0 and r.ends_at>starts0
     and (r.state='confirmed' or r.state='pending' and r.created>=now()-interval '24 hours' and r.starts_at>now());
   return jsonb_build_object('ok',true,'unavailable',spots,'revision',plan.revision);
 end if;
 select u into space0 from jsonb_array_elements(plan.spaces) u where u->>'id'=slot0::text;
 if space0 is null or (data->>'revision')::int is distinct from plan.revision then return jsonb_build_object('error','layout_changed'); end if;
 if exists(select 1 from public.sn_map_space_reservations r where r.vendor_ref=ref and r.space_id=slot0
   and r.starts_at<ends0 and r.ends_at>starts0 and
   (r.state='confirmed' or r.state='pending' and r.created>=now()-interval '24 hours' and r.starts_at>now()))
   then return jsonb_build_object('error','sold_out'); end if;
 select s.instant into instant0 from public.sn_storefront_settings s where s.vendor_ref=ref;
 state0:=case when instant0 then 'confirmed' else 'pending' end;
 cents:=ceil(extract(epoch from (ends0-starts0))/3600)::bigint*(space0->>'rate_cents')::int;
 insert into public.sn_map_space_reservations(id,vendor_ref,customer,space_id,label,kind,starts_at,ends_at,quoted_cents,state)
 values(id0,ref,viewer,slot0,space0->>'label',space0->>'kind',starts0,ends0,cents,state0);
 return jsonb_build_object('ok',true,'state',state0,'quoted_cents',cents);
end $$;

revoke all on function public.sn_map_booking(jsonb) from public,anon,authenticated;
grant execute on function public.sn_map_booking(jsonb) to anon,authenticated;

create or replace function public.sn_operations(data jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 me uuid:=auth.uid();
 admin boolean;
 action text:=data->>'action';
 city0 text:=nullif(data->>'city','');
 state0 text:=nullif(data->>'state','');
 kind0 text:=nullif(data->>'kind','');
 bounds jsonb:=nullif(data->'bounds','null'::jsonb);
 page_offset int:=greatest(0,least(100000,coalesce((data->>'offset')::int,0)));
 result jsonb;
 day0 date:=(now() at time zone 'Europe/Athens')::date;
begin
 if me is null then raise insufficient_privilege; end if;
 if pg_column_size(data)>10000 then raise invalid_parameter_value; end if;
 if action='earnings' then
   select jsonb_build_object('ok',true,
     'points',jsonb_agg(jsonb_build_object('date',day,'earned',reward) order by day)) into result
   from (
     select day0-29+d.n as day,coalesce(sum(p.reward),0) as reward
     from generate_series(0,29) as d(n)
     left join public.sn_resource_meter_periods p on p.account=me and p.settled_at is not null
       and p.settled_at>=(day0-29+d.n)::timestamp at time zone 'Europe/Athens'
       and p.settled_at<(day0-28+d.n)::timestamp at time zone 'Europe/Athens'
       and p.settled_at<=now() group by d.n
   ) by_day;
   return result;
 end if;
 admin:=public.sn_map_admin(me);
 if action='delivery' then
   select to_jsonb(o) || jsonb_build_object('ready_at',d.ready_at,'issue',d.issue-'by','resolution',d.resolution-'by',
     'fee_cents',coalesce(d.route_quote->>'fee_cents',d.payload->>'delivery_cents')::int,
     'route_quote',d.route_quote,'details',jsonb_build_object('items',d.payload->'items','priority',d.payload->'priority',
       'schedule',d.payload->'schedule','deliver_by',d.payload->'deliver_by','payment_method','test_credit',
       'payment_state',case when d.state in ('paid','done','collected_order') then 'paid' when d.state='payment_failed' then 'failed' else 'pending' end),
     'can_report',d.state in ('waiting','offered','accepted','paid','pickup','payment_failed'),
     'can_cancel',d.state in ('waiting','offered','accepted','paid','pickup','payment_failed') and
       (admin and (d.picked_up_at is null or d.issue is not null) or o.mine and d.picked_up_at is null)) into result
   from public.sn_map_orders(me) o join public.sn_driver_dispatch d on d.id=o.id where o.id=(data->>'id')::uuid;
   return jsonb_build_object('ok',result is not null,'order',result);
 end if;
 if action<>'radar' or (bounds is not null and not coalesce(jsonb_array_length(bounds)=4
   and (bounds->>0)::float8 between -90 and 90 and (bounds->>2)::float8 between (bounds->>0)::float8 and 90
   and (bounds->>1)::float8 between -180 and 180 and (bounds->>3)::float8 between -180 and 180,false))
   then raise invalid_parameter_value; end if;

 with jobs as (
   select d.id,'delivery'::text as kind,v.id as shop_ref,coalesce(v.name,d.payload#>>'{vendor,name}','Vendor') as name,
     coalesce(v.lat,(d.payload#>>'{vendor,lat}')::float8) as lat,coalesce(v.lng,(d.payload#>>'{vendor,lng}')::float8) as lng,
     v.address,v.tags,d.created,
     case when d.state in ('done','collected_order') then 'completed' when d.state='cancelled' then 'cancelled'
       when d.state='paid' then 'ongoing' else 'pending' end as state,
     d.state as stage,d.issue is not null or d.state in ('pickup','payment_failed') as problem,
     d.state='paid' and coalesce(d.picked_up_at,d.created)<now()-interval '45 minutes' as delayed
   from public.sn_driver_dispatch d left join public.vendors v on v.id=d.payload#>>'{vendor,id}'
   where admin or me in(d.buyer,d.driver,v.owner_id)
   union all
   select o.id,'order',v.id,coalesce(v.name,o.vendor_name,'Vendor'),coalesce(o.vendor_lat,v.lat),coalesce(o.vendor_lng,v.lng),
     v.address,v.tags,o.created_at,
     case when h.state in ('refund','driver_damage') or o.status in ('cancelled','canceled','refunded','rejected','declined','spoiled') then 'cancelled'
       when h.state='delivered' or o.status in ('delivered','completed') then 'completed'
       when coalesce(h.state in ('review','disputed'),false) or o.status in ('assigned','accepted','picked_up','on_the_way','en_route') then 'ongoing'
       else 'pending' end,
     coalesce(h.state,o.status),o.status in ('spoiled','failed') or coalesce(h.state in ('review','disputed'),false),
     coalesce(o.delivery_deadline<now(),false) and o.status not in ('delivered','completed','cancelled','canceled','refunded','rejected','declined','spoiled')
       and coalesce(h.state not in ('delivered','refund','driver_damage'),true)
   from public.orders o left join public.vendors v on v.id=o.vendor_id left join public.sn_order_holds h on h.id=o.id
   where admin or me in(o.customer_id,o.driver_id,v.owner_id,h.vendor)
   union all
   select b.id,'booking',v.id,v.name,v.lat,v.lng,v.address,v.tags,b.created,
     case when b.state='pending' and b.created<now()-interval '24 hours' or b.state in ('declined','cancelled') then 'cancelled'
       when b.state='confirmed' and b.depart<=day0 then 'completed'
       when b.state='confirmed' then 'ongoing' else 'pending' end,
     case when b.state='pending' and b.created<now()-interval '24 hours' then 'expired' else b.state end,false,false
   from public.sn_storefront_reservations b join public.vendors v on v.id=b.vendor_ref
   where admin or me in(b.customer,v.owner_id)
   union all
   select r.id,'space_booking',v.id,v.name,v.lat,v.lng,v.address,v.tags,r.created,
     case when r.state='pending' and (r.created<now()-interval '24 hours' or r.starts_at<=now()) or r.state in ('declined','cancelled') then 'cancelled'
       when r.state='confirmed' and r.ends_at<=now() then 'completed'
       when r.state='confirmed' then 'ongoing' else 'pending' end,
     case when r.state='pending' and (r.created<now()-interval '24 hours' or r.starts_at<=now()) then 'expired' else r.state end,false,false
   from public.sn_map_space_reservations r join public.vendors v on v.id=r.vendor_ref
   where admin or me in(r.customer,v.owner_id)
   union all
   select s.id,'sale',v.id,v.name,v.lat,v.lng,v.address,v.tags,s.created,
     case when s.voided_at is null then 'completed' else 'cancelled' end,
     case when s.voided_at is null then 'recorded' else 'voided' end,false,false
   from public.sn_pos_sales s join public.vendors v on v.id=s.vendor_ref where admin or v.owner_id=me
 ), places as materialized (
   select j.id,j.kind,j.shop_ref,j.name,j.lat,j.lng,j.created,j.state,j.stage,j.problem,j.delayed,
     nullif(left(btrim(coalesce(j.address->>'city',j.tags->>'addr:city',j.address->>'town',j.address->>'municipality','')),80),'') as city
   from jobs j
 ), selected as materialized (
   select * from places p
   where (kind0 is null or p.kind=kind0) and (city0 is null or p.city=city0)
     and (bounds is null or (p.lat between (bounds->>0)::float8 and (bounds->>2)::float8 and
       (case when (bounds->>1)::float8<=(bounds->>3)::float8 then p.lng between (bounds->>1)::float8 and (bounds->>3)::float8
             else p.lng>=(bounds->>1)::float8 or p.lng<=(bounds->>3)::float8 end)))
 ), drivers as (
   select u.id,public.sn_driver_approved(u.id) as native,
     coalesce(u.raw_app_meta_data->>'role' in ('partner','partner_driver') or u.raw_app_meta_data->'roles' ?| array['partner','partner_driver'],false) as partner,
     coalesce(p.seen>now()-interval '45 seconds',false) or coalesce(g.seen>now()-interval '2 minutes',false) as online,
     exists (select 1 from public.sn_driver_dispatch d where d.driver=u.id and d.state in ('offered','accepted','paid')) as assigned
   from auth.users u left join public.sn_driver_presence p on p.account=u.id
   left join public.sn_fleet_map_positions g on g.account=u.id and g.kind='guest'
   where (admin or u.id=me) and (p.account is not null or g.account is not null or public.sn_driver_approved(u.id)
      or u.raw_app_meta_data->>'role' in ('partner','partner_driver') or u.raw_app_meta_data->'roles' ?| array['partner','partner_driver'])
 ), page as (
   select * from selected s where state0 is null or s.state=state0 or state0='open' and s.state in ('pending','ongoing')
   order by s.created desc nulls last,s.id limit 26 offset page_offset
 ), attention as (
   select * from places p where p.state in ('pending','ongoing')
   order by (p.problem or p.delayed) desc,p.created asc nulls last,p.id limit 12
 )
 select jsonb_build_object('ok',true,'network',admin,
   'cities',(select coalesce(jsonb_agg(city order by city),'[]') from (select distinct city from places where city is not null) c),
   'counts',(select jsonb_build_object('total',count(*),'completed',count(*) filter(where state='completed'),
       'pending',count(*) filter(where state='pending'),'ongoing',count(*) filter(where state='ongoing'),
       'cancelled',count(*) filter(where state='cancelled'),'problems',count(*) filter(where problem and state in ('pending','ongoing')),
       'delayed',count(*) filter(where delayed and state in ('pending','ongoing'))) from selected),
   'drivers',(select jsonb_build_object('total',count(*),'native',count(*) filter(where native),
       'partner',count(*) filter(where partner and not native),'guest',count(*) filter(where not native and not partner),
       'online',count(*) filter(where online),'assigned',count(*) filter(where assigned)) from drivers),
   'outstanding',(select count(*) from places where state in ('pending','ongoing')),
   'attention',(select coalesce(jsonb_agg(to_jsonb(a) order by (a.problem or a.delayed) desc,a.created asc nulls last,a.id),'[]') from attention a),
   'more',(select count(*)>25 from page),
   'rows',(select coalesce(jsonb_agg(to_jsonb(p) order by p.created desc nulls last,p.id),'[]') from
     (select * from page order by created desc nulls last,id limit 25) p))
 into result;
 return result;
end $$;
