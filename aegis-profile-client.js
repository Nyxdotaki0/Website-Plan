// Profile primary-media integration. Never publish a preview-test URL or a token.
import {syncArtworkSession} from './aegis-artwork-client.js?v=20261208-universal1';
const ROOT='/aegis-media/';
const ID='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID=new RegExp(`^${ID}$`), LIVE=new RegExp(`^${ROOT}profile/${ID}/${ID}\\.(webp|png|jpg)$`);
const EXT={'image/webp':'webp','image/png':'png','image/jpeg':'jpg'};
export const isProtectedProfileReference=value=>typeof value==='string'&&LIVE.test(value);
export async function profileMediaStatus(host=globalThis.location?.hostname,fetcher=fetch){
 if(!['nullverse.dev','aegis-preview.nullverse.dev'].includes(host))return {test:false,uploads:false};
 try{
  const r=await fetcher(ROOT+'profile-status',{cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(2500)});
  if(!r.ok)return {test:false,uploads:false};const d=await r.json();
  return {test:host==='aegis-preview.nullverse.dev'&&d?.test===true,uploads:d?.uploads===true&&(host==='nullverse.dev'||(host==='aegis-preview.nullverse.dev'&&d?.previewUploads===true))};
 }catch{return {test:false,uploads:false};}
}
export function primaryUploadMode({host,status,requested,currentUrl}){
 // Once requested, or if the image is already protected, never silently downgrade.
 if(requested===true||isProtectedProfileReference(currentUrl)||(status?.uploads===true&&requested!==false)){
  if(!['nullverse.dev','aegis-preview.nullverse.dev'].includes(host)||status?.uploads!==true)throw Error('Protected profile uploads are currently unavailable. Your existing image was not changed.');
  return 'protected';
 }
 return 'legacy';
}
export async function uploadProfileMedia(client,userId,file,{mode,host=globalThis.location?.hostname,fetcher=fetch,sync=syncArtworkSession}={}){
 if(!UUID.test(userId||''))throw Error('Sign in again before uploading.');
 if(!file||!EXT[file.type]||file.size<12||file.size>12*1024*1024)throw Error('Choose a PNG, JPEG or WebP image between 12 bytes and 12 MB.');
 const bytes=new Uint8Array(await file.slice(0,12).arrayBuffer());
 const type=file.type,valid=type==='image/png'?[137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n):type==='image/jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP';
 if(!valid)throw Error('The file does not match its image type.');
 const status=await profileMediaStatus(host,fetcher);
 if(!((mode==='test'&&status.test)||(mode==='protected'&&status.uploads)))throw Error('Protected profile upload is not enabled on this host.');
 const {data,error:authError}=await client.auth.getSession();
 if(authError||data?.session?.user?.id!==userId||!data.session.access_token||!await sync(data.session,fetcher))throw Error('Could not establish a protected media session. Sign in again.');
 const name=`${crypto.randomUUID()}.${EXT[type]}`;
 const {error}=await client.storage.from('aegis-artwork-private').upload(`${userId}/profile/${name}`,file,{upsert:false,contentType:type,cacheControl:'0'});
 if(error)throw Error('Private profile upload failed. No public fallback was used.');
 return `${ROOT}${mode==='test'?'profile-test':'profile'}/${userId}/${name}`;
}
