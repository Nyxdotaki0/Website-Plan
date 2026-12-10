import { serviceClient } from '../_shared/common.ts';
import { renderEmail, retryable, retryDelay } from '../_shared/notification-email.mjs';
const json=(body:unknown,status=200)=>Response.json(body,{status});
async function matches(a:string,b:string){
 const enc=new TextEncoder();
 const x=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(a)));
 const y=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(b)));
 let diff=0;for(let i=0;i<x.length;i++)diff|=x[i]^y[i];return diff===0;
}
Deno.serve(async req=>{
 if(req.method!=='POST')return json({error:'Method not allowed'},405);
 const secret=Deno.env.get('NULLVERSE_EMAIL_CRON_SECRET');
 if(!secret||!(await matches(req.headers.get('x-nullverse-email-secret')||'',secret)))return json({error:'Unauthorized'},401);
 const key=Deno.env.get('RESEND_API_KEY');
 if(!key)return json({error:'Email provider not configured'},503);
 const service=serviceClient();
 const result={accepted:0,retry:0,failed:0};
 const start=Date.now();
 for(let i=0;i<20&&Date.now()-start<40000;i++){
  const {data,error}=await service.rpc('nv_email_claim');
  if(error)return json({error:'Queue claim failed',...result},500);
  const job=data?.[0];if(!job)break;
  let patch:Record<string,unknown>;let stop=false;
  try{
   const mail=renderEmail(job.kind,{...job.details,reference:job.details?.reference||job.id});
   const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json','Idempotency-Key':`nullverse/${job.id}`},body:JSON.stringify({...mail,to:[job.recipient]}),signal:AbortSignal.timeout(8000)});
   const body=await response.json().catch(()=>({}));
   if(response.ok&&typeof body.id==='string'){
    patch={state:'accepted',provider_id:body.id,finished_at:new Date().toISOString(),last_error:null,recipient:null,details:{}};result.accepted++;
   }else{
    const retry=response.ok||retryable(response.status,body.name);
    patch={state:retry?'queued':'failed',last_error:`Resend HTTP ${response.status}`,next_attempt_at:new Date(Date.now()+retryDelay(job.attempts,response.status)*1000).toISOString(),finished_at:retry?null:new Date().toISOString()};
    if(retry)result.retry++;else result.failed++;
    stop=response.status===429||response.status===401||response.status===403;
    // A configuration failure must not burn through the rest of the queue.
    if(response.status===401||response.status===403){patch.state='queued';patch.finished_at=null;patch.next_attempt_at=new Date(Date.now()+900000).toISOString();result.failed--;result.retry++;}
   }
  }catch(e){
   patch={state:'queued',last_error:'Email rendering or transport failed',next_attempt_at:new Date(Date.now()+retryDelay(job.attempts,0)*1000).toISOString()};result.retry++;
  }
  const saved=await service.from('nullverse_email_outbox').update({...patch,lease_until:null,lease_token:null}).eq('id',job.id).eq('lease_token',job.lease_token).select('id').maybeSingle();
  if(saved.error||!saved.data)return json({error:'Queue result could not be saved',...result},500);
  if(stop)break;
  await new Promise(resolve=>setTimeout(resolve,600));
 }
 return json(result);
});
