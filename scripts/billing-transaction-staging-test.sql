-- STAGING ONLY. Existing disposable billing-test@example.com account required.
-- All fixture writes and temporary gate changes roll back. No real payments.
begin;
do $test$
declare
  u uuid;
  c uuid;
  token text;
  plan text;
  price integer;
  paid timestamptz;
  event record;
  actual text;
  expected_error text;
  failed boolean;
  tests integer := 0;
  signature text := 'public.nv_billing_apply_snapshot(uuid,text,text,text,text,text,integer,text,text,text,bigint,timestamptz,boolean,timestamptz)';
begin
  select id into u from auth.users where email='billing-test@example.com';
  if u is null then raise exception 'Test account not found'; end if;
  if exists(select 1 from public.user_entitlements where user_id=u) or exists(select 1 from public.nv_billing_subscriptions where user_id=u) then
    raise exception 'Use a disposable account with no memberships'; end if;
  if not exists(select 1 from public.nv_billing_processing_gate where singleton and not simulation_enabled)
    or not exists(select 1 from public.nv_billing_entitlement_gate where singleton and not paid_access_enabled)
    or exists(select 1 from public.nv_billing_plans where enabled) then raise exception 'Expected all billing switches disabled'; end if;
  if has_function_privilege('anon',signature,'EXECUTE') or has_function_privilege('authenticated',signature,'EXECUTE')
    or not has_function_privilege('service_role',signature,'EXECUTE')
    or has_table_privilege('service_role','public.nv_billing_processing_gate','UPDATE') then raise exception 'Unexpected permissions'; end if;
  tests := tests+1;
  foreach plan in array array['premium_monthly','premium_annual'] loop
    select amount_minor into price from public.nv_billing_plans where id=plan;
    if price is distinct from (case when plan='premium_monthly' then 999 else 9999 end) then raise exception 'Unexpected plan price'; end if;
    paid := now()+case when plan='premium_monthly' then interval '1 month' else interval '1 year' end;
    token := gen_random_uuid()::text;
    insert into public.nv_billing_checkout_sessions(user_id,plan_id,provider,amount_minor,currency,provider_checkout_id,expires_at)
    values(u,plan,'simulation',price,'USD',token,now()+interval '1 hour') returning id into c;
    for event in select * from (values
      ('lockout', 'simulation',price,'purchase','active',1::bigint,paid,true,'Billing processing disabled',null::text),
      ('purchase','simulation',price,'purchase','active',1,paid,true,null,'created'),
      ('purchase','simulation',price,'purchase','active',1,paid,true,null,'duplicate'),
      ('purchase','simulation',price,'purchase','active',1,paid+interval '1 day',true,'Conflicting event replay',null),
      ('wrong-price','simulation',price+1,'renewal','active',2,paid,true,'Checkout binding mismatch',null),
      ('real','ccbill',price,'renewal','active',2,paid,true,'Billing processing disabled',null),
      ('renewal','simulation',price,'renewal','active',2,paid+interval '1 month',true,null,'updated'),
      ('old','simulation',price,'reconcile','active',1,paid,true,null,'stale'),
      ('same','simulation',price,'reconcile','active',2,paid+interval '1 month',true,null,'unchanged'),
      ('conflict','simulation',price,'reconcile','active',2,paid,true,'Conflicting provider revision',null),
      ('cancel','simulation',price,'cancel','canceled',3,paid+interval '1 month',false,null,'updated'),
      ('refund','simulation',price,'refund','refunded',4,paid+interval '1 month',false,null,'updated')
    ) as x(event_id,provider,amount,kind,status,revision,period,renews,error_message,result) loop
      if event.event_id='lockout' then
        update public.nv_billing_processing_gate set simulation_enabled=false where singleton;
      else
        update public.nv_billing_processing_gate set simulation_enabled=true where singleton;
      end if;
      failed := false;
      begin
        actual := public.nv_billing_apply_snapshot(c,event.provider,token,token,token||':'||event.event_id,plan,event.amount,'USD',event.kind,event.status,event.revision,event.period,event.renews,now());
      exception when others then
        if event.error_message is null or sqlerrm <> event.error_message then raise; end if;
        failed := true;
      end;
      if event.error_message is not null then
        if not failed then raise exception 'Expected rejection: %',event.event_id; end if;
      elsif actual is distinct from event.result then raise exception 'Wrong result for %: %',event.event_id,actual;
      end if;
      if public.nv_has_premium(u) then raise exception 'Disabled entitlement switch leaked access'; end if;
      tests := tests+1;
    end loop;
    if (select count(*) from public.nv_billing_events where provider='simulation' and provider_event_id like token||':%') <> 6 then raise exception 'Unexpected event count'; end if;
    if not exists(select 1 from public.nv_billing_subscriptions where checkout_session_id=c and status='refunded' and source_revision=4 and not auto_renews) then raise exception 'Incorrect final subscription'; end if;
    tests := tests+1;
  end loop;
  raise notice 'PASS: % transaction checks',tests;
end;
$test$;
select 'All 27 transaction checks passed' as result;
rollback;
