-- Run only after migration. Definitions and aggregates, no object names.
select jsonb_build_object(
 'inventory_anon',has_function_privilege('anon','public.aegis_legacy_media_inventory()','execute'),
 'inventory_authenticated',has_function_privilege('authenticated','public.aegis_legacy_media_inventory()','execute'),
 'inventory_service',has_function_privilege('service_role','public.aegis_legacy_media_inventory()','execute'),
 'profile_anon',has_function_privilege('anon','public.aegis_profile_media_access(text,uuid)','execute'),
 'profile_authenticated',has_function_privilege('authenticated','public.aegis_profile_media_access(text,uuid)','execute'),
 'profile_service',has_function_privilege('service_role','public.aegis_profile_media_access(text,uuid)','execute'),
 'malformed_profile_denied',not public.aegis_profile_media_access('invalid',null),
 'private_bucket',(select not public from storage.buckets where id='aegis-artwork-private'),
 'public_buckets',(select count(*) from storage.buckets where public),
 'inventory_matched',(select count(*) from public.aegis_legacy_media_inventory())
) as verification;
