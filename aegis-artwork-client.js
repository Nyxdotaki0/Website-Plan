// Optional Stage B pilot. Legacy URL strings remain unchanged. Never save a bearer token in a URL.
import {createSessionRecovery,installImageRecovery} from './aegis-session-recovery.mjs?v=20261209-session1';
const ROOT='/aegis-media/';
const ID='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const REFERENCE=new RegExp(`^${ROOT}${ID}/${ID}\\.(webp|png|jpg)$`);
export const isProtectedArtworkReference=value=>typeof value==='string'&&REFERENCE.test(value);
const HOSTS=new Set(['nullverse.dev','aegis-preview.nullverse.dev']);
const OFF=Object.freeze({enabled:false,uploads:false});
let bridgePromise;
const guestPreview=()=>{try{return sessionStorage.getItem('nullverse_architect_guest_preview')==='true';}catch{return false;}};
export async function artworkStatus(fetcher=fetch){
 try{const r=await fetcher(ROOT+'status',{cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(2500)});if(!r.ok)return OFF;const d=await r.json();return d?.enabled===true?{enabled:true,uploads:d.uploads===true,...(d.expanded===true&&d.uploads===true?{expanded:true}:{})}:OFF;}catch{return OFF;}
}
export async function syncArtworkSession(session,fetcher=fetch){
 const token=guestPreview()?'':session?.access_token||'';
 try{const r=await fetcher(ROOT+'session',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(2500),headers:token?{Authorization:`Bearer ${token}`}:{}});return r.status===204;}catch{return false;}
}
// One bridge per page. Auth callbacks defer SDK calls to avoid auth lock re-entry.
export function initializeArtworkBridge(client){
 if(typeof window==='undefined'||!HOSTS.has(location.hostname))return Promise.resolve(OFF);
 if(!bridgePromise)bridgePromise=(async()=>{
   const status=await artworkStatus();if(!status.enabled)return OFF;
   const controller=createSessionRecovery({auth:client.auth,sync:syncArtworkSession,guest:guestPreview});
   let eventTimer=null,events=[],imageRecovery;
   client.auth.onAuthStateChange((event)=>{
     events.push(event);
     if(eventTimer===null)eventTimer=setTimeout(()=>{
       eventTimer=null;const batch=events;events=[];
       for(const e of batch)void controller.authEvent(e).then(ok=>{if(ok)imageRecovery?.scan();});
     },0);
   });
   await controller.renew(true);
   imageRecovery=installImageRecovery({document,origin:location.origin,recover:controller.recover});
   const resume=()=>{if(!document.hidden)void controller.renew().then(()=>imageRecovery.scan());};
   setInterval(resume,120000);
   document.addEventListener('visibilitychange',resume);
   window.addEventListener('pageshow',resume);
   window.addEventListener('focus',resume);
   window.addEventListener('online',resume);
   imageRecovery.scan();
   return status;
 })();
 return bridgePromise;
}
export function eligiblePilotItem({folderId,ageRating,censorMode,warnings,locked}){
 return !folderId&&ageRating==='all_ages'&&censorMode==='none'&&Array.isArray(warnings)&&warnings.length===0&&!locked;
}
// Only new safe folder/locked primary images are enabled by the expanded host flag.
// Folder ancestry is enforced again by the service-only SQL delivery function.
export function eligibleExpandedItem({folderId,ageRating,censorMode,warnings}, folders, ownerId){
 if(ageRating!=='all_ages'||censorMode!=='none'||!Array.isArray(warnings)||warnings.length)return false;
 const seen=new Set();let id=folderId;
 while(id){
  if(seen.has(id)||seen.size>=64)return false;
  seen.add(id);const f=folders.find(x=>x.id===id&&x.owner_id===ownerId);
  if(!f||f.age_rating!=='all_ages'||f.censor_mode!=='none'||!Array.isArray(f.content_warnings)||f.content_warnings.length)return false;
  id=f.parent_id;
 }
 return true;
}
const EXT={'image/webp':'webp','image/png':'png','image/jpeg':'jpg'};
export async function uploadProtectedArtwork(client,userId,file,{preserve=false,optimize}={}){
 if(!new RegExp(`^${ID}$`).test(userId))throw Error('Sign in again before uploading.');
 if(!file||!EXT[file.type]||file.size>12*1024*1024)throw Error('Protected pilot supports PNG, JPEG or WebP files up to 12 MB.');
 const output=preserve?file:await optimize(file,{maxWidth:2200,maxHeight:2200,quality:.84});
 if(!output||!EXT[output.type]||output.size>12*1024*1024)throw Error('Invalid protected display image.');
 const path=`${userId}/${crypto.randomUUID()}.${EXT[output.type]}`;
 const {error}=await client.storage.from('aegis-artwork-private').upload(path,output,{upsert:false,contentType:output.type,cacheControl:'0'});
 if(error)throw error;
 return ROOT+path;
}
