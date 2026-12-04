-- Emergency only: restore pre-1.1 RLS policy set (does not alter bucket visibility or files).
-- Prefer fixing forward. Removing guards weakens protection. Do not use if chat is private
-- until you have reviewed old policies; do not make private chats public as a routine rollback.
begin;
drop policy if exists aegis11_no_media_enumeration on storage.objects;
drop policy if exists aegis11_chat_no_signed_links on storage.objects;
drop policy if exists aegis11_chat_anon_deny on storage.objects;
drop policy if exists aegis11_chat_read_guard on storage.objects;
drop policy if exists aegis11_chat_insert_guard on storage.objects;
drop policy if exists aegis11_chat_update_guard on storage.objects;
drop policy if exists aegis11_chat_delete_guard on storage.objects;
drop policy if exists aegis11_chat_read on storage.objects;
drop policy if exists aegis11_chat_insert on storage.objects;
drop policy if exists aegis11_chat_update on storage.objects;
drop policy if exists aegis11_chat_delete on storage.objects;
drop function if exists public.aegis11_chat_access(text,boolean);
drop function if exists public.aegis11_content_overview();
commit;
-- Migration history still records the forward migration; use a new corrective migration for reapplication.
