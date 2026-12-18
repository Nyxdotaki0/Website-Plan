# Nullverse Billing v1.5 — Single-membership lifecycle lab

**Staging only:** project `ygukpebocarfvhqbwlpg`, existing confirmed disposable user `billing-test@example.com`. Built against v1.4. No payment adapter, financial transactions, automatic emails, production entitlement changes, or production deployment. The existing v1.4 independent-record lab remains available and its data is unchanged.

## Install

1. Use the **separate billing staging Supabase project**, not Nullverse production. v1.4 must be installed and its test account bound to the lab configuration. All live plans, processing and paid access gates must remain off, approved provider allowlist empty.
2. Paste the downloaded `nullverse-billing-v1.5-all-in-one.sql` into the staging SQL Editor and run once. It installs v1.5, exercises lifecycle acceptance fixtures inside a rollback-only subtransaction, and commits only if the assertions pass. Existing v1.4 simulation records are allowed and preserved. Expected: PASS, stage reference, lab enabled true, paid access and simulation processing false, enabled plans and approved providers zero, and zero v1.5 checkouts/memberships/commands. v1.4 simulation count may be nonzero. If an error occurs, stop and share the exact error; do not rerun or enable gates until we identify the cause.
3. Alternatively apply `supabase/migrations/202612180003_billing_membership_lab.sql` then run `scripts/billing-membership-lab-staging-test.sql` before any v1.5 browser commands. Do not run both installation methods.
4. Save unrelated changes, check your branch, switch to `preview/billing-foundation-20261215`, then extract the changed-files overlay into the repo root. Never merge the lab into main. The v1.5 full ZIP is based on the saved v1.4 full source and may not include more recent unrelated local changes. Prefer the patch.

```powershell
git status
git switch preview/billing-foundation-20261215
# Extract the v1.5 patch into the repository root AFTER switching.
git add -- billing-lab.html billing-lab.css billing-lab-core.js billing-membership-lab.html billing-membership-lab.js NULLVERSE-BILLING-MEMBERSHIP-V1.5.md supabase/migrations/202612180003_billing_membership_lab.sql scripts/billing-membership-lab-staging-test.sql tests/billing-membership-lab.test.mjs
git commit -m "Add staging single-membership checkout and renewal lab"
git push origin preview/billing-foundation-20261215
```

5. Open the protected Vercel preview at `/billing-membership-lab.html`. Use the **same staging publishable/anon key and disposable account password** used in v1.4. No service-role key in the browser. The old independent lab at `/billing-lab.html` links to the new lab; all normal site pages and the production client are unchanged.

## Acceptance checklist

- Start monthly checkout ($9.99). Only one pending checkout, no current membership, sandbox access Basic. Refresh or sign out/in: pending reservation still exists. Abandon it, then start another; simulate timeout, ensure expired checkout is in history, cannot be confirmed.
- Start and confirm another monthly checkout: exactly one current membership; actual Premium remains Basic and real charges $0.00. Starting another checkout is blocked even if multiple tabs are open; exact command retries preserve the request UUID.
- Schedule annual plan ($99.99 provisional). Current monthly price and paid-through are unchanged. Remove the plan change if desired, then schedule again. No immediate simulated charge.
- Cancel automatic renewal: access stays until existing paid-through and the scheduled switch is cleared. Resume renewal before expiry. Simulate failed renewal: paid-through stays unchanged.
- Advance to renewal date (lab clock only). Sandbox access ceases when paid-through is reached. Simulate successful renewal: same subscription ID renews if no scheduled plan change; new term and simulated access start. No early or duplicate renewal.
- Schedule annual again, advance to renewal, then simulate successful renewal. **One** current annual membership, prior monthly record in history, no overlap, annual paid-through one year from virtual date. The old simulated term expires and a new term starts atomically. A failed renewal at the boundary does not activate the scheduled plan.
- Refund current simulated annual: membership moves to history and sandbox access ends. New checkout is available. Cancel another membership and advance to expiration: slot releases; history remains.
- Failed renewal after paid-through has no unpaid access. At the boundary an unresolved renewable membership holds the current slot until renewal succeeds, cancellation or refund resolves it. This is a chosen test policy, not a production dunning or grace-period policy.
- Confirm old v1.4 lab remains separate. The lab never writes user entitlements, never approves a provider, never enables the paid entitlement or plan switches, and never sends email.

## Design and constraints

- Dedicated v1.5 policy tables have unique partial indexes for one pending checkout and one current membership per test account. RLS/direct grants are locked down. RPC uses the tested v1.4 staging issuer/account guard and serializes changes using row locks. Replay of an exact command ID returns its original outcome, conflicting reuse is rejected; actions verify the expected membership or checkout ID. Ledger writes reuse the v1.2 normalized transaction processor with a dedicated v1.5 token prefix and temporary transaction-local gate. This isolates v1.4 simulations rather than deleting or importing them.
- Virtual clock is monotonic and only advanced via controlled server rules. Pending holds expire after 30 virtual minutes OR 30 real minutes, whichever comes first. Core checkout dates and event recording dates stay real; term dates are simulated. The virtual clock may be far in the future after several tests; real site time is unaffected.
- Scheduled changes apply at the successful renewal boundary; no partial refunds or proration. The new plan is priced by the staging catalog. A full simulated refund removes current membership access only. This is intentionally a simplified simulated checkout and not a cross-provider live plan-change protocol.
- If user signs out during an ambiguous request, the browser forgets its UUID (no persistent credentials or retry token). On return inspect current and pending records before creating any new action.
- To stop both labs, use the existing staging-only operator switch: `update public.nv_billing_lab_config set enabled=false where singleton;` This preserves records. Never run this or any lab migration in production.

## Verification

179 Node regression/unit/static tests passed. SQL acceptance is included but was **not** executed against PostgreSQL here (no local database runtime). No live login, simultaneous database sessions, or browser rendering were exercised in this build environment. Verify the acceptance SQL in Supabase and the UI on the protected preview. This is a staging policy prototype, not the final multi-account production policy or a merchant integration. Real provider-adapter checkout, webhook security, concurrency/load tests, reconciliation, production subscription transitions, and merchant approval still remain. No remote database or deployment changes have been made.
