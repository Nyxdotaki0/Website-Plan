-- STAGING ONLY. Run after v1.3. No lasting fixture changes and no emails.
-- Uses previously created disposable billing-test@example.com auth account.
begin;
do $test$
declare
  u uuid; c uuid; token text; result text; v jsonb;
begin
  select id into u from auth.users where email='billing-test@example.com';
  if u is null then raise exception 'Create disposable billing-test@example.com first'; end if;
  if exists(select 1 from public.user_entitlements where user_id=u)
    or exists(select 1 from public.nv_billing_subscriptions where user_id=u)
    or exists(select 1 from public.nv_billing_approved_providers)
    or exists(select 1 from public.nv_billing_plans where enabled)
    or not exists(select 1 from public.nv_billing_entitlement_gate where singleton and not paid_access_enabled)
    or not exists(select 1 from public.nv_billing_processing_gate where singleton and not simulation_enabled)
  then raise exception 'Expected clean test account and disabled billing'; end if;
  if has_function_privilege('anon','public.nv_billing_my_overview()','EXECUTE')
    or has_function_privilege('anon','public.nv_billing_admin_overview(uuid)','EXECUTE')
    or not has_function_privilege('authenticated','public.nv_billing_my_overview()','EXECUTE')
    or not has_function_privilege('authenticated','public.nv_billing_admin_overview(uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.nv_billing_read_model(uuid,boolean)','EXECUTE')
    or has_function_privilege('service_role','public.nv_billing_read_model(uuid,boolean)','EXECUTE')
    or has_table_privilege('authenticated','public.nv_billing_approved_providers','INSERT')
    or has_table_privilege('service_role','public.nv_billing_approved_providers','INSERT')
  then raise exception 'Unexpected billing privileges'; end if;

  token:=gen_random_uuid()::text;
  insert into public.nv_billing_checkout_sessions(user_id,plan_id,provider,amount_minor,currency,provider_checkout_id,expires_at)
    values(u,'premium_monthly','simulation',999,'USD',token,now()+interval '1 hour') returning id into c;
  update public.nv_billing_processing_gate set simulation_enabled=true where singleton;
  result:=public.nv_billing_apply_snapshot(c,'simulation',token,token,token||':purchase','premium_monthly',999,'USD','purchase','active',1,now()+interval '1 month',true,now());
  if result <> 'created' then raise exception 'Simulation creation failed'; end if;
  update public.nv_billing_processing_gate set simulation_enabled=false where singleton;
  update public.nv_billing_entitlement_gate set paid_access_enabled=true where singleton;
  if public.nv_has_premium(u) then raise exception 'Simulation unexpectedly granted paid access'; end if;
  begin
    insert into public.nv_billing_approved_providers(provider) values('simulation');
    raise exception 'Simulation provider allowed';
  exception when check_violation then null; end;
  update public.nv_billing_entitlement_gate set paid_access_enabled=false where singleton;
  -- Owner read model fixture; customer result must not leak provider or other account IDs.
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','aal','aal1')::text,true);
  v:=public.nv_billing_my_overview();
  if v->>'premiumActive' is distinct from 'false' or v->>'paymentsEnabled' is distinct from 'false'
    or v->>'cancellationEnabled' is distinct from 'false'
    or jsonb_array_length(v->'subscriptions') <> 1 or jsonb_array_length(v->'events') <> 1
    or v->'subscriptions'->0->>'unapproved_provider' is distinct from 'true'
    or (v->'subscriptions'->0) ? 'user_id' or (v->'subscriptions'->0) ? 'provider'
    or (v->'events'->0) ? 'normalized_snapshot'
  then raise exception 'Customer summary mismatch'; end if;
  insert into public.user_entitlements(user_id,plan,premium_until) values(u,'premium',null);
  v:=public.nv_billing_my_overview();
  if v->>'premiumActive' is distinct from 'true' or v->>'manualIndefinite' is distinct from 'true'
  then raise exception 'Independent premium grant missing'; end if;
  -- Different caller must not see the fixture, even if they know the account's UUID.
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal1"}',true);
  v:=public.nv_billing_my_overview();
  if jsonb_array_length(v->'subscriptions') <> 0 or jsonb_array_length(v->'events') <> 0 then raise exception 'Cross-account information leak'; end if;
  begin
    perform public.nv_billing_admin_overview(u);
    raise exception 'Unverified admin read allowed';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal2"}',true);
  begin
    perform public.nv_billing_admin_overview(u);
    raise exception 'Non-architect admin read allowed';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claims','{}',true);
  begin
    perform public.nv_billing_my_overview();
    raise exception 'Anonymous read allowed';
  exception when insufficient_privilege then null; end;
end;
$test$;
rollback;
select 'Billing v1.3 staging assertions passed; all fixtures rolled back' as result;
