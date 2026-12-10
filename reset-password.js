import './aegis-api-client.js?v=20261208-api1';
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.112.3/+esm';

// Use an isolated, non-persisted client. An ordinary saved login is never enough
// to reveal or submit this form. The Auth service still validates the credentials.
const hash = new URLSearchParams(location.hash.slice(1));
const query = new URLSearchParams(location.search);
const form = document.getElementById('reset-form');
const title = document.getElementById('reset-title');
const intro = document.getElementById('reset-intro');
const message = document.getElementById('message');
const submit = document.getElementById('reset-submit');
let client, recoveryUserId, finished = false;

function rejectLink() {
  form.hidden = true;
  title.textContent = 'Recovery link unavailable';
  intro.textContent = 'This link is invalid, expired, or already used. Return to sign in and request a new password reset email.';
  message.textContent = '';
}

async function initialize() {
  // Capture then remove credentials from the URL before doing other work.
  history.replaceState(null, '', location.pathname);
  if (hash.has('error') || query.has('error')) return rejectLink();
  const access = hash.get('access_token');
  const refresh = hash.get('refresh_token');
  const tokenHash = query.get('token_hash');
  const implicit = hash.get('type') === 'recovery' && access && refresh;
  const otp = query.get('type') === 'recovery' && tokenHash;
  if (!implicit && !otp) {
    if (!hash.size && !query.size) { location.replace('login.html'); return; }
    return rejectLink();
  }
  client = createClient('https://baaygzddafopihtxyyjq.supabase.co', 'sb_publishable_O0JPmpCSe7TDoUxotIe4aQ_4EBgEBV8', {
    global: { fetch: globalThis.nullverseApiFetch },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  const result = otp
    ? await client.auth.verifyOtp({ type: 'recovery', token_hash: tokenHash })
    : await client.auth.setSession({ access_token: access, refresh_token: refresh });
  if (result.error || !result.data?.session) return rejectLink();
  const { data, error } = await client.auth.getUser();
  if (error || !data?.user || data.user.id !== result.data.session.user.id) return rejectLink();
  recoveryUserId = data.user.id;
  title.textContent = 'Create a new password';
  intro.textContent = 'Choose a unique password for your Nullverse account.';
  form.hidden = false;
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!recoveryUserId || finished || submit.disabled) return;
  const password = document.getElementById('new-password').value;
  const confirmation = document.getElementById('confirm-password').value;
  if (password.length < 6) { message.textContent = 'Use at least 6 characters.'; return; }
  if (password !== confirmation) { message.textContent = 'Passwords do not match.'; return; }
  submit.disabled = true;
  message.textContent = 'Updating your password…';
  try {
    const { data, error } = await client.auth.getUser();
    if (error || data?.user?.id !== recoveryUserId) { rejectLink(); return; }
    const updated = await client.auth.updateUser({ password });
    if (updated.error) { message.textContent = updated.error.message; return; }
    finished = true;
    form.reset();
    form.hidden = true;
    recoveryUserId = null;
    title.textContent = 'Password updated';
    intro.textContent = 'Your new password is ready. Return to sign in to continue.';
    message.textContent = '';
    try { await client.auth.signOut({ scope: 'local' }); } catch (_) { /* Password already changed. */ }
  } catch (_) { message.textContent = 'Could not update your password. Check your connection and try again.'; }
  finally { submit.disabled = false; }
});
initialize().catch(rejectLink);
