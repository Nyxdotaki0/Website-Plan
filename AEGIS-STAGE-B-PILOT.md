# Nullverse Aegis 1.1 — Stage B / artwork defense pilot

## Scope and limits (read first)
This is a **preview pilot**, not the completed Stage B rollout. It covers opt-in new primary gallery images only, root-level, All Ages, no warnings, no censor or showcase lock. Active owners may retrieve their own published/draft/private pilot item; nonowners only get explicitly public approved eligible items when the existing creator-access helper allows it and neither user blocks the other. Optional account-only access requires a verified beta account. Staff review of private items is not supported by the pilot. Existing content including layouts, covers, comics, literature, chat and 11 remaining legacy artwork buckets is unchanged. Existing direct Data API access remains. No existing artwork is modified or copied; no watermark. No SQL has been run against the hosted project. Do not enable uploads for real content before live tests and staff review support.

A site cannot render content while guaranteeing it cannot be copied or trained on. This pilot targets acquisition: private storage, gateway-only reads, short-lived host-bound encrypted authorization cookie (5 min), per-request checks, no shared cache, IP/account limits. Cookie is not a signed object URL; cookie replay before expiration remains possible, and Supabase access tokens may remain valid until their own expiration. An account is limited to 300 gateway reads per fixed minute; the existing Cloudflare rolling IP media budget is 300 per minute per host, including other media. Guest IP-only limits; no advanced distinct-artwork or session-behavior detection. Limits are not a guarantee against distributed scraping. `GET` and `HEAD` are protected; no direct signed object links are issued. Existing Aegis 1.0 counters and policy signals remain.

Optional "keep bytes unchanged" allows artist-prepared PNG/JPEG/WebP display copies (up to 12 MB) without Nullverse recompression. It does NOT apply, detect or verify a cloak; embedded file metadata is retained in this mode. Review your file metadata and keep originals offline. Official research: https://glaze.cs.uchicago.edu/what-is-glaze.html ; independent limitations: https://www.cl.cam.ac.uk/news/2025/06-24-researchers-say-ai-art/ . No guarantee of immunity. Do not deploy untested filters as AI protection.

## 0. Stop conditions and backup
- Preview and production share a database. Confirm Stage A migration and chat private cutover separately; do not infer that from the files. Back up database and storage (actual bytes) separately, and test recovery. Do not change legacy bucket privacy settings.
- Preserve existing local `.git`; the ZIP omits Git history, local caches and secret files. Use the provided source snapshot only after confirming your current working branch/status. Do not stage `supabase/.temp` or credentials. The supplied source was on the Stage A preview branch; verify whether all Stage A changes are merged before starting. If not, complete its live checks first or branch from the confirmed Stage A preview commit, NOT an older production main.
- Run `scripts/aegis-artwork-preflight.sql` in SQL Editor and review the function definitions and policies before applying any migration. The supplied archive does not contain the hosted definitions of the creator-access helper. Verify that it enforces private profile/follower visibility correctly, including `NULL` guest viewers. Confirm the gallery table has all 10 columns listed, that the warnings field is an array or JSON array, and that `get_my_beta_role()` is safe to call as the authenticated viewer. Review broad existing storage policies and unexpected service-role functions. Stop if any assumption is wrong.

## 1. Preview branch and ZIP
PowerShell (stop after any error):
```
cd "C:\Users\david\OneDrive\Desktop\Website"
git fetch origin
git status -sb
git branch --show-current
git log -3 --oneline
```
If the current branch is the confirmed complete Stage A version, create the new branch **before extracting**:
```
git switch -c preview/aegis-v1-1-stage-b-artwork-defense
```
Extract the full replacement ZIP into Website, allow overwrite, preserve `.git`. Run:
```
node --test tests/aegis-artwork-pilot.test.mjs tests/aegis11-chat-media.test.mjs aegis/worker.test.mjs
git add -- aegis/media.mjs aegis/worker.mjs aegis-artwork-client.js supabaseClient.js creator-gallery.html admin.html admin.js supabase/config.toml supabase/functions/aegis-artwork/index.ts supabase/migrations/202612040004_aegis_artwork_pilot.sql scripts/aegis-artwork-preflight.sql scripts/aegis-artwork-verify.sql tests/aegis-artwork-pilot.test.mjs AEGIS-STAGE-B-PILOT.md AEGIS-STAGE-B-INVENTORY.md
git diff --cached --stat
git commit -m "Add gated Aegis artwork defense pilot"
git push -u origin preview/aegis-v1-1-stage-b-artwork-defense
```
37 local Node tests expected. These are not live database/browser tests. Assign `aegis-preview.nullverse.dev` to new preview branch in Vercel and confirm Ready. Leave production firewall enforcement alone. Verify normal preview browsing while pilot is disabled. The client bridge is inactive on other hosts, and the gateway is disabled until host allowlist and secret are configured.

## 2. Hosted preflight, new bucket, migration
Copy and run the preflight as a new SQL Editor query:
```
Get-Content .\scripts\aegis-artwork-preflight.sql -Raw | Set-Clipboard
```
After reviewing results, create a **NEW** Supabase Storage bucket `aegis-artwork-private` (private, 12 MiB / 12582912 bytes, allowed MIME `image/png`, `image/jpeg`, `image/webp`). Do not change ANY existing bucket. No file should be uploaded until restrictive policies are installed.
```
npx supabase link --project-ref baaygzddafopihtxyyjq
npx supabase migration list --remote
npx supabase db push --remote --dry-run
```
Only `202612040004_aegis_artwork_pilot.sql` should be pending, assuming Stage A is fully installed. Review before `npx supabase db push --remote`. Run `scripts/aegis-artwork-verify.sql` in SQL Editor afterward. Expected: private true, guard_count 5, anon/auth RPC execute false, service true, invalid path false, no initial pilot objects or references; public legacy bucket count unchanged. The migration adds one gallery column with default false, a service-only authorization helper and a staff-only read-only overview. Existing bucket permissions are untouched except policies scoped to the new bucket.

## 3. Deploy backend and Worker, leave disabled by default
Deploy the new function (it uses its own shared-secret authentication and explicitly validates user access tokens):
```
npx supabase functions deploy aegis-artwork --project-ref baaygzddafopihtxyyjq --no-verify-jwt
```
Generate a separate 32-byte random hex secret using your local PowerShell (never paste it into chat or commit it):
```
$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes); $rng.Dispose()
$artworkSecret = -join ($bytes | ForEach-Object { $_.ToString('x2') })
$artworkSecret | Set-Clipboard
```
In Supabase Edge Functions secrets, add `AEGIS_ARTWORK_SECRET` with the clipboard value. In Cloudflare Worker `nullverse-aegis` settings, add the **same value** as a Secret `AEGIS_ARTWORK_SECRET`. Leave existing event and origin secrets unchanged. Do not expose the Supabase service-role key in the Worker or browser. Worker only calls the fixed function URL with the new secret. Disable any custom request-header logs that capture bearer tokens or cookies.
Deploy Worker code:
```
cd .\aegis
npx --yes wrangler@latest deploy
cd ..
```
Verify the 3 zone routes still point at `nullverse-aegis` (`nullverse.dev/*`, `www.nullverse.dev/*`, `aegis-preview.nullverse.dev/*`). Verify normal website access, direct Vercel address 403, AI crawler 403. If routes are removed by deployment, restore them before testing. The new gateway fails closed when the limiter is unavailable; ordinary Aegis behavior remains unchanged.

## 4. Enable preview only
In Worker Variables and Secrets add nonsecret text variables:
- `AEGIS_ARTWORK_HOSTS` = `aegis-preview.nullverse.dev`
- `AEGIS_ARTWORK_UPLOAD_HOSTS` = `aegis-preview.nullverse.dev`
Save/deploy. `curl.exe -i https://aegis-preview.nullverse.dev/aegis-media/status` should now return JSON enabled/uploads true; prod status should return 404. The gateway handles its own authorization before Vercel, so this route does not inherit Vercel SSO. Do not publish a real public artwork in this shared database during testing. Use disposable **private** All Ages root-level gallery items from test accounts only. An older production UI might display a broken image for a test item; delete the test row afterward, keeping the test file private. Do not use an artist's real work or actual sensitive content.

## 5. Live verification matrix — stop if any fails
On preview create a new private root-level All Ages item, no warnings/censor/lock. Select "Use Aegis protected storage (pilot)". Upload a harmless test image. Check its source starts `/aegis-media/` (never post access token/cookie). The gallery DB row's image_url must exactly equal that path. Test both optimized and preserve modes. File bytes should match in preserve mode (compare SHA-256 offline if desired). Verify owner can open gallery and showcase, and ordinary artwork and Stage A messaging still work. Admin > Aegis should report bucket private and reference count. If owner image doesn't load, inspect response status without sending secret headers. A successful status endpoint alone proves neither database permissions nor storage privacy.

| Case | Expected |
|---|---|
| Owner private image | 200, actual image |
| Anonymous or unrelated signed-in beta account private image | 404 |
| Direct public Storage URL for new bucket | non-2xx |
| Authenticated direct download AND createSignedUrl on new bucket (even owner) | denied |
| Direct Edge Function call without shared secret | 403 |
| Unknown path / unsupported image / invalid cookie | denied |
| Known AI crawler | 403 |
| Over IP or account quota | 429 |
| Disabled gateway or backend outage | no fallback to a public URL |
| Delete/hide/private test item | public retrieval denied; owner access only while row exists |
| Legacy artwork, avatars, profiles, comics, literature, editors | unchanged |

For disposable pilot public tests, do **not** enable production writes; coordinate test only with no real creator content. Verify public gallery, guest access, account-only denies signed-out and non-beta users, blocked viewer, private creator and follower/nonfollower behavior; changing a public item to private must deny subsequent unauthorized requests. Check profile, home, explore, dashboard, gallery cards and showcase readers display relative references. Current pilot deliberately does NOT support public sensitive/locked/nested items or private staff review. Do not enable real creator uploads until these flows are implemented and verified. If necessary, leave public test in preview briefly then delete it. Production UI shares the DB so public test items can appear there. Review account sign-out, session expiry, multi-tab and mobile behavior. Any cached copy already downloaded cannot be recalled.

## 6. Recovery
First remove `AEGIS_ARTWORK_UPLOAD_HOSTS` or set to an empty value to disable new pilot uploads; retain read host and function for already stored pilot items. Do not make the pilot bucket public or drop read-deny policies. If the gateway has a bug, disable its host(s) to fail closed, then restore last known working Worker version; pilot images may temporarily be unavailable. For a disposable pilot, delete its gallery row via normal owner UI and remove test file through Storage dashboard (staff only). Retain existing artwork. Do not roll back SQL by dropping the new column/functions while referenced pilot items remain. For future production rollout, restore gateway and private reads first; never use a public-bucket fallback. If Worker deployment affects normal site browsing, revert Worker to previous known 1.0 version and restore original routes; keep Vercel origin secret and Deny rule.

## 7. Remaining Stage B work before full production
- Audit live RLS and `nv_can_access_creator_as`, existing nested folder/age/blocked/private rules, staff/MFA access, and full Data API access. Implement a complete reference registry for every bucket and all nested JSON (custom profile/gallery layouts, world/editor sections, comics, literature, feeds). Existing public URLs are permanent and remain scrapeable.
- For every legacy object map all references and effective visibility; preserve bytes and verify checksum, build private copy before swapping references, support dry run/idempotence/rollback and avoid owner-crossing references. Confirm account deletion and export behavior, orphan cleanup, moderator review and legacy clients. Cut over one bucket at a time only after all access paths are verified, revoke public URLs and test stale cache/signed links. No bulk privatization in this ZIP.
- Add stronger gallery traversal/unique-asset/session detection, cost and latency testing, monitoring, guest/age confirmation and creator preference integration across every editor. Direct Data API protection for text and metadata is separate and must be addressed to protect literature/worldbuilding. Existing public data cannot be recalled. The optional preserve mode is not an anti-training algorithm.
- Do not merge or enable production uploads merely because Node tests pass. Complete live tests and a separate production rollout review first.
