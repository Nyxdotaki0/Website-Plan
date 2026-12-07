# Aegis 1.1 Stage B — controlled expansion build (December 6, 2026)

This is the full source snapshot based on the supplied `diya.zip`. It preserves the working `redirect:'manual'` gateway fix and the preview-only host settings. It is **not a completed sitewide cutover**. No production data was changed by building this archive. No new secrets are required for the Worker or Edge Function. No watermark or image processing was added.

## Changes
- New local gallery migration tool: deterministic owner-scoped paths, immutable private copies, SHA-256 verification, local recovery journal, explicit compare-and-swap reference activation/rollback. It handles only eligible primary gallery images with canonical URLs in `creator-gallery` or `creator-proof-gallery`; unsupported rows are skipped. Copying leaves the old public file and reference intact. A reference switch alone does NOT revoke the original URL. No deletion, bulk changes or privatization are automated.
- New database-wide aggregate inventory of canonical public artwork URL references, including nested JSON and text; it does not find encoded/relative/external/generated URLs or every reference inside HTML or non-public schemas. Object count is not unique artwork count. The scan may be expensive; run off-peak, and stop on errors.
- New dedicated `/aegis-media/review/...` route with verified beta session and active moderator/Void Architect AAL2 check using the existing live staff helper. Normal artwork route rules are unchanged. A link appears in the existing report detail UI for protected primary gallery images. Staff access is not limited to a particular report ID; staff with a valid AAL2 session can review referenced protected gallery images by URL. Review events emit sanitized stage/status logs, not a durable per-staff audit trail. Test this before allowing real art. Existing hidden-gallery recovery workflow is unchanged.
- Restrict anonymous execution of eight named staff RPCs, preserving effective authenticated/service-role grants. This is defense in depth, not a claim that the old functions were exploitable. Direct public reads of text/content remain, and authenticated RPC internal checks need review.
- New rolling distinct-image signal: 120 different protected paths per five minutes per pseudonymous IP/host, repeat requests share the same asset key, review and normal paths share one key, keys HMACed. Preview-only **observe** mode records threshold breaches in Worker logs but does not block; configurable enforce mode exists for later controlled testing. Requests counted before authorization include failed attempts. No distributed scraping guarantee. Existing 90-page/300-media counters are unchanged. Do not enable enforce globally without tuning for normal use and shared IPs.

## 1. Source preview (no production changes)
Check your current branch, uncommitted source changes, backups and the three working Aegis secrets. Preserve `.git` and do not stage `supabase/.temp`. The expected base is `preview/aegis-v1-1-stage-b-artwork-defense` including the configuration and redirect fix. Stop if there are unexpected changes/errors; do not reset or force-push.

```powershell
cd "C:\Users\david\OneDrive\Desktop\Website"
git fetch origin
git status -sb
git branch --show-current
git switch preview/aegis-v1-1-stage-b-artwork-defense
git pull --ff-only origin preview/aegis-v1-1-stage-b-artwork-defense
git switch -c preview/aegis-stage-b-expansion-20261206
```
Extract the ZIP over Website, keep `.git`. Run:

```powershell
node --test tests/aegis-stageb-next.test.mjs tests/aegis-artwork-diagnostics.test.mjs tests/aegis-artwork-pilot.test.mjs tests/aegis11-chat-media.test.mjs aegis/worker.test.mjs
git add -- aegis/media.mjs aegis/worker.mjs aegis/edge.mjs aegis/wrangler.jsonc admin.html admin.js supabase/functions/aegis-artwork/index.ts supabase/migrations/202612060001_aegis_artwork_review_api.sql scripts/aegis-sitewide-inventory.sql scripts/aegis-stageb-next-preflight.sql scripts/aegis-stageb-next-verify.sql scripts/aegis-gallery-migrate.mjs tests/aegis-stageb-next.test.mjs AEGIS-STAGE-B-EXPANSION.md
git diff --cached --stat
git commit -m "Expand Aegis artwork migration and review safeguards"
git push -u origin preview/aegis-stage-b-expansion-20261206
```
Expected 46/46 Node tests. Assign `aegis-preview.nullverse.dev` to this branch in Vercel Domains. Keep production, DNS, Worker routes and Vercel firewall unchanged. This preview shares the live database and Storage; use disposable accounts/items only. Before migration, new staff-review links may return denial, expected.

## 2. Run hosted read-only checks (send these results before proceeding)
Use a separate SQL Editor query for each file. These report definitions, grants, and counts, not private user content. The inventory creates a temporary table, not a persistent database object.

```powershell
Get-Content .\scripts\aegis-stageb-next-preflight.sql -Raw | Set-Clipboard
```
Paste and run in Supabase SQL Editor. Check `private_bucket`, `gallery_rls`, `pilot_helper_present` true; review the staff helper for AAL2, active account and permitted roles. The API grants list shows exposure, not proof of a vulnerability.

```powershell
Get-Content .\scripts\aegis-sitewide-inventory.sql -Raw | Set-Clipboard
```
Paste into a separate query and run off-peak. Share aggregate results; do not send service credentials, tokens or user data. `chat_public` also tells whether Stage A cutover is still pending. Confirm recoverable DB and actual Storage byte backups. Do not privatize legacy buckets.

```powershell
npx supabase migration list --remote
npx supabase db push --remote --dry-run
```
Only `202612060001_aegis_artwork_review_api.sql` should be pending; earlier 202612040001–004 should already be applied. The dry run lists migrations, not proof of valid SQL. Stop if unexpected output.

## 3. Only after reviewing preflight and backups
```powershell
npx supabase db push --remote
Get-Content .\scripts\aegis-stageb-next-verify.sql -Raw | Set-Clipboard
```
Run the verification query in SQL Editor: `review_anon_execute=false`, `review_authenticated_execute=true`, `review_sql_editor_without_jwt_denied=true`, `private_bucket=true`, `anonymous_staff_rpc_remaining=[]`, no public bucket changes. Check staff actions still work, including moderation and recovery, since grant changes affect shared production immediately. If this fails, stop and review the actual grants. Do not remove RLS or grant broad anonymous access as a workaround.

Deploy the Edge Function first, then Worker. Existing secrets must remain configured; no new secret is needed.
```powershell
npx supabase functions deploy aegis-artwork --project-ref baaygzddafopihtxyyjq --no-verify-jwt
cd aegis
npx --yes wrangler@latest deploy
cd ..
```
Confirm all three Worker routes still exist and preview variables remain in `wrangler.jsonc` (including observe mode). Normal prod 200, known bot 403, direct Vercel 403. Preview status 200 with enabled/uploads true, production status 404. The new staff-review route uses a fresh authorized browser session, not a direct storage URL. Existing regular protected image delivery should still work. Verify all 1.0 and pilot regressions.

## 4. Live tests before production
- Use the disposable pilot image and verify actual GET as owner, anonymous, another signed-in beta account, guest and blocked account, plus both HEAD and GET direct Storage denial. Verify `createSignedUrl` and direct authenticated download denied even for the owner. Check public eligible and account-only cases on disposable images, not real user art. Test on preview only. See `AEGIS-STAGE-B-PILOT.md` for previous matrix.
- Create a report of your own disposable protected item from a test account. On preview use an active MFA staff account to open the report's Review Protected Image link; expect image. A signed-in non-staff, staff at AAL1, anonymous, and blocked/disabled staff account must not access the review URL. Test that ordinary route still enforces original visibility. No bearer token or cookie in a URL. Inspect sanitized logs; do not share headers.
- Observe distinct image signals in Worker logs. Do not create large real-user scraping tests. Use only synthetic/disposable assets and review the impact of thresholds before enforce mode. Existing 300/min IP/account thresholds continue to apply. Logs are not persistent analytics.
- Verify old gallery/profile/world/comic/literature images, editing, guest access, staff recovery and Stage A messaging. The SQL inventory will guide the remaining per-bucket integration.
- If Stage A frontend has not been merged into production yet, finish its deployment and private chat verification using `AEGIS-1.1-DEPLOYMENT.md`. Do not make chat private until production uses the authenticated chat reader and participant/outsider live checks pass. Do not blindly merge main: prior local main was ahead of origin. Inspect `git status`, log and branches first.

## 5. Gallery migration tool (local operator; optional after backup)
No service-role key belongs in Git, Cloudflare, browser code or chat. Use the project's legacy service-role JWT locally only, securely entered and cleared in the same PowerShell session. This tool uses raw Supabase Storage/REST API calls only to the hardcoded project. `--plan` reads rows and writes a local JSON manifest in ignored `backups/aegis-gallery/` (contains owner IDs and paths; keep private); no hosted writes. Plan scans at most 20,000 rows. The tool is intentionally one row at a time. `--copy` creates an immutable private copy, checks byte equality, and never changes references. It never deletes anything. The journal is saved locally before upload; back it up privately. Run only against disposable test rows until real rollout approved. No activation while production gateway is disabled.

```powershell
$secure = Read-Host "Local Supabase service-role key (never share)" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $env:SUPABASE_SERVICE_ROLE_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  node .\scripts\aegis-gallery-migrate.mjs --plan
} finally {
  Remove-Item Env:\SUPABASE_SERVICE_ROLE_KEY -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  $secure.Dispose()
}
```
Keep plan output private except aggregate counts. To copy a single approved disposable candidate, repeat the secure prompt block and substitute `node .\scripts\aegis-gallery-migrate.mjs --copy YOUR_GALLERY_ROW_UUID` for the plan command. Copies are not visible in the gateway until a gallery reference exists. Verify storage count and journal checksum. Do not activate a reference during this preview-only phase.

Later, only after production frontend, gateway, all image display surfaces, staff review, exports/deletion and permissions have passed testing: activation command is `node scripts/aegis-gallery-migrate.mjs --activate ROW_UUID --confirm-shared-db --confirm-tested-production`. It checks production gateway status, the original and copied hashes, and compare-and-swaps the current reference and updated_at. It does not prove all consumers accept relative URLs. If recovery is needed while original public file is still present, `--rollback ROW_UUID --confirm-shared-db` restores the old reference only if current state and hash match. Do not use rollback after public URL retirement unless a secure recovery plan exists. Never publish a private bucket as routine rollback. A copy/reference switch does not make legacy artwork protected until all duplicate public references and old URLs are safely retired.

## 6. Remaining work for sitewide protection
This build cannot infer hosted JSON structure or actual visibility across every object from the source ZIP. The inventory provides the next inputs. Every remaining bucket needs verified per-reference authorization, coverage of all saved and generated references, safe delivery, export/deletion behavior, legacy uploads, duplicate/stale URL retirement, live browser testing, and backup recovery. Gallery migration scope is still narrow. Existing public URLs, profile/gallery studio assets, covers, comic/literature/world content and the direct data API are not fully protected. Aegis 2.0 automated AI-resistant processing is not implemented; artist-provided processed display files can still use the original pilot preserve mode. No technical guarantee exists that a viewable image cannot be used for training.

## 7. Verification and recovery
46 local Node tests passed including 8 new tests for migration, distinct image tracking, MFA review routing and manual redirect handling. These are unit tests with mocked services; not hosted SQL tests, Cloudflare runtime tests, live authentication tests or browser regressions. `node --check` passed for changed JS. ZIP contents were verified against the uploaded source. No hosted writes were made. Revert Worker to known working version if a regression occurs, restore routes, and keep production gateway disabled; revert frontend preview if needed. Review SQL grants before any corrective migration. The added migration does not change existing storage objects or bucket visibility. Do not roll back by opening private storage. Do not delete legacy assets until separate retirement audit and recoverable backups are verified.

References: https://supabase.com/docs/guides/storage/security/access-control ; https://supabase.com/docs/guides/storage/serving/downloads ; https://supabase.com/docs/guides/api/securing-your-api .
