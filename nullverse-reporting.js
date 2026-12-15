/* Nullverse Phase B shared reporting layer.
   Enhances existing page-specific report submissions without replacing their entity logic. */
(function () {
    const MAX_DETAILS = 1800;
    const SAFETY_REASONS = [
        ["Emergency", "Immediate danger"],
        ["Minor Safety", "Child safety / grooming / CSAM"],
        ["Sextortion", "Sextortion / blackmail"],
        ["Intimate Imagery", "Intimate images shared without consent"],
        ["Trafficking", "Trafficking / forced labor"]
    ];
    const REPORT_REASONS = [
        ["Harassment", "Harassment / bullying"],
        ["Hate", "Hate / hateful conduct"],
        ["Threats", "Threats / stalking / violence"],
        ["NSFW Labeling", "NSFW or age-labeling problem"],
        ...SAFETY_REASONS,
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
        if (match && current) select.value = match.value;
        select.dataset.nvReasonsPhaseB = "true";
    }

    function addEvidenceControl(panel, details) {
        if (!panel || panel.querySelector(".nv-report-evidence")) return;
        const wrap = document.createElement("details");
        wrap.className = "nv-report-evidence";
        wrap.innerHTML = `
            <summary>Attach evidence (optional)</summary><label class="nv-report-file-label" for="nv-report-evidence-files" hidden>Evidence files</label>
            <input id="nv-report-evidence-files" type="file" multiple accept="image/*,.pdf,.txt,.log">
            <small>Up to 3 files, 10 MB each. Evidence is stored privately and referenced in the report. Never attach intimate images, suspected child sexual abuse material, passwords, security codes or payment details.</small>`;
        details.after(wrap);
    }

    async function uploadEvidenceIfNeeded(panel, details, submit) {
        const input = panel.querySelector("#nv-report-evidence-files");
        const files = [...(input?.files || [])];
        if (files.length > 3) return {ok:false,message:"Choose no more than 3 evidence files."};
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
            details.value = [text(details.value).slice(0, MAX_DETAILS - suffix.length - 2), suffix].filter(Boolean).join("\n\n");
            input.value = "";
            return { ok: true, token };
        } catch (error) {
            console.warn("Report evidence upload failed:", error);
            return {
                ok: false,
                message: /report_evidence|report-evidence|bucket|relation|column/i.test(error?.message || "")
                    ? "Evidence upload is temporarily unavailable. You can remove the attachment and submit the written report now."
                    : (error?.message || "Could not upload report evidence.")
            };
        }
    }

    let nextContext = null;
    function setContext(title, snapshot = "", hint = "") {
        nextContext = {title: text(title), snapshot: text(snapshot), hint: text(hint)};
    }
    function node(tag, className, value) {
        const el = document.createElement(tag);
        if (className) el.className = className;
        if (value) el.textContent = value;
        return el;
    }
    function bindSafetyGuidance(reason, note, evidence) {
        const original = note.textContent;
        const update = () => {
            const sensitive = SAFETY_REASONS.some(([value]) => value === reason.value);
            if (evidence) {
                evidence.hidden = sensitive;
                if (sensitive) evidence.querySelector("input").value = "";
            }
            note.textContent = original;
            if (!sensitive) return;
            if (reason.value === "Emergency") {
                note.textContent = "Contact local emergency services first. Staff cannot guarantee immediate intervention.";
            } else if (reason.value === "Intimate Imagery") {
                note.textContent = "Share the location only. If you are pictured or represent the person pictured, ";
                const link = node("a", "", "request removal here");
                link.href = "contact.html#intimate-removal";
                link.target = "_blank";
                link.rel = "noopener";
                link.style.color = "inherit";
                note.append(link, ".");
            } else {
                note.textContent = "Include usernames, links and dates if safe. Never copy or forward intimate images or suspected abuse material.";
            }
        };
        reason.addEventListener("change", update);
        return update;
    }
    function enhanceReportModal() {
        const modal = document.getElementById("report-modal");
        if (!modal || modal.dataset.nvReportingEnhanced === "true") return;
        const panel = modal.firstElementChild;
        const heading = panel?.querySelector("h2, h1, h3");
        const reason = panel?.querySelector("#report-reason");
        const details = panel?.querySelector("#report-details");
        const submit = panel?.querySelector("#submit-report-btn");
        const close = panel?.querySelector("#close-report-secondary, #close-report-btn");
        const chat = modal.classList.contains("chat-modal-backdrop");
        if (!panel || !heading || !reason || !details || !submit || !close) return;
        const originalClose = panel.querySelector("#close-report-btn");
        const cancel = panel.querySelector("#close-report-secondary") || close;
        modal.dataset.nvReportingEnhanced = "true";
        modal.classList.add("nv-report-overlay");
        panel.classList.add("nv-report-panel");
        // Move the actual controls rather than cloning them; existing listeners and IDs stay intact.
        modal.setAttribute("role", "dialog");
        modal.setAttribute("aria-modal", "true");
        if (!heading.id) heading.id = "nv-report-heading";
        modal.setAttribute("aria-labelledby", heading.id);
        const head = node("header", "nv-report-head");
        const titleBox = node("div");
        const intro = node("p", "nv-report-intro");
        titleBox.append(node("span", "nv-report-kicker", "Safety Report"), heading, intro);
        const x = chat && originalClose !== cancel ? originalClose : node("button", "nv-report-x", "×");
        x.classList.add("nv-report-x");
        x.type = "button"; x.setAttribute("aria-label", "Close report");
        if (x !== originalClose) x.addEventListener("click", () => { if (!submit.disabled) cancel.click(); });
        head.append(titleBox, x);
        const body = node("div", "nv-report-body");
        const target = node("section", "nv-report-target");
        target.setAttribute("aria-label", "Reported content");
        const targetTitle = node("strong"), targetText = node("p"), hint = node("p", "nv-report-context-hint");
        target.append(targetTitle, targetText); target.hidden = true; hint.hidden = true;
        body.append(target, hint);
        function field(control, title, helper) {
            const wrap = node("div", "nv-report-field");
            const label = node("label", "", title); label.htmlFor = control.id;
            label.append(node("small", "", helper)); wrap.append(label, control); body.append(wrap);
        }
        populateReasons(reason);
        details.maxLength = MAX_DETAILS;
        details.rows = 4;
        details.placeholder = "What should moderators know? Include where the issue appears and why it needs review.";
        field(reason, "Reason", "Choose the closest match");
        field(details, "Additional details", "Required");
        addEvidenceControl(body, body.lastElementChild);
        const meta = node("div", "nv-report-meta-row");
        meta.append(node("span", "", "Only authorized moderation staff can review your report."));
        const counter = node("span", "nv-report-counter"); meta.append(counter); body.append(meta);
        const updateCounter = () => { counter.textContent = `${details.value.length} / ${MAX_DETAILS}`; };
        details.addEventListener("input", updateCounter);
        const warning = node("div", "nv-report-assurance");
        const shield = node("span", "", "🛡️"); shield.setAttribute("aria-hidden", "true");
        warning.append(shield, node("span", "", "False or abusive reports can slow down moderation. Use this when something genuinely needs Nullverse staff to review it."));
        body.append(warning);
        const updateSafety = bindSafetyGuidance(reason, warning.lastElementChild, body.querySelector(".nv-report-evidence"));
        const actions = node("div", "nv-report-action-row");
        submit.type = cancel.type = "button";
        actions.append(submit, cancel); body.append(actions);
        const feedback = node("p", "nv-report-feedback"); feedback.setAttribute("role", "status"); feedback.setAttribute("aria-live", "polite"); body.append(feedback);
        panel.replaceChildren(head, body);
        const clearFeedback = () => { feedback.textContent = ""; feedback.className = "nv-report-feedback"; };
        const active = () => chat ? modal.classList.contains("open") : getComputedStyle(modal).display !== "none" && getComputedStyle(modal).visibility !== "hidden";
        let wasOpen = false, opener = null, previousOverflow = "";
        const input = body.querySelector("#nv-report-evidence-files");
        function sync() {
            const opened = active();
            if (opened === wasOpen) return;
            wasOpen = opened;
            modal.setAttribute("aria-hidden", String(!opened));
            if (opened) {
                opener = document.activeElement;
                previousOverflow = document.body.style.overflow;
                if (!chat) document.body.style.overflow = "hidden";
                const context = nextContext; nextContext = null;
                const name = heading.textContent.replace(/^report\s*/i, "").toLowerCase() || "content";
                intro.textContent = chat ? "Send this message and the recent lead-up to Nullverse staff for review." : `Send this ${name === "user" ? "profile" : name} to Nullverse staff for review. Include enough context for staff to understand the issue.`;
                targetTitle.textContent = context?.title || ""; targetText.textContent = context?.snapshot || "";
                target.hidden = !context?.title && !context?.snapshot; targetText.hidden = !context?.snapshot;
                hint.textContent = context?.hint || ""; hint.hidden = !context?.hint;
                clearFeedback(); details.value = ""; if (input) input.value = "";
                body.querySelector(".nv-report-evidence")?.removeAttribute("open");
                reason.selectedIndex = 0; updateSafety(); updateCounter(); panel.scrollTop = 0;
                requestAnimationFrame(() => { if (active() && !modal.contains(document.activeElement)) x.focus({preventScroll:true}); });
            } else {
                if (!chat) document.body.style.overflow = previousOverflow;
                targetTitle.textContent = targetText.textContent = hint.textContent = "";
                if (input) input.value = "";
                if (opener?.isConnected && !modal.contains(opener)) opener.focus({preventScroll:true});
                opener = null;
            }
        }
        new MutationObserver(sync).observe(modal, {attributes:true,attributeFilter:["style","class"]});
        sync(); modal.setAttribute("aria-hidden", String(!active()));
        const viewport = () => { modal.style.setProperty("--nv-report-viewport", `${Math.round(window.visualViewport?.height || innerHeight)}px`); };
        viewport(); window.visualViewport?.addEventListener("resize", viewport);
        window.addEventListener("resize", viewport);
        modal.addEventListener("keydown", event => {
            if (event.key === "Escape") { event.preventDefault(); if (!submit.disabled) cancel.click(); }
            if (event.key !== "Tab") return;
            const items = [...panel.querySelectorAll("button,select,textarea,input,summary,a[href]")].filter(el => !el.disabled && el.getClientRects().length);
            const first = items[0], last = items.at(-1);
            if (event.shiftKey && document.activeElement === first) {event.preventDefault(); last?.focus();}
            else if (!event.shiftKey && document.activeElement === last) {event.preventDefault(); first?.focus();}
        });
        modal.addEventListener("click", event => { if (event.target === modal && !submit.disabled) cancel.click(); });
        // Capture validation and evidence before the original submit listener runs.
        submit.addEventListener("click", async event => {
            if (submit.dataset.nvEvidencePrepared === "true") {delete submit.dataset.nvEvidencePrepared; return;}
            if (!text(details.value)) {
                event.preventDefault(); event.stopImmediatePropagation(); setFeedback("Add a short explanation so moderators know what to review.", "error"); details.focus(); return;
            }
            if (input?.files?.length) {
                event.preventDefault(); event.stopImmediatePropagation(); submit.disabled = true; cancel.disabled = x.disabled = true;
                setFeedback("Uploading evidence securely…");
                try {
                    const result = await uploadEvidenceIfNeeded(panel, details, submit);
                    if (!result.ok) {setFeedback(result.message, "error"); return;}
                    submit.dataset.nvEvidencePrepared = "true";
                } catch (error) {setFeedback(error?.message || "Could not upload evidence.", "error"); return;}
                finally {submit.disabled = cancel.disabled = x.disabled = false;}
                submit.click(); return;
            }
            setFeedback("Submitting report…");
        }, true);
        new MutationObserver(() => {cancel.disabled = x.disabled = submit.disabled;}).observe(submit,{attributes:true,attributeFilter:["disabled"]});
    }
    function toast(message) {
        document.querySelector(".nv-report-toast")?.remove();
        const el = node("div", "nv-report-toast", message); el.setAttribute("role", "status"); document.body.append(el);
        setTimeout(() => el.remove(), 4500);
    }

    function setFeedback(message, type = "") {
        const box = document.querySelector("#report-modal .nv-report-feedback");
        if (!box) return;
        box.textContent = message || "";
        box.className = `nv-report-feedback ${type}`.trim();
    }

    window.NullverseReporting = {
        enhance: enhanceReportModal,
        setContext,
        toast,
        setFeedback,
        success(message = "Report submitted. Thank you for helping keep Nullverse safe.") { setFeedback(message, "success"); },
        error(message) { setFeedback(message || "The report could not be submitted.", "error"); }
    };

    function setupGalleryViewport() {
        const modal = document.getElementById("gallery-report-modal") || document.getElementById("preview-report-dialog");
        if (!modal) return;
        const viewport = () => modal.style.setProperty("--nv-report-viewport", `${Math.round(window.visualViewport?.height || innerHeight)}px`);
        viewport(); window.visualViewport?.addEventListener("resize", viewport); window.addEventListener("resize", viewport);
        const reason = modal.querySelector("#gallery-report-reason, #preview-report-reason");
        const note = modal.querySelector(".gallery-report-note span:last-child");
        if (reason && note) {
            for (const [value, label] of SAFETY_REASONS) reason.add(new Option(label, value));
            const updateSafety = bindSafetyGuidance(reason, note);
            new MutationObserver(updateSafety).observe(modal, {attributes:true, attributeFilter:["class","hidden","open"]});
            modal.querySelector("form")?.addEventListener("reset", () => queueMicrotask(updateSafety));
        }
        if (modal.id === "gallery-report-modal") {
            let open = false, oldOverflow = "";
            new MutationObserver(() => {
                const next = modal.classList.contains("open");
                if (open === next) return;
                open = next;
                if (open) { oldOverflow = document.body.style.overflow; document.body.style.overflow = "hidden"; }
                else document.body.style.overflow = oldOverflow;
            }).observe(modal,{attributes:true,attributeFilter:["class"]});
        }
    }
    function init() { enhanceReportModal(); setupGalleryViewport(); }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
    else init();
})();
