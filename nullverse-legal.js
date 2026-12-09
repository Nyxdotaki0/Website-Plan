import { supabase } from "./supabaseClient.js?v=20261209-aegis12";
import { NULLVERSE_CONFIG } from "./nullverse-config.js?v=20260909-phasec1";

export const NULLVERSE_POLICY_VERSION = "2026-09-07-beta-1";
export const NULLVERSE_POLICY_EFFECTIVE_DATE = "September 7, 2026";
const ACCEPTANCE_STORAGE_KEY = `nullverse_policy_ack_${NULLVERSE_POLICY_VERSION}`;

const POLICY_PAGES = new Set([
  "terms.html", "privacy.html", "community-guidelines.html", "copyright.html",
  "content-policy.html", "safety.html", "contact.html"
]);

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function currentPage() {
  return (location.pathname.split("/").pop() || "index.html").toLowerCase();
}

function ensureStyles() {
  if (document.querySelector('link[href^="legal-trust.css"]')) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "legal-trust.css?v=20261209-footer1";
  document.head.appendChild(link);
}

function injectFooter() {
  if (document.querySelector(".nv-site-footer")) return;
  const footer = document.createElement("footer");
  footer.className = "nv-site-footer";
  footer.setAttribute("aria-label", "Nullverse legal and trust links");
  footer.innerHTML = `
    <div class="nv-site-footer-inner">
      <div class="nv-site-footer-brand">
        <a href="index.html" aria-label="Nullverse Home"><img src="Nullverse-3.png" alt="Nullverse"></a>
        <p>Shared-world storytelling, creator galleries, literature, comics, and community spaces. Currently in closed beta.</p>
      </div>
      <div class="nv-site-footer-links">
        <div class="nv-site-footer-group"><strong>Legal</strong><a href="terms.html">Terms of Service</a><a href="privacy.html">Privacy</a><a href="copyright.html">Copyright / DMCA</a></div>
        <div class="nv-site-footer-group"><strong>Community</strong><a href="community-guidelines.html">Community Guidelines</a><a href="content-policy.html">Age & Content Policy</a><a href="safety.html">Safety Center</a></div>
        <div class="nv-site-footer-group"><strong>Help</strong><a href="contact.html">Contact Nullverse</a><a href="contact.html?category=appeal">Moderation Appeal</a><a href="contact.html?category=security">Security Report</a></div>
        <div class="nv-site-footer-group"><strong>Beta</strong><a href="login.html">Beta Login</a><a href="index.html">Home</a><a href="explore.html">Explore</a></div>
      </div>
      <div class="nv-site-footer-bottom"><span>© ${new Date().getFullYear()} nullverse. All rights reserved.</span><span>Policy version ${escapeHtml(NULLVERSE_POLICY_VERSION)}</span></div>
    </div>`;
  document.body.appendChild(footer);
}

async function recordAcceptance(user, source = "existing_user_prompt") {
  if (!user?.id) return { ok: false, reason: "no_user" };
  const payload = {
    user_id: user.id,
    policy_version: NULLVERSE_POLICY_VERSION,
    terms_version: NULLVERSE_POLICY_VERSION,
    privacy_version: NULLVERSE_POLICY_VERSION,
    accepted_at: new Date().toISOString(),
    acceptance_source: source,
    device_info: navigator.userAgent || null
  };

  try {
    const { error } = await supabase.from("legal_acceptances").upsert(payload, { onConflict: "user_id,policy_version" });
    if (error) throw error;
    localStorage.setItem(ACCEPTANCE_STORAGE_KEY, "true");
    return { ok: true };
  } catch (error) {
    console.warn("Legal acceptance storage is not available yet:", error?.message || error);
    return { ok: false, reason: "table_unavailable", error };
  }
}

async function hasCurrentAcceptance(user) {
  if (!user?.id) return true;
  if (localStorage.getItem(ACCEPTANCE_STORAGE_KEY) === "true") return true;

  try {
    const { data, error } = await supabase
      .from("legal_acceptances")
      .select("policy_version")
      .eq("user_id", user.id)
      .eq("policy_version", NULLVERSE_POLICY_VERSION)
      .maybeSingle();
    if (error) throw error;
    if (data) {
      localStorage.setItem(ACCEPTANCE_STORAGE_KEY, "true");
      return true;
    }
    return false;
  } catch (error) {
    // Never brick the beta if the migration has not been applied yet.
    console.warn("Legal acceptance check skipped until Phase B migration is installed:", error?.message || error);
    return true;
  }
}

function showPolicyAcceptance(user) {
  if (document.querySelector(".nv-policy-backdrop")) return;
  const backdrop = document.createElement("div");
  backdrop.className = "nv-policy-backdrop";
  backdrop.innerHTML = `
    <section class="nv-policy-card" role="dialog" aria-modal="true" aria-labelledby="nv-policy-title">
      <p class="nv-legal-kicker">Policy Update</p>
      <h2 id="nv-policy-title">Review the Nullverse beta policies</h2>
      <p>To keep using Nullverse, please review the current Terms of Service and Privacy Policy. These policies also incorporate the Community Guidelines and Age & Content Policy.</p>
      <div class="nv-policy-actions"><a href="terms.html" target="_blank" rel="noopener">Open Terms</a><a href="privacy.html" target="_blank" rel="noopener">Open Privacy</a><a href="community-guidelines.html" target="_blank" rel="noopener">Community Guidelines</a></div>
      <label class="nv-policy-check"><input id="nv-policy-confirm" type="checkbox"><span>I have reviewed and agree to the Terms of Service and acknowledge the Privacy Policy for policy version <strong>${escapeHtml(NULLVERSE_POLICY_VERSION)}</strong>.</span></label>
      <p class="nv-policy-error" aria-live="polite"></p>
      <div class="nv-policy-actions"><button type="button" class="primary" data-nv-policy-accept disabled>Agree & Continue</button><button type="button" data-nv-policy-signout>Sign Out</button></div>
    </section>`;
  document.body.appendChild(backdrop);
  const check = backdrop.querySelector("#nv-policy-confirm");
  const accept = backdrop.querySelector("[data-nv-policy-accept]");
  const error = backdrop.querySelector(".nv-policy-error");
  check.addEventListener("change", () => { accept.disabled = !check.checked; });
  accept.addEventListener("click", async () => {
    accept.disabled = true;
    error.textContent = "Saving your acceptance…";
    const result = await recordAcceptance(user);
    if (result.ok) {
      backdrop.remove();
      return;
    }
    if (result.reason === "table_unavailable") {
      error.textContent = "The Phase B database migration has not been installed yet. An administrator needs to apply it before policy acceptance can be stored.";
      accept.disabled = false;
      return;
    }
    error.textContent = "Could not save your acceptance. Please try again.";
    accept.disabled = false;
  });
  backdrop.querySelector("[data-nv-policy-signout]").addEventListener("click", async () => {
    await supabase.auth.signOut();
    location.href = "login.html";
  });
}

async function syncSignupMetadataAcceptance(user) {
  const meta = user?.user_metadata || {};
  if (meta.nullverse_policy_version !== NULLVERSE_POLICY_VERSION || !meta.nullverse_terms_accepted_at) return false;
  const result = await recordAcceptance(user, "signup");
  return result.ok;
}

async function enforcePolicyAcceptance() {
  if (POLICY_PAGES.has(currentPage()) || currentPage() === "login.html" || currentPage() === "reset-password.html") return;
  try {
    const { data } = await supabase.auth.getSession();
    const user = data?.session?.user || null;
    if (!user) return;
    if (await hasCurrentAcceptance(user)) return;
    if (await syncSignupMetadataAcceptance(user)) return;
    showPolicyAcceptance(user);
  } catch (error) {
    console.warn("Policy acceptance gate skipped:", error);
  }
}

async function loadTurnstile() {
  if (!NULLVERSE_CONFIG.turnstileSiteKey) return null;
  if (window.turnstile) return window.turnstile;
  await new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-nv-turnstile-script]');
    if (existing) {
      const timer = setInterval(() => { if (window.turnstile) { clearInterval(timer); resolve(); } }, 50);
      setTimeout(() => { clearInterval(timer); window.turnstile ? resolve() : reject(new Error("Turnstile did not load.")); }, 8000);
      return;
    }
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.dataset.nvTurnstileScript = "true";
    script.onload = resolve;
    script.onerror = () => reject(new Error("Verification could not load."));
    document.head.appendChild(script);
  });
  return window.turnstile || null;
}

async function bindSupportForms() {
  document.querySelectorAll("[data-nv-support-form]").forEach(async form => {
    if (form.dataset.bound === "true") return;
    form.dataset.bound = "true";
    const status = form.querySelector("[data-nv-support-status]");
    const turnstileMount = form.querySelector("[data-nv-turnstile]");
    let turnstileToken = "";
    let turnstileWidgetId = null;

    const params = new URLSearchParams(location.search);
    const categorySelect = form.querySelector('[name="category"]');
    if (categorySelect && params.get("category")) {
      const wanted = params.get("category");
      const option = [...categorySelect.options].find(item => item.value === wanted);
      if (option) categorySelect.value = wanted;
    }

    if (turnstileMount && NULLVERSE_CONFIG.turnstileSiteKey) {
      try {
        const turnstile = await loadTurnstile();
        turnstileWidgetId = turnstile?.render(turnstileMount, {
          sitekey: NULLVERSE_CONFIG.turnstileSiteKey,
          theme: "dark",
          callback: token => { turnstileToken = token || ""; },
          "expired-callback": () => { turnstileToken = ""; },
          "error-callback": () => { turnstileToken = ""; }
        });
      } catch (error) {
        console.warn("Turnstile unavailable:", error);
      }
    }

    form.addEventListener("submit", async event => {
      event.preventDefault();
      const payload = new FormData(form);
      const email = String(payload.get("email") || "").trim();
      const subject = String(payload.get("subject") || "").trim();
      const message = String(payload.get("message") || "").trim();
      if (!email || !subject || !message) {
        status.textContent = "Email, subject, and message are required.";
        return;
      }
      if (NULLVERSE_CONFIG.turnstileSiteKey && !turnstileToken) {
        status.textContent = "Complete the verification before submitting.";
        return;
      }

      payload.set("turnstileToken", turnstileToken);
      status.textContent = "Submitting your ticket…";
      try {
        const { data, error } = await supabase.functions.invoke("submit-support-ticket", { body: payload });
        if (error) throw error;
        if (!data?.ok) throw new Error(data?.error || "The ticket could not be submitted.");
        const ticketRef = data.referenceNumber;
        form.reset();
        turnstileToken = "";
        if (window.turnstile && turnstileWidgetId !== null) window.turnstile.reset(turnstileWidgetId);
        status.textContent = `Ticket ${ticketRef} was submitted. Keep this reference number for follow-up. Nullverse aims to respond within 3–5 business days during beta, but response times are not guaranteed.`;
      } catch (error) {
        console.warn("Support ticket submission failed:", error);
        status.textContent = error?.message || "The ticket could not be submitted. Please try again.";
        turnstileToken = "";
        if (window.turnstile && turnstileWidgetId !== null) window.turnstile.reset(turnstileWidgetId);
      }
    });
  });
}

async function init() {
  ensureStyles();
  injectFooter();
  await bindSupportForms();
  await enforcePolicyAcceptance();
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once:true });
else init();

window.NullverseLegal = { version: NULLVERSE_POLICY_VERSION, effectiveDate: NULLVERSE_POLICY_EFFECTIVE_DATE, recordAcceptance };
