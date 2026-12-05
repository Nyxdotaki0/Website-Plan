-- Read-only, single result. Run BEFORE installing migration 202612040004.
select jsonb_build_object(
 'existing_buckets',(select jsonb_agg(jsonb_build_object('id',b.id,'public',b.public,'objects',(select count(*) from storage.objects o where o.bucket_id=b.id)) order by b.id) from storage.buckets b),
 'storage_rls',(select relrowsecurity from pg_class where oid='storage.objects'::regclass),
 'gallery_rls',(select relrowsecurity from pg_class where oid='public.creator_proof_gallery'::regclass),
 'gallery_columns',(select jsonb_agg(jsonb_build_object('name',column_name,'type',data_type) order by column_name) from information_schema.columns where table_schema='public' and table_name='creator_proof_gallery' and column_name in ('id','owner_id','image_url','visibility','moderation_status','folder_id','age_rating','censor_mode','content_warnings','showcase_locked')),
 'profile_columns',(select jsonb_agg(jsonb_build_object('name',column_name,'type',data_type) order by column_name) from information_schema.columns where table_schema='public' and table_name='profiles' and column_name in ('id','account_status','age_role','profile_completed')),
 'creator_access_helper',(select pg_get_functiondef(oid) from pg_proc where oid=to_regprocedure('public.nv_can_access_creator_as(uuid,uuid)')),
 'beta_role_helper',(select pg_get_functiondef(oid) from pg_proc where oid=to_regprocedure('public.get_my_beta_role()')),
 'gallery_policies',(select jsonb_agg(to_jsonb(p) order by p.policyname) from pg_policies p where schemaname='public' and tablename='creator_proof_gallery'),
 'storage_policies',(select jsonb_agg(to_jsonb(p) order by p.policyname) from pg_policies p where schemaname='storage' and tablename='objects')
) as preflight;
