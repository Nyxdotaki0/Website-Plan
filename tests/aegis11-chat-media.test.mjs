import test from 'node:test';
import assert from 'node:assert/strict';
import {chatAttachmentPath,downloadChatAttachment} from '../aegis-chat-media.js';
const sender='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const convo='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const outsider='cccccccc-cccc-cccc-cccc-cccccccccccc';
const origin='https://baaygzddafopihtxyyjq.supabase.co';
const path=`${sender}/${convo}/123456789-chat.webp`;
const ref=`${origin}/storage/v1/object/public/chat-images/${path}`;
const client={auth:{getSession:async()=>({data:{session:{access_token:'synthetic-test-token'}},error:null})}};
const webp=new Blob(['RIFF','0000','WEBP','test'],{type:'image/webp'});

test('legacy stored message reference resolves to exact sender/conversation path',()=>assert.equal(chatAttachmentPath(ref,sender,convo),path));
test('randomized new filenames work',()=>assert.equal(chatAttachmentPath(ref.replace('123456789','00000000-0000-4000-8000-000000000000'),sender,convo),`${sender}/${convo}/00000000-0000-4000-8000-000000000000-chat.webp`));
test('legacy cache-busting query is stripped',()=>assert.equal(chatAttachmentPath(ref+'?v=123',sender,convo),path));
test('reject other project, external host, or signed URLs',()=>{
 for(const v of [ref.replace('baaygzddafopihtxyyjq','other-project'),ref.replace(origin,'https://example.invalid'),ref.replace('/public/','/sign/'),ref.replace('https://','http://')]) assert.equal(chatAttachmentPath(v,sender,convo),null);
});
test('reject mismatched sender and conversation',()=>{
 assert.equal(chatAttachmentPath(ref,outsider,convo),null);
 assert.equal(chatAttachmentPath(ref,sender,outsider),null);
});
test('reject unexpected filenames, encoded separators, and unrelated buckets',()=>{
 for(const v of [ref.replace('-chat.webp','.svg'),ref.replace('/chat-images/','/avatars/'),ref.replace('123456789','x%2fy'),ref.replace('-chat.webp','-chat.webp/extra'),ref.replace('123456789','%2e%2e%2fother')]) assert.equal(chatAttachmentPath(v,sender,convo),null);
});
test('authenticated download uses fixed endpoint, no public URL, no redirects or cache',async()=>{
 const blob=await downloadChatAttachment(client,path,async(url,options)=>{
  assert.equal(url,`${origin}/storage/v1/object/authenticated/chat-images/${path}`);
  assert.equal(options.headers.Authorization,'Bearer synthetic-test-token');
  assert.equal(options.cache,'no-store'); assert.equal(options.redirect,'error'); assert.equal(options.credentials,'omit');
  assert(!url.includes('synthetic-test-token'));
  return new Response(webp);
 }); assert.equal(blob.type,'image/webp');
});
test('unauthenticated request rejected before network call',async()=>{
 await assert.rejects(downloadChatAttachment({auth:{getSession:async()=>({data:{session:null}})}},path,()=>assert.fail('must not fetch')));
});
test('RLS rejection never falls back to a public URL',async()=>{
 let calls=0;
 await assert.rejects(downloadChatAttachment(client,path,async()=>{calls++;return new Response(null,{status:403})}));
 assert.equal(calls,1);
});
test('untrusted object type is refused',async()=>{
 await assert.rejects(downloadChatAttachment(client,path,async()=>new Response('<svg/>',{headers:{'content-type':'image/svg+xml'}})));
});
test('invalid object path is rejected before auth or fetch',async()=>{
 await assert.rejects(downloadChatAttachment({},'../../anything',()=>assert.fail('must not fetch')));
});
test('legacy PNG raster fallback is detected by bytes rather than filename',async()=>{
 const raster=new Blob([new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,0])]);
 assert.equal((await downloadChatAttachment(client,path,async()=>new Response(raster))).type,'image/png');
});
test('oversized attachment rejected before reading the response body',async()=>{
 await assert.rejects(downloadChatAttachment(client,path,async()=>new Response(null,{headers:{'content-length':'13000000'}})),/too large/);
});
