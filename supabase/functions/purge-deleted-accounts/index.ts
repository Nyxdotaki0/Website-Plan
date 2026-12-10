import { corsHeaders, json } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/common.ts";
import { processDeletion } from "./deletion.mjs";
function diagnostic(stage: string, code?: unknown) {
  console.log(JSON.stringify({system:'nullverse',worker:'account_deletion',stage,...(typeof code==='string'&&/^[A-Za-z0-9_:-]{1,100}$/.test(code)?{code}:{})}));
}
Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const expected = Deno.env.get("NULLVERSE_DELETION_CRON_SECRET");
  if (!expected || req.headers.get("x-nullverse-cron-secret") !== expected) return json({ error: "Unauthorized" }, 401);
  let completed=0, retry=0;
  try {
    const service = serviceClient();
    for (let n=0;n<10;n++) {
      const { data: claimed, error: claimError } = await service.rpc("claim_due_account_deletion");
      if (claimError) { diagnostic('claim_failed',claimError.code); return json({ error:'claim_failed' },500); }
      if (!Array.isArray(claimed)) { diagnostic('claim_invalid'); return json({ error:'claim_invalid' },500); }
      const job=claimed[0];if(!job)break;
      try { await processDeletion(service,job);completed++; }
      catch(error) {
        const candidate=error instanceof Error?error.message:'';
        const stage=/^[a-z_]+(?::[A-Za-z0-9_]{1,60})?$/.test(candidate)?candidate:'unexpected_failure';
        diagnostic('job_retry',stage);
        const {data,error:retryError}=await service.rpc('fail_account_deletion_job',{p_job_id:job.job_id,p_error:stage,p_retry:true});
        if(retryError||data!==true){diagnostic('retry_record_failed',retryError?.code);return json({error:'retry_record_failed'},500);}
        retry++;
      }
    }
    diagnostic(retry?'run_with_retries':'run_completed');
    return json({ok:retry===0,completed,retry},retry?500:200);
  } catch { diagnostic('worker_failure');return json({error:'worker_failure'},500); }
});
