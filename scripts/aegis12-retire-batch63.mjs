// Local operator only. Never deploy or commit recovery material.
import {readFile,appendFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {createApi} from './aegis-gallery-migrate.mjs';
import {requireLegacyRole} from './aegis-sitewide-stage.mjs';
import {validate,auditSql} from './aegis12-retirement-preflight.mjs';
import {verifyBytes} from './aegis12-prepare-activation.mjs';
const root='https://baaygzddafopihtxyyjq.supabase.co';
const privateBucket='aegis-artwork-private';
const load=async p=>JSON.parse((await readFile(p,'utf8')).replace(/^\uFEFF/,''));
const fields=['id','owner','bucket','sourcePath','target','reference','ext','source','kind','rowId','field'];
export function matchRecovery(t,j,s){
 if(j.phase!=='recovery-verified'||s.phase!=='copied'||fields.some(k=>j[k]!==t[k])||['id','owner','bucket','sourcePath','target','reference','ext','sha256','size'].some(k=>j[k]!==s[k])||(t.kind==='gallery'&&j.source!==s.source))throw Error('Recovery/staging record mismatch: '+t.id);
}
export function missingPublic(status,b){return [400,404].includes(status)&&/object not found|object does not exist|no such key|NoSuchKey|not_found/i.test([b?.code,b?.error,b?.message].join(' '));}
export function uniqueTargets(targets){for(const key of [t=>t.bucket+'/'+t.sourcePath,t=>t.target,t=>t.id])if(new Set(targets.map(key)).size!==targets.length)throw Error('Duplicate retirement target');}
async function main(){
 const mode=process.argv[2];if(!['--check','--retire','--resume-audit'].includes(mode)||process.argv.length!==3||!process.env.LOCALAPPDATA)throw Error('Use --check, --retire or --resume-audit from Website on Windows.');
 const targets=await load(resolve('backups/aegis12-activation/targets.json'));validate(targets);uniqueTargets(targets);
 const dir=resolve(process.env.LOCALAPPDATA,'Nullverse','AegisRetirement','20261208-batch63');
 const sql=await readFile(resolve(dir,'verify-before-retirement.sql'),'utf8');if(sql!==auditSql(targets))throw Error('Original database preflight file differs from audited manifest.');
 if(mode==='--resume-audit'){
  const anchor=" or not exists(select 1 from storage.objects where bucket_id=t->>'bucket' and name=t->>'sourcePath')";
  if(sql.split(anchor).length!==2)throw Error('Unexpected audit format');
  process.stdout.write(sql.replace(anchor,''));return;
 }
 if(mode==='--retire'&&process.env.AEGIS_RETIRE_CONFIRM!=='RETIRE-63')throw Error('Explicit RETIRE-63 confirmation required.');
 const key=requireLegacyRole(process.env.SUPABASE_SERVICE_ROLE_KEY),auth={apikey:key,Authorization:'Bearer '+key};
 const api=createApi(key,(url,opts)=>{const u=new URL(url);if(u.pathname.startsWith('/storage/v1/object/authenticated/'))u.searchParams.set('cacheNonce',randomUUID());return fetch(u,{...opts,cache:'no-store'});});
 const log=resolve(dir,'retirement-log.jsonl');let prior=[];try{prior=(await readFile(log,'utf8')).split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s));}catch(e){if(e.code!=='ENOENT')throw e;}
 const intents=new Set(prior.filter(e=>e.phase==='delete-intent'&&targets.some(t=>t.id===e.id&&t.bucket===e.bucket&&t.sourcePath===e.sourcePath&&t.target===e.target)).map(e=>e.id));
 const record=async(t,phase,extra={})=>{await appendFile(log,JSON.stringify({id:t.id,bucket:t.bucket,sourcePath:t.sourcePath,target:t.target,sha256:t.sha256,phase,time:new Date().toISOString(),...extra})+'\n',{mode:0o600});};
 async function request(path,method='GET',body){const r=await fetch(root+path,{method,headers:{...auth,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(45000)});if(!r.ok)throw Error(method+' request failed: HTTP '+r.status);if(method==='DELETE'){await r.body?.cancel();return;}return r.json();}
 async function exists(bucket,path){const slash=path.lastIndexOf('/'),prefix=path.slice(0,slash),name=path.slice(slash+1);for(let offset=0;offset<10000;offset+=100){const rows=await request('/storage/v1/object/list/'+bucket,'POST',{prefix,search:name,limit:100,offset,sortBy:{column:'name',order:'asc'}});if(!Array.isArray(rows)||rows.length>100)throw Error('Unexpected storage listing');const hit=rows.find(r=>r.name===name);if(hit){if(!hit.id)throw Error('Exact storage entry is not a file');return true;}if(rows.length<100)return false;}throw Error('Storage listing limit exceeded');}
 async function check(t){const j=await load(resolve(dir,t.id+'.json')),s=await load(resolve(t.kind==='gallery'?'backups/aegis-gallery-expanded':'backups/aegis-sitewide',t.id+'.json'));matchRecovery(t,j,s);
  const rows=t.kind==='gallery'?await api.rows({id:'eq.'+t.rowId}):await request('/rest/v1/profiles?'+new URLSearchParams({select:'id,'+t.field,id:'eq.'+t.owner}));
  if(!Array.isArray(rows)||rows.length!==1||rows[0][t.field]!==t.reference||(t.kind==='gallery'&&rows[0].owner_id!==t.owner))throw Error('Live primary reference changed: '+t.id);
  if(!await exists(privateBucket,t.target))throw Error('Private object missing: '+t.id);
  const local=await readFile(resolve(dir,t.id+'.'+t.ext)),copy=await api.readObject(privateBucket,t.target);verifyBytes(j,local,copy);
  const present=await exists(t.bucket,t.sourcePath);if(present)verifyBytes(j,await api.readObject(t.bucket,t.sourcePath),copy);else if(!intents.has(t.id))throw Error('Unexpected missing original without retirement intent: '+t.id);
  return {present,j};
 }
 for(const [route,flags] of [['status',['enabled','uploads','expanded']],['profile-status',['uploads']]]){const r=await fetch('https://nullverse.dev/aegis-media/'+route+'?check='+randomUUID(),{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('Gateway unavailable');const j=await r.json();if(flags.some(k=>j[k]!==true))throw Error('Gateway disabled');}
 let present=0,i=0;for(const t of targets){present+=Number((await check(t)).present);console.log('Verified '+(++i)+'/63');}
 console.log('PREFLIGHT PASSED: 63/63 recovery files and private copies; '+present+' originals present.');if(mode==='--check'){console.log('READ ONLY. Nothing deleted.');return;}
 let removed=0;i=0;for(const t of targets){const {present,j}=await check(t);const entry={...t,sha256:j.sha256};if(present){await record(entry,'delete-intent');intents.add(t.id);await request('/storage/v1/object/'+t.bucket,'DELETE',{prefixes:[t.sourcePath]});await record(entry,'delete-request-accepted');if(await exists(t.bucket,t.sourcePath))throw Error('Original still listed: '+t.id);removed++;}if(!await exists(privateBucket,t.target))throw Error('Private metadata disappeared: '+t.id);await record(entry,'original-metadata-absent');console.log('Original metadata absent '+(++i)+'/63');}
 console.log('STORAGE RETIREMENT: 63/63 absent; '+removed+' newly removed.');
 async function probe(url,fresh){const u=new URL(url);if(fresh)u.searchParams.set('cacheNonce',randomUUID());try{const r=await fetch(u,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});if([400,404].includes(r.status))return {status:r.status,missing:missingPublic(r.status,await r.json().catch(()=>({})))};await r.body?.cancel();return {status:r.status,missing:false};}catch{return {status:'NETWORK_ERROR',missing:false};}}
 let pending=targets;for(let round=0;round<4&&pending.length;round++){if(round){console.log('Retrying pending public URL checks.');await sleep(22000);}const next=[];for(const t of pending){const normal=await probe(t.source,false),fresh=await probe(t.source,true);await record(t,'public-url-check',{normal,fresh});if(!normal.missing||!fresh.missing)next.push(t);}pending=next;console.log('PUBLIC URLS CONFIRMED MISSING: '+(63-pending.length)+'/63');}
 if(pending.length){console.log('Some public checks remain pending or ambiguous; no further deletion required for those objects.');process.exitCode=2;}else console.log('RETIREMENT COMPLETE: 63/63');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});
