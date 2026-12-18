import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {STAGING_URL,STAGING_REF,TEST_EMAIL,validPublicKey,validOverview,permittedActions,formatMoney,createLabClient} from '../billing-lab-core.js';
const r=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const key='sb_publishable_abcdefgh1234567';
const claims=(role,ref)=>'e30.'+Buffer.from(JSON.stringify({role,ref})).toString('base64url')+'.abc';
const overview={environment:'staging',projectRef:STAGING_REF,actualPremium:false,realPaymentsEnabled:false,plans:[],subscriptions:[],events:[]};
const command={p_request_id:'00aa0000-0000-4000-a000-000000000001',p_action:'purchase',p_plan_id:'premium_monthly',p_subscription_id:null};
test('public staging keys only',()=>{
  assert.equal(validPublicKey(key),true);
  assert.equal(validPublicKey(claims('anon',STAGING_REF)),true);
  for (const x of ['sb_secret_abcdefgh1234567',claims('service_role',STAGING_REF),claims('anon','production'),'',null])assert.equal(validPublicKey(x),false);
});
test('overview fails closed on incorrect environment and enabled payments',()=>{
  assert.equal(validOverview(overview),true);
  for(const x of [{actualPremium:true},{realPaymentsEnabled:true},{projectRef:'production'},{environment:'production'},{events:null}])assert.equal(validOverview({...overview,...x}),false);
});
test('lifecycle actions track renewal and access state',()=>{
  const s={status:'active',auto_renews:true,paid_through:'2030-01-01'};
  assert.deepEqual(permittedActions(s,0),{renew:true,fail:true,cancel:true,expire:true,refund:true});
  assert.deepEqual(permittedActions({...s,status:'past_due'},0),{renew:true,fail:false,cancel:true,expire:true,refund:true});
  assert.deepEqual(permittedActions({...s,status:'canceled',auto_renews:false},0),{renew:false,fail:false,cancel:false,expire:true,refund:true});
  assert.deepEqual(permittedActions({...s,status:'refunded',auto_renews:false},0),{renew:false,fail:false,cancel:false,expire:false,refund:false});
  assert.equal(formatMoney(999,'USD'),'$9.99');assert.equal(formatMoney(9999,'USD'),'$99.99');
});
test('requests use only staging, fixed login, and minimal command; retries preserve UUID',async()=>{
  const calls=[];let fail=true;
  const client=createLabClient(async(url,opts)=>{
    assert.ok(url.startsWith(STAGING_URL+'/'));calls.push([url,opts]);
    if(url.includes('/token?'))return Response.json({access_token:'disposable-session',user:{email:TEST_EMAIL}});
    if(url.endsWith('nv_billing_lab_overview'))return Response.json(overview);
    if(url.endsWith('nv_billing_lab_action')){if(fail){fail=false;throw new Error('network');}return Response.json({environment:'staging',outcome:'duplicate'});}
    return new Response(null,{status:204});
  });
  await assert.rejects(client.signIn('sb_secret_abcdefgh1234567','pass'));assert.equal(calls.length,0);
  await client.signIn(key,'pass');
  assert.deepEqual(JSON.parse(calls[0][1].body),{email:TEST_EMAIL,password:'pass'});
  assert.equal(calls[0][1].headers.Authorization,undefined);
  assert.equal(calls[1][1].headers.Authorization,'Bearer disposable-session');
  assert.equal(calls[1][1].credentials,'omit');assert.equal(calls[1][1].redirect,'error');
  await assert.rejects(client.action(command),e=>e.uncertain===true);
  assert.equal((await client.action(command)).outcome,'duplicate');
  assert.deepEqual(JSON.parse(calls[2][1].body),command);assert.deepEqual(JSON.parse(calls[3][1].body),command);
  await client.signOut();await assert.rejects(client.overview(),/Sign in/);
});
test('migration binds verified stage identity, preserves gates, and journals command',()=>{
  const sql=r('supabase/migrations/202612180002_billing_checkout_lab.sql');
  assert.ok(sql.includes(STAGING_URL+'/auth/v1'));
  assert.match(sql,/auth\.jwt\(\)->>'role' is distinct from 'authenticated'/);
  assert.match(sql,/a\.id=u and lower\(a\.email\)='billing-test@example\.com'/);
  assert.match(sql,/for update;/);assert.match(sql,/Conflicting lab request replay/);
  assert.match(sql,/simulation_enabled=true[\s\S]+nv_billing_apply_snapshot\([\s\S]+simulation_enabled=false/);
  assert.doesNotMatch(sql,/(?:insert into|update|delete from) public\.(?:user_entitlements|nv_billing_entitlement_gate|nv_billing_approved_providers|nv_billing_plans)\b/i);
  assert.match(sql,/if sid is null or public\.nv_has_premium\(u\)/);
});
test('browser has no production SDK, storage, payment fields, or payment redirects',()=>{
  const html=r('billing-lab.html'),ui=r('billing-lab.js'),core=r('billing-lab-core.js');
  assert.ok(html.includes('connect-src '+STAGING_URL));
  for(const x of [html,ui,core])assert.doesNotMatch(x,/baaygzddafopihtxyyjq|localStorage|sessionStorage|supabaseClient\.js|innerHTML/);
  assert.match(ui,/pending=\{p_request_id:crypto\.randomUUID\(\)/);
  assert.match(ui,/execute\(pending\)/);
});
test('SQL acceptance test rolls back all fixtures and checks zero records',()=>{
  const sql=r('scripts/billing-checkout-lab-staging-test.sql');
  assert.match(sql,/raise exception using errcode='NV014'/);
  assert.match(sql,/exception when sqlstate 'NV014'/);
  assert.match(sql,/Fixture rollback or safety verification failed/);
});
