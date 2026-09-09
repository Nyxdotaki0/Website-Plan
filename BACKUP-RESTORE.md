# Nullverse Backup & Restore Runbook

Nullverse has two backup surfaces: PostgreSQL and Supabase Storage. A database backup alone does **not** preserve the actual uploaded images/files.

## Recommended beta schedule

- Keep Supabase automatic database backups enabled on the project plan.
- Run `powershell -ExecutionPolicy Bypass -File scripts/backup-nullverse.ps1` at least weekly for an off-platform logical copy.
- Back up Storage nightly or weekly with rclone/S3, based on how much new art/media is being uploaded.
- Keep backup credentials and backup copies outside the Nullverse repository.
- Perform a restore drill into a non-production Supabase project once a month.

## Configure Storage backup

1. Supabase Dashboard -> Storage -> Configuration -> S3.
2. Enable the S3 protocol and generate an S3 access key/secret.
3. Configure an rclone remote (example name: `nullverse-supabase`) using the endpoint:
   `https://baaygzddafopihtxyyjq.supabase.co/storage/v1/s3`
4. Set `NULLVERSE_RCLONE_REMOTE=nullverse-supabase` in the shell that runs the backup script.
5. Run `scripts/backup-nullverse.ps1`.

Never commit the S3 access/secret keys.

## Restore drill

Use a separate Supabase project. Do not test restores against production.

1. Recreate/apply the project's migrations to the test project.
2. Restore logical data with `psql` using the generated schema/data files as appropriate for the target project.
3. Recreate the required Storage buckets and policies.
4. Copy Storage objects into the test project through its S3 endpoint (rclone is recommended).
5. Verify a real sample: profile, world, literature, comic, creator gallery, comments/messages, and their media.
6. Record the date and any failure in your internal operations notes.

A backup is not considered verified until a restore has succeeded.
