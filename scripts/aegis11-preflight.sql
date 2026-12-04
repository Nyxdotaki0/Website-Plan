-- READ ONLY. Run as project administrator in Supabase SQL Editor before applying 1.1.
-- Do not post any sensitive output publicly. No message bodies, usernames, IDs, or object paths selected.
select to_regprocedure('storage.allow_only_operation(text)') is not null as storage_operation_helper_available,
       (select relrowsecurity from pg_class where oid='storage.objects'::regclass) as storage_rls_enabled;
select b.id as bucket, b.public, count(o.id) as objects
from storage.buckets b left join storage.objects o on o.bucket_id=b.id group by b.id,b.public order by b.id;

-- Current source uses exactly this stable URL/path format. Unknown legacy references must be reviewed.
with attachments as (
 select sender_id,conversation_id,split_part(image_url,'?',1) as reference
 from public.messages where image_url is not null and image_url<>'' and deleted_at is null and moderation_status='visible'
), refs as (
 select *, substring(reference from '^https://baaygzddafopihtxyyjq[.]supabase[.]co/storage/v1/object/public/chat-images/(.*)$') as object_name from attachments
)
select count(*) as attachment_references,
 count(*) filter(where object_name is null or object_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[a-zA-Z0-9_-]+-chat[.]webp$'
       or split_part(object_name,'/',1) is distinct from sender_id::text or split_part(object_name,'/',2) is distinct from conversation_id::text) as incompatible_references,
 count(*) filter(where object_name is not null and not exists(select 1 from storage.objects o where o.bucket_id='chat-images' and o.name=refs.object_name)) as missing_objects
from refs;

-- Review membership policies especially INSERT/UPDATE: client must not be able to join arbitrary conversations.
select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
from pg_policies where (schemaname='storage' and tablename='objects')
 or (schemaname='public' and tablename in ('messages','conversations','conversation_members','profiles','worlds','world_additions','creator_proof_gallery'))
order by schemaname,tablename,policyname;

-- Direct Data API inventory: RLS flags, exposed roles, and view settings. Grants alone do not prove row exposure.
select n.nspname,c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity,c.reloptions,
 has_table_privilege('anon',c.oid,'SELECT') as anon_select,
 has_table_privilege('authenticated',c.oid,'SELECT') as authenticated_select
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relkind in ('r','p','v','m') order by c.relname;
select n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) as arguments,p.prosecdef,
 has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
 has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prosecdef order by p.proname;
