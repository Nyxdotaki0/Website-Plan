import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {handleMedia} from '../aegis/media.mjs';
import {eligibleExpandedItem,artworkStatus} from '../aegis-artwork-client.js';
import {profileMediaStatus,primaryUploadMode} from '../aegis-profile-client.js';
import {folderState,readiness,detectSignature} from '../scripts/aegis-gallery-next-plan.mjs';
const owner='12345678-1234-1234-1234-123456789abc',id='12345678-1234-1234-1234-123456789def';
const preview='aegis-preview.nullverse.dev',prod='nullverse.dev';
const base={ageRating:'all_ages',censorMode:'none',warnings:[],locked:true,folderId:'child'};
const root={id:'root',owner_id:owner,parent_id:null,visibility:'public',age_rating:'all_ages',censor_mode:'none',content_warnings:[]};
const child={...root,id:'child',parent_id:'root'};
const map=(...f)=>new Map(f.map(x=>[x.id,x]));
test('nested folder and locked primary eligibility; bad ancestry and warnings fail closed',()=>{
 assert.equal(eligibleExpandedItem(base,[root,child],owner),true);
 for(const folders of [[child],[child,{...root,parent_id:'child'}],[child,{...root,owner_id:id}],[child,{...root,content_warnings:['warning']}],[child,{...root,censor_mode:'hide'}]])assert.equal(eligibleExpandedItem(base,folders,owner),false);
 assert.equal(eligibleExpandedItem({...base,ageRating:'mature'},[root,child],owner),false);
});
test('migration review respects every folder ancestor, never guesses missing ownership',()=>{
 assert.equal(folderState('child',owner,map(root,child)),'public-folder-chain');
 assert.equal(folderState('child',owner,map({...root,visibility:'private'},child)),'owner-only-folder');
 assert.equal(folderState('child',owner,map(child)),'invalid-folder-chain');
 assert.equal(folderState('child',owner,map({...root,parent_id:'child'},child)),'invalid-folder-chain');
 assert.equal(folderState('child',owner,map({...root,age_rating:'mature'},child)),'sensitive-folder');
 const row={id,owner_id:owner,folder_id:'child',age_rating:'all_ages',censor_mode:'none',content_warnings:[],showcase_locked:true,visibility:'public',moderation_status:'approved',image_url:`https://baaygzddafopihtxyyjq.supabase.co/storage/v1/object/public/creator-gallery/${owner}/image.webp`};
 const p=readiness(row,map(root,child));assert.equal(p.state,'review-candidate');assert.equal(p.locked,true);assert.equal(p.scope,'folder');
 assert.equal(readiness({...row,image_url:p.candidate.reference},map(root,child)).state,'already-protected');
 assert.equal(readiness({...row,showcase_locked:null},map(root,child)).state,'unknown-lock-state');
});
test('format diagnostics identify signature without altering bytes',()=>{
 assert.equal(detectSignature(Buffer.from('RIFFxxxxWEBPmore')),'webp');assert.equal(detectSignature(Buffer.from('GIF89aabcdef')),'gif');assert.equal(detectSignature(Buffer.from('not an image')),'unknown');
});
test('expanded upload flags are preview-only and require production delivery',async()=>{
 const env={AEGIS_ARTWORK_SECRET:'test-only-secret-not-production-123456789',AEGIS_ARTWORK_HOSTS:`${preview},${prod}`,AEGIS_ARTWORK_UPLOAD_HOSTS:`${preview},${prod}`,AEGIS_GALLERY_EXPANDED_HOSTS:preview,AEGIS_PROFILE_HOSTS:`${preview},${prod}`,AEGIS_PROFILE_TEST:'true',AEGIS_PROFILE_PREVIEW_UPLOADS:'true',AEGIS_PROFILE_LIVE_UPLOADS:'false'};
 const get=(host,route,e=env)=>handleMedia(new Request(`https://${host}/aegis-media/${route}`),e);
 assert.deepEqual(await (await get(preview,'status')).json(),{enabled:true,uploads:true,expanded:true});assert.deepEqual(await (await get(prod,'status')).json(),{enabled:true,uploads:true});
 assert.deepEqual(await (await get(preview,'profile-status')).json(),{test:true,uploads:true,previewUploads:true});assert.deepEqual(await (await get(prod,'profile-status')).json(),{test:false,uploads:false});
 assert.deepEqual(await (await get(preview,'profile-status',{...env,AEGIS_PROFILE_HOSTS:preview})).json(),{test:true,uploads:false});
 assert.deepEqual(await artworkStatus(async()=>Response.json({enabled:true,uploads:false,expanded:true})),{enabled:true,uploads:false});
 const status=await profileMediaStatus(preview,async()=>get(preview,'profile-status'));assert.equal(primaryUploadMode({host:preview,status,requested:true}),'protected');assert.equal(primaryUploadMode({host:preview,status,requested:false}),'legacy');
});
test('SQL migration preserves owner, bucket, moderation and published-only studio boundaries (static checks)',()=>{
 const sql=readFileSync(new URL('../supabase/migrations/202612080003_aegis12_gallery_scope.sql',import.meta.url),'utf8');
 assert.match(sql,/current_id=any\(seen\)/);assert.match(sql,/id=current_id and owner_id=p_owner/);assert.match(sql,/f.visibility is distinct from 'public'/);assert.match(sql,/g.showcase_locked is not null/);assert.match(sql,/g.showcase_locked is false/);assert.match(sql,/publishedSnapshot/);assert.match(sql,/revoke all on function public.aegis_gallery_folder_public\(uuid,uuid\) from public,anon,authenticated/);assert.doesNotMatch(sql,/update public\.|delete from |draft_layout_json/i);
});
