-- Read-only; no user rows, credentials or message contents returned.
select jsonb_build_object(
 'private_bucket',(select not public from storage.buckets where id='aegis-artwork-private'),
 'chat_public',(select public from storage.buckets where id='chat-images'),
 'staff_helper',pg_get_functiondef(to_regprocedure('public.is_nullverse_staff_aal2(uuid)')),
 'pilot_helper_present',to_regprocedure('public.aegis_artwork_pilot_access(text,uuid)') is not null,
 'gallery_rls',(select relrowsecurity from pg_class where oid='public.creator_proof_gallery'::regclass),
 'staff_rpc_grants',(select jsonb_agg(jsonb_build_object('function',p.oid::regprocedure::text,'anon',has_function_privilege('anon',p.oid,'EXECUTE'),'authenticated',has_function_privilege('authenticated',p.oid,'EXECUTE'),'service',has_function_privilege('service_role',p.oid,'EXECUTE'))) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('staff_change_user_role','staff_moderate_user','staff_delete_world_permanently','delete_creator_gallery_item_for_moderation','hide_creator_gallery_item_for_moderation','restore_creator_gallery_item_from_moderation','moderate_creator_gallery_item_from_staff','list_hidden_creator_gallery_items_for_moderation')),
 'api_read_surfaces',(select jsonb_agg(jsonb_build_object('relation',c.relname,'kind',c.relkind,'rls',c.relrowsecurity,'anon_select',has_table_privilege('anon',c.oid,'SELECT'),'authenticated_select',has_table_privilege('authenticated',c.oid,'SELECT')) order by c.relname) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p','v','m'))
) as preflight;
