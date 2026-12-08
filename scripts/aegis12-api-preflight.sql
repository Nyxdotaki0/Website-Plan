-- Read-only catalog audit; no user content, IDs, tokens or URLs returned.
-- Grants are not proof that rows are visible. Check RLS and policies too.
select jsonb_build_object(
 'chat_private',(select not public from storage.buckets where id='chat-images'),
 'artwork_private',(select not public from storage.buckets where id='aegis-artwork-private'),
 'storage_owner_id_column',exists(select 1 from information_schema.columns where table_schema='storage' and table_name='objects' and column_name='owner_id'),
 'storage_rls',(select relrowsecurity from pg_class where oid='storage.objects'::regclass),
 'avatar_banner_guards',(select count(*) from pg_policies where schemaname='storage' and tablename='objects' and policyname in ('aegis12_identity_insert_guard','aegis12_identity_update_guard')),
 'identity_storage_policies',coalesce((select jsonb_agg(to_jsonb(p) order by policyname) from pg_policies p where schemaname='storage' and tablename='objects' and (coalesce(qual,'')||coalesce(with_check,'')) ~ 'avatars|banners'),'[]'::jsonb),
 'readable_relations',coalesce((select jsonb_agg(jsonb_build_object('name',c.relname,'kind',c.relkind,'rls',c.relrowsecurity,'options',c.reloptions,'anon',has_table_privilege('anon',c.oid,'SELECT'),'authenticated',has_table_privilege('authenticated',c.oid,'SELECT')) order by c.relname) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p','v','m') and (has_table_privilege('anon',c.oid,'SELECT') or has_table_privilege('authenticated',c.oid,'SELECT'))),'[]'::jsonb),
 'content_policies',coalesce((select jsonb_agg(to_jsonb(p) order by tablename,policyname) from pg_policies p where schemaname='public' and tablename in ('profiles','worlds','world_sections','world_additions','works','literature_chapters','comic_chapters','comic_pages','creator_gallery_items','creator_gallery_folders','profile_layout_slots','creator_gallery_item_layouts','editor_drafts','creator_gallery_page_settings') and cmd in ('ALL','SELECT')),'[]'::jsonb),
 'browser_security_definer_rpcs',coalesce((select jsonb_agg(jsonb_build_object('name',p.proname,'args',pg_get_function_identity_arguments(p.oid),'anon',has_function_privilege('anon',p.oid,'EXECUTE'),'authenticated',has_function_privilege('authenticated',p.oid,'EXECUTE')) order by p.proname,p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prosecdef and (has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE'))),'[]'::jsonb)
) as aegis12_api_audit;
