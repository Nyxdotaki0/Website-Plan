import { corsHeaders, json } from "../_shared/cors.ts";
import { audit, authClient, bearer, clean, consumeLimit, serviceClient } from "../_shared/common.ts";

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const token = bearer(req);
  if (!token) return json({ error: "Authentication required" }, 401);
  const client = authClient(token);
  const { data, error } = await client.auth.getUser(token);
  if (error || !data?.user) return json({ error: "Authentication required" }, 401);

  const service = serviceClient();
  if (!(await consumeLimit(service, "client_error", data.user.id, 20, 300))) return json({ ok: true });
  const body = await req.json().catch(() => ({}));
  const message = clean(body.message, 900);
  if (!message) return json({ ok: true });
  await service.from("client_error_logs").insert({
    user_id: data.user.id,
    page: clean(body.page, 500),
    message,
    stack: clean(body.stack, 4000),
    source: clean(body.source, 500),
    line: Number.isFinite(Number(body.line)) ? Number(body.line) : null,
    column_number: Number.isFinite(Number(body.column)) ? Number(body.column) : null,
    viewport: clean(body.viewport, 50),
    user_agent: clean(body.userAgent, 700),
  });
  return json({ ok: true });
});
