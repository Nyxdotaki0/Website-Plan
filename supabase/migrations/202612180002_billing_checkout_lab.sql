-- Billing v1.4: STAGING ONLY. No live checkout or payment provider.
-- The disposable actor is bound to this exact Supabase project's signed JWT issuer.
begin;
do $preflight$
begin
  if (select count(*) from auth.users where lower(email)='billing-test@example.com' and email_confirmed_at is not null) <> 1
    or not exists(select 1 from public.nv_billing_entitlement_gate where singleton and not paid_access_enabled)
    or not exists(select 1 from public.nv_billing_processing_gate where singleton and not simulation_enabled)
    or exists(select 1 from public.nv_billing_plans where enabled)
    or exists(select 1 from public.nv_billing_approved_providers)
  then raise exception 'v1.4 requires the confirmed disposable test account and all payment switches disabled'; end if;
end;
$preflight$;

create table public.nv_billing_lab_config (
  singleton boolean primary key check(singleton),
  project_ref text not null check(project_ref='ygukpebocarfvhqbwlpg'),
  test_user_id uuid not null references auth.users(id) on delete cascade,
  enabled boolean not null default false
);
insert into public.nv_billing_lab_config(singleton,project_ref,test_user_id,enabled)
select true,'ygukpebocarfvhqbwlpg',id,true
from auth.users where lower(email)='billing-test@example.com' and email_confirmed_at is not null;
alter table public.nv_billing_lab_config enable row level security;
revoke all on public.nv_billing_lab_config from public,anon,authenticated,service_role;
grant select on public.nv_billing_lab_config to service_role;

-- Private command journal: one effect per client request UUID; reject changed replays.
create table public.nv_billing_lab_commands (
  request_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check(action in ('purchase','renew','cancel','fail','expire','refund')),
  requested_plan text,
  requested_subscription uuid,
  result_subscription uuid not null references public.nv_billing_subscriptions(id),
  created_at timestamptz not null default now()
);
create index nv_lab_command_actor_time on public.nv_billing_lab_commands(user_id,created_at desc);
alter table public.nv_billing_lab_commands enable row level security;
revoke all on public.nv_billing_lab_commands from public,anon,authenticated,service_role;

-- Not exposed to API roles. Every public lab RPC calls this check.
create function public.nv_billing_lab_actor() returns uuid
language plpgsql stable security invoker set search_path=''
as $body$
declare u uuid := auth.uid();
begin
  if auth.jwt()->>'iss' is distinct from 'https://ygukpebocarfvhqbwlpg.supabase.co/auth/v1'
    or auth.jwt()->>'role' is distinct from 'authenticated'
    or u is null
    or not exists (
      select 1 from public.nv_billing_lab_config l join auth.users a on a.id=l.test_user_id
      where l.singleton and l.enabled and l.project_ref='ygukpebocarfvhqbwlpg'
        and a.id=u and lower(a.email)='billing-test@example.com' and a.email_confirmed_at is not null
    )
  then raise exception 'Staging billing lab access denied' using errcode='42501'; end if;

  if not exists(select 1 from public.nv_billing_entitlement_gate where singleton and not paid_access_enabled)
    or not exists(select 1 from public.nv_billing_processing_gate where singleton and not simulation_enabled)
    or exists(select 1 from public.nv_billing_plans where enabled)
    or exists(select 1 from public.nv_billing_approved_providers)
    or public.nv_has_premium(u)
  then raise exception 'Billing lab locked: verify disabled gates and disposable Basic test account'; end if;
  return u;
end;
$body$;
revoke all on function public.nv_billing_lab_actor() from public,anon,authenticated,service_role;

create function public.nv_billing_lab_overview() returns jsonb
language plpgsql stable security definer set search_path=''
as $body$
declare u uuid := public.nv_billing_lab_actor(); v jsonb;
begin
  with lab_subs as (
    select s.id,s.plan_id,s.status,s.paid_through,s.auto_renews,s.updated_at,
      c.amount_minor,c.currency,
      (s.status in ('active','canceled','past_due') and s.paid_through>now()) as sandbox_access
    from public.nv_billing_subscriptions s
    join public.nv_billing_checkout_sessions c on c.id=s.checkout_session_id
    where s.user_id=u and c.user_id=u and s.provider='simulation' and c.provider='simulation'
      and c.provider_checkout_id like 'nv-lab-v14-%'
      and exists(select 1 from public.nv_billing_lab_commands l where l.user_id=u
        and l.action='purchase' and l.result_subscription=s.id)
    order by s.updated_at desc,s.id
    limit 50
  ), lab_events as (
    select e.subscription_id,e.event_kind,e.processing_outcome,e.recorded_at,s.plan_id
    from public.nv_billing_events e join lab_subs s on s.id=e.subscription_id
    where e.provider='simulation'
    order by e.recorded_at desc,e.provider_event_id limit 100
  )
  select jsonb_build_object(
    'environment','staging','projectRef','ygukpebocarfvhqbwlpg',
    'realPaymentsEnabled',false,'actualPremium',public.nv_has_premium(u),
    'plans',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'amount_minor',p.amount_minor,'currency',p.currency,'interval',p.billing_interval) order by p.amount_minor) from public.nv_billing_plans p where not p.enabled),'[]'::jsonb),
    'subscriptions',coalesce((select jsonb_agg(to_jsonb(s) order by s.updated_at desc,s.id) from lab_subs s),'[]'::jsonb),
    'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.recorded_at desc,e.subscription_id) from lab_events e),'[]'::jsonb)
  ) into v;
  return v;
end;
$body$;
revoke all on function public.nv_billing_lab_overview() from public,anon,authenticated,service_role;
grant execute on function public.nv_billing_lab_overview() to authenticated;

-- No caller-supplied account, provider, money, timestamps, revision or paid-through.
-- The private simulation switch opens only inside this atomic database transaction.
create function public.nv_billing_lab_action(
  p_request_id uuid,p_action text,p_plan_id text default null,p_subscription_id uuid default null
) returns jsonb
language plpgsql security definer set search_path=''
as $body$
declare
  u uuid;
  old public.nv_billing_lab_commands%rowtype;
  p public.nv_billing_plans%rowtype;
  c public.nv_billing_checkout_sessions%rowtype;
  s public.nv_billing_subscriptions%rowtype;
  token text;
  period interval;
  kind text;
  v_status text;
  paid timestamptz;
  ren boolean;
  rev bigint;
  result text;
  sid uuid;
begin
  u:=public.nv_billing_lab_actor();
  -- Serialize all commands and lock the switch before use. Recheck after the lock.
  perform 1 from public.nv_billing_lab_config where singleton for update;
  perform 1 from public.nv_billing_processing_gate where singleton for update;
  u:=public.nv_billing_lab_actor();
  if p_request_id is null or p_action is null
    or p_action not in ('purchase','renew','cancel','fail','expire','refund')
    or (p_action='purchase' and (p_subscription_id is not null or p_plan_id is null or p_plan_id not in ('premium_monthly','premium_annual')))
    or (p_action<>'purchase' and (p_subscription_id is null or p_plan_id is not null))
  then raise exception 'Invalid billing lab command'; end if;

  select * into old from public.nv_billing_lab_commands where request_id=p_request_id;
  if found then
    if old.user_id is distinct from u or old.action is distinct from p_action
      or old.requested_plan is distinct from p_plan_id or old.requested_subscription is distinct from p_subscription_id
    then raise exception 'Conflicting lab request replay'; end if;
    return jsonb_build_object('outcome','duplicate','subscriptionId',old.result_subscription,'environment','staging');
  end if;

  if (select count(*) from public.nv_billing_lab_commands where user_id=u and created_at>now()-interval '24 hours')>=100
    or (select count(*) from public.nv_billing_lab_commands where user_id=u)>=500
  then raise exception 'Billing lab command limit reached'; end if;

  if p_action='purchase' then
    select * into p from public.nv_billing_plans where id=p_plan_id and not enabled;
    if not found then raise exception 'Unknown lab plan'; end if;
    token:='nv-lab-v14-'||p_request_id::text;
    period:=case p.billing_interval when 'month' then interval '1 month' else interval '1 year' end;
    insert into public.nv_billing_checkout_sessions(user_id,plan_id,provider,amount_minor,currency,provider_checkout_id,expires_at)
      values(u,p.id,'simulation',p.amount_minor,p.currency,token,now()+interval '30 minutes')
      returning * into c;
    kind:='purchase'; v_status:='active'; paid:=now()+period; ren:=true; rev:=1;
  else
    select * into s from public.nv_billing_subscriptions where id=p_subscription_id and user_id=u and provider='simulation' for update;
    if not found then raise exception 'Lab subscription not found'; end if;
    select * into c from public.nv_billing_checkout_sessions where id=s.checkout_session_id and user_id=u and provider='simulation' for update;
    if not found or c.provider_checkout_id not like 'nv-lab-v14-%'
      or c.provider_checkout_id is distinct from s.provider_subscription_id or c.consumed_at is null
      or not exists(select 1 from public.nv_billing_lab_commands l where l.user_id=u and l.action='purchase' and l.result_subscription=s.id)
    then raise exception 'Not a v1.4 lab subscription'; end if;
    select * into p from public.nv_billing_plans where id=c.plan_id and not enabled;
    if not found then raise exception 'Unknown lab plan'; end if;

    token:=c.provider_checkout_id;
    period:=case p.billing_interval when 'month' then interval '1 month' else interval '1 year' end;
    rev:=s.source_revision+1;
    paid:=s.paid_through;
    ren:=s.auto_renews;

    if p_action='renew' and s.status in ('active','past_due') and ren and paid>now() then
      kind:='renewal'; v_status:='active'; paid:=paid+period;
    elsif p_action='fail' and s.status='active' and ren and paid>now() then
      kind:='decline'; v_status:='past_due';
    elsif p_action='cancel' and s.status in ('active','past_due') and ren and paid>now() then
      kind:='cancel'; v_status:='canceled'; ren:=false;
    elsif p_action='expire' and s.status in ('active','past_due','canceled') then
      kind:='expire'; v_status:='expired'; ren:=false; paid:=least(paid,now());
    elsif p_action='refund' and s.status in ('active','past_due','canceled','expired') then
      kind:='refund'; v_status:='refunded'; ren:=false;
    else
      raise exception 'Action not available for this subscription state';
    end if;
  end if;

  -- The v1.2 processor verifies checkout correlation, idempotency and revision.
  update public.nv_billing_processing_gate set simulation_enabled=true where singleton;
  result:=public.nv_billing_apply_snapshot(
    c.id,'simulation',token,token,'nv-lab-v14-event-'||p_request_id::text,
    c.plan_id,c.amount_minor,c.currency,kind,v_status,rev,paid,ren,
    coalesce(c.consumed_at,now())
  );
  update public.nv_billing_processing_gate set simulation_enabled=false where singleton;

  if result is distinct from (case when p_action='purchase' then 'created' else 'updated' end)
  then raise exception 'Unexpected lab transaction result'; end if;
  select id into sid from public.nv_billing_subscriptions where checkout_session_id=c.id;
  if sid is null or public.nv_has_premium(u) then raise exception 'Lab entitlement isolation failed'; end if;
  insert into public.nv_billing_lab_commands(request_id,user_id,action,requested_plan,requested_subscription,result_subscription)
    values(p_request_id,u,p_action,p_plan_id,p_subscription_id,sid);
  return jsonb_build_object('outcome',result,'subscriptionId',sid,'environment','staging');
end;
$body$;
revoke all on function public.nv_billing_lab_action(uuid,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.nv_billing_lab_action(uuid,text,text,uuid) to authenticated;
commit;
