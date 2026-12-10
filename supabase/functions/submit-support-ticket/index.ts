import { corsHeaders, json } from "../_shared/cors.ts";
import { audit, authClient, bearer, clean, clientIp, consumeLimit, serviceClient } from "../_shared/common.ts";

const MAX_FILES = 5;
const MAX_FILE = 10 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["application/pdf","text/plain","text/x-log"]);

async function verifyTurnstile(token, ip, secret) {
  if (!token) return false;
  const body = new URLSearchParams({ secret, response: token });
  if (ip && ip !== "unknown") body.set("remoteip", ip);
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST", body, signal: AbortSignal.timeout(10000)
    });
    const result = await response.json().catch(() => ({}));
    return response.ok && result?.success === true;
  } catch { return false; }
}

async function recipientHash(email) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.toLowerCase()));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const turnstileSecret = Deno.env.get("TURNSTILE_SECRET_KEY");
  if (!turnstileSecret) return json({ error: "Support verification is temporarily unavailable. Please contact nullverse.business@gmail.com." }, 503);
  const service = serviceClient();
  const ip = clientIp(req);
  let userId = null;
  let verifiedEmail = null;
  const token = bearer(req);
  if (token) {
    const client = authClient(token);
    const { data } = await client.auth.getUser(token);
    userId = data?.user?.id || null;
    verifiedEmail = data?.user?.email_confirmed_at ? data.user.email : null;
  }

  const subjectKey = userId ? `user:${userId}` : `ip:${ip}`;
  if (!(await consumeLimit(service, "support_ticket", subjectKey, userId ? 8 : 4, 3600))) {
    await audit(service, "rate_limit_triggered", userId, { scope: "support_ticket" });
    return json({ error: "Too many support requests. Please try again later." }, 429);
  }

  const form = await req.formData().catch(() => null);
  if (!form) return json({ error: "Invalid form submission" }, 400);

  const turnstile = clean(form.get("turnstileToken"), 3000);
  if (!(await verifyTurnstile(turnstile, ip, turnstileSecret))) return json({ error: "Verification failed. Refresh the page and try again." }, 400);

  const username = clean(form.get("username"), 80);
  const email = clean(form.get("email"), 320).toLowerCase();
  const category = clean(form.get("category"), 50) || "general";
  const subject = clean(form.get("subject"), 140);
  const message = clean(form.get("message"), 6000);
  if (!email || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email) || !subject || !message) return json({ error: "Email, subject, and message are required." }, 400);

  const files = form.getAll("evidence").filter(v => v instanceof File);
  if (files.length > MAX_FILES) return json({ error: `Attach at most ${MAX_FILES} files.` }, 400);

  // Cap anonymous acknowledgements by recipient and platform-wide, not only IP.
  // Verified accounts receive notices at their verified account address.
  if (!userId) {
    const recipient = await recipientHash(email);
    if (!(await consumeLimit(service, "support_guest_recipient", recipient, 3, 3600)) ||
        !(await consumeLimit(service, "support_guest_global", "all", 20, 3600))) {
      return json({ error: "Support request limit reached. Please try again later or contact nullverse.business@gmail.com." }, 429);
    }
  } else if (verifiedEmail && !(await consumeLimit(service, "support_verified_recipient", await recipientHash(verifiedEmail), 8, 3600))) {
    return json({ error: "Too many support requests. Please try again later." }, 429);
  }

  const ticketRef = `NV-${Date.now().toString(36).toUpperCase()}-${crypto.randomUUID().slice(0,6).toUpperCase()}`;
  const evidencePaths = [];
  for (const file of files) {
    if (file.size > MAX_FILE) return json({ error: `${file.name} is larger than 10 MB.` }, 400);
    if (!(file.type.startsWith("image/") || ALLOWED_TYPES.has(file.type) || /\.(pdf|txt|log)$/i.test(file.name))) {
      return json({ error: `${file.name} is not an allowed evidence type.` }, 400);
    }
    const safeName = (file.name || "evidence").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0,140);
    const owner = userId || "guest";
    const path = `${owner}/${ticketRef}/${crypto.randomUUID()}-${safeName}`;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { error } = await service.storage.from("support-evidence").upload(path, bytes, { contentType: file.type || "application/octet-stream", upsert: false });
    if (error) return json({ error: "Evidence upload failed." }, 500);
    evidencePaths.push(path);
  }

  const { error } = await service.from("support_tickets").insert({
    reference_number: ticketRef, user_id: userId, username: username || null, email,
    category, subject, message, evidence_paths: evidencePaths, status: "open",
  });
  if (error) return json({ error: "Ticket could not be created." }, 500);

  await audit(service, "support_ticket_created", userId, { reference_number: ticketRef, category });
  // The database outbox queues the acknowledgement after ticket insertion.
  return json({ ok: true, referenceNumber: ticketRef });
});
