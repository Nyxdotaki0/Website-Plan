# Nullverse pre-launch hardening — December 26, 2026

This clean, full source snapshot is based on the supplied CURRENT.zip. It does not change the UI design, users' data, deployed databases, or live settings. Deploy to a preview branch first. Do not replace .git, local secrets, environment files, or runtime caches. This is a hardening release and verification kit, not a certification or completed penetration test.

## Changes included

- Vercel now enforces a scoped CSP: no eval, restricted script/frame origins, no plugin objects or external base URL, no embedding. Inline scripts/event handlers remain allowed for compatibility; therefore this is not full XSS protection. The broader resource policy remains report-only. Test all hosted pages, especially login/Turnstile, payment links, and both studios. No remote CSP reporting collector has been added.
- Profile Studio and Gallery Studio autosave use explicit references instead of eval, preserving their existing wrappers and return values. All floating Supabase JS @2 CDN references in HTML now use the same 2.112.3 version as the existing module client. Pinning is not integrity verification; evaluate self-hosting/SRI in separate work.
- AEGIS distinct artwork enforcement supports a per-host opt-in. The preview host is opted in (120 distinct protected assets per five minutes per host/IP); production remains observe. Ordinary existing per-request limits remain unchanged. Shared IPs, large galleries and legitimate bursts can trigger limits; this is not proof that traffic is automated. If the preview is unusable or false positives occur, clear AEGIS_ARTWORK_DISTINCT_ENFORCE_HOSTS and redeploy the Worker. Do not enable on production until verified.
- Added a catalog-only read-only SQL audit, regression tests and a rollout/rollback plan. No speculative database migrations or automatic legacy asset retirement.
- Excluded local deployment caches and Git history from the delivery; expanded static hosting exclusions for development archives and test reports.

## 1. Safely install on Windows

Fully commit or stash existing work first. From the local Nullverse repository in PowerShell, confirm that you are on the correct repository and current baseline (this ZIP was based on CURRENT.zip, not an independent clone of main).

    git status
    git switch -c preview/prelaunch-security-20261226

Extract this ZIP over the repository root (not a nested subfolder). Do not delete your existing .git or local configuration. Review the changes:

    git status --short
    git diff --stat
    git diff --check
    node --test tests/*.test.mjs aegis/worker.test.mjs

The shell wildcard expansion varies on Windows. If necessary:
    $testFiles = @(Get-ChildItem tests -Filter '*.test.mjs' | ForEach-Object FullName)
    node --test $testFiles aegis/worker.test.mjs

All 151 local Node tests passed during packaging. They use mocks/source checks; not a hosted integration or end-to-end security test.

Stage only reviewed intended files (including tests and documentation); do not stage secrets or unrelated files. Commit and push the new preview branch, not main:

    git add .vercelignore vercel.json account-settings.html creator-gallery-studio.html character.html login.html profile-setup.html story.html aegis/worker.mjs aegis/wrangler.jsonc scripts/prelaunch-security-audit.sql tests/prelaunch-hardening.test.mjs PRELAUNCH-HARDENING.md
    git diff --cached --stat
    git commit -m "Harden browser policy and stage AEGIS prelaunch security checks"
    git push -u origin preview/prelaunch-security-20261226

Associate the intended preview deployment with the existing AEGIS preview host according to the existing deployment setup. Test with dedicated accounts and disposable fixtures. Preview and production share a database: don't run destructive tests.

## 2. Browser readiness gate

On preview, check DevTools console and Network response header for actual Content-Security-Policy (not just report-only). Confirm no enforced violations on legitimate flows. Verify:
- Registration, login, Turnstile, verification, password reset, logout, session refresh; guest pages and guest gate.
- Profile Studio draft and publish, multiple mutations, autosave and reload/restore; Gallery Studio draft and publish, layer order, edits and reload/restore.
- World/literature/comic create, edit, upload and publish; gallery browsing on mobile and desktop.
- AEGIS media delivery, creator avatar/banner, locked and blurred media, staff review.
- Messaging, attachments, reports, notifications, contact support and staff MFA.
- Existing premium pages / links, without sending real payment data.
- Optional browser suite: npm install; npx playwright install; npm test. Local HTTP does not reproduce Vercel CSP or deployment protections. Review the test scripts before pointing them at a shared database.

CSP next phase: migrate inline event handlers and inline scripts to safe event listeners and external modules, eliminate unsafe HTML/URL sinks with contextual escaping and appropriate sanitization, enforce an inline-free nonce/hash policy, restrict other resource directives and configure privacy-conscious reporting. Do not flip unsafe-inline off globally until workflows have passed. Current policy does not fix all potential XSS.

## 3. Database & storage gate (read-only first)

In Supabase SQL Editor, run scripts/prelaunch-security-audit.sql and review the results privately. If the SQL editor is using its own enclosing transaction, execute individual SELECT statements instead. Also run existing scripts/phase-c-rls-audit.sql, scripts/aegis-storage-audit.sql and scripts/aegis12-api-gateway-preflight.sql. The more expensive scripts/aegis-sitewide-inventory.sql should be run off-peak; it is a reference inventory, not complete coverage. Do not post raw policy results, personal records or credentials publicly.

Review all exposed tables, inherited grants, restrictive and permissive RLS combinations, views/materialized views, browser-executable security-definer RPCs (including search path), default grants, public buckets and Realtime publications. Inspect the Supabase dashboard's GraphQL, Auth, Storage and Edge Functions configuration; the REST hook is not a universal gate. Verify the current gateway hook and direct REST denial using dedicated test credentials. Do not overwrite the working hook.

With a guest (if permitted), two unrelated adult accounts, a minor test account and dedicated staff test accounts, use only disposable content to verify:
- Owner can read/update their content; unrelated accounts cannot read unpublished or private items, private folders, blocked-account content where applicable, DMs or reports, or edit others' data.
- A guest cannot see member-only/private data. Minor cannot obtain adult-only content via direct data, media, or subscriptions; adult with safe mode gets intended restrictions.
- Account A cannot overwrite Account B profile or storage namespace. Ordinary users cannot promote role or change moderation flags directly.
- Staff password-only (AAL1) cannot execute MFA-required actions; verified AAL2 staff can perform authorized actions only.
- Direct storage requests for intentionally private objects deny even when the object path is known, including old references. Verify legacy public buckets against intended policy; never make all buckets private at once. Migrate references in reviewed batches with rollback and verify before removing public copies.
- Chat/Realtime access remains limited by membership. Verify GraphQL queries independently.
- Turnstile is required at the Auth provider for intended flows, not only rendered in UI.

Self-declared birthday is not verified identity/age. Review legal/product age assurance requirements separately. The archive lacks all historical migrations: make targeted SQL fixes only after reviewing actual production results; do not blindly replace existing policies.

## 4. Cloudflare & Vercel gate

Worker configuration is shared. Back up the current Wrangler configuration/settings and version before deployment. Confirm existing secrets and route mappings are preserved. Deploy from aegis only through the established workflow. The new variable AEGIS_ARTWORK_DISTINCT_ENFORCE_HOSTS targets preview only, even though the base mode is observe.

Verify preview and production still behave correctly; confirm protected requests are served via the Worker. Use test assets and an isolated preview window to exercise the 120-asset threshold; do not generate large traffic against production. Observe error rates, account/user reports and shared network behavior. Promote the per-host enforcement to production only after reviewing representative legitimate traffic and testing rollback.

Verify generated Vercel deployment URLs are protected (Vercel Deployment Protection). Additionally configure appropriate origin protection for custom production domains: a Vercel firewall rule requiring the existing Worker-only x-nullverse-aegis-origin header with a dedicated secret can be considered if supported by the plan/rule configuration. Worker already overwrites client-provided values. Do not assume the header is enforced merely because the Worker sends it. Set secret only in Cloudflare/server-side settings, never client source or shared logs. First validate origin reachability and header matching on preview; do not activate a production deny rule without a tested rollback and a successful routed request. Standard Protection alone does not protect production custom domains. Confirm direct origin and alternate host access cannot bypass the intended boundary. Avoid automation bypass tokens unless necessary; they bypass some additional Vercel protections.

Vercel documentation: https://vercel.com/docs/deployment-protection
Cloudflare Turnstile CSP: https://developers.cloudflare.com/turnstile/reference/content-security-policy/
Supabase production checklist: https://supabase.com/docs/guides/deployment/going-into-prod

## 5. Recovery, secrets and final launch gate

- Verify production backups, separate Storage backups, restoration to a test project, and incident response roles. Follow BACKUP-RESTORE.md.
- Run dependency and secret scanning on the actual repo including Git history; inspect service credentials, cloud access and MFA. Rotate any genuinely exposed credentials; do not rotate the public anon key merely because it is visible. Keep API/Worker/service secrets distinct and outside browser code.
- Verify separate monitoring, alerting, limits and rollback for Cloudflare, Vercel and Supabase. No public production tests without authorization and rate bounds.
- Record evidence for every gate. Deploy to main only after the preview flows, audit findings and access-control matrix are resolved. Database migrations and origin firewall settings are separate, reviewed transactions; a Git rollback does not roll back these controls.

Rollback: revert this release on the preview branch (or restore the prior Vercel deployment), clear the preview enforcement host variable or roll back the Worker separately, and retest. If CSP causes errors, roll back the deployment rather than disabling every security header. No database schema is changed by this release or its new audit script.

## Local validation limitations

151 automated Node tests passed. Live browser smoke tests, commercial dependency scans, real database queries, live origin bypass checks, and full penetration testing have not been performed. The staged work must not be represented as comprehensive protection from scraping, a security certification, or a successful production audit.
