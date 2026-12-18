-- v1.5 STAGING ONLY: realistic single-membership simulation. No live adapter.
begin;
do $preflight$
begin
  if not exists(select 1 from public.nv_billing_lab_config l join auth.users a on a.id=l.test_user_id
      where l.singleton and l.enabled and l.project_ref='ygukpebocarfvhqbwlpg'
        and lower(a.email)='billing-test@example.com' and a.email_confirmed_at is not null and not public.nv_has_premium(a.id))
    or not exists(select 1 from public.nv_billing_entitlement_gate where singleton and not paid_access_enabled)
    or not exists(select 1 from public.nv_billing_processing_gate where singleton and not simulation_enabled)
    or exists(select 1 from public.nv_billing_approved_providers)
    or exists(select 1 from public.nv_billing_plans where enabled)
  then raise exception 'v1.5 requires the isolated v1.4 staging lab and disabled payments'; end if;
end;
$preflight$;
create table public.nv_billing_policy_lab_clock (
  user_id uuid primary key references auth.users(id) on delete cascade,
  virtual_at timestamptz not null default now() check(isfinite(virtual_at))
);
create table public.nv_billing_policy_lab_checkouts (
  checkout_id uuid primary key references public.nv_billing_checkout_sessions(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  virtual_expires_at timestamptz not null,
  status text not null check(status in ('pending','confirmed','abandoned','expired')),
  created_at timestamptz not null default now()
);
create unique index nv_policy_one_pending_checkout on public.nv_billing_policy_lab_checkouts(user_id) where status='pending';
create table public.nv_billing_policy_lab_memberships (
  subscription_id uuid primary key references public.nv_billing_subscriptions(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  is_current boolean not null default true,
  scheduled_plan_id text references public.nv_billing_plans(id),
  started_at_virtual timestamptz not null,
  ended_at_virtual timestamptz,
  check ((is_current and ended_at_virtual is null) or (not is_current and ended_at_virtual is not null and scheduled_plan_id is null))
);
create unique index nv_policy_one_current_membership on public.nv_billing_policy_lab_memberships(user_id) where is_current;
create table public.nv_billing_policy_lab_commands (
  request_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  requested_plan text,
  result jsonb not null,
  created_at timestamptz not null default now()
);
create index nv_policy_command_actor_time on public.nv_billing_policy_lab_commands(user_id,created_at desc);
alter table public.nv_billing_policy_lab_clock enable row level security;
alter table public.nv_billing_policy_lab_checkouts enable row level security;
alter table public.nv_billing_policy_lab_memberships enable row level security;
alter table public.nv_billing_policy_lab_commands enable row level security;
revoke all on public.nv_billing_policy_lab_clock, public.nv_billing_policy_lab_checkouts,
  public.nv_billing_policy_lab_memberships, public.nv_billing_policy_lab_commands from public,anon,authenticated,service_role;

-- Private helpers; use only from the serialized, authenticated action RPC.
create function public.nv_policy_open_checkout(u uuid, plan text, at_time timestamptz, marker text)
returns uuid language plpgsql security invoker set search_path=''
as $body$
declare p public.nv_billing_plans%rowtype; cid uuid;
begin
  select * into p from public.nv_billing_plans where id=plan and not enabled;
  if not found then raise exception 'Unknown staging plan'; end if;
  insert into public.nv_billing_checkout_sessions(user_id,plan_id,provider,amount_minor,currency,provider_checkout_id,expires_at)
    values(u,p.id,'simulation',p.amount_minor,p.currency,'nv-policy-v15-'||marker,now()+interval '30 minutes')
    returning id into cid;
  insert into public.nv_billing_policy_lab_checkouts(checkout_id,user_id,virtual_expires_at,status)
    values(cid,u,at_time+interval '30 minutes','pending');
  return cid;
end;
$body$;
revoke all on function public.nv_policy_open_checkout(uuid,text,timestamptz,text) from public,anon,authenticated,service_role;

create function public.nv_policy_apply(u uuid,cid uuid,marker text,kind text,v_status text,paid timestamptz,ren boolean)
returns uuid language plpgsql security invoker set search_path=''
as $body$
declare c public.nv_billing_checkout_sessions%rowtype; s public.nv_billing_subscriptions%rowtype; rev bigint; expected text; actual text; sid uuid;
begin
  select * into c from public.nv_billing_checkout_sessions where id=cid and user_id=u and provider='simulation'
    and provider_checkout_id like 'nv-policy-v15-%' for update;
  if not found or not exists(select 1 from public.nv_billing_policy_lab_checkouts q where q.checkout_id=cid and q.user_id=u)
  then raise exception 'Policy checkout not found'; end if;
  select * into s from public.nv_billing_subscriptions where checkout_session_id=c.id for update;
  if found then rev:=s.source_revision+1; expected:='updated';
  else rev:=1; expected:='created'; end if;
  -- This temporary switch is not committed and cannot enable paid entitlement.
  update public.nv_billing_processing_gate set simulation_enabled=true where singleton;
  actual:=public.nv_billing_apply_snapshot(c.id,'simulation',c.provider_checkout_id,c.provider_checkout_id,
    'nv-policy-v15-event-'||marker,c.plan_id,c.amount_minor,c.currency,kind,v_status,rev,paid,ren,coalesce(c.consumed_at,now()));
  update public.nv_billing_processing_gate set simulation_enabled=false where singleton;
  if actual is distinct from expected then raise exception 'Unexpected policy transaction result'; end if;
  select id into sid from public.nv_billing_subscriptions where checkout_session_id=cid;
  if sid is null or public.nv_has_premium(u) then raise exception 'Policy isolation failed'; end if;
  return sid;
end;
$body$;
revoke all on function public.nv_policy_apply(uuid,uuid,text,text,text,timestamptz,boolean) from public,anon,authenticated,service_role;

create function public.nv_policy_confirm_checkout(u uuid,cid uuid,at_time timestamptz,marker text)
returns uuid language plpgsql security invoker set search_path=''
as $body$
declare c public.nv_billing_checkout_sessions%rowtype; q public.nv_billing_policy_lab_checkouts%rowtype; sid uuid; period interval;
begin
  select * into q from public.nv_billing_policy_lab_checkouts where checkout_id=cid and user_id=u and status='pending' for update;
  if not found then raise exception 'No pending checkout'; end if;
  select * into strict c from public.nv_billing_checkout_sessions where id=cid and user_id=u and provider='simulation' for update;
  if q.virtual_expires_at<=at_time or c.expires_at<=now() or c.consumed_at is not null then raise exception 'Checkout expired'; end if;
  if exists(select 1 from public.nv_billing_policy_lab_memberships m where m.user_id=u and m.is_current) then raise exception 'Existing membership must end first'; end if;
  select case billing_interval when 'month' then interval '1 month' else interval '1 year' end into strict period from public.nv_billing_plans where id=c.plan_id and not enabled;
  sid:=public.nv_policy_apply(u,cid,marker,'purchase','active',at_time+period,true);
  insert into public.nv_billing_policy_lab_memberships(subscription_id,user_id,started_at_virtual) values(sid,u,at_time);
  update public.nv_billing_policy_lab_checkouts set status='confirmed' where checkout_id=cid;
  return sid;
end;
$body$;
revoke all on function public.nv_policy_confirm_checkout(uuid,uuid,timestamptz,text) from public,anon,authenticated,service_role;

create function public.nv_billing_policy_lab_overview() returns jsonb
language plpgsql stable security definer set search_path=''
as $body$
declare u uuid:=public.nv_billing_lab_actor(); at_time timestamptz; v jsonb;
begin
  select greatest(coalesce((select virtual_at from public.nv_billing_policy_lab_clock where user_id=u),now()),now()) into at_time;
  with memberships as (
    select s.id,s.plan_id,s.status,s.paid_through,s.auto_renews,s.updated_at,m.is_current,m.scheduled_plan_id,
      m.started_at_virtual,m.ended_at_virtual,c.amount_minor,c.currency,
      (m.is_current and s.status in ('active','past_due','canceled') and s.paid_through>at_time) as sandbox_access
    from public.nv_billing_policy_lab_memberships m join public.nv_billing_subscriptions s on s.id=m.subscription_id
    join public.nv_billing_checkout_sessions c on c.id=s.checkout_session_id
    where m.user_id=u and s.user_id=u and c.user_id=u and s.provider='simulation' and c.provider_checkout_id like 'nv-policy-v15-%'
  ), checkouts as (
    select q.checkout_id,c.plan_id,c.amount_minor,c.currency,q.virtual_expires_at,c.expires_at as real_expires_at,q.created_at,
      case when q.status='pending' and (q.virtual_expires_at<=at_time or c.expires_at<=now()) then 'expired' else q.status end as status
    from public.nv_billing_policy_lab_checkouts q join public.nv_billing_checkout_sessions c on c.id=q.checkout_id
    where q.user_id=u and c.user_id=u and c.provider='simulation' and c.provider_checkout_id like 'nv-policy-v15-%'
  )
  select jsonb_build_object('environment','staging','projectRef','ygukpebocarfvhqbwlpg','mode','single_membership',
    'actualPremium',public.nv_has_premium(u),'realPaymentsEnabled',false,'virtualNow',at_time,
    'plans',coalesce((select jsonb_agg(jsonb_build_object('id',id,'amount_minor',amount_minor,'currency',currency,'interval',billing_interval) order by amount_minor) from public.nv_billing_plans where not enabled),'[]'::jsonb),
    'current', (select to_jsonb(m) from memberships m where m.is_current),
    'pendingCheckout',(select to_jsonb(q) from checkouts q where q.status='pending'),
    'subscriptions',coalesce((select jsonb_agg(to_jsonb(m)) from (select * from memberships where not is_current order by ended_at_virtual desc,id limit 50) m),'[]'::jsonb),
    'checkoutHistory',coalesce((select jsonb_agg(to_jsonb(q)) from (select * from checkouts where status<>'pending' order by created_at desc,checkout_id limit 50) q),'[]'::jsonb),
    'events',coalesce((select jsonb_agg(to_jsonb(e)) from (select e.subscription_id,e.event_kind,e.recorded_at,e.processing_outcome,m.plan_id from public.nv_billing_events e join memberships m on m.id=e.subscription_id where e.provider='simulation' order by e.recorded_at desc,e.provider_event_id limit 100) e),'[]'::jsonb),
    'commands',coalesce((select jsonb_agg(to_jsonb(j)) from (select j.action,j.requested_plan,j.created_at from public.nv_billing_policy_lab_commands j where j.user_id=u order by j.created_at desc,j.request_id limit 50) j),'[]'::jsonb)
  ) into v;
  return v;
end;
$body$;
revoke all on function public.nv_billing_policy_lab_overview() from public,anon,authenticated,service_role;
grant execute on function public.nv_billing_policy_lab_overview() to authenticated;

-- Compare-and-act: client may supply only an expected record ID (not money, time, identity or provider).
-- Same UUID and same inputs => no additional effect. New commands against a stale current/checkout => denied.
create function public.nv_billing_policy_lab_action(p_request_id uuid,p_action text,p_plan_id text default null,p_expected_id uuid default null)
returns jsonb language plpgsql security definer set search_path=''
as $body$
declare u uuid; at_time timestamptz; m public.nv_billing_policy_lab_memberships%rowtype;
  s public.nv_billing_subscriptions%rowtype; q public.nv_billing_policy_lab_checkouts%rowtype;
  old public.nv_billing_policy_lab_commands%rowtype; sid uuid; cid uuid; period interval; marker text; result jsonb;
  requires_current boolean; requires_checkout boolean;
begin
  u:=public.nv_billing_lab_actor();
  perform 1 from public.nv_billing_lab_config where singleton for update;
  perform 1 from public.nv_billing_processing_gate where singleton for update;
  u:=public.nv_billing_lab_actor();
  if p_request_id is null or p_action is null or p_action not in
    ('start_checkout','confirm_checkout','abandon_checkout','advance_checkout_expiry','schedule_switch','clear_switch','cancel','resume','fail_renewal','renew_due','advance_to_due','refund')
    or (p_action in ('start_checkout','schedule_switch') and (p_plan_id is null or p_plan_id not in ('premium_monthly','premium_annual')))
    or (p_action not in ('start_checkout','schedule_switch') and p_plan_id is not null)
    or (p_action='start_checkout' and p_expected_id is not null)
    or (p_action<>'start_checkout' and p_expected_id is null)
  then raise exception 'Invalid membership lab command'; end if;
  select * into old from public.nv_billing_policy_lab_commands where request_id=p_request_id;
  if found then
    if old.user_id is distinct from u or old.action is distinct from p_action or old.requested_plan is distinct from p_plan_id
      or (old.result->>'expectedId')::uuid is distinct from p_expected_id then raise exception 'Conflicting membership command replay'; end if;
    return old.result||jsonb_build_object('outcome','duplicate');
  end if;
  if (select count(*) from public.nv_billing_policy_lab_commands where user_id=u and created_at>now()-interval '24 hours')>=100
    or (select count(*) from public.nv_billing_policy_lab_commands where user_id=u)>=500 then raise exception 'Membership lab command limit reached'; end if;
  insert into public.nv_billing_policy_lab_clock(user_id) values(u) on conflict(user_id) do nothing;
  select greatest(virtual_at,now()) into strict at_time from public.nv_billing_policy_lab_clock where user_id=u for update;
  marker:=p_request_id::text;
  -- Persist expiry of abandoned pending holds before a new start. Keep all historical records.
  update public.nv_billing_policy_lab_checkouts q1 set status='expired'
    from public.nv_billing_checkout_sessions c where q1.checkout_id=c.id and q1.user_id=u and q1.status='pending'
      and (q1.virtual_expires_at<=at_time or c.expires_at<=now());
  select * into q from public.nv_billing_policy_lab_checkouts where user_id=u and status='pending' for update;
  select * into m from public.nv_billing_policy_lab_memberships where user_id=u and is_current for update;
  if found then
    select * into strict s from public.nv_billing_subscriptions where id=m.subscription_id and user_id=u and provider='simulation' for update;
    -- Canceled memberships release the slot when their previously paid access ends.
    if s.status='canceled' and s.paid_through<=at_time and p_action='start_checkout' then
      perform public.nv_policy_apply(u,s.checkout_session_id,marker||'-settle','expire','expired',s.paid_through,false);
      update public.nv_billing_policy_lab_memberships set is_current=false,scheduled_plan_id=null,ended_at_virtual=at_time where subscription_id=s.id;
      m.subscription_id:=null; s.id:=null;
    end if;
  end if;
  requires_checkout:=p_action in ('confirm_checkout','abandon_checkout','advance_checkout_expiry');
  requires_current:=p_action not in ('start_checkout','confirm_checkout','abandon_checkout','advance_checkout_expiry');
  if requires_checkout and q.checkout_id is distinct from p_expected_id then raise exception 'Pending checkout changed or expired; refresh'; end if;
  if requires_current and m.subscription_id is distinct from p_expected_id then raise exception 'Current membership changed; refresh'; end if;

  if p_action='start_checkout' then
    if m.subscription_id is not null then raise exception 'A membership is already current'; end if;
    if q.checkout_id is not null then raise exception 'A checkout is already pending; resume or abandon it'; end if;
    cid:=public.nv_policy_open_checkout(u,p_plan_id,at_time,marker);
  elsif p_action='confirm_checkout' then
    cid:=q.checkout_id; sid:=public.nv_policy_confirm_checkout(u,cid,at_time,marker);
  elsif p_action='abandon_checkout' then
    cid:=q.checkout_id; update public.nv_billing_policy_lab_checkouts set status='abandoned' where checkout_id=cid;
  elsif p_action='advance_checkout_expiry' then
    cid:=q.checkout_id; at_time:=q.virtual_expires_at;
    update public.nv_billing_policy_lab_checkouts set status='expired' where checkout_id=cid;
  else
    sid:=s.id; cid:=s.checkout_session_id;
    if p_action='schedule_switch' then
      if not s.auto_renews or s.status not in ('active','past_due') or s.paid_through<=at_time or s.plan_id=p_plan_id
      then raise exception 'Plan change requires current renewable paid membership and a different plan'; end if;
      update public.nv_billing_policy_lab_memberships set scheduled_plan_id=p_plan_id where subscription_id=sid;
    elsif p_action='clear_switch' then
      if m.scheduled_plan_id is null then raise exception 'No scheduled plan change'; end if;
      update public.nv_billing_policy_lab_memberships set scheduled_plan_id=null where subscription_id=sid;
    elsif p_action='cancel' then
      if not s.auto_renews or s.status not in ('active','past_due') then raise exception 'Renewal is already off'; end if;
      perform public.nv_policy_apply(u,cid,marker,'cancel','canceled',s.paid_through,false);
      update public.nv_billing_policy_lab_memberships set scheduled_plan_id=null where subscription_id=sid;
      if s.paid_through<=at_time then
        perform public.nv_policy_apply(u,cid,marker||'-expire','expire','expired',s.paid_through,false);
        update public.nv_billing_policy_lab_memberships set is_current=false,ended_at_virtual=at_time where subscription_id=sid;
      end if;
    elsif p_action='resume' then
      if s.status<>'canceled' or s.paid_through<=at_time then raise exception 'Only an unexpired canceled membership can resume'; end if;
      perform public.nv_policy_apply(u,cid,marker,'reactivate','active',s.paid_through,true);
    elsif p_action='fail_renewal' then
      if not s.auto_renews or s.status<>'active' then raise exception 'No active renewal to fail'; end if;
      perform public.nv_policy_apply(u,cid,marker,'decline','past_due',s.paid_through,true);
    elsif p_action='advance_to_due' then
      if s.paid_through>at_time then at_time:=s.paid_through;
      elsif s.status<>'canceled' then raise exception 'Already at renewal boundary'; end if;
      if s.status='canceled' then
        perform public.nv_policy_apply(u,cid,marker,'expire','expired',s.paid_through,false);
        update public.nv_billing_policy_lab_memberships set is_current=false,scheduled_plan_id=null,ended_at_virtual=at_time where subscription_id=sid;
      end if;
    elsif p_action='renew_due' then
      if not s.auto_renews or s.status not in ('active','past_due') or s.paid_through>at_time then raise exception 'Renewal is not due'; end if;
      if m.scheduled_plan_id is null then
        select case billing_interval when 'month' then interval '1 month' else interval '1 year' end into strict period from public.nv_billing_plans where id=s.plan_id and not enabled;
        perform public.nv_policy_apply(u,cid,marker,'renewal','active',at_time+period,true);
      else
        -- No prorated or overlapping access. The old term ends first; a new checkout and paid term are atomic.
        perform public.nv_policy_apply(u,cid,marker||'-old','expire','expired',s.paid_through,false);
        update public.nv_billing_policy_lab_memberships set is_current=false,scheduled_plan_id=null,ended_at_virtual=at_time where subscription_id=sid;
        cid:=public.nv_policy_open_checkout(u,m.scheduled_plan_id,at_time,marker||'-switch');
        sid:=public.nv_policy_confirm_checkout(u,cid,at_time,marker||'-new');
      end if;
    elsif p_action='refund' then
      if s.status not in ('active','past_due','canceled') then raise exception 'No refundable current simulation'; end if;
      perform public.nv_policy_apply(u,cid,marker,'refund','refunded',s.paid_through,false);
      update public.nv_billing_policy_lab_memberships set is_current=false,scheduled_plan_id=null,ended_at_virtual=at_time where subscription_id=sid;
    end if;
  end if;
  update public.nv_billing_policy_lab_clock set virtual_at=at_time where user_id=u;
  if public.nv_has_premium(u) or exists(select 1 from public.nv_billing_processing_gate where simulation_enabled) then raise exception 'Membership lab isolation failed'; end if;
  result:=jsonb_build_object('environment','staging','mode','single_membership','outcome','recorded','expectedId',p_expected_id,'subscriptionId',sid,'checkoutId',cid);
  insert into public.nv_billing_policy_lab_commands(request_id,user_id,action,requested_plan,result) values(p_request_id,u,p_action,p_plan_id,result);
  return result;
end;
$body$;
revoke all on function public.nv_billing_policy_lab_action(uuid,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.nv_billing_policy_lab_action(uuid,text,text,uuid) to authenticated;
commit;
