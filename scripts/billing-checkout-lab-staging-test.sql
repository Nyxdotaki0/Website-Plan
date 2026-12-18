-- Run only in the isolated staging project, after the v1.4 migration.
-- Test fixtures are ALWAYS rolled back, even on success.
do $lab_test$
declare
  u uuid;
  issuer constant text := 'https://ygukpebocarfvhqbwlpg.supabase.co/auth/v1';
  req uuid:=gen_random_uuid();
  sid uuid;
  annual uuid;
  v jsonb;
  expiry timestamptz;
begin
  select test_user_id into strict u from public.nv_billing_lab_config where singleton and enabled;
  if exists(select 1 from public.nv_billing_lab_commands)
    or exists(select 1 from public.nv_billing_subscriptions where provider='simulation')
    or exists(select 1 from public.nv_billing_events where provider='simulation')
    or exists(select 1 from public.nv_billing_checkout_sessions where provider='simulation')
  then raise exception 'Run the initial v1.4 acceptance test on clean staging before browser simulations'; end if;

  if has_function_privilege('anon','public.nv_billing_lab_action(uuid,text,text,uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.nv_billing_lab_actor()','EXECUTE')
    or has_function_privilege('anon','public.nv_billing_lab_overview()','EXECUTE')
    or not has_function_privilege('authenticated','public.nv_billing_lab_action(uuid,text,text,uuid)','EXECUTE')
    or not has_function_privilege('authenticated','public.nv_billing_lab_overview()','EXECUTE')
    or has_table_privilege('authenticated','public.nv_billing_lab_config','UPDATE')
    or has_table_privilege('authenticated','public.nv_billing_lab_commands','INSERT')
    or has_table_privilege('authenticated','public.nv_billing_processing_gate','UPDATE')
  then raise exception 'Unsafe lab ACL'; end if;
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform set_config('request.jwt.claim','',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','iss','https://baaygzddafopihtxyyjq.supabase.co/auth/v1','aal','aal1')::text,true);
  begin
    perform public.nv_billing_lab_overview();
    raise exception 'Wrong issuer permitted';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated','iss',issuer,'aal','aal1')::text,true);
  begin
    perform public.nv_billing_lab_overview();
    raise exception 'Wrong account permitted';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','iss',issuer,'aal','aal1')::text,true);
  v:=public.nv_billing_lab_overview();
  if v->>'actualPremium' is distinct from 'false' or v->>'realPaymentsEnabled' is distinct from 'false'
    or v->>'projectRef' is distinct from 'ygukpebocarfvhqbwlpg'
  then raise exception 'Initial isolation failed'; end if;

  v:=public.nv_billing_lab_action(req,'purchase','premium_monthly',null);
  sid:=(v->>'subscriptionId')::uuid;
  if v->>'outcome' is distinct from 'created' or not exists(
    select 1 from public.nv_billing_subscriptions s join public.nv_billing_checkout_sessions c on c.id=s.checkout_session_id
    where s.id=sid and s.user_id=u and s.provider='simulation' and s.status='active' and s.auto_renews
      and s.paid_through=now()+interval '1 month' and c.amount_minor=999 and c.currency='USD')
  then raise exception 'Monthly purchase failed'; end if;
  select paid_through into expiry from public.nv_billing_subscriptions where id=sid;
  v:=public.nv_billing_lab_action(req,'purchase','premium_monthly',null);
  if v->>'outcome' is distinct from 'duplicate' or (v->>'subscriptionId')::uuid is distinct from sid
    or (select count(*) from public.nv_billing_events where subscription_id=sid)<>1
  then raise exception 'Idempotency failed'; end if;
  begin
    perform public.nv_billing_lab_action(req,'purchase','premium_annual',null);
    raise exception 'Conflicting replay permitted';
  exception when raise_exception then
    if sqlerrm<>'Conflicting lab request replay' then raise; end if;
  end;
  perform public.nv_billing_lab_action(gen_random_uuid(),'fail',null,sid);
  if not exists(select 1 from public.nv_billing_subscriptions where id=sid and status='past_due' and paid_through=expiry)
  then raise exception 'Failed renewal altered paid-through'; end if;
  perform public.nv_billing_lab_action(gen_random_uuid(),'renew',null,sid);
  if not exists(select 1 from public.nv_billing_subscriptions where id=sid and status='active' and paid_through=expiry+interval '1 month')
  then raise exception 'Renewal failed'; end if;
  perform public.nv_billing_lab_action(gen_random_uuid(),'cancel',null,sid);
  v:=public.nv_billing_lab_overview();
  if not exists(select 1 from jsonb_array_elements(v->'subscriptions') s where s->>'id'=sid::text and s->>'sandbox_access'='true' and s->>'status'='canceled' and s->>'auto_renews'='false')
  then raise exception 'Cancellation failed to preserve paid-through'; end if;
  begin
    perform public.nv_billing_lab_action(gen_random_uuid(),'renew',null,sid);
    raise exception 'Canceled renewal permitted';
  exception when raise_exception then
    if sqlerrm<>'Action not available for this subscription state' then raise; end if;
  end;
  perform public.nv_billing_lab_action(gen_random_uuid(),'expire',null,sid);
  v:=public.nv_billing_lab_overview();
  if not exists(select 1 from jsonb_array_elements(v->'subscriptions') s where s->>'id'=sid::text and s->>'status'='expired' and s->>'sandbox_access'='false')
  then raise exception 'Expiration failed'; end if;
  v:=public.nv_billing_lab_action(gen_random_uuid(),'purchase','premium_annual',null);
  annual:=(v->>'subscriptionId')::uuid;
  if not exists(select 1 from public.nv_billing_subscriptions s join public.nv_billing_checkout_sessions c on c.id=s.checkout_session_id
    where s.id=annual and s.paid_through=now()+interval '1 year' and c.amount_minor=9999 and c.currency='USD')
  then raise exception 'Annual purchase failed'; end if;
  perform public.nv_billing_lab_action(gen_random_uuid(),'refund',null,annual);
  v:=public.nv_billing_lab_overview();
  if not exists(select 1 from jsonb_array_elements(v->'subscriptions') s where s->>'id'=annual::text and s->>'status'='refunded' and s->>'sandbox_access'='false')
  then raise exception 'Refund failed'; end if;
  begin
    perform public.nv_billing_lab_action(gen_random_uuid(),'refund',null,gen_random_uuid());
    raise exception 'Unowned subscription permitted';
  exception when raise_exception then
    if sqlerrm<>'Lab subscription not found' then raise; end if;
  end;
  if public.nv_has_premium(u)
    or (select count(*) from public.nv_billing_events where provider='simulation')<>7
    or (select count(*) from public.nv_billing_lab_commands)<>7
    or exists(select 1 from public.nv_billing_processing_gate where simulation_enabled)
    or exists(select 1 from public.nv_billing_entitlement_gate where paid_access_enabled)
    or exists(select 1 from public.nv_billing_approved_providers)
  then raise exception 'Final safety or event count check failed'; end if;
  -- Sentinel rolls back every operation in this block, including the simulated claims.
  raise exception using errcode='NV014',message='Billing lab fixture rollback';
exception when sqlstate 'NV014' then
  raise notice 'PASS: v1.4 isolation, lifecycle, idempotency, ACL, and fixture rollback';
end;
$lab_test$;

do $verify$
begin
  if exists(select 1 from public.nv_billing_lab_commands)
    or exists(select 1 from public.nv_billing_checkout_sessions where provider='simulation')
    or exists(select 1 from public.nv_billing_subscriptions where provider='simulation')
    or exists(select 1 from public.nv_billing_events where provider='simulation')
    or exists(select 1 from public.nv_billing_plans where enabled)
    or exists(select 1 from public.nv_billing_processing_gate where simulation_enabled)
    or exists(select 1 from public.nv_billing_entitlement_gate where paid_access_enabled)
    or exists(select 1 from public.nv_billing_approved_providers)
  then raise exception 'Fixture rollback or safety verification failed'; end if;
end;
$verify$;
