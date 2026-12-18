# Nullverse Billing v1.4 — Checkout lab (staging only)

Build base: the saved v1.3 full ZIP. Apply the changed-files overlay to your current billing preview branch, not to `main`. It adds eight files without modifying the production Supabase client or existing pages. Use the full ZIP only if you need a reference copy; it may not contain newer unrelated site changes.

## Setup (one SQL)
1. Open the **separate** Supabase staging project, reference `ygukpebocarfvhqbwlpg`. Confirm the project in the dashboard before opening SQL Editor. The migration cannot independently identify the physical database on which the SQL editor runs; its RPCs require a verified JWT issued by the exact staging project. Never run it in the production project.
2. The already-installed v1.3 schema, empty approved-provider list, disabled plans, disabled paid entitlement and processing switches, zero simulation fixtures, and confirmed Basic Auth user `billing-test@example.com` must be present.
3. Paste and run `nullverse-billing-v1.4-all-in-one.sql` once. It installs only the v1.4 objects, runs SQL lifecycle fixtures inside a rolled-back subtransaction, and commits the new lab configuration after all safety checks pass. Expect `PASS — billing v1.4 lab installed`, reference above, lab enabled true, payments/processing false, and zero enabled plans, approved providers or simulation records. If it errors, stop and share the exact error; do not enable an existing gate to fix it. Do not repeat after successful installation. If using migrations instead, apply `supabase/migrations/202612180002_billing_checkout_lab.sql` then use `scripts/billing-checkout-lab-staging-test.sql` before any browser simulation. Do not run both install methods.

## Site preview

Save existing local changes separately. Switch to your existing `preview/billing-foundation-20261215` branch; extract the patch into your repository root. Review the new files, then:

```powershell
git add -- billing-lab.html billing-lab.css billing-lab-core.js billing-lab.js NULLVERSE-BILLING-CHECKOUT-LAB-V1.4.md supabase/migrations/202612180002_billing_checkout_lab.sql scripts/billing-checkout-lab-staging-test.sql tests/billing-checkout-lab.test.mjs
git commit -m "Add staging-only billing checkout lab v1.4"
git push origin preview/billing-foundation-20261215
```

Open your **protected Vercel preview URL** followed by `/billing-lab.html`. Do not merge this lab into main. You can also serve the repo from localhost in a trusted environment. The standalone page uses only the exact staging Supabase endpoint; other Nullverse pages keep their previous production configuration and are not for simulated purchases.

Obtain the staging publishable key (or legacy anon public key) from your staging project's API key settings. Enter the public key and existing disposable test account password locally on the lab page. Never use a secret/service-role key, production credentials, or paste a password in chat. If needed reset only the disposable staging user's password via staging Auth. No payment company or billing details are needed.

## Browser acceptance

- Sign in; actual Premium = Basic (unchanged), real charges = $0.00, no subscriptions initially.
- Simulate monthly purchase using the $9.99 plan; lab access becomes active, actual Premium stays Basic.
- Fail renewal; paid-through stays unchanged. Renew; simulated paid-through advances one month. Cancel; auto-renewal switches off while lab access persists until paid-through. Expire now; sandbox access ends.
- Simulate annual purchase ($99.99 provisional); paid-through advances one year. Full refund; lab access ends. No money moves and no email is sent.
- Refresh; event history persists. Sign out; records disappear until signed in again. Simulate a network interruption if desired and retry the **same** request rather than creating another purchase.
- Confirm existing gates and plan enablement still false. The processing gate is opened and closed only inside a single atomic, serialized database transaction. The actual Premium bridge is never enabled for simulation. Every purchase is an independent lab record; this is not an account subscription selection policy or real checkout.
- If the page cannot connect, check the actual Vercel preview URL, correct staging key, stage Auth sign-in and console network errors; do not modify production client settings or disable protections.

Emergency staging-only stop:

```sql
update public.nv_billing_lab_config set enabled=false where singleton;
```

This blocks new lab RPCs without deleting records or changing paid entitlement access. This is a restricted operator-only switch.

## Verification and limits

172 Node regression/unit/static tests passed. No PostgreSQL runtime or usable browser was available in the build environment, so the SQL acceptance tests must be run in staging and the browser workflow must be confirmed there. The SQL fixture simulates Auth claims to test the guard and lifecycle; it is not a real JWT verification or simultaneous-request load test. No production deployment or remote database modifications performed. No actual processor, provider credentials, real checkout, real refunds, automatic emails, or merchant approval yet. The existing management screens/actual Premium and production client remain untouched. The v1.4 simulated workflow is a foundation for a later provider sandbox adapter, not a live processor.
