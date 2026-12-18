import {createLabClient,planLabel,formatMoney,formatDate,permittedActions} from './billing-lab-core.js?v=14';
const $=id=>document.getElementById(id);
const client=createLabClient();
let busy=false,model=null,pending=null;
const statuses={active:'Active',past_due:'Payment issue',canceled:'Canceled',expired:'Expired',refunded:'Refunded'};
const names={purchase:'Purchase',renewal:'Renewal',decline:'Failed renewal',cancel:'Cancellation',expire:'Expiration',refund:'Refund'};
const actionLabels={renew:'Simulate renewal',fail:'Fail renewal',cancel:'Cancel renewal',expire:'Expire now',refund:'Full refund'};
function node(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function status(text,error=false){$('lab-status').textContent=text;$('lab-status').classList.toggle('error',error);}
function enableControls(){
  document.querySelectorAll('button').forEach(b=>{b.disabled=busy||b.dataset.unavailable==='true'||!!pending&&b.dataset.command==='true';});
  $('lab-retry-area').hidden=!pending;
}
function empty(root,content){root.replaceChildren(node('p',content,'empty'));}
function button(label,click,allowed=true){
  const b=node('button',label);b.type='button';b.dataset.command='true';b.dataset.unavailable=String(!allowed);b.addEventListener('click',click);return b;
}
function metric(root,name,value){
  const d=node('div');d.append(node('span',name),node('strong',value));root.append(d);
}
function render(){
  if(!model)return;
  $('lab-sandbox-access').textContent=model.subscriptions.some(s=>s.sandbox_access===true)?'Active in lab':'Basic in lab';
  $('lab-real-access').textContent=model.actualPremium?'Unexpected — locked':'Basic (unchanged)';
  const plans=$('lab-plans');plans.replaceChildren();
  for(const p of model.plans){
    const card=node('article',undefined,'plan');card.append(node('h4',planLabel(p.id)),node('strong',formatMoney(p.amount_minor,p.currency)),node('small',p.interval==='year'?'Per year · simulated':'Per month · simulated'));
    const b=button('Simulate purchase',()=>void beginCommand('purchase',p.id,null));b.className='primary';card.append(b);plans.append(card);
  }
  if(!model.plans.length)empty(plans,'No staging plans available.');
  const subs=$('lab-subscriptions');subs.replaceChildren();
  if(!model.subscriptions.length)empty(subs,'No simulations yet. Choose a plan above.');
  for(const s of model.subscriptions){
    const card=node('article',undefined,'lab-record');const head=node('div',undefined,'record-head');
    head.append(node('h4',planLabel(s.plan_id)),node('span',Object.hasOwn(statuses,s.status)?statuses[s.status]:'Unknown','pill'));card.append(head);
    const details=node('div',undefined,'lab-detail');
    metric(details,'Simulated paid-through',formatDate(s.paid_through));metric(details,'Automatic renewal',s.auto_renews?'On':'Off');metric(details,'Original checkout price',formatMoney(s.amount_minor,s.currency));metric(details,'Sandbox access',s.sandbox_access?'Granted in lab':'Not active');card.append(details);
    const buttons=node('div',undefined,'lab-buttons');const allowed=permittedActions(s);
    for(const key of Object.keys(actionLabels))buttons.append(button(actionLabels[key],()=>void beginCommand(key,null,s.id),allowed[key]));
    card.append(buttons);subs.append(card);
  }
  const events=$('lab-events');events.replaceChildren();
  if(!model.events.length)empty(events,'No events recorded.');
  for(const e of model.events){
    const item=node('div',undefined,'lab-record event');const left=node('div');left.append(node('strong',Object.hasOwn(names,e.event_kind)?names[e.event_kind]:'Event'),node('small',planLabel(e.plan_id)+' · simulation'));
    const right=node('div');right.append(node('small',formatDate(e.recorded_at)),node('small',e.processing_outcome||'recorded'));item.append(left,right);events.append(item);
  }
  enableControls();
}
async function refresh(){
  model=await client.overview();render();
}
async function withBusy(task){if(busy)return;busy=true;enableControls();try{await task();}finally{busy=false;enableControls();}}
async function execute(command){
  await withBusy(async()=>{
    status('Processing simulation…');
    try{
      const result=await client.action(command);
      pending=null;
      try{await refresh();status(result.outcome==='duplicate'?'Previous simulation confirmed. No duplicate event created.':'Simulation recorded. Actual Premium remains unchanged.');}
      catch{status('Simulation confirmed, but the overview could not refresh. Use Refresh.',true);}
    }catch(e){
      if(!e.uncertain)pending=null;
      // Keep the same UUID on a timeout or ambiguous server result.
      status(e.message,true);
    }
  });
}
async function beginCommand(action,plan,subscription){
  if(busy||pending)return;
  pending={p_request_id:crypto.randomUUID(),p_action:action,p_plan_id:plan,p_subscription_id:subscription};await execute(pending);
}
$('lab-login').addEventListener('submit',e=>{
  e.preventDefault();void withBusy(async()=>{
    const password=$('lab-password').value;const key=$('lab-key').value;$('lab-password').value='';$('lab-key').value='';
    status('Connecting to the isolated staging project…');
    try{model=await client.signIn(key,password);$('login-area').hidden=true;$('lab-workspace').hidden=false;render();status('Staging connected. No real payment capability.');}
    catch(err){status(err.message,true);}
  });
});
$('lab-refresh').addEventListener('click',()=>void withBusy(async()=>{try{await refresh();status(pending?'Records refreshed. Retry the original command to resolve its outcome.':'Staging records refreshed.');}catch(e){status(e.message,true);}}));
$('lab-retry').addEventListener('click',()=>{if(pending&&!busy)void execute(pending);});
$('lab-signout').addEventListener('click',()=>void withBusy(async()=>{
  if(pending&&!confirm('An uncertain simulation request is pending. Signing out forgets its retry ID. Continue?'))return;
  await client.signOut();pending=null;model=null;$('lab-workspace').hidden=true;$('login-area').hidden=false;$('lab-password').value='';$('lab-key').value='';
  for(const id of ['lab-plans','lab-subscriptions','lab-events'])$(id).replaceChildren();
  status('Signed out of staging.');
}));
