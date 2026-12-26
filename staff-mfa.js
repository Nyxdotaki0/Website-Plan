import { supabase } from "./supabaseClient.js?v=20261209-aegis12";

const params = new URLSearchParams(location.search);
const safeReturn = value => {
  if (!value) return "admin.html";
  try {
    const url = new URL(value, location.href);
    if (url.origin !== location.origin) return "admin.html";
    return `${url.pathname.split('/').pop() || 'admin.html'}${url.search}${url.hash}`;
  } catch { return "admin.html"; }
};
const returnTo = safeReturn(params.get("return"));
let activeFactorId = null;
let enrollingFactorId = null;

const $ = id => document.getElementById(id);
function setStatus(id, text, kind = "") {
  const el = $(id); if (!el) return;
  el.textContent = text;
  el.className = `status ${kind}`.trim();
}
function roleName(profile) {
  return String(profile?.role_name || profile?.role || "creator").trim().toLowerCase();
}
function isStaff(profile) {
  return profile?.account_status === "active" && ["moderator","void_architect"].includes(roleName(profile));
}
async function signOut() {
  await supabase.auth.signOut();
  location.replace("login.html");
}
async function getAal() {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw error;
  return data || {};
}
async function verifyFactor(factorId, code, statusId) {
  const clean = String(code || "").replace(/\D/g, "").slice(0, 6);
  if (clean.length !== 6) {
    setStatus(statusId, "Enter a valid six-digit code.", "bad");
    return false;
  }
  setStatus(statusId, "Verifying…");
  const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({ factorId });
  if (challengeError) { setStatus(statusId, challengeError.message, "bad"); return false; }
  const { error } = await supabase.auth.mfa.verify({ factorId, challengeId: challenge.id, code: clean });
  if (error) { setStatus(statusId, error.message, "bad"); return false; }
  setStatus(statusId, "Verified.", "good");
  return true;
}
async function startEnrollment() {
  $("enroll-card").hidden = false;
  $("verify-card").hidden = true;
  setStatus("enroll-status", "Creating a new authenticator factor…");
  if (enrollingFactorId) {
    try { await supabase.auth.mfa.unenroll({ factorId: enrollingFactorId }); } catch (_) {}
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Nullverse Staff" });
  if (error) { setStatus("enroll-status", error.message, "bad"); return; }
  enrollingFactorId = data.id;
  const totp = data.totp || {};
  $("qr-wrap").innerHTML = "";
  if (totp.qr_code) {
    const img = document.createElement("img");
    img.src = totp.qr_code;
    img.alt = "Authenticator QR code";
    $("qr-wrap").appendChild(img);
  } else {
    $("qr-wrap").textContent = "QR code unavailable. Use the secret below.";
  }
  $("totp-secret").textContent = totp.secret || "Unavailable";
  setStatus("enroll-status", "Scan the QR code, then enter the generated six-digit code.");
}
async function renderFactors() {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) return;
  const factors = [...(data?.totp || [])];
  const card = $("factor-card");
  const list = $("factor-list");
  if (!factors.length) { card.hidden = true; return; }
  card.hidden = false;
  list.innerHTML = "";
  for (const factor of factors) {
    const row = document.createElement("div");
    row.className = "factor";
    const label = document.createElement("span");
    label.textContent = `${factor.friendly_name || "Authenticator"} · ${factor.status}`;
    row.appendChild(label);
    if (factor.status === "unverified") {
      const button = document.createElement("button");
      button.className = "secondary";
      button.type = "button";
      button.textContent = "Remove";
      button.addEventListener("click", async () => {
        button.disabled = true;
        await supabase.auth.mfa.unenroll({ factorId: factor.id });
        await initialize();
      });
      row.appendChild(button);
    }
    list.appendChild(row);
  }
}
async function initialize() {
  $("verified-card").hidden = true;
  $("verify-card").hidden = true;
  $("enroll-card").hidden = true;
  $("factor-card").hidden = true;
  $("intro").textContent = "Checking your staff account and authenticator status…";

  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData?.session?.user;
  if (!user) {
    location.replace(`login.html?next=${encodeURIComponent(`mfa.html?return=${encodeURIComponent(returnTo)}`)}`);
    return;
  }
  const { data: profile, error: profileError } = await supabase.from("nv_my_profile")
    .select("id,role,role_name,account_status")
    .eq("id", user.id).maybeSingle();
  if (profileError) throw profileError;
  if (!isStaff(profile)) {
    $("intro").textContent = "This account does not currently require staff MFA.";
    $("verified-card").hidden = false;
    $("continue-button").href = returnTo;
    return;
  }

  const aal = await getAal();
  await renderFactors();
  if (aal.currentLevel === "aal2") {
    $("intro").textContent = "Your staff session is verified.";
    $("verified-card").hidden = false;
    $("continue-button").href = returnTo;
    return;
  }

  const { data: factorsData, error: factorsError } = await supabase.auth.mfa.listFactors();
  if (factorsError) throw factorsError;
  const verified = [...(factorsData?.totp || [])].find(f => f.status === "verified");
  if (verified) {
    activeFactorId = verified.id;
    $("intro").textContent = "A second factor is required before staff tools can open.";
    $("verify-card").hidden = false;
    return;
  }

  $("intro").textContent = "Staff accounts must enroll an authenticator before staff tools can open.";
  await startEnrollment();
}

$("verify-button")?.addEventListener("click", async () => {
  if (await verifyFactor(activeFactorId, $("verify-code").value, "verify-status")) location.replace(returnTo);
});
$("enroll-verify-button")?.addEventListener("click", async () => {
  if (await verifyFactor(enrollingFactorId, $("enroll-code").value, "enroll-status")) location.replace(returnTo);
});
$("restart-enroll-button")?.addEventListener("click", startEnrollment);
$("signout-button-1")?.addEventListener("click", signOut);
$("signout-button-2")?.addEventListener("click", signOut);
$("verify-code")?.addEventListener("keydown", e => { if (e.key === "Enter") $("verify-button").click(); });
$("enroll-code")?.addEventListener("keydown", e => { if (e.key === "Enter") $("enroll-verify-button").click(); });

initialize().catch(error => {
  $("intro").textContent = error?.message || "MFA setup could not be loaded.";
});
