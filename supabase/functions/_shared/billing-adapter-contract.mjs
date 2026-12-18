// Server-only preparation. No real provider is registered and no live ingress is enabled.
import {validateSnapshot} from './billing-core.mjs';
export const LIVE_PROVIDER_ENABLED=false;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;
const validDate=v=>typeof v==='string'&&ISO.test(v)&&Number.isFinite(Date.parse(v));
const id=v=>typeof v==='string'&&v.length>0&&v.length<=256&&v.trim()===v&&!/[\u0000-\u001f\u007f]/.test(v);
const encoder=new TextEncoder();
export function validateVerifiedEvidence(x){
  const snapshot=validateSnapshot(x);
  if(!['staging','live'].includes(x.environment)||!UUID.test(x.internalCheckoutId||'')||
    !Number.isSafeInteger(x.amountMinor)||x.amountMinor<1||x.currency!=='USD'||
    !validDate(x.checkoutCompletedAt)||!(x.paymentReference===null||id(x.paymentReference))||
    (['purchase','renewal'].includes(x.kind)&&!id(x.paymentReference)))throw Error('Invalid verified payment evidence');
  return Object.freeze({...snapshot,environment:x.environment,internalCheckoutId:x.internalCheckoutId,amountMinor:x.amountMinor,
    currency:x.currency,checkoutCompletedAt:x.checkoutCompletedAt,paymentReference:x.paymentReference});
}
// A provider adapter must first authenticate the notification and resolve authoritative state.
// Checkout ownership and price are server-owned. The provider cannot nominate a Nullverse user.
export function assertCheckoutBinding(ev,checkout,now=Date.now()){
  const e=validateVerifiedEvidence(ev);
  if(!checkout||!UUID.test(checkout.id||'')||!UUID.test(checkout.userId||'')||
    e.internalCheckoutId!==checkout.id||e.provider!==checkout.provider||e.checkoutId!==checkout.providerCheckoutId||
    e.planId!==checkout.planId||e.amountMinor!==checkout.amountMinor||e.currency!==checkout.currency||
    e.environment!==checkout.environment||!validDate(checkout.createdAt)||!validDate(checkout.expiresAt)||
    Date.parse(e.checkoutCompletedAt)<Date.parse(checkout.createdAt)||Date.parse(e.checkoutCompletedAt)>Date.parse(checkout.expiresAt)||
    Date.parse(e.checkoutCompletedAt)>now||
    (checkout.consumedAt!==null&&checkout.consumedAt!==e.checkoutCompletedAt))throw Error('Checkout binding mismatch');
  return e;
}
export function validateHostedCheckoutUrl(value,allowedHosts){
  if(typeof value!=='string'||!Array.isArray(allowedHosts)||!allowedHosts.length)throw Error('Invalid checkout URL');
  let url;try{url=new URL(value);}catch{throw Error('Invalid checkout URL');}
  if(url.protocol!=='https:'||url.username||url.password||url.port||!allowedHosts.includes(url.hostname))throw Error('Invalid checkout URL');
  return url.href;
}
// No untrusted payload can select or enable an adapter.
export function getReadyAdapter(environment,provider,simulationAdapter){
  if(environment==='staging'&&provider==='simulation'&&simulationAdapter?.id==='simulation')return simulationAdapter;
  throw Error('Live payments and unregistered providers are disabled');
}
async function readBounded(req,limit=4096){
  const length=req.headers.get('content-length');
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>limit))throw Error('Notification too large');
  if(!req.body)throw Error('Missing notification');
  const reader=req.body.getReader();const chunks=[];let total=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>limit){await reader.cancel();throw Error('Notification too large');}chunks.push(value);}}
  finally{reader.releaseLock();}
  const bytes=new Uint8Array(total);let at=0;for(const piece of chunks){bytes.set(piece,at);at+=piece.byteLength;}return bytes;
}
function bytesFromHex(s){if(!/^[0-9a-f]{64}$/.test(s||''))throw Error('Invalid signature');return Uint8Array.from(s.match(/../g),v=>parseInt(v,16));}
function signedBytes(stamp,raw){const prefix=encoder.encode(stamp+'.');const result=new Uint8Array(prefix.length+raw.byteLength);result.set(prefix);result.set(raw,prefix.length);return result;}
// INTERNAL PROTOCOL ONLY. SQL readiness lab uses the same signed envelope shape.
// Future merchant adapters must implement their own documented signature/auth/reconciliation rules.
export function createSimulationAdapter({signingKey,loadAuthoritativeEvent,now=Date.now}){
  if(!(signingKey instanceof Uint8Array)||signingKey.byteLength!==32||typeof loadAuthoritativeEvent!=='function')throw Error('Simulator configuration invalid');
  const key=signingKey.slice();
  return Object.freeze({id:'simulation',
    async verifyAndNormalizeWebhook(req){
      if(req.method!=='POST')throw Error('Method not allowed');
      const stamp=req.headers.get('x-nv-sim-timestamp')||'';
      if(!/^\d{1,12}$/.test(stamp)||Math.abs(Math.floor(now()/1000)-Number(stamp))>300)throw Error('Invalid signature timestamp');
      const signature=bytesFromHex(req.headers.get('x-nv-sim-signature'));
      const raw=await readBounded(req);
      const cryptoKey=await crypto.subtle.importKey('raw',key,{name:'HMAC',hash:'SHA-256'},false,['verify']);
      if(!await crypto.subtle.verify('HMAC',cryptoKey,signature,signedBytes(stamp,raw)))throw Error('Invalid signature');
      let envelope;try{envelope=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));}catch{throw Error('Invalid notification envelope');}
      if(!envelope||Object.keys(envelope).length!==3||envelope.environment!=='staging'||envelope.provider!=='simulation'||!UUID.test(envelope.eventId||''))throw Error('Invalid notification envelope');
      const evidence=validateVerifiedEvidence(await loadAuthoritativeEvent(envelope.eventId));
      if(evidence.eventId!==envelope.eventId||evidence.provider!=='simulation'||evidence.environment!=='staging')throw Error('Authoritative event mismatch');
      return evidence;
    },
    // No hosted checkout/cancellation/reconciliation network endpoint exists in this adapter.
    async createCheckout(){throw Error('External checkout is disabled');},
    async reconcileSubscription(){throw Error('Use the isolated simulator source and reconciliation lab');},
    async cancelRenewal(){throw Error('External cancellation is disabled');}
  });
}
export async function processVerifiedDelivery({environment,provider,adapter,request,lookupCheckout,persistVerifiedEvent,now=Date.now}){
  const selected=getReadyAdapter(environment,provider,adapter);
  const evidence=await selected.verifyAndNormalizeWebhook(request);
  const bound=assertCheckoutBinding(evidence,await lookupCheckout(evidence.internalCheckoutId),now());
  // Contract only: the trusted persistence implementation must atomically journal event identity,
  // enforce source ordering, write the membership transaction, and stage deduplicated notices.
  return await persistVerifiedEvent(bound);
}
