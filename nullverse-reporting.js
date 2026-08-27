/* Shared enhancement layer for Nullverse's existing report forms.
   It intentionally does not replace page-specific Supabase submission logic. */
(function () {
    const MAX_DETAILS = 1200;

    function text(value) {
        return String(value || "").trim();
    }

    function enhanceReportModal() {
        const modal = document.getElementById("report-modal");
        if (!modal || modal.dataset.nvReportingEnhanced === "true") return;
        if (modal.classList.contains("chat-modal-backdrop")) return;

        const panel = modal.firstElementChild;
        if (!panel) return;

        modal.dataset.nvReportingEnhanced = "true";
        modal.classList.add("nv-report-overlay");
        panel.classList.add("nv-report-panel");

        const heading = panel.querySelector("h1, h2, h3");
        if (heading && !panel.querySelector(".nv-report-kicker")) {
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
        const close = panel.querySelector("#close-report-btn");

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

            if (!panel.querySelector(".nv-report-meta-row")) {
                const meta = document.createElement("div");
                meta.className = "nv-report-meta-row";
                meta.innerHTML = `<span class="nv-report-privacy">Your report goes to Nullverse moderation.</span><span class="nv-report-counter">0 / ${MAX_DETAILS}</span>`;
                details.after(meta);
                const counter = meta.querySelector(".nv-report-counter");
                const updateCounter = () => {
                    counter.textContent = `${details.value.length} / ${MAX_DETAILS}`;
                };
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
        if (actionParent && actionParent !== panel) actionParent.classList.add("nv-report-action-row");
        else if (submit || close) {
            const row = document.createElement("div");
            row.className = "nv-report-action-row";
            if (close) row.appendChild(close);
            if (submit) row.appendChild(submit);
            panel.appendChild(row);
        }

        if (!panel.querySelector(".nv-report-assurance")) {
            const assurance = document.createElement("p");
            assurance.className = "nv-report-assurance";
            assurance.textContent = "Reports are for safety and policy review. False or retaliatory reports may be dismissed. Blocking is separate and can be used when you only want to stop contact with someone.";
            panel.appendChild(assurance);
        }

        if (submit && details) {
            submit.addEventListener("click", function (event) {
                const value = text(details.value);
                if (!value) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    feedback.textContent = "Add a short explanation so moderators know what to review.";
                    feedback.className = "nv-report-feedback error";
                    details.focus();
                    return;
                }

                feedback.textContent = "Submitting report…";
                feedback.className = "nv-report-feedback";
            }, true);
        }

        function closeWithExistingControl() {
            if (close) {
                close.click();
                return;
            }
            modal.style.display = "none";
            modal.classList.remove("open");
        }

        modal.addEventListener("click", event => {
            if (event.target === modal) closeWithExistingControl();
        });

        document.addEventListener("keydown", event => {
            if (event.key !== "Escape") return;
            const openByStyle = modal.style.display && modal.style.display !== "none";
            const openByClass = modal.classList.contains("open") || modal.getAttribute("aria-hidden") === "false";
            if (openByStyle || openByClass) closeWithExistingControl();
        });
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
        success(message = "Report submitted. Thank you for helping keep Nullverse safe.") {
            setFeedback(message, "success");
        },
        error(message) {
            setFeedback(message || "The report could not be submitted.", "error");
        }
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", enhanceReportModal, { once: true });
    } else {
        enhanceReportModal();
    }
})();
