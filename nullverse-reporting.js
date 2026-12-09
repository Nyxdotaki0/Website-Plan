/* Nullverse Phase B shared reporting layer.
   Enhances existing page-specific report submissions without replacing their entity logic. */
(function () {
    const MAX_DETAILS = 1800;
    const REPORT_REASONS = [
        ["Harassment", "Harassment / bullying"],
        ["Hate", "Hate / hateful conduct"],
        ["Threats", "Threats / stalking / violence"],
        ["NSFW Labeling", "NSFW or age-labeling problem"],
        ["Minor Safety", "Minor safety / grooming / exploitation"],
        ["Copyright", "Copyright / stolen work"],
        ["Impersonation", "Impersonation"],
        ["Spam", "Spam / manipulation"],
        ["Scam", "Scam / fraud / phishing"],
        ["Self-Harm", "Self-harm / suicide safety"],
        ["Graphic Violence", "Graphic real-world violence"],
        ["Privacy/Doxxing", "Privacy / doxxing"],
        ["Illegal Content", "Illegal content or activity"],
        ["Other", "Other policy issue"]
    ];

    function text(value) { return String(value || "").trim(); }

    function populateReasons(select) {
        if (!select || select.dataset.nvReasonsPhaseB === "true") return;
        const current = text(select.value).toLowerCase();
        select.replaceChildren(...REPORT_REASONS.map(([value, label]) => {
            const option = document.createElement("option");
            option.value = value;
            option.textContent = label;
            return option;
        }));
        const match = [...select.options].find(option => option.value.toLowerCase() === current || option.textContent.toLowerCase().includes(current));
        if (match) select.value = match.value;
        select.dataset.nvReasonsPhaseB = "true";
    }

    function addEvidenceControl(panel, details) {
        if (!panel || panel.querySelector(".nv-report-evidence")) return;
        const wrap = document.createElement("div");
        wrap.className = "nv-report-evidence";
        wrap.innerHTML = `
            <label for="nv-report-evidence-files">Evidence (optional)</label>
            <input id="nv-report-evidence-files" type="file" multiple accept="image/*,.pdf,.txt,.log">
            <small>Up to 3 files, 10 MB each. Evidence is stored privately and referenced in the report. Do not upload passwords, authentication codes, full payment-card numbers, or unrelated sensitive data.</small>`;
        details.after(wrap);
    }

    async function uploadEvidenceIfNeeded(panel, details, submit) {
        const input = panel.querySelector("#nv-report-evidence-files");
        const files = [...(input?.files || [])].slice(0, 3);
        if (!files.length) return { ok: true, token: null };

        const { supabase } = await import("./supabaseClient.js?v=20261209-aegis12");
        const { data: sessionData } = await supabase.auth.getSession();
        const user = sessionData?.session?.user || null;
        if (!user?.id) return { ok: false, message: "You must be logged in to attach evidence to a report." };

        const token = `NVE-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
        const paths = [];

        try {
            for (const file of files) {
                if (file.size > 10 * 1024 * 1024) throw new Error(`${file.name || "A file"} is larger than 10 MB.`);
                const safeName = String(file.name || "evidence").replace(/[^a-zA-Z0-9._-]/g, "_");
                const path = `${user.id}/${token}/${Date.now()}-${safeName}`;
                const { error: uploadError } = await supabase.storage
                    .from("report-evidence")
                    .upload(path, file, { upsert: false, contentType: file.type || undefined });
                if (uploadError) throw uploadError;
                paths.push(path);
            }

            const { error: recordError } = await supabase.from("report_evidence").insert({
                evidence_token: token,
                reporter_id: user.id,
                source_url: location.href,
                reason_snapshot: panel.querySelector("#report-reason")?.value || null,
                details_snapshot: text(details.value) || null,
                file_paths: paths
            });
            if (recordError) throw recordError;

            const suffix = `Evidence reference: ${token}`;
            details.value = [text(details.value), suffix].filter(Boolean).join("\n\n").slice(0, MAX_DETAILS);
            input.value = "";
            return { ok: true, token };
        } catch (error) {
            console.warn("Report evidence upload failed:", error);
            return {
                ok: false,
                message: /report_evidence|report-evidence|bucket|relation|column/i.test(error?.message || "")
                    ? "Evidence upload is not available until the Phase B Supabase migration is applied. You can remove the attachment and submit the written report now."
                    : (error?.message || "Could not upload report evidence.")
            };
        }
    }

    function enhanceReportModal() {
        const modal = document.getElementById("report-modal");
        if (!modal || modal.dataset.nvReportingEnhanced === "true") return;

        const panel = modal.firstElementChild;
        if (!panel) return;
        const isChatModal = modal.classList.contains("chat-modal-backdrop");

        modal.dataset.nvReportingEnhanced = "true";
        if (!isChatModal) {
            modal.classList.add("nv-report-overlay");
            panel.classList.add("nv-report-panel");
        }

        const heading = panel.querySelector("h1, h2, h3");
        if (heading && !panel.querySelector(".nv-report-kicker") && !isChatModal) {
            const kicker = document.createElement("p");
            kicker.className = "nv-report-kicker";
            kicker.textContent = "Community Safety";
            heading.before(kicker);

            const intro = document.createElement("p");
            intro.className = "nv-report-intro";
            intro.textContent = "Tell the moderation team what needs review. Include enough context for staff to understand the issue without guessing.";
            heading.after(intro);
        }

        const reason = panel.querySelector("#report-reason");
        const details = panel.querySelector("#report-details");
        const submit = panel.querySelector("#submit-report-btn");
        const close = panel.querySelector("#close-report-btn, #close-report-secondary");
        populateReasons(reason);

        if (reason && !panel.querySelector('label[for="report-reason"]')) {
            const label = document.createElement("label");
            label.className = "nv-report-field-label";
            label.htmlFor = "report-reason";
            label.textContent = "Reason";
            reason.before(label);
        }

        if (details) {
            details.maxLength = MAX_DETAILS;
            if (!panel.querySelector('label[for="report-details"]')) {
                const label = document.createElement("label");
                label.className = "nv-report-field-label";
                label.htmlFor = "report-details";
                label.textContent = "What should moderators know?";
                details.before(label);
            }
            details.placeholder = "Briefly explain what happened, where the issue appears, and why it should be reviewed...";
            addEvidenceControl(panel, details);

            if (!panel.querySelector(".nv-report-meta-row")) {
                const meta = document.createElement("div");
                meta.className = "nv-report-meta-row";
                meta.innerHTML = `<span class="nv-report-privacy">Your report goes to Nullverse moderation. The reported user does not receive your identity.</span><span class="nv-report-counter">0 / ${MAX_DETAILS}</span>`;
                const evidenceWrap = panel.querySelector(".nv-report-evidence");
                (evidenceWrap || details).after(meta);
                const counter = meta.querySelector(".nv-report-counter");
                const updateCounter = () => { counter.textContent = `${details.value.length} / ${MAX_DETAILS}`; };
                details.addEventListener("input", updateCounter);
                updateCounter();
            }
        }

        let feedback = panel.querySelector(".nv-report-feedback");
        if (!feedback) {
            feedback = document.createElement("p");
            feedback.className = "nv-report-feedback";
            feedback.setAttribute("aria-live", "polite");
            const actionAnchor = submit?.parentElement || close?.parentElement || null;
            if (actionAnchor) actionAnchor.before(feedback);
            else panel.appendChild(feedback);
        }

        const actionParent = submit?.parentElement;
        if (!isChatModal && actionParent && actionParent !== panel) actionParent.classList.add("nv-report-action-row");

        if (!panel.querySelector(".nv-report-assurance") && !isChatModal) {
            const assurance = document.createElement("p");
            assurance.className = "nv-report-assurance";
            assurance.textContent = "Reports are for safety and policy review. False or retaliatory reports may be dismissed or moderated. Blocking is separate and can be used when you only want to stop contact with someone.";
            panel.appendChild(assurance);
        }

        if (submit && details) {
            submit.addEventListener("click", async function (event) {
                if (submit.dataset.nvEvidencePrepared === "true") {
                    delete submit.dataset.nvEvidencePrepared;
                    return;
                }

                const value = text(details.value);
                if (!value) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    feedback.textContent = "Add a short explanation so moderators know what to review.";
                    feedback.className = "nv-report-feedback error";
                    details.focus();
                    return;
                }

                const evidenceInput = panel.querySelector("#nv-report-evidence-files");
                if (evidenceInput?.files?.length) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    submit.disabled = true;
                    feedback.textContent = "Uploading evidence securely…";
                    feedback.className = "nv-report-feedback";
                    const result = await uploadEvidenceIfNeeded(panel, details, submit);
                    submit.disabled = false;
                    if (!result.ok) {
                        feedback.textContent = result.message;
                        feedback.className = "nv-report-feedback error";
                        return;
                    }
                    feedback.textContent = result.token ? `Evidence attached as ${result.token}. Submitting report…` : "Submitting report…";
                    submit.dataset.nvEvidencePrepared = "true";
                    submit.click();
                    return;
                }

                feedback.textContent = "Submitting report…";
                feedback.className = "nv-report-feedback";
            }, true);
        }

        function closeWithExistingControl() {
            if (close) { close.click(); return; }
            modal.style.display = "none";
            modal.classList.remove("open");
        }
        modal.addEventListener("click", event => { if (event.target === modal && !isChatModal) closeWithExistingControl(); });
    }

    function setFeedback(message, type = "") {
        const box = document.querySelector("#report-modal .nv-report-feedback");
        if (!box) return;
        box.textContent = message || "";
        box.className = `nv-report-feedback ${type}`.trim();
    }

    window.NullverseReporting = {
        enhance: enhanceReportModal,
        setFeedback,
        success(message = "Report submitted. Thank you for helping keep Nullverse safe.") { setFeedback(message, "success"); },
        error(message) { setFeedback(message || "The report could not be submitted.", "error"); }
    };

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", enhanceReportModal, { once: true });
    else enhanceReportModal();
})();
