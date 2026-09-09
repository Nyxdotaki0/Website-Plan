import { corsHeaders, json } from "../_shared/cors.ts";
import { audit, authClient, bearer, consumeLimit, serviceClient } from "../_shared/common.ts";

const direct = [
  { name:"profiles", column:"id" },
  { name:"worlds", column:"owner_id" },
  { name:"world_additions", column:"author_id" },
  { name:"creator_proof_gallery", column:"owner_id" },
  { name:"creator_gallery_folders", column:"owner_id" },
  { name:"messages", column:"sender_id" },
  { name:"notifications", column:"user_id" },
  { name:"reports", column:"reporter_id" },
  { name:"moderation_appeals", column:"owner_id" },
  { name:"legal_acceptances", column:"user_id" },
  { name:"support_tickets", column:"user_id" },
  { name:"report_evidence", column:"reporter_id" },
  { name:"user_blocks", column:"blocker_id" },
  { name:"follows", column:"follower_id" },
];

async function safeRows(service, spec, uid) {
  const { data, error } = await service.from(spec.name).select("*").eq(spec.column, uid).limit(10000);
  if (error) return { unavailable: true, reason: error.message };
  return data || [];
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const token = bearer(req);
  if (!token) return json({ error: "Authentication required" }, 401);
  const client = authClient(token);
  const { data, error } = await client.auth.getUser(token);
  if (error || !data?.user) return json({ error: "Authentication required" }, 401);
  const user = data.user;
  const service = serviceClient();
  if (!(await consumeLimit(service, "data_export", user.id, 3, 86400))) return json({ error: "You can request up to three exports per day." }, 429);

  const exported = {};
  for (const spec of direct) exported[spec.name] = await safeRows(service, spec, user.id);

  // Include both sides of follow/block relationships.
  const { data: followsTo } = await service.from("follows").select("*").eq("following_id", user.id).limit(10000);
  const { data: blockedBy } = await service.from("user_blocks").select("*").eq("blocked_id", user.id).limit(10000);
  exported.follows_received = followsTo || [];
  exported.blocks_received = blockedBy || [];

  // Conversation memberships and all messages in conversations the user belongs to.
  const { data: memberships } = await service.from("conversation_members").select("*").eq("user_id", user.id).limit(10000);
  exported.conversation_members = memberships || [];
  const conversationIds = [...new Set((memberships || []).map((m) => m.conversation_id).filter(Boolean))];
  if (conversationIds.length) {
    const { data: conversations } = await service.from("conversations").select("*").in("id", conversationIds).limit(10000);
    const { data: conversationMessages } = await service.from("messages").select("*").in("conversation_id", conversationIds).limit(10000);
    exported.conversations = conversations || [];
    exported.conversation_messages = conversationMessages || [];
  }

  const { data: storageManifest } = await service.rpc("get_user_storage_manifest", { p_user_id: user.id });
  const payload = {
    format: "nullverse-user-export-v1",
    generatedAt: new Date().toISOString(),
    account: { id: user.id, email: user.email, created_at: user.created_at, user_metadata: user.user_metadata },
    data: exported,
    files: storageManifest || [],
  };
  const { data: requestRow } = await service.from("data_export_requests").insert({
    user_id: user.id, status: "completed", completed_at: new Date().toISOString(),
    metadata: { format: payload.format },
  }).select("id").single();
  await audit(service, "data_export_completed", user.id, { request_id: requestRow?.id || null }, user.id);

  return new Response(JSON.stringify(payload, null, 2), {
    headers: { ...corsHeaders, "Content-Type": "application/json", "Content-Disposition": `attachment; filename="nullverse-export-${new Date().toISOString().slice(0,10)}.json"` },
  });
});
