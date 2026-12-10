import { supabase } from './supabaseClient.js?v=20261209-aegis12';

let pending;
async function assurance() {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw error;
  return data?.currentLevel === 'aal2';
}

// Shared in-place TOTP prompt. The existing database permissions remain authoritative.
export async function requireStaffVerification() {
  if (pending) return pending;
  pending = verify().catch(() => false).finally(() => { pending = null; });
  return pending;
}

async function verify() {
  if (await assurance()) return true;
  const { data, error } = await supabase.auth.mfa.listFactors();
  const factor = data?.totp?.find(f => f.status === 'verified');
  const previous = document.activeElement;
  const dialog = document.createElement('dialog');
  dialog.className = 'nv-staff-verify';
  dialog.setAttribute('aria-labelledby', 'nv-staff-verify-title');
  dialog.innerHTML = `<form method="dialog" class="nv-staff-verify-form">
    <header><div><p class="nv-staff-kicker">Staff security</p><h2 id="nv-staff-verify-title">Verify your staff session</h2></div><button type="button" data-cancel aria-label="Close">×</button></header>
    <p>${error ? 'Authenticator status could not be loaded. Please try again.' : factor ? 'Enter the six-digit code from your authenticator app. Your moderation action will continue after verification.' : 'Set up your authenticator to use protected staff tools.'}</p>
    ${factor ? '<label for="nv-staff-code">Authenticator code</label><input id="nv-staff-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required placeholder="000000">' : ''}
    <p data-status role="status" aria-live="polite"></p>
    <div class="nv-staff-verify-actions"><button type="button" data-cancel>Cancel</button>${factor ? '<button type="submit" data-verify>Verify &amp; continue</button>' : error ? '' : '<button type="button" data-enroll>Set up authenticator</button>'}</div>
  </form>`;
  document.body.append(dialog);
  return new Promise(resolve => {
    let settled = false, busy = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      dialog.remove();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
      resolve(ok);
    };
    dialog.addEventListener('cancel', event => { event.preventDefault(); if (!busy) finish(false); });
    dialog.querySelectorAll('[data-cancel]').forEach(b => b.addEventListener('click', () => { if (!busy) finish(false); }));
    dialog.querySelector('[data-enroll]')?.addEventListener('click', () => {
      const here = location.pathname.split('/').pop() + location.search + location.hash;
      finish(false);
      location.assign(`mfa.html?return=${encodeURIComponent(here)}`);
    });
    dialog.querySelector('form').addEventListener('submit', async event => {
      event.preventDefault();
      if (!factor || busy) return;
      const status = dialog.querySelector('[data-status]');
      const code = dialog.querySelector('input').value;
      if (!/^\d{6}$/.test(code)) { status.textContent = 'Enter a six-digit code.'; return; }
      busy = true;
      dialog.querySelectorAll('button').forEach(b => b.disabled = true);
      status.textContent = 'Verifying…';
      try {
        const challenge = await supabase.auth.mfa.challenge({ factorId: factor.id });
        if (challenge.error) throw challenge.error;
        const result = await supabase.auth.mfa.verify({ factorId: factor.id, challengeId: challenge.data.id, code });
        if (result.error) throw result.error;
        if (!(await assurance())) throw new Error('Staff session is not verified yet.');
        finish(true);
      } catch (_) { status.textContent = 'Verification failed. Check the current code and try again.'; }
      finally { busy = false; dialog.querySelectorAll('button').forEach(b => b.disabled = false); }
    });
    try { dialog.showModal(); } catch (_) { finish(false); }
  });
}

// Shared destructive-action dialog; textContent is used for user-supplied names.
let confirmationOpen = false;
export function confirmStaffAction({ title, detail, buttonLabel = 'Confirm action', reason = '', collectReason = false, phrase = '' }) {
  if (confirmationOpen) return Promise.resolve(null);
  confirmationOpen = true;
  const previous = document.activeElement;
  const dialog = document.createElement('dialog');
  dialog.className = 'nv-staff-verify nv-staff-confirm';
  dialog.setAttribute('aria-labelledby', 'nv-staff-confirm-title');
  dialog.innerHTML = `<form method="dialog" class="nv-staff-verify-form"><header><div><p class="nv-staff-kicker">Moderation action</p><h2 id="nv-staff-confirm-title"></h2></div><button type="button" data-cancel aria-label="Close">×</button></header><p data-detail></p>${collectReason ? '<label for="nv-confirm-reason">Moderation reason</label><textarea id="nv-confirm-reason" rows="4" required placeholder="Explain why this action is necessary…"></textarea>' : '<p data-reason hidden></p>'}${phrase ? '<label for="nv-confirm-phrase" data-phrase-label></label><input id="nv-confirm-phrase" autocomplete="off" required>' : ''}<p data-status role="status" aria-live="polite"></p><div class="nv-staff-verify-actions"><button type="button" data-cancel>Cancel</button><button type="submit" data-confirm></button></div></form>`;
  dialog.querySelector('h2').textContent = title;
  dialog.querySelector('[data-detail]').textContent = detail;
  dialog.querySelector('[data-confirm]').textContent = buttonLabel;
  if (collectReason) dialog.querySelector('textarea').value = reason;
  else if (reason) { const box = dialog.querySelector('[data-reason]'); box.hidden = false; box.textContent = `Reason: ${reason}`; }
  if (phrase) dialog.querySelector('[data-phrase-label]').textContent = `Type ${phrase} to confirm`;
  document.body.append(dialog);
  return new Promise(resolve => {
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      confirmationOpen = false;
      dialog.remove();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
      resolve(result);
    };
    dialog.addEventListener('cancel', e => { e.preventDefault(); finish(null); });
    dialog.querySelectorAll('[data-cancel]').forEach(b => b.addEventListener('click', () => finish(null)));
    dialog.querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      const note = collectReason ? dialog.querySelector('textarea').value.trim() : reason;
      const status = dialog.querySelector('[data-status]');
      if (collectReason && !note) { status.textContent = 'A moderation reason is required.'; return; }
      if (phrase && dialog.querySelector('input').value.trim() !== phrase) { status.textContent = `Type ${phrase} exactly to confirm.`; return; }
      finish({ reason: note });
    });
    try { dialog.showModal(); } catch (_) { finish(null); }
  });
}
