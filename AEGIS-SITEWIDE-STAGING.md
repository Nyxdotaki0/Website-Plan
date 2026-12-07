# Aegis 1.1 — sitewide staging and profile delivery foundation (2026-12-07)

This source snapshot is based on `dita.zip`. The previous gateway, migration diagnostic fix and working legacy service-role copy flow remain. The source archive omits `.git`, `.vs`, local runtime caches, `.env*`, and `backups/` (including private migration journals); keep these locally where appropriate, especially the migration recovery records. No hosted changes were made. No images have been modified, moved, deleted, or processed.

## Scope and safeguards

- A service-only object-level inventory scans the 24 known media reference columns from the December 6 live audit, including draft/published JSON layouts, primary images and cached feed references. It joins matched canonical URLs to actual public storage objects and returns object paths, Storage owner metadata and aggregate reference locations, not the surrounding user content. Only ten nonempty legacy artwork buckets are in scope. `profiles` was empty in the earlier audit; chat, report and support attachments are deliberately excluded. It does not find all encodings, relative/external links, arbitrary text/HTML or newer columns; an unmatched object is NOT proven unreferenced or safe to delete. Canonical URL query suffixes are tolerated. Missing columns fail the query. A read-only policy/view audit provides live authorization and deletion dependencies for future integration.
- New local `aegis-sitewide-stage.mjs` creates a private manifest and can copy one approved object per command. It requires a legacy JWT whose declared role is `service_role` (Supabase still verifies the credential), compares Storage owner metadata to the path owner, rejects unknown/mismatched ownership and unsupported paths/formats, copies exact bytes, and verifies SHA-256. It refuses an incomplete paginated plan and caps inventory at 20,000 matched objects. The plan and copy journal are local and ignored by Git. It has no activation, deletion, public bucket change or bulk-copy command. Repeated copies verify the original hash and existing target instead of overwriting it. Keep the original and new journals backed up privately. Avoid concurrent copies of the same object. The source bucket and original public URL remain accessible; staging alone is not anti-scraping protection.
- New profile route `/aegis-media/profile/<owner>/<asset>.<ext>` maps only to `<owner>/profile/<asset>.<ext>` in the existing private bucket. It is separate from primary gallery paths and staff gallery review. Only an exact direct `profiles.avatar_url` or `profiles.banner_url` reference can authorize it. Owner must be active; viewers must be active if authenticated, and non-owner access requires a public profile, the existing creator access helper and no block relationship. Private-profile followers and staff are not authorized in this initial profile scope. This could affect existing avatar visibility, so **do not switch live profile references yet**. Preview-only host configuration is additional to the existing gateway allowlist. Non-primary objects are staged in `<owner>/staged/` with no delivery route. The existing browser insert guard rejects these nested paths: new staging copies are service-only. No new profile upload UI is enabled. Direct profile delivery, follower/guest semantics, display sanitizers, exports and deletion need live checks before use.
- Current account deletion manifest in source includes owner-prefixed objects. Verify the hosted definition before staging personal content; the export mechanism currently includes metadata/manifest rather than a downloadable copy of private bytes. Do not treat this as complete data export support. All existing legacy buckets remain unchanged; the private chat cutover is not completed. Sitewide frontend/permission integration for layouts, galleries, worlds, comics and literature remains outstanding. No API-wide rate limiting or training-resistant image processing is added.
- 54 local Node tests pass (including eight new tests); updated one stale mock to match the successful diagnostic patch's `missingObject` behavior. These are not hosted SQL, Cloudflare runtime, or browser tests. No new secrets are required.

## 1. Preview source deployment

In PowerShell, from the Website directory, confirm you are on `preview/aegis-stage-b-expansion-20261206` with the working migration fixes committed. Do not delete local backups or `.git`. Stop on unexpected uncommitted changes or errors. Create a new preview branch:

```powershell
cd "C:\Users\david\OneDrive\Desktop\Website"
git status -sb
git fetch origin
git switch preview/aegis-stage-b-expansion-20261206
git pull --ff-only origin preview/aegis-stage-b-expansion-20261206
git switch -c preview/aegis-sitewide-staging-20261207
```

Extract the source ZIP over Website (keep `.git`, local `backups/`, and any local configuration). Run:

```powershell
node --test tests/aegis-sitewide-stage.test.mjs tests/aegis-stageb-next.test.mjs tests/aegis-artwork-diagnostics.test.mjs tests/aegis-artwork-pilot.test.mjs tests/aegis11-chat-media.test.mjs aegis/worker.test.mjs
git add -- aegis/media.mjs aegis/wrangler.jsonc supabase/functions/aegis-artwork/index.ts supabase/migrations/202612070001_aegis_sitewide_staging.sql scripts/aegis-sitewide-stage.mjs scripts/aegis-sitewide-preflight.sql scripts/aegis-sitewide-verify.sql tests/aegis-sitewide-stage.test.mjs tests/aegis-stageb-next.test.mjs AEGIS-SITEWIDE-STAGING.md
git diff --cached --stat
git commit -m "Stage sitewide Aegis media inventory and profile authorization"
git push -u origin preview/aegis-sitewide-staging-20261207
```

Expect 54 tests passed. Reassign only the Vercel preview domain `aegis-preview.nullverse.dev` to this branch. Leave production and DNS unchanged.

## 2. Live preflight before any database changes

PowerShell:

```powershell
Get-Content .\scripts\aegis-sitewide-preflight.sql -Raw | Set-Clipboard
```

Paste the copied SQL into a new Supabase SQL Editor query and run. Send the results (policy definitions, view definitions and cleanup helper, no user rows). The prior aggregate inventory is not enough to establish precise authorization. Check that the creator helper enforces appropriate access and the cleanup helper includes owner-prefixed private paths. Review `account_deletion_queue` and other view grants separately; do not assume that their grants imply actual data exposure. Run the previous outstanding pilot moderation/visibility tests before production.

PowerShell:

```powershell
npx supabase migration list --remote
npx supabase db push --remote --dry-run
```

Only `202612070001_aegis_sitewide_staging.sql` should be pending. **Stop here and review results/backups before continuing.** A dry run does not execute SQL or validate live semantics. Preview and production share this database.

## 3. Later, after preflight reviewed and recoverable DB and Storage backups confirmed

PowerShell: `npx supabase db push --remote`. Then `Get-Content .\scripts\aegis-sitewide-verify.sql -Raw | Set-Clipboard`; paste in a new SQL Editor query and run. Expect both RPCs anon/authenticated false, service true; malformed path denied, private bucket true, public buckets unchanged, inventory count reported. If SQL fails stop; do not loosen policies or grant direct access. Inventory can be expensive; run off-peak.

Only after verification, redeploy the Edge Function and Worker:

```powershell
npx supabase functions deploy aegis-artwork --project-ref baaygzddafopihtxyyjq --no-verify-jwt
cd aegis
npx --yes wrangler@latest deploy
cd ..
```

Ensure the `AEGIS_PROFILE_HOSTS`, artwork/upload and observe allowlists contain only preview. Preserve secrets and routes. Normal production 200, tested crawler 403, direct Vercel origin 403, preview status 200 and prod status 404. Retest the original gallery pilot, MFA staff review, guest visibility and regular protected uploads. An unreferenced profile copy should return 404 on preview even to owner. No actual live profile reference switches in this build; owner/guest/block tests for referenced images require isolated test fixtures or a later verified shared production deployment.

## 4. Later, local inventory and staging test

After the RPC verification, run PowerShell (legacy service_role JWT, never share or commit):

```powershell
$secure = Read-Host "Enter legacy service_role key" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
    $env:SUPABASE_SERVICE_ROLE_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    node .\scripts\aegis-sitewide-stage.mjs --plan
} finally {
    Remove-Item Env:\SUPABASE_SERVICE_ROLE_KEY -ErrorAction SilentlyContinue
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $secure.Dispose()
}
```

Share only aggregate counts (matched, eligible, skipped, profile candidates and per-bucket totals). The generated manifest contains paths and account IDs and must stay local. For an approved disposable owned item only, choose its 64-character plan ID from the manifest. Repeat the secure prompt block replacing the node command with `node .\scripts\aegis-sitewide-stage.mjs --copy YOUR_PLAN_ID --confirm-approved-owner`. This rescans inventory to ensure it is still eligible, verifies ownership metadata, and never updates references or deletes originals. No bulk run. Do not copy assets without permission. A staged copy can consume quota; no automatic cleanup in this build. The journal's `target` is the private object path; direct public storage GET must fail. `reference`, if non-null, is a future profile delivery route, expected to deny access until a live reference exists. Preserve the recovery record.

## 5. Before any production cutover

Complete real policy-aware frontend and server integration for each asset context and test private/public/follower/guest/blocked/staff access, direct authenticated download and signed URL denial, nested JSON and all derived references, account deletion/export and rollback. Existing gallery migration `--activate` remains disabled in practice while the production gateway is off; do not use it. No public bucket privatization, bulk rewrites, deletion or full-site activation without an audited recovery plan. Revert preview frontend and Worker to the last known working version if necessary; do not open private storage as a rollback. New RPCs are additive and service-only; a corrective migration may remove them after reverting clients if necessary. No guarantee of preventing training on viewable images.
