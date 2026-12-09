// Local operator only. Reads objects and emits SQL; never writes to Supabase.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,dirname,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {createApi,imageType} from './aegis-gallery-migrate.mjs';
import {requireLegacyRole,inventory,stageCandidate} from './aegis-sitewide-stage.mjs';
import {actualGalleryTarget,reviewPlans} from './aegis12-batch-stage.mjs';
const project='https://baaygzddafopihtxyyjq.supabase.co';
const sha=b=>createHash('sha256').update(b).digest('hex');
const eq=(a,b,ks)=>ks.every(k=>a?.[k]===b?.[k]);
const gkeys=['id','owner','source','bucket','sourcePath','target','reference','ext'];
const pkeys=['id','owner','bucket','sourcePath','target','reference','ext','profileCandidate'];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const load=async f=>JSON.parse((await readFile(f,'utf8')).replace(/^\uFEFF/,''));
async function optional(f){try{return await load(f);}catch(e){if(e.code==='ENOENT')return null;throw e;}}
export function verifyBytes(j,original,copy){if(!/^[0-9a-f]{64}$/.test(j.sha256)||!Number.isSafeInteger(j.size)||!imageType(original,j.ext)||original.length!==j.size||copy.length!==j.size||sha(original)!==j.sha256||sha(copy)!==j.sha256)throw Error('Original/private checksum or format mismatch.');}
export function makeSql(targets){
 if(!Array.isArray(targets)||targets.length!==63||targets.filter(t=>t.kind==='gallery').length!==31||targets.filter(t=>t.kind==='profile').length!==32)throw Error('Expected reviewed 31 gallery and 32 profile targets.');
 const keys=new Set();for(const t of targets){
  if(!uuid.test(t.owner)||!['gallery','profile'].includes(t.kind)||!t.source.startsWith(project+'/storage/v1/object/public/')||t.source!==project+'/storage/v1/object/public/'+t.bucket+'/'+t.sourcePath||!t.sourcePath.startsWith(t.owner+'/')||!t.target.startsWith(t.owner+'/')||!t.reference.startsWith('/aegis-media/')||!['image_url','avatar_url','banner_url'].includes(t.field)||!uuid.test(t.rowId)||!['png','jpg','webp'].includes(t.ext)||!new RegExp('^[0-9a-f-]{36}/(?:profile/)?[0-9a-f-]{36}\\.(png|jpg|webp)$').test(t.target))throw Error('Invalid activation target.');
  if(t.kind==='gallery'?(t.field!=='image_url'||t.reference!=='/aegis-media/'+t.target||!['creator-gallery','creator-proof-gallery'].includes(t.bucket)||typeof t.locked!=='boolean'||!['root','folder'].includes(t.scope)||t.access!=='normal-creator-access'):(t.rowId!==t.owner||t.field!==(t.bucket==='avatars'?'avatar_url':'banner_url')||!['avatars','banners'].includes(t.bucket)||t.reference!=='/aegis-media/profile/'+t.target.replace('/profile/','/')))throw Error('Unexpected target scope.');
  const k=t.kind+'/'+t.rowId+'/'+t.field;if(keys.has(k))throw Error('Duplicate primary field.');keys.add(k);
 }
 const json=JSON.stringify(targets).replaceAll("'","''");
 const body=`do $activation$
declare
 targets jsonb := '${json}'::jsonb;
 t jsonb; g public.creator_proof_gallery%rowtype; p public.profiles%rowtype;
 owner_id_value uuid; row_id_value uuid; src text; ref text; path text;
 expected_guest boolean; n integer; gallery_total integer:=0; profile_total integer:=0;
begin
 perform set_config('lock_timeout','5s',true);
 lock table public.profiles, public.creator_gallery_folders, public.creator_proof_gallery in share row exclusive mode;
 if not exists(select 1 from storage.buckets where id='aegis-artwork-private' and not public) then raise exception 'Private bucket missing'; end if;
 for t in select value from jsonb_array_elements(targets) loop
  owner_id_value:=(t->>'owner')::uuid; row_id_value:=(t->>'rowId')::uuid;
  src:=t->>'source'; ref:=t->>'reference'; path:=t->>'target';
  if not exists(select 1 from storage.objects where bucket_id='aegis-artwork-private' and name=path) or not exists(select 1 from storage.objects where bucket_id=t->>'bucket' and name=t->>'sourcePath') then raise exception 'Storage record missing: %',row_id_value; end if;
  select * into p from public.profiles where id=owner_id_value;
  if not found or p.account_status is distinct from 'active' or coalesce(p.profile_visibility,'') not in ('public','private') then raise exception 'Creator status changed: %',owner_id_value; end if;
  if t->>'kind'='gallery' then
   select * into g from public.creator_proof_gallery where id=row_id_value;
   if not found or g.owner_id is distinct from owner_id_value or g.image_url is distinct from src or g.visibility is distinct from 'public' or g.moderation_status is distinct from 'approved' or g.age_rating is distinct from 'all_ages' or g.censor_mode is distinct from 'none' or coalesce(to_jsonb(g.content_warnings),'null'::jsonb)<>'[]'::jsonb or g.showcase_locked is distinct from (t->>'locked')::boolean or (g.folder_id is null) is distinct from (t->>'scope'='root') or public.aegis_gallery_folder_public(g.folder_id,g.owner_id) is not true then raise exception 'Gallery scope/reference changed: %',row_id_value; end if;
   expected_guest:=p.profile_visibility='public' and g.aegis_account_only is false;
   update public.creator_proof_gallery set image_url=ref where id=row_id_value and image_url=src and owner_id=owner_id_value;
   get diagnostics n=row_count; if n<>1 then raise exception 'Gallery update failed'; end if;
   if public.aegis_artwork_pilot_access(path,owner_id_value) is not true or public.aegis_artwork_pilot_access(path,null::uuid) is distinct from expected_guest then raise exception 'Gallery gateway permission check failed: %',row_id_value; end if;
   gallery_total:=gallery_total+1;
  else
   if t->>'field'='avatar_url' then
    update public.profiles set avatar_url=ref where id=owner_id_value and avatar_url=src;
   elsif t->>'field'='banner_url' then
    update public.profiles set banner_url=ref where id=owner_id_value and banner_url=src;
   else raise exception 'Unexpected profile field'; end if;
   get diagnostics n=row_count; if n<>1 then raise exception 'Profile reference changed: %',owner_id_value; end if;
   if public.aegis_profile_media_access(path,owner_id_value) is not true or public.aegis_profile_media_access(path,null::uuid) is distinct from (p.profile_visibility='public') then raise exception 'Profile gateway permission check failed: %',owner_id_value; end if;
   profile_total:=profile_total+1;
  end if;
 end loop;
 -- Recheck final primary references, including effects of existing triggers.
 for t in select value from jsonb_array_elements(targets) loop
  if t->>'kind'='gallery' then
   if not exists(select 1 from public.creator_proof_gallery cg where cg.id=(t->>'rowId')::uuid and cg.image_url=t->>'reference') then raise exception 'Final gallery mismatch'; end if;
  else
   if not exists(select 1 from public.profiles pr where pr.id=(t->>'owner')::uuid and to_jsonb(pr)->>(t->>'field')=t->>'reference') then raise exception 'Final profile mismatch'; end if;
  end if;
 end loop;
 if gallery_total<>31 or profile_total<>32 then raise exception 'Unexpected activation count'; end if;
end;
$activation$;`;
 const verify=`with targets as (select value t from jsonb_array_elements('${json}'::jsonb)) select t->>'kind' as scope, count(*) as total, count(*) filter(where case when t->>'kind'='gallery' then exists(select 1 from public.creator_proof_gallery g where g.id=(t->>'rowId')::uuid and g.image_url=t->>'reference') else exists(select 1 from public.profiles pr where pr.id=(t->>'owner')::uuid and to_jsonb(pr)->>(t->>'field')=t->>'reference') end) as activated from targets group by 1 order by 1;`;
 return {rehearse:'begin;\n'+body+'\nrollback;\n',activate:body+'\n',verify};
}
async function main(){
 const [gf,pf,...rest]=process.argv.slice(2);if(rest.length||!gf||!pf)throw Error('Pass exact gallery and sitewide manifest paths.');
 const gpath=resolve(gf),ppath=resolve(pf);if(dirname(gpath)!==resolve('backups/aegis-gallery')||!/^expanded-plan-\d+\.json$/.test(basename(gpath))||dirname(ppath)!==resolve('backups/aegis-sitewide')||!/^plan-\d+\.json$/.test(basename(ppath)))throw Error('Unexpected manifest path.');
 const {g,p}=reviewPlans(await load(gpath),await load(ppath));if(g.length!==41||p.length!==38)throw Error('Manifest count changed.');
 const key=requireLegacyRole(process.env.SUPABASE_SERVICE_ROLE_KEY),api=createApi(key),targets=[];
 for(const [route,extra] of [['status',{enabled:true,uploads:true,expanded:true}],['profile-status',{uploads:true}]]){const r=await fetch('https://nullverse.dev/aegis-media/'+route,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});if(!r.ok||!eq(await r.json(),extra,Object.keys(extra)))throw Error('Production gateway flags not ready.');}
 const live=new Map((await inventory(key)).map(stageCandidate).filter(Boolean).map(c=>[c.id,c]));
 for(const plan of g){const j=await optional(resolve('backups/aegis-gallery-expanded',plan.id+'.json'));if(!j)continue;if(j.phase!=='copied'||!eq(j,plan,['scope','locked','access'])||j.sourceExt!==plan.candidate.ext||!eq(j,plan.candidate,['id','owner','source','bucket','sourcePath']))throw Error('Unexpected gallery journal.');const original=await api.readObject(j.bucket,j.sourcePath),actual=actualGalleryTarget(plan.candidate,original);if(!actual||!eq(j,actual,gkeys))throw Error('Gallery target differs from reviewed plan.');verifyBytes(j,original,await api.readObject('aegis-artwork-private',j.target));targets.push({...Object.fromEntries(gkeys.map(k=>[k,j[k]])),kind:'gallery',rowId:j.id,field:'image_url',scope:j.scope,locked:j.locked,access:j.access});console.log('Verified gallery '+targets.length);}
 for(const plan of p){const j=await optional(resolve('backups/aegis-sitewide',plan.id+'.json'));if(!j)continue;if(j.phase!=='copied'||!eq(j,plan,pkeys)||!eq(j,live.get(j.id),pkeys))throw Error('Profile journal or live inventory changed.');const original=await api.readObject(j.bucket,j.sourcePath);verifyBytes(j,original,await api.readObject('aegis-artwork-private',j.target));const source=project+'/storage/v1/object/public/'+j.bucket+'/'+j.sourcePath;targets.push({...Object.fromEntries(pkeys.map(k=>[k,j[k]])),source,kind:'profile',rowId:j.owner,field:j.bucket==='avatars'?'avatar_url':'banner_url'});console.log('Verified total '+targets.length);}
 const sql=makeSql(targets),dir=resolve('backups/aegis12-activation');await mkdir(dir,{recursive:true});for(const [name,body] of Object.entries(sql))await writeFile(resolve(dir,name+'.sql'),body,{mode:0o600});await writeFile(resolve(dir,'targets.json'),JSON.stringify(targets,null,2),{mode:0o600});console.log('PREPARED 63 VERIFIED PRIMARY REFERENCES. No production writes. SQL files: '+dir);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});
