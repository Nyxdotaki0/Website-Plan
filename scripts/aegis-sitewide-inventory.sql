-- Read-only for persistent data. Run in SQL Editor, off-peak. Temporary aggregate
-- only: no user identifiers, image URLs or message contents are returned.
-- Counts are cells containing canonical public URL prefixes, not unique objects.
-- Does not find externally hosted, encoded, relative or dynamically constructed URLs.
drop table if exists pg_temp.aegis_reference_inventory;
create temporary table aegis_reference_inventory (
 table_name text, column_name text, bucket text, cells bigint
);
do $$
declare t record;
begin
 for t in select c.oid,n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind in ('r','p') and not c.relispartition
 loop
  execute format($q$
   insert into pg_temp.aegis_reference_inventory
   select %L, j.key,b.id,count(*)
   from %I.%I r cross join lateral jsonb_each(to_jsonb(r)) j
   cross join storage.buckets b
   where b.public and b.id not in ('chat-images','report-evidence','support-evidence')
   and jsonb_typeof(j.value) in ('string','array','object')
   and strpos(j.value::text,'https://baaygzddafopihtxyyjq.supabase.co/storage/v1/object/public/'||b.id||'/')>0
   group by j.key,b.id
  $q$,t.relname,t.nspname,t.relname);
 end loop;
end $$;
select b.id as bucket,b.public,(select count(*) from storage.objects o where o.bucket_id=b.id) as objects,
 coalesce((select jsonb_agg(jsonb_build_object('table',r.table_name,'column',r.column_name,'cells',r.cells) order by r.table_name,r.column_name) from pg_temp.aegis_reference_inventory r where r.bucket=b.id),'[]'::jsonb) as reference_locations
from storage.buckets b where b.id not in ('chat-images','report-evidence','support-evidence') order by b.id;
