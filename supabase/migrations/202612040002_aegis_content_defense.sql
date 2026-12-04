-- Aegis 1.1 stage 1. Changes RLS, NOT bucket visibility or file bytes.
-- Review scripts/aegis11-preflight.sql first. Cut over chat-images only after preview + main tests.
begin;
do $$ begin
  if to_regprocedure('storage.allow_only_operation(text)') is null then
    raise exception 'Aegis 1.1 requires storage.allow_only_operation(text); stop and review hosted Storage version';
  end if;
  if not exists(select 1 from storage.buckets where id='chat-images') then
    raise exception 'Expected chat-images bucket missing';
  end if;
  if not exists(select 1 from pg_class where oid='storage.objects'::regclass and relrowsecurity) then
    raise exception 'Storage RLS is not enabled';
  end if;
end $$;

-- Deny enumeration via the Storage listing APIs without disturbing direct public reads,
-- uploads, upserts, deletes, or evidence buckets. Restrictive policies AND with old policies.
-- Staff should use the dashboard/service-role tooling, not browser listing.
create policy aegis11_no_media_enumeration on storage.objects as restrictive for select to anon, authenticated
using (bucket_id not in ('avatars','banners','chat-images','creator-gallery','creator-proof-gallery','profiles','world-backgrounds','world-card-images','world-covers','world-images','world-index-images','world-section-card-images')
       or not (storage.allow_only_operation('object.list') or storage.allow_only_operation('object.list_v2') or storage.allow_only_operation('storage.s3.object.list')));

-- Match the existing sender/conversation/filename structure, without trusting caller-supplied IDs.
-- SECURITY DEFINER avoids recursive membership RLS. No private data returned, only a boolean for auth.uid().
create function public.aegis11_chat_access(p_name text, p_owner_only boolean default false)
returns boolean language sql stable security definer set search_path = '' as $$
 select coalesce(
   auth.uid() is not null
   and p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-zA-Z0-9_-]+-chat[.]webp$'
   and exists (select 1 from public.profiles p where p.id=auth.uid() and lower(coalesce(p.account_status,'active'))='active')
   and exists (select 1 from public.conversation_members cm where cm.user_id=auth.uid() and cm.conversation_id::text=split_part(p_name,'/',2))
   and (split_part(p_name,'/',1)=auth.uid()::text or (not p_owner_only and exists (
     select 1 from public.messages m
      where m.conversation_id::text=split_part(p_name,'/',2)
        and m.sender_id::text=split_part(p_name,'/',1)
        and m.deleted_at is null and m.moderation_status='visible'
        and split_part(m.image_url,'?',1)='https://baaygzddafopihtxyyjq.supabase.co/storage/v1/object/public/chat-images/'||p_name
   ))), false);
$$;
revoke all on function public.aegis11_chat_access(text,boolean) from public,anon,authenticated;
grant execute on function public.aegis11_chat_access(text,boolean) to authenticated;

-- A chat reader uses authenticated requests, not bearer URLs that can be shared.
-- Existing signed URLs created before this policy may remain usable until expiry/cache invalidation.
create policy aegis11_chat_no_signed_links on storage.objects as restrictive for select to authenticated
using (bucket_id <> 'chat-images' or not (storage.allow_only_operation('object.sign') or storage.allow_only_operation('object.sign_many')));

-- Even broad legacy policies cannot grant these operations to nonparticipants.
-- Explicit anonymous denial, without granting anon execution of the helper.
create policy aegis11_chat_anon_deny on storage.objects as restrictive for all to anon
using (bucket_id <> 'chat-images') with check (bucket_id <> 'chat-images');
create policy aegis11_chat_read_guard on storage.objects as restrictive for select to authenticated
using (case when bucket_id='chat-images' then public.aegis11_chat_access(name,false) else true end);
create policy aegis11_chat_insert_guard on storage.objects as restrictive for insert to authenticated
with check (case when bucket_id='chat-images' then public.aegis11_chat_access(name,true) else true end);
create policy aegis11_chat_update_guard on storage.objects as restrictive for update to authenticated
using (case when bucket_id='chat-images' then public.aegis11_chat_access(name,true) else true end)
with check (case when bucket_id='chat-images' then public.aegis11_chat_access(name,true) else true end);
create policy aegis11_chat_delete_guard on storage.objects as restrictive for delete to authenticated
using (case when bucket_id='chat-images' then public.aegis11_chat_access(name,true) else true end);

-- Permissive policies grant only the scoped rights necessary for both old and new chat clients.
create policy aegis11_chat_read on storage.objects for select to authenticated
using (bucket_id='chat-images' and public.aegis11_chat_access(name,false));
create policy aegis11_chat_insert on storage.objects for insert to authenticated
with check (bucket_id='chat-images' and public.aegis11_chat_access(name,true));
create policy aegis11_chat_update on storage.objects for update to authenticated
using (bucket_id='chat-images' and public.aegis11_chat_access(name,true))
with check (bucket_id='chat-images' and public.aegis11_chat_access(name,true));
create policy aegis11_chat_delete on storage.objects for delete to authenticated
using (bucket_id='chat-images' and public.aegis11_chat_access(name,true));

-- Read-only status; report installed policies, not assumed enforcement or live test success.
create function public.aegis11_content_overview()
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or not coalesce(public.is_nullverse_void_architect_aal2(auth.uid()),false) then
   raise exception 'Active Void Architect MFA required' using errcode='42501';
 end if;
 select jsonb_build_object(
  'chat_public',(select b.public from storage.buckets b where b.id='chat-images'),
  'enumeration_policy',exists(select 1 from pg_catalog.pg_policies where schemaname='storage' and tablename='objects' and policyname='aegis11_no_media_enumeration' and permissive='RESTRICTIVE'),
  'chat_guard_count',(select count(*) from pg_catalog.pg_policies where schemaname='storage' and tablename='objects' and policyname in ('aegis11_chat_anon_deny','aegis11_chat_read_guard','aegis11_chat_insert_guard','aegis11_chat_update_guard','aegis11_chat_delete_guard') and permissive='RESTRICTIVE'),
  'chat_signing_restricted',exists(select 1 from pg_catalog.pg_policies where schemaname='storage' and tablename='objects' and policyname='aegis11_chat_no_signed_links' and permissive='RESTRICTIVE'),
  'storage_rls',(select relrowsecurity from pg_catalog.pg_class where oid='storage.objects'::regclass),
  'public_buckets',(select count(*) from storage.buckets where public),
  'chat_objects',(select count(*) from storage.objects where bucket_id='chat-images')
 ) into result;
 return result;
end $$;
revoke all on function public.aegis11_content_overview() from public,anon,authenticated;
grant execute on function public.aegis11_content_overview() to authenticated;
commit;
