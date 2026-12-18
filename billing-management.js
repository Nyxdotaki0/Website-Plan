// Read-only customer and administrator subscription activity. No checkout or cancellation calls.
import { supabase } from './supabaseClient.js?v=20261209-aegis12';
const plans = {premium_monthly:'Premium · Monthly',premium_annual:'Premium · Annual'};
const states = {pending:'Pending',active:'Active',past_due:'Payment issue',canceled:'Canceled',expired:'Expired',refunded:'Refunded',disputed:'Disputed'};
const kinds = {purchase:'Purchase',renewal:'Renewal',decline:'Payment declined',cancel:'Cancellation',expire:'Expiration',refund:'Refund',dispute:'Dispute',reactivate:'Reactivation',reconcile:'Reconciliation'};
const fmtDate = value => {const d = new Date(value);return value && Number.isFinite(+d) ? d.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}) : '—';};
const fmtPrice = (value,currency) => currency === 'USD' && Number.isInteger(value) ? new Intl.NumberFormat(undefined,{style:'currency',currency:'USD'}).format(value/100) : '—';
const label = (list,key) => Object.hasOwn(list,key) ? list[key] : 'Unknown';
function element(tag,text,cls) {const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function line(root,key,value) {const row=element('div',undefined,'nv-bm-line');row.append(element('span',key),element('strong',value));root.append(row);}
function renderSubscriptions(root,rows,admin=false) {
  root.replaceChildren();
  if (!rows.length) {root.append(element('p','No subscription records found.','nv-bm-empty'));return;}
  for (const s of rows) {
    const card=element('article',undefined,'nv-bm-record');
    const head=element('div',undefined,'nv-bm-record-head');
    head.append(element('strong',label(plans,s.plan_id)),element('span',label(states,s.status),'nv-bm-pill'));
    card.append(head);
    if(s.unapproved_provider)card.append(element('p','Test or unapproved provider record · no live paid entitlement','nv-bm-warning'));
    if(admin){line(card,'Account',s.user_id||'Deleted account');line(card,'Provider',s.provider||'Unknown');}
    line(card,'Original checkout price',fmtPrice(s.checkout_price_minor,s.currency));
    line(card,'Paid-through date (recorded)',fmtDate(s.paid_through));
    line(card,'Automatic renewal (recorded)',s.auto_renews?'On':'Off');
    line(card,'Last update',fmtDate(s.updated_at));
    root.append(card);
  }
}
function renderEvents(root,rows) {
  root.replaceChildren();
  if (!rows.length) {root.append(element('p','No subscription activity recorded.','nv-bm-empty'));return;}
  for(const event of rows) {
    const el=element('div',undefined,'nv-bm-event');
    const content=element('div');content.append(element('strong',label(kinds,event.event_kind)),element('small',`${label(plans,event.plan_id)}${event.unapproved_provider?' · Test/unapproved':''}`));
    const time=element('div',undefined,'nv-bm-event-time');time.append(element('span',fmtDate(event.recorded_at)),element('small',event.processing_outcome ? String(event.processing_outcome).replaceAll('_',' ') : 'Recorded'));
    el.append(content,time);root.append(el);
  }
}
function valid(data) {return data && data.paymentsEnabled===false && data.cancellationEnabled===false && Array.isArray(data.subscriptions) && Array.isArray(data.events);}
function setup(root,admin) {
  if(root.dataset.bound==='true')return;
  root.dataset.bound='true';let busy=false;let generation=0;let sessionUser;
  const form=root.querySelector('form'), status=root.querySelector('[data-bm-status]');
  const subs=root.querySelector('[data-bm-subscriptions]'),events=root.querySelector('[data-bm-events]'), summary=root.querySelector('[data-bm-summary]');
  const results=root.querySelector('[data-bm-results]');
  const closeout=element('section',undefined,'nv-bm-summary');
  closeout.hidden=true;results.prepend(closeout);
  supabase.auth.onAuthStateChange((event,session)=>{
    const next=session?.user?.id||null;
    if(event==='SIGNED_OUT'||(sessionUser!==undefined && next!==sessionUser)){generation++;results.hidden=true;subs.replaceChildren();events.replaceChildren();summary?.replaceChildren();closeout.replaceChildren();closeout.hidden=true;status.textContent='Session changed. Reload membership details.';}
    sessionUser=next;
  });
  async function load(event) {
    if(event)event.preventDefault();
    if(busy)return;
    busy=true;const requestGeneration=generation;form.querySelectorAll('button').forEach(b=>b.disabled=true);results.hidden=true;closeout.hidden=true;closeout.replaceChildren();status.textContent='Loading billing records…';
    try {
      if(admin){
        const {requireStaffVerification}=await import('./staff-verification.js?v=20261210-launch1');
        if(!(await requireStaffVerification())){status.textContent='Staff verification is required.';return;}
      }
      const uid=admin ? form.elements.account.value.trim() : '';
      if(uid&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uid)){status.textContent='Enter an exact account UUID or leave the field blank.';return;}
      const request=admin?supabase.rpc('nv_billing_admin_overview',{p_user_id:uid||null}):supabase.rpc('nv_billing_my_overview');
      const {data,error}=await request.abortSignal(AbortSignal.timeout(15000));
      if(requestGeneration!==generation)return;
      if(error||!valid(data)){status.textContent=admin?'Billing records unavailable. Check staff verification and staging setup.':'Billing preview is not connected to this database or could not be loaded.';return;}
      if(summary){
        summary.replaceChildren();
        line(summary,'Current access',data.premiumActive===true?'Premium':'Basic');
        if(data.manualActive===true)line(summary,'Independent Premium grant',data.manualIndefinite===true?'Indefinite':fmtDate(data.manualUntil));
        line(summary,'Online payments','Not available');
      }
      renderSubscriptions(subs,data.subscriptions,admin);renderEvents(events,data.events);
      // Optional v1.9 read model. Do not break v1.3 views when this migration is absent.
      if(!admin||uid){
        try{
          const q=admin?supabase.rpc('nv_billing_admin_closeout_status',{p_user_id:uid}):supabase.rpc('nv_billing_my_closeout_status');
          const {data:c,error:ce}=await q.abortSignal(AbortSignal.timeout(7000));
          if(requestGeneration!==generation)return;
          if(!ce&&typeof c?.safeToDelete==='boolean'&&Number.isSafeInteger(c.openCheckouts)&&Number.isSafeInteger(c.unresolvedSubscriptions)){
            closeout.append(element('h3','Billing closeout'));
            line(closeout,'Billing status',c.safeToDelete?'No unresolved local billing records':'Review required');
            line(closeout,'Open checkout records',String(c.openCheckouts));
            line(closeout,'Unresolved subscriptions',String(c.unresolvedSubscriptions));
            closeout.append(element('p','Read-only local check. It does not cancel a provider subscription or authorize account deletion.','nv-bm-status'));
            closeout.hidden=false;
          }
        }catch{}
      }
      if(requestGeneration!==generation)return;
      status.textContent='Loaded latest records. No live payments are enabled.';results.hidden=false;
    } catch {status.textContent='Billing records could not be loaded. Try again.';}
    finally{busy=false;form.querySelectorAll('button').forEach(b=>b.disabled=false);}
  }
  form.addEventListener('submit',load);
  return load;
}
export function mountCustomerBilling(){const root=document.querySelector('[data-bm-customer]');if(root)setup(root,false);}
export function mountAdminBilling(){const root=document.querySelector('[data-bm-admin]');if(root)setup(root,true);}
