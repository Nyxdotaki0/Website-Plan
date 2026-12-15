-- STAGING ONLY, as database owner. Replace the UUID below with a disposable STAGING
-- auth user ID. No real accounts. All fixture changes roll back at the end.
-- Do not run on production or a preview connected to production.
begin;
do $test$
declare
  u uuid := '00000000-0000-0000-0000-000000000000';
  checkout uuid;
  sub uuid;
  s text;
begin
  if u='00000000-0000-0000-0000-000000000000' or not exists(select 1 from auth.users where id=u) then
    raise exception 'Use a disposable staging Auth user UUID';
  end if;
  if exists(select 1 from public.nv_billing_subscriptions where user_id=u) then
    raise exception 'Use a new staging account without subscriptions';
  end if;
  if not exists(select 1 from public.nv_billing_entitlement_gate where singleton and not paid_access_enabled) then
    raise exception 'Expected disabled entitlement gate';
  end if;
  delete from public.user_entitlements where user_id=u;
  if public.nv_has_premium(u) then raise exception 'Basic access mismatch'; end if;
  insert into public.nv_billing_checkout_sessions(user_id,plan_id,provider,amount_minor,currency,expires_at,consumed_at)
  values(u,'premium_monthly','sandbox_fixture',999,'USD',now()+interval '1 hour',now()) returning id into checkout;
  insert into public.nv_billing_subscriptions(user_id,checkout_session_id,plan_id,provider,provider_subscription_id,status,paid_through,auto_renews,source_revision)
  values(u,checkout,'premium_monthly','sandbox_fixture',gen_random_uuid()::text,'active',now()+interval '1 month',true,1) returning id into sub;
  if public.nv_has_premium(u) then raise exception 'Disabled gate leaked paid access'; end if;
  insert into public.user_entitlements(user_id,plan,premium_until) values(u,'premium',null);
  if not public.nv_has_premium(u) then raise exception 'Lifetime grant lost'; end if;
  update public.nv_billing_entitlement_gate set paid_access_enabled=true where singleton;
  update public.nv_billing_subscriptions set status='refunded',auto_renews=false where id=sub;
  if not public.nv_has_premium(u) then raise exception 'Refund revoked independent lifetime grant'; end if;
  update public.user_entitlements set premium_until=now()-interval '1 day' where user_id=u;
  if public.nv_has_premium(u) then raise exception 'Expired manual + refunded subscription granted access'; end if;
  foreach s in array array['active','canceled','past_due'] loop
    update public.nv_billing_subscriptions set status=s,paid_through=now()+interval '1 month' where id=sub;
    if not public.nv_has_premium(u) then raise exception 'Paid period not honored for %',s; end if;
  end loop;
  update public.nv_billing_subscriptions set paid_through=now() where id=sub;
  if public.nv_has_premium(u) then raise exception 'Exact expiry granted access'; end if;
  foreach s in array array['pending','expired','refunded','disputed'] loop
    update public.nv_billing_subscriptions set status=s,paid_through=now()+interval '1 month' where id=sub;
    if public.nv_has_premium(u) then raise exception 'Unpaid status granted access for %',s; end if;
  end loop;
  update public.nv_billing_subscriptions set status='active' where id=sub;
  update public.nv_billing_checkout_sessions set consumed_at=null where id=checkout;
  if public.nv_has_premium(u) then raise exception 'Unconsumed checkout granted access'; end if;
  update public.nv_billing_checkout_sessions set consumed_at=now() where id=checkout;
  update public.user_entitlements set premium_until=now()+interval '1 day' where user_id=u;
  update public.nv_billing_entitlement_gate set paid_access_enabled=false where singleton;
  if not public.nv_has_premium(u) then raise exception 'Timed manual grant lost when gate disabled'; end if;
  if public.nv_has_premium(null) then raise exception 'Null user granted access'; end if;
  raise notice 'Billing entitlement staging assertions passed; fixtures will roll back';
end;
$test$;
rollback;
