// Future worker deployment: install the billing closeout RPC first. Fail closed if unavailable.
// This preflight does not perform or claim to confirm a provider cancellation.
export async function requireBillingCloseout(service,userId){
  const {data,error}=await service.rpc('nv_billing_account_closeout_status',{p_user_id:userId});
  if(error||!data||typeof data.safeToDelete!=='boolean'||!Number.isSafeInteger(data.openCheckouts)||
    data.openCheckouts<0||!Number.isSafeInteger(data.unresolvedSubscriptions)||data.unresolvedSubscriptions<0)
    throw Error('billing_closeout_unavailable');
  if(data.safeToDelete!==true||data.openCheckouts!==0||data.unresolvedSubscriptions!==0)
    throw Error('billing_closeout_pending');
  return true;
}
