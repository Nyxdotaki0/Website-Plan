-- No actual file access tests are implied by these checks.
select jsonb_build_object(
 'review_anon_execute',has_function_privilege('anon','public.aegis_artwork_review_access(text)','EXECUTE'),
 'review_authenticated_execute',has_function_privilege('authenticated','public.aegis_artwork_review_access(text)','EXECUTE'),
 'review_sql_editor_without_jwt_denied',not public.aegis_artwork_review_access('invalid'),
 'private_bucket',(select not public from storage.buckets where id='aegis-artwork-private'),
 'public_buckets',(select count(*) from storage.buckets where public),
 'anonymous_staff_rpc_remaining',(select coalesce(jsonb_agg(p.oid::regprocedure::text),'[]'::jsonb) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('staff_change_user_role','staff_moderate_user','staff_delete_world_permanently','delete_creator_gallery_item_for_moderation','hide_creator_gallery_item_for_moderation','restore_creator_gallery_item_from_moderation','moderate_creator_gallery_item_from_staff','list_hidden_creator_gallery_items_for_moderation') and has_function_privilege('anon',p.oid,'EXECUTE'))
) as verification;
