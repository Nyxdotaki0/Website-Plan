-- Billing v1.3: read-only management and a separate production provider allowlist.
-- Staging first; all payment switches must remain false. No real payment adapter.
begin;
create table public.nv_billing_approved_providers (
  provider text primary key check (
    provider ~ '^[a-z][a-z0-9_-]{1,49}$'
    and provider !~ '^(simulation|sandbox|test)(_|-|$)'
  )
);
alter table public.nv_billing_approved_providers enable row level security;
revoke all on public.nv_billing_approved_providers from public,anon,authenticated,service_role;
grant select on public.nv_billing_approved_providers to service_role;
-- Deliberately empty. No provider can grant paid Premium in this release.
create or replace function public.nv_has_premium(p_user_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $body$
  select exists (
    select 1 from public.user_entitlements e
    where e.user_id=p_user_id and e.plan='premium'
      and (e.premium_until is null or e.premium_until > now())
  ) or (
    exists(select 1 from public.nv_billing_entitlement_gate g where g.singleton and g.paid_access_enabled)
    and exists (
      select 1 from public.nv_billing_subscriptions s
      join public.nv_billing_checkout_sessions c on c.id=s.checkout_session_id
      join public.nv_billing_approved_providers a on a.provider=s.provider
      where s.user_id=p_user_id and c.user_id=s.user_id
        and c.provider=s.provider and c.plan_id=s.plan_id
        and c.consumed_at is not null
        and s.provider !~ '^(simulation|sandbox|test)(_|-|$)'
        and s.status in ('active','canceled','past_due') and s.paid_through>now()
    )
  );
$body$;

create index nv_billing_event_sub_time_idx on public.nv_billing_events(subscription_id,recorded_at desc);
create index nv_billing_sub_updated_idx on public.nv_billing_subscriptions(updated_at desc,id);
create index nv_billing_sub_user_updated_idx on public.nv_billing_subscriptions(user_id,updated_at desc,id);

-- Internal read model. Only the owning database role may invoke it directly.
-- Return allowlisted metadata; never return provider event payloads or credentials.
create function public.nv_billing_read_model(p_user_id uuid, p_admin boolean)
returns jsonb language sql stable security invoker set search_path=''
as $body$
  with subs as (
    select s.id,s.user_id,s.plan_id,s.status,s.paid_through,s.auto_renews,s.updated_at,
      s.provider,c.amount_minor as checkout_price_minor,c.currency,
      (a.provider is null) as unapproved_provider
    from public.nv_billing_subscriptions s
    join public.nv_billing_checkout_sessions c on c.id=s.checkout_session_id
    left join public.nv_billing_approved_providers a on a.provider=s.provider
    where (p_admin and p_user_id is null) or (s.user_id=p_user_id)
    order by s.updated_at desc,s.id limit 50
  ), events as (
    select e.subscription_id,e.event_kind,e.recorded_at,e.processing_outcome,s.plan_id,s.unapproved_provider
    from public.nv_billing_events e join subs s on s.id=e.subscription_id
    order by e.recorded_at desc,e.provider,e.provider_event_id limit 100
  )
  select jsonb_build_object(
    'paymentsEnabled',false,
    'cancellationEnabled',false,
    'subscriptions',coalesce((select jsonb_agg(
      case when p_admin then to_jsonb(s)
      else to_jsonb(s)-'user_id'-'provider' end
      order by s.updated_at desc,s.id) from subs s),'[]'::jsonb),
    'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.recorded_at desc,e.subscription_id) from events e),'[]'::jsonb)
  );
$body$;
revoke all on function public.nv_billing_read_model(uuid,boolean) from public,anon,authenticated,service_role;

create function public.nv_billing_my_overview()
returns jsonb language plpgsql stable security definer set search_path=''
as $body$
declare
  u uuid := auth.uid();
  manual_active boolean;
  manual_indefinite boolean;
  manual_until timestamptz;
begin
  if u is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select exists(select 1 from public.user_entitlements e where e.user_id=u and e.plan='premium' and (e.premium_until is null or e.premium_until>now())),
         exists(select 1 from public.user_entitlements e where e.user_id=u and e.plan='premium' and e.premium_until is null),
         (select max(e.premium_until) from public.user_entitlements e where e.user_id=u and e.plan='premium' and e.premium_until>now())
    into manual_active,manual_indefinite,manual_until;
  return public.nv_billing_read_model(u,false) || jsonb_build_object(
     'premiumActive',public.nv_has_premium(u),'manualActive',manual_active,
     'manualIndefinite',manual_indefinite,'manualUntil',manual_until);
end;
$body$;
revoke all on function public.nv_billing_my_overview() from public,anon,authenticated,service_role;
grant execute on function public.nv_billing_my_overview() to authenticated;

-- Financial records are not ordinary moderation data. Active, AAL2 Void Architects only.
-- Minimal billing staging projects intentionally lack staff authorization/audit infrastructure.
create function public.nv_billing_admin_overview(p_user_id uuid default null)
returns jsonb language plpgsql security definer set search_path=''
as $body$
declare u uuid := auth.uid();
begin
  if u is null or coalesce(auth.jwt()->>'aal','') <> 'aal2'
    or to_regprocedure('public.is_nullverse_void_architect_aal2(uuid)') is null
    or to_regclass('public.security_audit_log') is null then
    raise exception 'Billing administrator verification required' using errcode='42501';
  end if;
  if public.is_nullverse_void_architect_aal2(u) is distinct from true then
    raise exception 'Billing administrator verification required' using errcode='42501';
  end if;
  insert into public.security_audit_log(actor_user_id,event_type,target_user_id,metadata)
    values(u,'billing_overview_viewed',p_user_id,jsonb_build_object('scope',case when p_user_id is null then 'recent' else 'account' end));
  return public.nv_billing_read_model(p_user_id,true);
end;
$body$;
revoke all on function public.nv_billing_admin_overview(uuid) from public,anon,authenticated,service_role;
grant execute on function public.nv_billing_admin_overview(uuid) to authenticated;
commit;
