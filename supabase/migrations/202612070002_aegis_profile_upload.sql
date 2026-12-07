-- Profile upload integration. Existing URLs and bucket visibility remain unchanged.
begin;
do $$ begin
 if not exists(select 1 from storage.buckets where id='aegis-artwork-private' and not public) then raise exception 'Private Aegis bucket required'; end if;
 if to_regprocedure('public.aegis_profile_media_access(text,uuid)') is null then raise exception 'Install sitewide staging first'; end if;
end $$;
-- Retain all existing restrictions, add only a strict owner-prefixed profile namespace.
alter policy aegis_artwork_owner_insert_guard on storage.objects with check (
 bucket_id <> 'aegis-artwork-private' or (
 auth.uid() is not null and split_part(name,'/',1)=auth.uid()::text
 and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(profile/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](webp|png|jpg)$'
 and exists(select 1 from public.profiles p where p.id=auth.uid() and p.account_status='active')
 ));
-- Preview route grants only the authenticated owner access to their own private
-- profile bytes, without publishing a profile reference in the shared database.
create function public.aegis_profile_preview_access(p_name text,p_viewer uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(p_viewer is not null
 and p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/profile/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](webp|png|jpg)$'
 and split_part(p_name,'/',1)=p_viewer::text
 and exists(select 1 from public.profiles p where p.id=p_viewer and p.account_status='active')
 and exists(select 1 from storage.buckets b where b.id='aegis-artwork-private' and not b.public),false);
$$;
revoke all on function public.aegis_profile_preview_access(text,uuid) from public,anon,authenticated;
grant execute on function public.aegis_profile_preview_access(text,uuid) to service_role;
-- Published primary media follows the owner/public/accepted-follower rules in
-- the audited helper, but never grants an ordinary route an automatic staff bypass.
create or replace function public.aegis_profile_media_access(p_name text,p_viewer uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/profile/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](webp|png|jpg)$'
 and exists(select 1 from storage.buckets b where b.id='aegis-artwork-private' and not b.public)
 and exists(select 1 from public.profiles p where p.id::text=split_part(p_name,'/',1)
  and p.account_status='active'
  and ('/aegis-media/profile/'||split_part(p_name,'/',1)||'/'||split_part(p_name,'/',3)) in (p.avatar_url,p.banner_url)
  and (p_viewer is null or exists(select 1 from public.profiles v where v.id=p_viewer and v.account_status='active'))
  and (p.id=p_viewer or (
   (p.profile_visibility='public' or (p.profile_visibility='private' and exists(select 1 from public.follows f where f.follower_id=p_viewer and f.following_id=p.id)))
   and public.nv_can_access_creator_as(p_viewer,p.id) is true
   and not exists(select 1 from public.user_blocks b where (b.blocker_id=p_viewer and b.blocked_id=p.id) or (b.blocker_id=p.id and b.blocked_id=p_viewer))
  ))),false);
$$;
revoke all on function public.aegis_profile_media_access(text,uuid) from public,anon,authenticated;
grant execute on function public.aegis_profile_media_access(text,uuid) to service_role;
commit;
