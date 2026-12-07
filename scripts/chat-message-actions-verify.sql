-- Read-only checks. No message text or user IDs returned.
select jsonb_build_object(
  'messages_rls',(select relrowsecurity from pg_class where oid='public.messages'::regclass),
  'history_columns',(select count(*) from information_schema.columns where table_schema='public' and table_name='messages' and column_name in ('nv_previous_body','nv_edited_at')),
  'edit_anon',has_function_privilege('anon','public.nv_edit_chat_message(uuid,uuid,text,timestamptz)','EXECUTE'),
  'edit_authenticated',has_function_privilege('authenticated','public.nv_edit_chat_message(uuid,uuid,text,timestamptz)','EXECUTE'),
  'delete_anon',has_function_privilege('anon','public.nv_delete_chat_message(uuid,uuid)','EXECUTE'),
  'delete_authenticated',has_function_privilege('authenticated','public.nv_delete_chat_message(uuid,uuid)','EXECUTE'),
  'membership_helper_anon',has_function_privilege('anon','public.nv_chat_message_member(uuid)','EXECUTE'),
  'guard_trigger',(select count(*) from pg_trigger where tgrelid='public.messages'::regclass and tgname='nv_chat_message_actions_guard' and tgenabled<>'D')=1,
  'restrictive_policies',(select count(*) from pg_policies where schemaname='public' and tablename='messages' and permissive='RESTRICTIVE' and policyname in ('nv_chat_no_anonymous_read','nv_chat_member_read_guard','nv_chat_no_anon_hard_delete','nv_chat_staff_hard_delete_guard')),
  'tombstone_policy',exists(select 1 from pg_policies where schemaname='public' and tablename='messages' and policyname='nv_chat_tombstone_read'),
  'chat_public',(select public from storage.buckets where id='chat-images')
) as verification;
