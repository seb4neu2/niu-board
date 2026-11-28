// Login and start: the password form, the fingerprint lock of the key (#105), and the first load.
import { CLAUDE_LOGIN } from './config.js';
import { $, ACTIONS, API, REWRITE, S, store } from './state.js';
import { call, refreshToken } from './api.js';
import { load } from './data.js';
import { loadZones } from './time.js';
import { toast } from './render.js';
import { closeMenus, focusWin, lastSeen } from './windows.js';
import { openFromLink } from './nav.js';
import { takeShare } from './share.js';
import { checkVersion, snapDrop, startOffline } from './offline.js';

Object.assign(ACTIONS, {
  async lockon() {
    closeMenus();
    try { await turnOnLock(); toast('Fingerprint is on'); } catch (e) { toast(lockError(e) || 'Fingerprint not turned on'); }
  },
  lockoff() { closeMenus(); dropLock(); toast('Fingerprint is off'); },
  logout() {
    closeMenus();
    // the passkey's id stays, so the next login reuses it instead of making a new one (#137)
    const lock = lockData();
    if (lock?.id) store.set(LOCK, JSON.stringify({ id: lock.id, want: !!lock.data })); else store.del(LOCK);
    store.del('token'); store.set(OUT, '1');
    S.token = null; lockKey = null;
    S.offline = 0; snapDrop();   // the offline copy (#327) leaves with the login
    showLogin();
  },
  unlock() { unlock(); },
  usepassword() { showLogin(); },
  async lockyes() {
    try { await turnOnLock(); } catch (e) {
      const half = lockData()?.fresh;
      return showAsk(half && e.name === 'NotAllowedError' ? 'Press Yes once more to finish' : lockError(e));
    }
    go();
  },
  lockno() { dropLock(); go(); },
});

// Login: Vikunja's own one if the browser has it, otherwise ours with the same password

function loginPart(part, message) {
  $('app').hidden = true;
  $('login').hidden = false;
  ['pwbox', 'lockbox', 'askbox'].forEach(k => { $(k).hidden = k !== part; });
  $('loginerr').hidden = !message;
  $('loginerr').textContent = message || '';
}
export const showLogin = message => loginPart('pwbox', message);
const showLock = message => loginPart('lockbox', message);
const showAsk = message => loginPart('askbox', message);
// no connection or Vikunja down (#327): the last board from this device, read only, if there is one
const go = () => start().catch(async e => {
  if (e.offline && await startOffline()) return;
  if (!$('app').hidden || $('login').hidden) showLogin(e.message);
});

export async function logIn() {
  const r = await fetch(API + '/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
    body: JSON.stringify({ username: $('user').value.trim(), password: $('pass').value, long_token: true }),
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) return showLogin(data?.message || 'Login failed');
  S.token = data.token;
  store.del(OUT);
  $('pass').value = '';
  const lock = lockData();
  // the session ended while the fingerprint was unlocked: lock the new key with it, no touch
  if (lockKey && lock?.data) { await saveToken().catch(() => {}); return go(); }
  lockKey = null;
  // with the fingerprint on, the new key stays in memory until it is locked again
  if (!lock?.data) store.set('token', S.token);
  // it was on before: turn it back on with one touch, ask only if the phone wants a press
  if ((lock?.data || lock?.want) && await canLock()) {
    S.me = await call('/user', { soft: true }).catch(() => null);
    try { await turnOnLock(); return go(); } catch { return showAsk(); }
  }
  if (await canLock()) {
    S.me = await call('/user', { soft: true }).catch(() => null);
    return showAsk();
  }
  dropLock();
  go();
}

async function start() {
  checkVersion();
  // #667: both at once, one round trip less on a slow phone line
  const [me, users] = await Promise.all([call('/user'), call(`/users?s=${CLAUDE_LOGIN}`, { soft: true }).catch(() => [])]);
  S.me = me;
  loadZones();
  S.claude = users?.find(u => u.username === CLAUDE_LOGIN) || S.claude;
  $('login').hidden = true;
  $('app').hidden = false;
  const linked = +location.hash.match(/^#(\d+)$/)?.[1];   // read before restoring windows rewrites the address
  await load();
  if (S.wins.length || S.dock.length) focusWin(lastSeen());
  openFromLink(linked);
  if (/[?&]share=1\b/.test(location.search)) takeShare();
}

export async function boot() {
  S.look = store.get('niu-board-look') === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.look = S.look;
  if (lockData()?.data) { showLock(); return unlock(); }
  S.token = store.get('token');
  if (!S.token && (store.get(OUT) || !await refreshToken())) return showLogin();
  go();
}

// Fingerprint (#105): a passkey's PRF secret locks the login key, and only the locked copy is kept.
// On Vikunja's address (/board/) Vikunja's own pages share the plain key, so there it stays and the
// fingerprint is only a gate.

const LOCK = 'niu-board-lock', OUT = 'niu-board-out';
const LOCK_SALT = new TextEncoder().encode('niu-board-lock-v1');
export let lockKey = null;
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
export const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const rand = n => crypto.getRandomValues(new Uint8Array(n));
export const lockData = () => { try { return JSON.parse(store.get(LOCK)); } catch { return null; } };
const lockError = e => e.name === 'NotAllowedError' ? '' : e.message;

export async function canLock() {
  if (!window.PublicKeyCredential || !window.isSecureContext || !crypto.subtle) return false;
  try {
    if (PublicKeyCredential.getClientCapabilities) {
      const caps = await PublicKeyCredential.getClientCapabilities();
      if (caps['extension:prf'] === false) return false;
    }
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch { return false; }
}

async function prfSecret(id) {
  const cred = await navigator.credentials.get({ publicKey: {
    challenge: rand(32), rpId: location.hostname, userVerification: 'required', timeout: 60000,
    allowCredentials: [{ type: 'public-key', id: unb64(id) }],
    extensions: { prf: { eval: { first: LOCK_SALT } } },
  } });
  const first = cred?.getClientExtensionResults().prf?.results?.first;
  if (!first) throw new Error('This browser cannot use the fingerprint here');
  return first;
}

const keyFrom = secret => crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function saveToken() {
  const iv = rand(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, lockKey, new TextEncoder().encode(S.token));
  store.set(LOCK, JSON.stringify({ id: lockData().id, want: true, iv: b64(iv), data: b64(data) }));
  if (REWRITE) store.del('token'); else store.set('token', S.token);
}

async function turnOnLock() {
  let id = lockData()?.id, secret, made = false;
  if (!id) {
    made = true;
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: rand(32), rp: { name: 'Niu Board', id: location.hostname },
      user: { id: rand(16), name: S.me?.username || 'niu-board', displayName: S.me?.name || S.me?.username || 'Niu Board' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
      timeout: 60000, extensions: { prf: { eval: { first: LOCK_SALT } } },
    } });
    const prf = cred.getClientExtensionResults().prf;
    if (!prf?.enabled && !prf?.results?.first) throw new Error('This browser cannot use the fingerprint here');
    id = b64(cred.rawId);
    secret = prf.results?.first;
    store.set(LOCK, JSON.stringify({ id, fresh: true }));
  }
  // some phones give the secret only on the first unlock: one more touch
  try { lockKey = await keyFrom(secret || await prfSecret(id)); } catch (e) {
    // a kept passkey that no longer works (deleted on the phone): the next try makes a new one
    if (!made && !lockData()?.fresh) store.del(LOCK);
    throw e;
  }
  await saveToken();
}

// Off keeps the passkey's id: turning it on again reuses the same passkey, no new copy on the phone (#137)
function dropLock() {
  const id = lockData()?.id;
  if (id) store.set(LOCK, JSON.stringify({ id })); else store.del(LOCK);
  lockKey = null;
  if (S.token) store.set('token', S.token);
}

async function unlock() {
  const lock = lockData();
  try {
    lockKey = await keyFrom(await prfSecret(lock.id));
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(lock.iv) }, lockKey, unb64(lock.data));
    S.token = new TextDecoder().decode(plain);
  } catch (e) { lockKey = null; return showLock(lockError(e)); }
  go();
}
