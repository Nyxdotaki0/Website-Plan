// Local operator only. Copies verified bytes; never changes references or deletes objects.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { resolve, basename, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApi, copyVerified, imageType } from './aegis-gallery-migrate.mjs';
import { readiness, detectSignature } from './aegis-gallery-next-plan.mjs';
import { requireLegacyRole, inventory, stageCandidate, stageOne } from './aegis-sitewide-stage.mjs';
const PROJECT='https://baaygzddafopihtxyyjq.supabase.co';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PNG_EXCEPTIONS=new Set(['1847fd38-5d43-4d76-92fc-aca707b40526','50844d9c-a169-481e-97b7-e5c3249c8468','b5df3ad1-b8c8-41a9-aebf-c58904f4dbde','e0196304-cdb2-4f48-936c-9248cff3938f']);
const hash=b=>createHash('sha256').update(b).digest('hex');
const matches=(a,b,keys)=>keys.every(k=>a?.[k]===b?.[k]);
const identity=['id','owner','source','bucket','sourcePath','target','reference','ext'];
const profileIdentity=['id','owner','bucket','sourcePath','target','reference','ext','profileCandidate'];
export function reviewedGallery(plan,row,folders){
 const current=readiness(row,folders);
 if(plan.state!=='review-candidate'||current.state!=='review-candidate'||plan.id!==row.id||!matches(plan,current,['scope','locked','access'])||!matches(plan.candidate,current.candidate,identity))throw Error('Gallery candidate changed; replan before staging.');
 return current.candidate;
}
export function actualGalleryTarget(c,bytes){
 let type=imageType(bytes,c.ext);
 if(type)return {...c,type};
 if(!PNG_EXCEPTIONS.has(c.id)||c.ext!=='webp'||detectSignature(bytes)!=='png')return null;
 type=imageType(bytes,'png');if(!type)return null;
 const target=c.target.replace(/\.webp$/,'.png');
 return {...c,ext:'png',target,reference:'/aegis-media/'+target,type};
}
async function load(file){try{return JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
async function save(file,entry){const temp=file+'.'+process.pid+'.tmp';await writeFile(temp,JSON.stringify(entry,null,2),{flag:'wx',mode:0o600});await rename(temp,file);}
export async function stageGallery(api,plan,row,folders,dir){
 const c=reviewedGallery(plan,row,folders),bytes=await api.readObject(c.bucket,c.sourcePath),actual=actualGalleryTarget(c,bytes);
 if(!actual)return {state:'unsupported'};
 const {type,...target}=actual;
 const entry={...target,sourceExt:c.ext,scope:plan.scope,locked:plan.locked,access:plan.access,sha256:hash(bytes),size:bytes.length,phase:'copy-planned'};
 await mkdir(dir,{recursive:true});const file=resolve(dir,c.id+'.json'),previous=await load(file);
 if(previous){if(!matches(previous,entry,[...identity,'sourceExt','scope','locked','access','sha256','size'])||!['copy-planned','copied'].includes(previous.phase))throw Error('Expanded gallery journal conflict.');}
 else await writeFile(file,JSON.stringify(entry,null,2),{flag:'wx',mode:0o600});
 await copyVerified(api,target,bytes,type);
 await save(file,{...entry,phase:'copied'});
 return {state:'copied',corrected:c.ext!==target.ext};
}
async function allFolders(key){
 const folders=new Map();for(let offset=0;offset<20000;offset+=200){
  const q=new URLSearchParams({select:'id,owner_id,parent_id,visibility,age_rating,censor_mode,content_warnings',order:'id.asc',limit:'200',offset:String(offset)});
  const r=await fetch(PROJECT+'/rest/v1/creator_gallery_folders?'+q,{redirect:'error',signal:AbortSignal.timeout(45000),headers:{apikey:key,Authorization:'Bearer '+key}});
  if(!r.ok)throw Error('Folder lookup failed: HTTP '+r.status);const page=await r.json();if(!Array.isArray(page)||page.length>200)throw Error('Invalid folder page.');
  for(const f of page){if(!UUID.test(f.id)||folders.has(f.id))throw Error('Invalid or duplicate folder.');folders.set(f.id,f);}if(page.length<200)return folders;
 }throw Error('Folder inventory exceeded safety cap.');
}
export function reviewPlans(gallery,sitewide){
 if(!Array.isArray(gallery)||!Array.isArray(sitewide))throw Error('Expected two manifest arrays.');
 const g=gallery.filter(p=>p.state==='review-candidate');const p=sitewide.filter(p=>p.profileCandidate===true);
 for(const [list,pattern] of [[g,UUID],[p,/^[0-9a-f]{64}$/]])if(list.length>500||list.some(x=>!pattern.test(x.id))||new Set(list.map(x=>x.id)).size!==list.length)throw Error('Invalid manifest scope.');
 if(!g.length&&!p.length)throw Error('No review candidates.');return {g,p};
}
async function main(){
 const [mode,gfile,pfile,confirm,...rest]=process.argv.slice(2);
 if(rest.length||!['--review','--stage'].includes(mode)||!gfile||!pfile||(mode==='--stage'?confirm!=='--confirm-authorized-copy':confirm!==undefined))throw Error('Usage: --review GALLERY_PLAN SITEWIDE_PLAN | --stage GALLERY_PLAN SITEWIDE_PLAN --confirm-authorized-copy');
 const gpath=resolve(gfile),ppath=resolve(pfile);
 if(dirname(gpath)!==resolve('backups/aegis-gallery')||!/^expanded-plan-\d+\.json$/.test(basename(gpath))||dirname(ppath)!==resolve('backups/aegis-sitewide')||!/^plan-\d+\.json$/.test(basename(ppath)))throw Error('Use exact local inventory manifests.');
 const {g,p}=reviewPlans(await load(gpath),await load(ppath));
 console.log(`Review scope: ${g.length} gallery primary images, ${p.length} primary profile objects. Other sitewide assets deferred.`);
 if(mode==='--review')return;
 const key=requireLegacyRole(process.env.SUPABASE_SERVICE_ROLE_KEY),api=createApi(key),liveProfiles=new Map((await inventory(key)).map(stageCandidate).filter(Boolean).map(c=>[c.id,c]));
 // Validate every planned profile against current inventory before any copying.
 for(const c of p)if(!matches(c,liveProfiles.get(c.id),profileIdentity)||!liveProfiles.get(c.id)?.profileCandidate)throw Error('Profile manifest changed; replan before staging.');
 const gdir=resolve('backups/aegis-gallery-expanded'),pdir=resolve('backups/aegis-sitewide');
 const result={galleryCopied:0,pngNamesCorrected:0,profileCopied:0,exceptions:[]};
 try{
  for(const [i,plan] of g.entries()){
   const rows=await api.rows({id:'eq.'+plan.id});if(rows.length!==1)throw Error('Gallery row changed; replan.');
   // Read current folder chain afresh; copying never activates a reference.
   const folders=rows[0].folder_id===null?new Map():await allFolders(key);
   try{const r=await stageGallery(api,plan,rows[0],folders,gdir);if(r.state==='unsupported')result.exceptions.push({id:plan.id,scope:'gallery',reason:'unsupported-signature-or-size'});else{result.galleryCopied++;if(r.corrected)result.pngNamesCorrected++;}}
   catch(e){if(e.missingObject===true||e.message==='File too large.')result.exceptions.push({id:plan.id,scope:'gallery',reason:e.missingObject?'missing-object':'oversized'});else throw e;}
   console.log(`Gallery processed ${i+1}/${g.length}`);
  }
  for(const [i,c] of p.entries()){
   try{await stageOne(api,liveProfiles.get(c.id),pdir);result.profileCopied++;}
   catch(e){if(e.missingObject===true||['File too large.','Unsupported, oversized or invalid image; no copy made.'].includes(e.message))result.exceptions.push({id:c.id,scope:'profile',reason:e.missingObject?'missing-object':'unsupported-signature-or-size'});else throw e;}
   console.log(`Profile processed ${i+1}/${p.length}`);
  }
 }finally{
  await mkdir(gdir,{recursive:true});await writeFile(resolve(gdir,'batch-result-'+Date.now()+'.json'),JSON.stringify(result,null,2),{flag:'wx',mode:0o600});console.log(JSON.stringify(result,null,2));
 }
 console.log('STAGING COMPLETE. No database references switched or original files deleted. Counts include reverified existing copies.');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});
