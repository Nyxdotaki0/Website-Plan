// Service-only worker. The existing database manifest determines the exact scope.
// Never treat an unknown Auth or Storage response as a successful deletion.
import {requireBillingCloseout} from '../_shared/billing-deletion-guard.mjs';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function fail(stage,error){const code=typeof error?.code==='string'&&/^[a-zA-Z0-9_]{1,60}$/.test(error.code)?':'+error.code:'';throw Error(stage+code);}
function validateManifest(value){
 if(!Array.isArray(value))fail('manifest_invalid');
 for(const row of value){if(typeof row?.bucket_id!=='string'||!row.bucket_id||typeof row?.name!=='string'||!row.name)fail('manifest_invalid');}
 return value;
}
async function manifest(service,userId){const {data,error}=await service.rpc('get_user_storage_manifest',{p_user_id:userId});if(error)fail('manifest_read',error);return validateManifest(data);}
async function removeStorage(service,rows){
 const groups=new Map();
 for(const row of rows){if(!groups.has(row.bucket_id))groups.set(row.bucket_id,new Set());groups.get(row.bucket_id).add(row.name);}
 for(const [bucket,set] of groups){const names=[...set];for(let i=0;i<names.length;i+=100){const {error}=await service.storage.from(bucket).remove(names.slice(i,i+100));if(error)fail('storage_remove',error);}}
}
export async function processDeletion(service,job){
 const jobId=job?.job_id,userId=job?.user_id;
 if(!UUID.test(jobId||'')||!UUID.test(userId||'')||!Number.isFinite(Date.parse(job.scheduled_for))||Date.parse(job.scheduled_for)>Date.now())fail('invalid_or_not_due_job');
 const {data:authData,error:authError}=await service.auth.admin.getUserById(userId);
 const absent=authError?.code==='user_not_found'||authError?.status===404;
 if(authError&&!absent)fail('auth_lookup',authError);
 if(!absent&&authData?.user?.id!==userId)fail('auth_lookup_unconfirmed');
 // Preflight before any irreversible cleanup. The future provider adapter must also block new
 // checkouts once deletion is pending; do not deploy this worker before the closeout RPC.
 await requireBillingCloseout(service,userId);
 const rows=await manifest(service,userId);
 // Retain the original manifest for audit/retry, but only delete currently scoped objects.
 if(job.storage_manifest==null){const {data,error}=await service.rpc('set_account_deletion_manifest',{p_job_id:jobId,p_manifest:rows});if(error||data!==true)fail('manifest_save',error);}
 else validateManifest(job.storage_manifest);
 // Supabase Auth cannot delete a user who owns Storage objects. Use Storage API,
 // not metadata DELETE; verify the current manifest is empty before Auth deletion.
 await removeStorage(service,rows);
 if((await manifest(service,userId)).length)fail('storage_remaining');
 await requireBillingCloseout(service,userId);
 if(!absent){const {error}=await service.auth.admin.deleteUser(userId,false);if(error&&error.code!=='user_not_found'&&error.status!==404)fail('auth_delete',error);}
 // Completion RPC independently verifies both Auth and Storage absence.
 const {data,error}=await service.rpc('complete_account_deletion_job',{p_job_id:jobId});if(error||data!==true)fail('completion_unconfirmed',error);
 return 'completed';
}
