// Artwork Defense pilot. Only this fixed route can contact the private media function.
export const MEDIA_ROOT='/aegis-media/';
export const SESSION_COOKIE='__Host-nv-aegis-media';
const ID='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ASSET=new RegExp(`^/aegis-media/(?:review/)?(${ID})/(${ID})\\.(webp|png|jpg)$`);
const WORLD_ASSET=new RegExp(`^/aegis-media/world/(${ID})/(${ID})\\.(webp|png|jpg)$`);
const PROFILE_ASSET=new RegExp(`^/aegis-media/profile/(${ID})/(${ID})\\.(webp|png|jpg)$`);
const PROFILE_TEST_ASSET=new RegExp(`^/aegis-media/profile-test/(${ID})/(${ID})\\.(webp|png|jpg)$`);
const STUDIO_ASSET=new RegExp(`^/aegis-media/(profile-studio|gallery-studio)/(${ID})/(${ID})\\.(webp|png|jpg)$`);
export function artworkAssetPath(path){return STUDIO_ASSET.test(path)?path:WORLD_ASSET.test(path)?path:PROFILE_TEST_ASSET.test(path)?path.replace('/profile-test/','/profile/'):PROFILE_ASSET.test(path)?path:ASSET.test(path)?path.replace(/^\/aegis-media\/review\//,MEDIA_ROOT):null;}
export function profileMediaEnabled(request,env){return mediaEnabled(request,env)&&(env.AEGIS_PROFILE_HOSTS||'').split(',').map(x=>x.trim()).includes(new URL(request.url).hostname);}
const profileTestEnabled=(request,env)=>profileMediaEnabled(request,env)&&new URL(request.url).hostname==='aegis-preview.nullverse.dev'&&env.AEGIS_PROFILE_TEST==='true';
const profileUploadEnabled=(request,env)=>profileMediaEnabled(request,env)&&new URL(request.url).hostname==='nullverse.dev'&&env.AEGIS_PROFILE_LIVE_UPLOADS==='true';
const profilePreviewUploadEnabled=(request,env)=>profileTestEnabled(request,env)&&env.AEGIS_PROFILE_PREVIEW_UPLOADS==='true'&&hosts(env.AEGIS_ARTWORK_HOSTS).includes('nullverse.dev')&&hosts(env.AEGIS_PROFILE_HOSTS).includes('nullverse.dev');
const hosts=(v)=>(v||'').split(',').map(x=>x.trim());
export const worldMediaEnabled=(request,env)=>mediaEnabled(request,env)&&hosts(env.AEGIS_WORLD_HOSTS).includes(new URL(request.url).hostname);
// Never allow editors to write live shared references unless production delivery is configured.
const worldUploadEnabled=(request,env)=>worldMediaEnabled(request,env)&&hosts(env.AEGIS_ARTWORK_HOSTS).includes('nullverse.dev')&&hosts(env.AEGIS_WORLD_HOSTS).includes('nullverse.dev')&&hosts(env.AEGIS_WORLD_UPLOAD_HOSTS).includes(new URL(request.url).hostname);
export const studioMediaEnabled=(request,env)=>mediaEnabled(request,env)&&hosts(env.AEGIS_STUDIO_HOSTS).includes(new URL(request.url).hostname);
const studioUploadEnabled=(request,env)=>studioMediaEnabled(request,env)&&hosts(env.AEGIS_ARTWORK_HOSTS).includes('nullverse.dev')&&hosts(env.AEGIS_STUDIO_HOSTS).includes('nullverse.dev')&&hosts(env.AEGIS_STUDIO_UPLOAD_HOSTS).includes(new URL(request.url).hostname);
const JWT=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const PROJECT='https://baaygzddafopihtxyyjq.supabase.co/functions/v1/aegis-artwork';
export const mediaHeaders=()=>new Headers({'cache-control':'private, no-store, max-age=0','x-robots-tag':'noindex, nofollow, noarchive, noai, noimageai','x-content-type-options':'nosniff','cross-origin-resource-policy':'same-origin','content-security-policy':"default-src 'none'; sandbox",'referrer-policy':'no-referrer'});
export function mediaResponse(status,body=null,extra={}){const headers=mediaHeaders();for(const [k,v] of Object.entries(extra))headers.set(k,v);return new Response(body,{status,headers});}
export function mediaEnabled(request,env){const h=new URL(request.url).hostname;return (env.AEGIS_ARTWORK_HOSTS||'').split(',').map(x=>x.trim()).includes(h)&&typeof env.AEGIS_ARTWORK_SECRET==='string'&&env.AEGIS_ARTWORK_SECRET.length>=32;}
export function stripMediaCookie(headers){const c=headers.get('cookie');if(!c)return;const rest=c.split(';').filter(v=>v.trim().split('=')[0]!==SESSION_COOKIE).map(v=>v.trim()).filter(Boolean);if(rest.length)headers.set('cookie',rest.join('; '));else headers.delete('cookie');}
const encoder=new TextEncoder(),decoder=new TextDecoder();
const b64=b=>btoa(String.fromCharCode(...b)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const unb64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
async function cookieKey(secret){return crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',encoder.encode('aegis-artwork-cookie-v1:'+secret)),{name:'AES-GCM'},false,['encrypt','decrypt']);}
export async function sealSession(token,secret,host,now=Date.now()){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(host)},await cookieKey(secret),encoder.encode(JSON.stringify({token,exp:now+300000})));
 return b64(iv)+'.'+b64(new Uint8Array(data));
}
export async function openSession(value,secret,host,now=Date.now()){
 try{if(value.length>4000||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value))return null;const [i,c]=value.split('.');const iv=unb64(i);if(iv.length!==12)return null;const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:encoder.encode(host)},await cookieKey(secret),unb64(c));const d=JSON.parse(decoder.decode(plain));return typeof d.token==='string'&&JWT.test(d.token)&&d.token.length<=2500&&typeof d.exp==='number'&&d.exp>now?d.token:null;}catch{return null;}
}
async function cookieToken(request,env){const values=(request.headers.get('cookie')||'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(SESSION_COOKIE+'='));if(!values.length)return '';if(values.length!==1)return null;return openSession(values[0].slice(SESSION_COOKIE.length+1),env.AEGIS_ARTWORK_SECRET,new URL(request.url).host);}
export function logMedia(stage, status) { console.log(JSON.stringify({system:"aegis",diagnostic:"artwork_gateway",stage,...(Number.isInteger(status)?{status}:{})})); }
export async function handleMedia(request,env,upstream=fetch){
 const url=new URL(request.url), path=url.pathname;
 if(!mediaEnabled(request,env))return mediaResponse(404);
 if(path===MEDIA_ROOT+'status'&&request.method==='GET')return mediaResponse(200,JSON.stringify({enabled:true,uploads:hosts(env.AEGIS_ARTWORK_UPLOAD_HOSTS).includes(url.hostname),...(hosts(env.AEGIS_GALLERY_EXPANDED_HOSTS).includes(url.hostname)&&hosts(env.AEGIS_ARTWORK_UPLOAD_HOSTS).includes(url.hostname)&&hosts(env.AEGIS_ARTWORK_HOSTS).includes('nullverse.dev')?{expanded:true}:{})}),{'content-type':'application/json'});
 if(path===MEDIA_ROOT+'profile-status'&&request.method==='GET')return mediaResponse(200,JSON.stringify({test:profileTestEnabled(request,env),uploads:profileUploadEnabled(request,env)||profilePreviewUploadEnabled(request,env),...(profilePreviewUploadEnabled(request,env)?{previewUploads:true}:{})}),{'content-type':'application/json'});
 if(path===MEDIA_ROOT+'world-status'&&request.method==='GET')return worldMediaEnabled(request,env)?mediaResponse(200,JSON.stringify({enabled:true,uploads:worldUploadEnabled(request,env)}),{'content-type':'application/json'}):mediaResponse(404);
 if(path===MEDIA_ROOT+'studio-status'&&request.method==='GET')return studioMediaEnabled(request,env)?mediaResponse(200,JSON.stringify({enabled:true,uploads:studioUploadEnabled(request,env)}),{'content-type':'application/json'}):mediaResponse(404);
 if(path===MEDIA_ROOT+'session'){
  if(request.method!=='POST'||request.headers.get('origin')!==url.origin)return mediaResponse(403);
  const raw=request.headers.get('authorization')||'', token=raw.startsWith('Bearer ')?raw.slice(7):'';
  if(raw&&(!token||token.length>2500||!JWT.test(token)))return mediaResponse(400);
  const sealed=token?await sealSession(token,env.AEGIS_ARTWORK_SECRET,url.host):'';
  return mediaResponse(204,null,{'set-cookie':`${SESSION_COOKIE}=${sealed}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${token?300:0}`});
 }
 if(request.method!=='GET'&&request.method!=='HEAD')return mediaResponse(405);
 const studio=STUDIO_ASSET.exec(path);
 const world=WORLD_ASSET.exec(path);
 const profileTest=PROFILE_TEST_ASSET.exec(path), profile=PROFILE_ASSET.exec(path)||profileTest;
 if(url.search||(!ASSET.test(path)&&!profile&&!world&&!studio)||(studio&&!studioMediaEnabled(request,env))||(world&&!worldMediaEnabled(request,env))||(profile&&!profileMediaEnabled(request,env))||(profileTest&&!profileTestEnabled(request,env)))return mediaResponse(404);
 // No direct navigation/referrer is needed, but reject browser cross-site embedding.
 if(request.headers.get('sec-fetch-site')==='cross-site')return mediaResponse(403);
 const review=path.startsWith(MEDIA_ROOT+'review/');
 const token=await cookieToken(request,env);
 if(token===null)return mediaResponse(401);
 if((review||profileTest)&&!token)return mediaResponse(404);
 try{
  const response=await upstream(PROJECT,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(15000),headers:{'content-type':'application/json','x-aegis-artwork-secret':env.AEGIS_ARTWORK_SECRET,...(token?{'x-aegis-viewer-token':token}:{})},body:JSON.stringify({path:studio?`${studio[2]}/${studio[1]}/${studio[3]}.${studio[4]}`:world?`${world[1]}/world/${world[2]}.${world[3]}`:profile?`${profile[1]}/profile/${profile[2]}.${profile[3]}`:path.slice(MEDIA_ROOT.length+(review?7:0)),head:request.method==='HEAD',...(review?{review:true}:{}),...(profileTest?{profileTest:true}:{})})});
  logMedia("upstream_response",response.status);
  if(!response.ok){const status=[401,403,404,429].includes(response.status)?response.status:503;return mediaResponse(status,null,status===429?{'retry-after':'60'}:{});}
  const type=response.headers.get('content-type');if(!['image/webp','image/png','image/jpeg'].includes(type)){logMedia('unexpected_content_type');return mediaResponse(503);}
  return mediaResponse(200,request.method==='HEAD'?null:response.body,{'content-type':type,'content-disposition':'inline'});
 }catch(error){logMedia(error?.name==='TimeoutError'||error?.name==='AbortError'?'upstream_timeout':'upstream_fetch_or_response_error');return mediaResponse(503);}
}
