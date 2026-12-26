import {handleApi, apiError} from './api.mjs';
import {MEDIA_ROOT, handleMedia, mediaResponse, stripMediaCookie, logMedia, artworkAssetPath, mediaEnabled} from './media.mjs';
// Deploy as a Cloudflare Worker route, never as a standalone public origin.
export const AI_AGENTS = /(?:^|[^a-z0-9])(?:gptbot|oai-searchbot|chatgpt-user|claudebot|claude-searchbot|claude-user|anthropic-ai|claude-web|ccbot|bytespider|perplexitybot|perplexity-user|google-cloudvertexbot|googleother|applebot-extended|meta-externalagent|meta-externalfetcher|amazonbot|cohere-ai|diffbot|imagesiftbot|omgili|petalbot|timpibot)(?:$|[^a-z0-9])/i;
export function classify(request) {
  const path = new URL(request.url).pathname.toLowerCase();
  if (path === '/robots.txt') return 'robots';
  if (AI_AGENTS.test(request.headers.get('user-agent') || '')) return 'ai_agent';
  if (path.startsWith('/aegis-api/')) return 'api';
  if (path.startsWith(MEDIA_ROOT)) return 'media';
  if (!['GET','HEAD'].includes(request.method)) return 'pass';
  if (/\.(?:avif|webp|png|jpe?g|gif|svg|ico|bmp|tiff?)$/.test(path)) return 'media';
  if (path === '/' || /\.html?$/.test(path) || !/\.[^/]+$/.test(path)) return 'page';
  return 'pass';
}
function denied(status) {
  return new Response(status === 429 ? 'Too many requests. Please try again in one minute.' : 'Automated AI collection is not permitted on Nullverse.', {status, headers:{'content-type':'text/plain; charset=utf-8','cache-control':'no-store','x-robots-tag':'noindex, nofollow, noarchive, noai, noimageai', ...(status===429?{'retry-after':'60'}:{})}});
}
async function record(env, kind) {
  console.log(JSON.stringify({system:'aegis',kind}));
  if (!env.AEGIS_EVENT_URL || !env.AEGIS_EVENT_SECRET || !env.AEGIS_TELEMETRY) return;
  try {
    // Cap logging traffic, not enforcement. Counts in the console are a lower bound.
    if (!(await env.AEGIS_TELEMETRY.limit({key:'event-budget'})).success) return;
    const response = await fetch(env.AEGIS_EVENT_URL,{method:'POST',headers:{'content-type':'application/json','x-aegis-secret':env.AEGIS_EVENT_SECRET},body:JSON.stringify({kind}),signal:AbortSignal.timeout(5000)});
    if (!response.ok) console.warn('Aegis telemetry rejected',response.status);
  } catch { console.warn('Aegis telemetry unavailable'); }
}
// Separate counters by host and traffic class; never send the raw IP to storage.
export async function counterName(host, kind, ip, secret) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
  const digest = await crypto.subtle.sign('HMAC', key, encoder.encode(JSON.stringify(['aegis-counter-v1',host,kind,ip])));
  return Array.from(new Uint8Array(digest), b=>b.toString(16).padStart(2,'0')).join('');
}
export function countWindow(previous, now, limit) {
  const active = previous.filter(t => t > now - 60000);
  if (active.length >= limit) return {success:false, active};
  return {success:true, active:[...active,now]};
}
export async function statefulLimit(request, env, kind, ip) {
  const name = await counterName(new URL(request.url).hostname, kind, ip, env.AEGIS_EVENT_SECRET);
  const stub = env.AEGIS_COUNTER.get(env.AEGIS_COUNTER.idFromName(name));
  const response = await stub.fetch('https://aegis-counter.internal/'+kind, {method:'POST'});
  if (!response.ok) throw new Error('Counter unavailable');
  const result = await response.json();
  if (typeof result.success !== 'boolean') throw new Error('Invalid counter result');
  return result;
}
// Distinct image requests are a separate, bounded five-minute signal. Repeated
// GET/HEAD of the same image and staff review of that image share one key.
export function countDistinctWindow(previous, now, asset, limit=120, window=300000) {
  const active=Object.fromEntries(Object.entries(previous).filter(([,t])=>Number.isFinite(t)&&t>now-window));
  if (!Object.hasOwn(active,asset)&&Object.keys(active).length>=limit) return {success:false,active};
  active[asset]=now;
  return {success:true,active};
}
export async function distinctArtworkDecision(request,env,ip){
 const url=new URL(request.url), asset=artworkAssetPath(url.pathname);
 // Opt in per host so preview enforcement can be tested without changing production.
 const enforcedHosts=(env.AEGIS_ARTWORK_DISTINCT_ENFORCE_HOSTS||'').split(',').map(s=>s.trim());
 const mode=enforcedHosts.includes(url.hostname)?'enforce':env.AEGIS_ARTWORK_DISTINCT_MODE;
 if(!asset||url.search||!['GET','HEAD'].includes(request.method)||!mediaEnabled(request,env)||!['observe','enforce'].includes(mode)||!(env.AEGIS_ARTWORK_DISTINCT_HOSTS||'').split(',').map(s=>s.trim()).includes(url.hostname))return true;
 try {
   if(!env.AEGIS_COUNTER||!env.AEGIS_EVENT_SECRET||!ip)throw Error('Counter unavailable');
   const name=await counterName(url.hostname,'artwork-distinct',ip,env.AEGIS_EVENT_SECRET);
   const digest=await counterName(url.hostname,'artwork-asset',asset,env.AEGIS_EVENT_SECRET);
   const stub=env.AEGIS_COUNTER.get(env.AEGIS_COUNTER.idFromName(name));
   const response=await stub.fetch('https://aegis-counter.internal/unique',{method:'POST',body:digest});
   if(!response.ok)throw Error('Counter unavailable');
   const result=await response.json();if(typeof result.success!=='boolean')throw Error('Invalid counter result');
   if(!result.success)logMedia(mode==='enforce'?'distinct_media_blocked':'distinct_media_observed',429);
   return result.success||mode==='observe';
 }catch{logMedia('distinct_media_counter_unavailable');return mode==='observe';}
}
export async function handle(request, env, ctx, origin = fetch) {
  const kind = classify(request);
  const isGateway = new URL(request.url).pathname.toLowerCase().startsWith(MEDIA_ROOT);
  if (kind === 'ai_agent') { ctx.waitUntil(record(env,kind)); return denied(403); }
  const limiter = kind === 'page' ? env.AEGIS_PAGES : kind === 'media' ? env.AEGIS_MEDIA : null;
  // CF-Connecting-IP comes from Cloudflare on an actual zone route.
  const ip = request.headers.get('cf-connecting-ip');
  if (isGateway && !ip) { logMedia("missing_visitor_ip"); return mediaResponse(503); }
  if (kind === 'api') {
    if (!ip || !env.AEGIS_COUNTER || !env.AEGIS_EVENT_SECRET) return apiError(503,'API rate limiter unavailable');
    try {
      if (!(await statefulLimit(request,env,'api',ip)).success) return apiError(429,'Too many API requests');
    } catch { return apiError(503,'API rate limiter unavailable'); }
    return handleApi(request,env);
  }
  if (kind === 'page' || kind === 'media') {
    const diagnostic = new URL(request.url).hostname === 'aegis-preview.nullverse.dev';
    const log = (result) => {
      if (diagnostic) console.log(JSON.stringify({system:'aegis', diagnostic:'rate_limit', kind, result, hasVisitorIP:Boolean(ip), hasLimiter:typeof limiter?.limit === 'function', colo:request.cf?.colo || 'unknown'}));
    };
    let result;
    if (!ip) {
      log('missing_visitor_ip');
    } else {
      if (env.AEGIS_COUNTER && env.AEGIS_EVENT_SECRET) {
        try {
          result = await statefulLimit(request, env, kind, ip);
          log(result.success ? 'counter_allowed' : 'counter_blocked');
        } catch {
          log('counter_error');
          console.warn('Aegis stateful counter unavailable; trying native limiter');
        }
      } else {
        log('counter_not_configured');
        console.warn('Aegis stateful counter not configured; trying native limiter');
      }
      if (!result && limiter && typeof limiter.limit === 'function') {
        try {
          result = await limiter.limit({key:ip});
          log(result?.success ? 'allowed' : 'blocked');
        } catch {
          log('limiter_error');
          console.warn('Aegis limiter unavailable; passing request to preserve availability');
        }
      } else if (!result) {
        log('missing_binding');
      }
      if (isGateway && !result) { logMedia("counter_unavailable"); return mediaResponse(503); }
      if (result && result.success !== true) {
        ctx.waitUntil(record(env,kind+'_rate'));
        return denied(429);
      }
    }
  }
  if (isGateway) {
    if (!await distinctArtworkDecision(request,env,ip)) return mediaResponse(429,null,{"retry-after":"300"});
    return handleMedia(request,env);
  }
  // Optional origin authentication: overwrite any client-supplied value.
  const headers = new Headers(request.headers);
  headers.delete("x-nullverse-aegis-origin");
  stripMediaCookie(headers);
  if (env.AEGIS_ORIGIN_SECRET) headers.set("x-nullverse-aegis-origin", env.AEGIS_ORIGIN_SECRET);
  return origin(new Request(request, {headers, redirect:"manual"}));
}
export default {fetch(request, env, ctx) { return handle(request, env, ctx); }};
