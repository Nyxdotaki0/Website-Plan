-- Additive, no legacy bucket changes. Review against hosted preflight first.
begin;
-- The user JWT (not a service token) must carry AAL2 and an active staff role.
create function public.aegis_artwork_review_access(p_name text)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(auth.uid() is not null
 and public.is_nullverse_staff_aal2(auth.uid())
 and p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](webp|png|jpg)$'
 and exists(select 1 from storage.buckets where id='aegis-artwork-private' and not public)
 and exists(select 1 from public.creator_proof_gallery g where g.image_url='/aegis-media/'||p_name and g.owner_id::text=split_part(p_name,'/',1)),false);
$$;
revoke all on function public.aegis_artwork_review_access(text) from public,anon,authenticated;
grant execute on function public.aegis_artwork_review_access(text) to authenticated;
-- Only explicitly named staff mutation RPCs. Preserve effective authenticated and
-- service-role grants even if their original grant came from PUBLIC.
-- This does not change guest read functions, RLS or internal staff checks.
set local search_path=pg_catalog;
do $$
declare f record; a boolean; s boolean;
begin
 for f in select p.oid,p.oid::regprocedure as signature from pg_proc p
  where p.pronamespace='public'::regnamespace and p.prokind='f' and p.proname in (
    'staff_change_user_role','staff_moderate_user','staff_delete_world_permanently',
    'delete_creator_gallery_item_for_moderation','hide_creator_gallery_item_for_moderation',
    'restore_creator_gallery_item_from_moderation','moderate_creator_gallery_item_from_staff',
    'list_hidden_creator_gallery_items_for_moderation')
 loop
  a:=has_function_privilege('authenticated',f.oid,'EXECUTE');
  s:=has_function_privilege('service_role',f.oid,'EXECUTE');
  if a then execute format('grant execute on function %s to authenticated',f.signature); end if;
  if s then execute format('grant execute on function %s to service_role',f.signature); end if;
  execute format('revoke execute on function %s from public, anon',f.signature);
  if has_function_privilege('anon',f.oid,'EXECUTE') or a<>has_function_privilege('authenticated',f.oid,'EXECUTE') or s<>has_function_privilege('service_role',f.oid,'EXECUTE') then
   raise exception 'Unexpected effective API grants: %',f.signature;
  end if;
 end loop;
end $$;
commit;
