-- Read-only installation checks; no user content or paths returned.
select jsonb_build_object(
  'queue_rls',(select relrowsecurity from pg_class where oid='public.nv_chat_attachment_cleanup'::regclass),
  'queue_anon_read',has_table_privilege('anon','public.nv_chat_attachment_cleanup','SELECT'),
  'queue_authenticated_read',has_table_privilege('authenticated','public.nv_chat_attachment_cleanup','SELECT'),
  'jobs_anon',has_function_privilege('anon','public.nv_chat_cleanup_jobs(uuid,uuid)','EXECUTE'),
  'jobs_authenticated',has_function_privilege('authenticated','public.nv_chat_cleanup_jobs(uuid,uuid)','EXECUTE'),
  'jobs_service',has_function_privilege('service_role','public.nv_chat_cleanup_jobs(uuid,uuid)','EXECUTE'),
  'complete_authenticated',has_function_privilege('authenticated','public.nv_chat_cleanup_complete(uuid,uuid,uuid)','EXECUTE'),
  'complete_service',has_function_privilege('service_role','public.nv_chat_cleanup_complete(uuid,uuid,uuid)','EXECUTE'),
  'queue_trigger',exists(select 1 from pg_trigger where tgrelid='public.messages'::regclass and tgname='nv_chat_cleanup_record' and tgenabled='O'),
  'retirement_guards',(select count(*) from pg_policies where schemaname='storage' and tablename='objects' and policyname in ('nv_chat_retired_insert_guard','nv_chat_retired_update_guard') and permissive='RESTRICTIVE'),
  'chat_public',(select public from storage.buckets where id='chat-images'),
  'pending_jobs',(select count(*) from public.nv_chat_attachment_cleanup where completed_at is null),
  'completed_jobs',(select count(*) from public.nv_chat_attachment_cleanup where completed_at is not null)
) as chat_attachment_cleanup;
