import { corsHeaders } from '../_shared/cors.ts';
import { authClient, bearer, serviceClient, consumeLimit } from '../_shared/common.ts';
import { BILLING_ENABLED } from '../_shared/billing-core.mjs';
function respond(body: unknown, status=200) {
  return new Response(JSON.stringify(body), {status,headers:{...corsHeaders,'Content-Type':'application/json','Cache-Control':'no-store'}});
}
Deno.serve(async req => {
  if (req.method==='OPTIONS') return new Response('ok',{headers:corsHeaders});
  if (req.method!=='POST') return respond({error:'Method not allowed'},405);
  try {
    const token=bearer(req);
    if (!token) return respond({error:'Authentication required'},401);
    const client=authClient(token);
    const {data,error}=await client.auth.getUser(token);
    if (error || !data?.user) return respond({error:'Authentication required'},401);
    const service=serviceClient();
    const uid=data.user.id;
    if (!(await consumeLimit(service,'billing_status',uid,30,60))) return respond({error:'Try again later'},429);
    const {data: rows,error: dbError}=await service.from('nv_billing_subscriptions')
      .select('plan_id,status,paid_through,auto_renews').eq('user_id',uid).order('updated_at',{ascending:false}).limit(25);
    if (dbError) return respond({error:'Billing status unavailable'},503);
    // No provider IDs, checkout IDs, credentials, or other users' records are returned.
    return respond({paymentsEnabled:BILLING_ENABLED,subscriptions:rows||[]});
  } catch { return respond({error:'Billing status unavailable'},503); }
});
