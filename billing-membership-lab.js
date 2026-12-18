import {createLabClient,planLabel,formatMoney,formatDate} from './billing-lab-core.js?v=15';
const $=id=>document.getElementById(id);
const client=createLabClient(fetch,'policy');
let model=null,busy=false,pending=null;
const statuses={active:'Active',past_due:'Payment issue',canceled:'Canceled',expired:'Expired',refunded:'Refunded',confirmed:'Confirmed',abandoned:'Abandoned',pending:'Pending'};
const words={purchase:'Purchase',renewal:'Renewal',decline:'Failed renewal',cancel:'Cancel renewal',reactivate:'Resume renewal',expire:'Expiration',refund:'Refund',start_checkout:'Start checkout',confirm_checkout:'Confirm checkout',abandon_checkout:'Abandon checkout',advance_checkout_expiry:'Advance to checkout expiry',schedule_switch:'Schedule plan change',clear_switch:'Remove scheduled change',resume:'Resume renewal',fail_renewal:'Failed renewal',renew_due:'Renew at boundary',advance_to_due:'Advance to renewal date'};
const label=(list,key)=>Object.hasOwn(list,key)?list[key]:String(key||'Unknown');
function n(tag,txt,cls){const e=document.createElement(tag);if(txt!==undefined)e.textContent=txt;if(cls)e.className=cls;return e;}
function status(txt,error=false){$('policy-status').textContent=txt;$('policy-status').classList.toggle('error',error);}
function updateButtons(){
  document.querySelectorAll('button').forEach(b=>{b.disabled=busy||b.dataset.unavailable==='true'||!!pending&&b.dataset.command==='true';});
  $('policy-retry-area').hidden=!pending;
}
function empty(root,txt){root.replaceChildren(n('p',txt,'empty'));}
function action(txt,a,plan,id,enabled=true,primary=false){
  const b=n('button',txt,primary?'primary':undefined);b.type='button';b.dataset.command='true';b.dataset.unavailable=String(!enabled);
  b.addEventListener('click',()=>void start(a,plan,id));return b;
}
function details(root,pairs){const d=n('div',undefined,'lab-detail');for(const [k,v] of pairs){const c=n('div');c.append(n('span',k),n('strong',v));d.append(c);}root.append(d);}
function history(root,items,renderRow,emptyText){root.replaceChildren();if(!items.length){empty(root,emptyText);return;}for(const item of items)root.append(renderRow(item));}
function record(title,sub,tag){const item=n('div',undefined,'lab-record');const head=n('div',undefined,'record-head');head.append(n('h4',title),n('span',tag,'pill'));item.append(head,n('p',sub,'policy-small'));return item;}
function render(){
  const c=model.current,q=model.pendingCheckout,clock=Date.parse(model.virtualNow),paid=c?Date.parse(c.paid_through):0;
  const due=!!c&&paid<=clock, renewable=!!c&&c.auto_renews===true&&['active','past_due'].includes(c.status);
  const currentRoot=$('policy-current');currentRoot.replaceChildren();
  $('policy-access').textContent=c?.sandbox_access===true?'Active in lab':'Basic in lab';
  $('policy-clock').textContent=formatDate(model.virtualNow);
  if(!c)empty(currentRoot,'No current membership. Start a checkout below.');
  else{
    const card=record(planLabel(c.plan_id),due?'Paid period ended. Renewal or expiration must be resolved.':c.status==='canceled'?'Renewal is off; access continues through the paid period.':'This is the only current membership.',label(statuses,c.status));
    details(card,[['Paid through (simulated)',formatDate(c.paid_through)],['Original checkout price',formatMoney(c.amount_minor,c.currency)],['Automatic renewal',c.auto_renews?'On':'Off'],['Scheduled plan',c.scheduled_plan_id?planLabel(c.scheduled_plan_id):'None']]);
    if(c.scheduled_plan_id)card.append(n('p','Next successful renewal will start '+planLabel(c.scheduled_plan_id)+'.','lab-notice'));
    const b=n('div',undefined,'policy-action-row');
    if(renewable){
      b.append(action('Advance to renewal date','advance_to_due',null,c.id,!due),action('Simulate successful renewal','renew_due',null,c.id,due,true),action('Fail renewal','fail_renewal',null,c.id,c.status==='active'),action('Cancel renewal','cancel',null,c.id));
      if(c.scheduled_plan_id)b.append(action('Remove plan change','clear_switch',null,c.id));
    }else if(c.status==='canceled'){
      b.append(action(due?'Finalize expiration':'Advance to expiration','advance_to_due',null,c.id),action('Resume renewal','resume',null,c.id,!due));
    }
    b.append(action('Full simulated refund','refund',null,c.id));
    card.append(b);currentRoot.append(card);
  }
  const checkout=$('policy-checkout');checkout.replaceChildren();
  if(q){
    const card=record(planLabel(q.plan_id),'This checkout is reserved. Refresh or sign out and return to resume it.','Pending');
    details(card,[['Simulated price',formatMoney(q.amount_minor,q.currency)],['Simulated checkout deadline',formatDate(q.virtual_expires_at)],['Real checkout deadline',formatDate(q.real_expires_at)]]);
    const b=n('div',undefined,'policy-action-row');
    b.append(action('Confirm simulated payment','confirm_checkout',null,q.checkout_id,true,true),action('Abandon checkout','abandon_checkout',null,q.checkout_id),action('Simulate checkout timeout','advance_checkout_expiry',null,q.checkout_id));card.append(b);checkout.append(card);
  }else empty(checkout,'No pending checkout.');
  const plans=$('policy-plans');plans.replaceChildren();
  const canStart=!q&&(!c||(c.status==='canceled'&&due));
  for(const p of model.plans){
    const card=n('article',undefined,'plan');card.append(n('h4',planLabel(p.id)),n('strong',formatMoney(p.amount_minor,p.currency)),n('small',p.interval==='year'?'Per year · simulated':'Per month · simulated'));
    if(canStart)card.append(action('Start checkout','start_checkout',p.id,null,true,true));
    else if(c&&renewable&&!due&&c.plan_id!==p.id)card.append(action(c.scheduled_plan_id===p.id?'Change scheduled':'Schedule switch at renewal','schedule_switch',p.id,c.id,c.scheduled_plan_id!==p.id));
    else card.append(action(q?'Checkout pending':c?.plan_id===p.id?'Current plan':'Membership already reserved','start_checkout',p.id,null,false));
    plans.append(card);
  }
  history($('policy-history'),model.subscriptions,s=>record(planLabel(s.plan_id),'Ended '+formatDate(s.ended_at_virtual)+' · '+formatMoney(s.amount_minor,s.currency),label(statuses,s.status)),'No previous memberships.');
  history($('policy-checkout-history'),model.checkoutHistory,q=>record(planLabel(q.plan_id),formatDate(q.created_at)+' · '+formatMoney(q.amount_minor,q.currency),label(statuses,q.status)),'No previous checkouts.');
  history($('policy-events'),model.events,e=>record(label(words,e.event_kind),planLabel(e.plan_id)+' · '+formatDate(e.recorded_at),e.processing_outcome||'Recorded'),'No events yet.');
  history($('policy-commands'),model.commands,j=>record(label(words,j.action),(j.requested_plan?planLabel(j.requested_plan)+' · ':'')+formatDate(j.created_at),'Recorded'),'No commands yet.');
  updateButtons();
}
async function refresh(){model=await client.overview();render();}
async function run(task){if(busy)return;busy=true;updateButtons();try{await task();}finally{busy=false;updateButtons();}}
async function execute(command){await run(async()=>{
  status('Processing simulation…');
  try{const v=await client.action(command);pending=null;try{await refresh();status(v.outcome==='duplicate'?'Previous operation confirmed. No duplicate effect.':'Simulation recorded. Real Premium remains unchanged.');}catch{status('Operation confirmed. Refresh to view the latest records.',true);}}
  catch(e){if(!e.uncertain)pending=null;status(e.message,true);if(!pending){try{await refresh();}catch{}}}
});}
async function start(a,plan,id){if(busy||pending)return;pending={p_request_id:crypto.randomUUID(),p_action:a,p_plan_id:plan,p_expected_id:id};await execute(pending);}
$('policy-login').addEventListener('submit',e=>{e.preventDefault();void run(async()=>{
  const key=$('policy-key').value,password=$('policy-password').value;$('policy-key').value='';$('policy-password').value='';
  status('Connecting to staging…');try{model=await client.signIn(key,password);$('login-area').hidden=true;$('policy-workspace').hidden=false;render();status('Staging connected.');}catch(e){status(e.message,true);}
});});
$('policy-refresh').addEventListener('click',()=>void run(async()=>{try{await refresh();status(pending?'Refreshed. Retry the original request to resolve its outcome.':'Staging records refreshed.');}catch(e){status(e.message,true);}}));
$('policy-retry').addEventListener('click',()=>{if(pending&&!busy)void execute(pending);});
$('policy-logout').addEventListener('click',()=>void run(async()=>{
  if(pending&&!confirm('An uncertain command is pending. Signing out forgets its retry ID. Continue?'))return;
  await client.signOut();pending=null;model=null;$('policy-workspace').hidden=true;$('login-area').hidden=false;
  for(const id of ['policy-current','policy-checkout','policy-plans','policy-history','policy-checkout-history','policy-events','policy-commands'])$(id).replaceChildren();
  $('policy-key').value='';$('policy-password').value='';status('Signed out of staging.');
}));
