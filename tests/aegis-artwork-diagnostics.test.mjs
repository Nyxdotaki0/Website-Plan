import test from 'node:test';
import assert from 'node:assert/strict';
import {handleMedia} from '../aegis/media.mjs';
const host='aegis-preview.nullverse.dev';
const secret='test-secret-not-for-production-12345';
const path='/aegis-media/12345678-1234-1234-1234-123456789abc/12345678-1234-1234-1234-123456789def.webp';
const env={AEGIS_ARTWORK_HOSTS:host,AEGIS_ARTWORK_SECRET:secret};
test('diagnostics distinguish upstream failure and never print response body, secret or request path',async()=>{
 const saved=console.log; const logs=[]; console.log=(...args)=>logs.push(args.join(' '));
 try{
  const req=new Request('https://'+host+path);
  assert.equal((await handleMedia(req,env,async()=>new Response('private error '+secret,{status:503}))).status,503);
  assert.equal((await handleMedia(req,env,async()=>{throw new Error(secret);})).status,503);
  assert.equal((await handleMedia(req,env,async()=>new Response('private error '+secret,{headers:{'content-type':'text/plain'}}))).status,503);
  assert.ok(logs.some(x=>x.includes('upstream_response')&&x.includes('503')));
  assert.ok(logs.some(x=>x.includes('upstream_fetch_or_response_error')));
  assert.ok(logs.some(x=>x.includes('unexpected_content_type')));
  assert.ok(!logs.join('').includes(secret));assert.ok(!logs.join('').includes(path));
 }finally{console.log=saved;}
});
