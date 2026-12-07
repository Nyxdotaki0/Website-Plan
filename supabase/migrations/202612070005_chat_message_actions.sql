-- Sender-only message editing and soft deletion; no storage visibility changes.
-- Apply after backups, and deploy matching chat.html before using the new controls.
begin;

do $$
begin
  if not (select relrowsecurity from pg_class where oid='public.messages'::regclass) then
    raise exception 'Expected messages RLS to be enabled';
  end if;
  if to_regprocedure('public.is_nullverse_staff_aal2(uuid)') is null
     or to_regprocedure('public.nv_users_blocked(uuid,uuid)') is null
     or to_regprocedure('public.consume_security_rate_limit(text,text,integer,integer)') is null then
    raise exception 'Expected existing Nullverse security helpers are missing';
  end if;
  -- The two SECURITY DEFINER RPCs must be able to enforce their own row checks.
  if exists (select 1 from pg_class c where c.oid in ('public.messages'::regclass,'public.conversation_members'::regclass,'public.profiles'::regclass,'public.follows'::regclass)
    and not (exists(select 1 from pg_roles where rolname=current_user and (rolsuper or rolbypassrls))
             or (pg_has_role(current_user,c.relowner,'USAGE') and not c.relforcerowsecurity))) then
    raise exception 'Migration role cannot safely bypass RLS for the chat RPCs';
  end if;
end $$;

alter table public.messages add column nv_previous_body text;
alter table public.messages add column nv_edited_at timestamptz;

-- No caller-supplied viewer ID: membership is always bound to the JWT.
create function public.nv_chat_message_member(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id=p_conversation_id and cm.user_id=auth.uid()
  );
$$;
revoke all on function public.nv_chat_message_member(uuid) from public,anon,authenticated;
grant execute on function public.nv_chat_message_member(uuid) to authenticated;

-- Previous text is private to the conversation (or existing authorized MFA staff).
create policy nv_chat_no_anonymous_read on public.messages as restrictive for select to anon using (false);
create policy nv_chat_member_read_guard on public.messages as restrictive for select to authenticated using (
  public.is_nullverse_staff_aal2(auth.uid()) or (
    public.nv_chat_message_member(conversation_id) and moderation_status='visible' and (
      deleted_at is null or (body='This message has been deleted.' and image_url is null and nv_previous_body is null and nv_edited_at is null)
    )
  )
);
-- Legacy policies may exclude deleted rows. Only sanitized new tombstones gain a read path.
create policy nv_chat_tombstone_read on public.messages for select to authenticated using (
  public.nv_chat_message_member(conversation_id) and deleted_at is not null
  and moderation_status='visible' and body='This message has been deleted.'
  and image_url is null and nv_previous_body is null and nv_edited_at is null
);
-- Preserve existing staff removal rights, but never let a regular client hard-delete a message.
create policy nv_chat_no_anon_hard_delete on public.messages as restrictive for delete to anon using (false);
create policy nv_chat_staff_hard_delete_guard on public.messages as restrictive for delete to authenticated using (public.is_nullverse_staff_aal2(auth.uid()));

-- Browser clients can still send messages with the current insert workflow.
-- They cannot forge edit history, change ownership or bypass the RPC by direct UPDATE.
create function public.nv_guard_chat_message_actions()
returns trigger language plpgsql set search_path='' as $$
begin
  if current_user in ('anon','authenticated') then
    if tg_op='INSERT' then
      if new.nv_previous_body is not null or new.nv_edited_at is not null or new.deleted_at is not null then
        raise exception 'Message history and deletion state are server managed' using errcode='42501';
      end if;
    elsif (new.id,new.conversation_id,new.sender_id,new.created_at,new.body,new.image_url,new.message_type,new.deleted_at,new.nv_previous_body,new.nv_edited_at)
          is distinct from
          (old.id,old.conversation_id,old.sender_id,old.created_at,old.body,old.image_url,old.message_type,old.deleted_at,old.nv_previous_body,old.nv_edited_at) then
      raise exception 'Use the authorized message actions' using errcode='42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.nv_guard_chat_message_actions() from public,anon,authenticated;
create trigger nv_chat_message_actions_guard before insert or update on public.messages
for each row execute function public.nv_guard_chat_message_actions();

create function public.nv_edit_chat_message(p_message_id uuid,p_conversation_id uuid,p_body text,p_expected_edited_at timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_uid uuid := auth.uid();
  v_message public.messages%rowtype;
  v_other uuid;
  v_body text := nullif(btrim(coalesce(p_body,'')),'');
begin
  if v_uid is null or not exists(select 1 from public.profiles p where p.id=v_uid and lower(coalesce(p.account_status,'active'))='active')
     or not public.nv_chat_message_member(p_conversation_id) then
    raise exception 'Message action unavailable' using errcode='42501';
  end if;
  select * into v_message from public.messages m where m.id=p_message_id and m.conversation_id=p_conversation_id
    and m.sender_id=v_uid and m.deleted_at is null and m.moderation_status='visible' for update;
  if not found then raise exception 'Message action unavailable' using errcode='42501'; end if;
  if v_message.nv_edited_at is distinct from p_expected_edited_at then
    raise exception 'Message changed. Reopen it and try again.' using errcode='40001';
  end if;
  -- Keep the existing mutual-follow / blocking requirements for new text.
  if (select count(*) from public.conversation_members where conversation_id=p_conversation_id)<>2 then
    raise exception 'Messaging is unavailable' using errcode='42501';
  end if;
  select cm.user_id into v_other from public.conversation_members cm where cm.conversation_id=p_conversation_id and cm.user_id<>v_uid;
  if v_other is null or coalesce(public.nv_users_blocked(v_uid,v_other),true)
     or not exists(select 1 from public.follows f where f.follower_id=v_uid and f.following_id=v_other)
     or not exists(select 1 from public.follows f where f.follower_id=v_other and f.following_id=v_uid) then
    raise exception 'Messaging is unavailable' using errcode='42501';
  end if;
  if length(coalesce(v_body,''))>10000 or (v_body is null and v_message.image_url is null) then
    raise exception 'Enter a message of up to 10000 characters' using errcode='22023';
  end if;
  if v_message.body is not distinct from v_body then return false; end if;
  if not public.consume_security_rate_limit('chat_message_actions',v_uid::text,60,60) then
    raise exception 'Too many message actions. Try again shortly.' using errcode='P0001';
  end if;
  update public.messages set nv_previous_body=v_message.body,body=v_body,nv_edited_at=clock_timestamp() where id=v_message.id;
  return true;
end;
$$;
revoke all on function public.nv_edit_chat_message(uuid,uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.nv_edit_chat_message(uuid,uuid,text,timestamptz) to authenticated;

create function public.nv_delete_chat_message(p_message_id uuid,p_conversation_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_uid uuid := auth.uid();
  v_message public.messages%rowtype;
  v_cleanup text;
begin
  if v_uid is null or not exists(select 1 from public.profiles p where p.id=v_uid and lower(coalesce(p.account_status,'active'))='active')
     or not public.nv_chat_message_member(p_conversation_id) then
    raise exception 'Message action unavailable' using errcode='42501';
  end if;
  select * into v_message from public.messages m where m.id=p_message_id and m.conversation_id=p_conversation_id
    and m.sender_id=v_uid and m.deleted_at is null and m.moderation_status='visible' for update;
  if not found then raise exception 'Message action unavailable' using errcode='42501'; end if;
  if not public.consume_security_rate_limit('chat_message_actions',v_uid::text,60,60) then
    raise exception 'Too many message actions. Try again shortly.' using errcode='P0001';
  end if;
  -- Preserve the timeline identity and creation time, never the old payload.
  update public.messages set deleted_at=clock_timestamp(),body='This message has been deleted.',
      image_url=null,message_type='text',nv_previous_body=null,nv_edited_at=null where id=v_message.id;
  -- Best-effort client storage cleanup is only offered for an unshared canonical attachment.
  -- The client independently validates the sender/conversation path before removing it.
  if v_message.image_url is not null and not exists (
    select 1 from public.messages m where m.id<>v_message.id and m.deleted_at is null
      and split_part(m.image_url,'?',1)=split_part(v_message.image_url,'?',1)
  ) then v_cleanup:=v_message.image_url; end if;
  return jsonb_build_object('deleted',true,'attachment_url',v_cleanup);
end;
$$;
revoke all on function public.nv_delete_chat_message(uuid,uuid) from public,anon,authenticated;
grant execute on function public.nv_delete_chat_message(uuid,uuid) to authenticated;
commit;
