// Real editor upload integration, gated until production delivery is ready.
import {syncArtworkSession} from './aegis-artwork-client.js?v=20261208-universal1';
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EXT={'image/webp':'webp','image/png':'png','image/jpeg':'jpg'};
const BUCKETS=new Set(['world-images','world-covers','world-backgrounds','world-card-images','world-index-images','world-section-card-images']);
export async function worldUploadStatus(host=globalThis.location?.hostname,fetcher=fetch){
 if(!['nullverse.dev','aegis-preview.nullverse.dev'].includes(host))return false;
 const r=await fetcher('/aegis-media/world-status',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(4000)});
 if(r.status===404)return false;
 if(!r.ok)throw Error('Artwork protection status unavailable. Try again.');
 const d=await r.json();if(d.enabled!==true||typeof d.uploads!=='boolean')throw Error('Invalid artwork protection status.');return d.uploads;
}
export async function uploadWorldImage(client,owner,bucket,path,optimized,options={},deps={}){
 const host=deps.host??globalThis.location?.hostname,fetcher=deps.fetcher??fetch,sync=deps.sync??syncArtworkSession;
 if(!ID.test(owner)||!BUCKETS.has(bucket)||!path.startsWith(owner+'/'))throw Error('Invalid artwork upload destination.');
 if(!await worldUploadStatus(host,fetcher)){
  const {error}=await client.storage.from(bucket).upload(path,optimized,options);if(error)throw error;
  return client.storage.from(bucket).getPublicUrl(path).data.publicUrl;
 }
 const ext=EXT[optimized?.type];if(!ext||optimized.size<12||optimized.size>12*1024*1024)throw Error('Protected artwork requires PNG, JPEG or WebP, up to 12 MiB.');
 const {data,error}=await client.auth.getSession();if(error||data?.session?.user?.id!==owner||!await sync(data.session,fetcher))throw Error('Protected media session unavailable.');
 const name=crypto.randomUUID()+'.'+ext;
 const result=await client.storage.from('aegis-artwork-private').upload(`${owner}/world/${name}`,optimized,{upsert:false,contentType:optimized.type,cacheControl:'0'});
 if(result.error)throw Error('Protected artwork upload failed. No public fallback used.');
 return `/aegis-media/world/${owner}/${name}`;
}
