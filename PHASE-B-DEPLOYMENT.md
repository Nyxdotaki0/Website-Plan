# Nullverse Phase B deployment notes

Policy version: `2026-09-07-beta-1`

## Required before deploying the updated frontend

1. Back up the Supabase project and test this migration in a non-production project if possible.
2. Run `phase-b-supabase.sql` in the Supabase SQL Editor.
3. Confirm the `report-evidence` and `support-evidence` buckets are **private**.
4. Deploy the `supabase/functions/purge-deleted-accounts` Edge Function using the service-role secret only on the server. Give it a strong `NULLVERSE_DELETION_CRON_SECRET`, then schedule one trusted POST per day. Never expose the service-role key in the website.
5. Verify legacy foreign keys use an intentional `ON DELETE CASCADE` or `ON DELETE SET NULL`. The deletion worker fails closed if a legacy foreign key blocks a hard delete; do not change that to destructive client-side deletion.
6. Add rate limiting / abuse protection to anonymous Contact evidence uploads before opening Nullverse publicly.

## Legal/business launch items that code cannot invent

Before commercial/public launch, fill in the actual Nullverse legal entity, mailing/registered-agent address, operational support/privacy/security contact destination, and registered DMCA agent. Choose the final payment processor / merchant-of-record structure before enabling integrated commissions or subscriptions. Obtain legal review of the minor, adult-content, commerce, advertising, privacy, DMCA, and Texas-specific sections.

## Verification checklist

- New signup requires 13+ confirmation and current Terms/Privacy acknowledgement.
- Existing signed-in users without the current policy version see the re-acceptance gate.
- Under-18 accounts can choose Safe or Balanced; Open is unavailable.
- Under-18 accounts cannot open Mature/Adult content.
- Guest Mode remains Balanced; Mature/Adult reveals require the separate 18+ confirmation.
- Report evidence uploads to a private bucket and staff can open only short-lived signed URLs.
- Deleting a DM hard-deletes its message row; attached chat image cleanup is attempted as part of deletion.
- Account Settings can schedule deletion for 30 days; signing back in can cancel it.
- Contact tickets receive a unique reference number and private evidence paths.
- Legal/trust footer appears across the site.
