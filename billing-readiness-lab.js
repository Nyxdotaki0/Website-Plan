import {createLabClient,planLabel,formatMoney,formatDate} from './billing-lab-core.js?v=19';
const $=id=>document.getElementById(id),client=createLabClient(fetch,'readiness');
let busy=false,model=null,pending=null,selected=null;
const labels={active:'Active',past_due:'Payment issue',canceled:'Canceled',expired:'Expired',refunded:'Refunded',disputed:'Disputed',not_delivered:'Not delivered',retry:'Retry required',applied:'Processed',needs_review:'Needs review',duplicate:'Duplicate ignored',rejected:'Rejected',reviewed:'Reviewed',purchase:'Purchase',renewal:'Renewal',decline:'Failed renewal',cancel:'Cancellation',expire:'Expiration',refund:'Refund',dispute:'Dispute',created:'Created',updated:'Updated',stale:'Stale ignored',unchanged:'Unchanged',simulated_interrupt:'Simulated interruption',purchase_required:'Purchase must arrive first',apply_failed:'Processing failed',retry_limit:'Retry limit reached',invalid_signature:'Invalid signature',invalid_envelope_or_timestamp:'Invalid timestamp / envelope',conflicting_replay:'Conflicting replay'};
const noticeLabels={billing_purchase:'Premium membership activated',billing_renewal:'Premium membership renewed',billing_cancelled:'Premium renewal canceled',billing_payment_failed:'Premium renewal issue',billing_expired:'Premium membership ended',billing_refunded:'Premium refund recorded',billing_disputed:'Premium payment under review'};
const label=(k)=>Object.hasOwn(labels,k)?labels[k]:String(k||'—').replaceAll('_',' ');
function n(tag,txt,cls){const e=document.createElement(tag);if(txt!==undefined)e.textContent=txt;if(cls)e.className=cls;return e;}
function status(txt,error=false){$('ready-status').textContent=txt;$('ready-status').classList.toggle('error',error);}
function enable(){document.querySelectorAll('button').forEach(b=>{b.disabled=busy||b.dataset.unavailable==='true'||!!pending&&b.dataset.command==='true';});$('ready-case-select').disabled=busy||!!pending;$('ready-retry-area').hidden=!pending;}
function cmd(txt,a,k=null,e=null,p=null,enabled=true,primary=false){const b=n('button',txt,primary?'primary':undefined);b.type='button';b.dataset.command='true';b.dataset.unavailable=String(!enabled);b.addEventListener('click',()=>void start(a,k,e,p));return b;}
function empty(root,txt){root.replaceChildren(n('p',txt,'empty'));}
function detail(root,pairs){const d=n('div',undefined,'lab-detail');for(const [k,v] of pairs){const x=n('div');x.append(n('span',k),n('strong',v));d.append(x);}root.append(d);}
function record(title,tag){const r=n('article',undefined,'lab-record');const head=n('div',undefined,'record-head');head.append(n('h4',title),n('span',tag,'pill'));r.append(head);return r;}
function render(){
  const plans=$('ready-plans');plans.replaceChildren();
  for(const p of model.plans){const r=n('article',undefined,'plan');r.append(n('h4',planLabel(p.id)),n('strong',formatMoney(p.amount_minor,p.currency)),cmd('Create test case','start_case',null,null,p.id,true,true));plans.append(r);}
  const selector=$('ready-case-select');selector.replaceChildren();
  if(!model.cases.some(k=>k.id===selected))selected=model.cases[0]?.id||null;
  if(!model.cases.length){const o=n('option','No cases yet');o.value='';selector.append(o);}
  for(const k of model.cases){const o=n('option',planLabel(k.plan_id)+' · '+formatDate(k.created_at)+' · '+k.id.slice(0,8));o.value=k.id;selector.append(o);}
  selector.value=selected||'';
  const k=model.cases.find(k=>k.id===selected);
  $('ready-case-workspace').hidden=!k;
  if(k){
    $('ready-sync').textContent=k.in_sync?'In sync':'Ledger differs from source';
    const root=$('ready-state');root.replaceChildren();
    const source=n('div');source.append(n('h4','Simulated provider'),n('p',label(k.source_status),'ready-result'));detail(source,[['Revision',String(k.source_revision)],['Paid through',formatDate(k.source_paid_through)],['Renewal',k.source_auto_renews?'On':'Off']]);
    const ledger=n('div');ledger.append(n('h4','Nullverse ledger'),n('p',label(k.ledger_status||'Not received'),'ready-result'));detail(ledger,[['Revision',String(k.ledger_revision??'—')],['Paid through',formatDate(k.ledger_paid_through)],['Renewal',k.ledger_subscription_id?(k.ledger_auto_renews?'On':'Off'):'—']]);root.append(source,ledger);
    const actions=$('ready-provider-actions');actions.replaceChildren();
    const ren=k.source_auto_renews===true&&['active','past_due'].includes(k.source_status),open=['active','past_due','canceled'].includes(k.source_status);
    actions.append(cmd('Generate renewal','provider_renew',k.id,null,null,ren),cmd('Generate failed renewal','provider_fail',k.id,null,null,ren&&k.source_status==='active'),cmd('Generate cancellation','provider_cancel',k.id,null,null,ren),cmd('Generate expiration','provider_expire',k.id,null,null,open),cmd('Generate refund','provider_refund',k.id,null,null,open||k.source_status==='expired'),cmd('Generate dispute','provider_dispute',k.id,null,null,open||['expired','refunded'].includes(k.source_status)),cmd('Reconcile latest','reconcile_latest',k.id,null,null,true,true));
    const list=$('ready-deliveries');list.replaceChildren();const items=model.deliveries.filter(e=>e.case_id===k.id).sort((a,b)=>Number(b.revision)-Number(a.revision));
    if(!items.length)empty(list,'No visible source events.');
    for(const e of items){const r=record('Revision '+e.revision+' · '+label(e.event_kind),label(e.receipt_status));
      detail(r,[['Source status',label(e.source_status)],['Deliveries',String(e.deliveries)],['Attempts',String(e.attempts)+' / 5'],['Ledger result',label(e.outcome)],['Last issue',label(e.last_error)],['Support review',e.reviewed_at?formatDate(e.reviewed_at):'Not reviewed']]);
      const b=n('div',undefined,'policy-action-row');const limited=e.receipt_status==='needs_review';b.append(cmd(e.receipt_status==='applied'?'Replay notification':e.receipt_status==='retry'?'Retry delivery':'Deliver signed notification','deliver',k.id,e.id,null,!limited,true),cmd('Simulate interruption','interrupt',k.id,e.id,null,e.receipt_status!=='applied'&&!limited),cmd('Bad signature','bad_signature',k.id,e.id),cmd('Expired timestamp','bad_timestamp',k.id,e.id),cmd('Conflicting replay','conflicting_replay',k.id,e.id,null,e.deliveries>0),cmd('Mark reviewed','mark_reviewed',k.id,e.id,null,['retry','needs_review'].includes(e.receipt_status)));r.append(b);list.append(r);
    }
    const notices=$('ready-notices');notices.replaceChildren();const ns=model.notices.filter(e=>e.case_id===k.id);
    if(!ns.length)empty(notices,'No notices. Only effective verified ledger changes create an email preview.');
    for(const e of ns){const r=record(Object.hasOwn(noticeLabels,e.kind)?noticeLabels[e.kind]:e.kind,'Preview only');r.classList.add('ready-email');r.append(n('p','Recorded paid-through: '+formatDate(e.paid_through),'muted'),n('p','No recipient or delivery queued.','policy-small'));notices.append(r);}
    $('ready-closeout').replaceChildren(n('p',k.simulated_closeout_ready?'Simulated provider and ledger agree on a non-renewing closed subscription.':'Simulated closeout requires cancellation / refund / expiration and a synchronized ledger.',k.simulated_closeout_ready?'ready-result':'muted'),n('p','Actual staging account closeout: '+(model.closeout.safeToDelete?'No real billing blockers':'Billing review required')+'. This check does not delete anything.'));
  }
  const journal=$('ready-commands');journal.replaceChildren();
  if(!model.commands.length)empty(journal,'No commands yet.');
  for(const j of model.commands){const r=record(label(j.action),label(j.delivery||'recorded'));r.classList.add('ready-log');r.append(n('p',formatDate(j.created_at)+(j.reason?' · '+label(j.reason):''),'policy-small'));journal.append(r);}
  enable();
}
async function refresh(){model=await client.overview();render();}
async function withBusy(task){if(busy)return;busy=true;enable();try{await task();}finally{busy=false;enable();}}
async function execute(command){await withBusy(async()=>{
  status('Processing simulation…');
  try{const v=await client.action(command);pending=null;if(command.p_action==='start_case'&&v.caseId)selected=v.caseId;try{await refresh();status(v.outcome==='duplicate'?'Original command confirmed; no duplicate effect.':v.delivery?label(v.delivery)+(v.reason?' · '+label(v.reason):v.effect?' · '+label(v.effect):''):'Simulated provider event created. No real payment.',v.delivery==='rejected'||v.delivery==='needs_review');}catch{status('Operation confirmed. Refresh to view latest records.',true);}}
  catch(e){if(!e.uncertain)pending=null;status(e.message,true);if(!pending){try{await refresh();}catch{}}}
});}
async function start(a,k,e,p){if(busy||pending)return;pending={p_request_id:crypto.randomUUID(),p_action:a,p_case_id:k,p_event_id:e,p_plan_id:p};await execute(pending);}
$('ready-case-select').addEventListener('change',e=>{if(!busy&&!pending){selected=e.target.value;render();}});
$('ready-login').addEventListener('submit',e=>{e.preventDefault();void withBusy(async()=>{const key=$('ready-key').value,password=$('ready-password').value;$('ready-key').value='';$('ready-password').value='';status('Connecting to staging…');try{model=await client.signIn(key,password);$('login-area').hidden=true;$('ready-workspace').hidden=false;render();status('Staging connected.');}catch(e){status(e.message,true);}});});
$('ready-refresh').addEventListener('click',()=>void withBusy(async()=>{try{await refresh();status(pending?'Refreshed. Retry the original command.':'Staging records refreshed.');}catch(e){status(e.message,true);}}));
$('ready-retry').addEventListener('click',()=>{if(pending&&!busy)void execute(pending);});
$('ready-logout').addEventListener('click',()=>void withBusy(async()=>{if(pending&&!confirm('An uncertain request is pending. Forget its retry ID and sign out?'))return;await client.signOut();pending=null;model=null;selected=null;$('ready-workspace').hidden=true;$('login-area').hidden=false;for(const id of ['ready-plans','ready-case-select','ready-state','ready-provider-actions','ready-deliveries','ready-notices','ready-closeout','ready-commands'])$(id).replaceChildren();status('Signed out of staging.');}));
