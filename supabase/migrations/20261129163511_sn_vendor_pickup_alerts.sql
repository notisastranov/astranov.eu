alter table public.sn_driver_dispatch add column ready_at timestamptz;

alter function public.sn_dispatch(text,jsonb) rename to sn_dispatch_before_pickup_alerts;
revoke all on function public.sn_dispatch_before_pickup_alerts(text,jsonb) from public,anon,authenticated;

create function public.sn_dispatch(action text,details jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid();
  result jsonb;
  tracking jsonb;
begin
  if viewer is null then raise insufficient_privilege; end if;

  if action = 'ready' then
    if not coalesce(details->>'id' ~ '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',false)
      then raise invalid_parameter_value; end if;
    perform pg_advisory_xact_lock(86114465);
    update public.sn_driver_dispatch d set ready_at=coalesce(d.ready_at,now())
    where d.id=(details->>'id')::uuid and d.state='paid' and d.picked_up_at is null
      and exists (
        select 1 from public.vendors v
        where v.id=d.payload#>>'{vendor,id}' and v.owner_id=viewer
      );
    if not found then return jsonb_build_object('error','assignment_changed'); end if;
    result:=public.sn_dispatch_before_pickup_alerts('poll','{}');
  else
    result:=public.sn_dispatch_before_pickup_alerts(action,details);
  end if;

  if not result ? 'tracking' then return result; end if;
  -- Enrich only orders that the existing participant-scoped tracking view returned.
  select coalesce(jsonb_agg(o.row || jsonb_build_object('ready_at',d.ready_at) order by o.position),'[]')
  into tracking
  from jsonb_array_elements(result->'tracking') with ordinality as o(row,position)
  join public.sn_driver_dispatch d on d.id=(o.row->>'id')::uuid;
  return result || jsonb_build_object('tracking',tracking);
end $$;

revoke all on function public.sn_dispatch(text,jsonb) from public,anon;
grant execute on function public.sn_dispatch(text,jsonb) to authenticated;
