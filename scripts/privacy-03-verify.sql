-- Read-only checks, same database as 01 and 02. No user records returned.
-- All rows should show pass = true. This checks the configured database roles,
-- not external API routing or the content of unrelated routines.
with roles(role_name) as (values ('anon'),('authenticated')),
checks as (
 select role_name || ' raw private columns denied' as check_name, not exists(
   select 1 from pg_attribute a where a.attrelid='public.profiles'::regclass
   and a.attnum>0 and not a.attisdropped
   and a.attname in ('birth_date','age_role','age_verified','age_assurance_method','phone',
     'account_deletion_requested_at','account_deletion_scheduled_for','moderation_reason',
     'moderation_note','moderation_expires_at','content_experience','blocked_content_warnings','location')
   and has_column_privilege(role_name,'public.profiles',a.attname,'SELECT')) as pass from roles
 union all select role_name || ' deletion queue denied',
 not has_any_column_privilege(role_name,'public.account_deletion_queue','SELECT') from roles
 union all select role_name || ' protected writes denied', not exists (
 select 1 from pg_attribute a where a.attrelid='public.profiles'::regclass and a.attnum>0 and not a.attisdropped
 and a.attname in ('role','role_name','birth_date','account_status','moderation_note','age_role','verified_artist',
 'account_deletion_requested_at','account_deletion_scheduled_for')
 and has_column_privilege(role_name,'public.profiles',a.attname,'UPDATE')) from roles
 union all select 'anonymous owner/staff views denied',
 not has_any_column_privilege('anon','public.nv_my_profile','SELECT')
 and not has_any_column_privilege('anon','public.nv_staff_profiles','SELECT')
 union all select 'public projection excludes private fields',not exists(
 select 1 from information_schema.columns where table_schema='public'
 and table_name in ('nv_creator_cards','public_creator_profiles')
 and column_name in ('phone','birth_date','age_role','moderation_note','moderation_reason','location',
 'account_deletion_scheduled_for','account_deletion_requested_at','age_verified','blocked_content_warnings'))
 union all select 'owner guard enabled',exists(select from pg_policies where schemaname='public'
 and tablename='profiles' and policyname='nv_profiles_own_only' and permissive='RESTRICTIVE')
 union all select 'staff helper uses definer rights',coalesce((select prosecdef from pg_proc where oid=to_regprocedure('public.is_nullverse_staff_aal2(uuid)')),false)
)
select * from checks order by pass,check_name;
