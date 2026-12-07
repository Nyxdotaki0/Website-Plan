# Aegis Studio Integration — 2026-12-07

Baseline: Nullverse-Aegis-World-Integration.zip. Existing account settings encoding and profile cache version preserved. This adds private upload hooks to the real Profile Studio and Creator Gallery Studio upload functions for object and canvas images. It does not add another UI test panel or change existing saved layouts. Existing upload paths remain unchanged while the feature is disabled. Both new upload hooks remain OFF on every host. No changes to bucket visibility, existing files or references.

## Security scope

- New routes `/aegis-media/profile-studio/<owner>/<asset>.ext` and `/aegis-media/gallery-studio/<owner>/<asset>.ext` use distinct immutable owner-prefixed private storage paths. Only PNG, JPEG and WebP between 12 bytes and 12 MiB are supported in protected mode; original selected bytes are retained, no new processing. Existing GIF/other formats still work in legacy mode; don't enable protection until unsupported formats are handled or clearly communicated.
- Service-role-only authorization: active owners can read their own uploads while editing. Other viewers must pass active account, privacy/follower and blocking rules. Profile media requires an eligible authenticated viewer and an exact canonical image reference within a current desktop/mobile publishedSnapshot in profiles.profile_custom_layout. Gallery media additionally requires an approved, root-level, public, all-ages, unlocked gallery item without censoring or warnings, respecting account-only viewing; only the canonical published custom layout bundle is authority. A default-mode wrapper does not authorize hidden custom layouts. Hidden/disabled objects, draft JSON, inactive slots, text, URLs in activity caches and arbitrary nested strings are not authority. Noncanonical old schemas and unsupported gallery cases fail closed for protected delivery. No staff override yet. This is intentionally narrower than all Studio use cases; expand coverage and test before enabling.
- Browser direct storage reads/signing, updates and deletes remain denied. Existing account cleanup manifest matches owner-prefixed paths, but deletion/export and orphan cleanup need live testing. Existing broad data API grants remain unchanged. External URLs and legacy public files remain outside protected delivery. The upload status 404 fallback is only suitable for staged rollout; replace it with mandatory fail-closed behavior before enforcing protection. Never enable uploads until production reader and session deployment and actual authorization tests are complete. Preview and production share a database.

## Install

PowerShell from Website. Stop on Git errors or unexpected source changes. Confirm the previous world migration and hosted checks completed; if not, finish those first. Preserve `.git`, backups and secrets. If you edited files after the previous ZIP, review before overwriting.

```powershell
cd "C:\Users\david\OneDrive\Desktop\Website"
git status -sb
git fetch origin
git switch preview/aegis-world-integration-20261207
git pull --ff-only origin preview/aegis-world-integration-20261207
git switch -c preview/aegis-studio-integration-20261207
```

Extract the full ZIP. Then:

```powershell
node --test tests/aegis*.test.mjs aegis/worker.test.mjs
git add -- account-settings.html creator-gallery-studio.html aegis-studio-client.js aegis/media.mjs aegis/wrangler.jsonc supabase/functions/aegis-artwork/index.ts supabase/migrations/202612070004_aegis_studio_media.sql scripts/aegis-studio-media-verify.sql tests/aegis-studio-media.test.mjs AEGIS-STUDIO-INTEGRATION.md
git diff --cached --stat
git commit -m "Integrate gated private media into Profile and Gallery Studio"
git push -u origin preview/aegis-studio-integration-20261207
```

Assign preview domain to new branch in Vercel and verify Ready. Do not promote. Confirm backups. PowerShell:

```powershell
npx supabase migration list --remote
npx supabase db push --remote --dry-run
```

Only 202612070004_aegis_studio_media.sql should be pending. If any other migration is pending, stop. Then `npx supabase db push --remote` and confirm. Copy verification query with PowerShell:

```powershell
Get-Content .\scripts\aegis-studio-media-verify.sql -Raw | Set-Clipboard
```

Paste into a new Supabase SQL Editor query and run. Expected `private_bucket`, `studio_service_execute`, `snapshot_helper_browser_denied`, `invalid_path_denied`, `unknown_anonymous_denied`, `published_image_matched`, `draft_denied`, `hidden_image_denied`, `text_reference_denied`, `browser_read_guard` all true; `studio_anon_execute`, `studio_authenticated_execute` false; `public_buckets` 12; insert guard contains all four namespaces. Stop on error or mismatch. After confirmation deploy backend:

```powershell
npx supabase functions deploy aegis-artwork --project-ref baaygzddafopihtxyyjq --no-verify-jwt
cd aegis
npx --yes wrangler@latest deploy
cd ..
curl.exe -i "https://aegis-preview.nullverse.dev/aegis-media/studio-status"
curl.exe -i "https://nullverse.dev/aegis-media/studio-status"
curl.exe -I "https://nullverse.dev"
curl.exe -I -A "timpibot/1.0" "https://nullverse.dev"
```

Expect preview 200 with `{"enabled":true,"uploads":false}`, production route 404, normal homepage 200, crawler 403. Check previous protected gallery/profile images still display. Check normal studio workflows while gated off on disposable owned content; no new protected references should be published. Future actual protected tests require authorized staging fixtures or production delivery readiness. Do not enable live uploads, activate migration references or change bucket visibility yet.

## Recovery and local tests

This is an additive migration, but it replaces the existing insert guard to add namespaces. Before protected publication, reverting the preview deployment and worker to the previous version is possible; a reviewed corrective migration can restore the previous guard. Once live protected references exist, do not disable corresponding readers until those references are restored. Never make the private bucket public as a recovery method.

73 Node tests passed (66 prior, seven new); all inline JavaScript syntax checks passed on both changed HTML files. SQL has not been executed in this environment. Hosted permissions, actual browser rendering, moderation and account deletion/export still need validation. No production changes have been made here.
