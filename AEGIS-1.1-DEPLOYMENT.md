# Nullverse Aegis 1.1 — Content Defense / stage A

**Preview candidate, not a production security guarantee.** Based on the complete `null(1).zip` supplied December 4, 2026. The Aegis 1.0 Worker, persistent counter, deployment configuration, origin authentication, legal policies, public gallery behavior and existing image locations are unchanged. This update contains no watermarking, cloaking, data deletion, or automatic bucket visibility changes.

## What this release does

- Adds restrictive Storage row-level security (RLS) guards for the 12 known exposed buckets. Browser users (`anon` and `authenticated`) cannot list their contents using the recognized Storage listing operations (`object.list`, `object.list_v2`, `storage.s3.object.list`). These restrictions are combined with existing policies. No current browser source uses the Storage listing API. Service-role maintenance/cleanup is unaffected. Existing public URLs still serve images and remain a bypass.
- Adds sender/conversation-bound chat attachment RLS, based on the existing path `senderUUID/conversationUUID/filename-chat.webp`, active account status, and actual conversation membership. Non-senders must have a corresponding visible, non-deleted message referencing the exact file. Anonymous storage operations and new signed download links for `chat-images` are restricted. Owners can manage their own attachments in conversations they belong to. This trusts the live `conversation_members` security rules, which MUST be reviewed before cutover.
- Changes chat rendering to fetch attachments using the authenticated Storage endpoint and display transient browser object URLs, not public download URLs. Existing stable message references remain unchanged, including legacy timestamp filenames. New uploads use random names, no upsert, and a zero-second requested cache lifetime. External or unrecognized legacy references are not loaded; review the preflight counts. The image lightbox can close on a realtime message refresh, since old object URLs are revoked.
- Adds live policy and bucket status to the MFA-only Void Architect Aegis Control Center. Installed policy indicators are not proof of effective enforcement. Existing Aegis events are retained.
- Supplies a read-only Storage/Data API preflight, a bounded live test script, and a rollback-policy script.

## Important limitations and decisions

The original source uses `getPublicUrl()` in numerous upload paths; profile/galleries also embed URLs in nested layout JSON, inline CSS and saved editor drafts. Most uploads are already optimized before storing. There is no authoritative full live database schema or complete current RLS policy export in this ZIP. Making the 11 other public art buckets private now would break many readers, or a generic service-role image proxy could accidentally expose drafts, private profiles, restricted content, and moderation-hidden assets. Neither was attempted.

Only chat has a complete replacement media reader in this stage. The chat bucket becomes private **only at the separately gated cutover**. Public artwork delivery, per-asset authorization, secure migration of the remaining existing artwork, short-lived public-art access, direct Data API read throttling and advanced AI cloaking are subsequent stage B work. The browser's public API key cannot be treated as a secret. A 1.0 Cloudflare page/media limit does not cover direct Supabase API or Storage calls. This release does not introduce new storage copies, change image quality, or require another Worker deployment.

## 1. Back up before changing the shared database

Your preview and production website use the same Supabase project. A preview Git branch is not a database sandbox. Ideally test the migration in a separate Supabase staging project with disposable content first. At minimum verify a recoverable database backup and separate Storage backup; see `BACKUP-RESTORE.md` and `scripts/backup-nullverse.ps1`. Never commit access tokens, connection strings, private keys or backups. This release does not include your `.git` directory or local CLI caches.

## 2. Prepare a private preview branch

In PowerShell from the Website repository (before extracting the ZIP):

```powershell
cd "C:\Users\david\OneDrive\Desktop\Website"
git status -sb
git switch main
git pull --ff-only origin main
git switch -c preview/aegis-v1-1-content-defense
```

Stop if there are uncommitted source changes or a Git error. Extract the replacement ZIP over this folder, **preserving `.git`**. Do not delete the existing directory. The ZIP contains the unchanged files from the upload, not a repository history.

```powershell
node --test tests/aegis11-chat-media.test.mjs aegis/worker.test.mjs
git status --short
git --no-pager diff --stat
git diff --check
git add -- admin.html admin.js chat.html chat.css aegis-chat-media.js AEGIS-1.1-DEPLOYMENT.md scripts/aegis11-preflight.sql scripts/aegis11-rollback-policies.sql scripts/aegis11-live-check.ps1 tests/aegis11-chat-media.test.mjs supabase/migrations/202612040002_aegis_content_defense.sql
git commit -m "Add Aegis 1.1 staged content defense"
git push -u origin preview/aegis-v1-1-content-defense
```

Use Vercel Settings > Domains to reassign `aegis-preview.nullverse.dev` from the old branch to this preview branch. Keep Vercel preview authentication enabled, the existing Cloudflare route, Vercel Deny rule, origin secrets and WWW redirect unchanged. Do not promote a preview deployment directly. If `.vercel.app` is denied, access via the existing protected preview hostname. Do not use another public custom hostname or weaken origin protection to test.

## 3. Read-only Supabase preflight — required before migration

In Supabase SQL Editor on the intended project, open `scripts/aegis11-preflight.sql` locally, copy its entire text, paste and run. It performs read-only queries. Review:

- Storage operation helper available, Storage RLS enabled: both true.
- `chat-images` bucket exists, count visible attachment references, incompatible references and missing objects. Ideally incompatible and missing counts are zero. Resolve any incompatible legacy references before switching bucket privacy. Do not delete objects to make the numbers zero.
- Conversation membership policies: authenticated users must not be able to add themselves to arbitrary existing conversations, reassign a membership row, or create a message as another sender. Verify `messages` RLS also restricts reads to participants (staff access by documented moderation policy). If membership can be forged, stop and fix the live policies before applying or activating the chat changes.
- Review storage policy definitions, any API-accessible views and security-definer functions. An API grant is not proof of unauthorized row access. The audit reports grants and RLS flags but does not remove them.

The SQL file includes no live message content or raw attachment URL output. Share only necessary aggregate counts and redacted policy definitions, not account tokens or private content.

## 4. Preview and apply the single migration

In the project root:

```powershell
npx supabase link --project-ref baaygzddafopihtxyyjq
npx supabase migration list --remote
npx supabase db push --remote --dry-run
```

Only `202612040002_aegis_content_defense.sql` should be pending. Do not push if unexpected migrations appear. Confirm the preflight and backup first. Then, on the correct project:

```powershell
npx supabase db push --remote
```

This transaction installs policies and the admin status RPC. It does **not** change bucket visibility or delete files. The restrictive policies take effect immediately on the shared production database. If the helper is missing or a live schema differs, the migration should fail rather than silently skip protection; do not remove checks to force it. Test uploads, replacements and deletions in galleries and chats immediately afterward. No new Edge Function or Cloudflare deployment is needed.

## 5. Live preview verification

Use three disposable approved-beta accounts: A (sender), B (conversation participant), C (unrelated outsider). Test only your own disposable conversations and assets, not other people's private content. Keep the chat bucket public during compatibility tests, and verify the authenticated endpoint independently:

1. A and B can create/open a mutual-follow conversation, send text, upload an image and view it on both desktop and mobile. Test a legacy image and a new image, lightbox, realtime refresh, deletion, reporting, and existing messages. C cannot read message rows or join the conversation. Review membership write policies in step 3; never test unauthorized writes against real conversations.
2. The browser image element uses `blob:`; authenticated download requests return 200 for A/B, not a `/public/` request. New signed-link requests should be denied. Use devtools Network to inspect the status without sharing Authorization headers or cookies.
3. Storage listing for known nonempty prefixes returns no objects or denial for anonymous and ordinary signed-in users. An empty response for an empty bucket alone is not evidence of enforcement.
4. Test both private and public creator/gallery layouts, existing images, profile styles, artwork uploads/replacements/deletion, world/editor previews, comics and literature. Do not change the 11 remaining bucket visibility flags.
5. Void Architect (MFA) sees the Content Defense status with five guards installed, signing restricted and storage listing guard installed; regular creators and moderators cannot retrieve the RPC. Chat must still say Public until cutover. Preserve Aegis 1.0 tests, guest restrictions and Vercel origin protection.

### Optional live-check script (local only)

Get the canonical stored public URL for a disposable attachment from your own test conversation (e.g. Supabase dashboard Storage, Copy URL while bucket is public). Do not share it publicly. Run the script with the disposable URL:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\aegis11-live-check.ps1 -AttachmentUrl "YOUR_DISPOSABLE_ATTACHMENT_URL" -Role anonymous
```

For participant and outsider tests use `-Role participant` or `-Role outsider`. The script prompts securely for that test account's current JWT; use your own local browser devtools session, never send the token to ChatGPT. To obtain it in the authenticated preview chat page console (only your own session), run:

```js
const {supabase} = await import('/supabaseClient.js?v=20260818');
const {data} = await supabase.auth.getSession();
copy(data.session.access_token);
```

Paste locally into the masked PowerShell prompt, then clear the clipboard. Do not save this command output or token in Git. The script outputs status codes and listing counts only, not image bytes, paths, token or signed URLs. On browsers where `copy` is unavailable use local devtools without sending the value anywhere. After private cutover append `-ExpectPrivate`. A failing or ambiguous response is a blocker, not a reason to make chat public again. HTTP 400 can mask missing/denied objects, so confirm A and B can retrieve the exact same test attachment.

## 6. Merge website code, then separately cut over chat storage

After preview tests pass and membership policies are reviewed, merge website code only:

```powershell
git switch main
git pull --ff-only origin main
git merge --no-ff --no-edit preview/aegis-v1-1-content-defense
git push origin main
```

Verify Vercel Ready on production and confirm the new chat reader works on `nullverse.dev`. Check that stale clients are refreshed. **Do not flip the bucket while the old production reader is still active.**

In Supabase Dashboard > Storage > `chat-images` > Settings (or Edit bucket), disable Public bucket and save. Use the Storage management API/dashboard rather than editing Storage metadata by SQL. Do NOT delete, move, or re-upload any files. Do NOT toggle any other bucket.

Re-run the exact same disposable attachment tests with `-ExpectPrivate`, anonymous, A, B, and C. Direct public URLs must fail (400/401/403/404), authenticated reads must work only for A/B. Signed-link creation must be denied. Recheck historical public links from a clean session; previous browser/CDN caches or copies may persist. Investigate/purge supported caches if public reads still succeed; do not claim full privacy until verified. A screenshot or already downloaded copy cannot be recalled. Verify Aegis dashboard shows private and installed policies. Inspect deletion/reporting/account removal compatibility.

## 7. Recovery

- If a migration fails, stop; the transaction should roll back. Send the error text, no secrets.
- If the site regression appears before private cutover, revert the website commit/merge using Git and, if necessary, use `scripts/aegis11-rollback-policies.sql` after reviewing the effect. This drops only the added policies/functions. The migration history remains recorded; a corrective new migration is required before reapplying.
- After chat is private, **do not restore the old public chat reader or make the bucket public as routine rollback**. Keep the new authenticated reader and fix forward. Removing RLS guards from a private bucket can broaden old permissive policies. If needed, temporarily disable chat attachments while keeping the private bucket private. Backups are for disaster recovery, not routine rollback.
- Aegis 1.0 Cloudflare routes, Worker version, Durable Objects, secret variables, and Vercel firewall were not changed by this patch.

## 8. Stage B: public artwork and Data API

The remaining work is a per-asset permission-aware migration: inventory every reference (including JSON layouts and drafts), distinguish public/owner/follower/age/moderation access, implement authorized display delivery through the rate-limited domain without exposing a general-purpose service-role proxy, and test each bucket independently. Secure full-quality original storage only where actual originals exist; current optimized display uploads are not interchangeable with original artist files. Private originals cannot be read through public display routes. Existing files and permission behavior must survive migration. Review the live Data API grants, views, RPC permissions and RLS before introducing read restrictions. Do not lower access controls to accommodate a proxy. Public art can always be copied by a determined viewer, so no claims of AI-proof images.

## Local verification recorded for this ZIP

- 13 new Node tests covering attachment reference validation, authenticated fetch, no public fallback, raster validation, and oversized response rejection.
- 12 existing Worker tests passed unchanged.
- `node --check` for admin script and extracted chat module; complete ZIP integrity check.
- SQL migration reviewed statically only. No hosted database, real Supabase session, Cloudflare runtime, PowerShell environment, or browser end-to-end test was available in the build environment. The preflight and live tests above are required.

References: https://supabase.com/docs/guides/storage/security/access-control ; https://supabase.com/docs/guides/storage/schema/helper-functions ; https://supabase.com/docs/guides/storage/buckets/fundamentals .
