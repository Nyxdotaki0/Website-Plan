import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import vm from 'node:vm';
import {planPreview,bindPlanPreview,PREVIEW_PLANS} from '../premium-billing.js';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const html=read('premium.html'),css=read('premium.css'),js=read('premium-billing.js'),shell=read('nullverse-shell.js'),shellCSS=read('nullverse-shell.css');
test('planned monthly and annual prices and savings are display-only',()=>{
  assert.deepEqual(planPreview('monthly'),{price:'$9.99',interval:'/ month',description:'Planned price: $9.99 billed monthly.'});
  assert.deepEqual(planPreview('annual'),{price:'$99.99',interval:'/ year',description:'Planned price: $99.99 billed yearly. Save $19.89 compared with 12 monthly payments.'});
  for(const name of ['constructor','__proto__','bogus',null])assert.equal(planPreview(name),null);
  assert.ok(Object.isFrozen(PREVIEW_PLANS));assert.ok(Object.isFrozen(PREVIEW_PLANS.annual));
});
test('plan toggle updates both price and accessibility state without touching disabled checkout',()=>{
  const elements=Object.fromEntries(['nv-plan-price','nv-plan-interval','nv-plan-description'].map(id=>[id,{textContent:''}]));
  const buttons=['monthly','annual'].map(cycle=>({dataset:{billingCycle:cycle},attrs:{},listeners:{},setAttribute(k,v){this.attrs[k]=v;},addEventListener(k,v){this.listeners[k]=v;}}));
  const checkout={disabled:true};elements['nv-checkout-button']=checkout;
  bindPlanPreview({getElementById:id=>elements[id],querySelectorAll:()=>buttons});
  assert.equal(elements['nv-plan-price'].textContent,'$9.99');assert.equal(buttons[0].attrs['aria-pressed'],'true');
  buttons[1].listeners.click();
  assert.equal(elements['nv-plan-price'].textContent,'$99.99');assert.equal(elements['nv-plan-interval'].textContent,'/ year');assert.equal(buttons[0].attrs['aria-pressed'],'false');assert.equal(buttons[1].attrs['aria-pressed'],'true');
  buttons[0].listeners.click();assert.equal(elements['nv-plan-price'].textContent,'$9.99');assert.equal(checkout.disabled,true);
});
test('purchase preview is inert: no payment submit, provider link, checkout API or staging links',()=>{
  assert.match(html,/<button id="nv-checkout-button"[^>]*type="button"[^>]*disabled>Checkout coming soon<\/button>/);
  assert.doesNotMatch(html,/<input\b|<form\b|billing-(?:lab|membership-lab|readiness-lab)\.html|service_role/);
  assert.doesNotMatch(js,/\.rpc\(|\.functions\.invoke\(|\.insert\(|\.update\(|\.upsert\(|\.delete\(|fetch\(|location\.href|\.disabled\s*=\s*false/);
  assert.match(js,/getPremiumEntitlement\(supabase,user\.id,\{force:true\}\)/);
  assert.match(js,/activeOnly:true/);assert.match(js,/betaOnlyUser:true/);
});
test('preview shares theme and legal ledger and retains return navigation without remote authentication',()=>{
  assert.match(html,/data-page="premium"/);assert.match(html,/class="nullverse-stars"/);assert.match(html,/href="theme\.css\?/);assert.match(html,/href="nullverse-shell\.css\?/);assert.match(html,/href="legal-trust\.css\?/);
  assert.match(html,/href="index\.html"[^>]*><span aria-hidden="true">←<\/span> Back to Nullverse/);
  assert.match(html,/id="nv-site-header"[\s\S]+href="index\.html"/);
  assert.match(js,/import \{ ensureLegalStyles, mountLegalFooter \} from '\.\/nullverse-legal-footer\.js/);
  assert.ok(js.indexOf('mountLegalFooter();')<js.indexOf("import('./supabaseClient.js"));
  assert.match(html,/src="nullverse-legal\.js\?/);
  assert.match(css,/background:var\(--page-bg\)/);assert.match(css,/background:var\(--panel-bg\)/);
  assert.match(css,/grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);assert.match(css,/@media\(max-width:760px\)[\s\S]+\.nv-billing-plans \{grid-template-columns:1fr\}/);
});
test('shared signed-in desktop and mobile account navigation render premium link without guest promotion',()=>{
  const functions=shell.slice(shell.indexOf('function buildHeader('),shell.indexOf('function setupShellInteractions('));
  const icons=shell.slice(shell.indexOf('const ICONS ='),shell.indexOf('function useSnapshotShellBadges('));
  const sandbox=vm.createContext({});
  vm.runInContext(icons+'\nconst DEFAULT_AVATAR="avatar.png";function escapeHtml(v){return String(v)}\n'+functions+'\nthis.header=buildHeader;this.mobile=buildMobileNavigation;',sandbox);
  const base={page:'premium',user:{id:'test'},profile:{username:'creator'},guestMode:'default',guestBrandHref:'index.html',guestLoginHref:'login.html',isGuest:false,isArchitectGuestPreview:false};
  const head=sandbox.header(base);
  assert.match(head,/class="nv-nav-link nv-premium-nav-link active" href="premium\.html" aria-current="page">Premium<\/a>/);
  assert.match(head,/href="premium\.html"[^>]*>[\s\S]*?<span>Premium Membership<\/span>/);
  assert.doesNotMatch(sandbox.header({...base,user:null,profile:null,isGuest:true}),/href="premium\.html"/);
  assert.doesNotMatch(sandbox.header({...base,user:null,profile:null,guestMode:'restricted'}),/href="premium\.html"/);
  assert.equal((sandbox.mobile(base).match(/class="nv-mobile-nav-item/g)||[]).length,5);
  assert.match(shellCSS,/@media \(max-width: 1220px\)[\s\S]+\.nv-site-header \.nv-primary-nav \.nv-premium-nav-link \{ display:none !important; \}/);
});
test('account settings and dashboard have real links; referenced page assets exist',()=>{
  assert.match(read('account-settings.html'),/<a href="premium\.html" class="button">Explore Premium<\/a>/);
  assert.match(read('dashboard.html'),/<a class="dashboard-button" href="premium\.html">Explore Premium<\/a>/);
  for(const m of html.matchAll(/(?:href|src)="([^"#?]+)(?:[?#][^"]*)?"/g)){
    assert.ok(existsSync(new URL('../'+m[1],import.meta.url)),m[1]);
  }
});
