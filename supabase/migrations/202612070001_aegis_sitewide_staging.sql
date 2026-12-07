-- Staging only. No stored references, bucket visibility, or existing policies are changed.
begin;
-- Service-only inventory of canonical URL references in the known live media columns.
-- Return object identifiers and aggregate locations, never the containing user content.
create function public.aegis_legacy_media_inventory()
returns table(bucket text, object_name text, storage_owner text, locations jsonb)
language plpgsql stable security definer set search_path='' as $$
declare spec record; statement text;
begin
  -- The allowlist is based on the December 6 live reference inventory; missing
  -- columns fail the whole request instead of silently declaring complete coverage.
  select string_agg(format($q$
    select m[1] as bucket, m[2] as object_name, %L::text as location
    from public.%I r cross join lateral pg_catalog.regexp_matches(
      pg_catalog.to_jsonb(r.%I)::text,
      'https://baaygzddafopihtxyyjq[.]supabase[.]co/storage/v1/object/public/([a-z-]+)/([0-9a-f-]{36}/[A-Za-z0-9_./-]+[.](?:webp|png|jpg|jpeg))(?=$|[?"#[:space:]\\<>),;])','g') as m
    $q$, t||'.'||c,t,c), ' union all ')
  into statement
  from (values
    ('profiles','avatar_url'),('profiles','banner_url'),('profiles','profile_custom_layout'),
    ('profile_layout_slots','draft_layout'),('profile_layout_slots','published_layout'),
    ('creator_gallery_folders','cover_image_url'),('creator_gallery_item_layouts','draft_layout_json'),
    ('creator_gallery_item_layouts','published_layout_json'),('creator_gallery_page_settings','settings'),
    ('creator_proof_gallery','image_url'),('gallery_moderation_events','image_url'),
    ('nv_content_activity','image_url'),('nv_user_recent_content','image_url'),
    ('editor_drafts','payload'),('worlds','theme_background_image_url'),('worlds','theme_overview_card_image_url'),
    ('worlds','cover_image_url'),('worlds','theme_index_image_url'),('comic_pages','image_url'),
    ('world_additions','content_image_url'),('world_additions','cover_image_url'),('world_additions','image_url'),
    ('world_sections','image_url'),('world_sections','theme_card_image_url')
  ) as s(t,c);
  return query execute 'with hits as ('||statement||$q$), counts as (
    select h.bucket,h.object_name,h.location,count(*) as n from hits h group by 1,2,3
  ), aggregated as (
    select c.bucket,c.object_name,jsonb_object_agg(c.location,c.n) as locations from counts c group by 1,2
  ) select a.bucket,a.object_name,o.owner_id::text,a.locations
  from aggregated a join storage.objects o on o.bucket_id=a.bucket and o.name=a.object_name
  join storage.buckets b on b.id=o.bucket_id and b.public
  where a.bucket in ('avatars','banners','creator-gallery','creator-proof-gallery','world-backgrounds','world-card-images','world-covers','world-images','world-index-images','world-section-card-images')
  order by a.bucket,a.object_name$q$;
end $$;
revoke all on function public.aegis_legacy_media_inventory() from public,anon,authenticated;
grant execute on function public.aegis_legacy_media_inventory() to service_role;

-- New namespace, separate from gallery assets. Only a direct primary profile
-- reference can authorize delivery, not a nested draft or a feed/cache reference.
-- Private profile followers are intentionally NOT enabled in this first scope.
create function public.aegis_profile_media_access(p_name text,p_viewer uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/profile/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](webp|png|jpg)$'
 and exists(select 1 from storage.buckets b where b.id='aegis-artwork-private' and not b.public)
 and exists(select 1 from public.profiles p where p.id::text=split_part(p_name,'/',1)
  and p.account_status='active'
  and ('/aegis-media/profile/'||split_part(p_name,'/',1)||'/'||split_part(p_name,'/',3)) in (p.avatar_url,p.banner_url)
  and (p_viewer is null or exists(select 1 from public.profiles v where v.id=p_viewer and v.account_status='active'))
  and (p.id=p_viewer or (p.profile_visibility='public'
   and public.nv_can_access_creator_as(p_viewer,p.id) is true
   and not exists(select 1 from public.user_blocks b where (b.blocker_id=p_viewer and b.blocked_id=p.id) or (b.blocker_id=p.id and b.blocked_id=p_viewer))
  ))),false);
$$;
revoke all on function public.aegis_profile_media_access(text,uuid) from public,anon,authenticated;
grant execute on function public.aegis_profile_media_access(text,uuid) to service_role;
commit;
