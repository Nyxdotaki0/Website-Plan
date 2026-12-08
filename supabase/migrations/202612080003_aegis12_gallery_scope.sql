-- Shared production/preview database. Extends only safe gallery image delivery.
-- Primary public gallery cards remain visible when their showcase is locked;
-- custom showcase assets remain owner-only while locked. No bucket or row changes.
begin;
do $$ begin
 if not exists(select 1 from storage.buckets where id='aegis-artwork-private' and not public) then raise exception 'Private Aegis bucket required'; end if;
 if exists(select 1 from (values ('id'),('owner_id'),('parent_id'),('visibility'),('age_rating'),('censor_mode'),('content_warnings')) as needed(c) where not exists(select 1 from information_schema.columns x where x.table_schema='public' and x.table_name='creator_gallery_folders' and x.column_name=needed.c)) then raise exception 'Gallery folder schema differs from expected columns'; end if;
end $$;
-- Root is allowed; every ancestor must exist, belong to the same creator,
-- be public, all ages and uncensored. Fail closed for cycles/depth/missing rows.
create function public.aegis_gallery_folder_public(p_folder uuid,p_owner uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare current_id uuid:=p_folder; seen uuid[]:='{}'; f record;
begin
 if p_owner is null then return false; end if;
 while current_id is not null loop
  if current_id=any(seen) or cardinality(seen)>=64 then return false; end if;
  seen:=array_append(seen,current_id);
  select parent_id,visibility,age_rating,censor_mode,content_warnings into f
    from public.creator_gallery_folders where id=current_id and owner_id=p_owner;
  if not found then return false; end if;
  if f.visibility is distinct from 'public' or f.age_rating is distinct from 'all_ages'
     or f.censor_mode is distinct from 'none' or coalesce(pg_catalog.to_jsonb(f.content_warnings),'[]'::jsonb)<>'[]'::jsonb then return false; end if;
  current_id:=f.parent_id;
 end loop;
 return true;
end $$;
revoke all on function public.aegis_gallery_folder_public(uuid,uuid) from public,anon,authenticated;
grant execute on function public.aegis_gallery_folder_public(uuid,uuid) to service_role;
create or replace function public.aegis_artwork_pilot_access(p_name text,p_viewer uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](webp|png|jpg)$'
 and exists(select 1 from storage.buckets b where b.id='aegis-artwork-private' and not b.public)
 and exists(select 1 from public.creator_proof_gallery g join public.profiles p on p.id=g.owner_id
 where g.image_url='/aegis-media/'||p_name and g.owner_id::text=split_part(p_name,'/',1)
 and p.account_status='active'
 and (p_viewer is null or exists(select 1 from public.profiles v where v.id=p_viewer and v.account_status='active'))
 and (g.owner_id=p_viewer or (
  g.visibility='public' and g.moderation_status='approved' and public.aegis_gallery_folder_public(g.folder_id,g.owner_id)
  and g.age_rating='all_ages' and g.censor_mode='none' and coalesce(to_jsonb(g.content_warnings),'[]'::jsonb)='[]'::jsonb
  and g.showcase_locked is not null and (not g.aegis_account_only or p_viewer is not null)
  and (lower(coalesce(p.profile_visibility,'public'))='public' or (lower(p.profile_visibility)='private' and exists(select 1 from public.follows f where f.follower_id=p_viewer and f.following_id=g.owner_id)))
  and public.nv_can_access_creator_as(p_viewer,g.owner_id) is true
  and not exists(select 1 from public.user_blocks b where (b.blocker_id=p_viewer and b.blocked_id=g.owner_id) or (b.blocker_id=g.owner_id and b.blocked_id=p_viewer))
 ))),false);
$$;
revoke all on function public.aegis_artwork_pilot_access(text,uuid) from public,anon,authenticated;
grant execute on function public.aegis_artwork_pilot_access(text,uuid) to service_role;
create or replace function public.aegis_studio_media_access(p_name text,p_viewer uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare v_owner uuid; v_scope text; v_url text;
begin
 if p_name is null or p_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(profile-studio|gallery-studio)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](webp|png|jpg)$' then return false; end if;
 if not exists(select 1 from storage.buckets b where b.id='aegis-artwork-private' and not b.public) then return false; end if;
 v_owner:=split_part(p_name,'/',1)::uuid; v_scope:=split_part(p_name,'/',2);
 v_url:='/aegis-media/'||v_scope||'/'||v_owner::text||'/'||split_part(p_name,'/',3);
 if not exists(select 1 from public.profiles p where p.id=v_owner and p.account_status='active') then return false; end if;
 if p_viewer is not null and not exists(select 1 from public.profiles p where p.id=p_viewer and p.account_status='active') then return false; end if;
 if p_viewer=v_owner then return true; end if;
 if v_scope='profile-studio' and p_viewer is null then return false; end if;
 if not exists(select 1 from public.profiles p where p.id=v_owner and (p.profile_visibility='public' or (p.profile_visibility='private' and exists(select 1 from public.follows f where f.follower_id=p_viewer and f.following_id=v_owner)))) then return false; end if;
 if public.nv_can_access_creator_as(p_viewer,v_owner) is not true or exists(select 1 from public.user_blocks b where (b.blocker_id=p_viewer and b.blocked_id=v_owner) or (b.blocker_id=v_owner and b.blocked_id=p_viewer)) then return false; end if;
 if v_scope='profile-studio' then
   return exists(select 1 from public.profiles p cross join lateral (values ('desktop'),('mobile')) m(mode)
     where p.id=v_owner and public.aegis_studio_snapshot_has_media(pg_catalog.to_jsonb(p.profile_custom_layout)#>array['layouts',m.mode,'publishedSnapshot'],v_url,v_scope));
 end if;
 -- Match the expanded folder policy; locked showcases remain private. A default-mode
 -- showcase does not publish its saved custom layout. Only canonical wrappers.
 return exists(select 1 from public.creator_gallery_item_layouts l join public.creator_proof_gallery g on g.id=l.gallery_item_id and g.owner_id=l.owner_id
   cross join lateral (select pg_catalog.to_jsonb(l.published_layout_json) as j) raw
   cross join lateral (select case when raw.j->>'version'='gallery-showcase-mode-v1' and raw.j->>'showcaseMode'='custom' then raw.j->'customLayout' when raw.j->>'version'='gallery-studio-bulletproof-v5-mobile-color-parity' and not (raw.j ? 'showcaseMode' or raw.j ? 'showcase_mode' or raw.j ? 'customLayout' or raw.j ? 'defaultShowcase') then raw.j else null end as bundle) chosen
   cross join lateral (values ('desktop'),('mobile')) m(mode)
   where chosen.bundle->>'version'='gallery-studio-bulletproof-v5-mobile-color-parity' and l.owner_id=v_owner and l.is_public is true and g.visibility='public' and g.moderation_status='approved'
     and public.aegis_gallery_folder_public(g.folder_id,g.owner_id) and g.age_rating='all_ages' and g.censor_mode='none' and coalesce(pg_catalog.to_jsonb(g.content_warnings),'[]'::jsonb)='[]'::jsonb
     and g.showcase_locked is false and (not g.aegis_account_only or p_viewer is not null)
     and public.aegis_studio_snapshot_has_media(chosen.bundle#>array['layouts',m.mode,'publishedSnapshot'],v_url,v_scope));
end $$;
revoke all on function public.aegis_studio_media_access(text,uuid) from public,anon,authenticated;
grant execute on function public.aegis_studio_media_access(text,uuid) to service_role;
commit;
