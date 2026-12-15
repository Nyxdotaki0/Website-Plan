// Server-only provider boundary. This release has NO active payment adapter.
export const BILLING_ENABLED = false;
export const PLAN_IDS = Object.freeze(['premium_monthly', 'premium_annual']);
export const STATUSES = Object.freeze(['pending','active','past_due','canceled','expired','refunded','disputed']);
const EVENT_KINDS = Object.freeze(['purchase','renewal','decline','cancel','expire','refund','dispute','reactivate','reconcile']);
const providerPattern = /^[a-z][a-z0-9_-]{1,49}$/;
const validId = v => typeof v === 'string' && v.length>0 && v.length<=256 && v.trim()===v && !/[\u0000-\u001f\u007f]/.test(v);
const isIso = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v) && Number.isFinite(Date.parse(v));
/**
 * A normalized snapshot is NOT evidence of payment. Call only after a provider adapter
 * independently verifies authenticity, account binding, price, currency, environment,
 * transaction and authoritative subscription state. Never call this on raw browser input.
 */
export function validateSnapshot(value) {
  if (!value || typeof value !== 'object' || !providerPattern.test(value.provider || '') ||
      !validId(value.eventId) || !validId(value.subscriptionId) || !validId(value.checkoutId) ||
      !PLAN_IDS.includes(value.planId) || !EVENT_KINDS.includes(value.kind) || !STATUSES.includes(value.status) ||
      !Number.isSafeInteger(value.revision) || value.revision<1 || typeof value.autoRenews !== 'boolean' ||
      !(value.paidThrough === null || isIso(value.paidThrough))) throw new Error('Invalid normalized billing snapshot');
  if (['active','canceled','past_due'].includes(value.status) && value.paidThrough===null) throw new Error('Paid period must be explicit');
  if (['canceled','expired','refunded','disputed'].includes(value.status) && value.autoRenews) throw new Error('Terminal or canceled state cannot auto-renew');
  // Return an allowlisted object, never raw provider metadata or payment credentials.
  const {provider,eventId,subscriptionId,checkoutId,planId,kind,status,revision,autoRenews,paidThrough} = value;
  return Object.freeze({provider,eventId,subscriptionId,checkoutId,planId,kind,status,revision,autoRenews,paidThrough});
}
/** Candidate paid access only; not wired into the actual entitlement system. */
export function hasPaidAccess(snapshot, now = Date.now()) {
  return !!snapshot && ['active','canceled','past_due'].includes(snapshot.status) &&
    isIso(snapshot.paidThrough) && Date.parse(snapshot.paidThrough)>now;
}
/** Pure reducer for future transactional storage. Replays and stale revisions are ignored.
 * The future persistence layer MUST enforce unique event IDs and revisions atomically.
 */
export function compareSnapshot(current, incoming) {
  const next = validateSnapshot(incoming);
  if (!current) return { outcome:'new', snapshot:next };
  const previous = validateSnapshot(current);
  for (const key of ['provider','subscriptionId','checkoutId','planId']) {
    if (previous[key] !== next[key]) throw new Error('Subscription identity mismatch');
  }
  if (previous.eventId === next.eventId) {
    if (JSON.stringify(previous) !== JSON.stringify(next)) throw new Error('Conflicting event replay');
    return {outcome:'duplicate',snapshot:previous};
  }
  if (next.revision<previous.revision) return {outcome:'stale',snapshot:previous};
  if (next.revision===previous.revision) {
    for (const key of ['status','autoRenews','paidThrough']) if (previous[key]!==next[key]) throw new Error('Conflicting provider revision');
    return {outcome:'unchanged',snapshot:previous};
  }
  return {outcome:'updated',snapshot:next};
}
// Registry intentionally empty. Merely setting an environment variable cannot turn on checkout.
const adapters = Object.freeze(Object.create(null));
export function getPaymentAdapter(provider) {
  if (!BILLING_ENABLED || !Object.hasOwn(adapters,provider)) throw new Error('Payments are disabled');
  return adapters[provider];
}
