# Aegis world, literature and comic integration — 2026-12-07

This build starts from the last profile integration archive and reapplies the reported cache-busting change with UTF-8 intact. It hooks real world, literature and comic editor upload functions into the private media pipeline, rather than adding another standalone test panel. The upload switch is OFF and production delivery stays disabled. Existing database references, buckets, files and secret configuration have not been changed by this archive.

## Coverage and boundaries

- Create World cover; Edit World cover, background, overview/index images, section illustrations and section cards; Edit Literature cover, background, index and chapter images/cards; Edit Comic cover, background, index and page uploads. Existing editor optimization, placement and credit workflows are retained. The optimized display bytes are sent unchanged to private storage when enabled. No extra image processing or watermark is introduced.
- World gateway uses `/aegis-media/world/<owner>/<asset>.<ext>` and storage `owner/world/asset.ext`. Browser upload permissions require the authenticated active owner. Read, update, delete and signed URL restrictions remain unchanged. The active owner can view their upload while editing. For other viewers the RPC checks exact current references, active creator/viewer, profile visibility, blocking, published parent and visible moderation status; comic pages require a published chapter and page, literature chapter images require a published chapter. Guests are limited to published literature on this route. No automatic staff bypass, no arbitrary nested layout or draft reference authorization, no use of activity or recent-content cache as authority. The existing rate limits and response headers apply.
- This is an additive migration, with a required-column guard. Check hosted permissions and viewer behavior before enabling uploads. The local tests mock the backend; they do not execute SQL or exercise actual browser/editor saves. Studio layouts, world additions, rich-text embedded images, staff review for these namespaces, account deletion/export verification and migration of legacy URLs remain separate work. Existing permissive API read policies are unchanged. No promise that image URLs are uncollectable or non-trainable.
- Normal legacy uploads continue when feature is off. A protected upload failure does not fall back to public storage. A status 404 currently denotes disabled feature; before a mandatory protection rollout, change that transition to an explicit fail-closed policy. Production readers and session bridge must be deployed and tested first. Worker refuses to advertise world uploads unless production world delivery is configured as well, because preview and production share data. Do not enable uploads merely to test an isolated preview: first verify the production read path (including gallery/profile impact), backups, real renderer compatibility, permissions, staff review and deletion/export. Do not change existing bucket visibility.

## Install

PowerShell in Website; stop on Git errors/unexpected source changes. Preserve `.git`, backups and secrets. The archive includes the known UTF-8 cache version fix; if you made other local changes, review diffs before overwriting.

```powershell
cd "C:\Users\david\OneDrive\Desktop\Website"
git status -sb
git fetch origin
git switch preview/aegis-profile-integration-20261207
git pull --ff-only origin preview/aegis-profile-integration-20261207
git switch -c preview/aegis-world-integration-20261207
```

Extract the ZIP. Run:

```powershell
node --test tests/aegis*.test.mjs aegis/worker.test.mjs
git add -- account-settings.html create-world.html edit-world.html edit-comic.html edit-literature.html aegis-world-client.js aegis/media.mjs aegis/wrangler.jsonc supabase/functions/aegis-artwork/index.ts supabase/migrations/202612070003_aegis_world_media.sql scripts/aegis-world-media-verify.sql tests/aegis-world-media.test.mjs AEGIS-WORLD-INTEGRATION.md
git diff --cached --stat
git commit -m "Integrate gated private media into world and reader editors"
git push -u origin preview/aegis-world-integration-20261207
```

Assign `aegis-preview.nullverse.dev` to the new branch in Vercel, wait for Ready, verify the module URL on preview. Do not promote to production.

Confirm recoverable database and Storage backups. Confirm previous profile upload verification and owner/nonowner tests. In PowerShell:

```powershell
npx supabase migration list --remote
npx supabase db push --remote --dry-run
```

Only `202612070003_aegis_world_media.sql` should be pending. If correct, run `npx supabase db push --remote` and confirm. If a required column is missing, the migration aborts; send the error, do not alter the schema speculatively.

```powershell
Get-Content .\scripts\aegis-world-media-verify.sql -Raw | Set-Clipboard
```

Paste into Supabase SQL Editor and run. Expected `private_bucket`, `world_service_execute`, `unknown_anonymous_denied`, `invalid_path_denied`, `browser_read_guard` true; `world_anon_execute`, `world_authenticated_execute` false; `required_columns_missing` empty; `public_buckets` 12; insert guard includes profile and world, with active owner constraints.

After passing, deploy Edge Function and Worker from PowerShell:

```powershell
npx supabase functions deploy aegis-artwork --project-ref baaygzddafopihtxyyjq --no-verify-jwt
cd aegis
npx --yes wrangler@latest deploy
cd ..
curl.exe -i "https://aegis-preview.nullverse.dev/aegis-media/world-status"
curl.exe -i "https://nullverse.dev/aegis-media/world-status"
curl.exe -I "https://nullverse.dev"
curl.exe -I -A "timpibot/1.0" "https://nullverse.dev"
```

Expected preview 200 `{ "enabled": true, "uploads": false }`; production status 404, homepage 200, crawler 403. Verify existing protected gallery and profile test images still render. Test that ordinary editor uploads, image credits and preview workflows remain working while disabled, only with disposable owned material. Actual protected publication is not enabled yet. Do not activate migration references or retire original URLs.

## Recovery

Before publication, revert the preview branch and Worker to the previous version if needed; migration is additive, and can be undone with a reviewed corrective migration if required. After any future private references are written, do not disable their delivery routes until references are restored. Do not open the private bucket to recover access.

## Local verification

66 Node tests passed; inline script syntax checks on five changed HTML files passed. No live SQL, hosting, or browser tests run in this build environment.
