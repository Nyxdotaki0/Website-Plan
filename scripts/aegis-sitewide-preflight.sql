-- Read-only. Definitions/grants only, no user rows, tokens or artwork URLs.
select jsonb_build_object(
 'creator_access_helper',pg_get_functiondef(to_regprocedure('public.nv_can_access_creator_as(uuid,uuid)')),
 'storage_cleanup_manifest',pg_get_functiondef(to_regprocedure('public.get_user_storage_manifest(uuid)')),
 'private_bucket',(select not public from storage.buckets where id='aegis-artwork-private'),
 'public_buckets',(select count(*) from storage.buckets where public),
 'policy_definitions',coalesce((select jsonb_agg(to_jsonb(p) order by p.schemaname,p.tablename,p.policyname) from pg_policies p where (p.schemaname='public' and p.tablename in ('profiles','worlds','world_sections','world_additions','comic_pages','comic_chapters','works','literature_chapters','profile_layout_slots','creator_gallery_item_layouts','creator_gallery_folders','creator_gallery_page_settings','creator_proof_gallery','editor_drafts','nv_content_activity','nv_user_recent_content')) or (p.schemaname='storage' and p.tablename='objects')),'[]'::jsonb),
 'view_definitions',coalesce((select jsonb_agg(jsonb_build_object('view',c.relname,'options',c.reloptions,'definition',pg_get_viewdef(c.oid,true))) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='v' and c.relname in ('public_creator_profiles','public_creator_gallery_items','public_creator_gallery_item_layouts','account_deletion_queue')),'[]'::jsonb)
) as preflight;
