import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source = ['../nullverse-legal-footer.js','../nullverse-legal.js'].map(file=>readFileSync(new URL(file,import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'').replace(/export (const|function) /g,'$1 ')).join('\n');
const version = '2026-12-10-1';
const accountA = {id:'account-a'}, accountB = {id:'account-b'};
function setup({rows=new Map(), storage=new Map(), blocked=false, guest=false, path='/dashboard.html', dbError=false}={}) {
  let writes=0, reads=0, footer=null;
  const readerRoutes=new Set(['creator-gallery.html','creator-gallery-item.html','literature.html']);
  const sandbox={location:{pathname:path}, navigator:{userAgent:'test'}, console:{warn(){}}, window:{},
    NULLVERSE_GUEST_FLAGS:{publicGuestAccess:guest},
    isSignedOutPublicReaderRoute:()=>readerRoutes.has(path.split('/').pop()),
    localStorage:{getItem(k){if(blocked)throw Error('blocked');return storage.get(k)??null;},setItem(k,v){if(blocked)throw Error('blocked');storage.set(k,v);}},
    document:{readyState:'loading',addEventListener(){},querySelector(sel){return sel==='.nv-site-footer'?footer:null;},createElement(){return {setAttribute(){},remove(){footer=null;},querySelector(){return {querySelector(){return {};}};}};},body:{appendChild(el){footer=el;}}},
    supabase:{from(table){assert.equal(table,'legal_acceptances');return {
      async upsert(payload,options){writes++;assert.equal(options.onConflict,'user_id,policy_version');assert.equal(options.ignoreDuplicates,true);if(dbError)return {error:Error('offline')};const key=payload.user_id+':'+payload.policy_version;if(!rows.has(key))rows.set(key,payload);return {error:null};},
      select(){let id,v;return {eq(k,value){if(k==='user_id')id=value;if(k==='policy_version')v=value;return this;},async maybeSingle(){reads++;if(dbError)return {error:Error('offline')};return {data:rows.get(id+':'+v)??null,error:null};}};}
    };}}};
  vm.createContext(sandbox);vm.runInContext(source+'\nwindow.tests={recordAcceptance,hasCurrentAcceptance,injectFooter,shouldShowFooter};',sandbox);
  return {...sandbox.window.tests,rows,storage,writes:()=>writes,reads:()=>reads,footer:()=>footer};
}
test('acceptance persists per account across fresh browsers, without re-prompt or a second write',async()=>{
  const a=setup();assert.equal(await a.hasCurrentAcceptance(accountA),false);assert.equal((await a.recordAcceptance(accountA)).ok,true);
  assert.equal(await a.hasCurrentAcceptance(accountA),true);assert.equal(await a.hasCurrentAcceptance(accountB),false);
  const fresh=setup({rows:a.rows});assert.equal(await fresh.hasCurrentAcceptance(accountA),true);assert.equal(await fresh.hasCurrentAcceptance(accountB),false);
  assert.equal((await fresh.recordAcceptance(accountA)).ok,true);assert.equal(fresh.writes(),0);assert.equal(a.rows.size,1);
});
test('blocked browser storage cannot turn a successful database write into failure',async()=>{
  const a=setup({blocked:true});assert.equal(await a.hasCurrentAcceptance(accountA),false);assert.equal((await a.recordAcceptance(accountA)).ok,true);assert.equal(await a.hasCurrentAcceptance(accountA),true);
  const fresh=setup({blocked:true,rows:a.rows});assert.equal(await fresh.hasCurrentAcceptance(accountA),true);
});
test('duplicate writes keep original acceptance timestamp and do not affect a different version',async()=>{
  const a=setup();await a.recordAcceptance(accountA);const original=a.rows.get(accountA.id+':'+version);const b=setup({rows:a.rows});await b.recordAcceptance(accountA);assert.equal(a.rows.get(accountA.id+':'+version),original);
  const prior=setup({rows:new Map([[accountA.id+':old',{policy_version:'old'}]])});assert.equal(await prior.hasCurrentAcceptance(accountA),false);
});
test('failed acceptance does not cache unrecorded consent',async()=>{
  const a=setup({dbError:true});assert.equal((await a.recordAcceptance(accountA)).ok,false);assert.equal(a.storage.size,0);assert.equal(a.rows.size,0);
});
test('legal footer is never inserted in full-screen studio and editing routes even if guest browsing is enabled',()=>{
  for(const guest of [false,true])for(const path of ['edit-world','edit-comic','edit-literature','edit-addition','create-world','create-addition','creator-gallery-studio','preview','mfa'].map(x=>'/'+x+'.html')){const a=setup({path,guest});assert.equal(a.shouldShowFooter(),false,path);a.injectFooter();assert.equal(a.footer(),null,path);}
});
test('legal footer remains on login, policies, public readers and guest-browsable routes when enabled',()=>{
  for(const path of ['login','terms','privacy','community-guidelines','content-policy','copyright','contact','safety','creator-gallery','creator-gallery-item','literature'].map(x=>'/'+x+'.html')){const a=setup({path});assert.equal(a.shouldShowFooter(),true,path);a.injectFooter();assert.equal(a.footer().className,'nv-site-footer');}
  for(const path of ['/world-additions.html','/world-comments.html','/literature-qa.html']){assert.equal(setup({path}).shouldShowFooter(),false);assert.equal(setup({path,guest:true}).shouldShowFooter(),true);}
});

test('regular pages always have the legal footer, even before public guest activation',()=>{
  for(const guest of [false,true]) for(const name of ['index','explore','creators','gallery','dashboard','account-settings','admin','notifications','messages','login','profile-setup','reset-password']) {
    const a=setup({path:'/'+name+'.html',guest}); assert.equal(a.shouldShowFooter(),true,name); a.injectFooter(); assert.equal(a.footer().className,'nv-site-footer',name); a.injectFooter(); assert.ok(a.footer());
  }
});
test('chat gets a compact expandable footer and recovery loads only the DOM footer module',()=>{
  const a=setup({path:'/chat.html'}); a.injectFooter(); assert.equal(a.footer().className,'nv-site-footer nv-site-footer--chat'); assert.match(a.footer().innerHTML,/<details/); assert.match(a.footer().innerHTML,/Terms of Service/);
  const reset=readFileSync(new URL('../reset-password.html',import.meta.url),'utf8'); assert.match(reset,/import \{ mountLegalFooter \}/); assert.doesNotMatch(reset,/src="nullverse-legal\.js/); assert.doesNotMatch(reset,/class="nv-reset-footer"/);
});

test('public world, comic, literature and profile viewers always mount one shared footer, regardless of guest flag',()=>{
  for(const guest of [false,true]) for(const name of ['world','comic','literature','profile']) {
    const a=setup({path:'/'+name+'.html',guest});
    assert.equal(a.shouldShowFooter(),true,name); a.injectFooter(); const first=a.footer();
    assert.equal(first.className,'nv-site-footer'); assert.match(first.innerHTML,/Terms of Service/);
    a.injectFooter(); assert.equal(a.footer(),first);
  }
});
