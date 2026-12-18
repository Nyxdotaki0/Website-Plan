# Nullverse — Premium UI polish (2026-12-18)

Base: the latest user-uploaded `zipper(1).zip` working tree, not the earlier generated billing archive. This is a **frontend-only** polish; all v1.4–v1.9 staging code, backend migrations, provider adapters, worker files and payment switches remain byte-for-byte unchanged.

## Changes
- `premium.html` is the actual customer-facing purchase preview. It uses the shared Nullverse star field and saved void/dark/light theme, site panel and button tokens, a compact membership status area, two responsive Basic/Premium cards, accessible plan toggle, planned monthly ($9.99) and annual ($99.99) pricing and concise FAQs.
- Explicit Back to Nullverse link; signed-in users can open Account Settings or dashboard. Safe static header and links remain if the shared authenticated header fails to load. Price switching and the deduplicated existing legal ledger mount independently of remote Auth/SDK loading. Existing legal acceptance and guest/beta/moderation controls are preserved.
- Shared signed-in desktop header includes Premium at wide widths; on compact desktops/tablets/phones the top account menu includes Premium Membership instead of crowding nav. Five-item mobile bottom navigation is unchanged. Account Settings Membership and dashboard have direct Explore Premium links.
- Native disabled purchase button, no payment inputs, no purchase handler, no external processor link and no production payment/entitlement mutations. Monthly/annual toggle changes display only. No test lab links on customer page. The staging labs are intentionally unchanged and remain for operators.
- No SQL to run and no Edge Function deploy. The previous v1.9 changes must not be deployed to production simply because this frontend preview is polished. Webhook/provider integration, authoritative real transaction and membership handling, merchant approval, and end-to-end verification still remain.

## Install
Use the patch ZIP (only UI, tests, this guide). It does not include .git, backup ZIPs, cached deployment state or secret files. The full clean source ZIP excludes the uploaded nested `current.zip`, .git/.vs, backups, local Supabase/Wrangler caches, ignored local helper/secrets and dependencies. Keep your existing repository's .git and any personal backups; do not replace them.

1. Confirm clean local working tree and switch to the existing private billing preview branch before extracting:
```powershell
git status
git switch preview/billing-foundation-20261215
```
2. Extract the patch into the working tree, then inspect and stage only changed files:
```powershell
git add -- premium.html premium.css premium-billing.js nullverse-shell.js nullverse-shell.css account-settings.html dashboard.html tests/premium-ui.test.mjs tests/premium-preview.spec.js NULLVERSE-PREMIUM-UI-POLISH-20261218.md
git commit -m "Polish Premium purchase preview and navigation"
git push origin preview/billing-foundation-20261215
```
3. After Vercel deploys, visit `/premium.html` on the protected preview. Use your normal preview account for website navigation, not the isolated minimal Supabase lab credentials. Confirm the header Premium entry at a wide desktop width (>1220px); at narrower widths/phones open the account menu. Confirm Account Settings Membership and dashboard links, back-to-site link, light/dark/void themes, and bottom footer links without clipping behind the mobile navigation. Click both plan options; purchase button must always remain disabled, with no real charges or payment fields. Try signed-out/network-failure fallback. No live database/worker changes are needed.

## Verification
196 Node unit/regression/static tests passed. Added browser smoke spec for three themes including unavailable Auth SDK, plan switching, disabled checkout, footer, and horizontal overflow on Playwright desktop/mobile projects. A usable local browser executable is missing, so visual/runtime Playwright verification was not run in this environment; confirm on preview before merging. No remote changes/deployment performed.
