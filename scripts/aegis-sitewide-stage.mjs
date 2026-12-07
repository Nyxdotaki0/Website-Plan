// Local service-role operator only. Stages immutable private copies; deliberately
// has no activate, delete, update, bulk-copy or bucket visibility operation.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApi, imageType, copyVerified } from './aegis-gallery-migrate.mjs';
const PROJECT='https://baaygzddafopihtxyyjq.supabase.co';
const BUCKETS=new Set(['avatars','banners','creator-gallery','creator-proof-gallery','world-backgrounds','world-card-images','world-covers','world-images','world-index-images','world-section-card-images']);
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PRIVATE='aegis-artwork-private';
const sha=b=>createHash('sha256').update(b).digest('hex');
export function requireLegacyRole(key){
 // Local format check, not cryptographic verification. Supabase verifies the JWT.
 try{if(typeof key!=='string'||!/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key))throw 0;
 const c=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString());
 if(c.role!=='service_role'||(typeof c.exp==='number'&&c.exp<=Date.now()/1000))throw 0;
 }catch{throw Error('Use the existing valid legacy service_role JWT, not the anon/publishable key.');}
 return key;
}
export function stageCandidate(row){
 if(!BUCKETS.has(row?.bucket)||typeof row.object_name!=='string'||!row.locations||typeof row.locations!=='object'||Array.isArray(row.locations)||!Object.keys(row.locations).length)return null;
 const parts=row.object_name.split('/'),owner=parts.shift();
 // No inferred owner for null, foreign, or unrecognized object metadata.
 if(!ID.test(owner)||row.storage_owner!==owner||parts.length<1||parts.some(p=>!p||p==='.'||p==='..'||!/^[A-Za-z0-9_.-]+$/.test(p)))return null;
 const ext=parts.at(-1).split('.').at(-1);if(!['png','jpg','jpeg','webp'].includes(ext))return null;
 const mimeExt=ext==='jpeg'?'jpg':ext;
 // A profile delivery candidate still needs a matching live primary profile
 // reference. Layout-only and other assets remain in an unroutable namespace.
 const profile=(row.bucket==='avatars'&&Number(row.locations['profiles.avatar_url'])>0)||(row.bucket==='banners'&&Number(row.locations['profiles.banner_url'])>0);
 const digest=sha(row.bucket+'\n'+row.object_name),uid=[digest.slice(0,8),digest.slice(8,12),digest.slice(12,16),digest.slice(16,20),digest.slice(20,32)].join('-');
 const namespace=profile?'profile':'staged';
 return {id:digest,owner,bucket:row.bucket,sourcePath:row.object_name,target:`${owner}/${namespace}/${uid}.${mimeExt}`,ext:mimeExt,locations:row.locations,profileCandidate:profile,reference:profile?`/aegis-media/profile/${owner}/${uid}.${mimeExt}`:null};
}
export async function inventory(key,fetcher=fetch){
 requireLegacyRole(key);const rows=[];let total=null;
 while(true){const offset=rows.length;const q=new URLSearchParams({order:'bucket.asc,object_name.asc',limit:'200',offset:String(offset)});
 const r=await fetcher(PROJECT+'/rest/v1/rpc/aegis_legacy_media_inventory?'+q,{method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'count=exact'},body:'{}'});
 if(!r.ok)throw Error(`Inventory failed (HTTP ${r.status}); do not copy. Verify the new RPC migration.`);
 const range=r.headers.get('content-range')||'',match=/\/(\d+)$/.exec(range);if(!match)throw Error('Inventory did not report an exact count; refusing a partial plan.');
 const count=Number(match[1]);if(!Number.isSafeInteger(count)||count>20000||(total!==null&&count!==total))throw Error('Inventory changed or exceeded safety cap; rerun off-peak.');total=count;
 const page=await r.json();if(!Array.isArray(page)||page.length>200||(!page.length&&rows.length<total))throw Error('Incomplete inventory; do not copy.');
 rows.push(...page);if(rows.length===total)break;if(rows.length>total)throw Error('Unexpected inventory count.');
 }
 const unique=new Set(rows.map(r=>r.bucket+'\n'+r.object_name));if(unique.size!==rows.length)throw Error('Duplicate inventory rows; rerun off-peak.');return rows;
}
export async function stageOne(api,c,dir){
 const bytes=await api.readObject(c.bucket,c.sourcePath),type=imageType(bytes,c.ext);if(!type)throw Error('Unsupported, oversized or invalid image; no copy made.');
 const digest=sha(bytes),entry={...c,sha256:digest,size:bytes.length,phase:'copy-planned'};
 await mkdir(dir,{recursive:true});const file=resolve(dir,c.id+'.json');
 let previous;try{previous=JSON.parse(await readFile(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 if(previous){if(previous.owner!==c.owner||previous.bucket!==c.bucket||previous.sourcePath!==c.sourcePath||previous.target!==c.target||previous.sha256!==digest)throw Error('Existing journal conflicts; inspect privately.');}
 else await writeFile(file,JSON.stringify(entry,null,2),{flag:'wx',mode:0o600});
 await copyVerified(api,c,bytes,type);
 const temp=file+'.new';await writeFile(temp,JSON.stringify({...entry,phase:'copied'},null,2),{flag:'wx',mode:0o600});await rename(temp,file);
 return {size:bytes.length,profileCandidate:c.profileCandidate};
}
async function main(){
 const [mode,id,confirm,...rest]=process.argv.slice(2);
 if(rest.length||!(mode==='--plan'&&!id&&!confirm||mode==='--copy'&&/^[a-f0-9]{64}$/.test(id||'')&&confirm==='--confirm-approved-owner'))throw Error('Usage: --plan | --copy PLAN_ID --confirm-approved-owner');
 const key=requireLegacyRole(process.env.SUPABASE_SERVICE_ROLE_KEY),rows=await inventory(key),candidates=rows.map(stageCandidate).filter(Boolean);
 const dir=resolve('backups','aegis-sitewide');await mkdir(dir,{recursive:true});
 if(mode==='--plan'){
 const summary={matchedObjects:rows.length,eligible:candidates.length,skipped:rows.length-candidates.length,profileCandidates:candidates.filter(c=>c.profileCandidate).length,byBucket:{}};
 for(const row of rows){const b=summary.byBucket[row.bucket]??={matched:0,eligible:0};b.matched++;if(stageCandidate(row))b.eligible++;}
 const file=resolve(dir,'plan-'+Date.now()+'.json');await writeFile(file,JSON.stringify(candidates,null,2),{flag:'wx',mode:0o600});
 console.log(JSON.stringify(summary,null,2));console.log(`Local private manifest: ${file}. No database/storage writes.`);return;
 }
 const matches=candidates.filter(c=>c.id===id);if(matches.length!==1)throw Error('Candidate no longer eligible; run --plan again. No copy made.');
 const result=await stageOne(createApi(key),matches[0],dir);
 console.log(`Private copy checksum verified (${result.size} bytes). Existing references and files unchanged. ${result.profileCandidate?'Profile namespace; no live reference activated.':'Staging namespace; not routable.'}`);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});
