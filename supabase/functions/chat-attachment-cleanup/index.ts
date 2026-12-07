import { processCleanupJobs } from "./cleanup.mjs";
import { corsHeaders } from "../_shared/cors.ts";
import { authClient, bearer, consumeLimit, serviceClient } from "../_shared/common.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function reply(body: object, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  try {
    const token = bearer(req);
    if (!token) return reply({ error: "Authentication required" }, 401);
    const { data: auth, error: authError } = await authClient(token).auth.getUser(token);
    if (authError || !auth?.user) return reply({ error: "Authentication required" }, 401);
    const actor = auth.user.id;
    const body = await req.json().catch(() => null);
    const conversation = body?.conversation_id;
    if (typeof conversation !== "string" || !uuid.test(conversation)) return reply({ error: "Invalid conversation" }, 400);
    const service = serviceClient();
    if (!(await consumeLimit(service, "chat_attachment_cleanup", actor, 30, 60))) return reply({ error: "Try again shortly" }, 429);
    const { data: jobs, error: listError } = await service.rpc("nv_chat_cleanup_jobs", { p_actor: actor, p_conversation: conversation });
    if (listError || !Array.isArray(jobs)) return reply({ error: "Cleanup unavailable" }, 503);
    return reply(await processCleanupJobs(service, actor, conversation, jobs));
  } catch { return reply({ error: "Cleanup unavailable" }, 503); }
});
