# Nullverse billing foundation — preview only (2026-12-15)

## What this release actually does

- Adds `premium.html`, responsive styles, a display-only monthly/annual pricing switch, and an existing-entitlement lookup. Dashboard and Account Settings link to the page; the legal ledger is included.
- Planned USD pricing is $9.99 monthly and a provisional $99.99 annual ($19.89 less than 12 monthly payments). The annual price is not owner-approved yet. No charge, automatic renewal, tax calculation, checkout session, or merchant account exists in this release.
- Adds an additive migration with service-only, RLS-enabled plan, checkout-session, subscription and event tables. Both plans are disabled. No raw card data is stored. Existing entitlement functions and tables are untouched.
- Adds an authenticated, rate-limited, read-only `billing-status` Edge Function. It only returns the caller's sanitized subscription records. The preview UI does not depend on deployment of this function; it reads the existing entitlement API instead.
- Adds a server-side provider interface, empty adapter registry, and a tested pure snapshot validator/reducer. This is a future integration contract, not a live payment processor. The reducer is not connected to a webhook or database writer. It does not grant Premium. No vendor is registered and `BILLING_ENABLED` is hard-coded false.

## Preview without a merchant or database change

1. Copy the updated source into your existing local Git checkout (do not overwrite `.git`). Use a private repository and create a preview branch. Preview deployment access protection in Vercel is a separate setting; a branch name does not make a public repository private.
2. Deploy the preview branch via the existing Vercel flow. Open `/premium.html` from Dashboard or Account Settings. Check monthly/yearly toggle, mobile layout, existing Basic and manually granted Premium access. Checkout is disabled on purpose.
3. No Supabase migration or Edge Function deployment is required for the storefront preview. Do not run migrations against production simply to preview this UI.

## Optional isolated backend setup (after review)

Use a **separate staging Supabase project** or disposable local database with Nullverse's prerequisites installed. Verify the linked project before running commands; the uploaded frontend currently points at production Supabase, so a fully isolated authenticated end-to-end test requires replacing its public URL/key in the preview build and configuring the matching AEGIS environment. Do not copy production customer records or secrets to staging.

Apply only `supabase/migrations/202612150001_billing_foundation.sql` after checking for name collisions and existing migration state. Deploy `billing-status` to staging using the Supabase CLI (`supabase functions deploy billing-status --project-ref <STAGING_PROJECT_REF>`). It uses existing `consume_security_rate_limit` and Auth. Test anonymous rejection (401), an authenticated empty response, ownership isolation, rate limiting, and direct REST table access rejection. No credentials beyond the existing Edge Function service environment are needed. Do not deploy against production until reviewed.

## Read-only entitlement audit (run separately in Supabase SQL Editor)

```sql
select pg_get_functiondef(p.oid)
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname='nv_has_premium';

select column_name,data_type,is_nullable,column_default
from information_schema.columns
where table_schema='public' and table_name='user_entitlements'
order by ordinal_position;

select policyname,cmd,roles,qual,with_check
from pg_policies
where schemaname='public' and tablename='user_entitlements';
```

Return only schema definitions, not customer rows or secrets. The source archive did not include the entitlement DDL. Verify all existing manual/lifetime grants, write permissions and SQL-side Premium gates before integrating paid access. A paid grant must not overwrite or revoke an independent manual grant. Never grant from a return URL or untrusted browser input.

## Integrating a vendor later (mandatory release gates)

- Confirm in writing merchant approval for Nullverse's mixed-age UGC/fictional adult-content model, fees, age/creator verification, moderation, refund and renewal rules. Premium remains software perks, not content access. Confirm applicable laws and card network requirements before enabling payments.
- Implement `BillingProvider` specifically for the selected vendor and approved hosted checkout. Not all providers support recurring billing, equivalent lifecycle events, or portable subscriptions. Provider changes may require customers to authorize a new payment mandate; retain the original adapter to manage legacy subscriptions until ended.
- Authenticate purchases server-side (active, verified eligible adult, not scheduled for deletion), enforce provider/plan configuration and price from the database, enforce single subscription/checkout concurrency, use server-generated correlation IDs with expiry and fixed allowlisted HTTPS return/redirect URLs. Require explicit renewal terms; never rely on self-declared age if stronger verification is required.
- Verify raw webhook signatures or vendor-specific authentication and reconcile with authoritative provider API. Validate environment, merchant, subscription, amount, currency, checkout ownership and payment before normalizing. `validateSnapshot()` alone is NOT verification. Use a trusted monotonic revision or a provider-specific serialized reconciliation strategy, never assume webhook arrival order.
- Implement a transactional database writer that locks checkout and subscription records, validates correlation/ownership, atomically deduplicates *all* event IDs (not just the last), rejects stale/conflicting revisions, and updates entitlement in the same transaction. Record verified transaction IDs, amounts, currency, refunds and disputes with proper accounting semantics. Existing schema is a starting point, not a complete ledger. The pure reducer only compares two snapshots.
- Implement subscription cancellation/management, retry/reconciliation jobs, paid-through semantics for partial refunds/disputes, audit and notifications. Coordinate account deletion: cancel renewal before allowing deletion, handle races, retain legally required records with documented retention. Add billing exports, support/admin tooling, privacy and final billing disclosures. Do not allow new billing records for a deleted user. Current deletion workflow is unchanged because payments are impossible in this release.
- Test vendor sandbox purchases, declined/duplicate/stale events, retries, cancellations, expired access, refunds, chargebacks, age gates, user isolation, concurrent requests, account deletion, provider migration and AEGIS. Ensure the webhook path is independently authenticated and not blocked by browser-only AEGIS or Vercel SSO. Do not weaken existing security routes.
- Only after these gates, add an explicit server-side enable switch and approved provider registry, enable the plan(s) and change the UI checkout control. Do not turn on a single flag as a shortcut.

## Tests

`node --test tests/billing-foundation.test.mjs`

`node --test tests/*.test.mjs`

These are local unit/static tests, not payment sandbox, deployed database, or live-auth tests. See browser smoke notes in the delivery summary.
