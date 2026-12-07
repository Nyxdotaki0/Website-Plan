-- Read-only post-migration verification; no user content or paths returned.
select jsonb_build_object(
 'private_bucket',(select not public from storage.buckets where id='aegis-artwork-private'),
 'public_buckets',(select count(*) from storage.buckets where public),
 'profile_preview_anon',has_function_privilege('anon','public.aegis_profile_preview_access(text,uuid)','execute'),
 'profile_preview_authenticated',has_function_privilege('authenticated','public.aegis_profile_preview_access(text,uuid)','execute'),
 'profile_preview_service',has_function_privilege('service_role','public.aegis_profile_preview_access(text,uuid)','execute'),
 'profile_preview_anonymous_denied',not public.aegis_profile_preview_access('00000000-0000-0000-0000-000000000001/profile/00000000-0000-0000-0000-000000000002.png',null),
 'profile_preview_wrong_owner_denied',not public.aegis_profile_preview_access('00000000-0000-0000-0000-000000000001/profile/00000000-0000-0000-0000-000000000002.png','00000000-0000-0000-0000-000000000003'),
 'browser_read_guard',(select count(*)=1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='aegis_artwork_no_browser_read' and permissive='RESTRICTIVE'),
 'insert_guard',(select with_check from pg_policies where schemaname='storage' and tablename='objects' and policyname='aegis_artwork_owner_insert_guard')
) as verification;
