import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {handleMedia, sealSession, SESSION_COOKIE} from '../aegis/media.mjs';
const config=JSON.parse(readFileSync(new URL('../aegis/wrangler.jsonc',import.meta.url),'utf8'));
const env={...config.vars,AEGIS_ARTWORK_SECRET:'test-only-secret-longer-than-thirty-two'};
const prod='nullverse.dev', preview='aegis-preview.nullverse.dev';
const req=(path,host=prod,options={})=>new Request(`https://${host}${path}`,options);
const read=(route,host)=>handleMedia(req('/aegis-media/'+route,host),env);
test('production expanded gallery, profile, world and studio upload switches are enabled',async()=>{
 const expected={'status':{enabled:true,uploads:true,expanded:true},'profile-status':{test:false,uploads:true},'world-status':{enabled:true,uploads:true},'studio-status':{enabled:true,uploads:true}};
 for(const [route,body] of Object.entries(expected)){const r=await read(route,prod);assert.equal(r.status,200);assert.deepEqual(await r.json(),body);}
});
test('preview pilot and owner test stay available, production test stays unavailable',async()=>{
 assert.deepEqual(await (await read('status',preview)).json(),{enabled:true,uploads:true,expanded:true});
 assert.deepEqual(await (await read('profile-status',preview)).json(),{test:true,uploads:true,previewUploads:true});
 assert.equal(env.AEGIS_ARTWORK_DISTINCT_MODE,'observe');
 const p='/aegis-media/profile-test/12345678-1234-1234-1234-123456789abc/12345678-1234-1234-1234-123456789def.png';
 assert.equal((await handleMedia(req(p),env,()=>{throw Error('unexpected fetch')})).status,404);
});
test('production passes the authenticated exact namespace to backend and preserves denial',async()=>{
 const owner='12345678-1234-1234-1234-123456789abc',id='12345678-1234-1234-1234-123456789def',token='aaa.bbb.ccc';
 const cookie=await sealSession(token,env.AEGIS_ARTWORK_SECRET,prod);
 for(const scope of ['','profile','world','profile-studio','gallery-studio']){
  const p='/aegis-media/'+(scope?scope+'/':'')+owner+'/'+id+'.png';
  const r=await handleMedia(req(p,prod,{headers:{cookie:SESSION_COOKIE+'='+cookie}}),env,async(_url,init)=>{
   assert.equal(init.headers['x-aegis-viewer-token'],token);
   assert.equal(JSON.parse(init.body).path,owner+'/'+(scope?scope+'/':'')+id+'.png');return new Response(null,{status:404});});assert.equal(r.status,404);
 }
});
test('identity guards are restrictive and cover insert/update only (static SQL check)',()=>{
 const sql=readFileSync(new URL('../supabase/migrations/202612070007_aegis12_identity_write_guards.sql',import.meta.url),'utf8');
 assert.match(sql,/as restrictive for insert to anon, authenticated/);assert.match(sql,/as restrictive for update to anon, authenticated/);
 assert.equal((sql.match(/owner_id::text=auth.uid\(\)::text/g)||[]).length,2);assert.equal((sql.match(/split_part\(name,'\/',1\)=auth.uid\(\)::text/g)||[]).length,3);
 assert.doesNotMatch(sql,/create policy[^\n]*for (select|delete|all)|update storage\.buckets/i);
});
