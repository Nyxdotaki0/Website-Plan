# Nullverse Phase C Security Audit

## Security boundary introduced by Phase C

- Browser users cannot directly create `profiles` rows or alter role, moderation, age-assurance, or deletion-state fields.
- Profile setup/age refresh/deletion scheduling use server-authoritative RPCs.
- Staff write operations in the moderation console go through locked-down `staff_change_user_role` / `staff_moderate_user` RPCs and require an active staff account plus MFA assurance level `aal2`.
- Staff direct writes to moderation/content tables are also blocked at AAL1 by a database trigger.
- Anonymous support submission goes through Cloudflare Turnstile + a rate-limited Edge Function rather than direct table/Storage writes.
- Report/message/comment/question/appeal inserts have database-boundary user quotas in addition to normal RLS.
- Security events are append-only to browser clients in `security_audit_log`.
- Account deletion is performed by a privileged scheduled worker after the 30-day grace period, with a retryable Storage cleanup ledger.

## Legacy RLS review

The source ZIP does not contain the historical migrations that created every old Nullverse content table/policy. Because guessing those policies can either expose private content or brick the editors, Phase C does **not** blindly rewrite them.

Run `scripts/phase-c-rls-audit.sql` against production. Every user-facing table in `public` must have RLS enabled. Then manually verify its policies enforce the intended owner/public/staff rules. Especially review:

- `profiles`
- `worlds`, world sections/layout tables and world social tables
- literature/comic tables
- creator gallery tables/folders/layouts
- `messages`, `conversations`, membership tables
- `notifications`, `follows`, `user_blocks`
- `reports`, `moderation_appeals`, `moderation_logs`
- `role_permissions`, beta access tables
- all Storage bucket policies

## Staff test that must pass

1. Staff signs in with password only (`aal1`).
2. `admin.html` redirects to MFA.
3. A forged REST update of a protected profile field is rejected.
4. Staff completes TOTP; session becomes `aal2`.
5. Authorized moderation action succeeds and creates audit data.
6. Creator account cannot call the staff RPCs even with a valid ordinary session.
