-- Run only on isolated staging immediately after readiness migration.
-- Preserve existing v1.4/v1.5 records; all readiness fixtures roll back.
do $readiness_test$
declare
  u uuid; issuer constant text:='https://ygukpebocarfvhqbwlpg.supabase.co/auth/v1';
  req uuid:=gen_random_uuid(); k uuid; purchase uuid; renewal uuid; cancellation uuid; f uuid; annual_case uuid; annual_purchase uuid; exhausted_case uuid;
  v jsonb; existing_subs bigint; existing_events bigint; existing_checkouts bigint; fake_cid uuid; n integer;
begin
  select test_user_id into strict u from public.nv_billing_lab_config where singleton and enabled;
  if exists(select 1 from public.nv_billing_ready_cases) or exists(select 1 from public.nv_billing_ready_commands)
    or exists(select 1 from public.nv_billing_ready_source_events) or exists(select 1 from public.nv_billing_ready_receipts)
    or exists(select 1 from public.nv_billing_ready_notices)
  then raise exception 'Initial acceptance must run before readiness browser tests'; end if;
  select count(*) into existing_subs from public.nv_billing_subscriptions;
  select count(*) into existing_events from public.nv_billing_events;
  select count(*) into existing_checkouts from public.nv_billing_checkout_sessions;
  if has_function_privilege('anon','public.nv_billing_readiness_lab_action(uuid,text,uuid,uuid,text)','EXECUTE')
    or has_function_privilege('anon','public.nv_billing_readiness_lab_overview()','EXECUTE')
    or not has_function_privilege('authenticated','public.nv_billing_readiness_lab_action(uuid,text,uuid,uuid,text)','EXECUTE')
    or has_function_privilege('authenticated','public.nv_ready_receive(uuid,text,bigint,bytea,boolean)','EXECUTE')
    or has_function_privilege('service_role','public.nv_ready_receive(uuid,text,bigint,bytea,boolean)','EXECUTE')
    or has_function_privilege('authenticated','public.nv_billing_account_closeout_status(uuid)','EXECUTE')
    or has_function_privilege('anon','public.nv_billing_my_closeout_status()','EXECUTE')
    or has_function_privilege('anon','public.nv_billing_admin_closeout_status(uuid)','EXECUTE')
    or not has_function_privilege('service_role','public.nv_billing_account_closeout_status(uuid)','EXECUTE')
    or has_table_privilege('authenticated','public.nv_billing_ready_config','SELECT')
    or has_table_privilege('authenticated','public.nv_billing_ready_receipts','UPDATE')
  then raise exception 'Unsafe readiness ACL'; end if;
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform set_config('request.jwt.claim','',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','iss','https://baaygzddafopihtxyyjq.supabase.co/auth/v1','aal','aal1')::text,true);
  begin
    perform public.nv_billing_readiness_lab_overview();
    raise exception 'Wrong issuer permitted';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','iss',issuer,'aal','aal1')::text,true);
  begin
    perform public.nv_billing_admin_closeout_status(u);
    raise exception 'Unverified billing staff closeout access permitted';
  exception when insufficient_privilege then null; end;
  v:=public.nv_billing_my_closeout_status();
  if v->>'safeToDelete' is distinct from 'true' then raise exception 'Own account closeout read failed'; end if;
  v:=public.nv_billing_readiness_lab_overview();
  if v->>'mode' is distinct from 'processor_readiness' or v->>'actualPremium' is distinct from 'false'
    or v->>'realPaymentsEnabled' is distinct from 'false' or v->>'emailDeliveryEnabled' is distinct from 'false'
    or v#>>'{closeout,safeToDelete}' is distinct from 'true'
  then raise exception 'Initial readiness isolation failed'; end if;

  v:=public.nv_billing_readiness_lab_action(req,'start_case',null,null,'premium_monthly');
  k:=(v->>'caseId')::uuid;purchase:=(v->>'eventId')::uuid;
  v:=public.nv_billing_readiness_lab_action(req,'start_case',null,null,'premium_monthly');
  if v->>'outcome' is distinct from 'duplicate' or (v->>'caseId')::uuid is distinct from k
    or (select count(*) from public.nv_billing_ready_cases)<>1 then raise exception 'Case replay duplicated'; end if;
  begin
    perform public.nv_billing_readiness_lab_action(req,'start_case',null,null,'premium_annual');
    raise exception 'Conflicting command accepted';
  exception when raise_exception then if sqlerrm<>'Conflicting readiness command replay' then raise; end if; end;
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'bad_signature',k,purchase,null);
  if v->>'delivery' is distinct from 'rejected' or v->>'reason' is distinct from 'invalid_signature' then raise exception 'Invalid signature accepted'; end if;
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'bad_timestamp',k,purchase,null);
  if v->>'delivery' is distinct from 'rejected' or v->>'reason' is distinct from 'invalid_envelope_or_timestamp'
    or exists(select 1 from public.nv_billing_ready_receipts)
    or (select count(*) from public.nv_billing_subscriptions)<>existing_subs
  then raise exception 'Expired timestamp or rejection wrote a receipt/payment'; end if;
  req:=gen_random_uuid();
  v:=public.nv_billing_readiness_lab_action(req,'interrupt',k,purchase,null);
  if v->>'delivery' is distinct from 'retry' or v->>'reason' is distinct from 'simulated_interrupt' then raise exception 'Interrupted delivery not recoverable'; end if;
  perform public.nv_billing_readiness_lab_action(req,'interrupt',k,purchase,null);
  if not exists(select 1 from public.nv_billing_ready_receipts where event_id=purchase and attempts=1 and deliveries=1)
    or exists(select 1 from public.nv_billing_ready_notices) then raise exception 'Interrupted command replay duplicated or created notice'; end if;
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'deliver',k,purchase,null);
  if v->>'delivery' is distinct from 'applied' or v->>'effect' is distinct from 'created'
    or not exists(select 1 from public.nv_billing_ready_receipts where event_id=purchase and attempts=2 and deliveries=2 and status='applied')
    or not exists(select 1 from public.nv_billing_ready_notices where event_id=purchase and kind='billing_purchase')
  then raise exception 'Purchase delivery failed'; end if;
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'deliver',k,purchase,null);
  if v->>'delivery' is distinct from 'duplicate' or (select count(*) from public.nv_billing_ready_notices)<>1
    or (select count(*) from public.nv_billing_events)<>existing_events+1 then raise exception 'Webhook replay duplicated ledger or notice'; end if;
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'conflicting_replay',k,purchase,null);
  if v->>'delivery' is distinct from 'rejected' or v->>'reason' is distinct from 'conflicting_replay' then raise exception 'Conflicting signed replay accepted'; end if;

  -- Source emits newer revisions independently of delivery. Recover newest then deliver older event.
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'provider_renew',k,null,null); renewal:=(v->>'eventId')::uuid;
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'provider_cancel',k,null,null); cancellation:=(v->>'eventId')::uuid;
  v:=public.nv_billing_readiness_lab_overview();
  if not exists(select 1 from jsonb_array_elements(v->'cases') j where j->>'id'=k::text and j->>'in_sync'='false' and j->>'source_revision'='3' and j->>'ledger_revision'='1')
    then raise exception 'Missing notifications not detected'; end if;
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'reconcile_latest',k,null,null);
  if v->>'delivery' is distinct from 'applied' or v->>'effect' is distinct from 'updated' then raise exception 'Reconciliation failed'; end if;
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'deliver',k,renewal,null);
  if v->>'delivery' is distinct from 'applied' or v->>'effect' is distinct from 'stale'
    or exists(select 1 from public.nv_billing_ready_notices where event_id=renewal)
    or not exists(select 1 from public.nv_billing_ready_notices where event_id=cancellation and kind='billing_cancelled')
  then raise exception 'Stale notification changed state or generated mail'; end if;
  v:=public.nv_billing_readiness_lab_overview();
  if not exists(select 1 from jsonb_array_elements(v->'cases') j where j->>'id'=k::text and j->>'in_sync'='true' and j->>'ledger_status'='canceled' and j->>'simulated_closeout_ready'='true')
    then raise exception 'Closeout reconciliation failed'; end if;
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'provider_refund',k,null,null); f:=(v->>'eventId')::uuid;
  perform public.nv_billing_readiness_lab_action(gen_random_uuid(),'deliver',k,f,null);
  if not exists(select 1 from public.nv_billing_ready_notices where event_id=f and kind='billing_refunded') then raise exception 'Refund notice missing'; end if;
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'provider_dispute',k,null,null); f:=(v->>'eventId')::uuid;
  perform public.nv_billing_readiness_lab_action(gen_random_uuid(),'deliver',k,f,null);
  v:=public.nv_billing_readiness_lab_overview();
  if not exists(select 1 from jsonb_array_elements(v->'cases') j where j->>'id'=k::text and j->>'ledger_status'='disputed' and j->>'simulated_closeout_ready'='false')
    or not exists(select 1 from public.nv_billing_ready_notices where event_id=f and kind='billing_disputed')
  then raise exception 'Dispute closeout/notice failed'; end if;

  -- Annual: a non-purchase delivered before initial purchase must be recoverable.
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'start_case',null,null,'premium_annual');
  annual_case:=(v->>'caseId')::uuid;annual_purchase:=(v->>'eventId')::uuid;
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'provider_fail',annual_case,null,null);f:=(v->>'eventId')::uuid;
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'deliver',annual_case,f,null);
  if v->>'delivery' is distinct from 'retry' or v->>'reason' is distinct from 'purchase_required' then raise exception 'Missing purchase not detected'; end if;
  perform public.nv_billing_readiness_lab_action(gen_random_uuid(),'deliver',annual_case,annual_purchase,null);
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'reconcile_latest',annual_case,null,null);
  if v->>'delivery' is distinct from 'applied' or not exists(select 1 from public.nv_billing_ready_notices where event_id=f and kind='billing_payment_failed')
    then raise exception 'Out-of-order purchase recovery failed'; end if;
  -- Retry exhaustion is flagged, and marking reviewed must not fabricate a payment.
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'start_case',null,null,'premium_monthly');
  exhausted_case:=(v->>'caseId')::uuid;f:=(v->>'eventId')::uuid;
  for n in 1..5 loop
    v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'interrupt',exhausted_case,f,null);
  end loop;
  if v->>'delivery' is distinct from 'needs_review' then raise exception 'Retry limit not enforced'; end if;
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'mark_reviewed',exhausted_case,f,null);
  if v->>'delivery' is distinct from 'reviewed' or not exists(select 1 from public.nv_billing_ready_receipts where event_id=f and attempts=5 and reviewed_at is not null)
    or exists(select 1 from public.nv_billing_ready_notices where event_id=f) then raise exception 'Support review created payment/notice or failed'; end if;
  v:=public.nv_billing_readiness_lab_action(gen_random_uuid(),'deliver',exhausted_case,f,null);
  if v->>'delivery' is distinct from 'needs_review' or v->>'reason' is distinct from 'retry_limit' then raise exception 'Exhausted event was processed'; end if;

  -- Billing closeout guard: stage simulation alone cannot block real account deletion.
  v:=public.nv_billing_account_closeout_status(u);
  if v->>'safeToDelete' is distinct from 'true' then raise exception 'Simulation incorrectly blocks deletion'; end if;
  -- One deliberately synthetic non-test provider-name row; never approved, never processed; rollback only.
  insert into public.nv_billing_checkout_sessions(user_id,plan_id,provider,amount_minor,currency,provider_checkout_id,expires_at)
    values(u,'premium_monthly','fixture_closeout',999,'USD','nv-ready-v19-fixture-closeout',now()+interval '30 minutes') returning id into fake_cid;
  v:=public.nv_billing_account_closeout_status(u);
  if v->>'safeToDelete' is distinct from 'false' or v->>'openCheckouts' is distinct from '1' then raise exception 'Unresolved checkout did not block deletion'; end if;
  update public.nv_billing_checkout_sessions set consumed_at=now() where id=fake_cid;
  insert into public.nv_billing_subscriptions(user_id,checkout_session_id,plan_id,provider,provider_subscription_id,status,paid_through,auto_renews,source_revision)
    values(u,fake_cid,'premium_monthly','fixture_closeout','nv-ready-v19-fixture-sub','active',now()+interval '1 month',true,1);
  v:=public.nv_billing_account_closeout_status(u);
  if v->>'safeToDelete' is distinct from 'false' or v->>'unresolvedSubscriptions' is distinct from '1'
    then raise exception 'Unresolved subscription did not block deletion'; end if;
  if public.nv_has_premium(u) or exists(select 1 from public.nv_billing_processing_gate where simulation_enabled)
    or exists(select 1 from public.nv_billing_entitlement_gate where paid_access_enabled)
    or exists(select 1 from public.nv_billing_approved_providers)
  then raise exception 'Final readiness isolation failed'; end if;
  raise exception using errcode='NV019',message='Readiness fixture rollback';
exception when sqlstate 'NV019' then
  if (select count(*) from public.nv_billing_subscriptions)<>existing_subs
    or (select count(*) from public.nv_billing_events)<>existing_events
    or (select count(*) from public.nv_billing_checkout_sessions)<>existing_checkouts
  then raise exception 'Prior billing records changed during fixture rollback'; end if;
  raise notice 'PASS: signed delivery, replay, stale, reconciliation, recovery, notices, closeout, and fixture rollback';
end;
$readiness_test$;
do $verify$
begin
  if exists(select 1 from public.nv_billing_ready_cases) or exists(select 1 from public.nv_billing_ready_commands)
    or exists(select 1 from public.nv_billing_ready_source_events) or exists(select 1 from public.nv_billing_ready_receipts)
    or exists(select 1 from public.nv_billing_ready_notices)
    or exists(select 1 from public.nv_billing_checkout_sessions where provider_checkout_id like 'nv-ready-v19-%')
    or exists(select 1 from public.nv_billing_subscriptions where provider_subscription_id like 'nv-ready-v19-%')
    or exists(select 1 from public.nv_billing_events where provider_event_id like 'nv-ready-v19-%')
    or exists(select 1 from public.nv_billing_plans where enabled)
    or exists(select 1 from public.nv_billing_processing_gate where simulation_enabled)
    or exists(select 1 from public.nv_billing_entitlement_gate where paid_access_enabled)
    or exists(select 1 from public.nv_billing_approved_providers)
  then raise exception 'Readiness rollback or safety verification failed'; end if;
end;
$verify$;
