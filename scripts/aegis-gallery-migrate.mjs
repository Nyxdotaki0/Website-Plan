// Local operator only. Never deploy this script or store service credentials in Git.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const PROJECT='https://baaygzddafopihtxyyjq.supabase.co';
const PRIVATE='aegis-artwork-private';
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX=12582912;
const fields='id,owner_id,image_url,folder_id,age_rating,censor_mode,content_warnings,showcase_locked,visibility,moderation_status,updated_at,aegis_account_only';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export function candidate(row){
 if(!ID.test(row?.id)||!ID.test(row?.owner_id)||row.folder_id!==null||row.age_rating!=='all_ages'||row.censor_mode!=='none'||!Array.isArray(row.content_warnings)||row.content_warnings.length||row.showcase_locked!==false||!['private','public'].includes(row.visibility)||(row.visibility==='public'&&row.moderation_status!=='approved'))return null;
 if(typeof row.image_url!=='string')return null;
 const prefix=PROJECT+'/storage/v1/object/public/';
 if(!row.image_url.startsWith(prefix))return null;
 const m=/^(creator-gallery|creator-proof-gallery)\/([0-9a-f-]{36})\/([A-Za-z0-9_-]+)\.(webp|png|jpg|jpeg)$/.exec(row.image_url.slice(prefix.length));
 if(!m||m[2]!==row.owner_id)return null;
 const ext=m[4]==='jpeg'?'jpg':m[4];
 // Deterministic target per row/source, never overwrite a different object.
 const h=hash(row.id+'\n'+row.image_url);const uuid=h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20,32);
 const target=row.owner_id+'/'+uuid+'.'+ext;
 return {id:row.id,owner:row.owner_id,source:row.image_url,bucket:m[1],sourcePath:m[2]+'/'+m[3]+'.'+m[4],target,reference:'/aegis-media/'+target,ext};
}
export function imageType(bytes,ext){
 if(bytes.length<12||bytes.length>MAX)return null;
 if(ext==='png'&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
 if(ext==='jpg'&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';
 if(ext==='webp'&&bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP')return 'image/webp';
 return null;
}
const objectPath=(bucket,path)=>'/storage/v1/object/'+bucket+'/'+path.split('/').map(encodeURIComponent).join('/');
export function createApi(key,fetcher=fetch){
 if(typeof key!=='string'||key.length<32)throw Error('Set local SUPABASE_SERVICE_ROLE_KEY first.');
 async function call(path,options={}){
  const response=await fetcher(PROJECT+path,{...options,redirect:'error',signal:AbortSignal.timeout(45000),headers:{apikey:key,...(key.startsWith('sb_secret_')?{}:{Authorization:'Bearer '+key}),...options.headers}});
  if(!response.ok){
   // Do not print raw response bodies, credentials, object names or user IDs.
   const operation=path.startsWith('/rest/')?(options.method==='PATCH'?'gallery reference update':'gallery row lookup'):
    options.method==='POST'?'private copy upload':path.startsWith('/storage/v1/object/authenticated/'+PRIVATE+'/')?'private copy lookup':'original artwork download';
   let body={};try{body=await response.json();}catch{}
   const info=[body?.code,body?.error,body?.message].filter(v=>typeof v==='string').join(' ');
   const categories=[['Object not found',/NoSuchKey|object not found|object does not exist|no such key/i],['Bucket not found',/NoSuchBucket|bucket not found/i],['Already exists',/KeyAlreadyExists|ResourceAlreadyExists|already exists|duplicate/i],['File type rejected',/InvalidMimeType|mime type|content.type|file type/i],['Size limit',/EntityTooLarge|too large|size limit|maximum.*size/i],['Access denied',/AccessDenied|Unauthorized|Forbidden|permission|row.level security|invalid.*jwt|invalid.*token/i],['Invalid object path',/InvalidKey|invalid.*(?:key|path|name)/i],['Invalid request',/InvalidRequest|bad request|invalid request/i]];
   const category=categories.find(([,pattern])=>pattern.test(info))?.[0]||'Unclassified error';
   const code=[body?.code,body?.error].find(v=>typeof v==='string'&&/^[A-Za-z][A-Za-z_0-9 ]{0,39}$/.test(v));
   const err=Error(`${operation} failed (HTTP ${response.status}): ${category}${code?' ['+code+']':''}.`);
   err.missingObject=category==='Object not found'&&[400,404].includes(response.status);
   throw err;
  }
  return response;
 }
 const rows=async(params)=>await (await call('/rest/v1/creator_proof_gallery?'+new URLSearchParams({select:fields,...params}))).json();
 async function readObject(bucket,path){
  const r=await call(objectPath('authenticated/'+bucket,path));
  const declared=Number(r.headers.get('content-length'));if(declared>MAX)throw Error('File too large.');
  const reader=r.body.getReader();let size=0;const parts=[];try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>MAX)throw Error('File too large.');parts.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}return Buffer.concat(parts);
 }
 async function writeObject(path,bytes,type){await call(objectPath(PRIVATE,path),{method:'POST',headers:{'Content-Type':type,'Cache-Control':'no-cache','x-upsert':'false'},body:bytes});}
 async function replace(row,expected,next){
  const params={id:'eq.'+row.id,owner_id:'eq.'+row.owner_id,image_url:'eq.'+expected,updated_at:row.updated_at==null?'is.null':'eq.'+row.updated_at};
  const r=await call('/rest/v1/creator_proof_gallery?'+new URLSearchParams(params),{method:'PATCH',headers:{'Content-Type':'application/json',Prefer:'return=representation'},body:JSON.stringify({image_url:next,updated_at:new Date().toISOString()})});
  const data=await r.json();if(!Array.isArray(data)||data.length!==1||data[0].image_url!==next)throw Error('Reference changed concurrently or update failed; inspect before retrying.');
 }
 return {rows,readObject,writeObject,replace};
}
// The only writes here are immutable private object uploads. No row update/delete.
export async function copyVerified(api,c,bytes,type){
 const digest=hash(bytes);let existing;
 try{existing=await api.readObject(PRIVATE,c.target);}catch(e){if(e.missingObject!==true)throw e;}
 if(!existing){await api.writeObject(c.target,bytes,type);existing=await api.readObject(PRIVATE,c.target);}
 if(hash(existing)!==digest)throw Error('Copy checksum mismatch. Original remains untouched.');
 return digest;
}
async function main(){
 const args=process.argv.slice(2), mode=args[0]||'--plan', id=args[1];
 if(!['--plan','--copy','--activate','--rollback'].includes(mode)|| (mode!=='--plan'&&!ID.test(id||'')))throw Error('Usage: --plan | --copy ID | --activate ID --confirm-shared-db --confirm-tested-production | --rollback ID --confirm-shared-db');
 const api=createApi(process.env.SUPABASE_SERVICE_ROLE_KEY);
 if(mode==='--plan'){
  let offset=0,total=0,eligible=0;const candidates=[];
  while(true){const page=await api.rows({order:'id.asc',limit:'200',offset:String(offset)});if(!Array.isArray(page))throw Error('Unexpected API response.');for(const row of page){total++;const c=candidate(row);if(c){eligible++;candidates.push(c);}}if(page.length<200)break;offset+=page.length;if(offset>20000)throw Error('Inventory exceeded safety cap; paginate separately.');}
  const dir=resolve('backups','aegis-gallery');await mkdir(dir,{recursive:true});const file=resolve(dir,'plan-'+Date.now()+'.json');await writeFile(file,JSON.stringify(candidates,null,2),{flag:'wx',mode:0o600});
  console.log(`Read ${total} gallery rows; ${eligible} eligible primary image references. Local plan: ${file}. No database/storage writes.`);return;
 }
 const dir=resolve('backups','aegis-gallery');await mkdir(dir,{recursive:true});const file=resolve(dir,id+'.json');
 const rows=await api.rows({id:'eq.'+id});if(rows.length!==1)throw Error('Gallery row missing.');const row=rows[0];
 if(mode==='--copy'){
  const c=candidate(row);if(!c)throw Error('Row is outside migration scope; no changes made.');
  const bytes=await api.readObject(c.bucket,c.sourcePath),type=imageType(bytes,c.ext);if(!type)throw Error('Unsupported or invalid image; no copy made.');
  const digest=hash(bytes);const entry={...c,sha256:digest,size:bytes.length,phase:'copy-planned'};
  // Persist recovery record before upload; no overwrite and no source deletion.
  let previous;try{previous=JSON.parse(await readFile(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  if(previous){if(previous.source!==c.source||previous.target!==c.target||previous.sha256!==digest)throw Error('Existing journal conflicts; inspect manually.');if(previous.phase==='activated')throw Error('Already activated; inspect current reference.');}
  else await writeFile(file,JSON.stringify(entry,null,2),{flag:'wx',mode:0o600});
  await copyVerified(api,c,bytes,type);
  await save(file,{...entry,phase:'copied'});console.log('Private copy checksum verified. Original URL and gallery reference unchanged.');return;
 }
 if(!args.includes('--confirm-shared-db'))throw Error('Explicit --confirm-shared-db required; preview and production share data.');
 const journal=JSON.parse(await readFile(file,'utf8'));
 if(journal.id!==id||journal.owner!==row.owner_id||!ID.test(journal.owner))throw Error('Journal owner mismatch.');
 const reconstructed=candidate({...row,image_url:journal.source});
 // Rollback can restore a formerly eligible source even if metadata has changed,
 // but refuse if it no longer satisfies the narrow pilot eligibility predicate.
 if(!reconstructed||reconstructed.target!==journal.target||reconstructed.reference!==journal.reference||reconstructed.bucket!==journal.bucket||reconstructed.sourcePath!==journal.sourcePath)throw Error('Journal or current eligibility mismatch.');
 const original=await api.readObject(reconstructed.bucket,reconstructed.sourcePath);
 if(hash(original)!==journal.sha256)throw Error('Original bytes changed; do not activate or roll back.');
 if(mode==='--activate'){
  if(!args.includes('--confirm-tested-production'))throw Error('Explicit --confirm-tested-production required after verified production deployment.');
  // The shared DB cannot use preview-only relative references safely.
  const status=await fetch('https://nullverse.dev/aegis-media/status',{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!status.ok||(await status.json()).enabled!==true)throw Error('Production gateway is not enabled. No reference changes made.');
  if(!['copied','activated'].includes(journal.phase)||row.image_url!==journal.source)throw Error('Unexpected source reference; no changes made.');
  const copy=await api.readObject(PRIVATE,reconstructed.target);if(hash(copy)!==journal.sha256)throw Error('Private copy checksum mismatch.');
  await api.replace(row,journal.source,journal.reference);await save(file,{...journal,phase:'activated'});
  console.log('Gallery primary reference switched. Legacy original still exists and is NOT protected until separately retired.');
 }else{
  if(row.image_url!==journal.reference)throw Error('Current reference differs; no rollback made.');
  const pub=await fetch(journal.source,{method:'HEAD',redirect:'error',signal:AbortSignal.timeout(10000)});if(!pub.ok)throw Error('Original public endpoint is not available. Restore delivery first.');
  await api.replace(row,journal.reference,journal.source);await save(file,{...journal,phase:'rolled-back'});console.log('Original gallery reference restored; private copy retained.');
 }
}
async function save(file,entry){const temp=file+'.new';await writeFile(temp,JSON.stringify(entry,null,2),{flag:'wx',mode:0o600});await rename(temp,file);}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});
