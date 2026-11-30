alter table public.sn_driver_dispatch add column route_quote jsonb;
create index sn_dispatch_completed_driver on public.sn_driver_dispatch (driver,completed desc) where state='done';

create function public.sn_clear_stale_delivery_quote() returns trigger
language plpgsql set search_path='' as $$
begin
 new.route_quote:=null;
 return new;
end $$;
create trigger sn_clear_stale_delivery_quote before update of driver,state on public.sn_driver_dispatch
for each row when (old.route_quote is not null and (old.driver is distinct from new.driver or new.state not in ('accepted','paid','done')))
execute function public.sn_clear_stale_delivery_quote();
revoke all on function public.sn_clear_stale_delivery_quote() from public,anon,authenticated;

-- The pricing server may read the current dispatch and derive a base from completed work.
-- The driver cannot supply the base or the distance. Neither participant receives base coordinates.
create function public.sn_delivery_quote_context(order_id uuid, viewer uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 with job as (
   select d.id,d.driver,d.payload,d.route_quote,p.lat,p.lng,p.seen
   from public.sn_driver_dispatch d left join public.sn_driver_presence p on p.account=d.driver
   where d.id=order_id and d.state='accepted' and d.deadline>now()
     and d.payload->>'pricing'='route-v1' and viewer in (d.buyer,d.driver)
 ), stops as (
   select v.lat,v.lng,v.owner_id,d.completed
   from job j join public.sn_driver_dispatch d on d.driver=j.driver
   join public.vendors v on v.id=d.payload#>>'{vendor,id}'
   where d.state='done' and d.picked_up_at is not null and d.completed>now()-interval '60 days'
     and v.owner_id is not null and v.owner_id<>j.driver and v.owner_id<>d.buyer and d.buyer<>j.driver
     and abs(v.lat)<=90 and abs(v.lng)<=180
     and sin(radians(v.lat-(j.payload#>>'{vendor,lat}')::float8)/2)^2
       + cos(radians(v.lat))*cos(radians((j.payload#>>'{vendor,lat}')::float8))
       * sin(radians(v.lng-(j.payload#>>'{vendor,lng}')::float8)/2)^2 <= sin(25.0/12742)^2
   order by d.completed desc limit 30
 ), base as (
   select jsonb_build_object('lat',avg(lat),'lng',avg(lng)) as point from stops
   group by floor(lat*50),floor(lng*50)
   having count(*)>=3 and count(distinct owner_id)>=2
   order by count(*) desc,max(completed) desc,floor(lat*50),floor(lng*50) limit 1
 )
 select case when j.route_quote is not null then jsonb_build_object('quote',j.route_quote)
   when j.seen>now()-interval '45 seconds' then jsonb_build_object(
     'assignment_driver',j.driver,'pickup',jsonb_build_object('lat',j.lat,'lng',j.lng),
     'vendor',j.payload->'vendor','drop',jsonb_build_object('lat',j.payload#>'{drop,lat}','lng',j.payload#>'{drop,lng}'),
     'base',(select point from base))
   else jsonb_build_object('error','driver_position_unavailable') end
 from job j;
$$;

create function public.sn_save_delivery_quote(order_id uuid, viewer uuid, assignment_driver uuid, meters integer[]) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 job public.sn_driver_dispatch%rowtype;
 context jsonb;
 subtotal bigint;
 km numeric;
 cents int;
 quote jsonb;
begin
 perform pg_advisory_xact_lock(86114465);
 context:=public.sn_delivery_quote_context(order_id,viewer);
 if context is null then return jsonb_build_object('error','assignment_changed'); end if;
 if context ? 'quote' then return context->'quote'; end if;
 if context ? 'error' then return context; end if;
 if (context->>'assignment_driver')::uuid<>assignment_driver then return jsonb_build_object('error','assignment_changed'); end if;
 if cardinality(meters) is distinct from (case when context->>'base' is null then 2 else 3 end)
   or array_lower(meters,1)<>1 or array_ndims(meters)<>1
   or exists(select 1 from unnest(meters) as m where m is null or m not between 0 and 100000)
   then raise invalid_parameter_value; end if;
 select * into job from public.sn_driver_dispatch where id=order_id;
 if exists (select 1 from jsonb_array_elements(job.payload->'items') as item
   where coalesce(item->>'qty','') !~ '^[1-9][0-9]?$' or coalesce(item->>'unit_cents','') !~ '^[1-9][0-9]{0,5}$')
   then raise invalid_parameter_value; end if;
 select sum((item->>'unit_cents')::bigint*(item->>'qty')::bigint) into subtotal
 from jsonb_array_elements(job.payload->'items') as item;
 if subtotal is null then raise invalid_parameter_value; end if;
 km:=(meters[1]+meters[2]+coalesce(meters[3],0))/1000.0;
 cents:=100*(greatest(3,ceil(km))+greatest(0,floor((km-3)/3)));
 if extract(hour from job.created at time zone 'Europe/Athens') not between 7 and 21 then cents:=cents+100; end if;
 if job.payload->>'priority'='vip' then cents:=cents+300; end if;
 quote:=jsonb_build_object('fee_cents',cents,'total_cents',subtotal+round(subtotal::numeric*.03)::bigint+cents,
   'pickup_m',meters[1],'delivery_m',meters[2],'return_m',meters[3]);
 update public.sn_driver_dispatch set route_quote=quote where id=order_id;
 return quote;
end $$;

revoke all on function public.sn_delivery_quote_context(uuid,uuid),public.sn_save_delivery_quote(uuid,uuid,uuid,integer[]) from public,anon,authenticated;
grant execute on function public.sn_delivery_quote_context(uuid,uuid),public.sn_save_delivery_quote(uuid,uuid,uuid,integer[]) to service_role;

alter function public.sn_dispatch(text,jsonb) rename to sn_dispatch_before_delivery_brief;
revoke all on function public.sn_dispatch_before_delivery_brief(text,jsonb) from public,anon,authenticated;

create function public.sn_dispatch(action text, details jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 viewer uuid:=auth.uid();
 job public.sn_driver_dispatch%rowtype;
 result jsonb;
 enriched jsonb;
begin
 if viewer is null then raise insufficient_privilege; end if;
 if action='settle' then
   perform pg_advisory_xact_lock(86114465);
   select * into job from public.sn_driver_dispatch d where d.id=(details->>'id')::uuid and d.buyer=viewer;
   if job.payload->>'pricing'='route-v1' then
     if job.state in ('paid','done') then action:='poll';
     elsif job.state<>'accepted' or job.deadline<=clock_timestamp() then return jsonb_build_object('error','assignment_changed');
     elsif job.route_quote is null or details->'fee_cents' is distinct from job.route_quote->'fee_cents'
       then return jsonb_build_object('error','price_confirmation_required');
     else
       result:=public.sn_submit_test_order(job.id,job.payload || jsonb_build_object('delivery_cents',job.route_quote->'fee_cents'));
       if result ? 'error' then return result; end if;
       update public.sn_driver_dispatch set state='paid' where id=job.id;
       action:='poll';
     end if;
   end if;
 end if;

 result:=public.sn_dispatch_before_delivery_brief(action,details);
 if result ? 'error' then return result; end if;
 if action='complete' and (select sum(coalesce(d.route_quote->>'fee_cents',d.payload->>'delivery_cents')::int)
       from public.sn_driver_dispatch d where d.driver=viewer and d.state='done' and d.completed>=date_trunc('day',now(),'UTC'))>=30000 then
   update public.sn_driver_presence set resting_until=clock_timestamp()+interval '6 hours'
   where account=viewer and (resting_until is null or resting_until<=clock_timestamp());
 end if;

 select coalesce(jsonb_agg(o.row || jsonb_build_object(
   'buyer_name',coalesce(o.row->>'buyer_name',left(b.raw_user_meta_data->>'name',100)),
   'details',jsonb_build_object('items',d.payload->'items','pricing',d.payload->'pricing','priority',d.payload->'priority',
     'schedule',d.payload->'schedule','deliver_by',d.payload->'deliver_by','payment_method','test_credit',
     'payment_state',case when d.state in ('paid','done','collected_order') then 'paid' when d.state='payment_failed' then 'failed' else 'pending' end),
   'fee_cents',case when d.state='collected_order' then 0 else coalesce(d.route_quote->>'fee_cents',d.payload->>'delivery_cents')::int end,
   'route_quote',case when d.state in ('accepted','paid','done') then d.route_quote end
 ) order by o.position),'[]') into enriched
 from jsonb_array_elements(result->'tracking') with ordinality as o(row,position)
 join public.sn_driver_dispatch d on d.id=(o.row->>'id')::uuid
 left join auth.users b on b.id=(o.row->>'buyer_account')::uuid;
 result:=jsonb_set(result,'{tracking}',enriched);

 select coalesce(jsonb_agg(o.row || jsonb_build_object('pricing',d.payload->'pricing') order by o.position),'[]') into enriched
 from jsonb_array_elements(coalesce(nullif(result->'checkout','null'::jsonb),'[]')) with ordinality as o(row,position)
 join public.sn_driver_dispatch d on d.id=(o.row->>'id')::uuid;
 result:=jsonb_set(result,'{checkout}',enriched);

 if result #>> '{assignment,id}' is not null then
   select d.* into job from public.sn_driver_dispatch d where d.id=(result#>>'{assignment,id}')::uuid;
   if job.state in ('accepted','paid') and job.route_quote is not null then
     result:=jsonb_set(result,'{assignment,route_quote}',job.route_quote);
   elsif job.state='offered' then
     result:=result #- '{assignment,payload,drop,address}';
   end if;
 end if;
 return result || jsonb_build_object('route_pricing','route-v1');
end $$;

revoke all on function public.sn_dispatch(text,jsonb) from public,anon;
grant execute on function public.sn_dispatch(text,jsonb) to authenticated;
