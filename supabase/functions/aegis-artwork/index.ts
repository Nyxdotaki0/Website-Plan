import { authClient, serviceClient, consumeLimit } from '../_shared/common.ts';
const ID='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PATH=new RegExp(`^${ID}/${ID}\\.(webp|png|jpg)$`);
const WORLD_PATH=new RegExp(`^${ID}/world/${ID}\\.(webp|png|jpg)$`);
const PROFILE_PATH=new RegExp(`^${ID}/profile/${ID}\\.(webp|png|jpg)$`);
const STUDIO_PATH=new RegExp(`^${ID}/(profile-studio|gallery-studio)/${ID}\\.(webp|png|jpg)$`);
const MIME:Record<string,string>={webp:'image/webp',png:'image/png',jpg:'image/jpeg'};
const MAX=12*1024*1024;
function reply(status:number,body:BodyInit|null=null,type?:string){return new Response(body,{status,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow, noarchive, noai, noimageai','X-Content-Type-Options':'nosniff',...(type?{'Content-Type':type}:{})}});}
async function equal(a:string,b:string){const enc=new TextEncoder();const [x,y]=await Promise.all([crypto.subtle.digest('SHA-256',enc.encode(a)),crypto.subtle.digest('SHA-256',enc.encode(b))]);const aa=new Uint8Array(x),bb=new Uint8Array(y);let d=0;for(let i=0;i<aa.length;i++)d|=aa[i]^bb[i];return d===0;}
async function smallJson(req:Request){const r=req.body?.getReader();if(!r)throw Error('body');let size=0;const chunks=[];while(true){const {done,value}=await r.read();if(done)break;size+=value.length;if(size>512){await r.cancel();throw Error('size');}chunks.push(value);}const b=new Uint8Array(size);let i=0;for(const c of chunks){b.set(c,i);i+=c.length;}return JSON.parse(new TextDecoder().decode(b));}
function validImage(b:Uint8Array,ext:string){if(ext==='png')return b.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v);if(ext==='jpg')return b.length>=3&&b[0]===255&&b[1]===216&&b[2]===255;return b.length>=12&&String.fromCharCode(...b.slice(0,4))==='RIFF'&&String.fromCharCode(...b.slice(8,12))==='WEBP';}
function diagnostic(stage:string,status:number,error?:unknown){
 const candidate=(error as {code?:unknown}|undefined)?.code;
 const code=typeof candidate==='string'&&/^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(candidate)?candidate:undefined;
 console.log(JSON.stringify({system:'aegis',diagnostic:'artwork_backend',stage,status,...(code?{code}:{})}));
}
Deno.serve(async(req)=>{
 if(req.method!=='POST')return reply(405);
 const secret=Deno.env.get('AEGIS_ARTWORK_SECRET')||'', supplied=req.headers.get('x-aegis-artwork-secret')||'';
 if(secret.length<32||supplied.length>256||!await equal(secret,supplied)){diagnostic('shared_secret_rejected',403);return reply(403);}
 let payload;try{payload=await smallJson(req);}catch{return reply(400);}
 const path=payload?.path;if(typeof path!=='string'||(!PATH.test(path)&&!PROFILE_PATH.test(path)&&!WORLD_PATH.test(path)&&!STUDIO_PATH.test(path))||typeof payload?.head!=='boolean')return reply(400);
 if(payload.review!==undefined&&typeof payload.review!=='boolean')return reply(400);
 if(payload.profileTest!==undefined&&typeof payload.profileTest!=='boolean')return reply(400);
 const review=payload.review===true;const profile=PROFILE_PATH.test(path);const world=WORLD_PATH.test(path);const studio=STUDIO_PATH.test(path);const profileTest=payload.profileTest===true;
 if(((profile||world||studio)&&review)||(profileTest&&(!profile||review)))return reply(404);
 let stage='service_client';
 try{
  const service=serviceClient();const token=req.headers.get('x-aegis-viewer-token')||'';let viewer=null;let staffReview=false;
  if(token){stage='viewer_auth';if(token.length>3500){diagnostic('viewer_token_length',404);return reply(404);}const client=authClient(token);const {data,error}=await client.auth.getUser(token);if(error||!data?.user?.id){diagnostic(stage,404,error);return reply(404);}stage='beta_role';const beta=await client.rpc('get_my_beta_role');if(beta.error||!beta.data){diagnostic(stage,404,beta.error);return reply(404);}viewer=data.user.id;
   if(review){stage='staff_review';const staff=await client.rpc('aegis_artwork_review_access',{p_name:path});if(staff.error||staff.data!==true){diagnostic(stage,404,staff.error);return reply(404);}staffReview=true;}
   stage='account_rate_limit';if(!await consumeLimit(service,'aegis_artwork_account_v1',viewer,300,60)){diagnostic(stage,429);return reply(429);}
  }
  if((review&&!staffReview)||(profileTest&&!viewer))return reply(404);
  if(!review){stage='authorization_rpc';
  const {data:allowed,error}=await service.rpc(profileTest?'aegis_profile_preview_access':profile?'aegis_profile_media_access':world?'aegis_world_media_access':studio?'aegis_studio_media_access':'aegis_artwork_pilot_access',{p_name:path,p_viewer:viewer});
  if(error){diagnostic(stage,503,error);return reply(503);}if(allowed!==true){diagnostic('authorization_denied',404);return reply(404);}}
  stage='storage_download';
  const {data:file,error:downloadError}=await service.storage.from('aegis-artwork-private').download(path);
  if(downloadError||!file){diagnostic(stage,404,downloadError);return reply(404);}
  stage='image_validation';if(file.size>MAX||file.size<12){diagnostic('image_size',404);return reply(404);}
  const ext=path.split('.').pop()!;if(!validImage(new Uint8Array(await file.slice(0,12).arrayBuffer()),ext)){diagnostic('image_signature',404);return reply(404);}
  stage='image_response';diagnostic(review?'staff_review_image':stage,200);return reply(200,payload.head?null:file,MIME[ext]);
 }catch(error){diagnostic(stage,503,error);return reply(503);}
});
