import { supabase } from "./supabaseClient.js?v=20261209-aegis12";
import { NULLVERSE_GUEST_FLAGS, isSignedOutPublicReaderRoute } from "./nullverse-guest.js?v=20261210-launch1";
import { getNullverseCaptcha } from "./nullverse-turnstile.js?v=20261210-email2";

import { FOOTER_POLICY_VERSION, ensureLegalStyles, mountLegalFooter } from "./nullverse-legal-footer.js?v=20261215-safety1";

export const NULLVERSE_POLICY_VERSION = FOOTER_POLICY_VERSION;
export const NULLVERSE_POLICY_EFFECTIVE_DATE = "December 15, 2026";
const ACCEPTANCE_STORAGE_KEY = `nullverse_policy_ack_${NULLVERSE_POLICY_VERSION}`;

const confirmedAcceptances = new Set();

const POLICY_PAGES = new Set([
  "terms.html", "privacy.html", "community-guidelines.html", "copyright.html",
  "content-policy.html", "safety.html", "contact.html"
]);

// Regular pages have a legal footer regardless of the public guest gate.
// Full-screen editing/creation workspaces are deliberately not listed.
const REGULAR_FOOTER_PAGES = new Set([
  "login.html", "reset-password.html", "profile-setup.html",
  "account-settings.html", "admin.html", "dashboard.html", "notifications.html",
  "messages.html", "chat.html", "index.html", "explore.html", "creators.html", "gallery.html", "premium.html",
  "world.html", "comic.html", "literature.html", "profile.html"
]);
const GUEST_BROWSING_PAGES = new Set([
  "world-additions.html", "world-comments.html", "world-qa.html",
  "addition.html", "character.html", "story.html",
  "creator-gallery.html", "creator-gallery-item.html",
  "literature-comments.html", "literature-qa.html"
]);

function shouldShowFooter() {
  // The membership page must keep its legal ledger even on extensionless/rewritten URLs.
  if (document.body?.dataset?.page === "premium") return true;
  const page = currentPage();
  return REGULAR_FOOTER_PAGES.has(page) || POLICY_PAGES.has(page) ||
    isSignedOutPublicReaderRoute() ||
    (NULLVERSE_GUEST_FLAGS.publicGuestAccess && GUEST_BROWSING_PAGES.has(page));
}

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

function injectFooter() {
  if (!shouldShowFooter()) {
    document.querySelector(".nv-site-footer")?.remove();
    return;
  }
  mountLegalFooter({ policyVersion: NULLVERSE_POLICY_VERSION, compact: currentPage() === "chat.html" });
}

function acceptanceKey(user) {
  return `${ACCEPTANCE_STORAGE_KEY}_${user.id}`;
}

function rememberAcceptance(user) {
  const key = acceptanceKey(user);
  confirmedAcceptances.add(key);
  // Browser storage is optional. A successful database write remains successful
  // even if storage is blocked, full, or disabled.
  try { localStorage.setItem(key, "true"); } catch {}
}

function cachedAcceptance(user) {
  const key = acceptanceKey(user);
  if (confirmedAcceptances.has(key)) return true;
  try { return localStorage.getItem(key) === "true"; } catch { return false; }
}

async function recordAcceptance(user, source = "existing_user_prompt") {
  if (!user?.id) return { ok: false, reason: "no_user" };
  if (cachedAcceptance(user)) return { ok: true };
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
    // The unique (user_id, policy_version) constraint makes repeated submissions
    // idempotent, including from two tabs. Preserve the original acceptance date.
    const { error } = await supabase.from("legal_acceptances").upsert(payload, {
      onConflict: "user_id,policy_version", ignoreDuplicates: true
    });
    if (error) throw error;
    rememberAcceptance(user);
    return { ok: true };
  } catch (error) {
    console.warn("Legal acceptance storage is not available yet:", error?.message || error);
    return { ok: false, reason: "table_unavailable", error };
  }
}

async function hasCurrentAcceptance(user) {
  if (!user?.id || cachedAcceptance(user)) return true;
  try {
    const { data, error } = await supabase
      .from("legal_acceptances")
      .select("policy_version")
      .eq("user_id", user.id)
      .eq("policy_version", NULLVERSE_POLICY_VERSION)
      .maybeSingle();
    if (error) throw error;
    if (data) {
      rememberAcceptance(user);
      return true;
    }
    return false;
  } catch (error) {
    // Preserve the existing availability behavior: an unavailable lookup should
    // not lock out all users or present a potentially duplicate prompt.
    console.warn("Legal acceptance lookup failed:", error?.message || error);
    return true;
  }
}

function showPolicyAcceptance(user) {
  if (cachedAcceptance(user) || document.querySelector(".nv-policy-backdrop")) return;
  const backdrop = document.createElement("div");
  backdrop.className = "nv-policy-backdrop";
  backdrop.innerHTML = `
    <section class="nv-policy-card" role="dialog" aria-modal="true" aria-labelledby="nv-policy-title">
      <p class="nv-legal-kicker">Policy Update</p>
      <h2 id="nv-policy-title">Review the Nullverse policies</h2>
      <p>We clarified content ratings, child safety rules and consent in messages. The updated policies also explain how to request intimate image removal and when we may share safety information with authorities.</p>
      <div class="nv-policy-actions"><a href="terms.html" target="_blank" rel="noopener">Open Terms</a><a href="privacy.html" target="_blank" rel="noopener">Open Privacy</a><a href="community-guidelines.html" target="_blank" rel="noopener">Community Guidelines</a><a href="content-policy.html" target="_blank" rel="noopener">Age & Content Policy</a></div>
      <label class="nv-policy-check"><input id="nv-policy-confirm" type="checkbox"><span>I have reviewed and agree to the Terms of Service and acknowledge the Privacy Policy for policy version <strong>${escapeHtml(NULLVERSE_POLICY_VERSION)}</strong>.</span></label>
      <p class="nv-policy-error" aria-live="polite"></p>
      <div class="nv-policy-actions"><button type="button" class="primary" data-nv-policy-accept disabled>Agree & Continue</button><button type="button" data-nv-policy-signout>Sign Out</button></div>
    </section>`;
  document.body.appendChild(backdrop);
  const check = backdrop.querySelector("#nv-policy-confirm");
  const accept = backdrop.querySelector("[data-nv-policy-accept]");
  const error = backdrop.querySelector(".nv-policy-error");
  let saving = false;
  function dismiss() {
    window.removeEventListener("storage", onAcceptanceStorage);
    backdrop.remove();
  }
  function onAcceptanceStorage(event) {
    if (event.key === acceptanceKey(user) && event.newValue === "true") dismiss();
  }
  window.addEventListener("storage", onAcceptanceStorage);
  check.addEventListener("change", () => { accept.disabled = saving || !check.checked; });
  accept.addEventListener("click", async () => {
    if (saving || !check.checked) return;
    saving = true;
    check.disabled = true;
    accept.disabled = true;
    error.textContent = "Saving your acceptance…";
    const result = await recordAcceptance(user);
    if (result.ok) {
      dismiss();
      return;
    }
    saving = false;
    check.disabled = false;
    if (result.reason === "table_unavailable") {
      error.textContent = "We could not save your policy acceptance. Please try again or contact support.";
      accept.disabled = !check.checked;
      return;
    }
    error.textContent = "Could not save your acceptance. Please try again.";
    accept.disabled = !check.checked;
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

function removalRequestMessage(payload) {
  const role = payload.get("role")?.trim();
  const location = payload.get("location")?.trim();
  const statement = payload.get("statement")?.trim();
  const signature = payload.get("signature")?.trim();
  if (!role || !location || !statement || !signature) return "";
  return [
    "I request removal of the intimate material identified below.",
    role,
    "Location: " + location,
    "The person depicted believes in good faith that this material was shared without their consent.",
    "Circumstances: " + statement,
    "Electronic signature: " + signature
  ].join("\n\n");
}

async function bindSupportForms() {
  document.querySelectorAll("[data-nv-support-form]").forEach(async form => {
    if (form.dataset.bound === "true") return;
    form.dataset.bound = "true";
    const status = form.querySelector("[data-nv-support-status]");
    const turnstileMount = form.querySelector("[data-nv-turnstile]");
    let submitting = false;

    const params = new URLSearchParams(location.search);
    const isRemoval = form.hasAttribute("data-nv-removal");
    const submit = form.querySelector('button[type="submit"]');
    const categorySelect = form.querySelector('select[name="category"]');
    if (categorySelect && params.get("category")) {
      const wanted = params.get("category");
      const option = [...categorySelect.options].find(item => item.value === wanted);
      if (option) categorySelect.value = wanted;
    }

    submit.disabled = false;
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (submitting) return;
      const payload = new FormData(form);
      const email = String(payload.get("email") || "").trim();
      const subject = String(payload.get("subject") || "").trim();
      if (isRemoval) {
        const request = removalRequestMessage(payload);
        if (!request) {
          status.textContent = "Please complete all removal fields and sign the request.";
          return;
        }
        payload.set("message", request);
        for (const field of ["role", "location", "statement", "signature"]) payload.delete(field);
      }
      // An empty file input can produce a zero-byte File in multipart requests.
      if (!form.elements.namedItem("evidence")?.files.length) payload.delete("evidence");
      const message = String(payload.get("message") || "").trim();
      if (!email || !subject || !message) {
        status.textContent = "Email, subject, and message are required.";
        return;
      }
      submitting = true;
      submit.disabled = true;
      status.textContent = "Submitting your ticket…";
      try {
        const token = await getNullverseCaptcha(turnstileMount || status, { mount: Boolean(turnstileMount) });
        payload.set("turnstileToken", token || "");
        const { data, error } = await supabase.functions.invoke("submit-support-ticket", { body: payload });
        if (error) {
          const response = await error.context?.json?.().catch(() => null);
          throw new Error(response?.error || error.message);
        }
        if (!data?.ok) throw new Error(data?.error || "The ticket could not be submitted.");
        const ticketRef = data.referenceNumber;
        form.reset();
        const label = isRemoval ? "Removal request" : "Ticket";
        status.textContent = `${label} ${ticketRef} was submitted. Keep this reference number for follow-up.`;
      } catch (error) {
        console.warn("Support ticket submission failed:", error);
        status.textContent = error?.message || "The ticket could not be submitted. Please try again.";
      } finally {
        submitting = false;
        submit.disabled = false;
      }
    });
  });
}

async function init() {
  ensureLegalStyles();
  injectFooter();
  await bindSupportForms();
  await enforcePolicyAcceptance();
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once:true });
else init();

window.NullverseLegal = { version: NULLVERSE_POLICY_VERSION, effectiveDate: NULLVERSE_POLICY_EFFECTIVE_DATE, recordAcceptance };
