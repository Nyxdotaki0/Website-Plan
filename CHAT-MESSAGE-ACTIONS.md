# Nullverse — chat message actions

This is a focused update based on the Aegis Studio Integration build. It changes `chat.html`, `chat.css`, `messages.html` and adds a migration, a verification query and tests. It does not change the Aegis Worker, Vercel firewall, Edge Functions or storage bucket settings.

## Behavior

- Own messages have Edit and Delete in their existing three-dot menu. Other participants retain Report. No actions are shown on deleted messages.
- Edit opens a prefilled dialog. Text and image captions can be edited; an attachment is not replaced by editing. A new edit is limited to 10,000 characters and no edit time window is imposed. An unchanged save creates no history. The newest active outgoing message retains its existing Sent/Read receipt, with Edited alongside it. Older edited messages and incoming edited messages display Edited on their own.
- Hover Edited on desktop for a faded preview of the immediately previous text above the new bubble (over the top of the current bubble if space is limited). Click/tap to pin it above the current message, and click again or outside to close. Only the most recent previous text is retained, not a complete edit history.
- Delete asks for confirmation, calls a sender-scoped RPC, keeps the original timestamp and timeline position, clears message text, previous version, edit time and attachment reference and displays a neutral dashed placeholder. The inbox displays the same placeholder if it is the latest message, without treating deleted messages as unread.
- The existing authorized image upload/download path remains unchanged. After a successful delete, the client attempts to remove the old canonical attachment if no other live message references it. The chat bucket is still public: failure to remove an old object may leave a known public URL accessible. No promise of removing cached copies, backups or previously submitted moderation report snapshots. Legacy rows already hard-deleted cannot be reconstructed.
- The migration adds a member-only read guard (with existing authorized MFA staff exception), anonymous denial, a sanitized tombstone read policy, an owner RPC for edit/delete, a browser mutation trigger, and a staff-only hard-delete guard. Existing moderation permissions still apply; staff hard deletion and report review need regression testing. No existing messages are rewritten by installation.

## Install on preview

1. From the Website repository, confirm you are on the Studio integration branch and there are no unexpected source changes. Fetch and create a new branch from it. Keep local backup journals and `.git` intact; do not stage `.temp`, `.env` or backup folders.

```powershell
cd "C:\Users\david\OneDrive\Desktop\Website"
git status -sb
git switch preview/aegis-studio-integration-20261207
git pull --ff-only origin preview/aegis-studio-integration-20261207
git switch -c preview/chat-message-actions-20261207
```

2. Extract the patch ZIP directly into Website. Run:

```powershell
node --test tests/chat-message-actions.test.mjs tests/aegis*.test.mjs aegis/worker.test.mjs
git add -- chat.html chat.css messages.html supabase/migrations/202612070005_chat_message_actions.sql scripts/chat-message-actions-verify.sql tests/chat-message-actions.test.mjs CHAT-MESSAGE-ACTIONS.md
git diff --cached --stat
git commit -m "Add secure message editing and deleted placeholders"
git push -u origin preview/chat-message-actions-20261207
```

3. Assign `aegis-preview.nullverse.dev` to the new branch in Vercel, and confirm deployment Ready. Use the custom preview domain, not the blocked direct Vercel URL. Do not promote production yet.
4. Confirm recoverable database and Storage backups. Preview shares the production database: the migration changes live message authorization, and the old production chat client cannot use the new sender actions. Existing send/read paths are intended to remain compatible; do the migration and smoke tests during a quiet period.

```powershell
npx supabase migration list --remote
npx supabase db push --remote --dry-run
```

The only pending migration should be `202612070005_chat_message_actions.sql`. Stop if any other migration is pending or errors occur. If correct, apply:

```powershell
npx supabase db push --remote
Get-Content .\scripts\chat-message-actions-verify.sql -Raw | Set-Clipboard
```

Paste into a **new Supabase SQL Editor query** and run. Expected: `messages_rls`, `edit_authenticated`, `delete_authenticated`, `guard_trigger`, `tombstone_policy` true; `edit_anon`, `delete_anon`, `membership_helper_anon` false; `history_columns` 2; `restrictive_policies` 4; `chat_public` unchanged (previously true).

## Live tests

Use disposable messages from two mutually following beta accounts; changes persist in the shared backend. Check text and image messages, edit and second edit, hover and tap history, unchanged save, delete edited and unedited text, delete disposable image, refresh both accounts and confirm placeholder, inbox and unread counts. Check normal messaging on production. Confirm recipient cannot edit/delete another sender's message, and an unrelated account cannot fetch its text/history. Confirm staff report review and staff removal still work with MFA. Confirm an attachment cleanup failure is reported and not confused with a successful physical deletion. Realtime delivery depends on the existing Supabase publication and channel settings; reload the page if testing event delivery separately.

## Verification limitations / recovery

82 Node tests passed (73 existing, 9 new). The added tests exercise the real render and action functions with synthetic data and mocked RPCs, and check SQL definitions statically. Both modified HTML files' inline scripts passed `node --check`. The local browser navigation was blocked by the environment, and no hosted SQL migration or real account test was performed here. Do not claim hosted RLS or end-to-end success until the live tests pass.

If the preview UI fails, revert the Vercel preview branch to the Studio branch. Do not drop the history columns or delete rows to roll back; this would remove saved edit history or tombstones. If the migration causes production read/send failures, stop further rollout and inspect the new policies and trigger in a reviewed corrective migration. No change to `chat-images` public visibility is part of this patch. Older clients cannot perform the new sender actions until the corresponding frontend is deployed.
