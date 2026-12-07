// TONE3000 (https://www.tone3000.com/api, v1) from the browser: OAuth 2.0 + PKCE with a public client id.
// A secret key (t3k_cs_…) must never be used in a web page, so it is refused here.
// Terms: download only what the user picks, no bulk downloads, no redistribution, keep attribution and license.
// Needs a client id registered with TONE3000 for this site's address (redirect URI = this page).
export const API = 'https://www.tone3000.com/api/v1';
const LS = 'hlx2soran.tone3000';   // storage key kept from the old name so saved logins survive

export function searchUrl(query) { return `https://www.tone3000.com/search?query=${encodeURIComponent(query)}`; }

export function clientId() { return localStorage.getItem(`${LS}.client_id`) || (globalThis.HLX2SORAN_CONFIG || {}).tone3000ClientId || ''; }
export function setClientId(id) {
  if (/^t3k_cs_/i.test(id)) throw new Error('That is a secret key: never put it in a web page. Use a publishable/client id.');
  localStorage.setItem(`${LS}.client_id`, id.trim());
}
function token() {
  try { const t = JSON.parse(localStorage.getItem(`${LS}.token`) || 'null'); return t && t.expires_at > Date.now() ? t : null; } catch { return null; }
}
export function signedIn() { return Boolean(token()); }
export function signOut() { localStorage.removeItem(`${LS}.token`); }

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function redirectUri() { return location.origin + location.pathname; }

export async function signIn() {
  const id = clientId();
  if (!id) throw new Error('No TONE3000 client id configured for this site (Settings).');
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  sessionStorage.setItem(`${LS}.pkce`, JSON.stringify({ verifier, state }));
  const q = new URLSearchParams({ client_id: id, redirect_uri: redirectUri(), response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state });
  location.assign(`${API}/oauth/authorize?${q}`);
}

// Call on page load: finishes a sign-in redirect (?code=…&state=…). Returns true if it handled one.
export async function finishSignIn() {
  const u = new URL(location.href);
  const code = u.searchParams.get('code'); const state = u.searchParams.get('state');
  if (!code) return false;
  const saved = JSON.parse(sessionStorage.getItem(`${LS}.pkce`) || 'null');
  history.replaceState(null, '', redirectUri());
  if (!saved || saved.state !== state) throw new Error('TONE3000 sign-in: state mismatch (ignored)');
  const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(), client_id: clientId(), code_verifier: saved.verifier });
  const r = await fetch(`${API}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  if (!r.ok) throw new Error(`TONE3000 token exchange failed: HTTP ${r.status}`);
  const t = await r.json();
  localStorage.setItem(`${LS}.token`, JSON.stringify({ access_token: t.access_token, expires_at: Date.now() + (t.expires_in || 3600) * 1000 }));
  sessionStorage.removeItem(`${LS}.pkce`);
  return true;
}

async function get(path, params) {
  const t = token();
  if (!t) throw new Error('not signed in to TONE3000');
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== null && v !== undefined));
  const r = await fetch(`${API}${path}?${q}`, { headers: { Authorization: `Bearer ${t.access_token}` } });
  if (!r.ok) throw new Error(`TONE3000 ${path}: HTTP ${r.status}`);
  return r.json();
}

export async function searchTones(query, pageSize = 10) {
  const res = await get('/tones/search', { query, gears: 'amp_amp-cab', format: 'nam', page_size: Math.min(pageSize, 25), sort: 'best-match' });
  return (res.data || []).map((t) => ({
    name: t.title || '', label: `${t.title || ''} ${(t.makes || []).map((m) => (typeof m === 'object' ? m.name : m)).join(' ')}`,
    source: 'TONE3000', tone_id: t.id, url: t.url, creator: t.user && t.user.username, license: t.license,
    baseScore: Math.min(3.0, (t.downloads_count || 0) / 2000),
    extraReasons: [`${t.downloads_count || 0} downloads`], detail: `${t.models_count ?? '?'} models`,
  }));
}

export async function toneModels(toneId) { return (await get('/models', { tone_id: toneId, page_size: 100 })).data || []; }

// Download one model the user picked; returns {fileName, text}
export async function downloadModel(model) {
  const t = token();
  const r = await fetch(model.model_url, { headers: { Authorization: `Bearer ${t.access_token}` } });
  if (!r.ok) throw new Error(`download failed: HTTP ${r.status}`);
  const name = (model.name || `model-${model.id}`).replace(/[^\w\- .()]+/g, '_');
  return { fileName: name.endsWith('.nam') ? name : `${name}.nam`, text: await r.text() };
}
