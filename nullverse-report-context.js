// Report snapshots are reporter-supplied evidence, not authoritative message records.
export const CHAT_CONTEXT_MARKER = '\n\n[Nullverse chat context v1]\n';
export const CHAT_CONTEXT_LIMIT = 12;
const clip = (v, n) => String(v ?? '').slice(0, n);
export function buildChatReportContext(messages, target, reporterId, otherLabel) {
    const rows = Array.from(messages);
    const index = rows.findIndex(row => String(row.id) === String(target.id));
    const previous = index < 0 ? [] : rows.slice(Math.max(0, index - CHAT_CONTEXT_LIMIT), index);
    return { version: 1, entries: previous.map(row => ({
        author: String(row.sender_id) === String(reporterId) ? 'Reporter' : clip(otherLabel || 'Other participant', 100),
        at: clip(row.created_at, 40),
        text: row.deleted_at ? '[Deleted message]' : clip(row.body || (row.image_url ? '[Image attachment]' : '[Empty message]'), 600),
        attachment: !row.deleted_at && Boolean(row.image_url),
        truncated: !row.deleted_at && String(row.body || '').length > 600
    })) };
}
export function packChatReportDetails(messageId, details, context) {
    return `Message ID: ${messageId}\n\n${String(details || '').trim()}${CHAT_CONTEXT_MARKER}${JSON.stringify(context)}`;
}
export function splitChatReportDetails(details) {
    const raw = String(details || '');
    const offset = raw.lastIndexOf(CHAT_CONTEXT_MARKER);
    if (offset < 0) return { details: raw, entries: null };
    try {
        const payload = JSON.parse(raw.slice(offset + CHAT_CONTEXT_MARKER.length));
        if (payload.version !== 1 || !Array.isArray(payload.entries)) throw new Error('Unknown transcript format');
        return { details: raw.slice(0, offset), entries: payload.entries.slice(-CHAT_CONTEXT_LIMIT).map(row => ({
            author: clip(row?.author, 100), at: clip(row?.at, 40), text: clip(row?.text, 600), attachment: row?.attachment === true, truncated: row?.truncated === true
        })) };
    } catch { return { details: raw, entries: null }; }
}
