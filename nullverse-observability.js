import { supabase } from "./supabaseClient.js?v=20261209-aegis12";

const MAX_MESSAGE = 900;
const MAX_STACK = 4000;
const seen = new Map();

function scrub(value, max = MAX_MESSAGE) {
  let text = String(value ?? "");
  text = text.replace(/Bearer\s+[A-Za-z0-9._~+\/-]+/gi, "Bearer [redacted]");
  text = text.replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/gi, "[redacted-key]");
  text = text.replace(/[A-Fa-f0-9]{32,}/g, match => match.length > 64 ? "[redacted-token]" : match);
  return text.slice(0, max);
}

function fingerprint(message, source, line, column) {
  return [message, source, line, column].map(v => String(v ?? "")).join("|").slice(0, 1500);
}

async function submit(payload) {
  try {
    const { data } = await supabase.auth.getSession();
    if (!data?.session?.user) return;
    const key = fingerprint(payload.message, payload.source, payload.line, payload.column);
    const now = Date.now();
    const previous = seen.get(key) || 0;
    if (now - previous < 60_000) return;
    seen.set(key, now);
    if (seen.size > 100) {
      for (const [k, t] of seen) if (now - t > 10 * 60_000) seen.delete(k);
    }

    await supabase.functions.invoke("client-error-log", {
      body: {
        page: location.pathname.slice(0, 500),
        message: scrub(payload.message),
        stack: scrub(payload.stack, MAX_STACK),
        source: scrub(payload.source, 500),
        line: Number(payload.line || 0) || null,
        column: Number(payload.column || 0) || null,
        viewport: `${window.innerWidth || 0}x${window.innerHeight || 0}`,
        userAgent: scrub(navigator.userAgent, 700)
      }
    });
  } catch (_) {
    // Observability must never break the product.
  }
}

window.addEventListener("error", event => {
  submit({
    message: event.message || event.error?.message || "Window error",
    stack: event.error?.stack || "",
    source: event.filename || "",
    line: event.lineno,
    column: event.colno
  });
});

window.addEventListener("unhandledrejection", event => {
  const reason = event.reason;
  submit({
    message: reason?.message || String(reason || "Unhandled promise rejection"),
    stack: reason?.stack || "",
    source: location.pathname
  });
});
