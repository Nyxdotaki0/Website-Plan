-- Read-only; no user IDs or message contents returned.
select
  (select count(*) from pg_trigger where tgrelid='public.conversation_members'::regclass and not tgisinternal) as membership_custom_triggers,
  (select count(*) from (select c.id from public.conversations c left join public.conversation_members cm on cm.conversation_id=c.id group by c.id having count(cm.user_id)<>2 or count(distinct cm.user_id)<>2) s) as conversations_without_two_distinct_members,
  has_any_column_privilege('authenticated','public.conversation_members','INSERT') as direct_member_insert_allowed,
  has_column_privilege('authenticated','public.conversation_members','conversation_id','UPDATE') as conversation_reassignment_allowed,
  has_column_privilege('authenticated','public.conversation_members','user_id','UPDATE') as member_reassignment_allowed,
  has_column_privilege('authenticated','public.conversation_members','last_read_at','UPDATE') as read_receipts_allowed,
  has_any_column_privilege('authenticated','public.conversations','INSERT') as direct_conversation_insert_allowed,
  has_function_privilege('authenticated','public.create_dm_conversation(uuid)','EXECUTE') as authenticated_dm_rpc_allowed,
  has_function_privilege('anon','public.create_dm_conversation(uuid)','EXECUTE') as anonymous_dm_rpc_allowed;
