import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createLabClient,validPolicyOverview,STAGING_URL,STAGING_REF,TEST_EMAIL} from '../billing-lab-core.js';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const sql=read('supabase/migrations/202612180003_billing_membership_lab.sql');
const tests=read('scripts/billing-membership-lab-staging-test.sql');
const ui=read('billing-membership-lab.js');
const html=read('billing-membership-lab.html');
const overview={environment:'staging',projectRef:STAGING_REF,actualPremium:false,realPaymentsEnabled:false,mode:'single_membership',virtualNow:'2026-12-18T00:00:00Z',plans:[],subscriptions:[],events:[],checkoutHistory:[],commands:[],current:null,pendingCheckout:null};
test('policy overview rejects unexpected environment and missing policy fields',()=>{
  assert.equal(validPolicyOverview(overview),true);
  for(const x of [{mode:'independent'},{actualPremium:true},{realPaymentsEnabled:true},{projectRef:'production'},{virtualNow:'invalid'},{current:{}},{pendingCheckout:{}},{checkoutHistory:null},{commands:null}])assert.equal(validPolicyOverview({...overview,...x}),false);
});
test('policy uses dedicated staging RPC and retries same command without sending prices or dates',async()=>{
  const calls=[];let first=true;
  const client=createLabClient(async(url,opts)=>{
    calls.push({url,opts});assert.ok(url.startsWith(STAGING_URL+'/'));
    if(url.includes('/token?'))return Response.json({access_token:'test-session',user:{email:TEST_EMAIL}});
    if(url.endsWith('nv_billing_policy_lab_overview'))return Response.json(overview);
    if(url.endsWith('nv_billing_policy_lab_action')){
      if(first){first=false;return new Response('',{status:503});}
      return Response.json({environment:'staging',mode:'single_membership',outcome:'duplicate'});
    }
    throw new Error('unexpected endpoint');
  },'policy');
  assert.deepEqual(await client.signIn('sb_publishable_testabc123456','example-password'),overview);
  const cmd={p_request_id:'11111111-1111-4111-a111-111111111111',p_action:'confirm_checkout',p_plan_id:null,p_expected_id:'22222222-2222-4222-a222-222222222222'};
  await assert.rejects(client.action(cmd),e=>e.uncertain===true);
  assert.equal((await client.action(cmd)).outcome,'duplicate');
  assert.deepEqual(JSON.parse(calls[2].opts.body),cmd);assert.deepEqual(JSON.parse(calls[3].opts.body),cmd);
  assert.equal(calls[3].opts.headers.Authorization,'Bearer test-session');
  assert.throws(()=>createLabClient(fetch,'arbitrary-path'));
});
test('policy uses database uniqueness and serialized compare-and-act without altering v1.4',()=>{
  assert.match(sql,/create unique index nv_policy_one_current_membership[^;]+where is_current/);
  assert.match(sql,/create unique index nv_policy_one_pending_checkout[^;]+where status='pending'/);
  assert.match(sql,/nv_billing_lab_config where singleton for update/);
  assert.match(sql,/nv_billing_processing_gate where singleton for update/);
  assert.match(sql,/old\.result->>'expectedId'/);
  assert.match(sql,/Current membership changed; refresh/);
  assert.match(sql,/Pending checkout changed or expired; refresh/);
  assert.match(sql,/A membership is already current/);
  assert.match(sql,/A checkout is already pending/);
  assert.doesNotMatch(sql,/create or replace function public\.nv_billing_lab_(action|overview)/);
});
test('payment effects server priced and correlated; no writes to paid entitlements/provider allowlist',()=>{
  assert.match(sql,/p\.amount_minor,p\.currency,'nv-policy-v15-'/);
  assert.match(sql,/simulation_enabled=true[\s\S]+nv_billing_apply_snapshot[\s\S]+simulation_enabled=false/);
  assert.match(sql,/public\.nv_billing_lab_actor\(\)/);
  assert.match(sql,/revoke all on function public\.nv_policy_apply\([^;]+from public,anon,authenticated,service_role/);
  assert.doesNotMatch(sql,/(?:insert into|update|delete from) public\.(?:user_entitlements|nv_billing_entitlement_gate|nv_billing_approved_providers|nv_billing_plans)\b/i);
  assert.doesNotMatch(sql,/nv_email_enqueue|nullverse_email_outbox/);
});
test('renewal and switch at server-controlled virtual date, cancellation clears switch, expired checkout blocked',()=>{
  assert.match(sql,/if q\.virtual_expires_at<=at_time or c\.expires_at<=now\(\)/);
  assert.match(sql,/if not s\.auto_renews or s\.status not in \('active','past_due'\) or s\.paid_through>at_time/);
  assert.match(sql,/at_time\+period/);
  assert.match(sql,/marker\|\|'-old','expire','expired'[\s\S]+set is_current=false[\s\S]+nv_policy_open_checkout\(u,m\.scheduled_plan_id/);
  assert.match(sql,/marker,'cancel','canceled',s\.paid_through,false[\s\S]+set scheduled_plan_id=null/);
  assert.match(sql,/marker,'decline','past_due',s\.paid_through,true/);
  assert.match(sql,/m\.is_current and s\.status in \('active','past_due','canceled'\) and s\.paid_through>at_time/);
});
test('policy UI renders current, pending and separate history, no persistent credentials or arbitrary fields',()=>{
  for(const id of ['policy-current','policy-checkout','policy-history','policy-checkout-history','policy-events','policy-commands'])assert.ok(html.includes('id="'+id+'"'));
  assert.ok(html.includes('connect-src '+STAGING_URL));
  assert.match(ui,/createLabClient\(fetch,'policy'\)/);
  assert.match(ui,/p_expected_id:id/);
  assert.match(ui,/\!q&&\(\!c\|\|\(c\.status==='canceled'&&due\)\)/);
  assert.doesNotMatch(ui,/innerHTML|localStorage|sessionStorage|p_amount|p_paid_through|p_user_id|p_provider/);
});
test('combined SQL acceptance includes rollback and explicit preservation of existing records',()=>{
  for(const phrase of ['Second pending checkout allowed','Purchase replay created duplicate effect','Expired checkout confirmed','Overlapping membership accepted','Failed renewal removed unexpired access','Boundary plan switch failed','Stale membership action affected current membership','Refund did not release membership'])assert.ok(tests.includes(phrase),phrase);
  assert.match(tests,/raise exception using errcode='NV015'/);
  assert.match(tests,/exception when sqlstate 'NV015'/);
  assert.match(tests,/old_records\+3/);
  assert.match(tests,/provider_checkout_id like 'nv-policy-v15-%'/);
});
