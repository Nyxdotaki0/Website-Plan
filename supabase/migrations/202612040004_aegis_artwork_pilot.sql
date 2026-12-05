-- Stage B pilot ONLY. No existing bucket visibility changes and no object rewrites.
-- First create the NEW private bucket in Storage using the deployment guide.
begin;
do $$ begin
 if not exists(select 1 from storage.buckets where id='aegis-artwork-private' and not public) then raise exception 'Create the new private pilot bucket first'; end if;
 if not exists(select 1 from pg_class where oid='storage.objects'::regclass and relrowsecurity) then raise exception 'Storage RLS not enabled'; end if;
 if to_regprocedure('public.nv_can_access_creator_as(uuid,uuid)') is null then raise exception 'Creator access helper missing'; end if;
end $$;
-- Deny every browser-side SELECT (including signed URL minting and listings), UPDATE and DELETE.
-- Service role remains the only reader; scoped insert allows new immutable owner files.
create policy aegis_artwork_no_browser_read on storage.objects as restrictive for select to anon,authenticated using(bucket_id<>'aegis-artwork-private');
create policy aegis_artwork_no_browser_update on storage.objects as restrictive for update to anon,authenticated using(bucket_id<>'aegis-artwork-private') with check(bucket_id<>'aegis-artwork-private');
create policy aegis_artwork_no_browser_delete on storage.objects as restrictive for delete to anon,authenticated using(bucket_id<>'aegis-artwork-private');
create policy aegis_artwork_no_anon_insert on storage.objects as restrictive for insert to anon with check(bucket_id<>'aegis-artwork-private');
create policy aegis_artwork_owner_insert_guard on storage.objects as restrictive for insert to authenticated with check(bucket_id<>'aegis-artwork-private' or (auth.uid() is not null and split_part(name,'/',1)=auth.uid()::text and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](webp|png|jpg)$' and exists(select 1 from public.profiles p where p.id=auth.uid() and p.account_status='active')));
create policy aegis_artwork_owner_insert on storage.objects for insert to authenticated with check(bucket_id='aegis-artwork-private' and split_part(name,'/',1)=auth.uid()::text);
-- Explicit per-item account-only option; unchanged for all existing items.
alter table public.creator_proof_gallery add column if not exists aegis_account_only boolean not null default false;
-- Service-only authorization, called with a verified user ID (never a caller-provided unverified ID).
-- Initial public scope: root-level, all-ages, no warnings or censoring, approved, public, unlocked.
-- Private/draft: only active owner; active MFA staff not included in pilot until reviewed.
create function public.aegis_artwork_pilot_access(p_name text,p_viewer uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](webp|png|jpg)$'
 and exists(select 1 from storage.buckets b where b.id='aegis-artwork-private' and not b.public)
 and exists(select 1 from public.creator_proof_gallery g join public.profiles p on p.id=g.owner_id
 where g.image_url='/aegis-media/'||p_name and g.owner_id::text=split_part(p_name,'/',1)
 and p.account_status='active'
 and (p_viewer is null or exists(select 1 from public.profiles v where v.id=p_viewer and v.account_status='active'))
 and (g.owner_id=p_viewer or (
  g.visibility='public' and g.moderation_status='approved' and g.folder_id is null
  and g.age_rating='all_ages' and g.censor_mode='none' and coalesce(to_jsonb(g.content_warnings),'[]'::jsonb)='[]'::jsonb
  and g.showcase_locked is false and (not g.aegis_account_only or p_viewer is not null)
  and public.nv_can_access_creator_as(p_viewer,g.owner_id) is true
  and not exists(select 1 from public.user_blocks b where (b.blocker_id=p_viewer and b.blocked_id=g.owner_id) or (b.blocker_id=g.owner_id and b.blocked_id=p_viewer))
 ))),false);
$$;
revoke all on function public.aegis_artwork_pilot_access(text,uuid) from public,anon,authenticated;
grant execute on function public.aegis_artwork_pilot_access(text,uuid) to service_role;
create function public.aegis_artwork_pilot_overview() returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(public.is_nullverse_void_architect_aal2(auth.uid()),false) then raise exception 'Active Void Architect MFA required' using errcode='42501'; end if;
 return jsonb_build_object('bucket_private',(select not public from storage.buckets where id='aegis-artwork-private'), 'objects',(select count(*) from storage.objects where bucket_id='aegis-artwork-private'),'references',(select count(*) from public.creator_proof_gallery where image_url like '/aegis-media/%'),'account_only',(select count(*) from public.creator_proof_gallery where image_url like '/aegis-media/%' and aegis_account_only),'public_buckets',(select count(*) from storage.buckets where public),'read_guard',exists(select 1 from pg_catalog.pg_policies where schemaname='storage' and tablename='objects' and policyname='aegis_artwork_no_browser_read' and permissive='RESTRICTIVE'));
end $$;
revoke all on function public.aegis_artwork_pilot_overview() from public,anon,authenticated;
grant execute on function public.aegis_artwork_pilot_overview() to authenticated;
commit;
