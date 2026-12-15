# Billing Foundation v1.1 — entitlement bridge

Prepared against the owner-supplied live definition of `public.nv_has_premium(uuid)` and four-column `public.user_entitlements` schema. This is a staging-only release candidate, not a deployed payment system.

## Changes

- `202612150002_billing_entitlement_bridge.sql` adds a single disabled paid-access gate and extends the existing boolean RPC. It never writes to manual entitlements. Indefinite and unexpired manual grants continue to work independently of paid subscription status.
- Paid access can eventually be derived from an active, canceled, or past-due subscription with a future paid-through date and matching consumed checkout. Pending, expired, refunded and disputed states grant no paid access. These are provisional full-refund/dispute semantics; a real provider's partial refund and chargeback behavior needs review.
- Gate defaults false, ordinary API roles have no table privileges; service_role has read only explicit grant. Existing RPC owner and execute privileges are preserved by CREATE OR REPLACE. The gate is not a payment activation switch; leave it false until reviewed production cutover. No adapter, webhook writer, cancellation API or real payments are implemented.
- No changes to storefront or prices; $9.99 monthly and provisional $99.99 yearly. Existing frontend still uses the same RPC.

## First: read-only production audit

Run `scripts/billing-entitlement-audit.sql` in the existing Supabase SQL Editor. Share the three metadata results (no customer records). Zero rows from pg_policies alone does not confirm RLS or effective privileges. Check grants, column privileges, role bypass and function owner before changing anything. If RLS is off with writable ordinary roles, or ordinary roles have TRUNCATE, treat as a security finding and remediate after reviewing existing admin paths. If RLS is on with no policies, ordinary non-owner roles without bypass cannot access rows through ordinary queries, but privileged RPCs and other access paths still need review.

## Then: staging only

1. Use a separate Supabase project or local Supabase database with the existing entitlement prerequisites. The current site configuration points to production; a private Vercel preview is NOT database isolation. Do not copy production customer data or credentials. Confirm project ref explicitly.
2. Confirm migration history and apply `supabase/migrations/202612150001_billing_foundation.sql` once if not already installed in staging, then `202612150002_billing_entitlement_bridge.sql` once. Run as the existing function owner/authorized migration administrator. Confirm the retained SECURITY DEFINER owner can read all three new tables despite RLS (in the usual Supabase postgres-owner installation it can); don't widen frontend grants. Check the existing function definition still matches the provided audit and no direct-table server-side gating is missed.
3. Create a disposable staging Auth user. Copy `scripts/billing-entitlement-staging-test.sql` into staging SQL Editor, replace the all-zero UUID with that user's ID, and run the complete BEGIN/DO/ROLLBACK script in one execution. The temporary gate enable, synthetic subscription, and manual grants are in one transaction that rolls back; never run this script on production. Verify the gate is false afterwards. If any assertion fails, stop and review. The test is prepared but has not been executed in PostgreSQL here.
4. Test anon/authenticated REST access to billing tables is denied, that the gate is not writable by API roles, that existing users can still call the RPC through the gateway, and that the real UI recognizes Basic and existing manual Premium. Keep checkout disabled.
5. If needed, `scripts/billing-entitlement-rollback.sql` restores the exact original entitlement predicate and disables the gate, without dropping tables or deleting data. Do not blindly run it after later migrations or live billing activation.

## Remaining work

A provider-specific verified webhook and atomic persistence routine (including all-event deduplication, locking, ownership, authoritative revision and transaction amount checks), sandbox end-to-end testing, provider cancellation/reconciliation, account deletion safeguards, admin tools, billing history and notifications. There is no production entitlement writer in this release. Do not enable paid_access_enabled or plan flags now. Verify applicable compliance, approval and pricing before accepting money.

## Local checks

`node --test tests/*.test.mjs` — 155 tests passed, including seven new static/reference-model tests. No PostgreSQL runtime or deployed Supabase access was available here; SQL integration, actual role permissions, browser/mobile and AEGIS integration remain unverified.
