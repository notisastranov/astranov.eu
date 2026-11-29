create table public.sn_resource_fleets (
  account uuid primary key references auth.users(id) on delete cascade,
  limits jsonb not null default '{"battery":30,"ram":30,"cpu":30,"network":30,"storage":30}',
  linked boolean not null default false,
  controller uuid
);

create table public.sn_resource_devices (
  account uuid not null references auth.users(id) on delete cascade,
  device uuid not null,
  label text not null,
  limits jsonb not null default '{"battery":30,"ram":30,"cpu":30,"network":30,"storage":30}',
  linked boolean not null default false,
  available boolean not null default false,
  background boolean not null default false,
  last_seen timestamptz not null default now(),
  primary key (account, device)
);

create table public.sn_resource_meter_periods (
  account uuid not null references auth.users(id) on delete cascade,
  period_start timestamptz not null,
  period_end timestamptz not null check (period_end > period_start),
  contributed numeric(14,4) not null check (contributed between 0 and 9999999999.9999),
  consumed numeric(14,4) not null check (consumed between 0 and 9999999999.9999),
  reward numeric(14,2) generated always as (round(greatest(contributed - consumed, 0) * 0.03, 2)) stored,
  due numeric(14,2) generated always as (round(greatest(consumed - contributed, 0) * 1.03, 2)) stored,
  settled_at timestamptz,
  primary key (account, period_start)
);

alter table public.sn_resource_fleets enable row level security;
alter table public.sn_resource_devices enable row level security;
alter table public.sn_resource_meter_periods enable row level security;
revoke all on public.sn_resource_fleets, public.sn_resource_devices, public.sn_resource_meter_periods from public, anon, authenticated;
revoke insert, update, delete on public.sn_resource_meter_periods from service_role;
grant select on public.sn_resource_meter_periods to service_role;

-- Metering services submit verified value in AV€. The period is immutable and can be retried.
create function public.sn_book_resource_period(
  subject uuid, from_time timestamptz, to_time timestamptz, contribution numeric, usage_value numeric
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  entry public.sn_resource_meter_periods%rowtype;
begin
  if auth.role() is distinct from 'service_role' then raise insufficient_privilege; end if;
  if to_time > now() or from_time >= to_time then raise invalid_parameter_value; end if;
  perform pg_advisory_xact_lock(hashtextextended(subject::text, 611290002));
  if exists(select 1 from public.sn_resource_meter_periods
    where account=subject and period_start<>from_time and period_start<to_time and period_end>from_time) then
    raise exclusion_violation;
  end if;

  insert into public.sn_resource_meter_periods(account, period_start, period_end, contributed, consumed)
    values(subject, from_time, to_time, contribution, usage_value)
    on conflict(account, period_start) do nothing;
  select * into entry from public.sn_resource_meter_periods
    where account=subject and period_start=from_time for update;
  if entry.period_end is distinct from to_time or entry.contributed is distinct from round(contribution,4)
    or entry.consumed is distinct from round(usage_value,4) then raise unique_violation; end if;
  if entry.settled_at is not null then return to_jsonb(entry); end if;

  if entry.due > 0 then
    update public.balance_ledger set balance=balance-entry.due,updated_at=now()
      where user_id=subject and balance>=entry.due;
    if not found then return to_jsonb(entry); end if;
  elsif entry.reward > 0 then
    insert into public.balance_ledger(user_id,balance) values(subject,entry.reward)
      on conflict(user_id) do update set balance=public.balance_ledger.balance+excluded.balance,updated_at=now();
  end if;
  update public.sn_resource_meter_periods set settled_at=now()
    where account=subject and period_start=from_time returning * into entry;
  return to_jsonb(entry);
end $$;

revoke all on function public.sn_book_resource_period(uuid,timestamptz,timestamptz,numeric,numeric) from public, anon, authenticated;
grant execute on function public.sn_book_resource_period(uuid,timestamptz,timestamptz,numeric,numeric) to service_role;

create function public.sn_resource_fleet(action text, details jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  device_id uuid := (details->>'device')::uuid;
  submitted jsonb := details->'limits';
  fleet public.sn_resource_fleets%rowtype;
  local_device public.sn_resource_devices%rowtype;
  devices jsonb;
  metering jsonb;
begin
  if me is null then raise insufficient_privilege; end if;
  if device_id is null or action not in ('heartbeat','device','fleet') then raise invalid_parameter_value; end if;
  if action in ('device','fleet') then
    if jsonb_typeof(submitted) is distinct from 'object' then raise invalid_parameter_value; end if;
    if (select count(*) from jsonb_each(submitted)) <> 5 or not
       (submitted ?& array['battery','ram','cpu','network','storage']) or exists(
         select 1 from jsonb_each(submitted) item where jsonb_typeof(item.value) <> 'number'
           or item.value::text !~ '^(100|[0-9]{1,2})$'
       ) then raise invalid_parameter_value; end if;
  end if;

  insert into public.sn_resource_fleets(account) values(me) on conflict do nothing;
  insert into public.sn_resource_devices(account,device,label,background)
    values(me,device_id,left(coalesce(nullif(details->>'label',''),'Browser'),40),details->>'background' is not distinct from 'true')
    on conflict(account,device) do update set last_seen=now(),background=excluded.background;
  if action='device' then
    update public.sn_resource_devices set limits=submitted,
      linked=details->>'linked' is not distinct from 'true', available=details->>'available' is not distinct from 'true'
      where account=me and device=device_id;
  elsif action='fleet' then
    update public.sn_resource_fleets set limits=submitted,linked=details->>'linked' is not distinct from 'true',controller=device_id
      where account=me;
  end if;

  select * into local_device from public.sn_resource_devices where account=me and device=device_id;
  select * into fleet from public.sn_resource_fleets where account=me;
  select coalesce(jsonb_agg(to_jsonb(d) order by d.last_seen desc), '[]') into devices from (
    select device, label, available, last_seen, last_seen > now()-interval '2 minutes' as online, background
    from public.sn_resource_devices where account=me and device<>device_id order by last_seen desc limit 50
  ) d;
  select to_jsonb(m) into metering from (
    select period_start,period_end,contributed,consumed,reward,due,settled_at
    from public.sn_resource_meter_periods where account=me and period_end <= now() order by period_end desc limit 1
  ) m;
  return jsonb_build_object('ok',true,'device',jsonb_build_object('limits',local_device.limits,'linked',local_device.linked,'available',local_device.available),
    'fleet',jsonb_build_object('limits',fleet.limits,'linked',fleet.linked),'devices',devices,'metering',metering,
    'effectiveLimits',case when fleet.controller is not null and fleet.controller<>device_id then fleet.limits else local_device.limits end,
    'fleetManaged',fleet.controller is not null and fleet.controller<>device_id);
end $$;

revoke all on function public.sn_resource_fleet(text,jsonb) from public, anon;
grant execute on function public.sn_resource_fleet(text,jsonb) to authenticated;
