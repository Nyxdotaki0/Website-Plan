import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {distinctArtworkDecision} from '../aegis/worker.mjs';
const root=new URL('../',import.meta.url);
const read=p=>readFileSync(new URL(p,root),'utf8');
test('enforced CSP removes eval while preserving currently required script origins',()=>{
 const headers=JSON.parse(read('vercel.json')).headers.find(x=>x.source==='/:path*').headers;
 const policy=headers.find(x=>x.key==='Content-Security-Policy')?.value;
 assert.ok(policy); assert.doesNotMatch(policy,/unsafe-eval/);
 for(const directive of ["object-src 'none'","base-uri 'self'","frame-ancestors 'none'","https://challenges.cloudflare.com","https://cdn.jsdelivr.net"])assert.ok(policy.includes(directive));
 for(const name of readdirSync(root).filter(n=>n.endsWith('.html'))){
  assert.doesNotMatch(read(name),/\beval\s*\(|\bnew\s+Function\s*\(/,name);
  assert.doesNotMatch(read(name),/@supabase\/supabase-js@2"/,name);
 }
});
test('each gallery autosave handler has a static getter and setter',()=>{
 const gallery=read('creator-gallery-studio.html');
 const list=gallery.match(/\[\s*"pushHistory",[\s\S]*?\]\.forEach\(wrapMutation\);/)[0];
 const names=[...list.matchAll(/"([A-Za-z]+)"/g)].map(m=>m[1]).concat(['saveDraft','publishLayout']);
 for(const name of names)assert.ok(gallery.includes(`${name}: { get: () => ${name}, set: value => { ${name} = value; } }`),name);
 assert.equal(names.length,37);
 assert.equal((read('account-settings.html').match(/if \(name === "saveStudioProgress"\) saveStudioProgress = wrapped;/g)||[]).length,2);
});
test('AEGIS 1.3 preview enforcement is isolated from production observe mode',async()=>{
 const vars=JSON.parse(read('aegis/wrangler.jsonc')).vars;
 const env={...vars,AEGIS_EVENT_SECRET:'test-secret',AEGIS_ARTWORK_SECRET:'test-artwork-key-longer-than-thirty-two',AEGIS_COUNTER:{idFromName:x=>x,get:()=>({fetch:async()=>Response.json({success:false})})}};
 const path='/aegis-media/12345678-1234-1234-1234-123456789abc/12345678-1234-1234-1234-123456789def.png';
 assert.equal(await distinctArtworkDecision(new Request('https://nullverse.dev'+path),env,'192.0.2.1'),true);
 assert.equal(await distinctArtworkDecision(new Request('https://aegis-preview.nullverse.dev'+path),env,'192.0.2.1'),false);
 assert.equal(await distinctArtworkDecision(new Request('https://aegis-preview.nullverse.dev'+path),{...env,AEGIS_ARTWORK_DISTINCT_ENFORCE_HOSTS:''},'192.0.2.1'),true);
});
test('audit SQL is read-only and checks privilege, policies and publication metadata',()=>{
 const sql=read('scripts/prelaunch-security-audit.sql');
 assert.match(sql,/begin transaction read only/i);
 assert.match(sql,/rollback;/i);
 for(const check of ['pg_policy','pg_publication_tables','has_function_privilege','has_table_privilege','storage.buckets','pg_db_role_setting'])assert.ok(sql.includes(check));
});
