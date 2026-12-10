import { NULLVERSE_CONFIG } from './nullverse-config.js?v=20261210-email2';

let loading;
let active = false;
export class NullverseVerificationError extends Error {
  constructor(message) { super(message); this.name = 'NullverseVerificationError'; }
}
const failure = () => new NullverseVerificationError('Security verification could not be completed. Please try again.');

function loadTurnstile() {
  if (globalThis.turnstile?.render) return Promise.resolve(globalThis.turnstile);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      let interval;
      const timer = setTimeout(() => finish(false), 15000);
      function finish(ok) {
        clearTimeout(timer); clearInterval(interval);
        if (ok) resolve(globalThis.turnstile);
        else { script.remove(); reject(failure()); }
      }
      script.onerror = () => finish(false);
      interval = setInterval(() => { if (globalThis.turnstile?.render) finish(true); }, 100);
      document.head.appendChild(script);
    }).catch(error => { loading = undefined; throw error; });
  }
  return loading;
}

// Every protected request gets its own single-use token. Blank key is ONLY for
// the staged rollout before Supabase Auth CAPTCHA enforcement is enabled.
export async function getNullverseCaptcha(anchor, { mount = false } = {}) {
  const sitekey = NULLVERSE_CONFIG.turnstileSiteKey.trim();
  if (!sitekey) return undefined;
  if (active) throw new NullverseVerificationError('A security check is already running. Please finish it first.');
  if (!anchor?.isConnected) throw failure();
  active = true;
  const node = document.createElement('div');
  node.style.cssText = 'width:100%;max-width:100%;min-width:0;';
  node.setAttribute('aria-label', 'Security verification');
  let api, widget, timer, observer;
  try {
    api = await loadTurnstile();
    if (!anchor.isConnected) throw failure();
    if (mount) anchor.appendChild(node); else anchor.before(node);
    return await new Promise((resolve, reject) => {
      const finish = (token) => token ? resolve(token) : reject(failure());
      timer = setTimeout(() => finish(), 120000);
      // The wrapper may be zero-height before Turnstile becomes visible. Only
      // cancel on removal, or when an ancestor is explicitly hidden.
      observer = new MutationObserver(() => {
        if (!node.isConnected || node.closest('.hidden,[hidden],[aria-hidden="true"]')) finish();
      });
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class','hidden','aria-hidden'] });
      widget = api.render(node, {
        sitekey, theme: 'dark', size: 'flexible', appearance: 'interaction-only',
        execution: 'execute', retry: 'never',
        callback: finish, 'error-callback': () => finish(),
        'expired-callback': () => finish(), 'timeout-callback': () => finish(),
      });
      api.execute(widget);
    });
  } catch (error) {
    if (error instanceof NullverseVerificationError) throw error;
    throw failure();
  } finally {
    clearTimeout(timer); observer?.disconnect();
    if (widget != null) { try { api.remove(widget); } catch {} }
    node.remove(); active = false;
  }
}
