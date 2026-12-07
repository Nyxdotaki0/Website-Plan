select jsonb_build_object(
 'private_bucket',exists(select 1 from storage.buckets where id='aegis-artwork-private' and not public),
 'public_buckets',(select count(*) from storage.buckets where public),
 'world_anon_execute',has_function_privilege('anon','public.aegis_world_media_access(text,uuid)','EXECUTE'),
 'world_authenticated_execute',has_function_privilege('authenticated','public.aegis_world_media_access(text,uuid)','EXECUTE'),
 'world_service_execute',has_function_privilege('service_role','public.aegis_world_media_access(text,uuid)','EXECUTE'),
 'unknown_anonymous_denied',not public.aegis_world_media_access('00000000-0000-0000-0000-000000000000/world/00000000-0000-0000-0000-000000000000.png',null),
 'invalid_path_denied',not public.aegis_world_media_access('bad-path',null),
 'browser_read_guard',exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='aegis_artwork_no_browser_read' and permissive='RESTRICTIVE'),
 'insert_guard',(select with_check from pg_policies where schemaname='storage' and tablename='objects' and policyname='aegis_artwork_owner_insert_guard'),
 'required_columns_missing', (select coalesce(jsonb_agg(t||'.'||c),'[]'::jsonb) from (values ('worlds','content_type'),('worlds','owner_id'),('worlds','cover_image_url'),('worlds','theme_background_image_url'),('worlds','theme_overview_card_image_url'),('worlds','theme_index_image_url'),('world_sections','world_id'),('world_sections','owner_id'),('world_sections','image_url'),('world_sections','theme_card_image_url'),('literature_chapters','literature_id'),('literature_chapters','owner_id'),('literature_chapters','image_url'),('literature_chapters','theme_card_image_url'),('literature_chapters','visibility'),('comic_pages','world_id'),('comic_pages','owner_id'),('comic_pages','chapter_id'),('comic_pages','image_url'),('comic_pages','visibility'),('comic_chapters','world_id'),('comic_chapters','owner_id'),('comic_chapters','visibility')) as needed(t,c) where not exists(select 1 from information_schema.columns x where x.table_schema='public' and x.table_name=needed.t and x.column_name=needed.c))
) as verification;
