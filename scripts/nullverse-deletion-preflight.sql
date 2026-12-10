-- Read-only. Run before any backend deployment. No user IDs, emails, cron commands or secrets.
select count(*) filter (where p.account_deletion_scheduled_for<=now()) as profiles_due,
       count(*) filter (where p.account_deletion_scheduled_for>now()) as profiles_in_grace
from public.profiles p;
select count(*) filter (where d.status in ('queued','retry','processing','failed')) as outstanding_jobs,
       count(*) filter (where d.status='processing') as processing_jobs,
       count(*) filter (where d.status='completed') as completed_jobs
from public.account_deletion_jobs d;
select exists(select 1 from pg_constraint c where c.conrelid='public.account_deletion_jobs'::regclass and c.conname='account_deletion_jobs_user_id_key' and c.contype='u') as expected_unique_constraint,
       has_function_privilege('authenticated','public.claim_due_account_deletion()','EXECUTE') as user_can_claim,
       has_function_privilege('anon','public.claim_due_account_deletion()','EXECUTE') as anon_can_claim;
select jobid,jobname,schedule,active from cron.job where jobname in ('nullverse-account-deletion-worker','nullverse-transactional-email') order by jobname;
select d.status,count(*) as total from public.account_deletion_jobs d group by d.status order by d.status;
select state,count(*) as total from public.nullverse_email_outbox where kind='deletion_completed' group by state;
