export const API_ROOT='/aegis-api/rest/v1/';
const HOSTS=new Set(['nullverse.dev','aegis-preview.nullverse.dev']);
const UPSTREAM='https://baaygzddafopihtxyyjq.supabase.co/rest/v1/';
const REQUEST_HEADERS=['apikey','authorization','accept','accept-profile','content-profile','content-type','prefer','range','range-unit','x-client-info'];
const RESPONSE_HEADERS=['content-type','content-range','range-unit','preference-applied','retry-after','www-authenticate'];
export function apiError(status,message){return new Response(JSON.stringify({code:'AEGIS_API',message,details:null,hint:null}),{status,headers:{'content-type':'application/json','cache-control':'private, no-store','x-content-type-options':'nosniff',...(status===429?{'retry-after':'60'}:{})}});}
export async function handleApi(request,env,upstream=fetch){
 const url=new URL(request.url), path=url.pathname.slice(API_ROOT.length);
 if(!HOSTS.has(url.hostname)||!url.pathname.startsWith(API_ROOT)||!(/^(?:rpc\/)?[A-Za-z_][A-Za-z0-9_]*$/).test(path))return apiError(404,'API endpoint unavailable');
 if(!['GET','HEAD','POST','PATCH','PUT','DELETE'].includes(request.method))return apiError(405,'Method not allowed');
 if(request.headers.get('origin')&&request.headers.get('origin')!==url.origin)return apiError(403,'Cross-origin request denied');
 if(request.headers.get('sec-fetch-site')==='cross-site')return apiError(403,'Cross-site request denied');
 if(!/^[a-f0-9]{64}$/.test(env.AEGIS_API_SECRET||''))return apiError(503,'API gateway not configured');
 const headers=new Headers();for(const name of REQUEST_HEADERS){const value=request.headers.get(name);if(value!==null)headers.set(name,value);}
 if(!headers.has('apikey'))return apiError(401,'API key required');
 for(const name of ['accept-profile','content-profile'])if(headers.has(name)&&headers.get(name)!=='public')return apiError(403,'Schema not available');
 if(/(?:pgrst\.plan|text\/html|openapi)/i.test(headers.get('accept')||''))return apiError(406,'Response type not available');
 headers.set('x-aegis-api-secret',env.AEGIS_API_SECRET);
 try{
 const target=UPSTREAM+path+url.search;
 const result=await upstream(target,{method:request.method,headers,body:['GET','HEAD'].includes(request.method)?undefined:request.body,redirect:'manual',...(request.body?{duplex:'half'}:{})});
 if(result.status>=300&&result.status<400)return apiError(502,'Unexpected API redirect');
 const out=new Headers({'cache-control':'private, no-store','x-content-type-options':'nosniff','x-aegis-api':'v1','x-robots-tag':'noindex, nofollow, noarchive, noai, noimageai'});
 for(const name of RESPONSE_HEADERS){const value=result.headers.get(name);if(value!==null)out.set(name,value);}
 return new Response(request.method==='HEAD'||[204,205,304].includes(result.status)?null:result.body,{status:result.status,headers:out});
 }catch{return apiError(502,'API upstream unavailable');}
}
