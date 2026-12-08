// Separate namespaces prevent a profile draft from being authorized by gallery metadata.
import {syncArtworkSession} from './aegis-artwork-client.js?v=20261208-universal1';
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EXT={'image/webp':'webp','image/png':'png','image/jpeg':'jpg'};
const HOSTS=['nullverse.dev','aegis-preview.nullverse.dev'];
export async function studioUploadStatus(host=globalThis.location?.hostname,fetcher=fetch){
 if(!HOSTS.includes(host))return false;
 const r=await fetcher('/aegis-media/studio-status',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(4000)});
 if(r.status===404)return false; // rollout only; make fail closed when protection becomes mandatory
 if(!r.ok)throw Error('Studio protection status unavailable. Try again.');
 const d=await r.json();if(d.enabled!==true||typeof d.uploads!=='boolean')throw Error('Invalid Studio protection status.');return d.uploads;
}
export async function uploadStudioMedia(client,owner,scope,file,contentType=file?.type,deps={}){
 if(!ID.test(owner)||!['profile-studio','gallery-studio'].includes(scope))throw Error('Invalid studio media destination.');
 const ext=EXT[contentType];if(!ext||!file||file.size<12||file.size>12*1024*1024)throw Error('Protected Studio images require PNG, JPEG or WebP, up to 12 MiB.');
 const {data,error}=await client.auth.getSession();const sync=deps.sync??syncArtworkSession;
 if(error||data?.session?.user?.id!==owner||!await sync(data.session,deps.fetcher??fetch))throw Error('Protected media session unavailable.');
 const asset=crypto.randomUUID()+'.'+ext;
 const {error:uploadError}=await client.storage.from('aegis-artwork-private').upload(`${owner}/${scope}/${asset}`,file,{upsert:false,contentType,cacheControl:'0'});
 if(uploadError)throw Error('Protected Studio upload failed. No public fallback used.');
 return `/aegis-media/${scope}/${owner}/${asset}`;
}
