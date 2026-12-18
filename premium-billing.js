import { ensureLegalStyles, mountLegalFooter } from './nullverse-legal-footer.js?v=20261215-safety1';

// Display-only proposed pricing. No browser input is a source of payment authority.
export const PREVIEW_PLANS = Object.freeze({
  monthly: Object.freeze({ amountMinor: 999, interval: 'month' }),
  annual: Object.freeze({ amountMinor: 9999, interval: 'year' })
});
const money = cents => new Intl.NumberFormat('en-US', { style:'currency',currency:'USD' }).format(cents/100);
export function planPreview(cycle) {
  if (!Object.hasOwn(PREVIEW_PLANS, cycle)) return null;
  const plan = PREVIEW_PLANS[cycle];
  return { price: money(plan.amountMinor), interval: `/ ${plan.interval}`, description: cycle === 'annual'
    ? `Planned price: ${money(plan.amountMinor)} billed yearly. Save ${money(PREVIEW_PLANS.monthly.amountMinor*12-plan.amountMinor)} compared with 12 monthly payments.`
    : `Planned price: ${money(plan.amountMinor)} billed monthly.` };
}
export function bindPlanPreview(root=document) {
  const price=root.getElementById('nv-plan-price'), interval=root.getElementById('nv-plan-interval');
  const description=root.getElementById('nv-plan-description');
  const options=[...root.querySelectorAll('[data-billing-cycle]')];
  function show(cycle) {
    const info=planPreview(cycle);if(!info)return;
    price.textContent=info.price;interval.textContent=info.interval;description.textContent=info.description;
    options.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.billingCycle===cycle)));
  }
  options.forEach(b=>b.addEventListener('click',()=>show(b.dataset.billingCycle)));
  show('monthly');
}
// The legal ledger and price toggle must not depend on loading the remote auth SDK.
export function startPremiumPreview(root=document) {
  bindPlanPreview(root);
  ensureLegalStyles();
  mountLegalFooter(); // Idempotent with the separate existing legal and policy gate.
  const status=root.getElementById('nv-membership-status'),detail=root.getElementById('nv-billing-detail');
  const link=root.getElementById('nv-membership-account-link'),basic=root.getElementById('nv-basic-return');
  let generation=0,activeUser=null;
  function showGuest(){
    activeUser=null;generation++;
    status.textContent='Sign in to view your membership.';
    detail.textContent='Existing Premium access is unaffected.';
    link.href='login.html?return=premium.html';link.textContent='Sign in';
    basic.href='index.html';basic.textContent='Continue to Nullverse';
  }
  function unavailable(){status.textContent='Membership could not be verified.';detail.textContent='Checkout remains unavailable.';}
  async function loadMembership(user,supabase,getPremiumEntitlement){
    const attempt=++generation;activeUser=user.id;
    link.href='account-settings.html#membership';link.textContent='Account settings';
    basic.href='dashboard.html';basic.textContent='Continue to dashboard';
    status.textContent='Checking your membership…';
    detail.textContent='Checking existing access only.';
    try{
      const entitlement=await getPremiumEntitlement(supabase,user.id,{force:true});
      if(attempt!==generation)return;
      status.textContent=!entitlement.available?'Membership could not be verified.':entitlement.isPremium?'Premium access active':'Basic membership';
      detail.textContent=entitlement.isPremium?'Your existing Premium access does not require a new purchase.':'Paid memberships are not available yet.';
    }catch{if(attempt===generation)unavailable();}
  }
  const timeout=setTimeout(()=>{if(status.textContent.startsWith('Checking'))unavailable();},15000);
  // Existing beta/guest/moderation guards remain in the shared shell. No checkout RPC,
  // external payment URL, input collection, entitlement writes, or enable operation.
  void (async()=>{
    try{
      const [{supabase},{getPremiumEntitlement},{initNullverseShell}]=await Promise.all([
        import('./supabaseClient.js?v=20261209-aegis12'),
        import('./premiumAccess.js?v=2'),
        import('./nullverse-shell.js?v=20261210-launch1')
      ]);
      const {user}=await initNullverseShell({page:'premium',betaOnlyUser:true,activeOnly:true,guestMode:'restricted',guestLoginHref:'login.html?return=premium.html'});
      supabase.auth.onAuthStateChange((event,session)=>{
        if(event==='SIGNED_OUT'||(activeUser&&session?.user?.id!==activeUser))showGuest();
      });
      if(user)await loadMembership(user,supabase,getPremiumEntitlement);else showGuest();
    }catch{unavailable();}
    finally{clearTimeout(timeout);}
  })();
}
if(typeof document!=='undefined')startPremiumPreview();
