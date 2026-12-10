import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read = p => readFileSync(p,'utf8');
const moduleSource=read('nullverse-turnstile.js');
const load=async key=>import('data:text/javascript;base64,'+Buffer.from(moduleSource.replace(/^import[^\n]+\n/,`const NULLVERSE_CONFIG={turnstileSiteKey:${JSON.stringify(key)}};\n`)).toString('base64')+'#'+Math.random());
test('staged blank site key does not break existing login',async()=>{
 const m=await load('');assert.equal(await m.getNullverseCaptcha(null),undefined);
});
test('fresh tokens, interaction-only mode, cleanup and verification failure',async()=>{
 const orig={document:globalThis.document,turnstile:globalThis.turnstile,MutationObserver:globalThis.MutationObserver};
 let opts, count=0, removed=0, failure=false;
 const anchor={isConnected:true,before(node){node.isConnected=true}};
 globalThis.document={body:{},createElement(){return {style:{},setAttribute(){},remove(){this.isConnected=false},closest(){return null}}}};
 globalThis.MutationObserver=class{observe(){}disconnect(){}};
 globalThis.turnstile={render(node,options){opts=options;return 'test-widget'},execute(){queueMicrotask(()=>failure?opts['error-callback']():opts.callback('token-'+(++count)))},remove(){removed++}};
 try{
  const m=await load('public-site-key');
  assert.equal(await m.getNullverseCaptcha(anchor),'token-1');
  assert.equal(await m.getNullverseCaptcha(anchor),'token-2');
  assert.equal(opts.appearance,'interaction-only');assert.equal(opts.theme,'dark');assert.equal(opts.execution,'execute');
  failure=true;await assert.rejects(m.getNullverseCaptcha(anchor),{name:'NullverseVerificationError'});
  failure=false;assert.equal(await m.getNullverseCaptcha(anchor),'token-3');assert.equal(removed,4);
 }finally{Object.assign(globalThis,orig)}
});
test('all existing password auth and recovery paths pass CAPTCHA tokens',()=>{
 const login=read('login.html'),settings=read('account-settings.html');
 assert.match(login,/auth\.signUp\(\{[\s\S]*?options:\s*\{\s*captchaToken,/);
 assert.match(login,/auth\.resetPasswordForEmail\(email,\s*\{\s*captchaToken,/);
 assert.equal((login.match(/auth\.signInWithPassword\(\{ email, password, options: \{ captchaToken \} \}\)/g)||[]).length,2);
 assert.match(settings,/auth\.signInWithPassword\(\{ email, password, options: \{ captchaToken \} \}\)/);
});
test('support requires server verification and caps guest recipient and global abuse',()=>{
 const code=read('supabase/functions/submit-support-ticket/index.ts');
 assert.match(code,/if \(!turnstileSecret\) return json\([\s\S]*?503\)/);
 assert.match(code,/result\?\.success === true/);
 assert.match(code,/support_guest_recipient", recipient, 3, 3600/);
 assert.match(code,/support_guest_global", "all", 20, 3600/);
 assert.match(code,/if \(!\(await verifyTurnstile\(turnstile, ip, turnstileSecret\)\)\)/);
 assert.match(read('nullverse-legal.js'),/getNullverseCaptcha\(turnstileMount \|\| status/);
});
