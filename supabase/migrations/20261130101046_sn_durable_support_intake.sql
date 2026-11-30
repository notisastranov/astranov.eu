alter table public.sn_support_cases
  alter column requester drop not null,
  add column intake_key text;

create index sn_support_cases_intake_idx on public.sn_support_cases (intake_key, created_at desc)
  where intake_key is not null;

grant select, insert on public.sn_support_cases to service_role;

create function public.sn_submit_support(
  submission uuid,
  requester_id uuid,
  client_fingerprint text,
  subject_line text,
  request_body text
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  existing public.sn_support_cases%rowtype;
begin
  subject_line := btrim(subject_line);
  request_body := btrim(request_body);
  if submission is null or client_fingerprint is null or client_fingerprint !~ '^[0-9a-f]{64}$'
    or subject_line is null or length(subject_line) not between 5 and 100
    or request_body is null or length(request_body) not between 10 and 1000 then
    raise invalid_parameter_value;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(client_fingerprint, 0));
  select * into existing from public.sn_support_cases where id = submission;
  if found then
    if existing.intake_key = client_fingerprint
      and existing.requester is not distinct from requester_id
      and existing.subject = subject_line and existing.body = request_body then
      return jsonb_build_object('ticket', submission);
    end if;
    return jsonb_build_object('error', 'conflict');
  end if;

  if (select count(*) from public.sn_support_cases
      where intake_key = client_fingerprint and created_at >= now() - interval '1 hour') >= 5 then
    return jsonb_build_object('error', 'rate_limited');
  end if;

  insert into public.sn_support_cases (id, requester, subject, body, intake_key)
  values (submission, requester_id, subject_line, request_body, client_fingerprint)
  on conflict (id) do nothing;
  if not found then return jsonb_build_object('error', 'conflict'); end if;
  return jsonb_build_object('ticket', submission);
end;
$$;

revoke all on function public.sn_submit_support(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.sn_submit_support(uuid, uuid, text, text, text) to service_role;
