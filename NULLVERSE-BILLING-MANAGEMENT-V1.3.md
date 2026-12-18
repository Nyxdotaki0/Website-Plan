# Billing v1.3 — Management preview (2026-12-18)

Built from the saved Billing v1.2 full archive. If the local site has changed since v1.2, merge the affected files carefully rather than replacing new local work. The v1.3 ZIP is a changed-files overlay, not a Git repository. No deployment or remote database changes were made.

## Changes
- Account Settings → Membership → Load membership details: actual current Premium access, independent manual grant, original checkout price, recorded paid-through and renewal status, recent subscription events.
- Admin → Billing: exact account UUID search or latest records (50 subscriptions, 100 events). Only an active Void Architect with AAL2 can use the server RPC; each successful admin read is audited in the existing security audit log. No raw webhook payload, provider transaction identifiers, card data or arbitrary user email search. Minimal staging without the existing staff helper and audit table fails closed.
- Renders five future billing email kinds with the existing Accounts sender and branded template. It does NOT enqueue or send billing email. No Resend credentials or cron changes needed yet.
- New explicit approved-provider table is empty, restricted to database operators for writes, and disallows simulation/sandbox/test prefixes. The existing Premium RPC still honors manual/lifetime grants; paid access requires a matching approved provider and the existing entitlement gate. Simulation data will not grant Premium through this bridge. v1.1's legacy test that temporarily grants simulation access should be replaced by the v1.3 staging test.
- No real checkout, actual payment receipts/transaction ledger, provider cancellation endpoint, refund operations, auto-renewal changes, or account deletion coordination. The management screens are read-only and clearly indicate this. Provider connection, sandbox checkout integration, and real outbox enqueue remain later work. No new provider or fees required.

## Install safely (preview only)

1. Save local work, switch to the existing `preview/billing-foundation-20261215` branch, ensure it contains v1.2, and extract the patch. Inspect `git diff`. Commit/push the preview branch only.
2. In the **separate billing staging Supabase project** (the one with v1.1/v1.2 and billing-test@example.com), run `supabase/migrations/202612180001_billing_management.sql` once. Do not run against production.
3. Run `scripts/billing-management-staging-test.sql` all at once. It uses SQL auth claim fixtures, checks function grants, verifies the simulation lockout, own-account reads, cross-account denial, independent manual grants and admin denial. Everything rolls back. It does not verify real JWT/MFA or concurrent transactions.
4. Read-only final verification: all switches false, no approved providers, and simulated subscriptions/events zero:

```sql
select paid_access_enabled from public.nv_billing_entitlement_gate;
select simulation_enabled from public.nv_billing_processing_gate;
select id, enabled from public.nv_billing_plans order by id;
select count(*) as approved_providers from public.nv_billing_approved_providers;
select count(*) as simulated_subscriptions from public.nv_billing_subscriptions where provider='simulation';
select count(*) as simulated_events from public.nv_billing_events where provider='simulation';
```

5. The supplied frontend is still configured for the original production Supabase and AEGIS gateway. Vercel preview privacy is NOT backend isolation. Until a full isolated staging site is configured with matching URL/key, auth/profile schema, security helpers, and gateway, the new UI will show a safe unavailable status when its RPCs are not installed. Do not deploy billing SQL to production just to make the preview display records. The minimal staging database used so far can validate the customer RPC and negative admin access, not a full staff session.
6. With an isolated full staging deployment, test signed-in Basic and complimentary Premium accounts, account ownership, actual staff MFA, ordinary staff denial, Void Architect retrieval and audit, empty/failure states, desktop/mobile sizing and keyboard navigation. Existing v1.2 lifecycle tests still pass with the entitlement gate disabled; v1.3 asserts a simulated subscription cannot activate Premium even when the paid entitlement gate is temporarily enabled. Future sandbox UI must have its own staging-only entitlement path, never a production allowlist entry for simulation.

## Results
165 Node regression/unit/static tests passed. No PostgreSQL binary was available here; supplied SQL must be run in staging. Browser executable was missing and visual/live-auth tests were not executed. No email was actually sent. No payment company is connected. Keep all plans and all gates disabled.
