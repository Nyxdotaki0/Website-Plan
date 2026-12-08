// Read-only local migration readiness report. Never changes objects, URLs or metadata.
import { candidate, createApi, imageType } from './aegis-gallery-migrate.mjs';
import { requireLegacyRole } from './aegis-sitewide-stage.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const PROJECT='https://baaygzddafopihtxyyjq.supabase.co';
const EXCEPTIONS=['1847fd38-5d43-4d76-92fc-aca707b40526','50844d9c-a169-481e-97b7-e5c3249c8468','b5df3ad1-b8c8-41a9-aebf-c58904f4dbde','e0196304-cdb2-4f48-936c-9248cff3938f'];
export function folderState(folderId,owner,folders){
 const seen=new Set();let id=folderId,privateAncestor=false;
 while(id!==null){
  if(!id||seen.has(id)||seen.size>=64)return 'invalid-folder-chain';
  seen.add(id);const f=folders.get(id);
  if(!f||f.owner_id!==owner)return 'invalid-folder-chain';
  if(f.age_rating!=='all_ages'||f.censor_mode!=='none'||!Array.isArray(f.content_warnings)||f.content_warnings.length)return 'sensitive-folder';
  if(f.visibility!=='public')privateAncestor=true;
  id=f.parent_id;
 }
 return privateAncestor?'owner-only-folder':'public-folder-chain';
}
export function readiness(row,folders){
 if(typeof row?.image_url==='string'&&row.image_url.startsWith('/aegis-media/'))return {state:'already-protected'};
 if(typeof row?.showcase_locked!=='boolean')return {state:'unknown-lock-state'};
 const c=candidate({...row,folder_id:null,showcase_locked:false});
 if(!c)return {state:'outside-supported-primary-scope'};
 const folder=folderState(row.folder_id,row.owner_id,folders);
 if(['invalid-folder-chain','sensitive-folder'].includes(folder))return {state:folder};
 return {state:'review-candidate',scope:row.folder_id?'folder':'root',locked:row.showcase_locked,access:row.visibility==='private'||folder==='owner-only-folder'?'owner-only':'normal-creator-access',candidate:c};
}
export function detectSignature(bytes){
 for(const ext of ['png','jpg','webp'])if(imageType(bytes,ext))return ext;
 if(bytes.length>=6&&['GIF87a','GIF89a'].includes(bytes.subarray(0,6).toString()))return 'gif';
 if(bytes.length>=12&&bytes.subarray(4,8).toString()==='ftyp')return 'iso-bmff';
 return 'unknown';
}
async function pageAll(read){
 const rows=[],seen=new Set();
 for(let offset=0;offset<20000;offset+=200){
  const page=await read(offset);if(!Array.isArray(page)||page.length>200)throw Error('Unexpected page.');
  for(const r of page){if(!r.id||seen.has(r.id))throw Error('Duplicate or invalid row; rerun inventory.');seen.add(r.id);rows.push(r);}
  if(page.length<200)return rows;
 }
 throw Error('Inventory exceeded cap; no partial plan saved.');
}
async function main(){
 const mode=process.argv[2];if(!['--plan','--inspect-incompatible'].includes(mode)||process.argv.length!==3)throw Error('Use --plan or --inspect-incompatible. Both are read-only.');
 const key=requireLegacyRole(process.env.SUPABASE_SERVICE_ROLE_KEY),api=createApi(key);
 if(mode==='--inspect-incompatible'){
  for(const id of EXCEPTIONS){
   const rows=await api.rows({id:'eq.'+id});const c=rows.length===1?candidate(rows[0]):null;
   if(!c){console.log(JSON.stringify({id,state:'no-longer-pilot-candidate'}));continue;}
   try{const bytes=await api.readObject(c.bucket,c.sourcePath);const actual=detectSignature(bytes);console.log(JSON.stringify({id,extension:c.ext,signature:actual,bytes:bytes.length,classification:actual===c.ext?'signature-matches':(['png','jpg','webp'].includes(actual)?'extension-mismatch-review':'unsupported-signature-review')}));}
   catch(e){console.log(JSON.stringify({id,state:e.missingObject?'missing-object':e.message==='File too large.'?'oversized':'read-error'}));}
  }
  return;
 }
 const rows=await pageAll(offset=>api.rows({order:'id.asc',limit:'200',offset:String(offset)}));
 const folderRows=await pageAll(async offset=>{
  const q=new URLSearchParams({select:'id,owner_id,parent_id,visibility,age_rating,censor_mode,content_warnings',order:'id.asc',limit:'200',offset:String(offset)});
  const r=await fetch(PROJECT+'/rest/v1/creator_gallery_folders?'+q,{redirect:'error',signal:AbortSignal.timeout(45000),headers:{apikey:key,Authorization:'Bearer '+key}});
  if(!r.ok)throw Error('Folder inventory failed: HTTP '+r.status);return r.json();
 });
 const folders=new Map(folderRows.map(f=>[f.id,f]));const plan=rows.map(row=>({id:row.id,...readiness(row,folders)}));
 const counts={};for(const p of plan)counts[p.state]=(counts[p.state]||0)+1;
 const scopes={};for(const p of plan.filter(p=>p.state==='review-candidate')){const label=p.scope+'/'+(p.locked?'locked':'open')+'/'+p.access;scopes[label]=(scopes[label]||0)+1;}
 const dir=resolve('backups','aegis-gallery');await mkdir(dir,{recursive:true});const file=resolve(dir,'expanded-plan-'+Date.now()+'.json');await writeFile(file,JSON.stringify(plan,null,2),{flag:'wx',mode:0o600});
 console.log(JSON.stringify({rows:rows.length,folders:folderRows.length,counts,scopes},null,2));console.log('Private review manifest: '+file+'. No copy, activation or deletion performed.');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});
