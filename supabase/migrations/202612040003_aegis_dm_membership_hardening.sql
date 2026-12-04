-- Aegis 1.1: close direct membership writes; preserve create_dm_conversation and read receipts.
-- Apply only after backup and preflight review. No user data or bucket visibility changes.
begin;

do $$
declare
  v_owner oid;
  v_definer boolean;
  v_table record;
begin
  select proowner, prosecdef into strict v_owner, v_definer
  from pg_catalog.pg_proc where oid = 'public.create_dm_conversation(uuid)'::regprocedure;
  if not v_definer or v_owner in ('anon'::regrole, 'authenticated'::regrole) then
    raise exception 'Unexpected DM RPC ownership/security mode';
  end if;
  for v_table in select oid, relowner, relrowsecurity, relforcerowsecurity from pg_catalog.pg_class
    where oid in ('public.conversations'::regclass, 'public.conversation_members'::regclass, 'public.messages'::regclass)
  loop
    if not v_table.relrowsecurity then raise exception 'Expected RLS on %', v_table.oid::regclass; end if;
    if v_table.oid <> 'public.messages'::regclass and not (
      exists(select 1 from pg_catalog.pg_roles where oid = v_owner and (rolsuper or rolbypassrls))
      or (pg_catalog.pg_has_role(v_owner, v_table.relowner, 'USAGE') and not v_table.relforcerowsecurity)
    ) then raise exception 'DM RPC owner does not bypass RLS on %; review before proceeding', v_table.oid::regclass; end if;
  end loop;
  if not exists(select 1 from pg_catalog.pg_attribute where attrelid = 'public.conversation_members'::regclass and attname = 'last_read_at' and not attisdropped) then
    raise exception 'Expected last_read_at column missing';
  end if;
end $$;

-- The RPC runs as its privileged owner, not as either API role.
revoke insert, update, delete, truncate on table public.conversation_members from public, anon, authenticated;
grant update (last_read_at) on table public.conversation_members to authenticated;
revoke insert on table public.conversations from public, anon, authenticated;
revoke execute on function public.create_dm_conversation(uuid) from public, anon;
grant execute on function public.create_dm_conversation(uuid) to authenticated;

-- Remove the legacy direct-creation routes, and add restrictive guards to prevent
-- a later permissive policy accidentally enabling direct insert/delete.
drop policy if exists "Users can insert their own membership rows" on public.conversation_members;
drop policy if exists "Users can create conversations" on public.conversations;
create policy aegis11_dm_no_direct_member_insert on public.conversation_members as restrictive for insert to anon, authenticated with check (false);
create policy aegis11_dm_no_direct_member_delete on public.conversation_members as restrictive for delete to anon, authenticated using (false);
create policy aegis11_dm_own_read_receipt on public.conversation_members as restrictive for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy aegis11_dm_no_direct_conversation_insert on public.conversations as restrictive for insert to anon, authenticated with check (false);

-- Fail atomically if inherited grants still expose writes, or if the RPC owner
-- lost the permissions needed to create conversations/members.
do $$
declare
  v_role text;
  v_owner oid := (select proowner from pg_catalog.pg_proc where oid='public.create_dm_conversation(uuid)'::regprocedure);
begin
  foreach v_role in array array['anon','authenticated'] loop
    if has_any_column_privilege(v_role,'public.conversation_members','INSERT')
       or has_table_privilege(v_role,'public.conversation_members','DELETE')
       or has_table_privilege(v_role,'public.conversation_members','TRUNCATE')
       or has_any_column_privilege(v_role,'public.conversations','INSERT')
       or exists(select 1 from pg_catalog.pg_attribute a where a.attrelid='public.conversation_members'::regclass and a.attnum>0 and not a.attisdropped and (a.attname <> 'last_read_at' or v_role='anon') and has_column_privilege(v_role,a.attrelid,a.attnum,'UPDATE'))
    then raise exception 'Unexpected effective membership write grant for %', v_role; end if;
  end loop;
  if not has_column_privilege('authenticated','public.conversation_members','last_read_at','UPDATE')
     or not has_table_privilege(v_owner,'public.conversation_members','INSERT')
     or not has_table_privilege(v_owner,'public.conversations','INSERT')
     or has_function_privilege('anon','public.create_dm_conversation(uuid)','EXECUTE')
     or not has_function_privilege('authenticated','public.create_dm_conversation(uuid)','EXECUTE')
  then raise exception 'Unexpected DM RPC or read-receipt permissions'; end if;
end $$;
commit;
