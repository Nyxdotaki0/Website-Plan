-- Read-only. Run in Supabase SQL Editor; do not publish the results.
select id, public, file_size_limit, allowed_mime_types from storage.buckets order by id;
select bucket_id, count(*) as object_count from storage.objects group by bucket_id order by bucket_id;
select schemaname,tablename,policyname,roles,cmd,qual,with_check from pg_policies where schemaname in ('public','storage') order by schemaname,tablename,policyname;
select n.nspname,c.relname,c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') order by c.relname;
select grantee,table_name,privilege_type from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated') order by table_name,grantee,privilege_type;
-- Optional housekeeping (not automatically executed): delete from public.aegis_hourly_events where hour_start < now()-interval '90 days';
