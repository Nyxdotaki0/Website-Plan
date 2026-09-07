import "./nullverse-credit.js?v=20260820-3";
import { showAdultGuestGate } from "./nullverse-guest.js?v=20260907-phaseb1";

const DEFAULT_AVATAR = "https://placehold.co/160x160/1b1b28/ffffff?text=NV";
const DEFAULT_COVER = "https://placehold.co/900x520/16161d/ffffff?text=Nullverse";
const DEFAULT_GALLERY = "https://placehold.co/800x800/16161d/ffffff?text=Gallery";

export function normalizeContentType(value) {
    const clean = String(value || "world").trim().toLowerCase();
    if (clean === "literature") return "literature";
    if (clean === "comic") return "comic";
    if (clean === "manga") return "manga";
    return "world";
}

export function contentTypeLabel(value) {
    const clean = String(value || "world").trim().toLowerCase();
    if (["gallery", "gallery_item", "gallery-item"].includes(clean)) return "Gallery";

    const type = normalizeContentType(clean);
    return type.charAt(0).toUpperCase() + type.slice(1);
}

export function getPublicContentUrl(item = {}) {
    const type = normalizeContentType(item.content_type);
    const id = encodeURIComponent(item.id || item.content_id || "");
    if (type === "literature") return `literature.html?id=${id}`;
    if (type === "comic" || type === "manga") return `comic.html?id=${id}`;
    return `world.html?id=${id}`;
}

export function getEditorContentUrl(item = {}) {
    const type = normalizeContentType(item.content_type);
    const id = encodeURIComponent(item.id || item.content_id || "");
    if (type === "literature") return `edit-literature.html?id=${id}`;
    if (type === "comic" || type === "manga") return `edit-comic.html?id=${id}`;
    return `edit-world.html?id=${id}`;
}

export function getProfileUrl(item = {}) {
    const username = item.username || item.owner_username || item.creator?.username || "";
    return username ? `profile.html?user=${encodeURIComponent(username)}` : "profile.html";
}

export function normalizeWarningList(value) {
    let list = value;
    if (typeof list === "string") {
        const raw = list.trim();
        if (!raw) list = [];
        else {
            try {
                list = JSON.parse(raw);
            } catch {
                list = raw.replace(/^\{|\}$/g, "").split(",");
            }
        }
    }

    return [...new Set((Array.isArray(list) ? list : [])
        .map(entry => String(entry || "").trim().toLowerCase().replace(/\s+/g, "_").replace(/[^a-z0-9_]/g, ""))
        .filter(Boolean))];
}

export function getSafetyDecision(item, preferences = {}) {
    const warnings = normalizeWarningList(item?.content_warnings);
    const blocked = new Set(normalizeWarningList(preferences.blockedContentWarnings));
    const rating = String(item?.content_rating || item?.age_rating || "general").toLowerCase();
    const experience = String(preferences.contentExperience || "balanced").toLowerCase();
    const ageRole = String(preferences.ageRole || "unknown").toLowerCase();
    const hardBlocked = warnings.some(warning => blocked.has(warning));
    const adultOnly = ["mature", "adult", "18+", "18_plus"].includes(rating);
    const sensitive = warnings.length > 0 || adultOnly;

    if (hardBlocked) return { action: "hide", warnings, rating, ageRole, adultOnly };
    if (ageRole === "minor" && adultOnly) return { action: "hide", warnings, rating, ageRole, adultOnly };
    if (experience === "safe" && sensitive) return { action: "hide", warnings, rating, ageRole, adultOnly };
    if (experience === "balanced" && sensitive) return { action: "warn", warnings, rating, ageRole, adultOnly };
    return { action: "show", warnings, rating, ageRole, adultOnly };
}

export function renderProfileImageCredit(profile = {}, kind = "avatar", context = "Profile image", options = {}) {
    const prefix = kind === "banner" ? "banner" : "avatar";

    // Profile pictures/avatars are identity UI repeated throughout Nullverse.
    // Crediting them on every appearance is visually redundant, so the global
    // credit layer intentionally skips avatar/PFP pills. Profile banners and
    // all creation/media imagery continue to use the universal credit system.
    if (prefix === "avatar") return "";

    const imageUrl = profile.banner_url;
    if (!imageUrl) return "";

    const fields = ["type", "name", "nullverse_username", "url", "note"];
    const hasStoredCredit = fields.some(field => {
        const key = `${prefix}_credit_${field}`;
        return Object.prototype.hasOwnProperty.call(profile, key) && String(profile[key] ?? "").trim() !== "";
    });

    const ownerUsername = profile.username || profile.owner_username || profile.creator_username || profile.creator?.username || "";
    return buildCompactCreditControl({
        type: profile[`${prefix}_credit_type`] || "credit_needed",
        name: profile[`${prefix}_credit_name`] || "",
        username: profile[`${prefix}_credit_nullverse_username`] || "",
        url: profile[`${prefix}_credit_url`] || "",
        note: profile[`${prefix}_credit_note`] || (!hasStoredCredit ? "Attribution has not been added for this profile image yet." : ""),
        ownerUsername,
        context,
        extraClass: options.mini ? "nv-credit-mini" : ""
    });
}

export function renderStoredImageCredit(record = {}, prefix = "image", context = "Image", options = {}) {
    const ownerUsername = options.ownerUsername || record.username || record.owner_username || record.creator_username || record.creator?.username || "";
    return buildCompactCreditControl({
        type: record[`${prefix}_credit_type`] || "credit_needed",
        name: record[`${prefix}_credit_name`] || "",
        username: record[`${prefix}_credit_nullverse_username`] || "",
        url: record[`${prefix}_credit_url`] || "",
        note: record[`${prefix}_credit_note`] || "",
        ownerUsername,
        context,
        extraClass: options.mini ? "nv-credit-mini" : ""
    });
}

export function renderContentCard(item = {}, options = {}) {
    const safety = options.safety || { action: "show", warnings: [] };
    if (safety.action === "hide") return "";

    const type = normalizeContentType(item.content_type);
    const url = getPublicContentUrl(item);
    const cover = item.cover_image_url || item.theme_overview_card_image_url || DEFAULT_COVER;
    const title = item.title || "Untitled Creation";
    const summary = item.summary || "No summary has been added yet.";
    const displayName = item.display_name || item.owner_display_name || item.username || "Creator";
    const avatar = item.avatar_url || DEFAULT_AVATAR;
    const likeCount = Number(item.like_count || 0);
    const date = item.updated_at || item.created_at;
    const tags = splitTags(item.genres, item.themes).slice(0, 3);
    const warningClass = safety.action === "warn" ? " warning-hidden" : "";
    const credit = buildOverviewCredit(item);

    return `
        <article class="nv-content-card${warningClass}" data-nv-warning-card data-nv-card-href="${escapeHtml(url)}" role="link" tabindex="0">
            <div class="nv-card-media">
                <img src="${escapeHtml(cover)}" alt="${escapeHtml(title)}" loading="lazy" onerror="this.src='${DEFAULT_COVER}'">
                <span class="nv-card-type nv-type-${type}">${escapeHtml(contentTypeLabel(type))}</span>
                ${likeCount ? `<span class="nv-card-count">${formatCompactNumber(likeCount)} likes</span>` : ""}
                ${credit}
                ${safety.action === "warn" ? renderSafetyOverlay(safety) : ""}
            </div>
            <div class="nv-card-body">
                <div class="nv-card-creator">
                    <span class="nv-credit-image-wrap nv-credit-avatar-wrap">
                        <img src="${escapeHtml(avatar)}" alt="" loading="lazy">
                        ${renderProfileImageCredit(item, "avatar", "Creator avatar", { mini: true })}
                    </span>
                    <a href="${escapeHtml(getProfileUrl(item))}">${escapeHtml(displayName)}</a>
                </div>
                <h3><a href="${escapeHtml(url)}">${escapeHtml(title)}</a></h3>
                <p class="nv-card-summary">${escapeHtml(summary)}</p>
                ${tags.length ? `<div class="nv-tag-row">${tags.map(tag => `<span class="nv-mini-tag">${escapeHtml(tag)}</span>`).join("")}</div>` : ""}
                <div class="nv-card-meta">
                    <span>${date ? escapeHtml(timeAgo(date)) : "Recently added"}</span>
                    ${item.featured ? `<span>★ Featured</span>` : ""}
                </div>
            </div>
        </article>
    `;
}

function normalizeGalleryPreviewPlacement(value) {
    let parsed = value;
    if (typeof parsed === "string") {
        try { parsed = JSON.parse(parsed); } catch { parsed = null; }
    }

    const source = parsed && typeof parsed === "object" ? parsed : {};
    const number = (input, fallback) => {
        const parsedNumber = Number(input);
        return Number.isFinite(parsedNumber) ? parsedNumber : fallback;
    };
    const clampNumber = (input, min, max, fallback) =>
        Math.min(max, Math.max(min, number(input, fallback)));

    return {
        x: clampNumber(source.x, -640, 640, 0),
        y: clampNumber(source.y, -640, 640, 0),
        scale: clampNumber(source.scale, .3, 3, 1),
        rotation: clampNumber(source.rotation, -180, 180, 0),
        fit: source.fit === "contain" ? "contain" : "cover"
    };
}

function galleryPreviewPlacementStyle(value) {
    const placement = normalizeGalleryPreviewPlacement(value);
    const xPercent = Math.min(100, Math.max(-100, (placement.x / 640) * 100));
    const yPercent = Math.min(100, Math.max(-100, (placement.y / 640) * 100));

    return [
        `--nv-gallery-x:${xPercent}%`,
        `--nv-gallery-y:${yPercent}%`,
        `--nv-gallery-scale:${placement.scale}`,
        `--nv-gallery-rotation:${placement.rotation}deg`,
        `--nv-gallery-fit:${placement.fit}`
    ].join(";");
}

export function renderGalleryCard(item = {}, options = {}) {
    const safety = options.safety || { action: "show", warnings: [] };
    if (safety.action === "hide") return "";

    const itemUrl = `creator-gallery-item.html?id=${encodeURIComponent(item.id || "")}`;
    const creatorUsername = item.username || item.owner_username || item.creator_username || "";
    const creatorGalleryUrl = creatorUsername
        ? `creator-gallery.html?user=${encodeURIComponent(creatorUsername)}`
        : "creator-gallery.html";
    const routeToCreatorGallery = options.galleryDestination === "creator";
    const primaryUrl = routeToCreatorGallery ? creatorGalleryUrl : itemUrl;
    const profileUrl = getProfileUrl(item);
    const title = item.title || "Untitled Gallery Item";
    const image = item.image_url || DEFAULT_GALLERY;
    const displayName = item.display_name || creatorUsername || "Creator";
    const avatar = item.avatar_url || DEFAULT_AVATAR;
    const likeCount = Number(item.like_count || 0);
    const showcaseLocked = normalizeBooleanFlag(item.showcase_locked);
    const lockedClass = showcaseLocked ? " locked" : "";
    const viewerRole = String(options.viewerRole || "creator").trim().toLowerCase();
    const viewerStatus = String(options.viewerStatus || "active").trim().toLowerCase();
    const viewerIsStaff = viewerStatus === "active" && ["moderator", "void_architect"].includes(viewerRole);
    const canOpenGalleryItem = !showcaseLocked || viewerIsStaff;
    const showGalleryActions = options.showGalleryActions === true;
    const requireWarningConfirmation = options.requireWarningConfirmation === true;
    const warningRevealed = options.warningRevealed === true;
    const shouldConfirmWarning = requireWarningConfirmation && !warningRevealed && safety.action === "warn";
    const useGenericWarning = !requireWarningConfirmation && !warningRevealed && safety.action === "warn";
    const warningClass = shouldConfirmWarning ? " warning-gated" : (useGenericWarning ? " warning-hidden" : "");
    const revealedClass = warningRevealed ? " warning-revealed" : "";

    const linkAttributes = url => shouldConfirmWarning
        ? `href="#" data-nv-protected-href="${escapeHtml(url)}" aria-disabled="true" tabindex="-1"`
        : `href="${escapeHtml(url)}"`;

    return `
        <article class="nv-gallery-card${warningClass}${revealedClass}${lockedClass}" data-nv-warning-card data-gallery-item-id="${escapeHtml(item.id || "")}" data-gallery-adult-only="${["mature", "adult", "18+", "18_plus"].includes(String(safety.rating || item.content_rating || item.age_rating || "general").trim().toLowerCase()) ? "true" : "false"}" data-nv-card-href="${escapeHtml(primaryUrl)}" role="link" tabindex="0">
            <div class="nv-card-media">
                <span class="nv-gallery-image-placement" style="${escapeHtml(galleryPreviewPlacementStyle(item.image_placement))}">
                    <img src="${escapeHtml(image)}" alt="${escapeHtml(title)}" loading="lazy" onerror="this.src='${DEFAULT_GALLERY}'">
                </span>
                <span class="nv-card-type nv-type-gallery">Gallery</span>
                ${likeCount ? `<span class="nv-card-count">${formatCompactNumber(likeCount)} likes</span>` : ""}
                ${buildGalleryImageCredit(item)}
                ${useGenericWarning ? renderSafetyOverlay(safety) : ""}
            </div>
            ${shouldConfirmWarning ? renderGalleryWarningGate(item, safety) : ""}
            <div class="nv-card-body">
                <div class="nv-card-creator">
                    <span class="nv-credit-image-wrap nv-credit-avatar-wrap">
                        <img src="${escapeHtml(avatar)}" alt="" loading="lazy">
                        ${renderProfileImageCredit(item, "avatar", "Creator avatar", { mini: true })}
                    </span>
                    <a ${linkAttributes(profileUrl)}>${escapeHtml(displayName)}</a>
                </div>
                <h3><a ${linkAttributes(primaryUrl)}>${escapeHtml(title)}</a></h3>
                ${item.description ? `<p class="nv-card-summary">${escapeHtml(item.description)}</p>` : ""}
                <div class="nv-card-meta">
                    <span>${escapeHtml(formatLabel(item.proof_type || "artwork"))}</span>
                    <span>${item.updated_at ? escapeHtml(timeAgo(item.updated_at)) : "Recently added"}</span>
                </div>
                ${showGalleryActions ? `
                    <div class="nv-card-actions nv-gallery-card-actions">
                        <a class="nv-card-button primary" ${linkAttributes(creatorGalleryUrl)}>Open Creator Gallery</a>
                        ${canOpenGalleryItem
                ? `<a class="nv-card-button" ${linkAttributes(itemUrl)}>Open Gallery Item</a>`
                : `<span class="nv-card-button disabled" aria-disabled="true" title="This creator has locked the detailed showcase.">Showcase Locked</span>`}
                    </div>
                ` : ""}
            </div>
        </article>
    `;
}

function renderGalleryWarningGate(item = {}, safety = {}) {
    const warnings = normalizeWarningList(safety.warnings || item.content_warnings);
    const rating = String(safety.rating || item.content_rating || item.age_rating || "general").trim().toLowerCase();
    const labels = [...warnings.map(formatLabel)];
    if (["mature", "adult", "18+", "18_plus"].includes(rating) && !labels.some(label => ["Mature", "Adult", "18+", "18 Plus"].includes(label))) {
        labels.unshift(formatLabel(rating));
    }
    if (!labels.length) labels.push("Sensitive Content");

    const warningCount = warnings.length || 1;
    const warningText = `${warningCount} warning${warningCount === 1 ? "" : "s"}`;
    const warningList = labels
        .slice(0, 6)
        .map(label => `<span>${escapeHtml(label)}</span>`)
        .join(`<span class="nv-gallery-warning-dot" aria-hidden="true">•</span>`);
    const summary = labels.join(" · ");

    return `
        <button
            class="nv-gallery-warning-gate"
            type="button"
            data-nv-gallery-warning-gate
            data-gallery-item-id="${escapeHtml(item.id || "")}"
            data-gallery-item-title="${escapeHtml(item.title || "Gallery item")}"
            data-gallery-warning-summary="${escapeHtml(summary)}"
            data-gallery-warning-tags="${escapeHtml(labels.join("|"))}"
            aria-label="Review content warning for ${escapeHtml(item.title || "this gallery item")}">
            <span class="nv-gallery-warning-count">${escapeHtml(warningText)}</span>
            <strong class="nv-gallery-warning-title">Content Warning</strong>
            <span class="nv-gallery-warning-list">${warningList}</span>
            <span class="nv-gallery-warning-hint">Tap to review</span>
        </button>
    `;
}

export function renderCreatorCard(profile = {}) {
    const username = profile.username || "creator";
    const displayName = profile.display_name || username;
    const avatar = profile.avatar_url || DEFAULT_AVATAR;
    const banner = profile.banner_url || "";
    const contentCount = Number(profile.content_count || 0);
    const followerCount = Number(profile.follower_count || 0);
    const isPrivate = String(profile.profile_visibility || "public") === "private";
    const relationship = String(profile.relationship_state || "none");
    const galleryCount = Number(profile.gallery_count || 0);
    const canOpenGallery = !isPrivate || relationship === "following" || galleryCount > 0;

    return `
        <article class="nv-creator-card" data-nv-card-href="profile.html?user=${encodeURIComponent(username)}" role="link" tabindex="0">
            <div class="nv-creator-banner"${banner ? ` style="background-image:url('${escapeCssUrl(banner)}')"` : ""}>
                ${renderProfileImageCredit(profile, "banner", "Profile banner")}
            </div>
            ${isPrivate ? `<span class="nv-creator-private-pill">Private</span>` : ""}
            <div class="nv-creator-body">
                <div class="nv-creator-avatar">
                    <img src="${escapeHtml(avatar)}" alt="" loading="lazy">
                    ${renderProfileImageCredit(profile, "avatar", "Profile picture", { mini: true })}
                </div>
                <h3><a href="profile.html?user=${encodeURIComponent(username)}">${escapeHtml(displayName)}</a></h3>
                <div class="nv-creator-handle">@${escapeHtml(username)}</div>
                ${profile.bio ? `<p class="nv-creator-bio">${escapeHtml(profile.bio)}</p>` : ""}
                <div class="nv-card-meta">
                    <span>${formatCompactNumber(contentCount)} creations</span>
                    <span>${formatCompactNumber(followerCount)} followers</span>
                </div>
                <div class="nv-card-actions">
                    <a class="nv-card-button" href="profile.html?user=${encodeURIComponent(username)}">View Profile</a>
                    ${canOpenGallery ? `<a class="nv-card-button" href="creator-gallery.html?user=${encodeURIComponent(username)}">Gallery</a>` : `<span class="nv-card-button disabled" aria-disabled="true">Gallery Locked</span>`}
                </div>
            </div>
        </article>
    `;
}

export function renderProjectCard(item = {}) {
    const isGallery = item.__kind === "gallery";
    const type = isGallery ? "gallery" : normalizeContentType(item.content_type);
    const image = isGallery ? (item.image_url || DEFAULT_GALLERY) : (item.cover_image_url || DEFAULT_COVER);
    const title = item.title || "Untitled Project";
    const editorUrl = isGallery
        ? `gallery-item-studio.html?item=${encodeURIComponent(item.id || "")}`
        : getEditorContentUrl(item);
    const publicUrl = isGallery
        ? `creator-gallery-item.html?id=${encodeURIComponent(item.id || "")}`
        : getPublicContentUrl(item);
    const published = isGallery ? item.visibility === "public" : item.visibility === "published";
    const hidden = isHiddenModeration(item);
    const credit = renderProjectImageCredit(item);

    return `
        <article class="nv-project-card" data-nv-card-href="${escapeHtml(editorUrl)}" role="link" tabindex="0">
            <a class="nv-card-media" href="${escapeHtml(editorUrl)}">
                <img src="${escapeHtml(image)}" alt="${escapeHtml(title)}" loading="lazy" onerror="this.src='${isGallery ? DEFAULT_GALLERY : DEFAULT_COVER}'">
                ${credit}
                <span class="nv-card-type nv-type-${type}">${escapeHtml(contentTypeLabel(type))}</span>
            </a>
            <div class="nv-card-body">
                <h3><a href="${escapeHtml(editorUrl)}">${escapeHtml(title)}</a></h3>
                <div class="nv-card-meta">
                    <span>${published ? "Published" : "Draft"}</span>
                    <span>${item.updated_at ? escapeHtml(timeAgo(item.updated_at)) : "Recently edited"}</span>
                    ${hidden ? `<span style="color:#ffad8c">Hidden by moderation</span>` : ""}
                </div>
                <div class="nv-card-actions">
                    <a class="nv-card-button primary" href="${escapeHtml(editorUrl)}">Continue Editing</a>
                    ${published ? `<a class="nv-card-button" href="${escapeHtml(publicUrl)}">View</a>` : ""}
                </div>
            </div>
        </article>
    `;
}

export function renderActivityCard(activity = {}) {
    const avatar = activity.avatar_url || DEFAULT_AVATAR;
    const displayName = activity.display_name || activity.username || "A creator";
    const profileUrl = getProfileUrl(activity);
    const link = activity.link || "#";
    const label = activity.message || activityLabel(activity);

    return `
        <article class="nv-activity-card" data-nv-card-href="${escapeHtml(link)}" role="link" tabindex="0">
            <span class="nv-credit-image-wrap nv-activity-avatar-wrap">
                <img class="nv-activity-avatar" src="${escapeHtml(avatar)}" alt="" loading="lazy">
                ${renderProfileImageCredit(activity, "avatar", "Creator avatar", { mini: true })}
            </span>
            <p><a href="${escapeHtml(profileUrl)}">${escapeHtml(displayName)}</a> ${escapeHtml(label)} ${activity.title ? `<a href="${escapeHtml(link)}">${escapeHtml(activity.title)}</a>` : ""}</p>
            <time>${activity.created_at ? escapeHtml(timeAgo(activity.created_at)) : "Recently"}</time>
        </article>
    `;
}

export function renderEmptyCard(title, message, action = null) {
    return `
        <div class="nv-empty-card">
            <div>
                <strong>${escapeHtml(title)}</strong>
                <span>${escapeHtml(message)}</span>
                ${action ? `<div class="nv-card-actions" style="justify-content:center"><a class="nv-card-button primary" href="${escapeHtml(action.href)}">${escapeHtml(action.label)}</a></div>` : ""}
            </div>
        </div>
    `;
}

export function renderSkeletonCards(count = 4) {
    return Array.from({ length: count }, () => `
        <div class="nv-skeleton-card" aria-hidden="true">
            <div class="nv-skeleton-media"></div>
            <div class="nv-skeleton-lines">
                <div class="nv-skeleton-line short"></div>
                <div class="nv-skeleton-line"></div>
                <div class="nv-skeleton-line"></div>
            </div>
        </div>
    `).join("");
}

export function bindCardInteractions(root = document) {
    root.querySelectorAll("[data-nv-warning-card]").forEach(card => {
        const overlay = card.querySelector("[data-nv-warning-reveal]");
        if (!overlay || overlay.dataset.bound === "true") return;
        overlay.dataset.bound = "true";
        overlay.addEventListener("click", async event => {
            event.preventDefault();
            event.stopPropagation();
            if (overlay.dataset.nvGuestAdult === "true") {
                const allowed = await showAdultGuestGate();
                if (!allowed) return;
            }
            // Balanced Mode reveal: make the preview visible and unlock normal
            // navigation for this rendered card after the viewer confirms it.
            card.classList.remove("warning-gated", "warning-hidden");
            card.classList.add("warning-revealed");
            overlay.setAttribute("aria-hidden", "true");
        });
    });

    root.querySelectorAll(".nv-credit-pill").forEach(enhanceCardCreditControl);
    window.NullverseCredit?.enhanceAll?.(root);

    root.querySelectorAll("[data-nv-card-href]").forEach(card => {
        if (card.dataset.nvCardBound === "true") return;
        card.dataset.nvCardBound = "true";

        const openCard = event => {
            if (card.classList.contains("warning-gated")) return;
            const target = event.target;
            if (target?.closest?.("a,button,input,select,textarea,label,[role='button'],[data-nv-gallery-warning-gate],.nv-credit-pill,.nv-universal-credit")) return;
            const href = card.dataset.nvCardHref;
            if (href) window.location.href = href;
        };

        card.addEventListener("click", openCard);
        card.addEventListener("keydown", event => {
            if (event.key !== "Enter" && event.key !== " ") return;
            if (event.target !== card || card.classList.contains("warning-gated")) return;
            event.preventDefault();
            const href = card.dataset.nvCardHref;
            if (href) window.location.href = href;
        });
    });
}

function normalizeCardCreditHref(value) {
    const href = String(value || "").trim();
    if (!href || href === "#") return "";
    try {
        const parsed = new URL(href, window.location.href);
        if (!/^https?:$/.test(parsed.protocol)) return "";
        return /^https?:\/\//i.test(href) ? parsed.href : href;
    } catch {
        return "";
    }
}

function enhanceCardCreditControl(control) {
    if (!control || control.dataset.nvCardCreditBound === "true") return;
    const href = normalizeCardCreditHref(control.dataset.creditHref || control.getAttribute("href") || "");
    if (href) control.dataset.creditHref = href;
    else delete control.dataset.creditHref;
    if (control.tagName === "A") {
        control.removeAttribute("href");
        control.setAttribute("role", "button");
        control.setAttribute("tabindex", "0");
    }
    control.dataset.nvCreditReady = "true";
    control.dataset.nvCardCreditBound = "true";

    let armedAt = 0;
    control.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        const now = Date.now();
        const link = control.dataset.creditHref || "";
        if (link && control.classList.contains("is-open") && now - armedAt < 2600) {
            control.classList.remove("is-open");
            if (/^https?:\/\//i.test(link)) window.open(link, "_blank", "noopener,noreferrer");
            else window.location.href = link;
            return;
        }
        rootCloseCardCredits(control);
        control.classList.add("is-open");
        armedAt = now;
    });
}

function rootCloseCardCredits(active) {
    document.querySelectorAll(".nv-credit-pill.is-open").forEach(control => {
        if (control !== active) control.classList.remove("is-open");
    });
}

function renderSafetyOverlay(safety) {
    const labels = [];
    if (["mature", "adult", "18+"].includes(String(safety.rating || "").toLowerCase())) labels.push(formatLabel(safety.rating));
    labels.push(...(safety.warnings || []).slice(0, 4).map(formatLabel));
    return `
        <span class="nv-safety-cover" data-nv-warning-reveal${safety?.ageRole === "guest" && safety?.adultOnly ? ' data-nv-guest-adult="true"' : ""}>
            <span>
                <strong>Content warning</strong>
                <span>${escapeHtml(labels.join(" · ") || "Sensitive content")}<br>Tap to reveal</span>
            </span>
        </span>
    `;
}

export function renderProjectImageCredit(item = {}) {
    return item.__kind === "gallery" ? buildGalleryImageCredit(item) : buildOverviewCredit(item);
}

function buildOverviewCredit(item) {
    return buildCompactCreditControl({
        type: item.overview_card_credit_type || item.cover_credit_type || "credit_needed",
        name: item.overview_card_credit_name || item.cover_credit_name || "",
        username: item.overview_card_credit_nullverse_username || item.cover_credit_nullverse_username || "",
        url: item.overview_card_credit_url || item.cover_credit_url || "",
        note: item.overview_card_credit_note || item.cover_credit_note || "",
        ownerUsername: item.username || item.owner_username || item.creator?.username || "",
        context: "Preview image"
    });
}

function buildGalleryImageCredit(item) {
    return buildCompactCreditControl({
        type: item.image_credit_type || "credit_needed",
        name: item.image_credit_name || "",
        username: item.image_credit_nullverse_username || "",
        url: item.image_credit_url || "",
        note: item.image_credit_note || "",
        ownerUsername: item.username || item.owner_username || item.creator_username || "",
        context: "Gallery image"
    });
}

function buildCompactCreditControl({ type, name, username, url, note, ownerUsername, context, extraClass = "" }) {
    const normalizedType = String(type || "credit_needed");
    let source = "No external credit needed";
    let href = "";

    if (normalizedType === "own_work") {
        source = `@${ownerUsername || "creator"}`;
        href = ownerUsername ? `profile.html?user=${encodeURIComponent(ownerUsername)}` : "";
    } else if (normalizedType === "nullverse_creator" && username) {
        source = `@${username}`;
        href = `profile.html?user=${encodeURIComponent(username)}`;
    } else if (normalizedType !== "no_credit_needed") {
        source = name || formatLabel(normalizedType);
        href = url || "";
    }

    const detail = normalizedType === "no_credit_needed" && !note
        ? "No external credit was marked as required for this image."
        : normalizedType === "credit_needed" && !note
            ? "This image still needs attribution."
            : (note || "");
    const actionHint = href ? `<span class="nv-credit-action-hint">Tap/click again to open source</span>` : "";
    return `<button type="button" class="nv-credit-pill nv-universal-credit${extraClass ? ` ${escapeHtml(extraClass)}` : ""}" data-nv-credit-ready="true" data-credit-href="${escapeHtml(href)}" data-credit-label="${escapeHtml(`${context} credit: ${source}`)}" aria-label="View ${escapeHtml(context)} credit"><span class="nv-credit-tooltip"><strong>${escapeHtml(context)} credit</strong><br>Source: ${escapeHtml(source)}${detail ? `<br><br>${escapeHtml(detail)}` : ""}${actionHint}</span></button>`;
}


function normalizeBooleanFlag(value) {
    if (typeof value === "boolean") return value;
    if (typeof value === "number") return value === 1;
    const clean = String(value ?? "").trim().toLowerCase();
    return ["true", "1", "yes", "locked", "private", "closed"].includes(clean);
}

function splitTags(...values) {
    return [...new Set(values
        .flatMap(value => String(value || "").split(","))
        .map(value => value.trim())
        .filter(Boolean))];
}

function isHiddenModeration(item) {
    const status = String(item.moderation_status || "visible").toLowerCase();
    return ["hidden", "removed", "rejected", "suspended", "banned"].includes(status);
}

function activityLabel(activity) {
    const type = String(activity.activity_type || "updated");
    const labels = {
        world_published: "published",
        literature_published: "published",
        comic_published: "published",
        manga_published: "published",
        content_updated: "updated",
        literature_chapter_published: "published a new chapter in",
        comic_chapter_published: "published a new chapter in",
        gallery_item_published: "added new artwork"
    };
    return labels[type] || "updated";
}

export function formatCompactNumber(value) {
    const number = Number(value || 0);
    return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(number);
}

export function timeAgo(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Recently";
    const seconds = Math.round((date.getTime() - Date.now()) / 1000);
    const ranges = [
        [60, "second"],
        [60, "minute"],
        [24, "hour"],
        [7, "day"],
        [4.345, "week"],
        [12, "month"],
        [Number.POSITIVE_INFINITY, "year"]
    ];
    let amount = seconds;
    for (const [limit, unit] of ranges) {
        if (Math.abs(amount) < limit) {
            return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(Math.round(amount), unit);
        }
        amount /= limit;
    }
    return "Recently";
}

export function formatLabel(value) {
    return String(value || "")
        .replaceAll("_", " ")
        .replace(/\b\w/g, letter => letter.toUpperCase());
}

export function escapeHtml(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}

function escapeCssUrl(value) {
    return String(value || "").replace(/["'\\()]/g, "\\$&");
}
