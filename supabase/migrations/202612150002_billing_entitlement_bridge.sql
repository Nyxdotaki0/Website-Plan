-- Apply after 202612150001 on isolated staging first. No payments enabled.
-- Existing user_entitlements rows and existing nv_has_premium privileges are preserved.
begin;
create table public.nv_billing_entitlement_gate (
  singleton boolean primary key default true check (singleton),
  paid_access_enabled boolean not null default false
);
insert into public.nv_billing_entitlement_gate(singleton,paid_access_enabled) values(true,false);
alter table public.nv_billing_entitlement_gate enable row level security;
revoke all on public.nv_billing_entitlement_gate from public,anon,authenticated,service_role;
-- Only a privileged database operator may enable this in a later reviewed release.
-- Service role is allowed to inspect, not toggle, through its explicit grant.
grant select on public.nv_billing_entitlement_gate to service_role;

create or replace function public.nv_has_premium(p_user_id uuid)
returns boolean
language sql
stable security definer
set search_path to 'public'
as $function$
  select exists (
    select 1 from public.user_entitlements e
    where e.user_id = p_user_id
      and e.plan = 'premium'
      and (e.premium_until is null or e.premium_until > now())
  ) or (
    exists (select 1 from public.nv_billing_entitlement_gate g where g.singleton and g.paid_access_enabled)
    and exists (
      select 1
      from public.nv_billing_subscriptions s
      join public.nv_billing_checkout_sessions c on c.id = s.checkout_session_id
      where s.user_id = p_user_id
        and c.user_id = s.user_id
        and c.provider = s.provider
        and c.plan_id = s.plan_id
        and c.consumed_at is not null
        and s.status in ('active','canceled','past_due')
        and s.paid_through > now()
    )
  );
$function$;
commit;
