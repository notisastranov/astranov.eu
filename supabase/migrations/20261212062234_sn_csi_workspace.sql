-- Private workspace. No grants to the browser on tables, worker functions or wallets.
create schema sn_csi;
revoke all on schema sn_csi from public, anon, authenticated;
grant usage on schema sn_csi to authenticated;

create table sn_csi.members (
 account uuid primary key references auth.users(id),
 login text not null check (login ~ '^[a-z0-9][a-z0-9-]{0,38}$'),
 proof uuid unique not null default gen_random_uuid()
);
create table sn_csi.work (
 id uuid primary key default gen_random_uuid(),
 account uuid not null references sn_csi.members,
 pr integer not null check(pr>0),
 summary text not null check(length(summary) between 5 and 240),
 state text not null default 'submitted' check(state in ('submitted','approved','declined','retired')),
 stream text check(stream in ('prepaid','collection')),
 submitted timestamptz not null default now(), approved timestamptz, ended timestamptz,
 unique(account,pr)
);
create unique index csi_approved_pr on sn_csi.work(pr) where approved is not null;
create index csi_stream on sn_csi.work(stream,approved) where approved is not null;
create table sn_csi.rewards (
 account uuid not null references sn_csi.members, sale uuid not null,
 stream text not null, settled timestamptz not null, base numeric not null, fee numeric not null,
 share numeric not null check(share>=0), primary key(sale,account)
);
create index csi_rewards_member on sn_csi.rewards(account);
create table sn_csi.credits (
 account uuid not null references sn_csi.members, amount numeric(16,2) not null check(amount>0),
 paid timestamptz not null default clock_timestamp(), primary key(account,paid)
);
create table sn_csi.examples (
 phrase text primary key check(length(phrase) between 4 and 100),
 intent text not null check(intent in ('tasks','wallet','fleet','map','bookings','build','next')),
 taught timestamptz not null default now()
);
insert into sn_csi.examples(phrase,intent) values
 ('show the dispatch board','tasks'),('check my deliveries','tasks'),
 ('check my funds','wallet'),('how much can i spend','wallet'),
 ('connected machines','fleet'),('devices sharing resources','fleet'),
 ('my surroundings','map'),('current position','map'),
 ('reserve a spot','bookings'),('available spaces','bookings'),
 ('current release','build'),('software revision','build'),
 ('anything urgent','next'),('what needs my attention','next');
create table sn_csi.requests (
 id uuid primary key, author uuid not null references auth.users(id),
 instruction text not null check(length(instruction) between 5 and 1800),
 state text not null default 'queued' check(state in ('queued','working','cancelled','review','blocked','done')),
 created timestamptz not null default clock_timestamp(), changed timestamptz not null default clock_timestamp(),
 run uuid, result text
);
create index csi_by_author on sn_csi.requests(author,created desc);
create unique index csi_request_ref on sn_csi.requests((left(id::text,8)));
create index csi_by_state on sn_csi.requests(state,created);
alter table sn_csi.members enable row level security;
alter table sn_csi.work enable row level security;
alter table sn_csi.rewards enable row level security;
alter table sn_csi.credits enable row level security;
alter table sn_csi.examples enable row level security;
alter table sn_csi.requests enable row level security;
revoke all on all tables in schema sn_csi from public,anon,authenticated;

-- The connected worker claims one request at a time. Never interpret text as SQL.
create function sn_csi.take() returns jsonb language plpgsql set search_path='' as $$
declare item jsonb;
begin
 update sn_csi.requests set state='blocked',result='Worker timed out. Check the branch before resubmitting.',changed=now()
 where state='working' and changed<now()-interval '2 hours';
 update sn_csi.requests set state='cancelled',changed=now(),result='Admin access ended.'
 where state='queued' and not public.sn_map_admin(author);
 update sn_csi.requests r set state='working',run=gen_random_uuid(),changed=clock_timestamp()
 where r.id=(select id from sn_csi.requests where state='queued' order by created limit 1 for update skip locked)
 returning jsonb_build_object('id',r.id,'run',r.run,'instruction',r.instruction) into item;
 return item;
end $$;
create function sn_csi.finish(ticket uuid,lease uuid,outcome text,note text) returns boolean
language plpgsql set search_path='' as $$
begin
 if outcome not in ('done','review','blocked') or nullif(trim(note),'') is null then raise invalid_parameter_value; end if;
 update sn_csi.requests set state=outcome,result=left(note,600),changed=clock_timestamp()
 where id=ticket and run=lease and state='working';
 return found;
end $$;

-- Only server-settled marketplace orders qualify. Approval at purchase time
-- governs attribution. The final settlement timestamp governs the payout day.
create function sn_csi.unpaid() returns table(
 account uuid,sale uuid,stream text,settled timestamptz,base numeric,fee numeric,share numeric
) language sql stable set search_path='' as $$
 with sales as (
  select h.id,'prepaid' stream,h.created at_sale,
   (select max(t.created) from public.sn_order_statements t where t.order_id=h.id and t.decision='delivered') settled,
   h.goods+h.delivery base,h.total-h.goods-h.delivery fee
  from public.sn_order_holds h where h.state='delivered'
  union all
  select m.order_id,'collection',m.created_at,greatest(m.created_at,v.created_at,d.created_at),
   v.amount+d.amount,round(i.platform_fee::numeric,2)
  from public.sn_marketplace_movements m
  join public.invoices i on i.id='INV-'||m.order_id::text and i.buyer_id=m.user_id
  join public.sn_marketplace_movements v on v.order_id=m.order_id and v.kind='vendor_payout'
  join public.sn_marketplace_movements d on d.order_id=m.order_id and d.kind='driver_payout'
  where m.kind='delivery_collection' and i.status='issued' and i.currency='AVC'
   and -m.amount=v.amount+d.amount+round(i.platform_fee::numeric,2)
   and not exists(select 1 from public.sn_order_holds h where h.id=m.order_id)
 ), eligible as (
  select distinct s.id,s.stream,s.settled,s.base,s.fee,w.account
  from sales s join sn_csi.work w on w.stream=s.stream and w.approved<=s.at_sale
   and (w.ended is null or w.ended>s.at_sale)
  where s.fee>0 and s.base>0 and s.fee=round(s.base*0.03,2) and s.settled is not null
   and not exists(select 1 from sn_csi.rewards r where r.sale=s.id)
 ), shares as (
  select *,count(*) over(partition by id) n,row_number() over(partition by id order by account) pos,
   round(base*1000000) units -- 1% of the pre-fee value, in hundred-millionths of an AV€
  from eligible
 )
 select account,id,stream,settled,base,fee,(div(units,n)+case when pos<=mod(units,n) then 1 else 0 end)/100000000
 from shares
$$;

-- One atomic batch. Replays and concurrent runs cannot pay an order twice.
-- Carry fractions of a cent until a later credit. Missed dates catch up.
create function sn_csi.midnight() returns integer language plpgsql set search_path='' as $$
declare
 cutoff timestamptz:=date_trunc('day',now() at time zone 'Europe/Athens') at time zone 'Europe/Athens';
 credited integer;
begin
 perform pg_advisory_xact_lock(hashtextextended('sn_csi.midnight',4510));
 if not exists(select from sn_csi.work where approved is not null) then return 0; end if;
 insert into sn_csi.rewards(account,sale,stream,settled,base,fee,share)
 select account,sale,stream,settled,base,fee,share from sn_csi.unpaid() where settled<cutoff
 on conflict do nothing;
 with totals as (
  select r.account,trunc(sum(r.share)-coalesce((select sum(c.amount) from sn_csi.credits c where c.account=r.account),0),2) due
  from sn_csi.rewards r group by r.account
 ), credits as (
  insert into sn_csi.credits(account,amount)
  select account,due from totals where due>0 returning account,amount
 )
 insert into public.balance_ledger(user_id,balance,updated_at)
 select account,amount,now() from credits order by account
 on conflict(user_id) do update set balance=coalesce(public.balance_ledger.balance,0)+excluded.balance,updated_at=now();
 get diagnostics credited=row_count;
 return credited;
end $$;

create function sn_csi.workspace(data jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid:=auth.uid(); op text:=data->>'action'; founder boolean; staff boolean;
 member sn_csi.members%rowtype; entry sn_csi.work%rowtype; ticket uuid;
 earned numeric:=0; paid_out numeric:=0; sales_count bigint:=0;
 phrase0 text:=lower(trim(data->>'phrase')); msg text:=trim(data->>'message');
begin
 if me is null or not exists(select 1 from auth.sessions s where s.user_id=me
  and s.id=(auth.jwt()->>'session_id')::uuid and (s.not_after is null or s.not_after>now())) then raise insufficient_privilege; end if;
 founder:=exists(select 1 from auth.users where id=me and email_confirmed_at is not null and lower(email)='notisastranov@gmail.com');
 staff:=public.sn_map_admin(me);
 if op in ('csi_learn','csi_forget','csi_examples') then
  if op<>'csi_examples' and not founder then raise insufficient_privilege; end if;
  if op='csi_learn' then
   if phrase0 ~* '(password|secret|bearer |api[ _-]?key|@|https?://|[0-9]{7})' then return jsonb_build_object('error','sensitive'); end if;
   insert into sn_csi.examples(phrase,intent) values(phrase0,data->>'intent')
   on conflict(phrase) do update set intent=excluded.intent,taught=now();
  elsif op='csi_forget' then delete from sn_csi.examples where phrase=phrase0;
  end if;
  return jsonb_build_object('ok',true,'examples',coalesce((select jsonb_agg(x) from
    (select phrase,intent from sn_csi.examples order by taught desc,phrase limit 160) x),'[]'));
 end if;
 if op in ('csi_send','csi_status','csi_cancel') then
  if not staff then raise insufficient_privilege; end if;
  if op='csi_send' then
   if msg ~* '(bearer [a-z0-9._-]{8}|(secret|password|api[ _-]?key)\s*[:=]|sk-[a-z0-9_-]{20})' then return jsonb_build_object('error','sensitive'); end if;
   ticket:=(data->>'id')::uuid;
   perform pg_advisory_xact_lock(hashtextextended(me::text,4510));
   if exists(select from sn_csi.requests where author=me and state in ('queued','working') and instruction=msg) then
    select id into ticket from sn_csi.requests where author=me and state in ('queued','working') and instruction=msg limit 1;
   elsif (select count(*) from sn_csi.requests where author=me and created>now()-interval '1 hour')>=12 then
    return jsonb_build_object('error','rate_limit');
   else
    insert into sn_csi.requests(id,author,instruction) values(ticket,me,msg) on conflict do nothing;
    if not found and not exists(select from sn_csi.requests where id=ticket and author=me and instruction=msg)
     then raise invalid_parameter_value; end if;
   end if;
  elsif op='csi_cancel' then
   update sn_csi.requests set state='cancelled',changed=now() where (author=me or founder) and state='queued'
    and left(id::text,8)=lower(data->>'ref');
   if not found then return jsonb_build_object('error','not_queued'); end if;
  end if;
  return jsonb_build_object('ok',true,'ticket',ticket,'items',coalesce((select jsonb_agg(x) from
   (select left(id::text,8) ref,instruction,state,changed,result from sn_csi.requests where (founder or author=me)
    and (nullif(data->>'ref','') is null or op='csi_cancel' or left(id::text,8)=lower(data->>'ref'))
    order by changed desc limit 12) x),'[]'));
 end if;

 if op='dev_join' then
  if founder then raise insufficient_privilege; end if;
  insert into sn_csi.members(account,login) values(me,lower(trim(data->>'login')))
   on conflict(account) do update set login=excluded.login
   where not exists(select from sn_csi.work where account=me and state in ('submitted','approved'));
 elsif op in ('dev_verify','dev_approve','dev_decline','dev_retire') then
  if not founder then raise insufficient_privilege; end if;
  select * into entry from sn_csi.work where id=(data->>'id')::uuid for update;
  if not found or entry.account=me or entry.state<>(case when op='dev_retire' then 'approved' else 'submitted' end)
   then return jsonb_build_object('error','unavailable'); end if;
  if op='dev_verify' then
   return (select jsonb_build_object('ok',true,'pr',entry.pr,'login',login,'proof',proof) from sn_csi.members where account=entry.account);
  elsif op='dev_approve' then
   if data->>'stream' is null then raise invalid_parameter_value; end if;
   update sn_csi.work set state='approved',approved=clock_timestamp(),stream=data->>'stream' where id=entry.id;
  elsif op='dev_decline' then update sn_csi.work set state='declined' where id=entry.id;
  else update sn_csi.work set state='retired',ended=clock_timestamp() where id=entry.id; end if;
 elsif op not in ('dev_home','dev_submit') or op is null then raise invalid_parameter_value;
 end if;
 select * into member from sn_csi.members where account=me for update;
 if found then
  if op='dev_submit' then
   if (select count(*) from sn_csi.work where account=me and state='submitted')>=5 then return jsonb_build_object('error','limit'); end if;
   insert into sn_csi.work(account,pr,summary) values(me,(data->>'pr')::integer,trim(data->>'summary'));
  end if;
  if exists(select from sn_csi.work where account=me and approved is not null) then
   select coalesce(sum(x.share),0),count(*) into earned,sales_count from (
    select share from sn_csi.rewards where account=me
    union all select share from sn_csi.unpaid() where account=me
   ) x;
   select coalesce(sum(amount),0) into paid_out from sn_csi.credits where account=me;
  end if;
 elsif op='dev_submit' then raise insufficient_privilege;
 end if;
 return jsonb_build_object('ok',true,'owner',founder,'login',member.login,'proof',member.proof,
  'earned',earned,'credited',paid_out,'pending',earned-paid_out,'orders',sales_count,
  'credits',coalesce((select jsonb_agg(x) from (select amount,paid from sn_csi.credits where account=me order by paid desc limit 10)x),'[]'),
  'work',coalesce((select jsonb_agg(x) from (
    select w.id,w.pr,w.summary,w.state,w.stream,w.submitted,m.login,w.account=me mine
    from sn_csi.work w join sn_csi.members m on m.account=w.account where w.account=me or (founder and w.state in ('submitted','approved'))
    order by (w.state='submitted') desc,w.submitted desc) x),'[]'));
end $$;

revoke all on all functions in schema sn_csi from public,anon,authenticated;
grant execute on function sn_csi.workspace(jsonb) to authenticated;
create function public.sn_csi_workspace(data jsonb) returns jsonb language sql security invoker
 set search_path='' as $$select sn_csi.workspace(data)$$;
revoke all on function public.sn_csi_workspace(jsonb) from public,anon;
grant execute on function public.sn_csi_workspace(jsonb) to authenticated;

-- pg_cron runs in UTC. Only one of these two instants is midnight in Greece.
select cron.schedule('sn-csi-midnight','0 21,22 * * *',
  $job$select sn_csi.midnight() where extract(hour from now() at time zone 'Europe/Athens')=0$job$);
