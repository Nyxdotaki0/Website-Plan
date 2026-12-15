-- Emergency/manual rollback of bridge only; retains billing records and existing grants.
begin;
update public.nv_billing_entitlement_gate set paid_access_enabled=false where singleton;
create or replace function public.nv_has_premium(p_user_id uuid)
returns boolean language sql stable security definer set search_path to 'public'
as $function$
  select exists (
    select 1 from public.user_entitlements e
    where e.user_id = p_user_id
      and e.plan = 'premium'
      and (e.premium_until is null or e.premium_until > now())
  );
$function$;
commit;
