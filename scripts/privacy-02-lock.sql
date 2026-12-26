-- Apply as soon as possible. Shared database. Old clients may need a refresh.
begin;
set local lock_timeout='5s';
do $$ begin
 if to_regclass('public.nv_my_profile') is null then raise exception 'Apply 01 first'; end if;
end $$;
alter table public.profiles enable row level security;
-- Replace earlier temporary containment without an open interval.
drop policy if exists nv_profile_containment_anon on public.profiles;
drop policy if exists nv_profile_containment_authenticated on public.profiles;
drop policy if exists nv_profiles_own_only on public.profiles;
create policy nv_profiles_own_only on public.profiles as restrictive for select
 to anon,authenticated using (id=(select auth.uid()) and current_user='authenticated');
drop policy if exists nv_profiles_own_allow on public.profiles;
create policy nv_profiles_own_allow on public.profiles for select
 to authenticated using (id=(select auth.uid()));
-- Profile setup uses complete_profile_setup, a trusted security-definer function.
do $$ begin
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.complete_profile_setup(text,text,text,text,date)') and prosecdef)
 then raise exception 'Check profile setup function before revoking browser inserts'; end if;
end $$;
revoke insert on public.profiles from public,anon,authenticated;
-- Ensure no residual per-column insert permissions.
drop policy if exists nv_profile_no_browser_insert on public.profiles;
create policy nv_profile_no_browser_insert on public.profiles as restrictive
 for insert to anon,authenticated with check (false);
-- Limit browser edits to owner-controlled fields, including the settings form.
revoke update on public.profiles from public,anon,authenticated;
do $$ declare a record; begin
 for a in select attname from pg_attribute where attrelid='public.profiles'::regclass and attnum>0 and not attisdropped loop
 execute format('revoke update (%I) on public.profiles from public,anon,authenticated',a.attname);
 end loop;
end $$;
grant update(username,display_name,bio,creator_type,profile_status,profile_quote,website,location,
 avatar_url,banner_url,profile_layout_mode,profile_custom_layout,content_experience,
 blocked_content_warnings,hide_sensitive_content,profile_visibility,discoverable)
 on public.profiles to authenticated;
drop policy if exists nv_profile_owner_edit on public.profiles;
create policy nv_profile_owner_edit on public.profiles as restrictive for update to authenticated
 using (id=(select auth.uid())) with check (id=(select auth.uid()));
-- Prevent raw reads of internal notes and private fields, including future columns.
revoke select on public.profiles from public,anon,authenticated;
do $$ declare a record; begin
 for a in select attname from pg_attribute where attrelid='public.profiles'::regclass and attnum>0 and not attisdropped loop
 execute format('revoke select (%I) on public.profiles from public,anon,authenticated',a.attname);
 end loop;
end $$;
grant select (id,username,display_name,avatar_url,role,role_name,account_status,profile_visibility,discoverable)
 on public.profiles to authenticated;
do $$ begin
 if exists (select 1 from pg_attribute a cross join (values ('anon'),('authenticated')) r(n)
 where a.attrelid='public.profiles'::regclass and a.attnum>0 and not a.attisdropped
 and (n='anon' or a.attname not in ('id','username','display_name','avatar_url','role','role_name','account_status','profile_visibility','discoverable'))
 and has_column_privilege(n,'public.profiles',a.attname,'SELECT'))
 then raise exception 'Unexpected inherited profile privileges. Review grants'; end if;
end $$;
notify pgrst,'reload schema';
commit;
