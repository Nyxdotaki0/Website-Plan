import { requireStaffVerification, confirmStaffAction } from "./staff-verification.js?v=20261210-launch1";
import { splitChatReportDetails } from "./nullverse-report-context.js?v=20261209-unified1";
import { requireBetaAccess } from "./betaGate.js?v=20261210-launch1";
import { supabase } from "./supabaseClient.js?v=20261209-aegis12";
import { createNotification } from "./notifications.js";
import { setupNotificationBadge } from "./notificationBadge.js";
import { setupMessageBadge } from "./messageBadge.js";
import {
    getCurrentUserWithPermissions,
    getRoleName,
    canManageRoles,
    canModerateUsers,
    canModerateWorlds,
    canModerateAdditions,
    canViewReports,
    canViewLogs,
    canDeleteContent,
    canModerateTarget
} from "./permissions.js?v=4";

const currentUser = await requireBetaAccess({ allowRestricted: false });
if (!currentUser) throw new Error("Nullverse session unavailable.");

setupNotificationBadge();
setupMessageBadge();

const { profile: currentProfile, permissions: currentPermissions } = await getCurrentUserWithPermissions(currentUser.id);
const currentRole = getRoleName(currentProfile);
const isStaff = Boolean(
    currentProfile &&
    currentProfile.account_status === "active" &&
    (currentRole === "void_architect" || currentRole === "moderator" || currentPermissions.length)
);

if (isStaff) {
    if (!(await requireStaffVerification())) {
        const panel = document.getElementById("access-panel");
        panel.innerHTML = '<p class="admin-empty">Staff verification is required to open this workspace.</p><button class="admin-button" type="button" id="retry-staff-verification">Verify staff session</button>';
        document.getElementById("retry-staff-verification").addEventListener("click", () => location.reload());
        await new Promise(() => {});
    }
}

const urgentReasons = ["Emergency", "Minor Safety", "Trafficking", "Sextortion", "Intimate Imagery", "Threats", "Self-Harm"];
const urgentCategories = ["emergency", "minor-safety", "trafficking", "sextortion", "intimate-removal"];
const activeStatuses = ["open", "under_review", "waiting_on_user"];

const state = {
    activeTab: "reports",
    recoveryTab: "worlds",
    reports: [],
    reportContext: null,
    selectedUser: null,
    supportTickets: [],
    lastUserSearch: "",
    toastTimer: null
};

const accessPanel = document.getElementById("access-panel");
const adminContent = document.getElementById("admin-content");

if (!isStaff) {
    accessPanel.classList.add("denied");
    accessPanel.innerHTML = `<p class="admin-empty">Access denied. This workspace is only available to active Nullverse moderation staff.</p>`;
    document.getElementById("staff-summary").innerHTML = `<span class="admin-live-dot" style="background:var(--nv-mod-danger)"></span><div><strong>Staff access unavailable</strong><span>Your account does not currently have moderation console permissions.</span></div>`;
} else {
    accessPanel.classList.add("good");
    accessPanel.innerHTML = `<p class="admin-empty">Signed in as <strong>${escapeHtml(currentProfile.display_name || currentProfile.username || "Staff")}</strong> · ${escapeHtml(formatRole(currentRole))}. Actions are permission-aware and written to the existing moderation audit systems.</p>`;
    document.getElementById("staff-summary").innerHTML = `<span class="admin-live-dot"></span><div><strong>${escapeHtml(formatRole(currentRole))} workspace active</strong><span>${escapeHtml(permissionSummary())}</span></div>`;
    adminContent.hidden = false;
    if (currentRole === "void_architect") {
        document.getElementById("aegis-tab").hidden = false;
        document.getElementById("billing-tab").hidden = false;
        void import("./billing-management.js?v=20261218-v13").then(m => m.mountAdminBilling()).catch(() => { document.querySelector("[data-bm-admin] [data-bm-status]").textContent = "Billing interface unavailable."; });
        document.getElementById("aegis-refresh").addEventListener("click", loadAegis);
    }
    bindInterface();
    await Promise.allSettled([loadMetrics(), loadReports()]);
}

function permissionSummary() {
    const tools = [];
    if (canViewReports(currentPermissions)) tools.push("reports");
    if (canModerateUsers(currentPermissions)) tools.push("account actions");
    if (canModerateWorlds(currentPermissions)) tools.push("world moderation");
    if (canModerateGallery()) tools.push("Gallery moderation");
    if (canModerateAdditions(currentPermissions)) tools.push("addition moderation");
    if (canViewLogs(currentPermissions)) tools.push("audit logs");
    if (canManageRoles(currentPermissions)) tools.push("role management");
    return tools.length ? `Available: ${tools.join(", ")}.` : "Your role has staff access, but no granular moderation permissions were returned.";
}

function canModerateGallery() {
    return currentRole === "void_architect" || currentRole === "moderator" || canModerateWorlds(currentPermissions);
}

function canModerateCommunityContent() {
    return currentRole === "void_architect" || currentRole === "moderator" || canModerateWorlds(currentPermissions) || canModerateAdditions(currentPermissions);
}

function canPermanentlyDeleteWorlds() {
    return ["void_architect", "moderator"].includes(currentRole) && canModerateWorlds(currentPermissions);
}

function bindInterface() {
    document.querySelectorAll("[data-admin-tab]").forEach(button => {
        button.addEventListener("click", () => switchTab(button.dataset.adminTab));
    });

    document.querySelectorAll("[data-open-workspace]").forEach(button => {
        button.addEventListener("click", async () => {
            const tab = button.dataset.openWorkspace;
            if (button.dataset.reportStatus) {
                document.getElementById("reports-status-filter").value = button.dataset.reportStatus;
            }
            await switchTab(tab);
        });
    });

    document.getElementById("refresh-reports-button").addEventListener("click", loadReports);
    document.getElementById("reports-status-filter").addEventListener("change", loadReports);
    document.getElementById("reports-type-filter").addEventListener("change", renderReportsFromState);
    document.getElementById("reports-search").addEventListener("input", debounce(renderReportsFromState, 180));
    document.getElementById("reports-container").addEventListener("click", handleReportClick);

    document.getElementById("search-users-button").addEventListener("click", loadUsers);
    document.getElementById("clear-search-button").addEventListener("click", clearUserSearch);
    document.getElementById("user-search").addEventListener("keydown", event => {
        if (event.key === "Enter") loadUsers();
    });
    document.getElementById("users-container").addEventListener("click", handleUserClick);

    document.querySelectorAll("[data-recovery-tab]").forEach(button => {
        button.addEventListener("click", async () => {
            state.recoveryTab = button.dataset.recoveryTab;
            document.querySelectorAll("[data-recovery-tab]").forEach(item => item.classList.toggle("active", item === button));
            await loadRecovery();
        });
    });
    document.getElementById("refresh-recovery-button").addEventListener("click", loadRecovery);
    document.getElementById("recovery-search").addEventListener("input", debounce(loadRecovery, 180));
    document.getElementById("recovery-container").addEventListener("click", handleRecoveryClick);

    document.getElementById("refresh-appeals-button").addEventListener("click", loadAppeals);
    document.getElementById("appeals-status-filter").addEventListener("change", loadAppeals);
    document.getElementById("appeals-search").addEventListener("input", debounce(loadAppeals, 180));
    document.getElementById("appeals-container").addEventListener("click", handleAppealClick);

    document.getElementById("refresh-support-button").addEventListener("click", loadSupportTickets);
    document.getElementById("support-status-filter").addEventListener("change", loadSupportTickets);
    document.getElementById("support-search").addEventListener("input", debounce(renderSupportTickets, 180));
    document.getElementById("support-container").addEventListener("click", handleSupportClick);

    document.getElementById("refresh-activity-button").addEventListener("click", loadActivity);
    document.getElementById("activity-search").addEventListener("input", debounce(loadActivity, 180));

    bindModal("account-moderation-modal", "close-account-moderation", closeAccountModeration);
    bindModal("account-history-modal", "close-account-history", closeAccountHistory);
    document.getElementById("account-action-select").addEventListener("change", syncAccountActionFields);
    document.getElementById("apply-account-moderation").addEventListener("click", applyAccountModeration);
    document.getElementById("view-account-history-button").addEventListener("click", () => {
        if (state.selectedUser) openAccountHistory(state.selectedUser.id);
    });

    document.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;
        closeAccountModeration();
        closeAccountHistory();
    });
}

function bindModal(modalId, closeId, closer) {
    const modal = document.getElementById(modalId);
    document.getElementById(closeId).addEventListener("click", closer);
    modal.addEventListener("click", event => {
        if (event.target === modal) closer();
    });
}

async function switchTab(name) {
    if (["aegis","billing"].includes(name) && currentRole !== "void_architect") return;
    state.activeTab = name;
    document.querySelectorAll("[data-admin-tab]").forEach(button => button.classList.toggle("active", button.dataset.adminTab === name));
    document.querySelectorAll("[data-admin-panel]").forEach(panel => panel.classList.toggle("active", panel.dataset.adminPanel === name));

    if (name === "reports") await loadReports();
    if (name === "recovery") await loadRecovery();
    if (name === "appeals") await loadAppeals();
    if (name === "support") await loadSupportTickets();
    if (name === "activity") await loadActivity();
    if (name === "aegis") await loadAegis();
}

async function loadMetrics() {
    const [openReports, reviewReports, appeals, moderatedUsers, hiddenWorlds, hiddenAdditions, hiddenGallery] = await Promise.allSettled([
        countRows("reports", query => query.eq("status", "open")),
        countRows("reports", query => query.eq("status", "under_review")),
        countRows("moderation_appeals", query => query.eq("status", "open")),
        countRows("profiles", query => query.in("account_status", ["restricted", "suspended", "banned"])),
        countRows("worlds", query => query.eq("moderation_status", "hidden")),
        countRows("world_additions", query => query.eq("moderation_status", "hidden")),
        countRows("creator_proof_gallery", query => query.eq("moderation_status", "hidden"))
    ]);

    setMetric("metric-open-reports", settledNumber(openReports));
    setMetric("metric-under-review", settledNumber(reviewReports));
    setMetric("metric-open-appeals", settledNumber(appeals));
    setMetric("metric-moderated-users", settledNumber(moderatedUsers));

    const hiddenCounts = [hiddenWorlds, hiddenAdditions, hiddenGallery].map(settledNumberRaw);
    const hiddenKnown = hiddenCounts.filter(value => Number.isFinite(value));
    setMetric("metric-hidden-content", hiddenKnown.length ? hiddenKnown.reduce((sum, value) => sum + value, 0) : "—");
}

async function countRows(table, applyFilter = query => query) {
    let query = supabase.from(table).select("id", { count: "exact", head: true });
    query = applyFilter(query);
    const { count, error } = await query;
    if (error) throw error;
    return count || 0;
}

function settledNumber(result) {
    return result.status === "fulfilled" ? formatNumber(result.value) : "—";
}

function settledNumberRaw(result) {
    return result.status === "fulfilled" ? Number(result.value || 0) : NaN;
}

function setMetric(id, value) {
    document.getElementById(id).textContent = typeof value === "number" ? formatNumber(value) : value;
}

// Fetch pending safety cases separately so the newest 250 routine items cannot bury them.
async function loadCaseQueue(table, status, field, priorities) {
    const recent = supabase.from(table).select("*").order("created_at", { ascending: false }).limit(250);
    if (status !== "all") recent.eq("status", status);
    if (status !== "all" && !activeStatuses.includes(status)) return recent;

    const pending = supabase.from(table).select("*").in(field, priorities)
        .order("created_at", { ascending: true }).limit(250);
    if (status === "all") pending.in("status", table === "reports" ? ["open", "under_review"] : activeStatuses);
    else pending.eq("status", status);

    const [latest, urgent] = await Promise.all([recent, pending]);
    if (latest.error) return latest;
    if (urgent.error) {
        toast("Priority lookup failed. Showing recent cases only. Refresh to retry.", "error");
        return latest;
    }
    const unique = new Map([...latest.data, ...urgent.data].map(row => [row.id, row]));
    function priority(row) {
        if (!activeStatuses.includes(row.status) || !priorities.includes(row[field])) return 0;
        if (row[field] === "Emergency" || row[field] === "emergency") return 2;
        return 1;
    }
    const data = [...unique.values()].sort((a, b) => {
        const difference = priority(b) - priority(a);
        if (difference || !priority(a)) return difference;
        return Date.parse(a.created_at) - Date.parse(b.created_at);
    });
    return { data };
}

async function loadReports() {
    const container = document.getElementById("reports-container");
    if (!canViewReports(currentPermissions)) {
        container.innerHTML = emptyState("Reports unavailable", "Your staff role does not have the view_reports permission.");
        return;
    }

    container.innerHTML = emptyState("Loading reports…", "Collecting targets, creators, and report context.");
    const status = document.getElementById("reports-status-filter").value;

    const { data, error } = await loadCaseQueue("reports", status, "reason", urgentReasons);
    if (document.getElementById("reports-status-filter").value !== status) return;
    if (error) {
        container.innerHTML = emptyState("Could not load reports", error.message);
        return;
    }

    const context = await buildReportContext(data || []);
    if (document.getElementById("reports-status-filter").value !== status) return;
    state.reports = data || [];
    state.reportContext = context;
    renderReportsFromState();
}

async function buildReportContext(reports) {
    const profileIds = unique(reports.flatMap(report => [report.reporter_id, report.reported_user_id, report.assigned_to, report.resolved_by]).filter(Boolean));
    const worldIds = unique(reports.map(report => report.world_id).filter(Boolean));
    const additionIds = unique(reports.map(report => report.addition_id).filter(Boolean));
    const galleryIds = unique(reports.map(getReportGalleryItemId).filter(Boolean));
    const worldCommentIds = unique(reports.filter(report => ["world_comment", "literature_comment"].includes(report.report_type)).map(report => report.comment_id).filter(Boolean));
    const additionCommentIds = unique(reports.filter(report => report.report_type === "addition_comment").map(report => report.comment_id).filter(Boolean));
    const questionIds = unique(reports.map(report => report.question_id).filter(Boolean));
    const messageIds = unique(reports.map(getReportMessageId).filter(Boolean));

    const [profiles, worlds, additions, gallery, worldComments, additionComments, questions, messages] = await Promise.all([
        fetchByIds("profiles", "id,username,display_name,role,role_name,account_status,moderation_reason,moderation_expires_at", profileIds),
        fetchByIds("worlds", "id,title,owner_id,summary,moderation_status,moderation_reason,content_type,visibility", worldIds),
        fetchByIds("world_additions", "id,title,author_id,summary,moderation_status,moderation_reason,world_id", additionIds),
        fetchByIds("creator_proof_gallery", "*", galleryIds),
        fetchByIds("world_comments", "id,world_id,user_id,content,created_at", worldCommentIds),
        fetchByIds("world_addition_comments", "id,addition_id,user_id,content,created_at", additionCommentIds),
        fetchByIds("world_questions", "id,world_id,user_id,question,creator_answer,created_at,answered_at", questionIds),
        fetchByIds("messages", "id,conversation_id,sender_id,body,image_url,deleted_at,created_at", messageIds)
    ]);

    return {
        profiles: mapById(profiles),
        worlds: mapById(worlds),
        additions: mapById(additions),
        gallery: mapById(gallery.map(normalizeGalleryItem)),
        worldComments: mapById(worldComments),
        additionComments: mapById(additionComments),
        questions: mapById(questions),
        messages: mapById(messages)
    };
}

async function fetchByIds(table, select, ids) {
    if (!ids.length) return [];
    try {
        const { data, error } = await supabase.from(table).select(select).in("id", ids);
        if (error) {
            console.warn(`Could not load ${table} moderation context:`, error.message || error);
            return [];
        }
        return data || [];
    } catch (error) {
        console.warn(`Could not load ${table} moderation context:`, error);
        return [];
    }
}

function renderReportsFromState() {
    const container = document.getElementById("reports-container");
    if (!state.reportContext) return;

    const search = normalizeSearch(document.getElementById("reports-search").value);
    const typeFilter = document.getElementById("reports-type-filter").value;

    const reports = state.reports.filter(report => {
        if (!reportMatchesType(report, typeFilter)) return false;
        if (!search) return true;
        const target = resolveReportTarget(report);
        const reporter = state.reportContext.profiles.get(report.reporter_id);
        const reportedUser = state.reportContext.profiles.get(report.reported_user_id);
        const haystack = [
            report.id, report.report_type, report.reason, report.details, report.reported_text, report.status, report.resolution,
            target.title, target.snapshot, reporter?.username, reporter?.display_name, reportedUser?.username, reportedUser?.display_name
        ].join(" ").toLowerCase();
        return haystack.includes(search);
    });

    if (!reports.length) {
        container.innerHTML = emptyState("No reports found", "Try another status, report type, or search term.");
        return;
    }

    container.innerHTML = reports.map(renderReportCard).join("");
}

function renderReportCard(report) {
    const target = resolveReportTarget(report);
    const reporter = state.reportContext.profiles.get(report.reporter_id);
    const reportedUser = state.reportContext.profiles.get(report.reported_user_id);
    const assigned = state.reportContext.profiles.get(report.assigned_to);
    const status = String(report.status || "open").toLowerCase();
    const typeLabel = formatReportType(report.report_type);
    const canUserAction = reportedUser && canModerateUsers(currentPermissions) && canModerateTarget(currentProfile, reportedUser);

    const isClosed = ["resolved", "dismissed", "archived"].includes(status);
    const moderationAction = isClosed ? "" : renderPrimaryTargetAction(report, target);
    const chatEvidence = report.report_type === "message" ? splitChatReportDetails(report.details) : {details: report.details, entries: null};
    const evidenceToken = getReportEvidenceToken(report);

    return `
        <article class="admin-case-card" data-report-card="${escapeAttr(report.id)}">
            <header class="admin-case-head">
                <div>
                    <div class="admin-case-title-row">
                        <span class="admin-status-pill ${escapeAttr(status)}">${escapeHtml(status.replaceAll("_", " "))}</span>
                        <span class="admin-type-pill">${escapeHtml(typeLabel)}</span>
                        ${!isClosed && urgentReasons.includes(report.reason) ? '<span class="admin-type-pill">Safety priority</span>' : ""}
                        <h3>${escapeHtml(target.title)}</h3>
                    </div>
                    <p class="admin-case-meta">${escapeHtml(formatDate(report.created_at))}${assigned ? ` · Assigned to ${escapeHtml(assigned.display_name || assigned.username || "staff")}` : ""}</p>
                </div>
                <span class="admin-case-id">${escapeHtml(shortId(report.id))}</span>
            </header>

            <div class="admin-case-body">
                <div class="admin-case-context">
                    <div class="admin-case-summary-grid">
                        <div class="admin-case-summary"><span>Reason</span><strong>${escapeHtml(report.reason || "No reason provided")}</strong></div>
                        <div class="admin-case-summary"><span>Target status</span><strong>${escapeHtml(target.status || "Available")}</strong></div>
                        <div class="admin-case-summary"><span>Reporter</span><strong>${escapeHtml(profileLabel(reporter))}</strong></div>
                        <div class="admin-case-summary"><span>Reported creator</span><strong>${escapeHtml(profileLabel(reportedUser))}</strong></div>
                    </div>
                    ${report.reported_text ? `<div class="admin-case-block ${report.report_type === "message" ? "admin-reported-message" : ""}"><strong>${report.report_type === "message" ? "Reported message · at submission" : "Reported content snapshot"}</strong><p>${escapeHtml(report.reported_text)}</p></div>` : ""}
                    ${report.report_type === "message" ? renderChatReportTranscript(chatEvidence.entries) : ""}
                    ${target.snapshot && target.snapshot !== report.reported_text ? `<div class="admin-case-block"><strong>Current target context</strong><p>${escapeHtml(target.snapshot)}</p></div>` : ""}
                    <div class="admin-case-block"><strong>Reporter details</strong><p>${escapeHtml(chatEvidence.details || "No additional details provided.")}</p></div>
                    ${report.resolution ? `<div class="admin-case-block"><strong>Existing resolution note</strong><p>${escapeHtml(report.resolution)}</p></div>` : ""}
                </div>

                <aside class="admin-case-actions-panel">
                    <strong>Review & resolve</strong>
                    <div class="admin-case-action-group">
                        <span class="admin-case-step">1 · Review evidence</span>
                        <div class="admin-case-actions">
                            ${target.link ? `<a class="admin-button" href="${escapeAttr(target.link)}">Open Target</a>` : ""}
                            ${target.reviewImage ? `<a class="admin-button" href="${escapeAttr(target.reviewImage)}" target="_blank" rel="noopener noreferrer">Review Protected Image (MFA)</a>` : ""}
                            ${evidenceToken ? `<button class="admin-button" type="button" data-report-action="evidence" data-report-id="${escapeAttr(report.id)}">View Evidence</button>` : ""}
                            ${status !== "under_review" && !isClosed ? `<button class="admin-button" type="button" data-report-action="claim" data-report-id="${escapeAttr(report.id)}">Mark Under Review</button>` : ""}
                        </div>
                        ${report.report_type === "message" ? `<p class="admin-case-help">Review the saved transcript here. Staff do not need to open the private conversation.</p>` : ""}
                    </div>
                    <div class="admin-case-action-group">
                        <label class="admin-case-step" for="case-note-${escapeAttr(report.id)}">2 · Resolution note</label>
                        <textarea id="case-note-${escapeAttr(report.id)}" class="admin-case-note" data-report-note="${escapeAttr(report.id)}" placeholder="Document what you reviewed and why you are taking this action…">${escapeHtml(report.resolution || "")}</textarea>
                        <p class="admin-case-help">Required for content removal, resolving or dismissing a report.</p>
                    </div>
                    ${!isClosed && (moderationAction || canUserAction) ? `<div class="admin-case-action-group"><span class="admin-case-step">3 · Take action if needed</span><div class="admin-case-actions">${moderationAction}${canUserAction ? `<button class="admin-button warning" type="button" data-report-action="moderate-user" data-report-id="${escapeAttr(report.id)}">Moderate Account</button>` : ""}</div><p class="admin-case-help">Content removal or hiding also resolves the case. Account moderation is separate.</p></div>` : ""}
                    <div class="admin-case-action-group">
                        <span class="admin-case-step">${isClosed ? "Case management" : "4 · Close case"}</span>
                        <div class="admin-case-actions">
                            ${!isClosed ? `<button class="admin-button good" type="button" data-report-action="resolve" data-report-id="${escapeAttr(report.id)}">Resolve</button><button class="admin-button" type="button" data-report-action="dismiss" data-report-id="${escapeAttr(report.id)}">Dismiss</button>` : ""}
                            ${status !== "archived" ? `<button class="admin-button" type="button" data-report-action="archive" data-report-id="${escapeAttr(report.id)}">Archive</button>` : ""}
                        </div>
                    </div>
                </aside>
            </div>
        </article>`;
}

function renderChatReportTranscript(entries) {
    if (entries === null) return `<div class="admin-case-block"><strong>Conversation context</strong><p>This report does not include a structured transcript. Review the saved message snapshot and reporter details.</p></div>`;
    return `<details class="admin-case-block admin-chat-transcript" open><summary>Lead-up · ${entries.length} preceding message${entries.length === 1 ? "" : "s"}</summary>
        <p class="admin-case-help">Reporter-supplied snapshot of recent visible messages; not independently verified. Deleted messages and attachments are placeholders. Long messages may be shortened.</p>
        ${entries.length ? `<ol>${entries.map(row => `<li><div><strong>${escapeHtml(row.author || "Participant")}</strong><time>${escapeHtml(row.at ? formatDate(row.at) : "")}</time></div><p>${escapeHtml(row.text)}${row.truncated ? " … [shortened]" : ""}${row.attachment && row.text !== "[Image attachment]" ? " [Image attachment]" : ""}</p></li>`).join("")}</ol>` : `<p>No preceding messages were loaded when this report was submitted.</p>`}
    </details>`;
}

function renderPrimaryTargetAction(report, target) {
    if (target.action === "hide-world" && canModerateWorlds(currentPermissions)) {
        const hideButton = target.status !== "hidden"
            ? `<button class="admin-button danger" type="button" data-report-action="hide-world" data-report-id="${escapeAttr(report.id)}">Hide ${escapeHtml(target.contentLabel)}</button>`
            : "";
        const deleteButton = canPermanentlyDeleteWorlds()
            ? `<button class="admin-button danger" type="button" data-report-action="delete-world" data-report-id="${escapeAttr(report.id)}">Delete ${escapeHtml(target.contentLabel)} Permanently</button>`
            : "";
        return `${hideButton}${deleteButton}`;
    }
    if (target.action === "hide-addition" && canModerateAdditions(currentPermissions) && target.status !== "hidden") {
        return `<button class="admin-button danger" type="button" data-report-action="hide-addition" data-report-id="${escapeAttr(report.id)}">Hide Addition</button>`;
    }
    if (target.action === "hide-gallery" && canModerateGallery() && !["hidden", "private", "removed", "rejected"].includes(target.status)) {
        return `<button class="admin-button danger" type="button" data-report-action="hide-gallery" data-report-id="${escapeAttr(report.id)}">Hide Gallery Item</button>${canDeleteContent(currentPermissions) ? `<button class="admin-button danger" type="button" data-report-action="delete-gallery" data-report-id="${escapeAttr(report.id)}">Delete Gallery Item</button>` : ""}`;
    }
    if (target.action === "remove-community" && canModerateCommunityContent()) {
        return `<button class="admin-button danger" type="button" data-report-action="remove-community" data-report-id="${escapeAttr(report.id)}">${escapeHtml(target.removeLabel || "Remove Content")}</button>`;
    }
    return "";
}

function resolveReportTarget(report) {
    const context = state.reportContext || { profiles: new Map(), worlds: new Map(), additions: new Map(), gallery: new Map(), worldComments: new Map(), additionComments: new Map(), questions: new Map(), messages: new Map() };
    const type = String(report.report_type || "profile");
    const world = context.worlds.get(report.world_id);
    const addition = context.additions.get(report.addition_id);
    const gallery = context.gallery.get(getReportGalleryItemId(report));
    const reportedUser = context.profiles.get(report.reported_user_id);

    if (["world", "literature", "comic", "manga"].includes(type) || (world && !type.includes("comment") && !type.includes("question") && !type.includes("answer"))) {
        const label = contentLabel(world?.content_type || type);
        return {
            kind: "creation",
            title: world?.title || `Reported ${capitalize(label)}`,
            link: world ? contentUrl(world) : null,
            status: String(world?.moderation_status || "visible").toLowerCase(),
            snapshot: world?.summary || "",
            action: world ? "hide-world" : null,
            contentLabel: capitalize(label),
            id: world?.id || report.world_id || ""
        };
    }

    if (type === "addition") {
        return {
            kind: "addition",
            title: addition?.title || "Reported Addition",
            link: addition?.id ? `addition.html?id=${encodeURIComponent(addition.id)}` : null,
            status: String(addition?.moderation_status || "visible").toLowerCase(),
            snapshot: addition?.summary || "",
            action: addition ? "hide-addition" : null,
            id: addition?.id || report.addition_id || ""
        };
    }

    if (type === "gallery_item") {
        const galleryStatus = String(gallery?.moderation_status || gallery?.visibility || "visible").toLowerCase();
        return {
            kind: "gallery",
            title: gallery?.title || "Reported Gallery Item",
            link: gallery?.id ? `creator-gallery-item.html?id=${encodeURIComponent(gallery.id)}` : null,
            reviewImage: typeof gallery?.image_url === "string" && /^\/aegis-media\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(webp|png|jpg)$/.test(gallery.image_url) ? gallery.image_url.replace("/aegis-media/", "/aegis-media/review/") : null,
            status: galleryStatus,
            snapshot: gallery?.description || "",
            action: gallery ? "hide-gallery" : null,
            id: gallery?.id || getReportGalleryItemId(report) || ""
        };
    }

    if (["world_comment", "literature_comment"].includes(type)) {
        const comment = context.worldComments.get(report.comment_id);
        const isLiterature = type === "literature_comment" || world?.content_type === "literature";
        return {
            kind: "comment",
            title: `${isLiterature ? "Literature" : "World"} Comment`,
            link: report.world_id ? `${isLiterature ? "literature-comments.html" : "world-comments.html"}?id=${encodeURIComponent(report.world_id)}` : null,
            status: comment ? "available" : "removed / unavailable",
            snapshot: comment?.content || report.reported_text || "",
            action: comment ? "remove-community" : null,
            removeLabel: "Remove Comment",
            id: comment?.id || report.comment_id || ""
        };
    }

    if (type === "addition_comment") {
        const comment = context.additionComments.get(report.comment_id);
        return {
            kind: "comment",
            title: "Addition Comment",
            link: report.addition_id ? `addition.html?id=${encodeURIComponent(report.addition_id)}` : null,
            status: comment ? "available" : "removed / unavailable",
            snapshot: comment?.content || report.reported_text || "",
            action: comment ? "remove-community" : null,
            removeLabel: "Remove Comment",
            id: comment?.id || report.comment_id || ""
        };
    }

    if (["qa_question", "literature_question", "qa_answer", "literature_answer"].includes(type)) {
        const question = context.questions.get(report.question_id);
        const isAnswer = type.includes("answer");
        const isLiterature = type.startsWith("literature") || world?.content_type === "literature";
        return {
            kind: "question",
            title: `${isLiterature ? "Literature" : "World"} ${isAnswer ? "Answer" : "Question"}`,
            link: report.world_id ? `${isLiterature ? "literature-qa.html" : "world-qa.html"}?id=${encodeURIComponent(report.world_id)}` : null,
            status: question ? (isAnswer && !question.creator_answer ? "removed / unavailable" : "available") : "removed / unavailable",
            snapshot: isAnswer ? (question?.creator_answer || report.reported_text || "") : (question?.question || report.reported_text || ""),
            action: question && (!isAnswer || question.creator_answer) ? "remove-community" : null,
            removeLabel: isAnswer ? "Remove Answer" : "Remove Question",
            id: question?.id || report.question_id || ""
        };
    }

    if (type === "message") {
        const messageId = getReportMessageId(report);
        const message = context.messages.get(messageId);
        return {
            kind: "message",
            title: "Private Message",
            link: null,
            status: message ? (String(message.sender_id) !== String(report.reported_user_id) ? "sender mismatch — verify" : message.deleted_at ? "removed" : "available") : (messageId ? "unavailable" : "snapshot only"),
            snapshot: message?.body || report.reported_text || (message?.image_url ? "[Image message]" : ""),
            action: message && !message.deleted_at && String(message.sender_id) === String(report.reported_user_id) ? "remove-community" : null,
            removeLabel: "Remove Message",
            id: message?.id || messageId || ""
        };
    }

    return {
        kind: "profile",
        title: reportedUser?.display_name || reportedUser?.username || "Reported Profile",
        link: reportedUser?.username ? `profile.html?user=${encodeURIComponent(reportedUser.username)}` : null,
        status: reportedUser?.account_status || "active",
        snapshot: "",
        action: null,
        id: reportedUser?.id || report.reported_user_id || ""
    };
}

function reportMatchesType(report, filter) {
    if (filter === "all") return true;
    const type = String(report.report_type || "profile");
    if (filter === "profile") return type === "profile";
    if (filter === "creation") return ["world", "literature", "comic", "manga"].includes(type);
    if (filter === "gallery_item") return type === "gallery_item";
    if (filter === "addition") return type === "addition";
    if (filter === "comment") return type.includes("comment");
    if (filter === "question") return type.includes("question") || type.includes("answer") || type.startsWith("qa_");
    if (filter === "message") return type === "message";
    return true;
}

const reportsBusy = new Set();
async function handleReportClick(event) {
    const button = event.target.closest("[data-report-action]");
    if (!button) return;
    const reportId = button.dataset.reportId;
    const action = button.dataset.reportAction;
    const report = state.reports.find(item => String(item.id) === String(reportId));
    if (!report || reportsBusy.has(reportId)) return;
    reportsBusy.add(reportId);
    const buttons = [...button.closest("[data-report-card]").querySelectorAll("button[data-report-action]")];
    buttons.forEach(el => el.disabled = true);
    try {

    if (action === "claim") return await updateReportStatus(report, "under_review", { requireNote: false });
    if (action === "resolve") return await updateReportStatus(report, "resolved", { requireNote: true });
    if (action === "dismiss") return await updateReportStatus(report, "dismissed", { requireNote: true });
    if (action === "archive") return await archiveReport(report);
    if (action === "evidence") return await openReportEvidence(report);
    if (action === "moderate-user") return await openAccountModeration(report.reported_user_id, getReportNote(report.id));
    if (action === "hide-world") return await hideReportedWorld(report);
    if (action === "delete-world") return await deleteReportedWorld(report);
    if (action === "hide-addition") return await hideReportedAddition(report);
    if (action === "hide-gallery") return await hideReportedGallery(report);
    if (action === "delete-gallery") return await deleteReportedGallery(report);
    if (action === "remove-community") return await removeReportedCommunity(report);
    } catch (error) { toast(error?.message || "Could not complete this case action.", "error"); }
    finally { reportsBusy.delete(reportId); buttons.forEach(el => el.disabled = false); }
}

function getReportEvidenceToken(report = {}) {
    const details = report.report_type === "message" ? splitChatReportDetails(report.details).details : report.details;
    const match = String(details || "").match(/(?:^|\n)Evidence reference:\s*(NVE-[A-Z0-9-]+)/i);
    return match ? match[1].toUpperCase() : "";
}

async function openReportEvidence(report = {}) {
    const token = getReportEvidenceToken(report);
    if (!token) return toast("This report does not contain an evidence reference.", "error");

    const { data, error } = await supabase
        .from("report_evidence")
        .select("evidence_token,reporter_id,source_url,reason_snapshot,details_snapshot,file_paths,created_at")
        .eq("evidence_token", token)
        .eq("reporter_id", report.reporter_id)
        .maybeSingle();

    if (error) {
        const message = String(error.message || "");
        return toast(message.includes("report_evidence") ? "Report evidence is temporarily unavailable." : message, "error");
    }
    if (!data) return toast("Evidence metadata could not be found for this report.", "error");

    const paths = Array.isArray(data.file_paths) ? data.file_paths : [];
    const signed = [];
    for (const path of paths) {
        const { data: signedData, error: signedError } = await supabase.storage
            .from("report-evidence")
            .createSignedUrl(path, 300);
        signed.push({ path, url: signedError ? "" : (signedData?.signedUrl || ""), error: signedError?.message || "" });
    }

    document.getElementById("nv-report-evidence-modal")?.remove();
    const modal = document.createElement("div");
    modal.id = "nv-report-evidence-modal";
    modal.className = "nv-delete-backdrop";
    modal.innerHTML = `
        <section class="nv-delete-card" role="dialog" aria-modal="true" aria-labelledby="nv-report-evidence-title">
            <h2 id="nv-report-evidence-title">Report Evidence</h2>
            <p><strong>${escapeHtml(token)}</strong> · submitted ${escapeHtml(formatDate(data.created_at))}</p>
            ${data.source_url ? `<p><a href="${escapeAttr(data.source_url)}" target="_blank" rel="noopener noreferrer">Open reported page</a></p>` : ""}
            ${data.reason_snapshot ? `<div class="admin-case-block"><strong>Reason at submission</strong><p>${escapeHtml(data.reason_snapshot)}</p></div>` : ""}
            ${data.details_snapshot ? `<div class="admin-case-block"><strong>Reporter details at submission</strong><p>${escapeHtml(data.details_snapshot)}</p></div>` : ""}
            <div class="admin-case-block"><strong>Private evidence files</strong>
                ${signed.length ? signed.map((file, index) => file.url
                    ? `<p><a href="${escapeAttr(file.url)}" target="_blank" rel="noopener noreferrer">Open evidence file ${index + 1}</a> <small>(link expires in 5 minutes)</small></p>`
                    : `<p>Evidence file ${index + 1} could not be opened: ${escapeHtml(file.error || "Unknown error")}</p>`).join("")
                    : `<p>No files were attached to this evidence record.</p>`}
            </div>
            <div class="nv-delete-actions"><button class="primary" type="button" data-close-evidence>Close</button></div>
        </section>`;
    const close = () => modal.remove();
    modal.addEventListener("click", event => { if (event.target === modal || event.target.closest("[data-close-evidence]")) close(); });
    document.addEventListener("keydown", function onEscape(event) {
        if (event.key !== "Escape" || !document.body.contains(modal)) return;
        close();
        document.removeEventListener("keydown", onEscape);
    });
    document.body.appendChild(modal);
    modal.querySelector("[data-close-evidence]")?.focus();
}

function getReportNote(reportId) {
    return document.querySelector(`[data-report-note="${cssEscape(reportId)}"]`)?.value.trim() || "";
}

async function updateReportStatus(report, status, { requireNote = false, skipReload = false } = {}) {
    if (!(await requireStaffVerification())) { toast("Staff verification required. No action was applied.", "error"); return false; }
    const note = getReportNote(report.id);
    if (requireNote && !note) {
        toast("Add a resolution note before closing this case.", "error");
        document.querySelector(`[data-report-note="${cssEscape(report.id)}"]`)?.focus();
        return false;
    }

    const payload = { status, resolution: note || null };
    if (["resolved", "dismissed"].includes(status)) {
        payload.resolved_by = currentUser.id;
        payload.resolved_at = new Date().toISOString();
    }
    if (status === "under_review") payload.assigned_to = currentUser.id;

    const { data, error } = await supabase.from("reports").update(payload).eq("id", report.id).select("id").maybeSingle();
    if (error || !data) {
        toast(error?.message || "Report status could not be updated. Check permissions and refresh.", "error");
        return false;
    }

    if (["resolved", "dismissed"].includes(status)) {
        await writeModerationLog({
            targetUserId: report.reported_user_id || null,
            action: `report_${status}`,
            reason: note || `${capitalize(status)} report ${report.id}`
        });
    }

    toast(status === "under_review" ? "Case marked under review." : `Case ${status.replaceAll("_", " ")}.`, "success");
    if (!skipReload) await Promise.allSettled([loadReports(), loadMetrics()]);
    return true;
}

async function archiveReport(report) {
    if (!(await requireStaffVerification())) { toast("Staff verification required. No action was applied.", "error"); return false; }
    const note = getReportNote(report.id);
    const { error } = await supabase.from("reports").update({ status: "archived", archived_at: new Date().toISOString(), resolution: note || report.resolution || null }).eq("id", report.id);
    if (error) return toast(error.message, "error");
    toast("Case archived.", "success");
    await Promise.allSettled([loadReports(), loadMetrics()]);
}

async function hideReportedWorld(report) {
    if (!(await requireStaffVerification())) { toast("Staff verification required. No action was applied.", "error"); return false; }
    const note = requireCaseNote(report);
    if (!note) return;
    const world = state.reportContext.worlds.get(report.world_id);
    if (!world) return toast("This creation could not be loaded.", "error");

    const { error } = await supabase.from("worlds").update({ moderation_status: "hidden", moderation_reason: note }).eq("id", world.id);
    if (error) return toast(error.message, "error");

    const label = contentLabel(world.content_type);
    await writeModerationLog({ targetUserId: world.owner_id, action: `${label}_hidden`, reason: note });
    await safeNotify({ recipientId: world.owner_id, worldId: world.id, type: "world_hidden", message: `Your ${label} "${world.title || "Untitled"}" was hidden by moderation. Reason: ${note}`, link: "dashboard.html" });
    const closed = await updateReportStatus(report, "resolved", { requireNote: false, skipReload: true });
    if (!closed) { toast("Content action completed, but the report could not be closed. Refresh and resolve it manually.", "error"); await loadReports(); return; }
    toast(`${capitalize(label)} hidden and report resolved.`, "success");
    await Promise.allSettled([loadReports(), loadMetrics()]);
}

async function deleteReportedWorld(report) {
    if (!(await requireStaffVerification())) { toast("Staff verification required. No action was applied.", "error"); return false; }
    const note = requireCaseNote(report);
    if (!note) return;
    const world = state.reportContext.worlds.get(report.world_id);
    if (!world) return toast("This creation could not be loaded.", "error");

    const confirmedReason = await requestPermanentWorldDeletion({
        title: world.title || "Untitled",
        contentType: world.content_type,
        initialReason: note
    });
    if (!confirmedReason) return;

    const noteBox = document.querySelector(`[data-report-note="${cssEscape(report.id)}"]`);
    if (noteBox) noteBox.value = confirmedReason;

    const result = await deleteWorldForModeration(world.id, confirmedReason);
    if (!result.ok) return toast(formatPermanentDeleteError(result.error), "error");

    const closed = await updateReportStatus(report, "resolved", { requireNote: false, skipReload: true });
    if (!closed) { toast("Content action completed, but the report could not be closed. Refresh and resolve it manually.", "error"); await loadReports(); return; }
    toast(`${capitalize(contentLabel(world.content_type))} permanently deleted and report resolved.`, "success");
    await Promise.allSettled([loadReports(), loadMetrics()]);
}

async function hideReportedAddition(report) {
    if (!(await requireStaffVerification())) { toast("Staff verification required. No action was applied.", "error"); return false; }
    const note = requireCaseNote(report);
    if (!note) return;
    const addition = state.reportContext.additions.get(report.addition_id);
    if (!addition) return toast("This addition could not be loaded.", "error");

    const { error } = await supabase.from("world_additions").update({ moderation_status: "hidden", moderation_reason: note }).eq("id", addition.id);
    if (error) return toast(error.message, "error");

    await writeModerationLog({ targetUserId: addition.author_id, action: "addition_hidden", reason: note });
    await safeNotify({ recipientId: addition.author_id, additionId: addition.id, type: "addition_hidden", message: `Your addition "${addition.title || "Untitled Addition"}" was hidden by moderation. Reason: ${note}`, link: `addition.html?id=${encodeURIComponent(addition.id)}` });
    const closed = await updateReportStatus(report, "resolved", { requireNote: false, skipReload: true });
    if (!closed) { toast("Content action completed, but the report could not be closed. Refresh and resolve it manually.", "error"); await loadReports(); return; }
    toast("Addition hidden and report resolved.", "success");
    await Promise.allSettled([loadReports(), loadMetrics()]);
}

async function hideReportedGallery(report) {
    if (!(await requireStaffVerification())) { toast("Staff verification required. No action was applied.", "error"); return false; }
    const note = requireCaseNote(report);
    if (!note) return;
    const item = state.reportContext.gallery.get(getReportGalleryItemId(report));
    if (!item) return toast("This Gallery item could not be loaded.", "error");

    const result = await setGalleryItemHidden(item.id, note);
    if (!result.ok) return toast(result.error?.message || "Could not hide Gallery item.", "error");

    await writeModerationLog({ targetUserId: item.owner_id, action: "gallery_item_hidden", reason: note });
    await safeNotify({ recipientId: item.owner_id, type: "gallery_item_hidden", message: `Your gallery item "${item.title || "Untitled Gallery Item"}" was hidden by moderation. Reason: ${note}`, link: `creator-gallery-item.html?id=${encodeURIComponent(item.id)}` });
    const closed = await updateReportStatus(report, "resolved", { requireNote: false, skipReload: true });
    if (!closed) { toast("Content action completed, but the report could not be closed. Refresh and resolve it manually.", "error"); await loadReports(); return; }
    toast("Gallery item hidden and report resolved.", "success");
    await Promise.allSettled([loadReports(), loadMetrics()]);
}

async function deleteReportedGallery(report) {
    if (!(await requireStaffVerification())) { toast("Staff verification required. No action was applied.", "error"); return false; }
    const note = requireCaseNote(report);
    if (!note) return;
    const item = state.reportContext.gallery.get(getReportGalleryItemId(report));
    if (!item) return toast("This Gallery item could not be loaded.", "error");
    if (!(await confirmStaffAction({ title: "Delete gallery item?", detail: `${item.title || "Untitled Gallery Item"} will be permanently removed. This cannot be undone.`, reason: note, phrase: "DELETE", buttonLabel: "Delete permanently" }))) return;

    const result = await deleteGalleryItem(item.id, note);
    if (!result.ok) return toast(result.error?.message || "Could not delete Gallery item.", "error");

    await writeModerationLog({ targetUserId: item.owner_id, action: "gallery_item_deleted", reason: note });
    await safeNotify({ recipientId: item.owner_id, type: "gallery_item_deleted", message: `Your gallery item "${item.title || "Untitled Gallery Item"}" was removed by moderation. Reason: ${note}`, link: "dashboard.html" });
    const closed = await updateReportStatus(report, "resolved", { requireNote: false, skipReload: true });
    if (!closed) { toast("Content action completed, but the report could not be closed. Refresh and resolve it manually.", "error"); await loadReports(); return; }
    toast("Gallery item deleted and report resolved.", "success");
    await Promise.allSettled([loadReports(), loadMetrics()]);
}

async function removeReportedCommunity(report) {
    if (!(await requireStaffVerification())) { toast("Staff verification required. No action was applied.", "error"); return false; }
    const note = requireCaseNote(report);
    if (!note) return;
    const type = String(report.report_type || "");
    let result = { error: new Error("Unsupported report type.") };
    let action = "reported_content_removed";
    let notificationLink = "dashboard.html";
    let removalName = "reported content";

    if (["world_comment", "literature_comment"].includes(type) && report.comment_id) {
        result = await supabase.from("world_comments").delete().eq("id", report.comment_id);
        action = `${type}_removed`;
        notificationLink = `${type === "literature_comment" ? "literature-comments.html" : "world-comments.html"}?id=${encodeURIComponent(report.world_id || "")}`;
        removalName = "comment";
    } else if (type === "addition_comment" && report.comment_id) {
        result = await supabase.from("world_addition_comments").delete().eq("id", report.comment_id);
        action = "addition_comment_removed";
        notificationLink = `addition.html?id=${encodeURIComponent(report.addition_id || "")}`;
        removalName = "comment";
    } else if (["qa_question", "literature_question"].includes(type) && report.question_id) {
        result = await supabase.from("world_questions").delete().eq("id", report.question_id);
        action = `${type}_removed`;
        notificationLink = `${type === "literature_question" ? "literature-qa.html" : "world-qa.html"}?id=${encodeURIComponent(report.world_id || "")}`;
        removalName = "question";
    } else if (["qa_answer", "literature_answer"].includes(type) && report.question_id) {
        result = await supabase.from("world_questions").update({ creator_answer: null, answered_at: null }).eq("id", report.question_id);
        action = `${type}_removed`;
        notificationLink = `${type === "literature_answer" ? "literature-qa.html" : "world-qa.html"}?id=${encodeURIComponent(report.world_id || "")}`;
        removalName = "answer";
    } else if (type === "message") {
        const messageId = getReportMessageId(report);
        if (!messageId) return toast("This older message report does not contain a message ID. You can still moderate the account and resolve the report from the saved snapshot.", "error");
        const targetMessage = state.reportContext.messages.get(messageId);
        if (!targetMessage || String(targetMessage.sender_id) !== String(report.reported_user_id)) return toast("The message could not be verified against the reported sender.", "error");
        if (!(await confirmStaffAction({ title: "Remove reported message?", detail: "The message will be permanently removed and the report resolved.", reason: note, buttonLabel: "Remove message" }))) return;
        const deleted = await supabase.from("messages").delete().eq("id", messageId).eq("sender_id", report.reported_user_id).select("id").maybeSingle();
        result = { error: deleted.error || (!deleted.data ? new Error("No message was removed. Check staff permissions and refresh.") : null) };
        action = "message_removed";
        notificationLink = "messages.html";
        removalName = "message";
    }

    if (result.error) return toast(result.error.message || "Could not remove reported content.", "error");

    await writeModerationLog({ targetUserId: report.reported_user_id || null, action, reason: note });
    await safeNotify({ recipientId: report.reported_user_id, type: action, message: `A ${removalName} you posted was removed by moderation. Reason: ${note}`, link: notificationLink });
    const closed = await updateReportStatus(report, "resolved", { requireNote: false, skipReload: true });
    if (!closed) { toast("Content action completed, but the report could not be closed. Refresh and resolve it manually.", "error"); await loadReports(); return; }
    toast(`${capitalize(removalName)} removed and report resolved.`, "success");
    await Promise.allSettled([loadReports(), loadMetrics()]);
}

function requireCaseNote(report) {
    const note = getReportNote(report.id);
    if (!note) {
        toast("Enter a moderation reason before taking action on the target.", "error");
        document.querySelector(`[data-report-note="${cssEscape(report.id)}"]`)?.focus();
        return "";
    }
    return note;
}

async function loadUsers() {
    const container = document.getElementById("users-container");
    const search = document.getElementById("user-search").value.trim();
    state.lastUserSearch = search;

    if (!search) {
        container.innerHTML = emptyState("Find an account", "Enter a username or display name to search.");
        return;
    }

    const safeSearch = search.replace(/[,%()]/g, " ").trim();
    container.innerHTML = emptyState("Searching accounts…", `Looking for “${escapeHtml(search)}”.`);

    const { data, error } = await supabase
        .from("profiles")
        .select("id,username,display_name,role,role_name,account_status,moderation_reason,moderation_expires_at")
        .or(`username.ilike.%${safeSearch}%,display_name.ilike.%${safeSearch}%`)
        .order("username", { ascending: true })
        .limit(40);

    if (error) {
        container.innerHTML = emptyState("Search failed", error.message);
        return;
    }
    if (!data?.length) {
        container.innerHTML = emptyState("No accounts found", "Try another username or display name.");
        return;
    }
    container.innerHTML = data.map(renderUserCard).join("");
}

function renderUserCard(user) {
    const role = getRoleName(user);
    const status = String(user.account_status || "active");
    const self = user.id === currentUser.id;
    const canModerate = canModerateUsers(currentPermissions) && canModerateTarget(currentProfile, user);
    const canRoleEdit = canManageRoles(currentPermissions) && !self && role !== "void_architect";
    const expires = user.moderation_expires_at ? formatDate(user.moderation_expires_at) : (status === "active" ? "None" : "Permanent");

    return `
        <article class="admin-user-card" data-user-card="${escapeAttr(user.id)}">
            <div class="admin-user-head">
                <div><h3>${escapeHtml(user.display_name || "Unnamed Creator")}</h3><p>@${escapeHtml(user.username || "no-username")}</p></div>
                <span class="admin-status-pill ${escapeAttr(status)}">${escapeHtml(status)}</span>
            </div>
            <div class="admin-user-meta">
                <span class="admin-role-pill">${escapeHtml(formatRole(role))}</span>
                ${status !== "active" ? `<span class="admin-role-pill">Ends: ${escapeHtml(expires)}</span>` : ""}
            </div>
            ${status !== "active" && user.moderation_reason ? `<p style="color:var(--text-muted);font-size:.82rem;line-height:1.5;margin:12px 0 0;">Reason: ${escapeHtml(user.moderation_reason)}</p>` : ""}
            ${canRoleEdit ? `<div class="admin-role-editor"><select data-role-select="${escapeAttr(user.id)}"><option value="creator" ${role === "creator" ? "selected" : ""}>Creator</option><option value="moderator" ${role === "moderator" ? "selected" : ""}>Moderator</option><option value="void_architect" ${role === "void_architect" ? "selected" : ""}>Void Architect</option></select><button class="admin-button" type="button" data-user-action="save-role" data-user-id="${escapeAttr(user.id)}">Save Role</button></div>` : ""}
            <div class="admin-user-actions">
                ${user.username ? `<a class="admin-button" href="profile.html?user=${encodeURIComponent(user.username)}">Open Profile</a>` : ""}
                ${canModerate ? `<button class="admin-button warning" type="button" data-user-action="moderate" data-user-id="${escapeAttr(user.id)}">Moderate Account</button>` : ""}
                ${canViewLogs(currentPermissions) ? `<button class="admin-button" type="button" data-user-action="history" data-user-id="${escapeAttr(user.id)}">History</button>` : ""}
                ${self ? `<span class="admin-role-pill">Your account</span>` : ""}
            </div>
        </article>`;
}

async function handleUserClick(event) {
    const button = event.target.closest("[data-user-action]");
    if (!button) return;
    const userId = button.dataset.userId;
    if (button.dataset.userAction === "moderate") return openAccountModeration(userId);
    if (button.dataset.userAction === "history") return openAccountHistory(userId);
    if (button.dataset.userAction === "save-role") return saveUserRole(userId);
}

async function saveUserRole(userId) {
    if (!canManageRoles(currentPermissions)) return toast("You do not have permission to manage roles.", "error");
    const select = document.querySelector(`[data-role-select="${cssEscape(userId)}"]`);
    if (!select) return;
    const newRole = select.value;
    const { data: target } = await supabase.from("profiles").select("id,role,role_name").eq("id", userId).maybeSingle();
    if (!target || getRoleName(target) === "void_architect") return toast("Void Architect roles cannot be changed from this card.", "error");

    const { error } = await supabase.rpc("staff_change_user_role", {
        p_target_user_id: userId,
        p_new_role: newRole
    });
    if (error) return toast(error.message, "error");
    toast(`Role updated to ${formatRole(newRole)}.`, "success");
    await loadUsers();
}

function clearUserSearch() {
    document.getElementById("user-search").value = "";
    state.lastUserSearch = "";
    document.getElementById("users-container").innerHTML = emptyState("Find an account", "Search by username or display name to start.");
}

async function openAccountModeration(userId, prefillReason = "") {
    if (!canModerateUsers(currentPermissions)) return toast("You do not have permission to moderate accounts.", "error");
    const { data, error } = await supabase.from("profiles").select("id,username,display_name,role,role_name,account_status,moderation_reason,moderation_expires_at").eq("id", userId).maybeSingle();
    if (error || !data) return toast(error?.message || "Account not found.", "error");
    if (!canModerateTarget(currentProfile, data)) return toast("Your role cannot moderate this account.", "error");

    state.selectedUser = data;
    document.getElementById("account-moderation-title").textContent = "Moderate Account";
    document.getElementById("account-moderation-target").textContent = `${data.display_name || data.username || "Creator"}${data.username ? ` · @${data.username}` : ""}`;
    document.getElementById("account-current-status").innerHTML = renderAccountStatusSummary(data);
    document.getElementById("account-action-select").value = data.account_status && data.account_status !== "active" ? data.account_status : "restricted";
    document.getElementById("account-duration-select").value = "86400";
    document.getElementById("account-moderation-reason").value = prefillReason || "";
    document.getElementById("account-moderation-message").textContent = "";
    syncAccountActionFields();
    openModal("account-moderation-modal");
}

function renderAccountStatusSummary(user) {
    const status = String(user.account_status || "active");
    const expires = user.moderation_expires_at ? formatDate(user.moderation_expires_at) : (status === "active" ? "None" : "Permanent");
    return `<div style="display:flex;justify-content:space-between;gap:12px;align-items:center;"><div><strong>Current status</strong><p style="margin:5px 0 0;color:var(--text-muted);font-size:.82rem;">Expires: ${escapeHtml(expires)}${user.moderation_reason ? `<br>Reason: ${escapeHtml(user.moderation_reason)}` : ""}</p></div><span class="admin-status-pill ${escapeAttr(status)}">${escapeHtml(status)}</span></div>`;
}

function syncAccountActionFields() {
    const action = document.getElementById("account-action-select").value;
    const duration = document.getElementById("account-duration-field");
    duration.style.display = ["restricted", "suspended"].includes(action) ? "grid" : "none";
    const button = document.getElementById("apply-account-moderation");
    button.textContent = action === "active" ? "Restore Account" : `Apply ${capitalize(action)}`;
    button.classList.toggle("danger", ["suspended", "banned"].includes(action));
    button.classList.toggle("good", action === "active");
}

async function applyAccountModeration() {
    if (!(await requireStaffVerification())) { toast("Staff verification required. No action was applied.", "error"); return false; }
    const user = state.selectedUser;
    if (!user) return;
    const action = document.getElementById("account-action-select").value;
    let reason = document.getElementById("account-moderation-reason").value.trim();
    const message = document.getElementById("account-moderation-message");

    if (action !== "active" && !reason) {
        message.textContent = "Enter a reason before applying this moderation action.";
        message.className = "admin-inline-message error";
        document.getElementById("account-moderation-reason").focus();
        return;
    }
    if (action === "active" && !reason) reason = "Account restored by moderation.";
    if (action === "banned" && !(await confirmStaffAction({ title: "Ban account?", detail: `${user.display_name || user.username || "This account"} will lose access until restored by moderation.`, buttonLabel: "Ban account" }))) return;

    let expiresAt = null;
    if (["restricted", "suspended"].includes(action)) {
        const duration = document.getElementById("account-duration-select").value;
        if (duration !== "permanent") expiresAt = new Date(Date.now() + Number(duration) * 1000).toISOString();
    }

    message.textContent = "Applying moderation action…";
    message.className = "admin-inline-message";
    const { error } = await supabase.rpc("staff_moderate_user", {
        p_target_user_id: user.id,
        p_status: action,
        p_reason: reason,
        p_expires_at: action === "active" ? null : expiresAt
    });

    if (error) {
        message.textContent = error.message;
        message.className = "admin-inline-message error";
        return;
    }

    await safeNotify({
        recipientId: user.id,
        type: `account_${action}`,
        message: action === "active"
            ? "Your Nullverse account moderation status has been restored to active."
            : `Your Nullverse account is now ${action}. Reason: ${reason}${expiresAt ? ` Ends: ${formatDate(expiresAt)}` : ""}`,
        link: action === "active" ? "dashboard.html" : `${action}.html`
    });

    message.textContent = `Account updated to ${action}.`;
    message.className = "admin-inline-message success";
    toast(`Account ${action}.`, "success");
    state.selectedUser = { ...user, account_status: action, moderation_reason: action === "active" ? null : reason, moderation_expires_at: action === "active" ? null : expiresAt };
    document.getElementById("account-current-status").innerHTML = renderAccountStatusSummary(state.selectedUser);
    await Promise.allSettled([loadMetrics(), state.lastUserSearch ? loadUsers() : Promise.resolve(), loadReports()]);
}

async function openAccountHistory(userId) {
    if (!canViewLogs(currentPermissions)) return toast("You do not have permission to view moderation logs.", "error");
    const container = document.getElementById("account-history-container");
    container.innerHTML = emptyState("Loading history…", "Collecting moderation actions for this account.");
    openModal("account-history-modal");

    const [profileResult, logsResult] = await Promise.all([
        supabase.from("profiles").select("id,username,display_name").eq("id", userId).maybeSingle(),
        supabase.from("moderation_logs").select("*").eq("target_user_id", userId).order("created_at", { ascending: false }).limit(100)
    ]);

    if (logsResult.error) {
        container.innerHTML = emptyState("Could not load history", logsResult.error.message);
        return;
    }

    document.getElementById("account-history-title").textContent = `${profileResult.data?.display_name || profileResult.data?.username || "Account"} · Moderation History`;
    container.innerHTML = await renderLogs(logsResult.data || [], "No moderation history for this account.");
}

function closeAccountModeration() { closeModal("account-moderation-modal"); }
function closeAccountHistory() { closeModal("account-history-modal"); }
function openModal(id) { const el = document.getElementById(id); el.classList.add("open"); el.setAttribute("aria-hidden", "false"); document.body.style.overflow = "hidden"; }
function closeModal(id) { const el = document.getElementById(id); if (!el) return; el.classList.remove("open"); el.setAttribute("aria-hidden", "true"); if (!document.querySelector(".admin-modal-backdrop.open")) document.body.style.overflow = ""; }

async function loadRecovery() {
    const container = document.getElementById("recovery-container");
    const search = normalizeSearch(document.getElementById("recovery-search").value);
    container.innerHTML = emptyState("Loading hidden content…", "Checking the moderation recovery queue.");

    let items = [];
    if (state.recoveryTab === "worlds") {
        if (!canModerateWorlds(currentPermissions)) return container.innerHTML = emptyState("Recovery unavailable", "Your role cannot moderate worlds, literature, or comics.");
        const { data, error } = await supabase.from("worlds").select("id,title,owner_id,summary,moderation_status,moderation_reason,content_type,updated_at").eq("moderation_status", "hidden").order("updated_at", { ascending: false }).limit(250);
        if (error) return container.innerHTML = emptyState("Could not load hidden creations", error.message);
        items = (data || []).map(item => ({ ...item, __kind: "world" }));
    } else if (state.recoveryTab === "additions") {
        if (!canModerateAdditions(currentPermissions)) return container.innerHTML = emptyState("Recovery unavailable", "Your role cannot moderate additions.");
        const { data, error } = await supabase.from("world_additions").select("id,title,author_id,summary,moderation_status,moderation_reason,world_id,created_at").eq("moderation_status", "hidden").order("created_at", { ascending: false }).limit(250);
        if (error) return container.innerHTML = emptyState("Could not load hidden additions", error.message);
        items = (data || []).map(item => ({ ...item, __kind: "addition" }));
    } else {
        if (!canModerateGallery()) return container.innerHTML = emptyState("Recovery unavailable", "Your role cannot moderate Gallery items.");
        items = await listHiddenGalleryItems();
        items = items.map(item => ({ ...item, __kind: "gallery" }));
    }

    if (search) {
        items = items.filter(item => [item.title, item.summary, item.description, item.moderation_reason, item.content_type, item.proof_type, item.owner_id, item.author_id].join(" ").toLowerCase().includes(search));
    }
    if (!items.length) return container.innerHTML = emptyState("Recovery queue is clear", "No hidden content matches this view.");
    container.innerHTML = items.map(renderRecoveryCard).join("");
}

function renderRecoveryCard(item) {
    const kind = item.__kind;
    const ownerId = item.owner_id || item.author_id || "";
    const type = kind === "world" ? contentLabel(item.content_type) : (kind === "gallery" ? (item.proof_type || "gallery item") : "addition");
    const link = kind === "world" ? contentUrl(item) : kind === "addition" ? `addition.html?id=${encodeURIComponent(item.id)}` : `creator-gallery-item.html?id=${encodeURIComponent(item.id)}`;
    return `
        <article class="admin-card">
            <div class="admin-card-head"><div><h3>${escapeHtml(item.title || `Untitled ${capitalize(type)}`)}</h3><p class="admin-case-meta">${escapeHtml(capitalize(type))}</p></div><span class="admin-status-pill restricted">hidden</span></div>
            <p>${escapeHtml(item.summary || item.description || "No summary or description available.")}</p>
            <div class="admin-card-meta">
                <div><span>Reason</span><strong>${escapeHtml(item.moderation_reason || "No reason provided")}</strong></div>
                <div><span>Owner ID</span><strong>${escapeHtml(shortId(ownerId))}</strong></div>
                <div><span>Target ID</span><strong>${escapeHtml(shortId(item.id))}</strong></div>
            </div>
            <div class="admin-case-actions">
                <a class="admin-button" href="${escapeAttr(link)}">Open Target</a>
                <button class="admin-button good" type="button" data-recovery-action="restore-${escapeAttr(kind)}" data-target-id="${escapeAttr(item.id)}">Restore</button>
                ${kind === "world" && canPermanentlyDeleteWorlds() ? `<button class="admin-button danger" type="button" data-recovery-action="delete-world" data-target-id="${escapeAttr(item.id)}">Delete Permanently</button>` : ""}
                ${kind === "gallery" && canDeleteContent(currentPermissions) ? `<button class="admin-button danger" type="button" data-recovery-action="delete-gallery" data-target-id="${escapeAttr(item.id)}">Delete Permanently</button>` : ""}
            </div>
        </article>`;
}

async function handleRecoveryClick(event) {
    const button = event.target.closest("[data-recovery-action]");
    if (!button) return;
    const action = button.dataset.recoveryAction;
    const id = button.dataset.targetId;
    if (action === "restore-world") await restoreWorld(id);
    if (action === "delete-world") await deleteWorldFromRecovery(id);
    if (action === "restore-addition") await restoreAddition(id);
    if (action === "restore-gallery") await restoreGallery(id);
    if (action === "delete-gallery") await deleteGalleryFromRecovery(id);
}

async function restoreWorld(id, reason = "Restored by moderation console.") {
    if (!(await requireStaffVerification())) { toast("Staff verification required. No action was applied.", "error"); return false; }
    const { data: world, error: loadError } = await supabase.from("worlds").select("id,title,owner_id,content_type").eq("id", id).maybeSingle();
    if (loadError || !world) return toast(loadError?.message || "Creation not found.", "error");
    const { error } = await supabase.from("worlds").update({ moderation_status: "visible", moderation_reason: null }).eq("id", id);
    if (error) return toast(error.message, "error");
    const label = contentLabel(world.content_type);
    await writeModerationLog({ targetUserId: world.owner_id, action: `${label}_visible`, reason });
    await safeNotify({ recipientId: world.owner_id, worldId: world.id, type: "world_restored", message: `Your ${label} "${world.title || "Untitled"}" was restored by moderation.`, link: contentUrl(world) });
    toast(`${capitalize(label)} restored.`, "success");
    await Promise.allSettled([loadRecovery(), loadMetrics()]);
    return true;
}

async function deleteWorldFromRecovery(id) {
    if (!(await requireStaffVerification())) { toast("Staff verification required. No action was applied.", "error"); return false; }
    if (!canPermanentlyDeleteWorlds()) return toast("Your role cannot permanently delete worlds.", "error");
    const { data: world, error: loadError } = await supabase
        .from("worlds")
        .select("id,title,owner_id,content_type,moderation_reason")
        .eq("id", id)
        .maybeSingle();
    if (loadError || !world) return toast(loadError?.message || "Creation not found.", "error");

    const reason = await requestPermanentWorldDeletion({
        title: world.title || "Untitled",
        contentType: world.content_type,
        initialReason: world.moderation_reason || ""
    });
    if (!reason) return;

    const result = await deleteWorldForModeration(world.id, reason);
    if (!result.ok) return toast(formatPermanentDeleteError(result.error), "error");
    toast(`${capitalize(contentLabel(world.content_type))} permanently deleted.`, "success");
    await Promise.allSettled([loadRecovery(), loadMetrics()]);
}

async function restoreAddition(id, reason = "Restored by moderation console.") {
    if (!(await requireStaffVerification())) { toast("Staff verification required. No action was applied.", "error"); return false; }
    const { data: addition, error: loadError } = await supabase.from("world_additions").select("id,title,author_id").eq("id", id).maybeSingle();
    if (loadError || !addition) return toast(loadError?.message || "Addition not found.", "error");
    const { error } = await supabase.from("world_additions").update({ moderation_status: "visible", moderation_reason: null }).eq("id", id);
    if (error) return toast(error.message, "error");
    await writeModerationLog({ targetUserId: addition.author_id, action: "addition_visible", reason });
    await safeNotify({ recipientId: addition.author_id, additionId: addition.id, type: "addition_restored", message: `Your addition "${addition.title || "Untitled Addition"}" was restored by moderation.`, link: `addition.html?id=${encodeURIComponent(addition.id)}` });
    toast("Addition restored.", "success");
    await Promise.allSettled([loadRecovery(), loadMetrics()]);
    return true;
}

async function restoreGallery(id, reason = "Restored by moderation console.") {
    if (!(await requireStaffVerification())) { toast("Staff verification required. No action was applied.", "error"); return false; }
    const { data: raw, error: loadError } = await supabase.from("creator_proof_gallery").select("*").eq("id", id).maybeSingle();
    const item = normalizeGalleryItem(raw || {});
    if (loadError || !item.id) return toast(loadError?.message || "Gallery item not found.", "error");
    const result = await setGalleryItemVisible(id);
    if (!result.ok) return toast(result.error?.message || "Could not restore Gallery item.", "error");
    await writeModerationLog({ targetUserId: item.owner_id, action: "gallery_item_restored", reason });
    await safeNotify({ recipientId: item.owner_id, type: "gallery_item_restored", message: `Your gallery item "${item.title || "Untitled Gallery Item"}" was restored by moderation.`, link: `creator-gallery-item.html?id=${encodeURIComponent(id)}` });
    toast("Gallery item restored.", "success");
    await Promise.allSettled([loadRecovery(), loadMetrics()]);
    return true;
}

async function deleteGalleryFromRecovery(id) {
    if (!(await requireStaffVerification())) { toast("Staff verification required. No action was applied.", "error"); return false; }
    const { data: raw } = await supabase.from("creator_proof_gallery").select("*").eq("id", id).maybeSingle();
    const item = normalizeGalleryItem(raw || {});
    if (!item.id) return toast("Gallery item not found.", "error");
    const decision = await confirmStaffAction({ title: "Delete gallery item?", detail: `${item.title || "Untitled Gallery Item"} will be permanently removed. This cannot be undone.`, collectReason: true, phrase: "DELETE", buttonLabel: "Delete permanently" });
    if (!decision) return;
    const reason = decision.reason;
    const result = await deleteGalleryItem(id, reason.trim());
    if (!result.ok) return toast(result.error?.message || "Could not delete Gallery item.", "error");
    await writeModerationLog({ targetUserId: item.owner_id, action: "gallery_item_deleted", reason: reason.trim() });
    await safeNotify({ recipientId: item.owner_id, type: "gallery_item_deleted", message: `Your gallery item "${item.title || "Untitled Gallery Item"}" was removed by moderation. Reason: ${reason.trim()}`, link: "dashboard.html" });
    toast("Gallery item permanently deleted.", "success");
    await Promise.allSettled([loadRecovery(), loadMetrics()]);
}

async function loadAppeals() {
    const container = document.getElementById("appeals-container");
    if (!canViewReports(currentPermissions)) return container.innerHTML = emptyState("Appeals unavailable", "Your role does not have access to moderation review queues.");
    const status = document.getElementById("appeals-status-filter").value;
    const search = normalizeSearch(document.getElementById("appeals-search").value);
    container.innerHTML = emptyState("Loading appeals…", "Collecting creators and moderated targets.");

    let query = supabase.from("moderation_appeals").select("*").order("created_at", { ascending: false }).limit(250);
    if (status !== "all") query = query.eq("status", status);
    const { data, error } = await query;
    if (error) return container.innerHTML = emptyState("Could not load appeals", error.message);

    let appeals = data || [];
    const context = await buildAppealContext(appeals);
    if (search) {
        appeals = appeals.filter(appeal => {
            const owner = context.profiles.get(appeal.owner_id);
            const target = resolveAppealTarget(appeal, context);
            return [appeal.id, appeal.target_type, appeal.appeal_message, appeal.resolution_note, target.title, owner?.username, owner?.display_name].join(" ").toLowerCase().includes(search);
        });
    }
    if (!appeals.length) return container.innerHTML = emptyState("No appeals found", "No creator appeals match this view.");
    container.innerHTML = appeals.map(appeal => renderAppealCard(appeal, context)).join("");
    container.dataset.contextReady = "true";
    container._nvAppealContext = context;
    container._nvAppeals = appeals;
}

async function buildAppealContext(appeals) {
    const profileIds = unique(appeals.flatMap(item => [item.owner_id, item.reviewed_by]).filter(Boolean));
    const worldIds = unique(appeals.filter(item => ["world", "literature", "comic", "manga", "creation"].includes(String(item.target_type))).map(item => item.target_id).filter(Boolean));
    const additionIds = unique(appeals.filter(item => item.target_type === "addition").map(item => item.target_id).filter(Boolean));
    const galleryIds = unique(appeals.filter(item => item.target_type === "gallery_item").map(item => item.target_id).filter(Boolean));
    const [profiles, worlds, additions, gallery] = await Promise.all([
        fetchByIds("profiles", "id,username,display_name", profileIds),
        fetchByIds("worlds", "id,title,owner_id,content_type,moderation_status,moderation_reason", worldIds),
        fetchByIds("world_additions", "id,title,author_id,moderation_status,moderation_reason", additionIds),
        fetchByIds("creator_proof_gallery", "*", galleryIds)
    ]);
    return { profiles: mapById(profiles), worlds: mapById(worlds), additions: mapById(additions), gallery: mapById(gallery.map(normalizeGalleryItem)) };
}

function resolveAppealTarget(appeal, context) {
    const type = String(appeal.target_type || "content");
    if (type === "gallery_item") {
        const item = context.gallery.get(appeal.target_id);
        return { title: item?.title || "Gallery Item", link: item?.id ? `creator-gallery-item.html?id=${encodeURIComponent(item.id)}` : null, kind: "gallery", item };
    }
    if (type === "addition") {
        const item = context.additions.get(appeal.target_id);
        return { title: item?.title || "Addition", link: item?.id ? `addition.html?id=${encodeURIComponent(item.id)}` : null, kind: "addition", item };
    }
    const item = context.worlds.get(appeal.target_id);
    return { title: item?.title || `${capitalize(type)} Creation`, link: item ? contentUrl(item) : null, kind: "world", item };
}

function renderAppealCard(appeal, context) {
    const owner = context.profiles.get(appeal.owner_id);
    const target = resolveAppealTarget(appeal, context);
    const status = String(appeal.status || "open");
    const canRestoreTarget = canRestoreAppealTarget(target);
    return `
        <article class="admin-card" data-appeal-card="${escapeAttr(appeal.id)}">
            <div class="admin-card-head"><div><h3>${escapeHtml(target.title)}</h3><p class="admin-case-meta">${escapeHtml(formatTargetType(appeal.target_type))} · ${escapeHtml(formatDate(appeal.created_at))}</p></div><span class="admin-status-pill ${escapeAttr(status)}">${escapeHtml(status.replaceAll("_", " "))}</span></div>
            <div class="admin-card-meta">
                <div><span>Creator</span><strong>${escapeHtml(profileLabel(owner))}</strong></div>
                <div><span>Target</span><strong>${escapeHtml(shortId(appeal.target_id))}</strong></div>
                <div><span>Appeal</span><strong>${escapeHtml(shortId(appeal.id))}</strong></div>
            </div>
            <div class="admin-case-block"><strong>Creator appeal</strong><p>${escapeHtml(appeal.appeal_message || "No appeal message.")}</p></div>
            ${appeal.resolution_note ? `<div class="admin-case-block"><strong>Existing review note</strong><p>${escapeHtml(appeal.resolution_note)}</p></div>` : ""}
            <textarea class="admin-appeal-note" data-appeal-note="${escapeAttr(appeal.id)}" placeholder="Document the appeal decision and why…">${escapeHtml(appeal.resolution_note || "")}</textarea>
            <div class="admin-case-actions">
                ${target.link ? `<a class="admin-button" href="${escapeAttr(target.link)}">Open Target</a>` : ""}
                        ${target.reviewImage ? `<a class="admin-button" href="${escapeAttr(target.reviewImage)}" target="_blank" rel="noopener noreferrer">Review Protected Image (MFA)</a>` : ""}
                ${status === "open" ? `<button class="admin-button" type="button" data-appeal-action="review" data-appeal-id="${escapeAttr(appeal.id)}">Mark Under Review</button>` : ""}
                ${!["resolved", "rejected"].includes(status) && canRestoreTarget ? `<button class="admin-button good" type="button" data-appeal-action="approve" data-appeal-id="${escapeAttr(appeal.id)}">Restore & Approve</button>` : ""}
                ${!["resolved", "rejected"].includes(status) ? `<button class="admin-button danger" type="button" data-appeal-action="reject" data-appeal-id="${escapeAttr(appeal.id)}">Reject Appeal</button>` : ""}
            </div>
        </article>`;
}

function canRestoreAppealTarget(target) {
    if (target.kind === "world") return canModerateWorlds(currentPermissions);
    if (target.kind === "addition") return canModerateAdditions(currentPermissions);
    if (target.kind === "gallery") return canModerateGallery();
    return false;
}

async function handleAppealClick(event) {
    const button = event.target.closest("[data-appeal-action]");
    if (!button) return;
    const container = document.getElementById("appeals-container");
    const appeal = (container._nvAppeals || []).find(item => String(item.id) === String(button.dataset.appealId));
    const context = container._nvAppealContext;
    if (!appeal || !context) return;
    const action = button.dataset.appealAction;
    if (action === "review") return updateAppeal(appeal, "under_review", false);
    if (action === "reject") return updateAppeal(appeal, "rejected", true);
    if (action === "approve") {
        const target = resolveAppealTarget(appeal, context);
        if (!canRestoreAppealTarget(target)) return toast("Your role cannot restore this content type.", "error");
        return approveAppeal(appeal, context);
    }
}

function getAppealNote(id) {
    return document.querySelector(`[data-appeal-note="${cssEscape(id)}"]`)?.value.trim() || "";
}

async function updateAppeal(appeal, status, requireNote = true) {
    const note = getAppealNote(appeal.id);
    if (requireNote && !note) return toast("Add a review note before finalizing this appeal.", "error");
    const { error } = await supabase.from("moderation_appeals").update({ status, reviewed_by: currentUser.id, resolution_note: note || null, reviewed_at: new Date().toISOString() }).eq("id", appeal.id);
    if (error) return toast(error.message, "error");
    if (appeal.owner_id && ["resolved", "rejected"].includes(status)) {
        await safeNotify({ recipientId: appeal.owner_id, type: `moderation_appeal_${status}`, message: status === "resolved" ? `Your moderation appeal was approved. ${note ? `Staff note: ${note}` : ""}` : `Your moderation appeal was not approved. Staff note: ${note}`, link: "dashboard.html" });
    }
    toast(status === "under_review" ? "Appeal marked under review." : `Appeal ${status}.`, "success");
    await Promise.allSettled([loadAppeals(), loadMetrics()]);
    return true;
}

async function approveAppeal(appeal, context) {
    const note = getAppealNote(appeal.id);
    if (!note) return toast("Add a review note explaining why the appeal is being approved.", "error");
    const target = resolveAppealTarget(appeal, context);
    if (!target.item) return toast("The moderated target could not be loaded. Resolve the appeal manually instead of restoring a missing target.", "error");

    let restored = false;
    if (target.kind === "world") restored = Boolean(await restoreWorld(target.item.id, `Appeal approved: ${note}`));
    if (target.kind === "addition") restored = Boolean(await restoreAddition(target.item.id, `Appeal approved: ${note}`));
    if (target.kind === "gallery") restored = Boolean(await restoreGallery(target.item.id, `Appeal approved: ${note}`));
    if (!restored) return;

    const { error } = await supabase.from("moderation_appeals").update({ status: "resolved", reviewed_by: currentUser.id, resolution_note: note, reviewed_at: new Date().toISOString() }).eq("id", appeal.id);
    if (error) return toast(`Content restored, but the appeal could not be marked resolved: ${error.message}`, "error");
    toast("Content restored and appeal approved.", "success");
    await Promise.allSettled([loadAppeals(), loadMetrics()]);
}

async function loadSupportTickets() {
    const container = document.getElementById("support-container");
    if (!container) return;
    container.innerHTML = emptyState("Loading support tickets…", "Collecting Contact & Safety submissions.");
    const status = document.getElementById("support-status-filter")?.value || "open";
    const { data, error } = await loadCaseQueue("support_tickets", status, "category", urgentCategories);
    if (document.getElementById("support-status-filter").value !== status) return;
    if (error) {
        const message = String(error.message || "");
        container.innerHTML = emptyState("Could not load support tickets", message.includes("support_tickets") ? "Run phase-b-supabase.sql before using the Contact ticket queue." : message);
        return;
    }
    state.supportTickets = data || [];
    renderSupportTickets();
}

function renderSupportTickets() {
    const container = document.getElementById("support-container");
    if (!container) return;
    const term = String(document.getElementById("support-search")?.value || "").trim().toLowerCase();
    const rows = (state.supportTickets || []).filter(ticket => {
        if (!term) return true;
        return [ticket.reference_number, ticket.username, ticket.email, ticket.category, ticket.subject, ticket.message, ticket.status]
            .some(value => String(value || "").toLowerCase().includes(term));
    });
    if (!rows.length) {
        container.innerHTML = emptyState("No matching tickets", "Nothing in this support view matches the current filters.");
        return;
    }
    container.innerHTML = rows.map(renderSupportTicketCard).join("");
}

function renderSupportTicketCard(ticket = {}) {
    const status = String(ticket.status || "open").toLowerCase();
    const removalPending = ticket.category === "intimate-removal" && activeStatuses.includes(status);
    const reviewBy = removalPending ? new Date(Date.parse(ticket.created_at) + 48 * 3600000) : null;
    const evidenceCount = Array.isArray(ticket.evidence_paths) ? ticket.evidence_paths.length : 0;
    return `
        <article class="admin-case-card" data-support-ticket="${escapeAttr(ticket.id)}">
            <header class="admin-case-head">
                <div>
                    <div class="admin-case-title-row">
                        <span class="admin-status-pill ${escapeAttr(status)}">${escapeHtml(status.replaceAll("_", " "))}</span>
                        <span class="admin-type-pill">${escapeHtml(String(ticket.category || "general").replaceAll("_", " "))}</span>
                        ${activeStatuses.includes(status) && urgentCategories.includes(ticket.category) ? '<span class="admin-type-pill">Safety priority</span>' : ""}
                        <h3>${escapeHtml(ticket.subject || "Support request")}</h3>
                    </div>
                    <p class="admin-case-meta">${escapeHtml(formatDate(ticket.created_at))} · ${escapeHtml(ticket.reference_number || shortId(ticket.id))}</p>
                </div>
            </header>
            <div class="admin-case-body">
                <div class="admin-case-context">
                    <div class="admin-case-summary-grid">
                        <div class="admin-case-summary"><span>Username</span><strong>${escapeHtml(ticket.username || "Guest / not supplied")}</strong></div>
                        <div class="admin-case-summary"><span>Email</span><strong>${escapeHtml(ticket.email || "Not supplied")}</strong></div>
                        <div class="admin-case-summary"><span>Evidence</span><strong>${evidenceCount ? `${evidenceCount} private file${evidenceCount === 1 ? "" : "s"}` : "None"}</strong></div>
                        <div class="admin-case-summary"><span>Assigned</span><strong>${ticket.assigned_to ? escapeHtml(shortId(ticket.assigned_to)) : "Unassigned"}</strong></div>
                    </div>
                    ${removalPending ? `<div class="admin-case-block"><strong>Intimate image request</strong><p>Review immediately. For a valid request, remove the material and check for identical copies within 48 hours of receipt. The 48-hour mark is ${escapeHtml(reviewBy.toLocaleString())} (local time).</p></div>` : ""}
                    <div class="admin-case-block"><strong>Message</strong><p>${escapeHtml(ticket.message || "No message supplied.")}</p></div>
                    ${ticket.resolution ? `<div class="admin-case-block"><strong>Current staff note</strong><p>${escapeHtml(ticket.resolution)}</p></div>` : ""}
                </div>
                <aside class="admin-case-actions-panel">
                    <strong>Staff note</strong>
                    <textarea class="admin-case-note" data-support-note="${escapeAttr(ticket.id)}" placeholder="Document follow-up, review, or resolution…">${escapeHtml(ticket.resolution || "")}</textarea>
                    <div class="admin-case-actions">
                        ${evidenceCount ? `<button class="admin-button" type="button" data-support-action="evidence" data-ticket-id="${escapeAttr(ticket.id)}">View Evidence</button>` : ""}
                        ${status !== "under_review" ? `<button class="admin-button" type="button" data-support-action="under_review" data-ticket-id="${escapeAttr(ticket.id)}">Mark Under Review</button>` : ""}
                        ${status !== "waiting_on_user" ? `<button class="admin-button" type="button" data-support-action="waiting_on_user" data-ticket-id="${escapeAttr(ticket.id)}">Waiting on User</button>` : ""}
                        ${status !== "resolved" ? `<button class="admin-button good" type="button" data-support-action="resolved" data-ticket-id="${escapeAttr(ticket.id)}">Resolve</button>` : ""}
                        ${status !== "closed" ? `<button class="admin-button" type="button" data-support-action="closed" data-ticket-id="${escapeAttr(ticket.id)}">Close</button>` : ""}
                    </div>
                </aside>
            </div>
        </article>`;
}

async function handleSupportClick(event) {
    const button = event.target.closest("[data-support-action]");
    if (!button) return;
    const ticket = (state.supportTickets || []).find(row => String(row.id) === String(button.dataset.ticketId));
    if (!ticket) return;
    const action = button.dataset.supportAction;
    if (action === "evidence") return openSupportEvidence(ticket);
    const note = document.querySelector(`[data-support-note="${cssEscape(ticket.id)}"]`)?.value.trim() || "";
    if (["resolved", "closed"].includes(action) && !note) {
        toast("Add a staff note before resolving or closing the ticket.", "error");
        return;
    }
    const payload = {
        status: action,
        assigned_to: currentUser.id,
        resolution: note || ticket.resolution || null,
        updated_at: new Date().toISOString(),
        resolved_at: action === "resolved" ? new Date().toISOString() : null
    };
    const { error } = await supabase.from("support_tickets").update(payload).eq("id", ticket.id);
    if (error) return toast(error.message, "error");
    toast(`Ticket ${ticket.reference_number || shortId(ticket.id)} updated.`, "success");
    await loadSupportTickets();
}

async function openSupportEvidence(ticket = {}) {
    const paths = Array.isArray(ticket.evidence_paths) ? ticket.evidence_paths : [];
    if (!paths.length) return toast("This ticket has no evidence files.", "error");
    const signed = [];
    for (const path of paths) {
        const { data, error } = await supabase.storage.from("support-evidence").createSignedUrl(path, 300);
        signed.push({ url: error ? "" : (data?.signedUrl || ""), error: error?.message || "" });
    }
    document.getElementById("nv-support-evidence-modal")?.remove();
    const modal = document.createElement("div");
    modal.id = "nv-support-evidence-modal";
    modal.className = "nv-delete-backdrop";
    modal.innerHTML = `
        <section class="nv-delete-card" role="dialog" aria-modal="true" aria-labelledby="nv-support-evidence-title">
            <h2 id="nv-support-evidence-title">Support Evidence</h2>
            <p>${escapeHtml(ticket.reference_number || "Support ticket")} · private attachments</p>
            <div class="admin-case-block">${signed.map((file, index) => file.url
                ? `<p><a href="${escapeAttr(file.url)}" target="_blank" rel="noopener noreferrer">Open evidence file ${index + 1}</a> <small>(expires in 5 minutes)</small></p>`
                : `<p>Evidence file ${index + 1} could not be opened: ${escapeHtml(file.error || "Unknown error")}</p>`).join("")}</div>
            <div class="nv-delete-actions"><button class="primary" type="button" data-close-support-evidence>Close</button></div>
        </section>`;
    modal.addEventListener("click", event => {
        if (event.target === modal || event.target.closest("[data-close-support-evidence]")) modal.remove();
    });
    document.body.appendChild(modal);
    modal.querySelector("[data-close-support-evidence]")?.focus();
}

async function loadActivity() {
    const container = document.getElementById("activity-container");
    if (!canViewLogs(currentPermissions)) return container.innerHTML = emptyState("Activity unavailable", "Your role does not have the view_logs permission.");
    container.innerHTML = emptyState("Loading moderation activity…", "Collecting recent audit events.");
    const { data, error } = await supabase.from("moderation_logs").select("*").order("created_at", { ascending: false }).limit(250);
    if (error) return container.innerHTML = emptyState("Could not load activity", error.message);
    container.innerHTML = await renderLogs(data || [], "No moderation activity found.", document.getElementById("activity-search").value);
}

async function renderLogs(logs, emptyMessage, searchValue = "") {
    const ids = unique(logs.flatMap(log => [log.target_user_id, log.moderator_id]).filter(Boolean));
    const profiles = mapById(await fetchByIds("profiles", "id,username,display_name", ids));
    const search = normalizeSearch(searchValue);
    const filtered = search ? logs.filter(log => {
        const target = profiles.get(log.target_user_id);
        const moderator = profiles.get(log.moderator_id);
        return [log.action, log.reason, target?.username, target?.display_name, moderator?.username, moderator?.display_name].join(" ").toLowerCase().includes(search);
    }) : logs;
    if (!filtered.length) return emptyState("No activity found", emptyMessage);
    return filtered.map(log => {
        const target = profiles.get(log.target_user_id);
        const moderator = profiles.get(log.moderator_id);
        return `<article class="admin-timeline-item"><span class="admin-timeline-dot"></span><div><h3>${escapeHtml(String(log.action || "moderation action").replaceAll("_", " "))}</h3><p>${escapeHtml(log.reason || "No reason recorded.")}<br>Target: ${escapeHtml(profileLabel(target))} · Moderator: ${escapeHtml(profileLabel(moderator))}${log.expires_at ? `<br>Expires: ${escapeHtml(formatDate(log.expires_at))}` : ""}</p></div><span class="admin-timeline-time">${escapeHtml(formatDate(log.created_at))}</span></article>`;
    }).join("");
}

async function writeModerationLog({ targetUserId = null, action, reason = null, expiresAt = null }) {
    try {
        const { error } = await supabase.from("moderation_logs").insert({ target_user_id: targetUserId, moderator_id: currentUser.id, action, reason, expires_at: expiresAt });
        if (error) console.warn("Moderation log write failed:", error.message || error);
    } catch (error) {
        console.warn("Moderation log write failed:", error);
    }
}

async function safeNotify({ recipientId, worldId = null, additionId = null, type, message, link = null }) {
    if (!recipientId || recipientId === currentUser.id) return;
    try {
        await createNotification({ recipientId, actorId: currentUser.id, worldId, additionId, type, message, link });
    } catch (error) {
        console.warn("Moderation notification failed:", error);
    }
}

async function listHiddenGalleryItems() {
    try {
        const rpc = await supabase.rpc("list_hidden_creator_gallery_items_for_moderation");
        if (!rpc.error) return (rpc.data || []).map(normalizeGalleryItem).filter(galleryItemIsHidden);
        if (!isMissingRpcError(rpc.error)) console.warn("Hidden Gallery RPC failed:", rpc.error.message || rpc.error);
    } catch (error) {
        console.warn("Hidden Gallery RPC failed:", error);
    }

    const { data, error } = await supabase.from("creator_proof_gallery").select("*").order("updated_at", { ascending: false }).limit(300);
    if (error) {
        toast(error.message, "error");
        return [];
    }
    return (data || []).map(normalizeGalleryItem).filter(galleryItemIsHidden);
}

async function setGalleryItemHidden(id, reason) {
    const targetId = extractUuid(id);
    if (!targetId) return { ok: false, error: new Error("Invalid Gallery item ID.") };
    const now = new Date().toISOString();

    try {
        const rpc = await supabase.rpc("hide_creator_gallery_item_for_moderation", { p_gallery_item_id: targetId, p_reason: reason || "Hidden by moderation" });
        if (!rpc.error) return { ok: true, data: rpc.data };
        if (!isMissingRpcError(rpc.error)) return { ok: false, error: rpc.error };
    } catch (error) {
        if (!isMissingRpcError(error)) return { ok: false, error };
    }

    const attempts = [
        { moderation_status: "hidden", moderation_reason: reason || null, moderated_by: currentUser.id, moderated_at: now, visibility: "private" },
        { moderation_status: "hidden", moderation_reason: reason || null, visibility: "private" },
        { moderation_status: "hidden", visibility: "private" },
        { visibility: "private" }
    ];
    let lastError = null;
    for (const payload of attempts) {
        const { error } = await supabase.from("creator_proof_gallery").update(payload).eq("id", targetId);
        if (!error) return { ok: true };
        lastError = error;
        if (!isSchemaColumnError(error)) break;
    }
    return { ok: false, error: lastError || new Error("Could not hide Gallery item.") };
}

async function setGalleryItemVisible(id) {
    const targetId = extractUuid(id);
    if (!targetId) return { ok: false, error: new Error("Invalid Gallery item ID.") };
    try {
        const rpc = await supabase.rpc("restore_creator_gallery_item_from_moderation", { p_gallery_item_id: targetId });
        if (!rpc.error) return { ok: true, data: rpc.data };
        if (!isMissingRpcError(rpc.error)) return { ok: false, error: rpc.error };
    } catch (error) {
        if (!isMissingRpcError(error)) return { ok: false, error };
    }

    const attempts = [
        { moderation_status: "approved", moderation_reason: null, moderated_by: currentUser.id, moderated_at: new Date().toISOString(), visibility: "public" },
        { moderation_status: "approved", moderation_reason: null, visibility: "public" },
        { moderation_status: "approved", visibility: "public" },
        { visibility: "public" }
    ];
    let lastError = null;
    for (const payload of attempts) {
        const { error } = await supabase.from("creator_proof_gallery").update(payload).eq("id", targetId);
        if (!error) return { ok: true };
        lastError = error;
        if (!isSchemaColumnError(error)) break;
    }
    return { ok: false, error: lastError || new Error("Could not restore Gallery item.") };
}

async function deleteWorldForModeration(id, reason) {
    const targetId = extractUuid(id);
    if (!targetId) return { ok: false, error: new Error("Invalid world ID.") };
    if (!canPermanentlyDeleteWorlds()) return { ok: false, error: new Error("Moderator or Void Architect role required.") };
    try {
        const rpc = await supabase.rpc("staff_delete_world_permanently", {
            p_world_id: targetId,
            p_reason: String(reason || "").trim()
        });
        return rpc.error ? { ok: false, error: rpc.error } : { ok: true, data: rpc.data };
    } catch (error) {
        return { ok: false, error };
    }
}

function formatPermanentDeleteError(error) {
    const message = String(error?.message || error || "Could not permanently delete this creation.");
    if (isMissingRpcError(error)) return "The staff world deletion migration has not been applied yet. Run supabase db push, then try again.";
    if (message.toLowerCase().includes("mfa")) return "Staff MFA verification is required before permanent deletion. Verify MFA, then try again.";
    return message;
}

function requestPermanentWorldDeletion({ title, contentType, initialReason = "" }) {
    return new Promise(resolve => {
        document.getElementById("nv-world-permanent-delete-modal")?.remove();
        const label = contentLabel(contentType);
        const modal = document.createElement("div");
        modal.id = "nv-world-permanent-delete-modal";
        modal.className = "nv-delete-backdrop";
        modal.innerHTML = `
            <section class="nv-delete-card" role="dialog" aria-modal="true" aria-labelledby="nv-world-permanent-delete-title">
                <p class="nv-legal-kicker">Permanent Moderation Action</p>
                <h2 id="nv-world-permanent-delete-title">Delete this ${escapeHtml(label)} permanently?</h2>
                <p><strong>${escapeHtml(title)}</strong> will be removed with its associated creator content. Nullverse keeps the moderation/security audit record, but the creation cannot be restored afterward.</p>
                <label style="display:grid;gap:7px;margin-top:16px;color:#c9c9d2;font-weight:700">
                    Moderation reason
                    <textarea data-world-delete-reason rows="4" placeholder="Document why permanent removal is necessary…" style="padding:11px 12px;border-radius:11px;border:1px solid rgba(255,255,255,.14);background:#0d0d12;color:white;resize:vertical">${escapeHtml(initialReason)}</textarea>
                </label>
                <label style="display:grid;gap:7px;margin-top:14px;color:#c9c9d2;font-weight:700">
                    Type DELETE to confirm
                    <input data-world-delete-phrase autocomplete="off" style="padding:11px 12px;border-radius:11px;border:1px solid rgba(255,255,255,.14);background:#0d0d12;color:white">
                </label>
                <p class="nv-policy-error" data-world-delete-error aria-live="polite"></p>
                <div class="nv-delete-actions">
                    <button type="button" data-world-delete-cancel>Cancel</button>
                    <button type="button" class="primary nv-danger-button" data-world-delete-confirm>Delete Permanently</button>
                </div>
            </section>`;

        let settled = false;
        const finish = value => {
            if (settled) return;
            settled = true;
            modal.remove();
            resolve(value);
        };
        modal.addEventListener("click", event => { if (event.target === modal) finish(""); });
        modal.querySelector("[data-world-delete-cancel]")?.addEventListener("click", () => finish(""));
        modal.querySelector("[data-world-delete-confirm]")?.addEventListener("click", () => {
            const reason = modal.querySelector("[data-world-delete-reason]")?.value.trim() || "";
            const phrase = modal.querySelector("[data-world-delete-phrase]")?.value.trim() || "";
            const errorBox = modal.querySelector("[data-world-delete-error]");
            if (reason.length < 8) return errorBox.textContent = "Enter a clear moderation reason of at least 8 characters.";
            if (phrase !== "DELETE") return errorBox.textContent = "Type DELETE exactly to confirm permanent deletion.";
            finish(reason);
        });
        document.body.appendChild(modal);
        setTimeout(() => modal.querySelector("[data-world-delete-reason]")?.focus(), 0);
    });
}

async function deleteGalleryItem(id, reason) {
    const targetId = extractUuid(id);
    if (!targetId) return { ok: false, error: new Error("Invalid Gallery item ID.") };
    try {
        const rpc = await supabase.rpc("delete_creator_gallery_item_for_moderation", { p_gallery_item_id: targetId, p_reason: reason || "Deleted by moderation" });
        if (!rpc.error) return { ok: true, data: rpc.data };
        if (!isMissingRpcError(rpc.error)) return { ok: false, error: rpc.error };
    } catch (error) {
        if (!isMissingRpcError(error)) return { ok: false, error };
    }
    const { error } = await supabase.from("creator_proof_gallery").delete().eq("id", targetId);
    return error ? { ok: false, error } : { ok: true };
}

function normalizeGalleryItem(item = {}) {
    return {
        ...item,
        id: item.id || item.gallery_item_id || item.creator_gallery_item_id || "",
        owner_id: item.owner_id || item.author_id || item.user_id || "",
        title: item.title || item.name || item.work_name || "Untitled Gallery Item",
        description: item.description || item.details || item.notes || "",
        proof_type: item.proof_type || item.work_type || item.kind || "gallery item",
        moderation_status: item.moderation_status || item.visibility || "visible",
        moderation_reason: item.moderation_reason || "",
        visibility: item.visibility || "public"
    };
}

function galleryItemIsHidden(item = {}) {
    const status = String(item.moderation_status || "").toLowerCase();
    const visibility = String(item.visibility || "").toLowerCase();
    return visibility === "private" || ["hidden", "removed", "rejected", "suspended", "banned"].includes(status);
}

function isMissingRpcError(error) {
    const value = String(error?.message || error || "").toLowerCase();
    return value.includes("could not find the function") || (value.includes("function") && value.includes("does not exist")) || (value.includes("schema cache") && value.includes("rpc"));
}

function isSchemaColumnError(error) {
    const value = String(error?.message || error || "").toLowerCase();
    return value.includes("column") && (value.includes("does not exist") || value.includes("schema cache") || value.includes("could not find"));
}

function getReportGalleryItemId(report = {}) {
    const direct = report.gallery_item_id || report.creator_gallery_item_id || report.target_gallery_item_id;
    if (direct) return extractUuid(direct) || String(direct);
    const text = `${report.details || ""}\n${report.reported_text || ""}`;
    const match = text.match(/Gallery item ID:\s*([0-9a-f-]{12,})/i) || text.match(/creator-gallery-item\.html\?id=([0-9a-f-]{12,})/i);
    return match ? match[1] : "";
}

function getReportMessageId(report = {}) {
    const direct = report.message_id || report.target_message_id;
    if (direct) return extractUuid(direct) || String(direct);
    if (report.report_type !== "message") return "";
    const { details } = splitChatReportDetails(report.details);
    const text = `${details}\n${report.reported_text || ""}`;
    const match = text.match(/(?:^|\n)Message ID:\s*([0-9a-f-]{12,})/i);
    return match ? match[1] : "";
}

function extractUuid(value) {
    const match = String(value || "").match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    return match ? match[0] : "";
}

function contentUrl(world) {
    const type = String(world?.content_type || "world").toLowerCase();
    if (type === "literature") return `literature.html?id=${encodeURIComponent(world.id)}`;
    if (["comic", "manga"].includes(type)) return `comic.html?id=${encodeURIComponent(world.id)}`;
    return `world.html?id=${encodeURIComponent(world.id)}`;
}

function contentLabel(type) {
    const value = String(type || "world").toLowerCase();
    if (value === "literature") return "literature";
    if (["comic", "manga"].includes(value)) return "comic";
    return "world";
}

function formatReportType(type) {
    const value = String(type || "profile");
    const map = {
        world: "World",
        literature: "Literature",
        comic: "Comic",
        manga: "Comic",
        gallery_item: "Gallery Item",
        addition: "Addition",
        world_comment: "World Comment",
        literature_comment: "Literature Comment",
        addition_comment: "Addition Comment",
        qa_question: "World Question",
        qa_answer: "World Answer",
        literature_question: "Literature Question",
        literature_answer: "Literature Answer",
        message: "Message",
        profile: "Profile"
    };
    return map[value] || value.replaceAll("_", " ").replace(/\b\w/g, char => char.toUpperCase());
}

function formatTargetType(type) {
    return String(type || "content").replaceAll("_", " ").replace(/\b\w/g, char => char.toUpperCase());
}

function formatRole(role) {
    if (role === "void_architect") return "Void Architect";
    if (role === "moderator") return "Moderator";
    return "Creator";
}

function profileLabel(profile) {
    if (!profile) return "Unknown";
    const name = profile.display_name || profile.username || "Unknown";
    return profile.username && name !== profile.username ? `${name} (@${profile.username})` : (profile.username ? `@${profile.username}` : name);
}

function formatDate(value) {
    if (!value) return "Unknown date";
    try { return new Date(value).toLocaleString(); } catch (_) { return String(value); }
}

function formatNumber(value) {
    try { return new Intl.NumberFormat().format(Number(value || 0)); } catch (_) { return String(value || 0); }
}

function shortId(value) {
    const text = String(value || "");
    return text.length > 12 ? `${text.slice(0, 8)}…` : (text || "Unknown");
}

function normalizeSearch(value) { return String(value || "").trim().toLowerCase(); }
function capitalize(value) { const text = String(value || ""); return text ? text[0].toUpperCase() + text.slice(1) : text; }
function unique(values) { return [...new Set(values)]; }
function mapById(items) { return new Map((items || []).filter(item => item?.id).map(item => [String(item.id), item])); }
function cssEscape(value) { return window.CSS?.escape ? window.CSS.escape(String(value)) : String(value).replace(/[^a-zA-Z0-9_-]/g, "\\$&"); }
function escapeHtml(value) { return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;"); }
function escapeAttr(value) { return escapeHtml(value); }
function emptyState(title, message) { return `<div class="admin-empty-state"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(message)}</span></div>`; }

function debounce(fn, delay = 180) {
    let timer;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => fn(...args), delay);
    };
}

function toast(message, type = "") {
    const element = document.getElementById("admin-toast");
    if (!element) return;
    clearTimeout(state.toastTimer);
    element.textContent = message || "";
    element.className = `admin-toast ${type} show`.trim();
    state.toastTimer = setTimeout(() => element.classList.remove("show"), 3600);
}

async function loadAegis() {
    if (currentRole !== "void_architect") return;
    const status = document.getElementById("aegis-status");
    const metrics = document.getElementById("aegis-metrics");
    const buckets = document.getElementById("aegis-buckets");
    const refresh = document.getElementById("aegis-refresh");
    refresh.disabled = true; status.textContent = "Loading verified backend records…";
    metrics.replaceChildren(); buckets.replaceChildren();
    try {
        const {data,error} = await supabase.rpc("aegis_admin_overview");
        if (error || !data) throw error || new Error("No response");
        for (const [key,label] of [["ai_agent","Known AI crawler blocks"],["page_rate","Excessive page requests blocked"],["media_rate","Excessive media requests blocked"]]) {
            const tile=document.createElement("div"); const value=document.createElement("strong"); const caption=document.createElement("span");
            value.textContent=Number(data.events?.[key] || 0).toLocaleString(); caption.textContent=label; tile.append(value,caption); metrics.append(tile);
        }
        for (const bucket of data.buckets || []) { const li=document.createElement("li"); li.textContent=bucket.name+" — "+(bucket.public?"Public: direct URL exposure":"Private: verify access policies"); buckets.append(li); }
        status.textContent=data.last_event?"Latest recorded event hour: "+new Date(data.last_event).toLocaleString():"No Worker events recorded yet. Deployment and telemetry status are unverified.";
    } catch (error) { status.textContent="Aegis data unavailable. Verify the monitoring migration and your MFA session."; console.warn("Aegis overview unavailable",error?.code); }
    finally {
        await loadAegisContentDefense();
        await loadAegisArtworkPilot();
        refresh.disabled=false;
    }
}

async function loadAegisContentDefense() {
    const status=document.getElementById("aegis-content-status");
    const metrics=document.getElementById("aegis-content-metrics");
    if (!status || !metrics || currentRole !== "void_architect") return;
    metrics.replaceChildren();
    status.textContent="Checking Content Defense policies…";
    try {
        const {data,error}=await supabase.rpc("aegis11_content_overview");
        if(error || !data) throw error || new Error("No response");
        const values=[
            [data.enumeration_policy && data.storage_rls ? "Installed" : "Not verified", "Storage listing guard"],
            [`${Number(data.chat_guard_count || 0)}/5`, "Chat RLS guards installed"],
            [data.chat_public === false ? "Private" : data.chat_public === true ? "Public" : "Unknown", "Chat bucket visibility"],
            [data.chat_signing_restricted ? "Restricted" : "Not verified", "New chat signed links"],
            [Number(data.public_buckets || 0).toLocaleString(), "Public buckets remaining"],
            [Number(data.chat_objects || 0).toLocaleString(), "Stored chat attachments"]
        ];
        for(const [value,label] of values){
            const tile=document.createElement("div"), number=document.createElement("strong"), caption=document.createElement("span");
            number.textContent=value; caption.textContent=label; tile.append(number,caption); metrics.append(tile);
        }
        status.textContent=data.chat_public===true ? "Staged: old public chat URLs remain accessible until the private-bucket cutover." : data.chat_public===false ? "Chat bucket is private. Verify participant access and denied outsider access with live tests." : "Chat bucket state unknown. Investigate before cutover.";
    } catch(error) {
        status.textContent="Content Defense status unavailable. Check the 1.1 migration and Void Architect MFA session.";
        console.warn("Aegis content overview unavailable",error?.code);
    }
}

async function loadAegisArtworkPilot(){
 const status=document.getElementById("aegis-artwork-status"), metrics=document.getElementById("aegis-artwork-metrics");
 if(!status||!metrics||currentRole!=="void_architect")return;
 metrics.replaceChildren();status.textContent="Checking protected artwork inventory…";
 try{
 const {data,error}=await supabase.rpc("aegis_artwork_pilot_overview");if(error||!data)throw error||Error("Unavailable");
 for(const [value,label] of [[data.bucket_private===true?"Private":"Not verified","Protected storage"],[data.read_guard?"Installed":"Missing","Direct read guard"],[data.objects,"Protected files"],[data.references,"Referenced items"],[data.account_only,"Account-only items"],[data.public_buckets,"Public buckets remaining"]]){
 const tile=document.createElement("div"),number=document.createElement("strong"),caption=document.createElement("span");number.textContent=String(value??"Unknown");caption.textContent=label;tile.append(number,caption);metrics.append(tile);
 }
 status.textContent="Configuration inventory only; verify gateway access and direct-download denial with live tests. Legacy files require a separately verified migration and public URL retirement.";
 }catch{status.textContent="Protected artwork inventory unavailable. Verify the migration and your staff session.";}
}
