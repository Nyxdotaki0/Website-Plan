# Nullverse Aegis 1.0 — deployment and verification

Built from the September 15, 2026 source archive supplied on December 4. This release is a perimeter-defense and monitoring foundation, not an AI-proof content system. No watermarking, no image corruption, no existing bucket or RLS changes, and no changes to guest gates or editor uploads. It does not remove any existing artwork. Do not tell creators that their files are AI-resistant or that all scraping is blocked.

## 1. Backup and private Git preview

In PowerShell in the existing website repository, before extracting the ZIP:

```powershell
git status
git switch main
git pull --ff-only origin main
git switch -c preview/aegis-v1-20261204
```

Stop if any command fails or there are uncommitted edits. Back up the working directory and database/storage separately (see BACKUP-RESTORE.md). Compare the archive baseline to current main; if main has newer work, apply only the Aegis changes instead of overwriting unrelated newer files. Extract the replacement ZIP over the working tree (do NOT delete the existing `.git`). The archive deliberately excludes Git history, Visual Studio caches and Supabase CLI link metadata. If the existing repository tracks `.vs` or `.temp`, do not stage their deletion or modification without review.

```powershell
git status --short
git diff --stat
git diff --check
git add -- .gitignore .vercelignore robots.txt vercel.json admin.html admin.js admin.css terms.html community-guidelines.html privacy.html aegis/ supabase/config.toml supabase/migrations/202612040001_aegis_monitoring.sql supabase/functions/aegis-event/ scripts/aegis-storage-audit.sql AEGIS-DEPLOYMENT.md
git diff --cached --stat
git commit -m "Add Nullverse Aegis perimeter protection and monitoring"
git push -u origin preview/aegis-v1-20261204
```

In Vercel, open the branch preview (not Promote to Production). Check Settings > Deployment Protection and enable Vercel Authentication for previews if available. A branch is not private on its own: keep GitHub private and restrict preview access. No Cloudflare Worker or SQL has been deployed by this ZIP. Frontend preview can be tested even before the database migration; the Aegis panel will say data unavailable.

## 2. Database: additive monitoring only

Preferred: isolated Supabase test project/branch with Phase B/C schema and test users. The existing frontend embeds the production Supabase URL in several files; a Git branch does not switch that backend. Do not point the preview at a different project without updating all embedded project references and auth redirect allowlists. If choosing to use the existing project instead, explicitly accept that the database migration applies to production, back up, and note that this migration only adds a counter table and two functions; it does not modify existing content, permissions, or storage buckets.

In Supabase SQL Editor for the selected project, run `scripts/aegis-storage-audit.sql` first (read-only). Review output privately; do not share credentials or user records. Then apply **only** `supabase/migrations/202612040001_aegis_monitoring.sql` if using SQL Editor. Prefer the migration CLI if previous migrations are registered:

```powershell
npx supabase login
npx supabase link --project-ref YOUR_SELECTED_PROJECT_REF
npx supabase migration list
npx supabase db push --dry-run
# Continue only if the sole intended pending migration is 202612040001.
npx supabase db push
npx supabase functions deploy aegis-event --project-ref YOUR_SELECTED_PROJECT_REF --no-verify-jwt
```

If you applied SQL manually, do not blindly push it again: after verifying the applied SQL, reconcile the migration history with `npx supabase migration repair 202612040001 --status applied` on that same project if needed. The function uses its own shared-secret authentication, not user JWTs, and rejects missing or invalid secrets. Never put a service role key or the shared secrets into a browser file. The existing active Void Architect + MFA database predicate is reused for the dashboard RPC, and anonymous/non-architect users have no read or write access to its event table.

## 3. Cloudflare: use existing DNS zone

1. Open https://dash.cloudflare.com and select nullverse.dev. If the zone does not exist, add it and compare imported DNS records against your current provider before changing nameservers at your registrar. Keep MX/TXT records and unrelated services intact. If already active, do not change nameservers.
2. In Vercel Domains, verify the exact current A/CNAME record and certificate first. For a limited trial, add a dedicated preview hostname, e.g. aegis-preview.nullverse.dev, assigned to the preview branch if your Vercel plan supports it. Set its DNS record to the target Vercel actually supplies, and confirm it works before turning the proxy on. Do not guess an IP or CNAME target. Keep unrelated mail records DNS-only.
3. For the test hostname set Cloudflare DNS proxy to Proxied (orange cloud) and SSL/TLS Full (strict). This requires a valid Vercel origin certificate. Vercel warns third-party proxies can introduce certificate verification and traffic attribution issues. If verification or TLS breaks, switch back to DNS-only and investigate. Do not use Flexible mode. Do not enable Cache Everything; leave Vercel cache behavior intact. Ensure Vercel preview authentication still works.
4. In Security > Settings, find AI Crawler and Agent access policies (older dashboard: Block AI Bots). Block AI training crawlers and, if desired, AI search and assistant crawlers too. AI Crawl Control lists individual crawlers and actions. Use Block, not merely a voluntary robots disallow, for enforcement. Enable AI Labyrinth if appropriate, after checking the beta's guest pages. **These settings may be zone-wide, including production**; if you cannot scope them to the preview host, postpone them until production rollout. The Worker below is scoped to a preview host by its route.
5. The repo already includes robots.txt with `Disallow: /` and content signals `search=no, ai-train=no, ai-input=no`, consistent with the existing closed-beta noindex policy. Cloudflare managed robots directives are optional; if enabled verify the final served robots.txt still disallows crawling for the closed beta. Do not enable global search indexing during this rollout.

References: https://developers.cloudflare.com/bots/additional-configurations/block-ai-bots/ ; https://developers.cloudflare.com/ai-crawl-control/features/manage-ai-crawlers/ ; https://developers.cloudflare.com/bots/additional-configurations/ai-labyrinth/ ; https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/ ; https://vercel.com/kb/guide/can-i-use-a-proxy-on-top-of-my-vercel-deployment

## 4. Deploy the Aegis Worker (preview first)

The Worker independently blocks named AI user agents (spoofable), and limits normal page requests to 90 per minute per IP per Cloudflare location and same-host image requests to 300/minute. These are starting thresholds, not guarantees. Cloudflare's rate limits are approximate and local to each location; shared IPs can cause false positives. It deliberately fails open on limiter errors to preserve human access. Direct Supabase requests are NOT covered.

```powershell
Set-Location aegis
npx --yes wrangler@latest login
npx --yes wrangler@latest deploy
Set-Location ..
```

The config intentionally contains no production routes, so deploying alone does not intercept live traffic. In Cloudflare Workers & Pages > nullverse-aegis > Settings > Domains & Routes, add a Worker route **aegis-preview.nullverse.dev/** followed by `*` (i.e. `aegis-preview.nullverse.dev/*`) for the proxied hostname actually configured. Do not add `nullverse.dev/*` yet. `workers_dev` and preview URLs are disabled. Use a route on the existing proxied hostname, not a Worker custom domain replacing Vercel. If Wrangler reports conflicting rate limit namespace IDs, change the three IDs to unused values in your account before deployment. Monitor Worker request quota, logs and pricing.

### Optional real telemetry into Nullverse

Create a random secret (at least 32 characters) in a password manager, and use the same value in two dashboards. In Supabase Edge Functions > Secrets set `AEGIS_EVENT_SECRET`. In Cloudflare Worker > Settings > Variables and Secrets add encrypted `AEGIS_EVENT_SECRET` and `AEGIS_EVENT_URL` with value `https://YOUR_SELECTED_PROJECT_REF.supabase.co/functions/v1/aegis-event` (URL can be a plain variable). Do not add secrets to wrangler.jsonc or Git. Ensure the Supabase function was deployed with no JWT verification and the shared secret set. Only the Worker should know this secret. The dashboard counts successfully recorded events, capped at 30 reports/minute per Cloudflare location, not all traffic or all Cloudflare firewall events. It stores no IP, user agent or URL. Cloudflare's own logs have their own retention and data practices. Keep the event table bounded: periodically run the optional 90-day cleanup in the audit script after reviewing your retention policy. No automatic job is installed.

### Optional origin-bypass hardening (after normal route works)

Vercel project > Firewall: use a custom User Agent deny rule for known AI crawler names as defense in depth. This project-wide rule may affect production immediately. Use Log mode first, then Deny. For stronger protection, restrict alternate Vercel URLs with Deployment Protection as your plan allows. To protect custom-domain direct-to-origin requests, optionally set a separate random `AEGIS_ORIGIN_SECRET` in the Worker (encrypted variable); it overwrites any supplied `x-nullverse-aegis-origin` header when forwarding to Vercel. In Vercel Firewall, add a rule scoped ONLY to the tested proxied hostname that denies requests where this header is absent or does not match your secret, if your plan and available operators support it. Ensure both missing and wrong values are denied. Use Log first; confirm proxied requests match expected behavior and certificate renewal/verification paths are unaffected before Deny. Never log or echo the header. The Worker uses manual redirects to avoid forwarding the secret to third-party redirect targets. Test direct origin and alternate aliases separately. Do not activate a global deny rule until all alternate routes, preview authentication and Vercel health checks have been reviewed. If this cannot be safely configured, leave it off and report the remaining bypass.

Vercel WAF docs: https://vercel.com/docs/vercel-firewall/vercel-waf/custom-rules ; https://vercel.com/docs/vercel-firewall/vercel-waf/rule-configuration

## 5. Test before merge

From the repo root: `node --test aegis/worker.test.mjs` (7 local unit tests); existing browser tests: `npm install`, `npx playwright install`, `npm test`. Existing tests do not provide a full staging backend. For preview:

```powershell
curl.exe -i -A "Mozilla/5.0" https://aegis-preview.nullverse.dev/robots.txt
curl.exe -i -A "GPTBot/1.0" https://aegis-preview.nullverse.dev/literature.html
curl.exe -i -A "Mozilla/5.0" https://aegis-preview.nullverse.dev/literature.html
```

Expect robots.txt to describe restrictions; the known AI request should return 403 (preview auth may intercept first; confirm the Worker logs), and regular visitors should follow the existing access rules. Never stress test a live production site. For rate-limit testing in an isolated Worker preview, temporarily lower thresholds with unique namespace IDs and restore them afterwards. Confirm 429 and Retry-After; ensure normal gallery browsing does not trip limits.

- Test sign-in, beta gate, sign-out, staff MFA, guest-only Creator Galleries / Showcases / Literature, profile privacy, content warnings and all normal mobile/desktop interactions.
- Test upload, edit, publish, delete and display of gallery, world, comic and literature art; verify credit pills and existing public URLs. No image pipeline is changed by this release.
- As Void Architect with MFA, open Admin > Aegis, refresh and verify bucket inventory and telemetry. Test as moderator and regular creator: tab hidden and direct RPC denied. Check the edge endpoint rejects missing/wrong secret (403). If telemetry not connected, no data is expected; Cloudflare firewall blocks are only shown in Cloudflare.
- Check direct Supabase public URLs and direct REST queries against test content to document the remaining exposure. Do not probe private content of real users. Public URL access remains possible. The SQL audit lists all bucket policies and table grants, but does not establish their correctness. Review RLS on public content tables with anon and authenticated test users; never rely on the front-end beta gate as authorization.
- Check developer tools, mobile loading, no new console failures, verify Vercel preview stays private, check robots and response header X-Robots-Tag. Verify internal SQL/worker/config files are not publicly served by Vercel. Test origin bypass only against your own preview.

## 6. Production rollout (only after preview approval)

If using a separate Supabase staging project, back up production and apply the same additive monitoring migration and deploy the function on production; update Worker telemetry secrets/URL intentionally. If using the same project, do not reapply blindly. Turn on Cloudflare production AI policies and attach the Worker route `nullverse.dev/*` (plus `www.nullverse.dev/*` only if it is an actual proxied hostname). Consider separate preview and production Workers for independent telemetry/configuration. Confirm origin protection and certificate validation before enabling any hard deny.

```powershell
git switch main
git pull --ff-only origin main
git merge --no-ff --no-edit preview/aegis-v1-20261204
git push origin main
```

Stop on conflicts; do not force push. Check Vercel production deployment and smoke test again. Do not promote a preview unless you intend to publish it.

## 7. Rollback

If traffic breaks, first remove the new Worker route from Cloudflare (do not delete the DNS record), disable any new Vercel origin-deny rule and revert Cloudflare AI rule changes if necessary. If proxy/TLS fails, restore the previous DNS proxy status and TLS setting. Revert the Aegis merge in Git using the actual merge commit (`git revert -m 1 MERGE_COMMIT_SHA`, then push), or use Vercel's previous deployment rollback. The additive monitoring migration can remain safely unused; do not delete the table or data unless intentional. To stop telemetry, remove Worker event URL/secret, rotate/remove Supabase secret and disable the event function if desired. Existing content remains unchanged.

## 8. Explicitly deferred: controlled storage and model resistance

The source uses public Supabase URLs in many database fields and custom-studio JSON documents; private originals were not universally retained (e.g. the gallery uploads optimized WebP). A safe migration requires a live bucket/policy inventory, visibility/ownership rules for each content type, mapping all stored URLs including JSON and external art, a staged authenticated image endpoint or signed URL workflow, cache expiry and revocation tests, and a verified backup. A public display copy can still be collected; private original storage alone is not sufficient. Do not flip existing buckets to private until all readers/editors and guest content authorization are migrated and validated. The same applies to direct PostgREST data access: moving only the web page behind Cloudflare does not protect the API. A future controlled API/gateway must preserve row-level authorization and close direct access, not simply proxy a still-public endpoint. No Glaze/Nightshade or unverified perturbation filter is included. Research permitted integration, quality and effectiveness before enabling any alteration. No AI classifier is included for identifying AI-generated uploads; that is a separate moderation problem.

## Test status

Local: seven Worker tests passed under Node 22, JS syntax checks passed, JSON/TOML parsed. No live Vercel build, Cloudflare Worker deployment, Supabase migration execution, or authenticated browser regression test was performed. Treat this release as a preview candidate, not production-certified.
