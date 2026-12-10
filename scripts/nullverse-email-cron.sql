-- Run in Supabase SQL Editor AFTER deploying notification-email and setting secrets.
-- First create a Vault secret named nullverse_email_cron_secret with exactly the
-- same random value as the Edge Function secret NULLVERSE_EMAIL_CRON_SECRET.
-- In Supabase Vault UI, do not paste the value in this tracked file.
create extension if not exists pg_cron;
create extension if not exists pg_net;
do $$ begin
 if not exists(select 1 from vault.decrypted_secrets where name='nullverse_email_cron_secret' and length(decrypted_secret)>=32) then
   raise exception 'Create nullverse_email_cron_secret in Vault first';
 end if;
end $$;
select cron.unschedule(jobid) from cron.job where jobname='nullverse-transactional-email';
select cron.schedule('nullverse-transactional-email','* * * * *',$job$
 select net.http_post(
  url := 'https://baaygzddafopihtxyyjq.supabase.co/functions/v1/notification-email',
  headers := jsonb_build_object('Content-Type','application/json','x-nullverse-email-secret',(select decrypted_secret from vault.decrypted_secrets where name='nullverse_email_cron_secret' limit 1)),
  body := '{}'::jsonb,timeout_milliseconds := 55000
 );
 -- Remove terminal email records after 30 days (accepted rows are already scrubbed).
 delete from public.nullverse_email_outbox where state in ('accepted','failed') and finished_at < now()-interval '30 days';
$job$);
