import { supabase } from './supabaseClient.js?v=20261209-aegis12';
import { getPremiumEntitlement } from './premiumAccess.js?v=2';
import { initNullverseShell } from './nullverse-shell.js?v=20261210-launch1';

// Display-only proposed pricing. No browser input is a source of payment authority.
export const PREVIEW_PLANS = Object.freeze({
  monthly: Object.freeze({ amountMinor: 999, interval: 'month' }),
  annual: Object.freeze({ amountMinor: 9999, interval: 'year' })
});
const money = cents => new Intl.NumberFormat('en-US', { style:'currency',currency:'USD' }).format(cents/100);
const status = document.getElementById('nv-membership-status');
const detail = document.getElementById('nv-billing-detail');
const link = document.getElementById('nv-membership-account-link');
function showPlan(cycle) {
  const plan = PREVIEW_PLANS[cycle];
  if (!plan) return;
  document.getElementById('nv-plan-price').textContent = money(plan.amountMinor);
  document.getElementById('nv-plan-interval').textContent = `/ ${plan.interval}`;
  document.getElementById('nv-plan-description').textContent = cycle === 'annual'
    ? `Planned price: ${money(plan.amountMinor)} billed yearly. Save ${money(PREVIEW_PLANS.monthly.amountMinor*12-plan.amountMinor)} compared with 12 monthly payments.`
    : `Planned price: ${money(plan.amountMinor)} billed monthly.`;
  document.querySelectorAll('[data-billing-cycle]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.billingCycle === cycle)));
}
document.querySelectorAll('[data-billing-cycle]').forEach(b => b.addEventListener('click', () => showPlan(b.dataset.billingCycle)));
async function showMembership({user} = {}) {
  if (!user) {
    status.textContent = 'Sign in to see your existing membership.';
    link.href = 'login.html?return=premium.html'; link.textContent = 'Sign in'; return;
  }
  status.textContent = 'Checking your membership…';
  const entitlement = await getPremiumEntitlement(supabase, user.id, {force:true});
  status.textContent = !entitlement.available ? 'Membership could not be verified.' : entitlement.isPremium ? 'Premium access is active.' : 'Basic membership';
  // No payment claims are made based on an existing entitlement.
  detail.textContent = 'Paid subscription management is not available yet.';
}
// The existing shell handles guest mode, beta access and moderated accounts.
void initNullverseShell({page:'premium',betaOnlyUser:true,activeOnly:true,guestLoginHref:'login.html?return=premium.html'}).then(showMembership).catch(() => { status.textContent = 'Membership could not be verified.'; });
// If the shell fails or the backend cannot be reached, never imply a paid plan exists.
setTimeout(() => { if (status.textContent.startsWith('Checking')) status.textContent = 'Membership could not be verified. Try again later.'; }, 15000);
