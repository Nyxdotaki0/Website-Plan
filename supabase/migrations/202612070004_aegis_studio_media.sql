-- Add separate Studio media namespaces. No live URL or bucket visibility changes.
begin;
do $$ begin
 if not exists(select 1 from storage.buckets where id='aegis-artwork-private' and not public) then raise exception 'Private Aegis bucket required'; end if;
 if to_regprocedure('public.aegis_world_media_access(text,uuid)') is null then raise exception 'Install world media integration first'; end if;
 if exists(select 1 from (values ('profiles','profile_custom_layout'),('creator_gallery_item_layouts','gallery_item_id'),('creator_gallery_item_layouts','owner_id'),('creator_gallery_item_layouts','published_layout_json'),('creator_gallery_item_layouts','is_public'),('creator_proof_gallery','aegis_account_only')) as needed(t,c) where not exists(select 1 from information_schema.columns x where x.table_schema='public' and x.table_name=needed.t and x.column_name=needed.c)) then raise exception 'Studio schema differs from expected columns'; end if;
end $$;
alter policy aegis_artwork_owner_insert_guard on storage.objects with check (
 bucket_id <> 'aegis-artwork-private' or (
 auth.uid() is not null and split_part(name,'/',1)=auth.uid()::text
 and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/((profile|world|profile-studio|gallery-studio)/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](webp|png|jpg)$'
 and exists(select 1 from public.profiles p where p.id=auth.uid() and p.account_status='active')
 ));
-- Only canonical image fields in an explicit published snapshot are authority.
-- Do not recursively search strings, hidden objects, drafts or inactive slots.
create function public.aegis_studio_snapshot_has_media(p_snapshot jsonb,p_url text,p_scope text)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(p_snapshot->'published'='true'::jsonb and (
  (p_snapshot#>>'{canvas,backgroundImage}'=p_url and (p_scope='gallery-studio' or p_snapshot#>>'{canvas,backgroundMode}'='image'))
  or exists(select 1 from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(p_snapshot->'objects')='array' then p_snapshot->'objects' else '[]'::jsonb end) o
    where o->>'imageUrl'=p_url and coalesce(o->'hidden','false'::jsonb)='false'::jsonb and coalesce(o->'visible','true'::jsonb)='true'::jsonb
    and ((p_scope='profile-studio' and o->>'type' in ('profile_avatar','image','banner','image_text'))
      or (p_scope='gallery-studio' and o->>'type' in ('art_hero','art_card','image','image_text'))))
 ),false);
$$;
revoke all on function public.aegis_studio_snapshot_has_media(jsonb,text,text) from public,anon,authenticated;
grant execute on function public.aegis_studio_snapshot_has_media(jsonb,text,text) to service_role;
create function public.aegis_studio_media_access(p_name text,p_viewer uuid)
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
 -- Match the existing conservative gallery pilot eligibility. A default-mode
 -- showcase does not publish its saved custom layout. Only canonical wrappers.
 return exists(select 1 from public.creator_gallery_item_layouts l join public.creator_proof_gallery g on g.id=l.gallery_item_id and g.owner_id=l.owner_id
   cross join lateral (select pg_catalog.to_jsonb(l.published_layout_json) as j) raw
   cross join lateral (select case when raw.j->>'version'='gallery-showcase-mode-v1' and raw.j->>'showcaseMode'='custom' then raw.j->'customLayout' when raw.j->>'version'='gallery-studio-bulletproof-v5-mobile-color-parity' and not (raw.j ? 'showcaseMode' or raw.j ? 'showcase_mode' or raw.j ? 'customLayout' or raw.j ? 'defaultShowcase') then raw.j else null end as bundle) chosen
   cross join lateral (values ('desktop'),('mobile')) m(mode)
   where chosen.bundle->>'version'='gallery-studio-bulletproof-v5-mobile-color-parity' and l.owner_id=v_owner and l.is_public is true and g.visibility='public' and g.moderation_status='approved'
     and g.folder_id is null and g.age_rating='all_ages' and g.censor_mode='none' and coalesce(pg_catalog.to_jsonb(g.content_warnings),'[]'::jsonb)='[]'::jsonb
     and g.showcase_locked is false and (not g.aegis_account_only or p_viewer is not null)
     and public.aegis_studio_snapshot_has_media(chosen.bundle#>array['layouts',m.mode,'publishedSnapshot'],v_url,v_scope));
end $$;
revoke all on function public.aegis_studio_media_access(text,uuid) from public,anon,authenticated;
grant execute on function public.aegis_studio_media_access(text,uuid) to service_role;
commit;
