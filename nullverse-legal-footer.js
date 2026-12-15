// Shared legal footer; deliberately has no authentication or network dependencies.
export const FOOTER_POLICY_VERSION = "2026-12-15-1";

function escapeFooterText(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function ensureLegalStyles() {
  if (document.querySelector('link[href^="legal-trust.css"]')) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "legal-trust.css?v=20261215-safety1";
  document.head.appendChild(link);
}

export function mountLegalFooter({ policyVersion = FOOTER_POLICY_VERSION, compact = false } = {}) {
  const existing = document.querySelector(".nv-site-footer");
  if (existing) return existing;
  const footer = document.createElement("footer");
  footer.className = compact ? "nv-site-footer nv-site-footer--chat" : "nv-site-footer";
  footer.setAttribute("aria-label", "Nullverse legal and trust links");
  const content = `
    <div class="nv-site-footer-inner">
      <div class="nv-site-footer-brand">
        <a href="index.html" aria-label="Nullverse Home"><img src="Nullverse-3.png" alt="Nullverse"></a>
        <p>Shared-world storytelling, creator galleries, literature, comics, and community spaces.</p>
      </div>
      <div class="nv-site-footer-links">
        <div class="nv-site-footer-group"><strong>Legal</strong><a href="terms.html">Terms of Service</a><a href="privacy.html">Privacy</a><a href="copyright.html">Copyright / DMCA</a></div>
        <div class="nv-site-footer-group"><strong>Community</strong><a href="community-guidelines.html">Community Guidelines</a><a href="content-policy.html">Age & Content Policy</a><a href="safety.html">Safety Center</a></div>
        <div class="nv-site-footer-group"><strong>Help</strong><a href="contact.html">Contact Nullverse</a><a href="contact.html?category=appeal">Moderation Appeal</a><a href="contact.html?category=security">Security Report</a><a href="contact.html#intimate-removal">Intimate Image Removal</a></div>
        <div class="nv-site-footer-group"><strong>Nullverse</strong><a href="login.html">Sign in</a><a href="index.html">Home</a><a href="explore.html">Explore</a></div>
      </div>
      <div class="nv-site-footer-bottom"><span>© ${new Date().getFullYear()} nullverse. All rights reserved.</span><span>Policy version ${escapeFooterText(policyVersion)}</span></div>
    </div>`;
  footer.innerHTML = compact
    ? `<details class="nv-chat-legal-details"><summary>Legal, community &amp; help <span aria-hidden="true">⌃</span></summary><div class="nv-chat-legal-panel">${content}</div></details>`
    : content;
  document.body.appendChild(footer);
  if (compact) {
    const details = footer.querySelector("details");
    const summary = details.querySelector("summary");
    // Keep the legal links out of the chat composer and restore focus on Escape.
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && details.open) {
        details.open = false;
        summary.focus({ preventScroll: true });
      }
    });
    document.addEventListener("pointerdown", event => {
      if (details.open && !footer.contains(event.target)) details.open = false;
    });
  }
  return footer;
}
