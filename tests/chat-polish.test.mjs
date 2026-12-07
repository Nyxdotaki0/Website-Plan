import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {processCleanupJobs} from '../supabase/functions/chat-attachment-cleanup/cleanup.mjs';
const read=p=>fs.readFileSync(new URL(`../${p}`,import.meta.url),'utf8');
const chat=read('chat.html'),css=read('chat.css'),sql=read('supabase/migrations/202612070006_chat_attachment_cleanup.sql'),edge=read('supabase/functions/chat-attachment-cleanup/index.ts');
const ctx=vm.createContext({});
vm.runInContext(chat.slice(chat.indexOf('        function messageMenuPosition('),chat.indexOf('        function toggleMessageMenu(')),ctx);
const viewport={left:0,top:0,width:390,height:844};
const position=(anchor,width,height,vp,mine)=>JSON.parse(JSON.stringify(ctx.messageMenuPosition(anchor,width,height,vp,mine)));
test('menu opens below anchor when room, above near bottom',()=>{
 assert.deepEqual(position({left:300,right:344,top:200,bottom:244},184,110,viewport,true),{left:160,top:249});
 assert.deepEqual(position({left:300,right:344,top:760,bottom:804},184,110,viewport,true),{left:160,top:645});
});
test('viewport bounds clamp menu for narrow landscape and offset keyboard/pinch view',()=>{
 const vp={left:20,top:100,width:240,height:140};
 assert.deepEqual(position({left:230,right:274,top:110,bottom:154},184,120,vp,false),{left:68,top:108});
});
test('menu leaves bubble stacking context, cleans up on rerender/scroll and has large touch rows',()=>{
 assert.match(chat,/document\.body\.append\(menu\)/); assert.match(chat,/parent\.append\(menu\)/);
 assert.match(chat,/closeAllMessageMenus\(\);\s*clearChatAttachments\(\);/);
 assert.match(chat,/messagesScroll\.addEventListener\("scroll", \(\) => \{\s*closeAllMessageMenus\(\)/);
 assert.match(css,/\.chat-message-menu\.portal \{\s*position: fixed;\s*z-index: 19000/);
 assert.match(css,/\.chat-menu-button \{ width: 44px; height: 44px/);assert.match(css,/\.chat-message-menu\.portal button \{ min-height: 48px/);
 assert.match(css,/\.chat-message\.history-open \.chat-message-history \{ width: 100%/);
});
const actor='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',conv='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',id='cccccccc-cccc-cccc-cccc-cccccccccccc';
const job={message_id:id,object_path:`${actor}/${conv}/random-chat.webp`};
function serviceMock({removeError=null,complete=true,completeError=null}={}) {const calls=[]; return {calls,service:{storage:{from(bucket){calls.push(['bucket',bucket]);return {remove:async paths=>{calls.push(['remove',paths]);return {data:[],error:removeError}}}}},rpc:async(name,args)=>{calls.push([name,args]);return {data:complete,error:completeError}}}};}
test('empty Storage remove response can be success only with independent metadata verification',async()=>{
 const {service,calls}=serviceMock();assert.deepEqual(await processCleanupJobs(service,actor,conv,[job]),{cleaned:1,pending:false});
 assert.deepEqual(calls,[['bucket','chat-images'],['remove',[job.object_path]],['nv_chat_cleanup_complete',{p_actor:actor,p_conversation:conv,p_message:id}]]);
});
test('Storage errors and unsuccessful metadata checks remain pending',async()=>{
 for(const opts of [{removeError:{message:'forbidden'}},{complete:false},{completeError:{message:'unavailable'}}]) {const {service,calls}=serviceMock(opts);assert.deepEqual(await processCleanupJobs(service,actor,conv,[job]),{cleaned:0,pending:true});if(opts.removeError)assert.equal(calls.length,2);}
});
test('foreign, traversal and noncanonical jobs cannot touch Storage',async()=>{
 const {service,calls}=serviceMock();const bad=[{...job,object_path:job.object_path.replace(actor,id)},{...job,object_path:`${actor}/${conv}/../x-chat.webp`},{...job,object_path:`${actor}/${conv}/file.svg`},{...job,message_id:'not-uuid'}];
 assert.deepEqual(await processCleanupJobs(service,actor,conv,bad),{cleaned:0,pending:true});assert.equal(calls.length,0);
});
test('cleanup batch is bounded and returns pending for remainder',async()=>{const {service,calls}=serviceMock();assert.deepEqual(await processCleanupJobs(service,actor,conv,Array(11).fill(job)),{cleaned:10,pending:true});assert.equal(calls.filter(c=>c[0]==='remove').length,10);});
test('cleanup Edge Function verifies JWT and derives actor, SQL service-only queue never deletes storage metadata directly',()=>{
 assert.match(edge,/authClient\(token\)\.auth\.getUser\(token\)/);assert.match(edge,/const actor = auth\.user\.id/);assert.match(edge,/p_actor: actor, p_conversation: conversation/);
 assert.match(sql,/enable row level security/);assert.match(sql,/revoke all on table public\.nv_chat_attachment_cleanup from public,anon,authenticated/);assert.match(sql,/pg_advisory_xact_lock/);assert.match(sql,/m\.id<>old\.id and m\.deleted_at is null/);assert.match(sql,/q\.owner_id=p_actor and q\.conversation_id=p_conversation/);assert.match(sql,/not exists\(select 1 from storage\.objects/);assert.match(sql,/grant execute on function public\.nv_chat_cleanup_jobs\(uuid,uuid\) to service_role/);assert(!/delete\s+from\s+storage\.objects/i.test(sql));assert(!/update\s+storage\.buckets/i.test(sql));
});
test('client calls queued cleanup, no direct storage remove or blocking cleanup alert, pending can retry',()=>{
 assert.match(chat,/supabase\.functions\.invoke\("chat-attachment-cleanup", \{ body: \{ conversation_id: conversationId \}/);assert.match(chat,/chat-cleanup-retry.*addEventListener/);assert.match(chat,/Attachment cleanup is pending/);assert(!chat.includes('attachment storage cleanup could not be verified'));assert(!chat.includes('.remove([path])'));
});
