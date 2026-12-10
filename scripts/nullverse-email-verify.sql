-- Read-only operational checks, intended for Supabase SQL Editor (no recipients or secrets).
select event_object_table,trigger_name,event_manipulation from information_schema.triggers where trigger_name like 'nv_email_%' order by 1,2,3;
select c.relrowsecurity as rls_enabled,has_table_privilege('anon','public.nullverse_email_outbox','SELECT') as anon_read,has_table_privilege('authenticated','public.nullverse_email_outbox','SELECT') as user_read,has_function_privilege('authenticated','public.nv_email_claim()','EXECUTE') as user_claim from pg_class c where c.oid='public.nullverse_email_outbox'::regclass;
select kind,state,count(*) as total,min(created_at) as oldest,max(last_error) as sample_error from public.nullverse_email_outbox group by kind,state order by kind,state;
select jobname,active,schedule from cron.job where jobname='nullverse-transactional-email';
select status,start_time,end_time from cron.job_run_details where jobid in (select jobid from cron.job where jobname='nullverse-transactional-email') order by start_time desc limit 10;
-- HTTP result, not just cron SQL status. No response body or headers returned.
select id,status_code,timed_out,created from net._http_response order by created desc limit 10;
