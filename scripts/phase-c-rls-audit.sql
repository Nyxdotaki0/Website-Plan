-- Run in Supabase SQL Editor after Phase C.
-- Any user-facing table with rls_enabled = false needs a deliberate review.
select
  n.nspname as schema_name,
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as force_rls,
  count(p.polname) as policy_count
from pg_class c
join pg_namespace n on n.oid=c.relnamespace
left join pg_policy p on p.polrelid=c.oid
where c.relkind='r'
  and n.nspname in ('public','storage')
group by n.nspname,c.relname,c.relrowsecurity,c.relforcerowsecurity
order by n.nspname,c.relrowsecurity,c.relname;

-- Browser-facing grants worth reviewing.
select table_schema,table_name,grantee,string_agg(privilege_type,', ' order by privilege_type) privileges
from information_schema.role_table_grants
where table_schema in ('public','storage') and grantee in ('anon','authenticated')
group by table_schema,table_name,grantee
order by table_schema,table_name,grantee;
