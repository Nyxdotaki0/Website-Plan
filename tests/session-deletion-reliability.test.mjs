import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSessionRecovery,protectedImageURL,installImageRecovery} from '../aegis-session-recovery.mjs';
import {processDeletion} from '../supabase/functions/purge-deleted-accounts/deletion.mjs';
const uid='12345678-1234-1234-1234-123456789abc',jobId='12345678-1234-1234-1234-123456789def';
const origin='https://nullverse.dev',url=`${origin}/aegis-media/profile/${uid}/${jobId}.webp`;
const session=(token,expires_at=1000000)=>({access_token:token,expires_at});
test('resume reads current Supabase session and renews changed tokens, throttles unchanged cookie writes',async()=>{
 let current=session('old'),time=1000,reads=0;const writes=[];
 const c=createSessionRecovery({auth:{getSession:async()=>{reads++;return {data:{session:current}};}},sync:async s=>{writes.push(s?.access_token);return true;},now:()=>time});
 assert.equal(await c.renew(true),true);await c.renew();assert.deepEqual(writes,['old']);
 current=session('new');await c.renew();assert.deepEqual(writes,['old','new']);
 time+=180001;await c.renew();assert.deepEqual(writes,['old','new','new']);assert.equal(reads,4);
});
test('auth change renews, logout clears even if storage still has token; signed-in event recovers',async()=>{
 let current=session('one');const writes=[];const c=createSessionRecovery({auth:{getSession:async()=>({data:{session:current}})},sync:async s=>{writes.push(s?.access_token??null);return true;},now:()=>1000});
 await c.renew();current=session('two');await c.authEvent('TOKEN_REFRESHED');await c.authEvent('SIGNED_OUT');assert.equal(await c.recover(),false);await c.renew();assert.deepEqual(writes,['one','two',null]);current=session('three');await c.authEvent('SIGNED_IN');assert.equal(writes.at(-1),'three');
});
test('expired tokens, auth errors and missing session never produce successful authenticated recovery',async()=>{
 let result={data:{session:session('expired',1)}};let writes=0,time=2000;const c=createSessionRecovery({auth:{getSession:async()=>result},sync:async()=>{writes++;return true;},now:()=>time});
 assert.equal(await c.recover(),false);assert.equal(writes,0);time+=31000;result={error:{message:'offline'}};assert.equal(await c.recover(),false);time+=31000;result={data:{session:null}};assert.equal(await c.recover(),false);assert.equal(writes,0);
});
test('burst of broken images shares a recovery, and retry has a cooldown',async()=>{
 let writes=0,release;const c=createSessionRecovery({auth:{getSession:async()=>({data:{session:session('current')}})},sync:async()=>{writes++;await new Promise(r=>release=r);return true;},now:()=>1000});
 const a=c.recover(),b=c.recover();assert.equal(a,b);await new Promise(r=>setImmediate(r));release();assert.equal(await a,true);assert.equal(await c.recover(),false);assert.equal(writes,1);
});
test('guest preview never renews authenticated cookie or retries as authenticated',async()=>{
 const writes=[];const c=createSessionRecovery({guest:()=>true,auth:{getSession:async()=>{throw Error('must not read');}},sync:async s=>{writes.push(s);return true;}});await c.renew();assert.deepEqual(writes,[null]);assert.equal(await c.recover(),false);
});
test('only exact same-origin protected image URLs can be retried',()=>{
 assert.equal(protectedImageURL(url,origin),url);
 for(const u of [url+'?x=1',url+'#x',url.replace('nullverse.dev','evil.example'),origin+'/avatar.png',origin+'/aegis-media/profile/x/y.webp'])assert.equal(protectedImageURL(u,origin),null);
});
test('image failure batch retries same URL once and ignores changed or unrelated images',async()=>{
 const tasks=[],listeners={};let attempts=0,writes=0;
 const mk=(s)=>({tagName:'IMG',isConnected:true,naturalWidth:0,complete:true,currentSrc:s,srcset:'',get src(){return this.currentSrc;},set src(v){writes++;this.currentSrc=v;listeners.error({target:this});}});
 const img=mk(url),changed=mk(url),external=mk('https://evil.example/a.png');const doc={images:[img,changed,external],addEventListener:(e,f)=>listeners[e]=f};
 const r=installImageRecovery({document:doc,origin,recover:async()=>{attempts++;changed.currentSrc=origin+'/different.png';return true;},schedule:f=>{tasks.push(f);return tasks.length;}});
 r.scan();await tasks.shift()();r.scan();assert.equal(attempts,1);assert.equal(writes,1);assert.equal(tasks.length,0);
});
const job={job_id:jobId,user_id:uid,scheduled_for:'2020-01-01T00:00:00Z',storage_manifest:null};
function mock({lookupError=null,deleteError=null,remaining=false,removeError=null,complete=true,manifestError=null,save=true,billing={safeToDelete:true,openCheckouts:0,unresolvedSubscriptions:0},billingError=null,initial=[{bucket_id:'aegis-artwork-private',name:uid+'/profile/p.webp'}]}={}){
 const calls=[];let rows=[...initial];const service={rpc:async(name,args)=>{calls.push(name);if(name==='nv_billing_account_closeout_status')return {data:billing,error:billingError};if(name==='get_user_storage_manifest')return {data:rows,error:manifestError};if(name==='set_account_deletion_manifest')return {data:save};if(name==='complete_account_deletion_job')return {data:complete};throw Error(name);},storage:{from:b=>({remove:async(names)=>{calls.push('storage_remove');if(!remaining&&!removeError)rows=[];return {error:removeError};}})},auth:{admin:{getUserById:async()=>{calls.push('auth_lookup');return {data:{user:{id:uid}},error:lookupError};},deleteUser:async()=>{calls.push('auth_delete');return {error:deleteError};}}}};return {service,calls};
}
test('deletion removes Storage and confirms absence before Auth then completes',async()=>{
 const {service,calls}=mock();assert.equal(await processDeletion(service,job),'completed');assert.deepEqual(calls,['auth_lookup','nv_billing_account_closeout_status','get_user_storage_manifest','set_account_deletion_manifest','storage_remove','get_user_storage_manifest','nv_billing_account_closeout_status','auth_delete','complete_account_deletion_job']);
});
test('unknown Auth lookup failure stops before Storage removal or completion',async()=>{const {service,calls}=mock({lookupError:{status:503,code:'unexpected_failure'}});await assert.rejects(processDeletion(service,job),/auth_lookup/);assert.deepEqual(calls,['auth_lookup']);});
test('missing Auth user can resume prior cleanup; no repeated Auth delete',async()=>{const {service,calls}=mock({lookupError:{status:404,code:'user_not_found'}});await processDeletion(service,{...job,storage_manifest:[]});assert.ok(!calls.includes('auth_delete'));assert.equal(calls.at(-1),'complete_account_deletion_job');});
test('storage errors or remaining objects prevent Auth deletion and completion',async()=>{for(const opts of [{remaining:true},{removeError:{code:'error'}},{manifestError:{code:'failed'}},{save:false}]){const {service,calls}=mock(opts);await assert.rejects(processDeletion(service,job));assert.ok(!calls.includes('auth_delete'));assert.ok(!calls.includes('complete_account_deletion_job'));}});
test('failed Auth deletion or completion never claims success; future job never touches service',async()=>{for(const opts of [{deleteError:{status:500}},{complete:false}]){const {service}=mock(opts);await assert.rejects(processDeletion(service,job));}const {service,calls}=mock();await assert.rejects(processDeletion(service,{...job,scheduled_for:'2099-01-01T00:00:00Z'}));assert.deepEqual(calls,[]);});
test('new SQL qualifies claim columns, preserves 30 days, protects completion and service-only privileges (static)',()=>{
 const sql=readFileSync(new URL('../supabase/migrations/202612090002_nullverse_deletion_reliability.sql',import.meta.url),'utf8');assert.match(sql,/on conflict on constraint account_deletion_jobs_user_id_key/);assert.match(sql,/d\.scheduled_for<=now\(\)/);assert.match(sql,/for update of d skip locked/);assert.match(sql,/interval '30 days'/);assert.match(sql,/if exists\(select 1 from auth\.users/);assert.match(sql,/if exists\(select 1 from storage\.objects/);assert.match(sql,/where d\.id=p_job_id and d\.status='processing'/);assert.match(sql,/grant execute on function public\.claim_due_account_deletion\(\) to service_role/);assert.doesNotMatch(sql,/delete from storage\.objects/i);
});

test('unsettled billing or missing closeout RPC blocks destructive account cleanup',async()=>{for(const opts of [{billing:{safeToDelete:false,openCheckouts:0,unresolvedSubscriptions:1}},{billingError:{code:'PGRST202'}},{billing:{safeToDelete:true,openCheckouts:1,unresolvedSubscriptions:0}}]){const {service,calls}=mock(opts);await assert.rejects(processDeletion(service,job),/billing_closeout/);assert.deepEqual(calls,['auth_lookup','nv_billing_account_closeout_status']);}});
