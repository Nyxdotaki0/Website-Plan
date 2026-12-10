# Nullverse transactional email integration — December 9, 2026

This patch is additive. Existing website HTML, CSS, JS, logos, AEGIS, auth redirects, staff permissions, and moderation/support workflows are unchanged. It adds a private database outbox and Resend worker plus hosted Supabase Auth templates. It does not require a Vercel deployment to activate email, though the files should be committed to Git. **Do not run deploy-phase-c.ps1 for this patch**; it rewrites public Turnstile config and rotates unrelated deletion cron credentials.

## 1. Resend and Auth (dashboard)
- Verified sending domain: `mail.nullverse.dev`. Leave open/click tracking off (especially auth links); leave existing TLS settings unchanged. No new domain purchase. Verify DMARC separately in Cloudflare without replacing existing records. No change to site DNS needed.
- Create two **sending-only** Resend API keys restricted to this domain: `Nullverse Auth Production` and `Nullverse System Production`. Do not share them or commit them.
- Supabase > Authentication > Emails > SMTP Settings (or Auth > Configuration > SMTP): enable custom SMTP. Sender `accounts@mail.nullverse.dev`, name `Nullverse`, host `smtp.resend.com`, port `465`, user `resend`, password = Auth key, resend interval 60 seconds. If 465 is not supported by the dashboard, use 587/STARTTLS. Save.
- Preserve existing Auth Site URL and allowed redirect URLs. Source signup redirects to `profile-setup.html`, recovery to `reset-password.html`; confirm production URLs are allowed and beta gate does not block recovery. Confirm email verification remains enabled; do not disable the beta gate or change login behavior here.
- Auth > Email Templates: paste each corresponding `.html` file in `supabase/templates/nullverse/` into its matching template and use the subject in `SUBJECTS.txt`. Keep `{{ .ConfirmationURL }}` and `{{ .Token }}` intact. Enable password/email change and MFA security notices if available. Do not replace existing customized templates without copying them first. Templates are not automatically uploaded by git or Edge Function deployment.
- Send a verification and password reset to a controlled email before proceeding. Keep current rate limits until spam controls tested; default custom SMTP email rate may be 30/hour. Upgrade Resend capacity before public launch if expected traffic warrants it.

## 2. Backend deploy (PowerShell, existing repository root)
Extract the patch into the **existing** project, not a fresh Git repo. Back up your working tree and database first. Confirm the linked project is correct. Check pending migrations: if unexpected older migrations appear, stop and reconcile them rather than using --include-all or repairing history blindly.

```powershell
npx --yes supabase@latest link --project-ref baaygzddafopihtxyyjq
npx --yes supabase@latest db push --dry-run
npx --yes supabase@latest db push
```

Apply the migration first, then redeploy these three functions immediately. Do not exercise support/deletion during the short transition (older functions send directly and could duplicate a queued notice if Resend secrets already exist). No other functions need deployment.

```powershell
npx --yes supabase@latest functions deploy notification-email --project-ref baaygzddafopihtxyyjq --no-verify-jwt
npx --yes supabase@latest functions deploy submit-support-ticket --project-ref baaygzddafopihtxyyjq --no-verify-jwt
npx --yes supabase@latest functions deploy purge-deleted-accounts --project-ref baaygzddafopihtxyyjq --no-verify-jwt
```

If any command fails, stop; do not activate cron until all succeed. These are backend changes to the linked project, even from a Git preview branch. A Git preview does not isolate production Supabase. Use a separate Supabase staging project if available; adjust the hardcoded project URL in the cron SQL for staging. Do not run against production without reviewing the migration and having a backup.

In Supabase > Edge Functions > Secrets add `RESEND_API_KEY` = System key (not Auth key). Generate a random secret locally (PowerShell):

```powershell
$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
$cronSecret = -join ($bytes | ForEach-Object { $_.ToString('x2') })
$cronSecret | Set-Clipboard
```

Paste this value into Edge Function secret `NULLVERSE_EMAIL_CRON_SECRET`. In the same Supabase project's Vault (Database > Vault or Integrations > Vault), create `nullverse_email_cron_secret` with exactly the same value. Clear your clipboard with `Set-Clipboard -Value ' '` after both entries. Do not change `NULLVERSE_DELETION_CRON_SECRET`; that belongs to the existing deletion worker. `NULLVERSE_FROM_EMAIL` is not needed by the new worker; its sender addresses are defined in the shared template module.

Run `scripts/nullverse-email-cron.sql` in the Supabase SQL Editor. It schedules the queue every minute and stores no raw secret in the tracked SQL. The worker processes up to 20 messages per invocation, leases rows atomically, retries transient failures with a bounded backoff and uses a stable Resend idempotency key. No browser can read or enqueue directly. Failed rows are visible via the verification SQL; accepted rows have recipient/content scrubbed. Terminal records expire after 30 days. Long outages can exhaust the bounded retry window; inspect Resend before deciding whether to re-send. Held completion records are released only when deletion cleanup completes; unresolved deletion jobs require existing operational review. Avoid changing templates while jobs are in retry (provider idempotency requires identical payloads). No delivery webhook or new admin UI is included: `accepted` means Resend accepted the API request, **not** confirmed inbox delivery. Use Resend's Emails page for delivery/bounce details.

## 3. Verify
Run `scripts/nullverse-email-verify.sql` after cron is active. Confirm RLS true, public access false, active cron, recent successful runs. Test using owned accounts only:
1. New signup, verification redirects to profile setup; forgot password redirects to the existing reset page. Test old/new email confirmation and password change notice. Check AEGIS and beta gate redirects, especially email clients with link scanners.
2. From staff MFA session, restrict/suspend a test creator temporarily, ban a test creator, and restore. Confirm existing screens remain intact, expected email reason/expiry and working support reply. A timed suspension is the existing timeout mechanism; automatic restoration email is triggered when existing account refresh restores status (not a new timeout scheduler).
3. Submit a support ticket, mark under review, waiting on user, resolved and closed; verify generic status notice. Staff notes and user message content are deliberately omitted. Reply-to is `nullverse.business@gmail.com`; authenticated tickets use verified account email, guests use submitted address. This does not add an inbound support mailbox or automatic ticket replies.
4. Review a test report, approve/reject test content appeal, and test existing content moderation notices. No reporter identity, chat evidence or appeal/staff notes are included. Account status reason is already user-visible in existing moderation screens. No new warning action is created because the current admin UI has no distinct warning action.
5. Schedule and cancel account deletion for a test account. Do not shorten production grace period to test final deletion; test completion on staging. Completion email is held until deletion job completes. No retroactive bulk mailing is performed.
6. Check email delivery in Resend Emails (accepted vs delivered/bounced), mobile rendering, link validity, and duplicate prevention. Confirm secretless POST to worker returns 401. Use the SQL verification summary for pending/failed messages. Check Postgres warnings for `Nullverse email ... enqueue failed` (triggers intentionally preserve existing actions if queue insert fails). A queue failure is not proof an email was sent.

## 4. Pre-launch issues outside this patch
The uploaded `nullverse-config.js` has a blank Turnstile site key and login code does not submit a CAPTCHA token. Do not simply turn on Supabase Auth CAPTCHA without wiring tokens first: signups can break. Existing support function permits requests without CAPTCHA if secret absent; guest support acknowledgement can be abused. Configure/test support and Auth anti-abuse before opening registration; monitor rate limits and Resend usage. Review the privacy policy for transactional provider processing and retained failed/held queue data. Confirm logo URL is publicly accessible to email clients through AEGIS (remote images may be blocked; alt text works). No UI redesign, payment/marketing notifications, mailbox provisioning, automatic staff-note emails, or actual remote deployment is included.

## 5. Git / rollback
Use a preview branch if desired; no change is visible on Vercel. Commit only files in the patch. If you need to pause delivery, in SQL Editor run:
```sql
select cron.unschedule(jobid) from cron.job where jobname='nullverse-transactional-email';
```
Queued events remain. Do not drop the outbox or replay failed notices blindly. Restore Auth SMTP/templates separately only if necessary; restoring default SMTP can block public users. If rolling back the old support/deletion function code, disable the corresponding queue triggers first to avoid duplicate direct sends. Re-enable only after deploying the queue-based functions again.

## Tests run locally
`node --test tests/*.test.mjs` passed (109 tests including 6 new email tests). SQL and Deno runtime require validation against staging/hosted Supabase; no live emails sent and no production deployment performed here.
