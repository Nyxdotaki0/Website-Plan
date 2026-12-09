// Local read-only production preflight. No storage or database mutations.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {createApi} from './aegis-gallery-migrate.mjs';
import {requireLegacyRole} from './aegis-sitewide-stage.mjs';
import {makeSql,verifyBytes} from './aegis12-prepare-activation.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const keys=['id','owner','bucket','sourcePath','target','reference','ext','source','kind','rowId','field'];
const load=async p=>JSON.parse((await readFile(p,'utf8')).replace(/^\uFEFF/,''));
export function validate(targets){
 makeSql(targets); // Existing activation manifest validation, no SQL executed.
 const canonical=targets.map(t=>keys.map(k=>t[k])).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
 if(hash(JSON.stringify(canonical))!=='6a1868f21052a1fe31e810c1f27672ee271829adc3563d30d1a94df23b23ab45')throw Error('Manifest differs from the audited 63 targets. Stop.');
}
export async function preserve(file,bytes){
 try{await writeFile(file,bytes,{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;}
 const saved=await readFile(file);if(!saved.equals(bytes))throw Error('Existing recovery file conflicts; preserve it and inspect.');
}
export function auditSql(targets){
 validate(targets);
 const json=JSON.stringify(targets).replaceAll("'","''");
 return `begin transaction read only;
set local statement_timeout='120s';
do $check$
declare targets jsonb := '${json}'::jsonb; t jsonb; s record; hit boolean; n int;
begin
 if to_regclass('aegis_batch_repair_20261208.original_rows') is null then raise exception 'Previous reference repair backup missing; do not retire'; end if;
 select count(*) into n from aegis_batch_repair_20261208.original_rows where source_table='nv_content_activity';
 if n<>45 then raise exception 'Unexpected activity backup count: %',n; end if;
 select count(*) into n from aegis_batch_repair_20261208.original_rows where source_table='creator_gallery_item_layouts';
 if n<>2 then raise exception 'Unexpected layout backup count: %',n; end if;
 if not exists(select 1 from storage.buckets where id='aegis-artwork-private' and not public) then raise exception 'Protected bucket missing or public'; end if;
 for t in select value from jsonb_array_elements(targets) loop
  if not exists(select 1 from storage.objects where bucket_id='aegis-artwork-private' and name=t->>'target') or not exists(select 1 from storage.objects where bucket_id=t->>'bucket' and name=t->>'sourcePath') then raise exception 'Storage record changed: %',t->>'id'; end if;
  if t->>'kind'='gallery' then
   if not exists(select 1 from public.creator_proof_gallery g where g.id=(t->>'rowId')::uuid and g.owner_id=(t->>'owner')::uuid and g.image_url=t->>'reference') then raise exception 'Gallery reference changed: %',t->>'id'; end if;
   if public.aegis_artwork_pilot_access(t->>'target',(t->>'owner')::uuid) is not true then raise exception 'Gallery owner gateway denied: %',t->>'id'; end if;
  else
   if not exists(select 1 from public.profiles p where p.id=(t->>'owner')::uuid and to_jsonb(p)->>(t->>'field')=t->>'reference') then raise exception 'Profile reference changed: %',t->>'id'; end if;
   if public.aegis_profile_media_access(t->>'target',(t->>'owner')::uuid) is not true then raise exception 'Profile owner gateway denied: %',t->>'id'; end if;
  end if;
 end loop;
 for s in select schemaname,tablename from pg_tables where schemaname='public' loop
  execute format('select exists(select 1 from %I.%I r cross join lateral jsonb_array_elements($1) t(value) where strpos(to_jsonb(r)::text,t.value->>''sourcePath'')>0)',s.schemaname,s.tablename) into hit using targets;
  if hit then raise exception 'Legacy reference remains in %',s.tablename; end if;
 end loop;
end;
$check$;
select 'RETIREMENT DATABASE PREFLIGHT PASSED' as status, 63 as active_assets, 0 as legacy_reference_hits, (select count(*) from pg_tables where schemaname='public') as tables_scanned;
rollback;\n`;
}
async function main(){
 if(process.argv.length!==2||!process.env.LOCALAPPDATA)throw Error('Run from Website on Windows, with LOCALAPPDATA set.');
 const targets=await load(resolve('backups/aegis12-activation/targets.json'));validate(targets);
 const key=requireLegacyRole(process.env.SUPABASE_SERVICE_ROLE_KEY);
 const api=createApi(key,(url,opts)=>{const u=new URL(url);u.searchParams.set('aegisCheck',randomUUID());return fetch(u,{...opts,cache:'no-store'});});
 for(const [route,flags] of [['status',['enabled','uploads','expanded']],['profile-status',['uploads']]]){
  const r=await fetch('https://nullverse.dev/aegis-media/'+route+'?check='+randomUUID(),{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('Production gateway unavailable');const j=await r.json();if(flags.some(k=>j[k]!==true))throw Error('Production gateway not enabled');
 }
 const dir=resolve(process.env.LOCALAPPDATA,'Nullverse','AegisRetirement','20261208-batch63');await mkdir(dir,{recursive:true});
 let total=0;
 for(const t of targets){
  const journal=await load(resolve(t.kind==='gallery'?'backups/aegis-gallery-expanded':'backups/aegis-sitewide',t.id+'.json'));
  const compare=['id','owner','bucket','sourcePath','target','reference','ext'];
  if(journal.phase!=='copied'||compare.some(k=>journal[k]!==t[k])||(t.kind==='gallery'&&journal.source!==t.source))throw Error('Staging journal changed: '+t.id);
  const original=await api.readObject(t.bucket,t.sourcePath);const copy=await api.readObject('aegis-artwork-private',t.target);verifyBytes(journal,original,copy);
  await preserve(resolve(dir,t.id+'.'+t.ext),original);
  await preserve(resolve(dir,t.id+'.json'),Buffer.from(JSON.stringify({...t,sha256:journal.sha256,size:journal.size,phase:'recovery-verified'},null,2)));
  console.log('Recovery verified '+(++total)+'/63');
 }
 const sql=resolve(dir,'verify-before-retirement.sql');await preserve(sql,Buffer.from(auditSql(targets)));
 console.log('RECOVERY VERIFIED: 63/63. No remote writes.');console.log('SQL: '+sql);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});
