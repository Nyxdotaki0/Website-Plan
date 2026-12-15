-- Read-only. No customer rows, secrets, or changes.
select c.relname as table_name, c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as force_rls, pg_get_userbyid(c.relowner) as owner
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname='user_entitlements';

select r.rolname, r.rolbypassrls,
       has_table_privilege(r.oid,'public.user_entitlements','SELECT') as table_select,
       has_any_column_privilege(r.oid,'public.user_entitlements','SELECT') as any_column_select,
       has_any_column_privilege(r.oid,'public.user_entitlements','INSERT') as any_column_insert,
       has_any_column_privilege(r.oid,'public.user_entitlements','UPDATE') as any_column_update,
       has_table_privilege(r.oid,'public.user_entitlements','DELETE') as can_delete,
       has_table_privilege(r.oid,'public.user_entitlements','TRUNCATE') as can_truncate
from pg_roles r where r.rolname in ('anon','authenticated','service_role') order by r.rolname;

select pg_get_userbyid(p.proowner) as function_owner, p.prosecdef as security_definer,
       p.proacl as function_acl
from pg_proc p where p.oid='public.nv_has_premium(uuid)'::regprocedure;
