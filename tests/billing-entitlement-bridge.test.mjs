import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {hasPaidAccess,BILLING_ENABLED} from '../supabase/functions/_shared/billing-core.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const sql=read('supabase/migrations/202612150002_billing_entitlement_bridge.sql');
const now=Date.parse('2026-12-15T00:00:00Z');
// Independent reference model, not execution of PostgreSQL SQL.
const effective=(manual,subscription,gate,correlated=true)=>Boolean(manual?.plan==='premium'&&(manual.until===null||Date.parse(manual.until)>now)||gate&&correlated&&hasPaidAccess(subscription,now));
const sub={status:'active',paidThrough:'2027-01-15T00:00:00Z'};
test('paid entitlement is disabled by default and cannot be toggled by ordinary API roles',()=>{assert.equal(BILLING_ENABLED,false);assert.match(sql,/values\(true,false\)/);assert.match(sql,/enable row level security/);assert.match(sql,/revoke all .* from public,anon,authenticated,service_role/);assert.match(sql,/grant select .* to service_role/);assert.doesNotMatch(sql,/grant .*update/i);});
test('bridge preserves original manual predicate and adds separate paid predicate',()=>{assert.match(sql,/e\.plan = 'premium'/);assert.match(sql,/e\.premium_until is null or e\.premium_until > now\(\)/);assert.match(sql,/\) or \(/);assert.match(sql,/s\.paid_through > now\(\)/);assert.match(sql,/s\.status in \('active','canceled','past_due'\)/);assert.doesNotMatch(sql,/(insert into|update|delete from) public\.user_entitlements/i);});
test('paid predicate requires matching consumed checkout and user',()=>{for(const rule of ['c.user_id = s.user_id','c.provider = s.provider','c.plan_id = s.plan_id','c.consumed_at is not null','s.user_id = p_user_id'])assert.ok(sql.includes(rule));});
test('reference model keeps lifetime grants through every subscription status',()=>{for(const status of ['active','past_due','canceled','expired','refunded','disputed','pending'])for(const gate of [true,false])assert.equal(effective({plan:'premium',until:null},{...sub,status},gate),true);});
test('reference model allows paid access only during verified paid period with gate on',()=>{for(const status of ['active','past_due','canceled'])assert.equal(effective(null,{...sub,status},true),true);for(const status of ['expired','refunded','disputed','pending'])assert.equal(effective(null,{...sub,status},true),false);assert.equal(effective(null,sub,false),false);assert.equal(effective(null,sub,true,false),false);assert.equal(effective(null,{...sub,paidThrough:new Date(now).toISOString()},true),false);});
test('reference model preserves timed manual grant and denies expired manual grant',()=>{assert.equal(effective({plan:'premium',until:'2027-01-01T00:00:00Z'},null,false),true);assert.equal(effective({plan:'premium',until:'2026-01-01T00:00:00Z'},null,false),false);});
test('rollback restores original predicate and turns gate off without deleting records',()=>{const rollback=read('scripts/billing-entitlement-rollback.sql');assert.match(rollback,/paid_access_enabled=false/);assert.match(rollback,/e\.premium_until is null or e\.premium_until > now\(\)/);assert.doesNotMatch(rollback,/drop table|delete from|nv_billing_subscriptions/i);});
