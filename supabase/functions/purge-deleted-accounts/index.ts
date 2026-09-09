import { corsHeaders, json } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/common.ts";
import { sendEmail } from "../_shared/email.ts";

async function removeStorage(service, manifest) {
  const groups = new Map();
  for (const row of manifest || []) {
    const bucket = String(row?.bucket_id || "");
    const name = String(row?.name || "");
    if (!bucket || !name) continue;
    if (!groups.has(bucket)) groups.set(bucket, []);
    groups.get(bucket).push(name);
  }
  for (const [bucket, names] of groups) {
    for (let i=0;i<names.length;i+=100) {
      const { error } = await service.storage.from(bucket).remove(names.slice(i,i+100));
      if (error) throw new Error(`Storage cleanup failed in ${bucket}: ${error.message}`);
    }
  }
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const expected = Deno.env.get("NULLVERSE_DELETION_CRON_SECRET");
  if (!expected || req.headers.get("x-nullverse-cron-secret") !== expected) return json({ error: "Unauthorized" }, 401);
  const service = serviceClient();
  const results = [];

  for (let n=0;n<10;n++) {
    const { data: claimed, error: claimError } = await service.rpc("claim_due_account_deletion");
    if (claimError) return json({ error: claimError.message }, 500);
    const job = Array.isArray(claimed) ? claimed[0] : null;
    if (!job) break;
    const jobId = job.job_id;
    const userId = job.user_id;
    try {
      let manifest = Array.isArray(job.storage_manifest) ? job.storage_manifest : null;
      if (!manifest) {
        const { data, error } = await service.rpc("get_user_storage_manifest", { p_user_id: userId });
        if (error) throw error;
        manifest = Array.isArray(data) ? data : [];
        const { error: manifestError } = await service.rpc("set_account_deletion_manifest", { p_job_id: jobId, p_manifest: manifest });
        if (manifestError) throw manifestError;
      }

      let email = "";
      const { data: authUser } = await service.auth.admin.getUserById(userId);
      email = authUser?.user?.email || "";
      if (authUser?.user) {
        const { error: deleteError } = await service.auth.admin.deleteUser(userId, false);
        if (deleteError) throw deleteError;
      }
      // Only remove media after database/Auth deletion succeeded. If this fails,
      // the manifest remains on the job and a retry can finish cleanup safely.
      await removeStorage(service, manifest);
      const { error: doneError } = await service.rpc("complete_account_deletion_job", { p_job_id: jobId });
      if (doneError) throw doneError;
      if (email) await sendEmail(email, "Your Nullverse account was deleted", "<p>Your Nullverse account deletion has completed.</p>");
      results.push({ userId, status: "completed" });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await service.rpc("fail_account_deletion_job", { p_job_id: jobId, p_error: message, p_retry: true });
      results.push({ userId, status: "retry", error: message.slice(0,500) });
    }
  }
  return json({ ok: true, results });
});
