# Nullverse Billing v1.6–v1.9 — Processor-independent readiness pack

Stage reference: `ygukpebocarfvhqbwlpg`. Requires installed v1.5 and the confirmed disposable `billing-test@example.com` account. Base is the saved v1.5 full ZIP; use the patch to preserve newer unrelated local site changes.

**No live money, no provider registrations, no external webhook route, no email sending, and no production Premium changes.** No external payment-provider credential or Resend setup is needed for this lab. Normal website pages and original Supabase URL/key remain as before.

## Install only on staging

1. Open the **separate** billing staging Supabase project and verify its reference in the dashboard. The SQL editor cannot identify the physical database independently, so never run these lab migrations against production.
2. Run `nullverse-billing-v1.9-all-in-one.sql` **once**. It installs the readiness objects and pgcrypto if missing (does not relocate an existing installation). The lab generates a private random simulator signing key inside the DB and does not return it. Lifecycle/security acceptance fixtures run in a rollback-only subtransaction; failure aborts the installation. Existing v1.4 and v1.5 records are preserved.
3. Expected: PASS; readiness enabled true, paid access disabled, simulation processing disabled, zero enabled plans and approved processors, zero readiness cases/events/receipts/notices/commands. Existing v1.4/v1.5 simulation counts may be nonzero. If an error occurs, share the complete error and stop; do not enable gates or change Auth grants. Alternatively run the repository migration followed by the acceptance test before using the browser, but do not use both installation methods.
4. Save local changes separately, switch to the existing private branch, and extract the changed-files overlay into the repo root after switching.

```powershell
git status
git switch preview/billing-foundation-20261215
# Extract v1.9 patch, then stage the listed files (or git add . only with a clean prior status).
git add -- billing-lab-core.js billing-lab.css billing-lab.html billing-membership-lab.html billing-readiness-lab.html billing-readiness-lab.js billing-management.js NULLVERSE-BILLING-PROCESSOR-READINESS-V1.9.md supabase/migrations/202612180004_billing_processor_readiness.sql scripts/billing-processor-readiness-staging-test.sql supabase/functions/_shared/billing-adapter-contract.mjs supabase/functions/_shared/billing-provider.ts supabase/functions/_shared/billing-deletion-guard.mjs supabase/functions/_shared/notification-email.mjs supabase/functions/purge-deleted-accounts/deletion.mjs tests/billing-processor-readiness.test.mjs tests/session-deletion-reliability.test.mjs
git commit -m "Complete processor-independent billing readiness lab v1.9"
git push origin preview/billing-foundation-20261215
```

5. Open your protected Vercel preview at `/billing-readiness-lab.html`. Sign in with the same staging publishable/legacy anon key and existing test password. No additional browser key, webhook signing secret, credential, or Edge Function deployment is required. The old independent and single-membership labs remain available and are separate from these provider-event scenarios. **Do not merge this lab to main or deploy the changed email/deletion Edge Functions to production.** In particular, the changed deletion worker requires the new closeout RPC and provider-specific closeout integration first; without the RPC it intentionally fails closed rather than deleting data.

## What was added

### v1.6 — Provider contract

- Server-only adapter contract carries a provider/environment identity, provider and internal checkout IDs, transaction reference for purchase/renewal, authoritative amount/currency, completed timestamp, revision and subscription state. Server checkout binding rejects changed account association, price, plan, provider, environment, and completion window. Hosted checkout URLs must match explicit HTTPS host allowlists.
- Tested simulated signature adapter and dispatch contract: verification occurs before authoritative simulator lookup; checkout binding happens before trusted persistence callback. Live provider registry remains disabled. The TypeScript provider interface documents checkout, cancel and reconcile operations; the simulator never calls an external provider.
- The Node-tested adapter is a contract/example, not an externally deployed receiver. The SQL lab separately implements the same simulator envelope semantics using pgcrypto. A real provider adapter must implement its own protocol and connect the trusted persistence boundary to the real membership policy; no generic signature format is valid for every merchant.

### v1.7 — Notification security, inbox and recovery

- Test cases create server-owned priced checkout records and simulator-authoritative source events. Events are independently generated and delivered; receipt validation uses the signed raw UTF-8 body, a five-minute simulated freshness window and a private per-install key. Invalid signatures/timestamps are rejected before parsing or payment writes. The signed notification carries only the event identifier; the authoritative simulator supplies the price, state, revision and dates.
- Exact command UUID replay is side-effect free. A receipt preserves a SHA-256 fingerprint of its canonical envelope, delivery/attempt counts, outcome and bounded retry state; altered signed envelope bytes for an existing event are rejected. Simulator deliveries are byte-exact; real providers may need provider-defined canonical identity instead.
- Verified events go through the existing v1.2 transaction processor exclusively as `simulation`. Duplicate and stale outcomes never create duplicate notice intents. Processing exceptions roll back core changes and the temporary gate before recording a retry. Five processing attempts trigger needs-review; the support review action records review without fabricating success or restarting exhausted work. Reconciliation can submit the latest authoritative event; if the first purchase is missing, deliver it before retrying. No production retry scheduler, real reconciliation fetch, or external ingress endpoint is deployed.

### v1.8 — Support and administration

- Readiness lab exposes provider-vs-ledger revision/state comparison, source event inbox, safe retry, stale/duplicate/rejection result and support review audit. Acknowledging review does not change payment state.
- Existing customer/admin management views optionally display read-only local billing closeout data. Owner is bound to auth.uid; staff exact-account lookup requires existing AAL2 Void Architect policy and writes an existing security audit record. Minimal billing staging intentionally cannot positively test real staff MFA or the complete profile/security schema. No real refunds or support mutations appear in normal customer or staff views.

### v1.9 — Email previews and safe deletion preparation

- One deduplicated notice intent for each effective applied purchase, renewal, decline, cancellation, expiry, refund and dispute. No recipient address, no send action, no insertion into real email outbox. Existing branded transactional renderer adds refund and dispute templates; not deployed or sent.
- Local account-closeout service RPC (service-role only) reports open non-test checkouts and unresolved non-test subscriptions, including unknown providers. Test prefixes do not block actual account deletion. Owner/staff read-only wrappers do not authorize deletion. Simulation case UI separately rehearses closeout with authoritative state and ledger in agreement.
- Updated **future** deletion worker checks the closeout RPC before destructive Storage work and again before Auth deletion. Missing RPC, malformed status or unresolved billing stops cleanup/retries the job; it does not automatically call a provider. This is a new deployment dependency, so keep the existing live worker in place for now. Before real integration, provider checkout must reject deletion-pending accounts; cancellation/reconciliation must establish authoritative closeout and coordinate with the deletion worker under appropriate locks. Local preflight is not a guarantee that a provider has canceled. Refund/dispute resolution, financial records retention and actual data deletions must be reviewed against the chosen provider and applicable policy before launch.

## Browser acceptance

Use a new monthly case. It shows source revision 1 and no Nullverse ledger subscription.
1. Click **Bad signature**, then **Expired timestamp** on purchase. Both should reject; no receipt/notice/ledger payment.
2. Click **Simulate interruption**. Receipt shows Retry required and 1 attempt. Click **Retry delivery**. Purchase is processed. Replay notification; delivery count changes, but no second subscription, transaction effect or notice. Click **Conflicting replay**; rejected.
3. Generate renewal, then generate cancellation (source now revision 3) **without delivering renewal**. Reconciliation shows mismatch. Click **Reconcile latest**, then deliver older renewal. Ledger remains canceled at revision 3; older revision reports stale and no renewal notice. Simulated closeout becomes ready.
4. Generate refund, then deliver; see refund preview. Generate dispute, deliver; closeout becomes review required.
5. New annual case: generate failed renewal before delivering purchase. Deliver failure; receipt needs retry because purchase missing. Deliver purchase, then reconcile latest. Correct state becomes past due. No money/actual Premium/email.
6. Optionally create another case and interrupt the purchase five times with distinct commands; mark it reviewed. Further attempts do not process it. This is an operator investigation state, not an automatic override.
7. Refresh/re-login: records persist, no duplicate side effects. v1.4/v1.5 labs retain their records. New readiness cases are independent operator scenarios, not customer subscriptions.
8. Stop readiness lab only with staging operator SQL if needed:

```sql
update public.nv_billing_ready_config set enabled=false where singleton;
```

Stop all labs with the existing `nv_billing_lab_config.enabled=false` switch. Neither switch affects real plan entitlements. All gates must remain disabled.

## Remaining provider-dependent release gates (not optionally skippable)

- Merchant approval, business/website content eligibility, written costs and commercial terms, desired enabled plans and pricing.
- Acquire the selected company's official sandbox docs and credentials. Implement a provider-specific external hosted-checkout adapter, supported authenticated webhook endpoint, raw-body signature verification, authoritative state lookup, refund/cancellation and reconciliation behavior. Do not reuse the mock protocol for real webhooks.
- Compose real persistence with the one-membership invariant, account-deletion locks, source revision mapping, durable inbox/receipt retries, transaction identifiers/financial receipt ledger and email outbox transaction; reconcile actual failed/duplicate/out-of-order transactions and plan changes under the chosen provider's rules. The existing v1.2 transaction processor intentionally rejects non-simulation providers; real apply path still needs a separate approved-provider migration and review.
- Run concurrency, provider test-money, signed webhook, refund/dispute, reconciliation, staff MFA/audit, checkout and deletion race, email outbox and recovery tests. Validate real environment/secret deployment and protected endpoints. Verify a full staging site's separate auth/profile/gateway setup before customer-facing preview or production.
- Decide actual commercial and customer terms (payment timing, cancellation, refunds, taxes, support, retention, chargebacks and pricing). Provider and applicable rules may change the implementation. Confirm merchant approval and an explicit go-live checklist before enabling real plans/entitlements. No real provider is approved or enabled in this pack.

## Verification

190 automated Node regression/unit/static tests passed, including cryptographic adapter tests and deletion guard failure tests. The SQL acceptance suite is supplied but not executed locally (no PostgreSQL runtime); no live browser, external webhook, real sending, simultaneous DB sessions, or deployed worker execution was tested. No remote database, production website, live worker, or Vercel deployment changed during preparation. This is a provider-independent readiness pack, not a certified or complete live payment system.
