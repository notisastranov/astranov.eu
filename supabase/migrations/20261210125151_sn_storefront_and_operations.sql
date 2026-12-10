create table public.sn_storefront_settings (
 vendor_ref text primary key references public.vendors(id),
 template text not null check (template in ('hotel','rental','grocery','food','retail','services')),
 title text not null check (length(title) <= 80),
 accent text not null check (accent ~ '^#[0-9a-fA-F]{6}$'),
 fulfillment text not null check (fulfillment in ('both','delivery','pickup')),
 capacity smallint not null check (capacity between 1 and 200),
 min_days smallint not null check (min_days between 1 and 30),
 instant boolean not null,
 issuer_name text not null check (length(issuer_name) <= 120),
 issuer_tax text not null check (length(issuer_tax) <= 32),
 receipt_count bigint not null default 0
);
create table public.sn_storefront_reservations (
 id uuid primary key,
 vendor_ref text not null references public.sn_storefront_settings(vendor_ref),
 customer uuid not null references auth.users(id),
 template text not null check (template in ('hotel','rental')),
 arrive date not null,
 depart date not null check (depart > arrive),
 units smallint not null check (units between 1 and 200),
 state text not null check (state in ('pending','confirmed','declined','cancelled')),
 created timestamptz not null default now()
);
create index sn_storefront_reservation_dates on public.sn_storefront_reservations(vendor_ref,arrive,depart)
 where state in ('pending','confirmed');
create index sn_storefront_reservation_customer on public.sn_storefront_reservations(customer,created desc);
create table public.sn_pos_sales (
 id uuid primary key,
 vendor_ref text not null references public.sn_storefront_settings(vendor_ref),
 operator uuid not null references auth.users(id),
 receipt_number bigint not null,
 tender text not null check(tender in ('cash','external_card')),
 terminal_ref text,
 received_cents bigint not null,
 total_cents bigint not null check(total_cents > 0),
 tax_cents bigint not null check(tax_cents between 0 and total_cents),
 items jsonb not null,
 invoice_details jsonb,
 created timestamptz not null default now(),
 voided_at timestamptz,
 void_reason text,
 unique(vendor_ref,receipt_number)
);
create unique index sn_pos_terminal_reference on public.sn_pos_sales(vendor_ref,lower(terminal_ref))
 where terminal_ref is not null;
alter table public.sn_storefront_settings enable row level security;
alter table public.sn_storefront_reservations enable row level security;
alter table public.sn_pos_sales enable row level security;
revoke all on public.sn_storefront_settings,public.sn_storefront_reservations,public.sn_pos_sales from public,anon,authenticated;

create function public.sn_storefront(data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 me uuid:=auth.uid();
 action text:=data->>'action';
 ref text:=data->>'vendor';
 shop public.vendors%rowtype;
 settings public.sn_storefront_settings%rowtype;
 booking public.sn_storefront_reservations%rowtype;
 sale public.sn_pos_sales%rowtype;
 managed boolean;
 response jsonb;
 id0 uuid;
 first_day date;
 last_day date;
 units0 integer;
 state0 text;
 total0 bigint;
 tax0 bigint;
 received0 bigint;
 tender0 text:=data->>'tender';
 terminal0 text:=nullif(btrim(data->>'terminal_ref'),'');
 invoice0 jsonb:=nullif(data->'invoice','null'::jsonb);
 reason0 text:=btrim(coalesce(data->>'reason',''));
 items0 jsonb:=data->'items';
 invoice_json jsonb;
 receipt_created boolean:=false;
begin
 if ref is null or ref !~ '^[[:alnum:]_:-]{1,128}$' or pg_column_size(data)>25000 then raise invalid_parameter_value; end if;
 select * into shop from public.vendors v where v.id=ref;
 if not found or shop.is_active is false then return jsonb_build_object('error','listing_unavailable'); end if;
 managed:=coalesce(shop.owner_id=me,false);
 if action='get' then
   select * into settings from public.sn_storefront_settings where vendor_ref=ref;
   return jsonb_build_object('ok',true,'can_manage',managed,'settings',
     case when settings.vendor_ref is not null then to_jsonb(settings)-'receipt_count'-
       (case when managed then array[]::text[] else array['issuer_name','issuer_tax'] end) end);
 end if;
 if me is null then raise insufficient_privilege; end if;
 if action in ('save','book','respond','sale','void') then
   perform 1 from public.vendors v where v.id=ref and (action='book' or v.owner_id=shop.owner_id) for update;
   if not found then return jsonb_build_object('error','listing_unavailable'); end if;
 end if;
 if action='save' then
   if not managed then raise insufficient_privilege; end if;
   if not coalesce(data->>'template' in ('hotel','rental','grocery','food','retail','services')
     and length(coalesce(data->>'title',''))<=80 and (data->>'accent') ~ '^#[0-9a-fA-F]{6}$'
     and data->>'fulfillment' in ('both','delivery','pickup') and (data->>'capacity')::int between 1 and 200
     and (data->>'min_days')::int between 1 and 30 and jsonb_typeof(data->'instant')='boolean'
     and length(coalesce(data->>'issuer_name',''))<=120 and length(coalesce(data->>'issuer_tax',''))<=32,false)
     then raise invalid_parameter_value; end if;
   insert into public.sn_storefront_settings(vendor_ref,template,title,accent,fulfillment,capacity,min_days,instant,issuer_name,issuer_tax)
   values(ref,data->>'template',btrim(coalesce(data->>'title','')),data->>'accent',data->>'fulfillment',
     (data->>'capacity')::int,(data->>'min_days')::int,(data->>'instant')::boolean,btrim(coalesce(data->>'issuer_name','')),btrim(coalesce(data->>'issuer_tax','')))
   on conflict(vendor_ref) do update set template=excluded.template,title=excluded.title,accent=excluded.accent,fulfillment=excluded.fulfillment,
     capacity=excluded.capacity,min_days=excluded.min_days,instant=excluded.instant,issuer_name=excluded.issuer_name,issuer_tax=excluded.issuer_tax;
   return public.sn_storefront(jsonb_build_object('action','get','vendor',ref));
 end if;
 select * into settings from public.sn_storefront_settings where vendor_ref=ref;
 if action='bookings' then
   return jsonb_build_object('ok',true,'can_manage',managed,'bookings',coalesce((
     select jsonb_agg(to_jsonb(row0) order by row0.created desc) from (
       select r.id,r.arrive,r.depart,r.units,r.template,r.created,
         case when managed then left(coalesce(u.raw_user_meta_data->>'full_name',u.raw_user_meta_data->>'name','SpaceNet customer'),100) end as customer_name,
         case when r.state='pending' and r.created<now()-interval '24 hours' then 'expired' else r.state end as state
       from public.sn_storefront_reservations r join auth.users u on u.id=r.customer
       where r.vendor_ref=ref and (managed or r.customer=me)
       order by r.created desc limit 100
     ) row0
   ),'[]'));
 end if;
 if action in ('book','respond') then
   id0:=(data->>'id')::uuid;
   if id0 is null then raise invalid_parameter_value; end if;
   select * into booking from public.sn_storefront_reservations where id=id0 and vendor_ref=ref;
   if action='book' then
     first_day:=(data->>'arrive')::date;
     last_day:=(data->>'depart')::date;
     units0:=(data->>'units')::int;
     if booking.id is not null then
       if booking.customer=me and booking.arrive=first_day and booking.depart=last_day and booking.units=units0 then
         return jsonb_build_object('ok',true,'state',booking.state);
       end if;
       raise unique_violation;
     end if;
     if not coalesce(settings.template in ('hotel','rental') and first_day>=(now() at time zone 'Europe/Athens')::date
         and last_day-first_day between settings.min_days and 90 and units0 between 1 and settings.capacity,false)
     then return jsonb_build_object('error','invalid_dates_or_capacity'); end if;
     if exists (
       select 1 from generate_series(0,last_day-first_day-1) as d(n)
       join public.sn_storefront_reservations r on r.vendor_ref=ref and r.arrive<=first_day+d.n and r.depart>first_day+d.n
         and (r.state='confirmed' or r.state='pending' and r.created>=now()-interval '24 hours')
       group by d.n having sum(r.units)+units0>settings.capacity
     ) then return jsonb_build_object('error','sold_out'); end if;
     state0:=case when settings.instant then 'confirmed' else 'pending' end;
     insert into public.sn_storefront_reservations(id,vendor_ref,customer,template,arrive,depart,units,state)
     values(id0,ref,me,settings.template,first_day,last_day,units0,state0);
   else
     state0:=data->>'state';
     if booking.id is null or not (managed or booking.customer=me and state0='cancelled') then raise insufficient_privilege; end if;
     if state0=booking.state then return jsonb_build_object('ok',true,'state',state0); end if;
     if (state0='cancelled' and booking.state in ('pending','confirmed') and booking.arrive>=(now() at time zone 'Europe/Athens')::date)
       or (managed and state0 in ('confirmed','declined') and booking.state='pending' and booking.created>=now()-interval '24 hours'
           and booking.arrive>=(now() at time zone 'Europe/Athens')::date) then
       update public.sn_storefront_reservations set state=state0 where id=id0;
     else return jsonb_build_object('error','booking_changed'); end if;
   end if;
   return jsonb_build_object('ok',true,'state',state0);
 end if;

 if not managed then raise insufficient_privilege; end if;
 if action='sales' then
   return jsonb_build_object('ok',true,'sales',coalesce((
     select jsonb_agg(to_jsonb(row0)-'operator' order by row0.receipt_number desc)
     from (select * from public.sn_pos_sales where vendor_ref=ref order by receipt_number desc limit 100) row0
   ),'[]'));
 end if;
 id0:=(data->>'id')::uuid;
 if id0 is null then raise invalid_parameter_value; end if;
 select * into sale from public.sn_pos_sales where id=id0 and vendor_ref=ref;
 if action='void' then
   if sale.id is null or length(reason0) not between 3 and 200 then raise invalid_parameter_value; end if;
   if sale.voided_at is not null then return jsonb_build_object('ok',true,'sale',to_jsonb(sale)-'operator'); end if;
   update public.sn_pos_sales set voided_at=now(),void_reason=reason0 where id=id0 returning * into sale;
   return jsonb_build_object('ok',true,'sale',to_jsonb(sale)-'operator');
 end if;
 if action<>'sale' or settings.vendor_ref is null or
     not coalesce(tender0 in ('cash','external_card') and jsonb_typeof(items0)='array' and jsonb_array_length(items0) between 1 and 40,false)
   then raise invalid_parameter_value; end if;
 if exists (select 1 from jsonb_array_elements(items0) as i where not coalesce(
     jsonb_typeof(i)='object' and length(btrim(i->>'name')) between 1 and 100 and i->>'qty' ~ '^[1-9][0-9]{0,2}$'
     and i->>'unit_cents' ~ '^[1-9][0-9]{0,6}$' and i->>'tax_bps' ~ '^(10000|[0-9]{1,4})$',false))
   then raise invalid_parameter_value; end if;
 select sum(gross),sum(round(gross*tax::numeric/(10000+tax)))
 into total0,tax0 from (
   select (i->>'unit_cents')::bigint*(i->>'qty')::bigint as gross,(i->>'tax_bps')::integer as tax
   from jsonb_array_elements(items0) i
 ) lines;
 if total0>1000000000 then raise invalid_parameter_value; end if;
 if tender0='cash' then
   received0:=(data->>'received_cents')::bigint;
   if not coalesce(received0 between total0 and 1000000000 and terminal0 is null,false) then raise invalid_parameter_value; end if;
 else
   if not coalesce(terminal0 ~ '^[[:alnum:]_.:/-]{3,80}$',false) then raise invalid_parameter_value; end if;
   received0:=total0;
 end if;
 if invoice0 is not null then
   if not coalesce(jsonb_typeof(invoice0)='object' and length(btrim(invoice0->>'name')) between 1 and 120
       and length(btrim(invoice0->>'tax')) between 1 and 32 and length(btrim(invoice0->>'address')) between 1 and 240
       and length(settings.issuer_name)>0 and length(settings.issuer_tax)>0,false)
     then return jsonb_build_object('error','invoice_details_required'); end if;
   invoice_json:=jsonb_build_object('name',btrim(invoice0->>'name'),'tax',btrim(invoice0->>'tax'),
     'address',btrim(invoice0->>'address'));
 end if;
 if sale.id is not null then
   if sale.items is distinct from items0 or sale.tender is distinct from tender0 or sale.received_cents is distinct from received0
     or sale.terminal_ref is distinct from terminal0 or sale.invoice_details->'buyer' is distinct from invoice_json
     then raise unique_violation; end if;
 else
   update public.sn_storefront_settings set receipt_count=receipt_count+1 where vendor_ref=ref returning * into settings;
   insert into public.sn_pos_sales(id,vendor_ref,operator,receipt_number,tender,terminal_ref,received_cents,total_cents,tax_cents,items,invoice_details)
   values(id0,ref,me,settings.receipt_count,tender0,terminal0,received0,total0,tax0,items0,
     case when invoice_json is not null then jsonb_build_object('buyer',invoice_json,'issuer_name',settings.issuer_name,'issuer_tax',settings.issuer_tax) end)
   returning * into sale;
   receipt_created:=true;
 end if;
 return jsonb_build_object('ok',true,'sale',to_jsonb(sale)-'operator','created',receipt_created);
end $$;

revoke all on function public.sn_storefront(jsonb) from public,anon,authenticated;
grant execute on function public.sn_storefront(jsonb) to anon,authenticated;

create index sn_resource_meter_settled on public.sn_resource_meter_periods(account,settled_at) where settled_at is not null;

create function public.sn_operations(data jsonb) returns jsonb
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

revoke all on function public.sn_operations(jsonb) from public,anon,authenticated;
grant execute on function public.sn_operations(jsonb) to authenticated;

create or replace function public.sn_transaction_history(
  scope_all boolean default false, date_from date default null, date_to date default null,
  filter_kind text default null, page_size int default 50, page_offset int default 0,
  descending boolean default true
) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  viewer uuid := auth.uid();
  admin boolean;
  all_accounts boolean;
  max_rows integer := greatest(1, least(coalesce(page_size, 50), 250));
  skip_rows integer := greatest(0, coalesce(page_offset, 0));
  result jsonb;
begin
  if viewer is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select
    coalesce(u.raw_app_meta_data->>'role' in ('admin','super_admin','owner'), false)
    or coalesce((u.raw_app_meta_data->'roles') ?| array['admin','super_admin','owner'], false)
    or (lower(u.email) = 'notisastranov@gmail.com' and u.email_confirmed_at is not null)
  into admin from auth.users u where u.id = viewer;
  admin := coalesce(admin, false);
  if scope_all and not admin then raise exception 'Admin access required' using errcode = '42501'; end if;
  all_accounts := scope_all and admin;

  with history as (
    select 'activity:' || t.id::text as id, t.user_id as account_id, t.created_at as event_at,
      t.kind, t.status, t.summary, t.amount_avc::numeric as amount, 'AVC'::text as currency,
      'client_recorded'::text as source, 'account'::text as access_role,
      jsonb_build_object('platform_fee', t.payload->'platform_fee') as document, t.retain_until
    from public.sn_transactions t where all_accounts or t.user_id = viewer
    union all
    select 'ledger:' || l.id::text, l.user_id, l.created_at, 'wallet:' || coalesce(l.work_type,'movement'),
      'recorded', coalesce(l.public_note,''), l.delta_avc::numeric, 'AVC', 'wallet_ledger', 'account',
      null::jsonb, l.created_at + interval '6 years'
    from public.avc_ledger l where all_accounts or l.user_id = viewer
    union all
    select 'settlement:' || m.order_id::text || ':' || m.kind, m.user_id, m.created_at,
      m.kind, 'recorded', 'Order ' || m.order_id::text, m.amount::numeric, 'AVC', 'marketplace_settlement',
      case m.kind when 'vendor_payout' then 'vendor' when 'driver_payout' then 'driver' else 'client' end,
      null::jsonb, m.created_at + interval '6 years'
    from public.sn_marketplace_movements m where all_accounts or m.user_id = viewer
    union all
    select 'invoice:' || i.id, i.buyer_id, i.issued_at, 'invoice', coalesce(i.status,'issued'), coalesce(i.vendor_name,''),
      i.total::numeric, coalesce(i.currency,'AVC'), 'marketplace',
      case when i.buyer_id = viewer then 'client' else coalesce(member.role,'admin') end,
      jsonb_build_object('id', i.id, 'mark', i.mark, 'mydata_mark', i.mydata_mark, 'order_id', i.order_id,
        'vendor', i.vendor_name, 'items', i.items, 'subtotal', i.subtotal,
        'delivery_fee', i.delivery_fee, 'platform_fee', i.platform_fee, 'total', i.total),
      i.issued_at + interval '6 years'
    from public.invoices i
    left join lateral (
      select p.role from public.sn_invoice_participants p
      where p.invoice_id = i.id and p.user_id = viewer order by p.role limit 1
    ) member on true
    where all_accounts or i.buyer_id = viewer or member.role is not null
    union all
    select 'deposit:' || d.capture_id, d.user_id, d.created_at, 'wallet_deposit', 'confirmed',
      'PayPal wallet top-up', d.deposit_cents/100.0, 'EUR', 'payment_provider', 'account',
      null::jsonb, d.created_at + interval '6 years'
    from public.sn_confirmed_deposits d where all_accounts or d.user_id = viewer
    union all
    select 'wallet-gift:' || d.capture_id, d.user_id, d.created_at, 'wallet_topup_gift', 'credited',
      '30% PayPal wallet top-up gift', d.wallet_bonus_cents/100.0, 'AVC', 'payment_provider', 'account',
      null::jsonb, d.created_at + interval '6 years'
    from public.sn_confirmed_deposits d where d.wallet_bonus_cents > 0 and (all_accounts or d.user_id = viewer)
    union all
    select 'deposit-bonus:' || d.capture_id, d.user_id, d.created_at, 'deposit_bonus', 'credited',
      'First qualifying deposit bonus', d.bonus_cents/100.0, 'TEST AVC', 'test_wallet', 'account',
      null::jsonb, d.created_at + interval '6 years'
    from public.sn_confirmed_deposits d where d.bonus_cents > 0 and (all_accounts or d.user_id = viewer)
    union all
    select 'test:' || t.id::text, t.user_id, t.created_at, 'test_order', 'recorded',
      coalesce(t.order_data->'vendor'->>'name','Test order'), t.charged_cents / 100.0, 'TEST AVC', 'test_wallet', 'client',
      jsonb_build_object('id', t.id,'vendor',t.order_data->'vendor'->>'name','items',t.order_data->'items',
        'delivery_fee',(t.order_data->>'delivery_cents')::numeric / 100,'total',t.charged_cents / 100.0),
      t.created_at + interval '6 years'
    from public.sn_test_orders t where all_accounts or t.user_id = viewer
    union all
    select 'swarm:' || p.account || ':' || p.period_start, p.account, p.settled_at, 'resource_reward', 'settled',
      'Verified device contribution', p.reward::numeric, 'AVC', 'resource_meter', 'account',
      null::jsonb, p.settled_at + interval '6 years'
    from public.sn_resource_meter_periods p where p.settled_at is not null and p.reward>0 and (all_accounts or p.account=viewer)
    union all
    select 'swarm-charge:' || p.account || ':' || p.period_start, p.account, p.settled_at, 'resource_charge', 'settled',
      'Verified resource usage', -p.due::numeric, 'AVC', 'resource_meter', 'account',
      null::jsonb, p.settled_at + interval '6 years'
    from public.sn_resource_meter_periods p where p.settled_at is not null and p.due>0 and (all_accounts or p.account=viewer)
    union all
    select 'escrow-charge:' || h.id::text,h.buyer,h.created,'order_charge',h.state,h.name,
      -h.total,'AVC','order_payment','client',null::jsonb,h.created+interval '6 years'
    from public.sn_order_holds h where all_accounts or h.buyer=viewer
    union all
    select 'escrow-settlement:' || h.id::text || ':' || e.kind,e.account,coalesce(settled.at,h.created),
      e.kind,h.state,h.name,e.amount,'AVC','order_payment',e.role,null::jsonb,coalesce(settled.at,h.created)+interval '6 years'
    from public.sn_order_holds h
    cross join lateral (values
      ('escrow_refund',h.buyer,h.total,'client',h.state in ('refund','driver_damage')),
      ('vendor_payout',h.vendor,h.goods,'vendor',h.state in ('delivered','driver_damage')),
      ('driver_payout',h.driver,h.delivery,'driver',h.state='delivered'),
      ('driver_damage',h.driver,-h.goods,'driver',h.state='driver_damage')
    ) e(kind,account,amount,role,valid)
    left join lateral (select max(st.created) as at from public.sn_order_statements st where st.order_id=h.id) settled on true
    where e.valid and e.account is not null and e.amount<>0 and (all_accounts or e.account=viewer)
    union all
    select 'pos:' || s.id::text, v.owner_id, s.created, 'pos_sale', case when s.voided_at is null then 'recorded' else 'voided' end,
      v.name || ' · Receipt ' || s.receipt_number, s.total_cents / 100.0, 'EUR', 'pos', 'vendor',
      case when v.owner_id=viewer then jsonb_build_object('vendor',v.name,'receipt_number',s.receipt_number,
        'invoice_draft',s.invoice_details,'sale',to_jsonb(s)-'operator') end,
      s.created + interval '6 years'
    from public.sn_pos_sales s join public.vendors v on v.id=s.vendor_ref where all_accounts or v.owner_id=viewer
    union all
    select 'test-refund:' || d.id::text, d.buyer, (d.resolution->>'at')::timestamptz, 'test_refund', 'recorded',
      coalesce(d.payload#>>'{vendor,name}','Test order'), (d.resolution->>'refund_cents')::numeric/100, 'TEST AVC', 'test_wallet','client',
      null::jsonb, (d.resolution->>'at')::timestamptz+interval '6 years'
    from public.sn_driver_dispatch d where d.state='cancelled' and (d.resolution->>'refund_cents')::int>0 and (all_accounts or d.buyer=viewer)
  ), classified as (
    select h.*,case
      when h.kind='invoice' and h.source='marketplace' and h.access_role='vendor' then 'issued'
      when h.kind='invoice' and h.source='marketplace' and h.access_role='client' then 'received'
      when h.kind='invoice' then 'document'
      when h.kind='pos_sale' and h.status='voided' then 'voided'
      when h.kind in ('order_payment','test_order','delivery_collection','resource_charge') or h.amount<0 then 'out'
      when h.kind in ('pos_sale','resource_reward','test_refund','vendor_payout','driver_payout','wallet_deposit','wallet_topup_gift','deposit_bonus','escrow_refund') or h.source='wallet_ledger' and h.amount>0 then 'in'
      else 'other' end as direction
    from history h
  ), filtered as (
    select * from classified h where (date_from is null or h.event_at >= date_from::timestamp at time zone 'Europe/Athens')
      and (date_to is null or h.event_at < (date_to + 1)::timestamp at time zone 'Europe/Athens')
      and (filter_kind is null or h.kind=filter_kind or filter_kind='flow:'||h.direction
        or filter_kind='flow:invoices' and h.kind='invoice' and h.source='marketplace'
        or filter_kind='flow:drafts' and h.kind='pos_sale' and h.document->'invoice_draft'<>'null'::jsonb)
  ), page as (
    select * from filtered
    order by case when descending then event_at end desc, case when not descending then event_at end asc, id
    limit max_rows offset skip_rows
  ), totals as (
    select kind, currency, source, count(*) as count, sum(amount) as total
    from filtered group by kind, currency, source
  )
  select jsonb_build_object(
    'admin', admin, 'scope_all', all_accounts,
    'count', (select count(*) from filtered),
    'types', (select coalesce(jsonb_agg(kind order by kind),'[]') from (select distinct kind from history) kinds),
    'totals', (select coalesce(jsonb_agg(to_jsonb(t) order by t.kind, t.currency, t.source),'[]') from totals t),
    'items', (select coalesce(jsonb_agg(
      case when all_accounts then to_jsonb(p) else to_jsonb(p) - 'account_id' end
      order by case when descending then p.event_at end desc, case when not descending then p.event_at end asc, p.id
    ),'[]') from page p)
  ) into result;
  return result;
end;
$$;
