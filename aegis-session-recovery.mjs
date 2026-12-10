// Browser-only orchestration, with injected dependencies for deterministic tests.
// Cookie lifetime and server authorization remain unchanged. Never fall back to public media.
const ID='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PATH=new RegExp(`^/aegis-media/(?:(?:profile|profile-test|world|profile-studio|gallery-studio|review)/)?${ID}/${ID}\\.(?:webp|png|jpg)$`);
export function protectedImageURL(value,origin){
 try{const url=new URL(value,origin);return url.origin===origin&&!url.search&&!url.hash&&PATH.test(url.pathname)?url.href:null;}catch{return null;}
}
export function createSessionRecovery({auth,sync,guest=()=>false,now=Date.now}){
 let queue=Promise.resolve(false), lastToken, lastSync=-Infinity, signedOut=false, generation=0;
 let recovery=null,lastRecovery=-Infinity;
 const renewal=async(force=false,requireSession=false)=>{
  const epoch=generation;
  const clear=signedOut||guest();
  let session=null;
  if(!clear){
   try{const {data,error}=await auth.getSession();if(error)return false;session=data?.session||null;}catch{return false;}
   // getSession refreshes near-expiry credentials. Never seal an already expired token.
   if(session?.access_token&&Number.isFinite(session.expires_at)&&session.expires_at*1000<=now())return false;
  }
  if(epoch!==generation)return false;
  const token=session?.access_token||'';
  if(requireSession&&!token)return false;
  if(!force&&token===lastToken&&now()-lastSync<180000)return true;
  try{
   if(!await sync(session))return false;
   if(epoch!==generation)return false;
   lastToken=token;lastSync=now();return true;
  }catch{return false;}
 };
 const renew=(force=false,requireSession=false)=>{queue=queue.catch(()=>false).then(()=>renewal(force,requireSession));return queue;};
 function authEvent(event){
  if(event==='SIGNED_OUT'){signedOut=true;generation++;}
  else if(event==='SIGNED_IN'||event==='TOKEN_REFRESHED'||event==='INITIAL_SESSION'||event==='USER_UPDATED'||event==='PASSWORD_RECOVERY'||event==='MFA_CHALLENGE_VERIFIED'){
   if(event!=='INITIAL_SESSION')signedOut=false;
   generation++;
  }
  // Called outside the SDK auth callback; serialize cookie writes.
  return renew(event==='SIGNED_OUT');
 }
 function recover(){
  if(signedOut||guest())return Promise.resolve(false);
  if(recovery)return recovery;
  if(now()-lastRecovery<30000)return Promise.resolve(false);
  lastRecovery=now();
  // Re-read the authoritative session; do not reuse a cached access token.
  recovery=renew(true,true).finally(()=>{recovery=null;});
  return recovery;
 }
 return {renew,authEvent,recover};
}
export function installImageRecovery({document,origin,recover,schedule=setTimeout}){
 const attempted=new WeakMap(),pending=new Map();let timer=null,running=false;
 function capture(img){
  if(img?.tagName!=='IMG'||!img.isConnected||img.naturalWidth>0)return;
  const src=img.currentSrc||img.src;
  const url=protectedImageURL(src,origin);
  // srcset/picture may select another candidate; leave their existing behavior intact.
  if(!url||img.srcset||img.parentElement?.tagName==='PICTURE'||attempted.get(img)===url)return;
  if(pending.size<32)pending.set(img,url);
  if(timer===null&&!running&&pending.size)timer=schedule(flush,120);
 }
 async function flush(){
  timer=null;running=true;
  const batch=[...pending];pending.clear();
  try{
   if(!await recover())return;
   for(const [img,url] of batch){
    if(!img.isConnected||img.naturalWidth>0||protectedImageURL(img.currentSrc||img.src,origin)!==url)continue;
    attempted.set(img,url);
    // Same protected URL, no cache-busting query or alternate storage URL.
    img.src=url;
   }
  }finally{running=false;if(pending.size&&timer===null)timer=schedule(flush,120);}
 }
 document.addEventListener('error',event=>capture(event.target),true);
 return {scan(){for(const img of document.images||[])if(img.complete&&img.naturalWidth===0)capture(img);}};
}
