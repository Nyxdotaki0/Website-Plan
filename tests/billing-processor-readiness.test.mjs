import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,webcrypto} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {LIVE_PROVIDER_ENABLED,createSimulationAdapter,validateVerifiedEvidence,assertCheckoutBinding,validateHostedCheckoutUrl,getReadyAdapter,processVerifiedDelivery} from '../supabase/functions/_shared/billing-adapter-contract.mjs';
import {createLabClient,validReadinessOverview,STAGING_URL,STAGING_REF,TEST_EMAIL} from '../billing-lab-core.js';
import {renderEmail} from '../supabase/functions/_shared/notification-email.mjs';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const sql=read('supabase/migrations/202612180004_billing_processor_readiness.sql');
const acceptance=read('scripts/billing-processor-readiness-staging-test.sql');
const key=new Uint8Array(32).fill(7),now=Date.parse('2026-12-18T00:00:00Z');
const eid='11111111-1111-4111-a111-111111111111',cid='22222222-2222-4222-a222-222222222222',uid='33333333-3333-4333-a333-333333333333';
const event={provider:'simulation',environment:'staging',eventId:eid,subscriptionId:'test-sub',checkoutId:'source-checkout',internalCheckoutId:cid,planId:'premium_monthly',kind:'purchase',status:'active',revision:1,paidThrough:'2027-01-18T00:00:00Z',autoRenews:true,amountMinor:999,currency:'USD',checkoutCompletedAt:'2026-12-18T00:00:00Z',paymentReference:'test-charge'};
const checkout={id:cid,userId:uid,environment:'staging',provider:'simulation',providerCheckoutId:'source-checkout',planId:'premium_monthly',amountMinor:999,currency:'USD',createdAt:'2026-12-17T23:45:00Z',expiresAt:'2026-12-18T00:15:00Z',consumedAt:null};
const raw=JSON.stringify({environment:'staging',provider:'simulation',eventId:eid});
const request=({body=raw,signedBody=body,stamp=Math.floor(now/1000),signature,method='POST',length}={})=>{
  const sig=signature??createHmac('sha256',key).update(stamp+'.'+signedBody).digest('hex');
  return new Request('https://example.invalid/webhook',{method,headers:{'x-nv-sim-timestamp':String(stamp),'x-nv-sim-signature':sig,...(length?{'content-length':String(length)}:{})},...(method==='POST'?{body}:{})});
};
test('simulated adapter verifies exact bytes before authoritative lookup and never accepts live provider',async()=>{
  let lookups=0;
  const adapter=createSimulationAdapter({signingKey:key,loadAuthoritativeEvent:async id=>{lookups++;assert.equal(id,eid);return event;},now:()=>now});
  assert.equal(LIVE_PROVIDER_ENABLED,false);
  for(const r of [request({body:raw+' ',signedBody:raw}),request({stamp:Math.floor(now/1000)-301}),request({signature:'0'.repeat(64)}),request({method:'GET'}),request({length:5000}),request({body:'x'.repeat(4097)})])await assert.rejects(adapter.verifyAndNormalizeWebhook(r));
  assert.equal(lookups,0);
  const evidence=await adapter.verifyAndNormalizeWebhook(request());assert.equal(evidence.amountMinor,999);assert.equal(lookups,1);
  assert.throws(()=>getReadyAdapter('live','simulation',adapter));assert.throws(()=>getReadyAdapter('staging','ccbill',adapter));
  await assert.rejects(adapter.createCheckout());await assert.rejects(adapter.cancelRenewal());
});
test('valid signature does not authorize forged environment or mismatched authoritative state',async()=>{
  let lookups=0;
  const adapter=createSimulationAdapter({signingKey:key,loadAuthoritativeEvent:async()=>{lookups++;return {...event,eventId:cid};},now:()=>now});
  await assert.rejects(adapter.verifyAndNormalizeWebhook(request({body:JSON.stringify({environment:'live',provider:'simulation',eventId:eid})})),/envelope/);
  await assert.rejects(adapter.verifyAndNormalizeWebhook(request({body:JSON.stringify({environment:'staging',provider:'simulation',eventId:eid,amountMinor:1})})),/envelope/);
  assert.equal(lookups,0);await assert.rejects(adapter.verifyAndNormalizeWebhook(request()),/Authoritative event mismatch/);assert.equal(lookups,1);
});
test('normalized evidence requires authoritative price, currency, correlation and payment reference',()=>{
  assert.equal(validateVerifiedEvidence({...event,rawCard:'must not propagate'}).rawCard,undefined);
  for(const change of [{amountMinor:0},{currency:'EUR'},{paymentReference:null},{internalCheckoutId:'wrong'},{checkoutCompletedAt:'yesterday'}])assert.throws(()=>validateVerifiedEvidence({...event,...change}));
  assert.equal(assertCheckoutBinding(event,checkout,now).internalCheckoutId,cid);
  for(const change of [{amountMinor:1},{providerCheckoutId:'other'},{planId:'premium_annual'},{environment:'live'},{createdAt:'2026-12-18T00:01:00Z'},{consumedAt:'2026-12-17T23:46:00Z'}])assert.throws(()=>assertCheckoutBinding(event,{...checkout,...change},now),/binding/);
});
test('generic delivery contract cannot persist until verified and checkout-bound',async()=>{
  let writes=0;const adapter=createSimulationAdapter({signingKey:key,loadAuthoritativeEvent:async()=>event,now:()=>now});
  const args={environment:'staging',provider:'simulation',adapter,lookupCheckout:async()=>checkout,persistVerifiedEvent:async e=>{writes++;return e.eventId;},now:()=>now};
  await assert.rejects(processVerifiedDelivery({...args,request:request({signature:'0'.repeat(64)})}));
  await assert.rejects(processVerifiedDelivery({...args,lookupCheckout:async()=>({...checkout,amountMinor:1}),request:request()}));
  assert.equal(writes,0);assert.equal(await processVerifiedDelivery({...args,request:request()}),eid);assert.equal(writes,1);
});
test('future hosted checkout URL must be HTTPS on exact configured host',()=>{
  assert.equal(validateHostedCheckoutUrl('https://pay.example/path',['pay.example']),'https://pay.example/path');
  for(const x of ['http://pay.example','https://pay.example.evil','https://pay.example@evil.example','https://pay.example:9999','javascript:alert(1)'])assert.throws(()=>validateHostedCheckoutUrl(x,['pay.example']));
});
test('readiness client is isolated, read-only fields required, command sends IDs only',async()=>{
  const view={environment:'staging',projectRef:STAGING_REF,mode:'processor_readiness',actualPremium:false,realPaymentsEnabled:false,emailDeliveryEnabled:false,plans:[],subscriptions:[],events:[],cases:[],deliveries:[],notices:[],commands:[],closeout:{safeToDelete:true}};
  assert.equal(validReadinessOverview(view),true);
  for(const change of [{emailDeliveryEnabled:true},{actualPremium:true},{mode:'single_membership'},{deliveries:null},{closeout:{}}])assert.equal(validReadinessOverview({...view,...change}),false);
  const calls=[];const c=createLabClient(async(url,opts)=>{calls.push({url,opts});assert.ok(url.startsWith(STAGING_URL+'/'));
    if(url.includes('/token?'))return Response.json({access_token:'stage',user:{email:TEST_EMAIL}});
    if(url.endsWith('nv_billing_readiness_lab_overview'))return Response.json(view);
    if(url.endsWith('nv_billing_readiness_lab_action'))return Response.json({environment:'staging',mode:'processor_readiness',outcome:'recorded',delivery:'rejected'});
    throw Error('wrong route');},'readiness');
  await c.signIn('sb_publishable_abcdefgh123456','test');
  const command={p_request_id:cid,p_action:'deliver',p_case_id:uid,p_event_id:eid,p_plan_id:null};
  assert.equal((await c.action(command)).delivery,'rejected');assert.deepEqual(JSON.parse(calls[2].opts.body),command);
});
test('SQL verifier authenticates envelope before resolving source and restricts private helpers',()=>{
  assert.match(sql,/octet_length\(raw\)>4096/);assert.match(sql,/stamp<epoch-300 or stamp>epoch\+300/);
  assert.match(sql,/nv_ready_hmac\(convert_to\(stamp::text\|\|'\.'\|\|raw/);
  assert.match(sql,/if diff<>0[\s\S]+envelope:=raw::jsonb/);
  assert.match(sql,/payload_fingerprint is distinct from fingerprint/);
  assert.match(sql,/r\.attempts>=5/);
  assert.match(sql,/revoke all on function public\.nv_ready_receive\([^;]+from public,anon,authenticated,service_role/);
  assert.match(sql,/revoke all on public\.nv_billing_ready_config/);
  assert.match(sql,/nv_billing_ready_config where singleton for update/);
  assert.match(sql,/simulation_enabled=true[\s\S]+nv_billing_apply_snapshot[\s\S]+simulation_enabled=false/);
  assert.doesNotMatch(sql,/(?:insert into|update|delete from) public\.(?:user_entitlements|nv_billing_entitlement_gate|nv_billing_approved_providers|nv_billing_plans)\b/i);
});
test('effective events alone record deduplicated previews, never actual outbox entries',()=>{
  assert.match(sql,/event_id uuid primary key references public\.nv_billing_ready_source_events/);
  assert.match(sql,/if effect in \('created','updated'\)[\s\S]+insert into public\.nv_billing_ready_notices/);
  assert.doesNotMatch(sql,/nv_email_enqueue|nullverse_email_outbox/);
  for(const kind of ['billing_purchase','billing_renewal','billing_cancelled','billing_payment_failed','billing_expired','billing_refunded','billing_disputed']){
    const e=renderEmail(kind,{reference:'<script>not safe</script>',expires:'2027-01-18T00:00:00Z',recipient:'private@example.com'});
    assert.match(e.from,/accounts@mail\.nullverse\.dev/);assert.doesNotMatch(e.html,/<script>|private@example\.com/);assert.match(e.html,/account-settings\.html#membership/);
  }
});
test('closeout RPC service only, owner self-read, staff step-up and audit',()=>{
  assert.match(sql,/provider !~ '\^\(simulation\|sandbox\|test\)/);
  assert.match(sql,/s\.auto_renews or s\.status in \('pending','active','past_due','disputed'\)/);
  assert.match(sql,/revoke all on function public\.nv_billing_account_closeout_status\(uuid\) from public,anon,authenticated,service_role/);
  assert.match(sql,/grant execute on function public\.nv_billing_account_closeout_status\(uuid\) to service_role/);
  assert.match(sql,/public\.nv_billing_account_closeout_status\(u\)/);
  assert.match(sql,/public\.is_nullverse_void_architect_aal2\(u\) is distinct from true/);
  assert.match(sql,/billing_closeout_viewed/);
});
test('SQL acceptance tests replays and failure recovery while preserving old lab records',()=>{
  for(const x of ['Invalid signature accepted','Webhook replay duplicated ledger or notice','Stale notification changed state or generated mail','Out-of-order purchase recovery failed','Retry limit not enforced','Unresolved subscription did not block deletion','Prior billing records changed during fixture rollback'])assert.ok(acceptance.includes(x),x);
  assert.match(acceptance,/raise exception using errcode='NV019'/);assert.match(acceptance,/exception when sqlstate 'NV019'/);
});
