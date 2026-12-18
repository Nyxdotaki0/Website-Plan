-- Run only on isolated staging immediately after v1.5 installation.
-- Existing v1.4 simulations are preserved. All v1.5 test fixtures roll back.
do $policy_test$
declare
  u uuid;
  issuer constant text := 'https://ygukpebocarfvhqbwlpg.supabase.co/auth/v1';
  req uuid:=gen_random_uuid();
  cid uuid; sid uuid; annual uuid;
  v jsonb; before_paid timestamptz; before_time timestamptz;
  old_records bigint;
begin
  select test_user_id into strict u from public.nv_billing_lab_config where singleton and enabled;
  if exists(select 1 from public.nv_billing_policy_lab_commands) or exists(select 1 from public.nv_billing_policy_lab_memberships)
    or exists(select 1 from public.nv_billing_policy_lab_checkouts) or exists(select 1 from public.nv_billing_policy_lab_clock)
  then raise exception 'Run v1.5 initial acceptance before making v1.5 browser simulations'; end if;
  select count(*) into old_records from public.nv_billing_subscriptions;
  if has_function_privilege('anon','public.nv_billing_policy_lab_action(uuid,text,text,uuid)','EXECUTE')
    or has_function_privilege('anon','public.nv_billing_policy_lab_overview()','EXECUTE')
    or not has_function_privilege('authenticated','public.nv_billing_policy_lab_action(uuid,text,text,uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.nv_policy_apply(uuid,uuid,text,text,text,timestamptz,boolean)','EXECUTE')
    or has_function_privilege('authenticated','public.nv_policy_confirm_checkout(uuid,uuid,timestamptz,text)','EXECUTE')
    or has_table_privilege('authenticated','public.nv_billing_policy_lab_memberships','INSERT')
    or has_table_privilege('authenticated','public.nv_billing_policy_lab_checkouts','UPDATE')
  then raise exception 'Unsafe membership lab ACL'; end if;
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform set_config('request.jwt.claim','',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','iss','https://baaygzddafopihtxyyjq.supabase.co/auth/v1','aal','aal1')::text,true);
  begin
    perform public.nv_billing_policy_lab_overview();
    raise exception 'Wrong issuer permitted';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','iss',issuer,'aal','aal1')::text,true);
  v:=public.nv_billing_policy_lab_overview();
  if v->>'mode' is distinct from 'single_membership' or v->>'actualPremium' is distinct from 'false'
    or v->>'realPaymentsEnabled' is distinct from 'false' or v->'current' is distinct from 'null'::jsonb
    or v->'pendingCheckout' is distinct from 'null'::jsonb
  then raise exception 'Initial policy lab view failed'; end if;
  -- First reservation, exact duplicate and different-request duplicate.
  v:=public.nv_billing_policy_lab_action(req,'start_checkout','premium_monthly',null);
  cid:=(v->>'checkoutId')::uuid;
  v:=public.nv_billing_policy_lab_action(req,'start_checkout','premium_monthly',null);
  if v->>'outcome' is distinct from 'duplicate' or (v->>'checkoutId')::uuid is distinct from cid
    or (select count(*) from public.nv_billing_policy_lab_checkouts where status='pending')<>1
  then raise exception 'Checkout idempotency failed'; end if;
  begin
    perform public.nv_billing_policy_lab_action(req,'start_checkout','premium_annual',null);
    raise exception 'Conflicting replay accepted';
  exception when raise_exception then if sqlerrm<>'Conflicting membership command replay' then raise; end if; end;
  begin
    perform public.nv_billing_policy_lab_action(gen_random_uuid(),'start_checkout','premium_annual',null);
    raise exception 'Second pending checkout allowed';
  exception when raise_exception then if sqlerrm<>'A checkout is already pending; resume or abandon it' then raise; end if; end;
  perform public.nv_billing_policy_lab_action(gen_random_uuid(),'abandon_checkout',null,cid);
  begin
    perform public.nv_billing_policy_lab_action(gen_random_uuid(),'confirm_checkout',null,cid);
    raise exception 'Abandoned checkout confirmed';
  exception when raise_exception then if sqlerrm<>'Pending checkout changed or expired; refresh' then raise; end if; end;
  v:=public.nv_billing_policy_lab_action(gen_random_uuid(),'start_checkout','premium_monthly',null);
  cid:=(v->>'checkoutId')::uuid;
  perform public.nv_billing_policy_lab_action(gen_random_uuid(),'advance_checkout_expiry',null,cid);
  begin
    perform public.nv_billing_policy_lab_action(gen_random_uuid(),'confirm_checkout',null,cid);
    raise exception 'Expired checkout confirmed';
  exception when raise_exception then if sqlerrm<>'Pending checkout changed or expired; refresh' then raise; end if; end;
  -- Recoverable checkout; refresh reads reservation without taking a payment.
  v:=public.nv_billing_policy_lab_action(gen_random_uuid(),'start_checkout','premium_monthly',null);
  cid:=(v->>'checkoutId')::uuid;
  v:=public.nv_billing_policy_lab_overview();
  if (v#>>'{pendingCheckout,checkout_id}')::uuid is distinct from cid or v->'current' is distinct from 'null'::jsonb
  then raise exception 'Pending checkout recovery failed'; end if;
  req:=gen_random_uuid();
  v:=public.nv_billing_policy_lab_action(req,'confirm_checkout',null,cid);
  sid:=(v->>'subscriptionId')::uuid;
  v:=public.nv_billing_policy_lab_action(req,'confirm_checkout',null,cid);
  if v->>'outcome' is distinct from 'duplicate' or (v->>'subscriptionId')::uuid is distinct from sid
    or (select count(*) from public.nv_billing_events where subscription_id=sid)<>1
  then raise exception 'Purchase replay created duplicate effect'; end if;
  v:=public.nv_billing_policy_lab_overview();
  before_time:=(v->>'virtualNow')::timestamptz;
  before_paid:=(v#>>'{current,paid_through}')::timestamptz;
  if (v#>>'{current,id}')::uuid is distinct from sid or v#>>'{current,sandbox_access}' is distinct from 'true'
    or v#>>'{current,amount_minor}' is distinct from '999' or before_paid is distinct from before_time+interval '1 month'
  then raise exception 'Monthly membership failed'; end if;
  begin
    perform public.nv_billing_policy_lab_action(gen_random_uuid(),'start_checkout','premium_annual',null);
    raise exception 'Overlapping membership accepted';
  exception when raise_exception then if sqlerrm<>'A membership is already current' then raise; end if; end;
  -- Schedule, cancel clears planned switch, resume original plan, and a failed renewal preserves paid access.
  perform public.nv_billing_policy_lab_action(gen_random_uuid(),'schedule_switch','premium_annual',sid);
  v:=public.nv_billing_policy_lab_overview();
  if v#>>'{current,scheduled_plan_id}' is distinct from 'premium_annual' or v#>>'{current,plan_id}' is distinct from 'premium_monthly'
    or (v#>>'{current,paid_through}')::timestamptz is distinct from before_paid
  then raise exception 'Switch changed current plan prematurely'; end if;
  perform public.nv_billing_policy_lab_action(gen_random_uuid(),'cancel',null,sid);
  v:=public.nv_billing_policy_lab_overview();
  if v#>>'{current,status}' is distinct from 'canceled' or v#>>'{current,sandbox_access}' is distinct from 'true'
    or v#>>'{current,auto_renews}' is distinct from 'false' or v#>>'{current,scheduled_plan_id}' is not null
  then raise exception 'Cancellation did not preserve time/clear switch'; end if;
  perform public.nv_billing_policy_lab_action(gen_random_uuid(),'resume',null,sid);
  perform public.nv_billing_policy_lab_action(gen_random_uuid(),'fail_renewal',null,sid);
  v:=public.nv_billing_policy_lab_overview();
  if v#>>'{current,status}' is distinct from 'past_due' or v#>>'{current,sandbox_access}' is distinct from 'true'
    or (v#>>'{current,paid_through}')::timestamptz is distinct from before_paid
  then raise exception 'Failed renewal removed unexpired access'; end if;
  begin
    perform public.nv_billing_policy_lab_action(gen_random_uuid(),'renew_due',null,sid);
    raise exception 'Early renewal allowed';
  exception when raise_exception then if sqlerrm<>'Renewal is not due' then raise; end if; end;
  perform public.nv_billing_policy_lab_action(gen_random_uuid(),'advance_to_due',null,sid);
  v:=public.nv_billing_policy_lab_overview();
  if v#>>'{current,sandbox_access}' is distinct from 'false' then raise exception 'Past-due membership has unpaid access'; end if;
  req:=gen_random_uuid();
  perform public.nv_billing_policy_lab_action(req,'renew_due',null,sid);
  perform public.nv_billing_policy_lab_action(req,'renew_due',null,sid);
  v:=public.nv_billing_policy_lab_overview();
  if (v#>>'{current,id}')::uuid is distinct from sid or v#>>'{current,status}' is distinct from 'active'
    or (v#>>'{current,paid_through}')::timestamptz is distinct from before_paid+interval '1 month'
  then raise exception 'Same-plan renewal failed or duplicated'; end if;
  -- Plan switch takes effect only at the next paid-through boundary, with old member in history.
  perform public.nv_billing_policy_lab_action(gen_random_uuid(),'schedule_switch','premium_annual',sid);
  perform public.nv_billing_policy_lab_action(gen_random_uuid(),'clear_switch',null,sid);
  perform public.nv_billing_policy_lab_action(gen_random_uuid(),'schedule_switch','premium_annual',sid);
  perform public.nv_billing_policy_lab_action(gen_random_uuid(),'advance_to_due',null,sid);
  v:=public.nv_billing_policy_lab_action(gen_random_uuid(),'renew_due',null,sid);
  annual:=(v->>'subscriptionId')::uuid;
  v:=public.nv_billing_policy_lab_overview();
  if annual is null or annual=sid or v#>>'{current,plan_id}' is distinct from 'premium_annual'
    or v#>>'{current,amount_minor}' is distinct from '9999' or v#>>'{current,sandbox_access}' is distinct from 'true'
    or (v#>>'{current,paid_through}')::timestamptz is distinct from (v->>'virtualNow')::timestamptz+interval '1 year'
    or (select count(*) from public.nv_billing_policy_lab_memberships where user_id=u and is_current)<>1
    or not exists(select 1 from jsonb_array_elements(v->'subscriptions') j where j->>'id'=sid::text and j->>'status'='expired')
  then raise exception 'Boundary plan switch failed'; end if;
  begin
    perform public.nv_billing_policy_lab_action(gen_random_uuid(),'refund',null,sid);
    raise exception 'Stale membership action affected current membership';
  exception when raise_exception then if sqlerrm<>'Current membership changed; refresh' then raise; end if; end;
  -- Refund releases membership slot. A subsequent canceled subscription expires at its paid boundary.
  perform public.nv_billing_policy_lab_action(gen_random_uuid(),'refund',null,annual);
  v:=public.nv_billing_policy_lab_overview();
  if v->'current' is distinct from 'null'::jsonb or not exists(select 1 from jsonb_array_elements(v->'subscriptions') j where j->>'id'=annual::text and j->>'status'='refunded')
  then raise exception 'Refund did not release membership'; end if;
  v:=public.nv_billing_policy_lab_action(gen_random_uuid(),'start_checkout','premium_monthly',null);
  cid:=(v->>'checkoutId')::uuid;
  v:=public.nv_billing_policy_lab_action(gen_random_uuid(),'confirm_checkout',null,cid);
  sid:=(v->>'subscriptionId')::uuid;
  perform public.nv_billing_policy_lab_action(gen_random_uuid(),'cancel',null,sid);
  perform public.nv_billing_policy_lab_action(gen_random_uuid(),'advance_to_due',null,sid);
  v:=public.nv_billing_policy_lab_overview();
  if v->'current' is distinct from 'null'::jsonb or v->>'actualPremium' is distinct from 'false'
    or not exists(select 1 from jsonb_array_elements(v->'subscriptions') j where j->>'id'=sid::text and j->>'status'='expired')
    or (select count(*) from public.nv_billing_subscriptions)<>old_records+3
    or exists(select 1 from public.nv_billing_processing_gate where simulation_enabled)
    or exists(select 1 from public.nv_billing_entitlement_gate where paid_access_enabled)
    or exists(select 1 from public.nv_billing_approved_providers)
  then raise exception 'Expiration or final isolation failed'; end if;
  raise exception using errcode='NV015',message='Membership lab fixture rollback';
exception when sqlstate 'NV015' then
  raise notice 'PASS: membership reservations, replay, renewal, cancellation, plan change, refund, expiry and rollback';
end;
$policy_test$;
do $verify$
begin
  if exists(select 1 from public.nv_billing_policy_lab_commands)
    or exists(select 1 from public.nv_billing_policy_lab_memberships)
    or exists(select 1 from public.nv_billing_policy_lab_checkouts)
    or exists(select 1 from public.nv_billing_policy_lab_clock)
    or exists(select 1 from public.nv_billing_checkout_sessions where provider='simulation' and provider_checkout_id like 'nv-policy-v15-%')
    or exists(select 1 from public.nv_billing_subscriptions where provider='simulation' and provider_subscription_id like 'nv-policy-v15-%')
    or exists(select 1 from public.nv_billing_events where provider='simulation' and provider_event_id like 'nv-policy-v15-%')
    or exists(select 1 from public.nv_billing_plans where enabled)
    or exists(select 1 from public.nv_billing_processing_gate where simulation_enabled)
    or exists(select 1 from public.nv_billing_entitlement_gate where paid_access_enabled)
    or exists(select 1 from public.nv_billing_approved_providers)
  then raise exception 'Policy fixture rollback or safety verification failed'; end if;
end;
$verify$;
