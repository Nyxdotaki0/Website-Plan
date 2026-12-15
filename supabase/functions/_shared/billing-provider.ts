/** Implement separately for each approved merchant provider. Not a universal API. */
export type Plan = { id: 'premium_monthly'|'premium_annual'; amountMinor: number; currency: 'USD'; interval: 'month'|'year' };
export type Checkout = { id: string; userId: string; plan: Plan; expiresAt: string };
export type VerifiedSnapshot = {
  provider: string; eventId: string; subscriptionId: string; checkoutId: string;
  planId: Plan['id']; kind: 'purchase'|'renewal'|'decline'|'cancel'|'expire'|'refund'|'dispute'|'reactivate'|'reconcile';
  status: 'pending'|'active'|'past_due'|'canceled'|'expired'|'refunded'|'disputed';
  revision: number; paidThrough: string|null; autoRenews: boolean;
};
export interface BillingProvider {
  readonly id: string;
  // Use provider-side configured pricing and hosted checkout; do not accept arbitrary return URLs.
  createCheckout(session: Checkout): Promise<{providerCheckoutId:string; redirectUrl:string}>;
  // Must authenticate raw request per vendor docs and reconcile against authoritative provider API.
  verifyAndNormalizeWebhook(request: Request): Promise<VerifiedSnapshot|null>;
  // Must return authoritative state, not fabricate paid-through dates or revisions.
  reconcileSubscription(providerSubscriptionId:string): Promise<VerifiedSnapshot>;
  cancelRenewal(providerSubscriptionId:string, idempotencyKey:string): Promise<void>;
  // Optional hosted management UI; must be short-lived and tied to the verified account.
  createManagementUrl?(providerSubscriptionId:string): Promise<string>;
}
