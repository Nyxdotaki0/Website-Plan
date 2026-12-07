-- Read-only. Test canonical snapshot matching without using real user content.
with sample as (select '/aegis-media/profile-studio/12345678-1234-1234-1234-123456789abc/12345678-1234-1234-1234-123456789def.png'::text u)
select jsonb_build_object(
 'private_bucket',(select not public from storage.buckets where id='aegis-artwork-private'),
 'public_buckets',(select count(*) from storage.buckets where public),
 'studio_anon_execute',has_function_privilege('anon','public.aegis_studio_media_access(text,uuid)','execute'),
 'studio_authenticated_execute',has_function_privilege('authenticated','public.aegis_studio_media_access(text,uuid)','execute'),
 'studio_service_execute',has_function_privilege('service_role','public.aegis_studio_media_access(text,uuid)','execute'),
 'snapshot_helper_browser_denied',not has_function_privilege('anon','public.aegis_studio_snapshot_has_media(jsonb,text,text)','execute') and not has_function_privilege('authenticated','public.aegis_studio_snapshot_has_media(jsonb,text,text)','execute'),
 'invalid_path_denied',not public.aegis_studio_media_access('bad-path',null),
 'unknown_anonymous_denied',not public.aegis_studio_media_access('00000000-0000-0000-0000-000000000000/profile-studio/00000000-0000-0000-0000-000000000000.png',null),
 'published_image_matched',public.aegis_studio_snapshot_has_media(jsonb_build_object('published',true,'objects',jsonb_build_array(jsonb_build_object('type','image','imageUrl',u))),u,'profile-studio'),
 'draft_denied',not public.aegis_studio_snapshot_has_media(jsonb_build_object('published',false,'objects',jsonb_build_array(jsonb_build_object('type','image','imageUrl',u))),u,'profile-studio'),
 'hidden_image_denied',not public.aegis_studio_snapshot_has_media(jsonb_build_object('published',true,'objects',jsonb_build_array(jsonb_build_object('type','image','imageUrl',u,'visible',false))),u,'profile-studio'),
 'text_reference_denied',not public.aegis_studio_snapshot_has_media(jsonb_build_object('published',true,'objects',jsonb_build_array(jsonb_build_object('type','text','text',u))),u,'profile-studio'),
 'browser_read_guard',exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='aegis_artwork_no_browser_read' and permissive='RESTRICTIVE'),
 'insert_guard',(select with_check from pg_policies where schemaname='storage' and tablename='objects' and policyname='aegis_artwork_owner_insert_guard')
) as verification from sample;
