import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderEmail } from '../supabase/functions/_shared/notification-email.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const sql=read('supabase/migrations/202612180001_billing_management.sql');
const ui=read('billing-management.js');
test('paid entitlement uses an empty approved-provider table and excludes test providers',()=>{
 assert.match(sql,/create table public\.nv_billing_approved_providers/);
 assert.doesNotMatch(sql,/insert into public\.nv_billing_approved_providers/i);
 assert.match(sql,/join public\.nv_billing_approved_providers a on a\.provider=s\.provider/);
 assert.match(sql,/s\.provider !~ '\^\(simulation\|sandbox\|test\)/);
 assert.match(sql,/e\.premium_until is null or e\.premium_until > now\(\)/);
 assert.doesNotMatch(sql,/(?:insert into|update|delete from) public\.user_entitlements/i);
});
test('read model private and owner view bound exclusively to auth.uid',()=>{
 assert.match(sql,/revoke all on function public\.nv_billing_read_model\(uuid,boolean\) from public,anon,authenticated,service_role/);
 assert.match(sql,/create function public\.nv_billing_my_overview\(\)/);
 assert.match(sql,/public\.nv_billing_read_model\(u,false\)/);
 assert.match(sql,/else to_jsonb\(s\)-'user_id'-'provider'/);
 assert.doesNotMatch(sql,/normalized_snapshot|provider_checkout_id|provider_subscription_id/);
});
test('admin uses server-side current actor verification and audit',()=>{
 assert.match(sql,/auth\.jwt\(\)->>'aal'/);
 assert.match(sql,/public\.is_nullverse_void_architect_aal2\(u\) is distinct from true/);
 assert.match(sql,/billing_overview_viewed/);
 assert.match(sql,/limit 50/);assert.match(sql,/limit 100/);
 assert.match(read('admin.js'),/\["aegis","billing"\]\.includes\(name\) && currentRole !== "void_architect"/);
});
test('new customer and admin controls are read-only and avoid HTML injection',()=>{
 assert.match(ui,/supabase\.rpc\('nv_billing_my_overview'\)/);
 assert.match(ui,/supabase\.rpc\('nv_billing_admin_overview'/);
 assert.match(ui,/textContent=text/);
 assert.doesNotMatch(ui,/innerHTML|\.insert\(|\.update\(|\.delete\(|\.upsert\(/);
 assert.match(ui,/paymentsEnabled===false && data\.cancellationEnabled===false/);
 assert.match(read('account-settings.html'),/data-bm-customer/);assert.match(read('admin.html'),/data-bm-admin/);
});
test('billing mail templates use existing accounts sender and escape references',()=>{
 for(const kind of ['billing_purchase','billing_renewal','billing_cancelled','billing_payment_failed','billing_expired']){
  const mail=renderEmail(kind,{reference:'<script>not safe</script>',expires:'2027-01-01T00:00:00Z',reason:'PRIVATE',cardNumber:'SECRET'});
  assert.match(mail.from,/accounts@mail\.nullverse\.dev/);
  assert.match(mail.html,/account-settings\.html#membership/);
  assert.match(mail.html,/&lt;script&gt;/);
  assert.doesNotMatch(mail.html,/<script>|PRIVATE|SECRET/);
  assert.match(mail.text,/Recorded paid-through date/);
 }
 assert.doesNotMatch(sql,/nv_email_enqueue|nullverse_email_outbox/);
});
test('staging test is rolled back and tests simulation rejection, owner isolation and admin denial',()=>{
 const s=read('scripts/billing-management-staging-test.sql');
 assert.match(s,/rollback;/);
 for(const x of ['Simulation unexpectedly granted paid access','Cross-account information leak','Unverified admin read allowed','Non-architect admin read allowed','Independent premium grant missing'])assert.ok(s.includes(x));
});
