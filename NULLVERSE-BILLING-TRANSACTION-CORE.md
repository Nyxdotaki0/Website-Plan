# Billing v1.2 — Transaction core (staging only)

This update builds on Billing v1.1. No live payments, real provider adapter, browser checkout, or webhook endpoint is enabled. No existing Premium function, grant, UI, or email behavior changes.

## Preview installation

1. Extract the v1.2 patch over the v1.1 preview branch. Commit and push the preview only.
2. In the separate `nullverse-billing-staging` Supabase project's SQL Editor, run `supabase/migrations/202612150003_billing_transaction_core.sql` once, after the first two migrations. Do not apply to production.
3. Run `scripts/billing-transaction-staging-test.sql` in its entirety. It requires the existing disposable `billing-test@example.com` Auth account, with no entitlements/subscriptions. Expected result: `All 27 transaction checks passed`. The test runs inside a transaction and rolls back all fixture rows and switch changes.
4. Run the verification SQL below. Every switch must be false, fixture subscriptions/events zero (assuming no earlier permanent simulation records). If anything fails, stop and record the error; do not enable gates manually. If a SQL session remains in an aborted transaction, run `rollback;` before retrying.

```sql
select paid_access_enabled from public.nv_billing_entitlement_gate;
select simulation_enabled from public.nv_billing_processing_gate;
select id, enabled from public.nv_billing_plans order by id;
select count(*) as simulated_subscriptions from public.nv_billing_subscriptions where provider='simulation';
select count(*) as simulated_events from public.nv_billing_events where provider='simulation';
```

## Architecture and limitations

`nv_billing_apply_snapshot` is a service-role-only, security-invoker SQL function. It takes a normalized subscription snapshot, binds it to a server-owned checkout record (account, plan, provider checkout ID, currency, price and original checkout completion time), locks event and checkout identities, and atomically changes the subscription and records an event. The amount is the original checkout's plan price, not a payment ledger amount. For a real provider, independent transaction amount/currency, refund and settlement verification must be added. Replays of identical events return `duplicate`; conflicting event IDs or equal revisions fail closed; stale events are recorded without mutating state. Older event rows without a normalized snapshot cannot be replayed through this function. The implementation requires monotonically ordered authoritative revisions; providers without such revisions will need a different reconciliation design, not a fabricated counter.

The processing gate is separate from the entitlement gate. It is disabled by default and the function rejects every provider other than `simulation`, even if the gate is open. Do not enable the processing or entitlement gates persistently. The staging tests temporarily open only the processing gate and roll back. There is no API endpoint to submit fixtures. Production entitlement grants must never accept simulated data; before any real provider deployment, add an explicit production provider allowlist/environment isolation to the entitlement bridge. Checkout eligibility, cancellation APIs, account deletion coordination, event verification, refunds/chargeback policy, transaction ledger, email delivery and customer/admin subscription screens are not implemented here. Provider adapters will require a reviewed follow-up migration and integration tests before live activation.

## Verification performed

159 local Node tests passed, including 4 new static structure checks. These are not database runtime tests. PostgreSQL is not installed in the build environment; the 27 staging checks are supplied but must be executed against Supabase. No remote deployment or database modification was performed.
