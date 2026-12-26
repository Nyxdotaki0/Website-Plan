-- Separate read-only review. These names are inventory, not confirmed leaks.
-- Review any API-executable legacy function or additional view touching profile data.
select 'function' as kind, p.oid::regprocedure::text as object_name,
 p.prosecdef as owner_rights,has_function_privilege('anon',p.oid,'execute') as anon_access,
 has_function_privilege('authenticated',p.oid,'execute') as member_access
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.prokind='f' and
 (p.prosrc ~* 'profiles|birth_date|account_deletion|moderation_note|age_role|phone'
 or p.prorettype='public.profiles'::regtype)
and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute'))
union all
select 'view',c.relname::text,not coalesce('security_invoker=true'=any(c.reloptions),false),
 has_any_column_privilege('anon',c.oid,'SELECT'),has_any_column_privilege('authenticated',c.oid,'SELECT')
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relkind in ('v','m')
 and pg_get_viewdef(c.oid) ~* 'profiles|birth_date|account_deletion|moderation_note|age_role|phone'
order by 1,2;
