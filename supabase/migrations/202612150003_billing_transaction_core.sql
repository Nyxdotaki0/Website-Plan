-- v1.2: isolated transaction processor; only simulation is implemented.
-- Apply in staging only. No live adapter, checkout route or webhook is enabled.
begin;
create table public.nv_billing_processing_gate (
  singleton boolean primary key default true check (singleton),
  simulation_enabled boolean not null default false
);
insert into public.nv_billing_processing_gate(singleton,simulation_enabled) values(true,false);
alter table public.nv_billing_processing_gate enable row level security;
revoke all on public.nv_billing_processing_gate from public,anon,authenticated,service_role;
grant select on public.nv_billing_processing_gate to service_role;

alter table public.nv_billing_events add column normalized_snapshot jsonb;
alter table public.nv_billing_events add column processing_outcome text
  check (processing_outcome in ('created','updated','stale','unchanged'));

-- Trusted backend only. Inputs are authoritative snapshots, NOT raw webhook data.
-- This release accepts ONLY simulation, and only while the DB operator opens the gate.
create function public.nv_billing_apply_snapshot(
  p_checkout_id uuid, p_provider text, p_provider_checkout_id text,
  p_provider_subscription_id text, p_event_id text, p_plan_id text,
  p_amount_minor integer, p_currency text, p_kind text, p_status text,
  p_revision bigint, p_paid_through timestamptz, p_auto_renews boolean,
  p_checkout_completed_at timestamptz
) returns text
language plpgsql security invoker set search_path = ''
as $body$
declare
  c public.nv_billing_checkout_sessions%rowtype;
  s public.nv_billing_subscriptions%rowtype;
  e public.nv_billing_events%rowtype;
  payload jsonb;
  outcome text;
  sub_id uuid;
begin
  if p_provider is distinct from 'simulation' or not exists (
    select 1 from public.nv_billing_processing_gate where singleton and simulation_enabled
  ) then raise exception 'Billing processing disabled'; end if;
  if p_checkout_id is null or p_provider_checkout_id is null or p_provider_subscription_id is null or p_event_id is null
    or length(p_provider_checkout_id) not between 1 and 256
    or length(p_provider_subscription_id) not between 1 and 256
    or length(p_event_id) not between 1 and 256
    or p_plan_id is null or p_amount_minor is null or p_amount_minor <= 0
    or p_currency is distinct from 'USD' or p_revision is null or p_revision <= 0
    or p_auto_renews is null or p_kind is null or p_status is null
    or p_kind not in ('purchase','renewal','decline','cancel','expire','refund','dispute','reactivate','reconcile')
    or p_status not in ('pending','active','past_due','canceled','expired','refunded','disputed')
    or (p_status in ('active','past_due','canceled') and p_paid_through is null)
    or (p_status in ('canceled','expired','refunded','disputed') and p_auto_renews)
    or (p_paid_through is not null and not isfinite(p_paid_through))
    or p_checkout_completed_at is null or not isfinite(p_checkout_completed_at)
    then raise exception 'Invalid billing snapshot'; end if;
  if not (p_kind = 'reconcile' or
    (p_kind in ('purchase','renewal','reactivate') and p_status='active') or
    (p_kind='decline' and p_status in ('pending','past_due')) or
    (p_kind='cancel' and p_status='canceled') or
    (p_kind='expire' and p_status='expired') or
    (p_kind='refund' and p_status='refunded') or
    (p_kind='dispute' and p_status='disputed')) then
    raise exception 'Event and state mismatch';
  end if;
  payload := jsonb_build_object('checkout',p_checkout_id,'provider',p_provider,
    'provider_checkout',p_provider_checkout_id,'subscription',p_provider_subscription_id,
    'event',p_event_id,'plan',p_plan_id,'amount',p_amount_minor,'currency',p_currency,
    'kind',p_kind,'status',p_status,'revision',p_revision,
    'paid_through_epoch',extract(epoch from p_paid_through),'auto_renews',p_auto_renews,
    'completed_epoch',extract(epoch from p_checkout_completed_at));
  -- Serialize replays across checkout IDs, then serialize all events for one checkout.
  perform pg_advisory_xact_lock(hashtextextended(p_provider || ':' || p_event_id, 0));
  select * into e from public.nv_billing_events where provider=p_provider and provider_event_id=p_event_id;
  if found then
    if e.normalized_snapshot is distinct from payload then raise exception 'Conflicting event replay'; end if;
    return 'duplicate';
  end if;
  select * into c from public.nv_billing_checkout_sessions where id=p_checkout_id for update;
  if not found or c.user_id is null or c.provider is distinct from p_provider
    or c.provider_checkout_id is distinct from p_provider_checkout_id
    or c.plan_id is distinct from p_plan_id or c.amount_minor is distinct from p_amount_minor
    or c.currency is distinct from p_currency or p_checkout_completed_at < c.created_at
    or p_checkout_completed_at > c.expires_at or p_checkout_completed_at > now()
    then raise exception 'Checkout binding mismatch'; end if;
  select * into s from public.nv_billing_subscriptions where checkout_session_id=c.id for update;
  if not found then
    if c.consumed_at is not null or p_kind <> 'purchase' or p_status <> 'active'
      or p_paid_through <= p_checkout_completed_at then raise exception 'Initial purchase required'; end if;
    insert into public.nv_billing_subscriptions(user_id,checkout_session_id,plan_id,provider,provider_subscription_id,status,paid_through,auto_renews,source_revision)
      values(c.user_id,c.id,c.plan_id,p_provider,p_provider_subscription_id,p_status,p_paid_through,p_auto_renews,p_revision)
      returning id into sub_id;
    update public.nv_billing_checkout_sessions set consumed_at=p_checkout_completed_at where id=c.id;
    outcome := 'created';
  else
    sub_id := s.id;
    if c.consumed_at is distinct from p_checkout_completed_at or s.user_id is distinct from c.user_id
      or s.provider is distinct from p_provider or s.plan_id is distinct from c.plan_id
      or s.provider_subscription_id is distinct from p_provider_subscription_id then raise exception 'Subscription identity mismatch'; end if;
    if p_revision < s.source_revision then outcome := 'stale';
    elsif p_revision = s.source_revision then
      if s.status is distinct from p_status or s.paid_through is distinct from p_paid_through
        or s.auto_renews is distinct from p_auto_renews then raise exception 'Conflicting provider revision'; end if;
      outcome := 'unchanged';
    else
      -- A second purchase cannot replace an already-consumed checkout.
      if p_kind='purchase' then raise exception 'Checkout already consumed'; end if;
      update public.nv_billing_subscriptions set status=p_status,paid_through=p_paid_through,
        auto_renews=p_auto_renews,source_revision=p_revision,updated_at=now() where id=s.id;
      outcome := 'updated';
    end if;
  end if;
  insert into public.nv_billing_events(provider,provider_event_id,subscription_id,source_revision,event_kind,normalized_snapshot,processing_outcome)
    values(p_provider,p_event_id,sub_id,p_revision,p_kind,payload,outcome);
  return outcome;
end;
$body$;
revoke all on function public.nv_billing_apply_snapshot(uuid,text,text,text,text,text,integer,text,text,text,bigint,timestamptz,boolean,timestamptz) from public,anon,authenticated;
grant execute on function public.nv_billing_apply_snapshot(uuid,text,text,text,text,text,integer,text,text,text,bigint,timestamptz,boolean,timestamptz) to service_role;
commit;
