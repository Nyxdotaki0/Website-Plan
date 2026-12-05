-- Read-only verification after migration; configuration is not a live test.
select jsonb_build_object(
 'bucket_private',(select not public from storage.buckets where id='aegis-artwork-private'),
 'bucket_limit',(select file_size_limit from storage.buckets where id='aegis-artwork-private'),
 'allowed_mime_types',(select allowed_mime_types from storage.buckets where id='aegis-artwork-private'),
 'guard_count',(select count(*) from pg_policies where schemaname='storage' and tablename='objects' and policyname in ('aegis_artwork_no_browser_read','aegis_artwork_no_browser_update','aegis_artwork_no_browser_delete','aegis_artwork_no_anon_insert','aegis_artwork_owner_insert_guard') and permissive='RESTRICTIVE'),
 'anon_rpc_execute',has_function_privilege('anon','public.aegis_artwork_pilot_access(text,uuid)','EXECUTE'),
 'authenticated_rpc_execute',has_function_privilege('authenticated','public.aegis_artwork_pilot_access(text,uuid)','EXECUTE'),
 'service_rpc_execute',has_function_privilege('service_role','public.aegis_artwork_pilot_access(text,uuid)','EXECUTE'),
 'invalid_path_allowed',public.aegis_artwork_pilot_access('../test',null),
 'public_buckets',(select count(*) from storage.buckets where public),
 'protected_references',(select count(*) from public.creator_proof_gallery where image_url like '/aegis-media/%'),
 'pilot_objects',(select count(*) from storage.objects where bucket_id='aegis-artwork-private')
) as verification;
