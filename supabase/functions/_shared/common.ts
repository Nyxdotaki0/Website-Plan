import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

export function serviceClient() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Missing Supabase service credentials");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function authClient(token) {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !key) throw new Error("Missing Supabase public credentials");
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: token ? { Authorization: `Bearer ${token}` } : {} },
  });
}

export function bearer(req) {
  const value = req.headers.get("authorization") || "";
  return value.toLowerCase().startsWith("bearer ") ? value.slice(7).trim() : "";
}

export function clientIp(req) {
  return (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for")?.split(",")[0] || "unknown").trim().slice(0, 100);
}

export async function consumeLimit(supabase, scope, subject, limit, seconds) {
  const { data, error } = await supabase.rpc("consume_security_rate_limit", {
    p_scope: scope, p_subject: subject, p_limit: limit, p_window_seconds: seconds,
  });
  if (error) throw error;
  return Boolean(data);
}

export async function audit(supabase, eventType, actorUserId, metadata = {}, targetUserId = null) {
  await supabase.from("security_audit_log").insert({ actor_user_id: actorUserId, event_type: eventType, target_user_id: targetUserId, metadata });
}

export function clean(value, max) {
  return String(value ?? "").trim().slice(0, max);
}
