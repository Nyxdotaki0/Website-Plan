-- Read-only production catalog audit. Executes no migrations or policy changes.
-- Results are sensitive configuration metadata; share only with trusted maintainers.
begin transaction read only;
-- Grant + RLS coverage (including inherited grants and partitioned tables).
select n.nspname as schema_name,c.relname as table_name,c.relrowsecurity as rls,
       c.relforcerowsecurity as force_rls,
       has_table_privilege('anon',c.oid,'SELECT') as anon_read,
       has_table_privilege('authenticated',c.oid,'SELECT') as authenticated_read,
       has_table_privilege('anon',c.oid,'INSERT,UPDATE,DELETE') as anon_any_write,
       has_table_privilege('authenticated',c.oid,'INSERT,UPDATE,DELETE') as authenticated_any_write,
       (select count(*) from pg_policy p where p.polrelid=c.oid) as policies
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname in ('public','storage') and c.relkind in ('r','p')
order by c.relrowsecurity,n.nspname,c.relname;

-- Views/materialized views: check owner rights and security_invoker before granting.
select n.nspname,c.relname,c.relkind,c.reloptions,
       has_table_privilege('anon',c.oid,'SELECT') as anon_read,
       has_table_privilege('authenticated',c.oid,'SELECT') as authenticated_read
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname in ('public','storage') and c.relkind in ('v','m')
order by 1,2;

-- Security-definer RPCs accessible to browser roles. Review purpose, authorization,
-- search_path and least privilege; do NOT mechanically revoke all these grants.
select n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) as args,
       p.proconfig,
       has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
       has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname in ('public','storage','graphql_public') and p.prosecdef
and (has_function_privilege('anon',p.oid,'EXECUTE')
     or has_function_privilege('authenticated',p.oid,'EXECUTE'))
order by 1,2,3;

-- Full policy definitions (not row contents). Review permissive OR combinations.
select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
from pg_policies where schemaname in ('public','storage','realtime')
order by 1,2,3;

-- Realtime publication: sensitive published tables must still enforce RLS.
select pubname,schemaname,tablename from pg_publication_tables
where schemaname in ('public','storage','realtime') order by 1,2,3;

-- GraphQL schema grants and public storage exposure; no private URLs returned.
select nspname,has_schema_privilege('anon',oid,'USAGE') as anon_usage,
       has_schema_privilege('authenticated',oid,'USAGE') as authenticated_usage
from pg_namespace where nspname in ('public','graphql','graphql_public','storage','realtime');
select b.id,b.public,b.file_size_limit,b.allowed_mime_types,
       (select count(*) from storage.objects o where o.bucket_id=b.id) as objects
from storage.buckets b order by b.public desc,b.id;
-- Verify hook is configured without returning any secret or function body.
select setdatabase,setrole,
       exists(select 1 from unnest(setconfig) as cfg where cfg like 'pgrst.db_pre_request=%') as has_pre_request
from pg_db_role_setting
where exists(select 1 from unnest(setconfig) as cfg where cfg like 'pgrst.db_pre_request=%');
rollback;
