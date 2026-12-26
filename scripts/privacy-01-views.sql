-- Run under the trusted postgres owner. No user data is rewritten.
begin;
set local lock_timeout = '5s';
set local search_path = pg_catalog;
do $$ begin
 if current_user <> 'postgres' then raise exception 'Use Supabase SQL Editor as postgres'; end if;
 if not exists(select 1 from pg_class where oid='public.profiles'::regclass and relrowsecurity) then
   raise exception 'profiles RLS must be enabled'; end if;
end $$;
-- Deliberately owner-rights, read-only projections. Never use SELECT p.*.
-- Visibility gates must be inside each view. Browser roles get SELECT only.
create or replace view public.nv_creator_cards
with (security_barrier=true, security_invoker=false) as
select p.id,
       p.username,
       p.display_name,
       p.bio,
       p.creator_type,
       p.created_at,
       p.avatar_url,
       p.website,
       p.banner_url,
       p.profile_color,
       p.profile_badge,
       p.role,
       p.role_name,
       p.profile_status,
       p.profile_quote,
       p.profile_theme,
       p.profile_layout,
       p.profile_background_mode,
       p.profile_background_color,
       p.profile_background_gradient,
       p.profile_background_image_url,
       p.profile_pinned_title,
       p.profile_pinned_body,
       p.profile_show_stats,
       p.profile_show_social,
       p.profile_show_worlds,
       p.profile_show_gallery,
       p.profile_show_literature,
       p.profile_show_comics,
       p.profile_layout_mode,
       p.profile_custom_layout,
       p.verified_artist,
       p.profile_badges,
       p.active_profile_slot,
       p.profile_visibility,
       p.discoverable,
       case when p.account_status='active' then 'active'::text else 'unavailable'::text end as account_status
from public.profiles p
where p.username is not null and p.username <> ''
 and (p.id=auth.uid() or (
   p.account_status='active'
   and ((p.profile_visibility='public' and p.discoverable is true)
      or (p.profile_visibility in ('public','private') and exists (
       select 1 from public.follows f where f.follower_id=auth.uid() and f.following_id=p.id)))
   and not exists (select 1 from public.user_blocks b
      where (b.blocker_id=auth.uid() and b.blocked_id=p.id)
         or (b.blocked_id=auth.uid() and b.blocker_id=p.id))
 ));
create or replace view public.nv_my_profile
with (security_barrier=true, security_invoker=false) as
select p.id,
       p.username,
       p.display_name,
       p.bio,
       p.creator_type,
       p.created_at,
       p.avatar_url,
       p.website,
       p.banner_url,
       p.profile_color,
       p.profile_badge,
       p.role,
       p.role_name,
       p.profile_status,
       p.profile_quote,
       p.profile_theme,
       p.profile_layout,
       p.profile_background_mode,
       p.profile_background_color,
       p.profile_background_gradient,
       p.profile_background_image_url,
       p.profile_pinned_title,
       p.profile_pinned_body,
       p.profile_show_stats,
       p.profile_show_social,
       p.profile_show_worlds,
       p.profile_show_gallery,
       p.profile_show_literature,
       p.profile_show_comics,
       p.profile_layout_mode,
       p.profile_custom_layout,
       p.verified_artist,
       p.profile_badges,
       p.active_profile_slot,
       p.profile_visibility,
       p.discoverable,
       p.account_status,
       p.location,
       p.moderation_expires_at,
       p.moderation_reason,
       p.profile_completed,
       p.age_role,
       p.hide_sensitive_content,
       p.blocked_content_warnings,
       p.content_experience,
       p.birth_date,
       p.age_verified,
       p.account_deletion_requested_at,
       p.account_deletion_scheduled_for,
       p.age_assurance_method
from public.profiles p where p.id=(select auth.uid());
create or replace view public.nv_staff_profiles
with (security_barrier=true, security_invoker=false) as
select p.id,
       p.username,
       p.display_name,
       p.role,
       p.role_name,
       p.account_status,
       p.moderation_reason,
       p.moderation_expires_at
from public.profiles p
where (select public.is_nullverse_staff_aal2(auth.uid()));
revoke all on public.nv_creator_cards,public.nv_my_profile,public.nv_staff_profiles
 from public, anon, authenticated;
grant select on public.nv_creator_cards to anon,authenticated;
grant select on public.nv_my_profile,public.nv_staff_profiles to authenticated;
create or replace view public.public_creator_profiles
with (security_invoker=true,security_barrier=true) as
 select id,username,display_name,bio,avatar_url from public.nv_creator_cards;
revoke all on public.public_creator_profiles from public,anon,authenticated;
grant select on public.public_creator_profiles to anon,authenticated;
revoke all on public.account_deletion_queue from public,anon,authenticated;
grant select on public.account_deletion_queue to service_role;
notify pgrst, 'reload schema';
commit;
