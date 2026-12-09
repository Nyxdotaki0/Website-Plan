import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {readiness} from '../scripts/aegis-gallery-next-plan.mjs';
import {reviewedGallery,actualGalleryTarget,stageGallery,reviewPlans} from '../scripts/aegis12-batch-stage.mjs';
const owner='12345678-1234-1234-1234-123456789abc',id='1847fd38-5d43-4d76-92fc-aca707b40526',folder='12345678-1234-1234-1234-123456789def';
const row={id,owner_id:owner,folder_id:folder,age_rating:'all_ages',censor_mode:'none',content_warnings:[],showcase_locked:true,visibility:'public',moderation_status:'approved',image_url:`https://baaygzddafopihtxyyjq.supabase.co/storage/v1/object/public/creator-gallery/${owner}/test.webp`};
const f={id:folder,owner_id:owner,parent_id:null,visibility:'public',age_rating:'all_ages',censor_mode:'none',content_warnings:[]};
const folders=new Map([[folder,f]]),plan={id,...readiness(row,folders)};
const png=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]);
const webp=Buffer.from('RIFFxxxxWEBPmore');
test('review revalidates scope and exact source',()=>{
 assert.equal(reviewedGallery(plan,row,folders).id,id);
 for(const modified of [{...row,showcase_locked:false},{...row,image_url:row.image_url.replace('test','new')},{...row,age_rating:'mature'}])assert.throws(()=>reviewedGallery(plan,modified,folders));
 assert.throws(()=>reviewedGallery(plan,row,new Map([[folder,{...f,visibility:'private'}]])));
});
test('only reviewed PNG mismatches corrected, unchanged bytes and MIME',()=>{
 const c=plan.candidate,a=actualGalleryTarget(c,png);assert.equal(a.ext,'png');assert.equal(a.type,'image/png');assert.equal(a.target,c.target.replace(/webp$/,'png'));assert.equal(a.sourcePath,c.sourcePath);assert.equal(actualGalleryTarget({...c,id:owner},png),null);assert.equal(actualGalleryTarget(c,webp).target,c.target);assert.equal(actualGalleryTarget(c,Buffer.from('bad')),null);
});
test('immutable copy, resume and conflict guard',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'aegis-test-'));const objects=new Map();let writes=0;const api={async readObject(bucket,path){if(bucket==='creator-gallery')return png;if(objects.has(path))return objects.get(path);throw Object.assign(Error('missing'),{missingObject:true});},async writeObject(path,bytes,type){assert.equal(type,'image/png');assert.deepEqual(bytes,png);assert.equal(objects.has(path),false);objects.set(path,Buffer.from(bytes));writes++;}};
 try{assert.deepEqual(await stageGallery(api,plan,row,folders,dir),{state:'copied',corrected:true});assert.deepEqual(await stageGallery(api,plan,row,folders,dir),{state:'copied',corrected:true});assert.equal(writes,1);const j=JSON.parse(await readFile(join(dir,id+'.json'),'utf8'));assert.equal(j.sha256,createHash('sha256').update(png).digest('hex'));assert.equal(j.phase,'copied');objects.set(j.target,webp);await assert.rejects(stageGallery(api,plan,row,folders,dir),/checksum/);assert.equal(writes,1);}finally{await rm(dir,{recursive:true,force:true});}
});
test('manifest scope excludes protected galleries and non-primary assets, refuses duplicates',()=>{
 const p={id:'a'.repeat(64),profileCandidate:true};assert.deepEqual(reviewPlans([plan,{state:'already-protected'}],[p,{id:'b'.repeat(64),profileCandidate:false}]),{g:[plan],p:[p]});assert.throws(()=>reviewPlans([plan,plan],[p]));
});
