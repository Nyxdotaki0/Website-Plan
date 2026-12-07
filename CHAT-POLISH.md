# Nullverse — chat attachment cleanup and mobile polish

Focused patch for `preview/chat-message-actions-20261207`. Existing Aegis gateway settings, bucket visibility, edit history behavior, and deleted-message placeholders are unchanged.

## Changes

- Message action menus are moved to the document body while open. The old nested dropdown was subject to the message bubble and workspace backdrop-filter stacking contexts and the chat scroll clipping boundary. The new fixed portal is measured and clamped to the visual viewport; it opens below when space permits, otherwise above. It closes on outside click, Escape, scroll, viewport changes, and timeline refresh. Keyboard users can open it and navigate with arrows/Home/End. On touch, the trigger is 44px and menu rows are at least 48px high. Tapping Edited still pins the ghost in flow and brings it into view when necessary. Mobile edit controls are larger and the edit text area uses 16px type.
- The previous image-deletion alert meant the soft deletion succeeded but physical cleanup was not confirmed. The browser used Storage `.remove()` directly and treated an empty result as failure; a storage error or already-absent object could also cause that warning. The exact live cause has not been identified.
- The new migration queues an exact canonical unshared attachment path in the same transaction as message deletion. A service-only query supplies jobs only for the verified signed-in sender's conversation. The Edge Function uses the Storage API to remove the queued object and verifies that the corresponding Storage metadata row is absent before marking the job complete. An empty successful remove result alone is not sufficient. A failed job stays pending; the chat can retry it using a compact inline notice or on reopening the conversation. No client-provided path or bucket is accepted. Shared canonical references are preserved, and retired paths cannot be referenced by new messages or recreated by ordinary browser uploads. The function processes at most 10 jobs per call, with rate limiting. No new secrets are needed.
- The public chat bucket remains unchanged; cached copies and already-saved files cannot be recalled. The new queue does not retroactively recover the attachment paths cleared by the previous migration's deleted messages. Earlier potentially orphaned objects need a separate reviewed inventory/cleanup; do not mass-delete them. Noncanonical legacy attachment references are outside this cleanup path. No direct SQL deletion of Storage metadata is performed.

## Install on preview

1. Back up the current repository, database and Storage and ensure the previous chat-actions migration is applied. Run in PowerShell from the Website directory:

```powershell
git status -sb
git switch preview/chat-message-actions-20261207
git pull --ff-only origin preview/chat-message-actions-20261207
git switch -c preview/chat-polish-20261207
```

2. Extract the patch ZIP directly into Website. Preserve `.git` and local backup journals. Run:

```powershell
node --test tests/chat-polish.test.mjs tests/chat-message-actions.test.mjs tests/aegis*.test.mjs aegis/worker.test.mjs
git add -- chat.html chat.css supabase/migrations/202612070006_chat_attachment_cleanup.sql supabase/functions/chat-attachment-cleanup scripts/chat-attachment-cleanup-verify.sql tests/chat-polish.test.mjs CHAT-POLISH.md
git diff --cached --stat
git commit -m "Fix chat menu layering and verify attachment cleanup"
git push -u origin preview/chat-polish-20261207
```

3. Apply the database migration first. Preview shares production; use a quiet period, recoverable backups, and stop if unexpected migrations appear:

```powershell
npx supabase db push --remote --dry-run
npx supabase db push --remote
npx supabase functions deploy chat-attachment-cleanup --project-ref baaygzddafopihtxyyjq --no-verify-jwt
Get-Content .\scripts\chat-attachment-cleanup-verify.sql -Raw | Set-Clipboard
```

The only pending migration should be `202612070006_chat_attachment_cleanup.sql`. The Edge Function explicitly verifies the incoming JWT itself before any service operation; `--no-verify-jwt` disables the legacy gateway JWT check, not the function's authentication. The function uses already configured Supabase environment credentials. Paste the verification SQL into a new Supabase SQL Editor query. Expect `queue_rls`, `jobs_service`, `complete_service`, `queue_trigger` true; `queue_anon_read`, `queue_authenticated_read`, `jobs_anon`, `jobs_authenticated`, `complete_authenticated` false; `retirement_guards` 2; `chat_public` unchanged (previously true). Pending/completed counts may vary.

4. Assign `aegis-preview.nullverse.dev` to `preview/chat-polish-20261207` in Vercel and confirm Ready. Hard refresh. Test a newly uploaded disposable image, delete it, verify both users see the placeholder, and rerun the read-only verification query. The completed count should increase by one for a new unshared canonical image. If pending increases instead, use Retry and inspect the Edge Function logs without sharing tokens or private URLs. Check menus on middle/last bubbles, received Report, own Edit/Delete, desktop hover and mobile tap ghost history, mobile keyboard and rotation, refresh, and regular messages. Do not make the bucket private or promote production yet.

## Verification and rollback

91 Node tests passed (82 previous, 9 new), plus HTML inline JavaScript syntax checks. Isolated Chromium layout tests used the actual CSS, message renderer and portal code with synthetic messages at 1280×850, 390×844, 320×568 and 667×375; menu bounding boxes, hit targets and DOM restoration passed. These are not real device or hosted two-account tests. The SQL migration and Edge Function have not been deployed or tested against live Supabase here.

If preview has problems, reassign the preview domain to the previous branch. Keep the queue and tombstones; do not drop the queue or purge legacy Storage objects. If the SQL migration causes any production send/read problems, pause and inspect policies and logs before a reviewed corrective migration. No Cloudflare redeployment or DNS change is required.
