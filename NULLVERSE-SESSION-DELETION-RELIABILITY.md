# Nullverse — session and deletion reliability (December 9, 2026)

This small overlay is based on `zap(1).zip` plus the cumulative Resend Launch Hardening ZIP. It does not replace the site, configuration, API keys, styles, HTML, artwork, AEGIS Worker, existing migrations or email templates. Apply over the tested current checkout. No live deployment has been performed. Node tests use mocks and static SQL checks; the migration has not been executed against PostgreSQL or the production schema. Browser wake/sleep and real Auth/Storage cleanup still require tests.

## A. Preview frontend only

1. Confirm Git working tree clean (ignore CLI-generated `supabase/.temp/` changes); switch to main and pull fast-forward only. Create `preview/session-deletion-reliability-20261209` **before** extracting the overlay. If already extracted, do not discard the changes; inspect `git status` and create the branch from the current main. Do not commit keys or generated CLI files.
2. Extract the ZIP into the website root. Run `node --test tests/*.test.mjs` (126 tests passed locally).
3. Stage exactly the included files (see `git add` command in chat). Push preview. Point the existing `aegis-preview.nullverse.dev` at this branch using Vercel, leave production alone. Do not alter Cloudflare security or Supabase settings.
4. Sign in on preview and test the homepage, protected galleries, profiles, uploads (only using a controlled test account and if already permitted), guest preview, log out/in, sleep/wake, offline/online and multiple tabs. For a controlled recovery test in preview only, remove the `__Host-nv-aegis-media` cookie using DevTools Application > Cookies (leave Supabase localStorage intact), then trigger a protected image request or focus the tab. Do not disclose cookie values. The bridge should re-read Supabase's current session, reseal the cookie, and retry failed plain protected IMG elements once. Confirm no repeated failures or fallback to public media. Already-rendered images can stay visible after logout until navigation as with ordinary browser behavior. CSS/background images and picture/srcset candidates are not automatically retried; existing fallback behavior is unchanged. Genuinely invalid sessions still require login. No changes to JWT lifespan, guest rights, server validation, or AEGIS rate limits.
5. If preview looks good, merge into main only after checking `git status`. Verify production and maintain beta gate.

## B. Deletion worker: production preflight first

The old `claim_due_account_deletion()` names output columns `user_id`, `scheduled_for`, `storage_manifest` and also references table columns unqualified (including the ON CONFLICT target). This is a likely cause of the hourly 500 (SQLSTATE 42702); actual live error is not confirmed. Check Edge Functions > purge-deleted-accounts > Logs. Do not share raw secrets, email addresses or user IDs. The old worker also deleted Auth before Storage and ignored lookup errors; Supabase requires removing user-owned Storage objects first. The new worker uses the existing scoped manifest, official Storage API, verifies no objects remain, and then deletes Auth. Completion is checked again in SQL, including the profile, before the existing held completion email can release. Repeated requests keep the original grace deadline; cancellation before the deadline remains unchanged. If a due account has unexpected foreign keys or leftover profile data the worker fails/retries rather than claiming completion. No global cleanup or change to storage policies.

Before doing any deployment, run `scripts/nullverse-deletion-preflight.sql` in the Supabase SQL Editor. Required: `profiles_due=0`, `outstanding_jobs=0`, `processing_jobs=0`, `expected_unique_constraint=true`, `user_can_claim=false`, `anon_can_claim=false`. If not, STOP and review the outstanding cases/permissions rather than activating a repaired worker that could permanently delete overdue accounts. Confirm a recent tested backup (database and any relevant Storage separately; database backups do not contain file bytes). Verify a disposable staging project with the same schema before any production deletion test. Never shorten production grace or force a real user's deletion to test.

Use Supabase Cron dashboard to deactivate **only** `nullverse-account-deletion-worker` temporarily; leave `nullverse-transactional-email` active. Confirm no in-flight invocation and rerun preflight. If there are existing due jobs, do not unpause until reviewed. Deploy the function first, then the additive migration, while the deletion schedule is paused. From the project folder:

```
npx --yes supabase@latest functions deploy purge-deleted-accounts --project-ref baaygzddafopihtxyyjq --no-verify-jwt
npx --yes supabase@latest db push --remote --dry-run
```

Confirm linked production project and **only** `202612090002_nullverse_deletion_reliability.sql` pending. Then:

```
npx --yes supabase@latest db push --remote
```

The function enforces the existing `NULLVERSE_DELETION_CRON_SECRET`; don't change the secret or share it. The migration does not invoke deletion itself. Rerun preflight. If checks are clean and the staging tests have passed, enable the existing deletion job again from Cron dashboard. Check the next hourly invocation at minute 17 in Edge Functions > Invocations. Expected HTTP 200 and log `run_completed`; a SQL cron `succeeded` alone does not establish HTTP success. On failure, record only the sanitized stage and error code. Leave email cron unaffected. If needed pause deletion job again; do not remove the existing job or reset its schedule. Never revert to the known-buggy claim routine to force deletion.

## C. Staging acceptance

Use a separate non-production Supabase instance with synthetic accounts and media. Test a not-yet-due account stays untouched; cancellation works before due; repeated requests keep original date; an empty queue returns success; a due disposable user with private objects and public uploads is cleaned up using Storage API, then Auth/profile are absent; completion email only after cleanup (use a test mailbox); Storage/API failure holds completion and retains retry. Simulate failure and retry using staging only. Do not reuse production secrets in staging.

No Resend configuration changes needed. Existing email cron and queue remain in place. Permanent deletion has not been end-to-end tested against a live database in this package.
