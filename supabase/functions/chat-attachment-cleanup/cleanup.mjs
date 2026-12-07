const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export async function processCleanupJobs(service, actor, conversation, jobs) {
  let pending = jobs.length > 10;
  let cleaned = 0;
  for (const job of jobs.slice(0, 10)) {
    const path = job.object_path;
    // Defense in depth: only exact server-issued paths for this JWT owner and conversation.
    const prefix = `${actor}/${conversation}/`;
    if (typeof path !== "string" || !path.startsWith(prefix) || !/^[a-zA-Z0-9_-]+-chat\.webp$/.test(path.slice(prefix.length)) || !uuid.test(job.message_id)) {
      pending = true; continue;
    }
    try {
      const { error: removeError } = await service.storage.from("chat-images").remove([path]);
      if (removeError) { pending = true; continue; }
      const { data: complete, error: completeError } = await service.rpc("nv_chat_cleanup_complete", { p_actor: actor, p_conversation: conversation, p_message: job.message_id });
      if (completeError || complete !== true) pending = true;
      else cleaned++;
    } catch { pending = true; }
  }
  return { cleaned, pending };
}
