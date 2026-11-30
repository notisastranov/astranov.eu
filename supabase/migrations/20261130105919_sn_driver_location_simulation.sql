alter table public.sn_driver_presence
  add column simulation_session uuid,
  add column simulation_until timestamptz;

alter function public.sn_dispatch(text,jsonb) rename to sn_dispatch_before_driver_simulation;
revoke all on function public.sn_dispatch_before_driver_simulation(text,jsonb) from public,anon,authenticated;

create function public.sn_dispatch(action text,details jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid();
  session_id uuid;
  current_session uuid;
  session_until timestamptz;
  lat double precision;
  lng double precision;
begin
  if viewer is null then raise insufficient_privilege; end if;

  if action in ('presence','create','simulation_start','simulation_move','simulation_stop') then
    -- Use the existing dispatch lock before reading or changing shared presence.
    perform pg_advisory_xact_lock(86114465);
  end if;
  select p.simulation_session,p.simulation_until into current_session,session_until
  from public.sn_driver_presence p where p.account=viewer;

  if action='simulation_stop' then
    update public.sn_driver_presence
    set simulation_session=null,simulation_until=null,seen='-infinity'
    where account=viewer and simulation_session is not null
      and (details->>'session' is null or simulation_session::text=details->>'session');
    return jsonb_build_object('ok',true);
  end if;

  if action in ('simulation_start','simulation_move') then
    if not public.sn_map_admin(viewer) or not public.sn_driver_approved(viewer) then
      raise insufficient_privilege;
    end if;
    if not coalesce(details->>'session' ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$',false) then
      raise invalid_parameter_value;
    end if;
    session_id := (details->>'session')::uuid;

    if action='simulation_move' and current_session is distinct from session_id then
      return jsonb_build_object('error','simulation_expired');
    elsif session_until>clock_timestamp() and current_session<>session_id then
      return jsonb_build_object('error','simulation_elsewhere');
    end if;

    if jsonb_typeof(details->'lat') is distinct from 'number'
      or jsonb_typeof(details->'lng') is distinct from 'number' then
      raise invalid_parameter_value;
    end if;
    lat := (details->>'lat')::double precision;
    lng := (details->>'lng')::double precision;
    if not (lat between -90 and 90 and lng between -180 and 180) then
      raise invalid_parameter_value;
    end if;

    insert into public.sn_driver_presence(account,lat,lng,seen,simulation_session,simulation_until)
    values(viewer,lat,lng,clock_timestamp(),session_id,clock_timestamp()+interval '20 seconds')
    on conflict (account) do update set lat=excluded.lat,lng=excluded.lng,seen=excluded.seen,
      simulation_session=excluded.simulation_session,simulation_until=excluded.simulation_until;
    if action='simulation_start' then
      update public.sn_fleet_map_positions set seen='-infinity' where account=viewer;
      return jsonb_build_object('ok',true);
    end if;
    return public.sn_dispatch_before_driver_simulation('poll','{}') || jsonb_build_object('simulation_locked',true);
  end if;

  if current_session is not null then
    if action='presence' then
      return public.sn_dispatch_before_driver_simulation('poll','{}') || jsonb_build_object('simulation_locked',true);
    elsif action='create' then
      details := details-'driver_position';
    end if;
  end if;
  return public.sn_dispatch_before_driver_simulation(action,details) ||
    jsonb_build_object('simulation_locked',current_session is not null);
end;
$$;

revoke all on function public.sn_dispatch(text,jsonb) from public,anon,authenticated;
grant execute on function public.sn_dispatch(text,jsonb) to authenticated;

alter function public.sn_fleet_map(jsonb) rename to sn_fleet_map_before_driver_simulation;
revoke all on function public.sn_fleet_map_before_driver_simulation(jsonb) from public,anon,authenticated;

create function public.sn_fleet_map(data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid();
begin
  if viewer is null then raise insufficient_privilege; end if;
  if data->>'kind' in ('fleet-map','fleet-client-position') and data->'position' is not null and data->'position'<>'null'::jsonb then
    perform pg_advisory_xact_lock(86114465);
    if exists(select 1 from public.sn_driver_presence where account=viewer and simulation_session is not null) then
      if data->>'kind'='fleet-client-position' then
        return jsonb_build_object('ok',false,'error','simulation_active');
      end if;
      data := data-'position';
    end if;
  end if;
  return public.sn_fleet_map_before_driver_simulation(data);
end;
$$;

revoke all on function public.sn_fleet_map(jsonb) from public,anon,authenticated;
grant execute on function public.sn_fleet_map(jsonb) to authenticated;
