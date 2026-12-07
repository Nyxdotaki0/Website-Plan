-- Durable sender-scoped attachment cleanup; does not change bucket visibility.
begin;
-- Refuse partial deployments or roles unable to inspect Storage metadata.
do $$
begin
  if to_regprocedure('public.nv_delete_chat_message(uuid,uuid)') is null
     or to_regprocedure('public.aegis11_chat_access(text,boolean)') is null
     or not exists(select 1 from storage.buckets where id='chat-images') then
    raise exception 'Expected chat actions and Aegis chat storage policies are missing';
  end if;
  if exists(select 1 from pg_class c where c.oid in ('public.messages'::regclass,'public.profiles'::regclass,'public.conversation_members'::regclass,'storage.objects'::regclass)
    and not (exists(select 1 from pg_roles where rolname=current_user and (rolsuper or rolbypassrls))
       or (pg_has_role(current_user,c.relowner,'USAGE') and not c.relforcerowsecurity))) then
    raise exception 'Migration role cannot safely inspect chat and Storage rows';
  end if;
end $$;
create table public.nv_chat_attachment_cleanup (
  message_id uuid primary key,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  conversation_id uuid not null,
  object_path text not null unique,
  queued_at timestamptz not null default now(),
  completed_at timestamptz
);
alter table public.nv_chat_attachment_cleanup enable row level security;
revoke all on table public.nv_chat_attachment_cleanup from public,anon,authenticated;

-- Match only the exact URL format produced by the existing chat uploader.
create function public.nv_chat_cleanup_path(p_url text,p_sender uuid,p_conversation uuid)
returns text language sql immutable set search_path='' as $$
  select case when split_part(coalesce(p_url,''),'?',1) ~
    ('^https://baaygzddafopihtxyyjq[.]supabase[.]co/storage/v1/object/public/chat-images/'||p_sender::text||'/'||p_conversation::text||'/[a-zA-Z0-9_-]+-chat[.]webp$')
  then substring(split_part(p_url,'?',1) from length('https://baaygzddafopihtxyyjq.supabase.co/storage/v1/object/public/chat-images/')+1) end;
$$;
revoke all on function public.nv_chat_cleanup_path(text,uuid,uuid) from public,anon,authenticated;

-- Serialize new canonical references with retirement of the same path.
-- Keep completed records so an old attachment reference cannot be reintroduced.
create function public.nv_chat_cleanup_record()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_path text; v_ref text;
begin
  if tg_op='UPDATE' and old.deleted_at is null and new.deleted_at is not null and new.image_url is null then
    v_path:=public.nv_chat_cleanup_path(old.image_url,old.sender_id,old.conversation_id);
    if v_path is not null then
      perform pg_advisory_xact_lock(hashtextextended('nv-chat-cleanup:'||v_path,0));
      v_ref:='https://baaygzddafopihtxyyjq.supabase.co/storage/v1/object/public/chat-images/'||v_path;
      if not exists(select 1 from public.messages m where m.id<>old.id and m.deleted_at is null and split_part(m.image_url,'?',1)=v_ref) then
        insert into public.nv_chat_attachment_cleanup(message_id,owner_id,conversation_id,object_path)
        values(old.id,old.sender_id,old.conversation_id,v_path) on conflict(object_path) do nothing;
      end if;
    end if;
  end if;
  -- Any new reference to a retired path is rejected, even if inserted through another message.
  if new.deleted_at is null and new.image_url is not null then
    v_ref:=split_part(new.image_url,'?',1);
    if v_ref ~ '^https://baaygzddafopihtxyyjq[.]supabase[.]co/storage/v1/object/public/chat-images/[0-9a-f-]{36}/[0-9a-f-]{36}/[a-zA-Z0-9_-]+-chat[.]webp$' then
      v_path:=substring(v_ref from length('https://baaygzddafopihtxyyjq.supabase.co/storage/v1/object/public/chat-images/')+1);
      perform pg_advisory_xact_lock(hashtextextended('nv-chat-cleanup:'||v_path,0));
      if exists(select 1 from public.nv_chat_attachment_cleanup q where q.object_path=v_path) then
        raise exception 'This attachment has been retired; upload a new image' using errcode='42501';
      end if;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.nv_chat_cleanup_record() from public,anon,authenticated;
create trigger nv_chat_cleanup_record before insert or update of image_url,deleted_at on public.messages
for each row execute function public.nv_chat_cleanup_record();

-- Prevent browser uploads/updates from recreating a retired object. Do not broaden existing permissions.
create function public.nv_chat_attachment_not_retired(p_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select case when split_part(p_name,'/',1)=auth.uid()::text then not exists(select 1 from public.nv_chat_attachment_cleanup q where q.object_path=p_name) else true end;
$$;
revoke all on function public.nv_chat_attachment_not_retired(text) from public,anon,authenticated;
grant execute on function public.nv_chat_attachment_not_retired(text) to authenticated;
create policy nv_chat_retired_insert_guard on storage.objects as restrictive for insert to authenticated
with check (bucket_id<>'chat-images' or public.nv_chat_attachment_not_retired(name));
create policy nv_chat_retired_update_guard on storage.objects as restrictive for update to authenticated
using (bucket_id<>'chat-images' or public.nv_chat_attachment_not_retired(name))
with check (bucket_id<>'chat-images' or public.nv_chat_attachment_not_retired(name));

-- Only the Edge Function (after verifying the JWT) can ask for pending work.
-- No client path or arbitrary bucket input. Recheck membership, ownership and live references.
create function public.nv_chat_cleanup_jobs(p_actor uuid,p_conversation uuid)
returns table(message_id uuid,object_path text) language sql stable security definer set search_path='' as $$
  select q.message_id,q.object_path from public.nv_chat_attachment_cleanup q
  where q.owner_id=p_actor and q.conversation_id=p_conversation and q.completed_at is null
    and exists(select 1 from public.profiles p where p.id=p_actor and lower(coalesce(p.account_status,'active'))='active')
    and exists(select 1 from public.conversation_members cm where cm.user_id=p_actor and cm.conversation_id=p_conversation)
    and public.nv_chat_cleanup_path('https://baaygzddafopihtxyyjq.supabase.co/storage/v1/object/public/chat-images/'||q.object_path,p_actor,p_conversation)=q.object_path
    and not exists(select 1 from public.messages m where m.deleted_at is null and split_part(m.image_url,'?',1)='https://baaygzddafopihtxyyjq.supabase.co/storage/v1/object/public/chat-images/'||q.object_path)
  order by q.queued_at limit 11;
$$;
revoke all on function public.nv_chat_cleanup_jobs(uuid,uuid) from public,anon,authenticated;
grant execute on function public.nv_chat_cleanup_jobs(uuid,uuid) to service_role;

-- Only mark successful Storage API calls complete after metadata absence is independently checked.
create function public.nv_chat_cleanup_complete(p_actor uuid,p_conversation uuid,p_message uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.nv_chat_attachment_cleanup q set completed_at=coalesce(q.completed_at,now())
  where q.owner_id=p_actor and q.conversation_id=p_conversation and q.message_id=p_message
    and not exists(select 1 from storage.objects o where o.bucket_id='chat-images' and o.name=q.object_path)
    and not exists(select 1 from public.messages m where m.deleted_at is null and split_part(m.image_url,'?',1)='https://baaygzddafopihtxyyjq.supabase.co/storage/v1/object/public/chat-images/'||q.object_path);
  return found;
end;
$$;
revoke all on function public.nv_chat_cleanup_complete(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.nv_chat_cleanup_complete(uuid,uuid,uuid) to service_role;
commit;
