import test from 'node:test';
import assert from 'node:assert/strict';
import {classify,handle,countWindow,counterName} from './worker.mjs';
const req=(path,agent='Mozilla/5.0',method='GET')=>new Request('https://preview.nullverse.dev'+path,{method,headers:{'user-agent':agent,'cf-connecting-ip':'192.0.2.1','x-nullverse-aegis-origin':'spoof'}});
const ctx={waitUntil(){}};
const good={limit:async()=>({success:true})}, bad={limit:async()=>({success:false})};
const env={AEGIS_PAGES:good,AEGIS_MEDIA:good};
const origin=async r=>new Response(r.headers.get('x-nullverse-aegis-origin')||'ok');
test('known AI agents are denied, including lowercase and versioned agents',async()=>{for(const agent of ['GPTBot/1.0','Mozilla (compatible; ClaudeBot/1.0)','ccbot','Bytespider','OAI-SearchBot'])assert.equal((await handle(req('/literature.html',agent),env,ctx,origin)).status,403);});
test('robots stays accessible to AI agents',async()=>assert.equal((await handle(req('/robots.txt','GPTBot'),env,ctx,origin)).status,200));
test('normal guest and editor pages remain accessible',async()=>{for(const p of ['/','/creator-gallery.html','/literature.html','/edit-world.html','/showcase','/admin.html'])assert.equal((await handle(req(p),env,ctx,origin)).status,200);});
test('page bursts and media bursts independently blocked',async()=>{const r=await handle(req('/literature.html'),{...env,AEGIS_PAGES:bad},ctx,origin);assert.equal(r.status,429);assert.equal(r.headers.get('retry-after'),'60');assert.equal((await handle(req('/a.webp?v=1'),{...env,AEGIS_MEDIA:bad},ctx,origin)).status,429);assert.equal((await handle(req('/a.webp'),{...env,AEGIS_PAGES:bad},ctx,origin)).status,200);});
test('scripts and normal non-read requests pass',async()=>{assert.equal(classify(req('/admin.js')),'pass');assert.equal(classify(req('/login.html','Mozilla','POST')),'pass');});
test('origin secret overwritten or stripped',async()=>{assert.equal(await (await handle(req('/'),env,ctx,origin)).text(),'ok');assert.equal(await (await handle(req('/'),{...env,AEGIS_ORIGIN_SECRET:'test-secret'},ctx,origin)).text(),'test-secret');});
test('limiter failure preserves browsing',async()=>assert.equal((await handle(req('/'),{...env,AEGIS_PAGES:{limit:async()=>{throw Error('offline')}}},ctx,origin)).status,200));

test('diagnostics distinguish missing IP and missing binding without disclosing IP',async(t)=>{
  const messages=[];t.mock.method(console,'log',m=>messages.push(JSON.parse(m)));
  const r=new Request('https://aegis-preview.nullverse.dev/literature.html');
  assert.equal((await handle(r,env,ctx,origin)).status,200);
  assert.equal(messages.at(-1).result,'missing_visitor_ip');
  const r2=new Request(r,{headers:{'cf-connecting-ip':'192.0.2.1'}});
  assert.equal((await handle(r2,{},ctx,origin)).status,200);
  assert.equal(messages.at(-1).result,'missing_binding');
  assert.equal((await handle(r2,env,ctx,origin)).status,200);
  assert.equal(messages.at(-1).result,'allowed');
  assert.equal((await handle(r2,{...env,AEGIS_PAGES:bad},ctx,origin)).status,429);
  assert.ok(messages.some(m=>m.result==='blocked'));
  assert.ok(!JSON.stringify(messages).includes('192.0.2.1'));
  const before=messages.length;await handle(req('/'),env,ctx,origin);assert.equal(messages.length,before);
});


test('rolling 60-second window allows 90 pages, blocks extras, then recovers',()=>{
  let hits=[];
  for(let i=0;i<90;i++){const r=countWindow(hits,100000+i,90);assert.equal(r.success,true);hits=r.active;}
  assert.equal(countWindow(hits,100100,90).success,false);
  assert.equal(countWindow(hits,160000,90).success,true);
});
test('media limit independently permits 300 calls',()=>{
  let hits=[];
  for(let i=0;i<300;i++){const r=countWindow(hits,100000+i,300);assert.equal(r.success,true);hits=r.active;}
  assert.equal(countWindow(hits,100500,300).success,false);
});
test('counter keys stable, pseudonymous, isolated by host and traffic type',async()=>{
  const a=await counterName('preview.nullverse.dev','page','192.0.2.1','test-secret');
  assert.match(a,/^[a-f0-9]{64}$/);assert.equal(a,await counterName('preview.nullverse.dev','page','192.0.2.1','test-secret'));
  assert.notEqual(a,await counterName('nullverse.dev','page','192.0.2.1','test-secret'));
  assert.notEqual(a,await counterName('preview.nullverse.dev','media','192.0.2.1','test-secret'));
  assert.notEqual(a,await counterName('preview.nullverse.dev','page','192.0.2.2','test-secret'));
});
test('stateful decision overrides native allowance; errors fall back',async()=>{
  const makeCounter=(fn)=>({idFromName:n=>n,get:()=>({fetch:fn})});
  const e={...env,AEGIS_EVENT_SECRET:'test-secret',AEGIS_COUNTER:makeCounter(async()=>Response.json({success:false}))};
  assert.equal((await handle(req('/'),e,ctx,origin)).status,429);
  assert.equal((await handle(req('/'),{...e,AEGIS_COUNTER:makeCounter(async()=>Response.json({success:true})),AEGIS_PAGES:bad},ctx,origin)).status,200);
  assert.equal((await handle(req('/'),{...e,AEGIS_COUNTER:makeCounter(async()=>{throw Error('offline')}),AEGIS_PAGES:bad},ctx,origin)).status,429);
});
