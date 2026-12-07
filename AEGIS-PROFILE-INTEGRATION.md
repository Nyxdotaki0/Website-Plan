# Aegis 1.1 — Profile integration (2026-12-07)

Based on the Sitewide Staging ZIP and the live permission audit supplied after the 422-object inventory and successful profile staging copy. No hosted changes were made in creating this archive. Existing URLs, public buckets, gallery protection and migration journals remain unchanged.

## Scope and reasons

- New owner-only preview test in Account Settings uses the real authenticated private Storage upload and Worker/Edge Function read path for a primary profile image. It preserves the selected image bytes, supports PNG/JPEG/WebP from 12 bytes through 12 MiB, checks magic bytes, uses a random immutable owner-prefixed path and never falls back to public storage on failure. The same namespace is used for eventual live uploads. The test link is `/aegis-media/profile-test/<owner>/<asset>.<ext>`; the live reference is `/aegis-media/profile/<owner>/<asset>.<ext>`. Do not save test links into profile fields. The preview feature does not update the profile record. Test uploads consume storage quota, and no automatic cleanup is implemented; use a single disposable owned image, not personal or third-party material. Account deletion's audited `get_user_storage_manifest` includes owner-prefixed objects; actual purge and data export remain to be tested.
- New migration changes the existing restrictive insert guard only to admit the strict owner/profile/UUID.ext namespace for active users. All browser read, signed URL, update and delete restrictions remain in place. Separate service-only RPC authorizes preview owner access. The normal profile RPC still requires a direct avatar/banner reference, an active creator, and an active viewer if authenticated. Public profiles and accepted private followers are supported, with explicit block checks and no automatic staff bypass. Owner-only preview does not establish public/follower semantics on actual published references. Those checks are required before enabling live uploads.
- Account Settings primary avatar/banner save flow has a future protected-upload option, only offered when the production host, gateway and separate `AEGIS_PROFILE_LIVE_UPLOADS` flag allow it. This flag is false. Preview only offers the isolated test; old live profiles are not changed. Once a protected upload is requested or an existing URL is protected, failures stop the save instead of falling back to a public upload. Existing unprotected uploads remain on the legacy path while the feature is disabled. Do not enable the live option without reviewing all readers, profile visibility behavior, fail-closed rollout, moderation, deletion/export and recovery. If a later profile save fails after upload, an unused private object may remain. No bulk activation or reference rewrites are included.
- Live audit confirms permissive public `profiles` SELECT, authenticated `worlds`/`world_sections` SELECT, and broad legacy avatar/banner UPDATE policies. These are concerns for API and storage defense; the new profile gateway does not repair them. No speculative RLS rewrite was made because existing guest access, search and profile/studio dependencies must be mapped first. The four audited views use security_invoker. No claim that these grants prove an exploitable vulnerability. World, studio, literature, comic and chat integration remain outstanding.
- 61 local Node tests pass, including seven new tests of preview gating, forwarding, upload bytes, authentication and fallback behavior. Inline Account Settings scripts pass syntax check. SQL was not executed in a real database and hosted browser behavior is not tested here.

## 1. Install preview build

PowerShell in Website. Stop on Git errors or unexpected uncommitted changes. Preserve `.git`, `backups`, local secrets and settings; never commit the backup journals.

```powershell
cd "C:\Users\david\OneDrive\Desktop\Website"
git status -sb
git fetch origin
git switch preview/aegis-sitewide-staging-20261207
git pull --ff-only origin preview/aegis-sitewide-staging-20261207
git switch -c preview/aegis-profile-integration-20261207
```

Extract the ZIP over Website. Then:

```powershell
node --test tests/aegis-profile-upload.test.mjs tests/aegis-sitewide-stage.test.mjs tests/aegis-stageb-next.test.mjs tests/aegis-artwork-diagnostics.test.mjs tests/aegis-artwork-pilot.test.mjs tests/aegis11-chat-media.test.mjs aegis/worker.test.mjs
git add -- account-settings.html aegis-profile-client.js aegis/media.mjs aegis/wrangler.jsonc supabase/functions/aegis-artwork/index.ts supabase/migrations/202612070002_aegis_profile_upload.sql scripts/aegis-profile-upload-verify.sql tests/aegis-profile-upload.test.mjs AEGIS-PROFILE-INTEGRATION.md
git diff --cached --stat
git commit -m "Integrate gated protected profile uploads and owner preview"
git push -u origin preview/aegis-profile-integration-20261207
```

Assign only `aegis-preview.nullverse.dev` to the new Vercel branch. Keep production and its firewall unchanged.

## 2. Database deployment

Confirm recoverable database AND Storage backups. Preview and production share the same Supabase project. PowerShell:

```powershell
npx supabase migration list --remote
npx supabase db push --remote --dry-run
```

Expect only `202612070002_aegis_profile_upload.sql` pending. If previous sitewide staging migration is not installed or there are other pending migrations, stop. If dry run matches, apply:

```powershell
npx supabase db push --remote
Get-Content .\scripts\aegis-profile-upload-verify.sql -Raw | Set-Clipboard
```

Paste the copied SQL (not the PowerShell command) into a new Supabase SQL Editor query and Run. `private_bucket`, `profile_preview_service`, `profile_preview_anonymous_denied`, `profile_preview_wrong_owner_denied`, `browser_read_guard` must be true. `profile_preview_anon` and `profile_preview_authenticated` must be false. Public buckets should still be 12, insert guard must include `profile/` while retaining active owner restriction. Stop if checks fail. No storage visibility changes.

## 3. Deploy backend only after successful verification

PowerShell:

```powershell
npx supabase functions deploy aegis-artwork --project-ref baaygzddafopihtxyyjq --no-verify-jwt
cd aegis
npx --yes wrangler@latest deploy
cd ..
curl.exe -i "https://aegis-preview.nullverse.dev/aegis-media/profile-status"
curl.exe -i "https://nullverse.dev/aegis-media/profile-status"
curl.exe -I "https://nullverse.dev"
curl.exe -I -A "timpibot/1.0" "https://nullverse.dev"
```

Expect preview 200 `{"test":true,"uploads":false}`, production profile status 404, production home 200, crawler 403. Retest gallery pilot and staff review. Do not change host allowlists or enable `AEGIS_PROFILE_LIVE_UPLOADS`.

## 4. Browser test

In preview Account Settings, look for **Aegis — Private Profile Media Test** near Save Public Identity. Select a disposable PNG/JPEG/WebP file you own; click Test Protected Upload. The image should render and the status should say private upload and delivery succeeded. Do not press Save Public Identity to publish the test. Verify your actual avatar/banner remain unchanged on preview and production. Copy the same-origin test link (not any request headers or cookie). With PowerShell, `curl.exe -s -o NUL -w "%{http_code}\n" "<test URL>"` should return 404. A different logged-in beta account, including a staff account that does not own this file, should be denied. The owner can view the link in the original authenticated session. Replace `/profile-test/` in the link with `/profile/`; the unreferenced image should return 404 even for the owner. Verify public storage and authenticated Storage download/signed URL requests cannot retrieve the object. Keep test URLs private. If preview SSO prevents comparison-account testing, use a test account authorized for the preview deployment. No public reference has been activated. Do not privatize legacy buckets or delete the source files.

## 5. Recovery / next development

If any preview test fails, revert the preview Vercel branch and Worker to the prior working version; the additive RPC and narrowed owner-scoped insert extension can be reverted via a reviewed corrective migration if needed. Do not disable RLS or open private Storage. Do not enable production media paths yet. Full primary-profile publication and migration require a coordinated production-read-first rollout and actual owner/follower/guest/blocked checks. Next implement world and studio authorization using explicit live content references and separately audit broad API policies. Account deletion/export, staff review and private chat cutover remain to be verified. No anti-training image processing is implemented.
