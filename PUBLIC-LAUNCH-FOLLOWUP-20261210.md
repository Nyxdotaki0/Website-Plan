# Public launch preview — follow-up fixes (December 10, 2026)

Based on `Nullverse-public-launch-preview-20261210.zip`. Policy content and version (`2026-12-10-1`), authentication, guest access flags, existing save/publish handlers, database schema, and moderation permissions remain unchanged.

## Changes
- Consent checkbox has a fixed 20 px control and a separate flexible text column. Empty error rows no longer leave excess space. All four policy documents are directly linked.
- Acceptance is account- and policy-version-specific. Confirmed Supabase rows are reused across devices, browser storage is optional, duplicate submissions preserve the original row, unsuccessful saves do not cache acceptance, and an already open prompt closes when another tab saves that account's acceptance. Existing fail-open behavior on lookup outages remains unchanged.
- Notification Open and Delete controls use the same inline-flex centering and mobile touch height.
- Legal footer is inserted only on sign-in, legal/help pages, existing signed-out reader routes, and supported guest-browsing routes when public Guest Mode is enabled. It is never inserted on private dashboards, administration, editing, creation, account or studio routes. The policy prompt and support forms are initialized independently of footer visibility. Password recovery retains its small dedicated links.
- Comic Page Studio task badge spans both columns rather than occupying the first content column.
- Updated cache-busting URLs for all changed shared styles/scripts. No SQL migration required if the existing `legal_acceptances` table and its unique `(user_id, policy_version)` constraint and RLS policies from `phase-b-supabase.sql` are deployed.

## Verification
- `node --test tests/*.test.mjs aegis/worker.test.mjs` — 144 passed, 0 failed (six new targeted regression tests).
- Local Chromium layout checks with real page HTML/CSS and mocked authentication: 320, 390, 768, 1440 px; checkbox fixed width and adjacent text; Open/Delete text centered; comic task badge compact; world/comic/literature studio footer absent before and after simulated save rerender. Desktop studio sidebar and main remain full viewport height.
- No live Supabase writes or preview deployment were performed. Confirm policy persistence across a real logout/relogin and fresh browser, and actual section/chapter save and reload with disposable draft content before merging.

## Deployment
Extract this ZIP over the existing preview branch, not main. No change to production guest access or invitation gate. Do not change the policy version merely to deploy the CSS fix.
