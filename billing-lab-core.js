// This standalone client never imports the production Supabase client.
export const STAGING_REF='ygukpebocarfvhqbwlpg';
export const STAGING_URL='https://'+STAGING_REF+'.supabase.co';
export const TEST_EMAIL='billing-test@example.com';
export function validPublicKey(input){
  const k=String(input||'').trim();
  if(/^sb_publishable_[A-Za-z0-9_-]{10,200}$/.test(k))return true;
  // Legacy anon JWTs must identify the staging project, and never service_role.
  try{
    const parts=k.split('.');
    if(parts.length!==3||!parts.every(p=>/^[A-Za-z0-9_-]+$/.test(p)))return false;
    const claims=JSON.parse(atob(parts[1].replace(/-/g,'+').replace(/_/g,'/')));
    return claims.role==='anon'&&claims.ref===STAGING_REF;
  }catch{return false;}
}
export const planLabel=id=>id==='premium_monthly'?'Premium Monthly':id==='premium_annual'?'Premium Annual':'Unknown plan';
export const formatMoney=(minor,currency)=>Number.isInteger(minor)&&currency==='USD'?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(minor/100):'—';
export const formatDate=value=>{const d=new Date(value);return value&&Number.isFinite(+d)?d.toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):'—';};
export function permittedActions(s,now=Date.now()){
  const active=['active','past_due'].includes(s.status)&&s.auto_renews===true&&Date.parse(s.paid_through)>now;
  return {renew:active,fail:active&&s.status==='active',cancel:active,expire:['active','past_due','canceled'].includes(s.status),refund:['active','past_due','canceled','expired'].includes(s.status)};
}
export function validOverview(data){
  return data?.environment==='staging'&&data.projectRef===STAGING_REF&&data.realPaymentsEnabled===false&&data.actualPremium===false
    &&Array.isArray(data.plans)&&Array.isArray(data.subscriptions)&&Array.isArray(data.events);
}
export function validPolicyOverview(data){
  return validOverview(data)&&data.mode==='single_membership'&&Number.isFinite(Date.parse(data.virtualNow))
    &&Array.isArray(data.checkoutHistory)&&Array.isArray(data.commands)
    &&(data.current===null||typeof data.current?.id==='string')
    &&(data.pendingCheckout===null||typeof data.pendingCheckout?.checkout_id==='string');
}
export function validReadinessOverview(data){
  return validOverview(data)&&data.mode==='processor_readiness'&&data.emailDeliveryEnabled===false
    &&Array.isArray(data.cases)&&Array.isArray(data.deliveries)&&Array.isArray(data.notices)&&Array.isArray(data.commands)
    &&typeof data.closeout?.safeToDelete==='boolean';
}
export function createLabClient(fetcher=fetch,mode='independent'){
  if(!['independent','policy','readiness'].includes(mode))throw new Error('Unknown billing lab mode.');
  const policy=mode==='policy',readiness=mode==='readiness';
  const overviewPath=readiness?'/rest/v1/rpc/nv_billing_readiness_lab_overview':policy?'/rest/v1/rpc/nv_billing_policy_lab_overview':'/rest/v1/rpc/nv_billing_lab_overview';
  const actionPath=readiness?'/rest/v1/rpc/nv_billing_readiness_lab_action':policy?'/rest/v1/rpc/nv_billing_policy_lab_action':'/rest/v1/rpc/nv_billing_lab_action';
  let key='',token='';
  async function request(path,body,{auth=true}={}){
    if(!key||!validPublicKey(key)||auth&&!token)throw new Error('Sign in to staging first.');
    const headers={apikey:key,'Content-Type':'application/json'};
    if(auth)headers.Authorization='Bearer '+token;
    let response;
    try{response=await fetcher(STAGING_URL+path,{method:'POST',headers,body:JSON.stringify(body),cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.timeout(15000)});}
    catch{const e=new Error('Staging request could not be confirmed. Check your connection.');e.uncertain=true;throw e;}
    let data;try{data=await response.json();}catch{data=null;}
    if(!response.ok){const e=new Error(response.status===401?'Staging sign-in expired or was rejected.':data?.message||data?.msg||'Staging request failed.');e.uncertain=response.status>=500||response.status===429;e.status=response.status;throw e;}
    if(data===null && path!=='/auth/v1/logout?scope=local'){const e=new Error('Unexpected staging response.');e.uncertain=true;throw e;}
    return data;
  }
  return {
    async signIn(publicKey,password){
      key=String(publicKey).trim();
      if(!validPublicKey(key)){key='';throw new Error('Use the staging publishable or legacy anon key, never a secret/service-role key.');}
      try{
        const data=await request('/auth/v1/token?grant_type=password',{email:TEST_EMAIL,password},{auth:false});
        if(!data?.access_token||data?.user?.email?.toLowerCase()!==TEST_EMAIL)throw new Error('The disposable test account could not be verified.');
        token=data.access_token; // No refresh token or browser storage.
        return await this.overview();
      }catch(e){key='';token='';throw e;}
    },
    async overview(){
      const data=await request(overviewPath,{});
      if(!(readiness?validReadinessOverview(data):policy?validPolicyOverview(data):validOverview(data)))throw new Error('Staging isolation check failed. Lab is locked.');
      return data;
    },
    async action(command){
      const data=await request(actionPath,command);
      if(data?.environment!=='staging'||(readiness?data.mode!=='processor_readiness'||!['recorded','duplicate'].includes(data.outcome):policy?data.mode!=='single_membership'||!['recorded','duplicate'].includes(data.outcome):!['created','updated','duplicate'].includes(data.outcome))){const e=new Error('Unexpected simulation result.');e.uncertain=true;throw e;}
      return data;
    },
    async signOut(){
      try{if(token)await request('/auth/v1/logout?scope=local',{});}catch{}finally{key='';token='';}
    }
  };
}
