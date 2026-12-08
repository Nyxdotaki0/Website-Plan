-- Aegis 1.2 first narrow API hardening. Existing files, reads, deletes and bucket visibility unchanged.
-- Frontend primary identity and legacy Profile Studio uploads use auth.uid()/filename.
-- Prevent another browser account from creating or replacing files in an identity namespace.
begin;
do $$ begin
 if not exists(select 1 from pg_class where oid='storage.objects'::regclass and relrowsecurity) then
   raise exception 'Storage RLS required';
 end if;
 if not exists(select 1 from information_schema.columns where table_schema='storage' and table_name='objects' and column_name='owner_id') then
   raise exception 'Storage owner_id required; review hosted schema';
 end if;
 if (select count(*) from storage.buckets where id in ('avatars','banners'))<>2 then
   raise exception 'Expected identity buckets missing';
 end if;
end $$;
create policy aegis12_identity_insert_guard on storage.objects as restrictive for insert to anon, authenticated
with check (bucket_id not in ('avatars','banners') or (
 auth.uid() is not null and split_part(name,'/',1)=auth.uid()::text and name like '%/%'
));
create policy aegis12_identity_update_guard on storage.objects as restrictive for update to anon, authenticated
using (bucket_id not in ('avatars','banners') or (
 auth.uid() is not null and split_part(name,'/',1)=auth.uid()::text and name like '%/%' and owner_id::text=auth.uid()::text
))
with check (bucket_id not in ('avatars','banners') or (
 auth.uid() is not null and split_part(name,'/',1)=auth.uid()::text and name like '%/%' and owner_id::text=auth.uid()::text
));
commit;
-- Emergency rollback only: drop policy aegis12_identity_insert_guard on storage.objects;
-- drop policy aegis12_identity_update_guard on storage.objects;
