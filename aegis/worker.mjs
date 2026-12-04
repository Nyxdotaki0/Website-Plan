// Deploy as a Cloudflare Worker route, never as a standalone public origin.
export const AI_AGENTS = /(?:^|[^a-z0-9])(?:gptbot|oai-searchbot|chatgpt-user|claudebot|claude-searchbot|claude-user|anthropic-ai|claude-web|ccbot|bytespider|perplexitybot|perplexity-user|google-cloudvertexbot|googleother|applebot-extended|meta-externalagent|meta-externalfetcher|amazonbot|cohere-ai|diffbot|imagesiftbot|omgili|petalbot|timpibot)(?:$|[^a-z0-9])/i;
export function classify(request) {
  const path = new URL(request.url).pathname.toLowerCase();
  if (path === '/robots.txt') return 'robots';
  if (AI_AGENTS.test(request.headers.get('user-agent') || '')) return 'ai_agent';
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
export async function handle(request, env, ctx, origin = fetch) {
  const kind = classify(request);
  if (kind === 'ai_agent') { ctx.waitUntil(record(env,kind)); return denied(403); }
  const limiter = kind === 'page' ? env.AEGIS_PAGES : kind === 'media' ? env.AEGIS_MEDIA : null;
  // CF-Connecting-IP comes from Cloudflare on an actual zone route.
  const ip = request.headers.get('cf-connecting-ip');
  if (limiter && ip) {
    try {
      if (!(await limiter.limit({key:ip})).success) {ctx.waitUntil(record(env,kind+'_rate'));return denied(429);}
    } catch {console.warn('Aegis limiter unavailable; passing request to preserve availability');}
  }
  // Optional origin authentication: overwrite any client-supplied value.
  const headers = new Headers(request.headers);
  headers.delete("x-nullverse-aegis-origin");
  if (env.AEGIS_ORIGIN_SECRET) headers.set("x-nullverse-aegis-origin", env.AEGIS_ORIGIN_SECRET);
  return origin(new Request(request, {headers, redirect:"manual"}));
}
export default {fetch(request, env, ctx) { return handle(request, env, ctx); }};
