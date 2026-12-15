import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const migration=readFileSync(new URL('../supabase/migrations/202612150003_billing_transaction_core.sql',import.meta.url),'utf8');
const staging=readFileSync(new URL('../scripts/billing-transaction-staging-test.sql',import.meta.url),'utf8');
test('transaction processor is simulation only and disabled by default',()=>{
 assert.match(migration,/simulation_enabled boolean not null default false/);
 assert.match(migration,/p_provider is distinct from 'simulation'/);
 assert.match(migration,/Billing processing disabled/);
});
test('transaction RPC is invoker-only and unavailable to public API roles',()=>{
 assert.match(migration,/security invoker set search_path = ''/);
 assert.match(migration,/revoke all on function public\.nv_billing_apply_snapshot[^\n]+from public,anon,authenticated/);
 assert.match(migration,/grant execute on function public\.nv_billing_apply_snapshot[^\n]+to service_role/);
});
test('atomic event and checkout locking and normalized replay handling are present',()=>{
 assert.match(migration,/pg_advisory_xact_lock/);
 assert.match(migration,/checkout_sessions where id=p_checkout_id for update/);
 assert.match(migration,/e\.normalized_snapshot is distinct from payload/);
 assert.match(migration,/p_revision < s\.source_revision/);
 assert.match(migration,/c\.amount_minor is distinct from p_amount_minor/);
});
test('staging checks both plans and rolls back',()=>{
 assert.match(staging,/premium_monthly','premium_annual/);
 assert.match(staging,/billing-test@example\.com/);
 assert.match(staging,/All 27 transaction checks passed/);
 assert.match(staging,/rollback;\s*$/);
});
