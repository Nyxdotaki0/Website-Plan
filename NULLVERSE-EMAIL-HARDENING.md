# Nullverse Resend integration and Turnstile hardening — December 2026

This is a cumulative overlay: it contains the prior transactional email patch plus the new anti-abuse changes. Extract over your existing repository, not into a fresh folder. No assets, styling, navigation, beta access, or AEGIS logic are replaced. Only login.html, account-settings.html, nullverse-legal.js and the new nullverse-turnstile.js are changed on the frontend. The Turnstile widget is dark, flexible-width and interaction-only. Normal flows retain their original layout; interactive challenges appear when needed. The reset confirmation wording no longer implies an account exists.

## 1. Prepare and preview first (do NOT enable Supabase CAPTCHA yet)

1. In Cloudflare > Turnstile, create a **Managed** widget named `Nullverse Authentication`. Add `nullverse.dev` and the exact hostname of the preview site you will test. Include `www.nullverse.dev` only if used. Do not put a URL scheme or path in the hostname field. Copy the public site key and keep the secret key private. If a widget already exists for Nullverse, reuse it if its hostnames and mode are suitable. Never use Cloudflare test keys for production.
2. Back up your existing project, extract this ZIP over it and edit `nullverse-config.js`: replace the empty value of `turnstileSiteKey` with your **public site key** (never paste the secret into this file). If you already have a real site key, leave it as-is provided it matches the secret. The ZIP intentionally does not overwrite this config. This stage leaves existing auth compatible until backend enforcement is switched on.
3. `git status`; stay on the existing `preview/resend-integration-20261209` branch if already there, otherwise create a new preview branch. Review the diff and stage only patch paths, the public config, and any other changes you actually intend to ship. `node --test tests/*.test.mjs` should pass. Commit and push to your preview branch. Do not commit .env or secrets. Vercel preview access must permit your test session; a Git branch does not isolate the Supabase database.
4. Visit the preview and test login, signup with an approved beta email, password reset, guest architect preview and the deletion password dialog with a dedicated test account. Managed Turnstile may complete silently. On network/challenge failure the action must stop and allow retry. No CAPTCHA token is reused. Ensure the preview's redirect URL is allowed in Supabase if testing emails there. Test normal phone width and dark mode; no live browser or real Cloudflare challenge was tested in this environment.
5. Ship the frontend to production before enabling project-wide CAPTCHA. Old tabs may require a reload. Use a separate Supabase staging project if possible for full end-to-end enforcement tests. On production, keep an authenticated administrator dashboard session available to turn off enforcement in case of a problem.

## 2. Secure authentication and support on the backend

- Supabase Dashboard > Authentication > Attack Protection (or the CAPTCHA setting under Auth configuration): select Cloudflare Turnstile, paste the private widget secret, and enable CAPTCHA. This protects signup, password login and password reset at the server. Test all above flows immediately on production. If sign-in breaks, disable CAPTCHA in the dashboard, investigate and re-enable once fixed. Do not remove the existing email confirmation or beta gates. Keep existing auth rate limits until real tests pass; rate limits and Resend quotas are separate.
- Supabase > Edge Functions > Secrets: set `TURNSTILE_SECRET_KEY` to the same widget secret. This is **not** the Resend API key. Deploy the updated `submit-support-ticket` function only after the production frontend and secret are ready. The new support function rejects requests when the secret is missing or verification fails, uses a 10-second provider timeout, and adds guest limits of 3 submissions per recipient/hour and 20 guest submissions/hour platform-wide (fixed windows), in addition to existing per-IP limits. Verified-account submissions also have an 8/hour recipient limit. The rate-limit key is hashed, not stored as raw email. Limits intentionally trade some availability for preventing mail abuse; adjust after observing real traffic. Guest users can contact the business Gmail directly if support is temporarily unavailable. The support form still allows guests; it does not require a new account. Existing tickets and permissions are unchanged.
- Test direct support submission without a token (must fail), then a normal support ticket with a fresh token. Confirm the existing reference number, emails and admin workflow work. This does not replace spam monitoring or guarantee all abuse is prevented.

## 3. Activate the email backend if not already done

Read `NULLVERSE-EMAIL-DEPLOYMENT.md` for templates, full migration/function/secret/cron setup, and rollback. The old patch instructions for support are superseded by the new frontend-first and secret-first ordering above. Do not redeploy the old support file. If you already applied the email migration, **do not run it again manually**; the included migration is byte-for-byte unchanged. The CLI checks migration history. If the prior migration is not applied, take a database backup and inspect `db push --dry-run`; apply only expected pending migration(s). Avoid testing support/deletion between migration and worker deployments. If the previous email worker is already active, do not rerun cron unnecessarily.

```powershell
npx --yes supabase@latest link --project-ref baaygzddafopihtxyyjq
npx --yes supabase@latest db push --dry-run
# Only when expected migration(s) are listed, and with a backup:
npx --yes supabase@latest db push
# Deploy the following if not already deployed (support must be updated regardless):
npx --yes supabase@latest functions deploy notification-email --project-ref baaygzddafopihtxyyjq --no-verify-jwt
npx --yes supabase@latest functions deploy purge-deleted-accounts --project-ref baaygzddafopihtxyyjq --no-verify-jwt
npx --yes supabase@latest functions deploy submit-support-ticket --project-ref baaygzddafopihtxyyjq --no-verify-jwt
```

Set `RESEND_API_KEY` to the System key and `NULLVERSE_EMAIL_CRON_SECRET` to a random secret in Edge Functions Secrets; create the matching `nullverse_email_cron_secret` in Vault. If already configured, leave them unchanged. Run `scripts/nullverse-email-cron.sql` in SQL Editor only if the job is absent. Run `scripts/nullverse-email-verify.sql` to verify the queue and cron. Keep API keys and cron secrets private. SMTP uses the separate Auth key. Paste the Auth templates from `supabase/templates/nullverse/` if not yet done; they are not deployed by Git. Use the exact Supabase confirmation variables.

## 4. Final live checks

- Verification and password reset emails: Resend dashboard shows delivered, correct branding and working links; confirm password reset actually changes password and login still works.
- Test email change confirmation, password change, MFA and deletion grace period using controlled accounts. The deletion password confirmation is CAPTCHA protected.
- Test ban, timeout, restriction, reinstatement, appeal and ticket notice from the existing admin interfaces with test accounts. Confirm moderation reason and expiry, no staff notes or reporter identities, and one email per event. Test support rate limiting on staging rather than exhausting production quotas.
- `scripts/nullverse-email-verify.sql`: active email cron, successful recent runs, outbox protected from anon/authenticated reads, no growing retry/failed backlog. Resend's accepted status does not prove inbox delivery. Check Resend for delivery/bounce and actual receipt. Existing email templates and worker have no inbound mailbox or webhook; use the Resend dashboard for delivery status.
- Check remaining daily and monthly Resend allowance. Keep free-plan auth and support usage below the combined daily limit; upgrade or adjust controlled limits before public registration. Do not open beta gate yet. Confirm DMARC, privacy disclosures, and actual login/support experience before launch.

Rollback: disable Supabase Auth CAPTCHA before rolling back the frontend to a version without tokens. To rollback support, retain the existing CAPTCHA secret/config and review the previous support version (which could fail open if no secret), or temporarily disable the endpoint and give users the business email. Pause email cron only if there is a delivery issue; do not drop the outbox. No remote changes were made by this patch.

Local validation: 113 Node tests passed, including four new CAPTCHA/anti-abuse checks. They are mock/static tests for the new paths, not live Cloudflare or Supabase tests. No production credentials, site key, or real emails are included.
