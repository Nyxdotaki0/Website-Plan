-- v1.6–v1.9 processor-readiness pack. STAGING ONLY. No external webhook endpoint or live provider.
begin;
do $preflight$
begin
  if to_regclass('public.nv_billing_policy_lab_memberships') is null
    or not exists(select 1 from public.nv_billing_lab_config l join auth.users a on a.id=l.test_user_id
      where l.singleton and l.enabled and l.project_ref='ygukpebocarfvhqbwlpg'
        and lower(a.email)='billing-test@example.com' and a.email_confirmed_at is not null and not public.nv_has_premium(a.id))
    or not exists(select 1 from public.nv_billing_entitlement_gate where singleton and not paid_access_enabled)
    or not exists(select 1 from public.nv_billing_processing_gate where singleton and not simulation_enabled)
    or exists(select 1 from public.nv_billing_approved_providers)
    or exists(select 1 from public.nv_billing_plans where enabled)
  then raise exception 'Readiness pack requires v1.5 isolated staging, confirmed test user and disabled payments'; end if;
end;
$preflight$;
-- pgcrypto may already be installed in a different schema. Do not relocate it.
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create table public.nv_billing_ready_config (
  singleton boolean primary key check(singleton),
  enabled boolean not null default true,
  signing_key bytea not null check(octet_length(signing_key)=32)
);
do $crypto$
declare ext_schema text;
begin
  select n.nspname into strict ext_schema from pg_extension e join pg_namespace n on n.oid=e.extnamespace where e.extname='pgcrypto';
  execute format('insert into public.nv_billing_ready_config(singleton,signing_key) values(true,%I.gen_random_bytes(32))',ext_schema);
  execute format('create function public.nv_ready_hmac(data bytea, signing_key bytea) returns bytea language sql immutable security invoker set search_path='''' as %L',
    format('select %I.hmac($1,$2,''sha256'')',ext_schema));
end;
$crypto$;
revoke all on function public.nv_ready_hmac(bytea,bytea) from public,anon,authenticated,service_role;

create table public.nv_billing_ready_cases (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  checkout_id uuid not null unique references public.nv_billing_checkout_sessions(id),
  completed_at timestamptz not null,
  created_at timestamptz not null default now()
);
-- The simulator is the authoritative state source, not the incoming notification.
create table public.nv_billing_ready_source_events (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.nv_billing_ready_cases(id) on delete cascade,
  revision bigint not null check(revision>0),
  event_kind text not null check(event_kind in ('purchase','renewal','decline','cancel','expire','refund','dispute')),
  status text not null check(status in ('active','past_due','canceled','expired','refunded','disputed')),
  paid_through timestamptz not null,
  auto_renews boolean not null,
  issued_at timestamptz not null default now(),
  unique(case_id,revision)
);
create table public.nv_billing_ready_receipts (
  event_id uuid primary key references public.nv_billing_ready_source_events(id) on delete cascade,
  payload_fingerprint bytea not null check(octet_length(payload_fingerprint)=32),
  status text not null check(status in ('retry','applied','needs_review')),
  deliveries integer not null default 1 check(deliveries>0),
  attempts integer not null default 0 check(attempts between 0 and 5),
  outcome text check(outcome in ('created','updated','stale','unchanged','duplicate')),
  last_error text check(last_error in ('simulated_interrupt','apply_failed','purchase_required')),
  reviewed_at timestamptz,
  updated_at timestamptz not null default now()
);
create table public.nv_billing_ready_notices (
  event_id uuid primary key references public.nv_billing_ready_source_events(id) on delete cascade,
  kind text not null check(kind in ('billing_purchase','billing_renewal','billing_cancelled','billing_payment_failed','billing_expired','billing_refunded','billing_disputed')),
  paid_through timestamptz not null,
  created_at timestamptz not null default now()
);
-- No recipient, send operation, or actual outbox rows. Every notice is preview only.
create table public.nv_billing_ready_commands (
  request_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  requested jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);
create index nv_ready_command_actor_time on public.nv_billing_ready_commands(user_id,created_at desc);
create index nv_ready_case_actor_time on public.nv_billing_ready_cases(user_id,created_at desc);
alter table public.nv_billing_ready_config enable row level security;
alter table public.nv_billing_ready_cases enable row level security;
alter table public.nv_billing_ready_source_events enable row level security;
alter table public.nv_billing_ready_receipts enable row level security;
alter table public.nv_billing_ready_notices enable row level security;
alter table public.nv_billing_ready_commands enable row level security;
revoke all on public.nv_billing_ready_config,public.nv_billing_ready_cases,public.nv_billing_ready_source_events,
  public.nv_billing_ready_receipts,public.nv_billing_ready_notices,public.nv_billing_ready_commands from public,anon,authenticated,service_role;

create function public.nv_ready_actor() returns uuid
language plpgsql stable security invoker set search_path=''
as $body$
declare u uuid:=public.nv_billing_lab_actor();
begin
  if not exists(select 1 from public.nv_billing_ready_config where singleton and enabled) then
    raise exception 'Processor readiness lab paused' using errcode='42501';
  end if;
  return u;
end;
$body$;
revoke all on function public.nv_ready_actor() from public,anon,authenticated,service_role;

-- Verify exact UTF-8 bytes and timestamp BEFORE parsing. This is a private simulation
-- protocol, not CCBill, Stripe, or another provider's signature specification.
create function public.nv_ready_receive(u uuid, raw text, stamp bigint, signature bytea, interrupt boolean default false)
returns jsonb language plpgsql security invoker set search_path=''
as $body$
declare
  secret bytea; mac bytea; diff integer:=0; i integer; epoch bigint:=floor(extract(epoch from clock_timestamp()))::bigint;
  envelope jsonb; eid uuid; f public.nv_billing_ready_source_events%rowtype; k public.nv_billing_ready_cases%rowtype;
  c public.nv_billing_checkout_sessions%rowtype; r public.nv_billing_ready_receipts%rowtype;
  fingerprint bytea; effect text; error_code text; notice_kind text; new_status text;
begin
  if raw is null or octet_length(raw)>4096 or stamp is null or stamp<epoch-300 or stamp>epoch+300
    or signature is null or octet_length(signature)<>32
  then return jsonb_build_object('delivery','rejected','reason','invalid_envelope_or_timestamp'); end if;
  select signing_key into secret from public.nv_billing_ready_config where singleton and enabled;
  if secret is null then return jsonb_build_object('delivery','rejected','reason','lab_paused'); end if;
  mac:=public.nv_ready_hmac(convert_to(stamp::text||'.'||raw,'UTF8'),secret);
  for i in 0..31 loop diff:=diff | (get_byte(mac,i) # get_byte(signature,i)); end loop;
  if diff<>0 then return jsonb_build_object('delivery','rejected','reason','invalid_signature'); end if;
  begin
    envelope:=raw::jsonb; eid:=(envelope->>'eventId')::uuid;
  exception when invalid_text_representation then
    return jsonb_build_object('delivery','rejected','reason','invalid_envelope');
  end;
  if eid is null or envelope is distinct from jsonb_build_object('environment','staging','provider','simulation','eventId',eid)
  then return jsonb_build_object('delivery','rejected','reason','invalid_envelope'); end if;
  select * into f from public.nv_billing_ready_source_events where id=eid;
  if not found then return jsonb_build_object('delivery','rejected','reason','unknown_source_event'); end if;
  select * into k from public.nv_billing_ready_cases where id=f.case_id and user_id=u for update;
  if not found then return jsonb_build_object('delivery','rejected','reason','unknown_source_event'); end if;
  select * into c from public.nv_billing_checkout_sessions where id=k.checkout_id and user_id=u and provider='simulation'
    and provider_checkout_id like 'nv-ready-v19-%' for update;
  if not found then return jsonb_build_object('delivery','rejected','reason','checkout_binding_failed'); end if;
  fingerprint:=sha256(convert_to(raw,'UTF8'));
  select * into r from public.nv_billing_ready_receipts where event_id=eid for update;
  if found then
    if r.payload_fingerprint is distinct from fingerprint then
      return jsonb_build_object('delivery','rejected','reason','conflicting_replay'); end if;
    update public.nv_billing_ready_receipts set deliveries=deliveries+1,updated_at=now() where event_id=eid;
    if r.status='applied' then return jsonb_build_object('delivery','duplicate','effect',r.outcome); end if;
    if r.attempts>=5 then return jsonb_build_object('delivery','needs_review','reason','retry_limit'); end if;
  else
    insert into public.nv_billing_ready_receipts(event_id,payload_fingerprint,status) values(eid,fingerprint,'retry') returning * into r;
  end if;
  update public.nv_billing_ready_receipts set attempts=attempts+1,reviewed_at=null where event_id=eid;
  if interrupt then error_code:='simulated_interrupt';
  elsif f.event_kind<>'purchase' and not exists(select 1 from public.nv_billing_subscriptions where checkout_session_id=c.id) then error_code:='purchase_required';
  else
    -- Nested transaction guarantees a failed apply cannot leave the gate open or half a payment.
    begin
      update public.nv_billing_processing_gate set simulation_enabled=true where singleton;
      effect:=public.nv_billing_apply_snapshot(c.id,'simulation',c.provider_checkout_id,c.provider_checkout_id,
        'nv-ready-v19-event-'||eid::text,c.plan_id,c.amount_minor,c.currency,f.event_kind,f.status,f.revision,f.paid_through,f.auto_renews,k.completed_at);
      update public.nv_billing_processing_gate set simulation_enabled=false where singleton;
      if effect not in ('created','updated','stale','unchanged','duplicate') or effect is null then raise exception 'Unexpected simulator result'; end if;
    exception when others then error_code:='apply_failed'; effect:=null; end;
  end if;
  if error_code is not null then
    new_status:=case when r.attempts+1>=5 then 'needs_review' else 'retry' end;
    update public.nv_billing_ready_receipts set status=new_status,last_error=error_code,updated_at=now() where event_id=eid;
    return jsonb_build_object('delivery',new_status,'reason',error_code);
  end if;
  if public.nv_has_premium(u) or exists(select 1 from public.nv_billing_processing_gate where simulation_enabled) then raise exception 'Readiness isolation failed'; end if;
  update public.nv_billing_ready_receipts set status='applied',outcome=effect,last_error=null,updated_at=now() where event_id=eid;
  if effect in ('created','updated') then
    notice_kind:=case f.event_kind when 'purchase' then 'billing_purchase' when 'renewal' then 'billing_renewal'
      when 'cancel' then 'billing_cancelled' when 'decline' then 'billing_payment_failed' when 'expire' then 'billing_expired'
      when 'refund' then 'billing_refunded' when 'dispute' then 'billing_disputed' end;
    if notice_kind is not null then
      insert into public.nv_billing_ready_notices(event_id,kind,paid_through) values(eid,notice_kind,f.paid_through) on conflict(event_id) do nothing;
    end if;
  end if;
  return jsonb_build_object('delivery','applied','effect',effect);
end;
$body$;
revoke all on function public.nv_ready_receive(uuid,text,bigint,bytea,boolean) from public,anon,authenticated,service_role;

-- Service-only closeout preflight for a FUTURE production deletion worker. Simulation
-- records never block a real account. Unknown providers and unresolved live states do.
create function public.nv_billing_account_closeout_status(p_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path=''
as $body$
declare open_checkouts bigint; unresolved bigint;
begin
  if p_user_id is null then raise exception 'Account required'; end if;
  select count(*) into open_checkouts from public.nv_billing_checkout_sessions c where c.user_id=p_user_id
    and c.provider !~ '^(simulation|sandbox|test)(_|-|$)' and c.consumed_at is null and c.expires_at>now();
  select count(*) into unresolved from public.nv_billing_subscriptions s where s.user_id=p_user_id
    and s.provider !~ '^(simulation|sandbox|test)(_|-|$)'
    and (s.auto_renews or s.status in ('pending','active','past_due','disputed')
      or not exists(select 1 from public.nv_billing_approved_providers a where a.provider=s.provider));
  return jsonb_build_object('safeToDelete',open_checkouts=0 and unresolved=0,'openCheckouts',open_checkouts,'unresolvedSubscriptions',unresolved);
end;
$body$;
revoke all on function public.nv_billing_account_closeout_status(uuid) from public,anon,authenticated,service_role;
grant execute on function public.nv_billing_account_closeout_status(uuid) to service_role;

-- Read-only closeout details for the owning member and verified billing staff.
-- Authorization follows the existing v1.3 staff policy; minimal staging fails closed.
create function public.nv_billing_my_closeout_status() returns jsonb
language plpgsql stable security definer set search_path=''
as $body$
declare u uuid:=auth.uid();
begin
  if u is null then raise exception 'Authentication required' using errcode='42501'; end if;
  return public.nv_billing_account_closeout_status(u);
end;
$body$;
revoke all on function public.nv_billing_my_closeout_status() from public,anon,authenticated,service_role;
grant execute on function public.nv_billing_my_closeout_status() to authenticated;
create function public.nv_billing_admin_closeout_status(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path=''
as $body$
declare u uuid:=auth.uid();
begin
  if u is null or p_user_id is null or coalesce(auth.jwt()->>'aal','')<>'aal2'
    or to_regprocedure('public.is_nullverse_void_architect_aal2(uuid)') is null
    or to_regclass('public.security_audit_log') is null
  then raise exception 'Billing administrator verification required' using errcode='42501'; end if;
  if public.is_nullverse_void_architect_aal2(u) is distinct from true then raise exception 'Billing administrator verification required' using errcode='42501'; end if;
  insert into public.security_audit_log(actor_user_id,event_type,target_user_id,metadata)
    values(u,'billing_closeout_viewed',p_user_id,jsonb_build_object('scope','account'));
  return public.nv_billing_account_closeout_status(p_user_id);
end;
$body$;
revoke all on function public.nv_billing_admin_closeout_status(uuid) from public,anon,authenticated,service_role;
grant execute on function public.nv_billing_admin_closeout_status(uuid) to authenticated;


create function public.nv_billing_readiness_lab_overview() returns jsonb
language plpgsql stable security definer set search_path=''
as $body$
declare u uuid:=public.nv_ready_actor(); v jsonb;
begin
  with cases as (
    select k.id,k.created_at,c.plan_id,c.amount_minor,c.currency,s.id as ledger_subscription_id,
      s.source_revision as ledger_revision,s.status as ledger_status,s.paid_through as ledger_paid_through,s.auto_renews as ledger_auto_renews,
      f.revision as source_revision,f.status as source_status,f.paid_through as source_paid_through,f.auto_renews as source_auto_renews,
      (s.id is not null and s.source_revision=f.revision and s.status=f.status and s.paid_through=f.paid_through and s.auto_renews=f.auto_renews) as in_sync,
      (f.status in ('canceled','expired','refunded') and not f.auto_renews
       and s.id is not null and s.source_revision=f.revision and s.status=f.status and s.paid_through=f.paid_through and s.auto_renews=f.auto_renews) as simulated_closeout_ready
    from public.nv_billing_ready_cases k join public.nv_billing_checkout_sessions c on c.id=k.checkout_id
    join lateral(select * from public.nv_billing_ready_source_events e where e.case_id=k.id order by revision desc limit 1) f on true
    left join public.nv_billing_subscriptions s on s.checkout_session_id=c.id
    where k.user_id=u and c.user_id=u and c.provider='simulation' and c.provider_checkout_id like 'nv-ready-v19-%'
    order by k.created_at desc,k.id limit 20
  ), deliveries as (
    select f.id,f.case_id,f.revision,f.event_kind,f.status as source_status,f.issued_at,
      coalesce(r.status,'not_delivered') as receipt_status,coalesce(r.deliveries,0) as deliveries,
      coalesce(r.attempts,0) as attempts,r.outcome,r.last_error,r.reviewed_at
    from public.nv_billing_ready_source_events f join cases k on k.id=f.case_id
    left join public.nv_billing_ready_receipts r on r.event_id=f.id
  ), notices as (
    select n.event_id,f.case_id,n.kind,n.paid_through,n.created_at
    from public.nv_billing_ready_notices n join deliveries f on f.id=n.event_id
  )
  select jsonb_build_object('environment','staging','projectRef','ygukpebocarfvhqbwlpg','mode','processor_readiness',
    'actualPremium',public.nv_has_premium(u),'realPaymentsEnabled',false,'emailDeliveryEnabled',false,
    'plans',coalesce((select jsonb_agg(jsonb_build_object('id',id,'amount_minor',amount_minor,'currency',currency,'interval',billing_interval) order by amount_minor) from public.nv_billing_plans where not enabled),'[]'::jsonb),
    'cases',coalesce((select jsonb_agg(to_jsonb(k) order by k.created_at desc,k.id) from cases k),'[]'::jsonb),
    'deliveries',coalesce((select jsonb_agg(to_jsonb(e)) from (select * from deliveries order by issued_at desc,revision desc,id limit 200) e),'[]'::jsonb),
    'notices',coalesce((select jsonb_agg(to_jsonb(n)) from (select * from notices order by created_at desc,event_id limit 100) n),'[]'::jsonb),
    'commands',coalesce((select jsonb_agg(to_jsonb(j)) from (select requested->>'action' as action,result->>'delivery' as delivery,result->>'reason' as reason,created_at from public.nv_billing_ready_commands where user_id=u order by created_at desc,request_id limit 100) j),'[]'::jsonb),
    'closeout',public.nv_billing_account_closeout_status(u),
    'subscriptions','[]'::jsonb,'events','[]'::jsonb
  ) into v;
  return v;
end;
$body$;
revoke all on function public.nv_billing_readiness_lab_overview() from public,anon,authenticated,service_role;
grant execute on function public.nv_billing_readiness_lab_overview() to authenticated;

-- The only browser-accessible write RPC accepts controlled lab commands/IDs.
-- Signing material, price, revision, raw notification and timestamps are never browser inputs.
create function public.nv_billing_readiness_lab_action(p_request_id uuid,p_action text,p_case_id uuid default null,p_event_id uuid default null,p_plan_id text default null)
returns jsonb language plpgsql security definer set search_path=''
as $body$
declare
  u uuid; old public.nv_billing_ready_commands%rowtype; k public.nv_billing_ready_cases%rowtype;
  f public.nv_billing_ready_source_events%rowtype; c public.nv_billing_checkout_sessions%rowtype; p public.nv_billing_plans%rowtype;
  requested jsonb; result jsonb:='{}'::jsonb; sid uuid; eid uuid; cid uuid; case_id_value uuid;
  kind text; v_status text; paid timestamptz; ren boolean; period interval; raw text; mac bytea; secret bytea; stamp bigint;
begin
  u:=public.nv_ready_actor();
  perform 1 from public.nv_billing_lab_config where singleton for update;
  perform 1 from public.nv_billing_processing_gate where singleton for update;
  perform 1 from public.nv_billing_ready_config where singleton for update;
  u:=public.nv_ready_actor();
  if p_request_id is null or p_action is null or p_action not in
    ('start_case','provider_renew','provider_fail','provider_cancel','provider_expire','provider_refund','provider_dispute',
     'deliver','interrupt','bad_signature','bad_timestamp','conflicting_replay','reconcile_latest','mark_reviewed')
    or (p_action='start_case' and (p_case_id is not null or p_event_id is not null or p_plan_id is null or p_plan_id not in ('premium_monthly','premium_annual')))
    or (p_action<>'start_case' and (p_case_id is null or p_plan_id is not null))
    or (p_action in ('deliver','interrupt','bad_signature','bad_timestamp','conflicting_replay','mark_reviewed') and p_event_id is null)
    or (p_action not in ('deliver','interrupt','bad_signature','bad_timestamp','conflicting_replay','mark_reviewed') and p_event_id is not null)
  then raise exception 'Invalid readiness lab command'; end if;
  requested:=jsonb_build_object('action',p_action,'caseId',p_case_id,'eventId',p_event_id,'planId',p_plan_id);
  select * into old from public.nv_billing_ready_commands where request_id=p_request_id;
  if found then
    if old.user_id is distinct from u or old.requested is distinct from requested then raise exception 'Conflicting readiness command replay'; end if;
    return old.result||jsonb_build_object('outcome','duplicate');
  end if;
  if (select count(*) from public.nv_billing_ready_commands where user_id=u and created_at>now()-interval '24 hours')>=150
    or (select count(*) from public.nv_billing_ready_commands where user_id=u)>=1000 then raise exception 'Readiness command limit reached'; end if;
  if p_action='start_case' then
    select * into strict p from public.nv_billing_plans where id=p_plan_id and not enabled;
    period:=case p.billing_interval when 'month' then interval '1 month' else interval '1 year' end;
    case_id_value:=p_request_id;
    insert into public.nv_billing_checkout_sessions(user_id,plan_id,provider,amount_minor,currency,provider_checkout_id,expires_at)
      values(u,p.id,'simulation',p.amount_minor,p.currency,'nv-ready-v19-'||case_id_value::text,now()+interval '30 minutes') returning id into cid;
    insert into public.nv_billing_ready_cases(id,user_id,checkout_id,completed_at) values(case_id_value,u,cid,now());
    insert into public.nv_billing_ready_source_events(case_id,revision,event_kind,status,paid_through,auto_renews)
      values(case_id_value,1,'purchase','active',now()+period,true) returning id into eid;
  else
    select * into k from public.nv_billing_ready_cases where id=p_case_id and user_id=u for update;
    if not found then raise exception 'Lab case not found'; end if;
    case_id_value:=k.id;
    select * into strict c from public.nv_billing_checkout_sessions where id=k.checkout_id and user_id=u and provider='simulation' and provider_checkout_id like 'nv-ready-v19-%';
    if left(p_action,9)='provider_' then
      select * into strict f from public.nv_billing_ready_source_events where case_id=k.id order by revision desc limit 1;
      paid:=f.paid_through; ren:=f.auto_renews;
      if p_action='provider_renew' and f.status in ('active','past_due') and ren then
        select case billing_interval when 'month' then interval '1 month' else interval '1 year' end into strict period from public.nv_billing_plans where id=c.plan_id and not enabled;
        kind:='renewal';v_status:='active';paid:=greatest(paid,now())+period;
      elsif p_action='provider_fail' and f.status='active' and ren then kind:='decline';v_status:='past_due';
      elsif p_action='provider_cancel' and f.status in ('active','past_due') and ren then kind:='cancel';v_status:='canceled';ren:=false;
      elsif p_action='provider_expire' and f.status in ('active','past_due','canceled') then kind:='expire';v_status:='expired';ren:=false;paid:=least(paid,now());
      elsif p_action='provider_refund' and f.status in ('active','past_due','canceled','expired') then kind:='refund';v_status:='refunded';ren:=false;
      elsif p_action='provider_dispute' and f.status in ('active','past_due','canceled','expired','refunded') then kind:='dispute';v_status:='disputed';ren:=false;
      else raise exception 'Source transition unavailable'; end if;
      insert into public.nv_billing_ready_source_events(case_id,revision,event_kind,status,paid_through,auto_renews)
        values(k.id,f.revision+1,kind,v_status,paid,ren) returning id into eid;
    else
      if p_action='reconcile_latest' then
        select * into strict f from public.nv_billing_ready_source_events where case_id=k.id order by revision desc limit 1;
      else
        select * into f from public.nv_billing_ready_source_events where id=p_event_id and case_id=k.id;
        if not found then raise exception 'Lab event not found'; end if;
      end if;
      eid:=f.id;
      if p_action='mark_reviewed' then
        update public.nv_billing_ready_receipts set reviewed_at=now() where event_id=eid and status in ('retry','needs_review');
        if not found then raise exception 'Only unresolved deliveries can be reviewed'; end if;
        result:=jsonb_build_object('delivery','reviewed');
      else
        if p_action='conflicting_replay' and not exists(select 1 from public.nv_billing_ready_receipts where event_id=eid) then raise exception 'Deliver the original event first'; end if;
        raw:=jsonb_build_object('environment','staging','provider','simulation','eventId',eid)::text;
        if p_action='conflicting_replay' then raw:=raw||' '; end if;
        stamp:=floor(extract(epoch from clock_timestamp()))::bigint;
        if p_action='bad_timestamp' then stamp:=stamp-600; end if;
        select signing_key into strict secret from public.nv_billing_ready_config where singleton and enabled;
        mac:=public.nv_ready_hmac(convert_to(stamp::text||'.'||raw,'UTF8'),secret);
        if p_action='bad_signature' then raw:=raw||' '; end if;
        result:=public.nv_ready_receive(u,raw,stamp,mac,p_action='interrupt');
      end if;
    end if;
  end if;
  if public.nv_has_premium(u) or exists(select 1 from public.nv_billing_processing_gate where simulation_enabled)
  then raise exception 'Readiness isolation failed'; end if;
  result:=result||jsonb_build_object('outcome','recorded','environment','staging','mode','processor_readiness','caseId',case_id_value,'eventId',eid);
  insert into public.nv_billing_ready_commands(request_id,user_id,requested,result) values(p_request_id,u,requested,result);
  return result;
end;
$body$;
revoke all on function public.nv_billing_readiness_lab_action(uuid,text,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.nv_billing_readiness_lab_action(uuid,text,uuid,uuid,text) to authenticated;
commit;
