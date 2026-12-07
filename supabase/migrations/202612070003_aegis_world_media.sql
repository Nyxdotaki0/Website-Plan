-- Add world media delivery; no live references or legacy bucket changes.
begin;
do $$ begin
 if not exists(select 1 from storage.buckets where id='aegis-artwork-private' and not public) then raise exception 'Private Aegis bucket required'; end if;
 if to_regprocedure('public.aegis_profile_preview_access(text,uuid)') is null then raise exception 'Install profile integration first'; end if;
 if exists(select 1 from (values ('worlds','content_type'),('worlds','owner_id'),('worlds','cover_image_url'),('worlds','theme_background_image_url'),('worlds','theme_overview_card_image_url'),('worlds','theme_index_image_url'),('world_sections','world_id'),('world_sections','owner_id'),('world_sections','image_url'),('world_sections','theme_card_image_url'),('literature_chapters','literature_id'),('literature_chapters','owner_id'),('literature_chapters','image_url'),('literature_chapters','theme_card_image_url'),('literature_chapters','visibility'),('comic_pages','world_id'),('comic_pages','owner_id'),('comic_pages','chapter_id'),('comic_pages','image_url'),('comic_pages','visibility'),('comic_chapters','world_id'),('comic_chapters','owner_id'),('comic_chapters','visibility')) as needed(t,c) where not exists(select 1 from information_schema.columns x where x.table_schema='public' and x.table_name=needed.t and x.column_name=needed.c)) then raise exception 'World media schema differs from expected columns'; end if;
end $$;
alter policy aegis_artwork_owner_insert_guard on storage.objects with check (
 bucket_id <> 'aegis-artwork-private' or (
 auth.uid() is not null and split_part(name,'/',1)=auth.uid()::text
 and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/((profile|world)/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](webp|png|jpg)$'
 and exists(select 1 from public.profiles p where p.id=auth.uid() and p.account_status='active')
 ));
-- Exact current references only for nonowners. Never authorize from activity,
-- drafts, arbitrary rich text, filenames alone, or a client-supplied world id.
create function public.aegis_world_media_access(p_name text,p_viewer uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare v_owner uuid; v_url text;
begin
 if p_name is null or p_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/world/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](webp|png|jpg)$' then return false; end if;
 if not exists(select 1 from storage.buckets b where b.id='aegis-artwork-private' and not b.public) then return false; end if;
 v_owner:=split_part(p_name,'/',1)::uuid;
 v_url:='/aegis-media/world/'||v_owner::text||'/'||split_part(p_name,'/',3);
 if not exists(select 1 from public.profiles p where p.id=v_owner and p.account_status='active') then return false; end if;
 if p_viewer is not null and not exists(select 1 from public.profiles p where p.id=p_viewer and p.account_status='active') then return false; end if;
 -- Owner can see their own upload before an editor save, but never another owner's draft.
 if p_viewer=v_owner then return true; end if;
 if not exists(select 1 from public.profiles p where p.id=v_owner and
   (p.profile_visibility='public' or (p.profile_visibility='private' and exists(select 1 from public.follows f where f.follower_id=p_viewer and f.following_id=v_owner)))) then return false; end if;
 if public.nv_can_access_creator_as(p_viewer,v_owner) is not true or exists(select 1 from public.user_blocks b where (b.blocker_id=p_viewer and b.blocked_id=v_owner) or (b.blocker_id=v_owner and b.blocked_id=p_viewer)) then return false; end if;
 return exists(select 1 from public.worlds w where w.owner_id=v_owner and w.visibility='published'
   and coalesce(w.moderation_status,'visible')='visible'
   and (p_viewer is not null or w.content_type='literature')
   and (
     v_url in (w.cover_image_url,w.theme_background_image_url,w.theme_overview_card_image_url,w.theme_index_image_url)
     or (p_viewer is not null and exists(select 1 from public.world_sections s where s.world_id=w.id and s.owner_id=v_owner and v_url in (s.image_url,s.theme_card_image_url)))
     or (w.content_type='literature' and exists(select 1 from public.literature_chapters c where c.literature_id=w.id and c.owner_id=v_owner and c.visibility='published' and v_url in (c.image_url,c.theme_card_image_url)))
     or (p_viewer is not null and w.content_type='comic' and exists(select 1 from public.comic_pages pg join public.comic_chapters c on c.id=pg.chapter_id and c.world_id=w.id and c.owner_id=v_owner where pg.world_id=w.id and pg.owner_id=v_owner and pg.visibility='published' and c.visibility='published' and pg.image_url=v_url))
   ));
end $$;
revoke all on function public.aegis_world_media_access(text,uuid) from public,anon,authenticated;
grant execute on function public.aegis_world_media_access(text,uuid) to service_role;
commit;
