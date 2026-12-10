-- Expand Radar statistics and map records with the same account and geographic filters.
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
 section0 text:=coalesce(data->>'section','tasks');
 sort0 text:=coalesce(data->>'sort','newest');
 query0 text:=left(lower(btrim(coalesce(data->>'query',''))),100);
 shapes jsonb:=nullif(data->'polygons','null'::jsonb);
 page_size int:=case when data ? 'section' then 40 else 25 end;
 map_size constant int:=250;
 result jsonb;
 day0 date:=(now() at time zone 'Europe/Athens')::date;
begin
 if me is null then raise insufficient_privilege; end if;
 if pg_column_size(data)>100000 then raise invalid_parameter_value; end if;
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
 if action<>'radar' or section0 not in ('tasks','drivers','vendors') or sort0 not in ('newest','oldest','name')
   or (bounds is not null and not coalesce(jsonb_array_length(bounds)=4
   and (bounds->>0)::float8 between -90 and 90 and (bounds->>2)::float8 between (bounds->>0)::float8 and 90
   and (bounds->>1)::float8 between -180 and 180 and (bounds->>3)::float8 between -180 and 180,false))
   then raise invalid_parameter_value; end if;

 with outlines as materialized (
   select p.position as polygon_id,r.position as ring_id,
     ('('||string_agg('('||(q.vertex->>0)::float8||','||(q.vertex->>1)::float8||')',',' order by q.position)||')')::polygon as shape
   from jsonb_array_elements(coalesce(shapes,'[]')) with ordinality as p(rings,position)
   cross join lateral jsonb_array_elements(p.rings) with ordinality as r(vertices,position)
   cross join lateral jsonb_array_elements(r.vertices) with ordinality as q(vertex,position)
   group by p.position,r.position
 ), jobs as (
   select d.id::text,'delivery'::text as kind,coalesce(v.id,d.payload#>>'{vendor,id}') as shop_ref,coalesce(v.name,d.payload#>>'{vendor,name}','Delivery') as name,
     coalesce(v.lat,(d.payload#>>'{vendor,lat}')::float8) as lat,coalesce(v.lng,(d.payload#>>'{vendor,lng}')::float8) as lng,
     v.address,v.tags,d.created,
     case when d.state in ('done','collected_order') then 'completed' when d.state='cancelled' then 'cancelled'
       when d.state='paid' then 'ongoing' else 'pending' end as state,
     d.state as stage,d.issue is not null or d.state in ('pickup','payment_failed') as problem,
     (d.state='paid' and coalesce(d.picked_up_at,d.created)<now()-interval '45 minutes' or
      d.state in ('waiting','offered','accepted') and d.created<now()-interval '10 minutes') as delayed,
     d.driver as driver_ref,d.buyer as customer_ref
   from public.sn_driver_dispatch d left join public.vendors v on v.id=d.payload#>>'{vendor,id}'
   where section0='tasks' and (admin or me in(d.buyer,d.driver,v.owner_id))
   union all
   select o.id::text,'order',coalesce(v.id,o.vendor_id),coalesce(v.name,o.vendor_name,'Vendor'),coalesce(o.vendor_lat,v.lat),coalesce(o.vendor_lng,v.lng),
     v.address,v.tags,o.created_at,
     case when h.state in ('refund','driver_damage') or o.status in ('cancelled','canceled','refunded','rejected','declined','spoiled') then 'cancelled'
       when h.state='delivered' or o.status in ('delivered','completed') then 'completed'
       when coalesce(h.state in ('review','disputed'),false) or o.status in ('assigned','accepted','picked_up','on_the_way','en_route') then 'ongoing'
       else 'pending' end,
     coalesce(h.state,o.status),o.status in ('spoiled','failed') or coalesce(h.state in ('review','disputed'),false),
     coalesce(o.delivery_deadline<now(),false) and o.status not in ('delivered','completed','cancelled','canceled','refunded','rejected','declined','spoiled')
       and coalesce(h.state not in ('delivered','refund','driver_damage'),true),o.driver_id,o.customer_id
   from public.orders o left join public.vendors v on v.id=o.vendor_id left join public.sn_order_holds h on h.id=o.id
   where admin or me in(o.customer_id,o.driver_id,v.owner_id,h.vendor)
   union all
   select b.id::text,'booking',v.id,v.name,v.lat,v.lng,v.address,v.tags,b.created,
     case when b.state='pending' and b.created<now()-interval '24 hours' or b.state in ('declined','cancelled') then 'cancelled'
       when b.state='confirmed' and b.depart<=day0 then 'completed'
       when b.state='confirmed' then 'ongoing' else 'pending' end,
     case when b.state='pending' and b.created<now()-interval '24 hours' then 'expired' else b.state end,false,false,null,b.customer
   from public.sn_storefront_reservations b join public.vendors v on v.id=b.vendor_ref
   where admin or me in(b.customer,v.owner_id)
   union all
   select r.id::text,'space_booking',v.id,v.name,v.lat,v.lng,v.address,v.tags,r.created,
     case when r.state='pending' and (r.created<now()-interval '24 hours' or r.starts_at<=now()) or r.state in ('declined','cancelled') then 'cancelled'
       when r.state='confirmed' and r.ends_at<=now() then 'completed'
       when r.state='confirmed' then 'ongoing' else 'pending' end,
     case when r.state='pending' and (r.created<now()-interval '24 hours' or r.starts_at<=now()) then 'expired' else r.state end,false,false,null,r.customer
   from public.sn_map_space_reservations r join public.vendors v on v.id=r.vendor_ref
   where admin or me in(r.customer,v.owner_id)
   union all
   select s.id::text,'sale',v.id,v.name,v.lat,v.lng,v.address,v.tags,s.created,
     case when s.voided_at is null then 'completed' else 'cancelled' end,
     case when s.voided_at is null then 'recorded' else 'voided' end,false,false,null,null
   from public.sn_pos_sales s join public.vendors v on v.id=s.vendor_ref where admin or v.owner_id=me
 ), drivers as materialized (
   select u.id,
     coalesce(nullif(left(u.raw_user_meta_data->>'full_name',100),''),'Driver') as name,
     case when public.sn_driver_approved(u.id) then 'native'
          when u.raw_app_meta_data->>'role' in ('partner','partner_driver') or u.raw_app_meta_data->'roles' ?| array['partner','partner_driver']
            then 'partner' else 'guest' end as kind,
     live.lat,live.lng,live.seen,
     exists (select 1 from public.sn_driver_dispatch d where d.driver=u.id and d.state in ('offered','accepted','paid')) as assigned
   from auth.users u
   left join public.sn_driver_presence p on p.account=u.id
   left join public.sn_fleet_map_positions g on g.account=u.id and g.kind='guest'
   left join lateral (
     select x.lat,x.lng,x.seen from (values (p.lat,p.lng,p.seen,interval '45 seconds'),(g.lat,g.lng,g.seen,interval '2 minutes')) x(lat,lng,seen,ttl)
     where x.seen>now()-x.ttl order by x.seen desc limit 1
   ) live on true
   where (p.account is not null or g.account is not null or public.sn_driver_approved(u.id)
      or u.raw_app_meta_data->>'role' in ('partner','partner_driver') or u.raw_app_meta_data->'roles' ?| array['partner','partner_driver'])
     and (admin or u.id=me or (section0='drivers' and live.seen is not null and (
       public.sn_driver_approved(me) or exists (select 1 from auth.users viewer where viewer.id=me and
         (viewer.raw_app_meta_data->>'role'='ambassador' or viewer.raw_app_meta_data->'roles' ? 'ambassador')))))
 ), directory as (
   select j.id,j.kind,j.shop_ref,j.name,j.lat,j.lng,j.created,j.state,j.stage,j.problem,j.delayed,
     nullif(left(btrim(coalesce(j.address->>'city',j.tags->>'addr:city',j.address->>'town',j.address->>'municipality','')),80),'') as city,
     null::boolean as online,null::boolean as assigned,j.driver_ref,j.customer_ref
   from jobs j where section0='tasks'
   union all
   select d.id::text,d.kind,null,d.name,d.lat,d.lng,d.seen,case when d.seen is null then 'offline' else 'online' end,null,false,false,
     null,d.seen is not null,d.assigned,null,null
   from drivers d where section0='drivers'
   union all
   select v.id,coalesce(nullif(v.category,''),'Other'),v.id,v.name,v.lat,v.lng,null,
     case when v.is_active then 'listed' else 'unlisted' end,null,false,false,
     nullif(left(btrim(coalesce(v.address->>'city',v.tags->>'addr:city',v.address->>'town',v.address->>'municipality','')),80),''),
     null,null,null,null
   from public.vendors v where section0='vendors' and (v.is_active or v.owner_id=me or admin)
 ), area as materialized (
   select * from directory p
   where (data->>'record' is null or p.id=data->>'record')
     and (city0 is null or lower(p.city)=lower(city0))
     and (query0='' or strpos(lower(p.name),query0)>0 or strpos(lower(coalesce(p.city,'')),query0)>0 or strpos(lower(p.kind),query0)>0)
     and (bounds is null or (p.lat between (bounds->>0)::float8 and (bounds->>2)::float8 and
       (case when (bounds->>1)::float8<=(bounds->>3)::float8 then p.lng between (bounds->>1)::float8 and (bounds->>3)::float8
             else p.lng>=(bounds->>1)::float8 or p.lng<=(bounds->>3)::float8 end)))
     and (shapes is null or exists(select 1 from outlines a where point(p.lng,p.lat) <@ a.shape
       group by polygon_id having bool_or(ring_id=1) and not bool_or(ring_id>1)))
 ), selected as materialized (
   select * from area where kind0 is null or kind=kind0
 ), matching as materialized (
   select * from selected s where state0 is null or s.state=state0
     or state0='open' and s.state in ('pending','ongoing')
     or state0='problems' and s.problem and s.state in ('pending','ongoing')
     or state0='delayed' and s.delayed and s.state in ('pending','ongoing')
     or state0='assigned' and s.assigned
 ), page as (
   select * from matching
   order by case when sort0='name' then lower(name) end,case when sort0='oldest' then created end asc nulls last,
     case when sort0='newest' then created end desc nulls last,lower(name),kind,id
   limit page_size offset page_offset
 ), map_page as materialized (
   select p.* from matching p where data->>'map'='true' and p.lat between -90 and 90 and p.lng between -180 and 180
   order by p.created desc nulls last,p.id,p.kind limit map_size+1
 ), performance as (
   select entity.role,entity.ref,
     jsonb_build_object('total',count(*),'pending',count(*) filter(where j.state='pending'),
       'ongoing',count(*) filter(where j.state='ongoing'),'completed',count(*) filter(where j.state='completed'),
       'cancelled',count(*) filter(where j.state='cancelled')) counts
   from selected j cross join lateral (values ('vendor',j.shop_ref),('driver',j.driver_ref::text),('customer',j.customer_ref::text)) entity(role,ref)
   where admin and section0='tasks' and data->>'map'='true' and entity.ref is not null
     and exists (select 1 from map_page p where entity.ref=case entity.role
       when 'vendor' then p.shop_ref when 'driver' then p.driver_ref::text else p.customer_ref::text end)
   group by entity.role,entity.ref
 ), map_jobs as (
   select p.id,p.kind,p.state,p.name,p.lat,p.lng,p.shop_ref,
     case when d.id is not null and d.state<>'collected_order' and (admin or d.buyer=me or
            d.state in ('accepted','paid','done') and me in(d.driver,v.owner_id)) then
          jsonb_build_object('lat',(d.payload#>>'{drop,lat}')::float8,'lng',(d.payload#>>'{drop,lng}')::float8,
            'ref',case when admin then d.buyer::text end)
          when o.id is not null then jsonb_build_object('lat',o.delivery_lat,'lng',o.delivery_lng,
            'ref',case when admin then o.customer_id::text end) end as customer,
     case when pos.seen>now()-interval '45 seconds' and (admin or
          (d.state in ('accepted','paid') and me in(d.buyer,d.driver,v.owner_id)) or o.id is not null) then
          jsonb_build_object('lat',pos.lat,'lng',pos.lng,'ref',pos.account,'team',
            case when public.sn_driver_approved(pos.account) then 'native' else 'partner' end) end as driver
   from map_page p
   left join public.sn_driver_dispatch d on p.kind='delivery' and d.id=case when p.kind='delivery' and section0='tasks' then p.id::uuid end
   left join public.vendors v on v.id=d.payload#>>'{vendor,id}'
   left join public.orders o on p.kind='order' and o.id=case when p.kind='order' and section0='tasks' then p.id::uuid end
   left join public.sn_driver_presence pos on pos.account=coalesce(d.driver,o.driver_id)
   order by p.created desc nulls last,p.id,p.kind limit map_size
 )
 select jsonb_build_object('ok',true,'network',admin,
   'counts',(select jsonb_build_object('total',count(*),'completed',count(*) filter(where state='completed'),
       'pending',count(*) filter(where state='pending'),'ongoing',count(*) filter(where state='ongoing'),
       'cancelled',count(*) filter(where state='cancelled'),'problems',count(*) filter(where problem and state in ('pending','ongoing')),
       'delayed',count(*) filter(where delayed and state in ('pending','ongoing')),
       'online',count(*) filter(where online),'offline',count(*) filter(where online=false),'assigned',count(*) filter(where assigned),
       'listed',count(*) filter(where state='listed'),'unlisted',count(*) filter(where state='unlisted')) from selected),
   'drivers',case when not(data ? 'section') then (select jsonb_build_object('total',count(*),
       'native',count(*) filter(where kind='native'),'partner',count(*) filter(where kind='partner'),'guest',count(*) filter(where kind='guest'),
       'online',count(*) filter(where seen is not null),'assigned',count(*) filter(where assigned)) from drivers) end,
   'categories',case when section0='vendors' and page_offset=0 then
     (select coalesce(jsonb_agg(kind order by kind),'[]') from (select distinct kind from area order by kind limit 100) c) end,
   'cities',case when not(data ? 'section') then
     (select coalesce(jsonb_agg(city order by city),'[]') from (select distinct city from directory where city is not null) c) end,
   'outstanding',(select count(*) from selected where state in ('pending','ongoing')),
   'attention',case when not(data ? 'section') then
     (select coalesce(jsonb_agg(to_jsonb(a)-array['driver_ref','customer_ref']),'[]') from (select * from selected where state in ('pending','ongoing')
       order by (problem or delayed) desc,created asc nulls last,id limit 12) a) end,
   'matched',(select count(*) from matching),
   'more',(select count(*)>page_offset+page_size from matching),
   'rows',(select coalesce(jsonb_agg(to_jsonb(p)-array['driver_ref','customer_ref']),'[]') from page p),
   'performance',(select coalesce(jsonb_object_agg(role||':'||ref,counts),'{}') from performance),
   'map_limited',(select count(*)>map_size from map_page),
   'map_rows',case when data->>'map'='true' then (select coalesce(jsonb_agg(to_jsonb(p)),'[]') from map_jobs p) end)
 into result;
 return result;
end $$;

revoke all on function public.sn_operations(jsonb) from public,anon,authenticated;
grant execute on function public.sn_operations(jsonb) to authenticated;
