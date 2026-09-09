# Nullverse Phase C — Deployment

This package is a drop-in frontend replacement **plus** Supabase database/Edge Function hardening. Deploy the backend before pushing the frontend because the hardened frontend expects the new RPCs/functions.

## 1. Preserve Git, replace site files

Extract this ZIP over the existing Nullverse working folder. The ZIP intentionally does not include `.git`, `.vs`, `node_modules`, or secrets.

## 2. Apply/deploy Phase C

From PowerShell in the project root:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\deploy-phase-c.ps1
```

The script links the existing Supabase project, applies pending migrations, asks for Cloudflare Turnstile keys, generates a private account-deletion scheduler secret, deploys four Edge Functions, and creates a local cron SQL file.

Then run the generated `phase-c-local-secrets.sql` once in Supabase SQL Editor and delete that file afterward.

If `phase-b-supabase.sql` was previously applied manually instead of through Supabase migrations, `db push` may not know that history. In that case, run `phase-c-supabase.sql` directly in Supabase SQL Editor instead of forcing migration history.

## 3. Cloudflare Turnstile

Create a Turnstile widget for the Nullverse production domain and any preview domain you actually use. The public site key is written to `nullverse-config.js`; the secret is stored only as an Edge Function secret.

Do not place the Turnstile secret in HTML/JS/GitHub.

## 4. Production email

The included Edge Functions can use Resend for support/deletion transactional messages when `RESEND_API_KEY` and `NULLVERSE_FROM_EMAIL` are configured.

Separately configure **Supabase Auth -> SMTP Settings -> Custom SMTP** so signup, password-reset and email-change messages no longer rely on the test mailer. Verify your sending domain and configure SPF, DKIM and DMARC with the mail provider.

## 5. MFA

Moderators and Void Architects are redirected to `mfa.html` until a TOTP factor is verified and the current session has `aal2`. Test at least one moderator and one Void Architect account before inviting testers.

## 6. RLS audit

Run `scripts/phase-c-rls-audit.sql`. Phase C hardens sensitive fields and staff mutations but intentionally does not invent missing historical RLS policies for legacy content tables whose schema migrations were not in the supplied project.

Resolve every `RLS DISABLED` result before a broad public launch.

## 7. Client error logging

`nullverse-observability.js` is loaded on every HTML page but only submits errors for signed-in users. Payloads are truncated/scrubbed, rate-limited, and stored in `client_error_logs`; browser clients cannot insert directly. Staff reads require AAL2. Edge Function console logs remain available in Supabase as well.

## 8. Backups

Read `BACKUP-RESTORE.md`. Database backups and uploaded-file backups are separate. Configure the Supabase S3 endpoint/rclone and run the provided backup script. Perform a restore drill before launch.

## 9. Regression tests

```powershell
npm install
npx playwright install
npm test
```

To test production/preview instead of the local static server:

```powershell
$env:NULLVERSE_TEST_BASE_URL="https://your-preview-domain.example"
npm test
```

Optional authenticated smoke tests use `NULLVERSE_TEST_EMAIL` and `NULLVERSE_TEST_PASSWORD`.

## 10. Push

After backend setup and tests pass:

```powershell
git add -A
git commit -m "Finish Phase C security hardening"
git push origin main
```
