// Vikunja's API and our own server routes: the login key and its renewal, call() and srv(), a write with its error.
import { API, REWRITE, S, store } from './state.js';
import { load } from './data.js';
import { toast } from './render.js';
import { lockData, lockKey, saveToken, showLogin, unb64 } from './login.js';

export let pendingWrites = 0;

// Vikunja's login key lives minutes; its refresh cookie works only once (#137). So one refresh at a
// time: in this page every 401 waits for the same one, and across tabs a lock lets one tab refresh
// while the others take the key it saved.
let renewing = null;
const claims = t => { try { return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch { return {}; } };
export const expiry = t => (claims(t).exp || 0) * 1000;
// still good for 30 s, or a quarter of its life for a very short key
export const fresh = t => {
  const { exp, iat } = claims(t || '');
  return !!exp && exp * 1000 - Date.now() > Math.min(30000, iat ? (exp - iat) * 250 : 30000);
};

// A newer key another tab saved: locked with the fingerprint, or plain (on Vikunja's address, /board/,
// Vikunja's own pages refresh it there too)
async function savedToken(old) {
  const lock = lockData(), keys = [store.get('token')];
  if (lockKey && lock?.data) {
    try { keys.unshift(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(lock.iv) }, lockKey, unb64(lock.data)))); } catch {}
  }
  return keys.find(k => k && k !== old && fresh(k)) || null;
}

async function keepToken() {
  if (lockKey) await saveToken().catch(() => {});
  else if (!lockData()?.data) store.set('token', S.token);
}

export function refreshToken() {
  return renewing ||= (async () => {
    const old = S.token;
    const run = async () => {
      const saved = await savedToken(old);
      if (saved) { S.token = saved; return true; }
      const r = await fetch(API + '/user/token/refresh', { method: 'POST', credentials: 'same-origin' }).catch(() => null);
      if (!r?.ok) return false;
      S.token = (await r.json()).token;
      await keepToken();
      return true;
    };
    try { return await (navigator.locks ? navigator.locks.request('niu-board-refresh', run) : run()); }
    finally { renewing = null; }
  })();
}

// No connection, or Vikunja down behind Caddy (502/503/504): the error has .offline, and offline.js shows the last
// board read only (#327); meanwhile every write is refused here.
const downErr = msg => Object.assign(new Error(msg), { offline: true });
export async function call(path, { method = 'GET', body, form, soft, retry = true, pages } = {}) {
  if (S.offline && method !== 'GET') throw downErr('offline, the board is read only until Vikunja answers');
  // renew a key that is about to end (also after the phone wakes the page) instead of waiting for a 401
  if (S.token && expiry(S.token) && !fresh(S.token)) await refreshToken();
  const headers = { Authorization: `Bearer ${S.token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: form || (body !== undefined ? JSON.stringify(body) : undefined), credentials: 'same-origin' })
    .catch(() => { throw downErr('no connection'); });
  if (r.status >= 502 && r.status <= 504) throw downErr(`Vikunja is down (${r.status})`);
  if (r.status === 401 && retry && await refreshToken()) return call(path, { method, body, form, soft, retry: false, pages });
  if (r.status === 401 && !soft) { showLogin(); throw new Error('Please log in again'); }
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(data?.message || `Vikunja answered ${r.status}`);
  const mv = method === 'POST' && path.match(/^\/projects\/\d+\/views\/\d+\/buckets\/(\d+)\/tasks$/);
  if (mv && body?.task_id) noteMove(body.task_id, +mv[1]);
  if (method !== 'GET' && !path.startsWith('/notifications')) S.doneStale = true;   // a write may touch a Done card: read Done again (#449)
  return pages ? { data, pages: +r.headers.get('x-pagination-total-pages') || 1 } : data;
}
// Our own server routes (#443), never through call(): a 401 here must not end the login. The key is renewed
// when it is about to end (the phone slept); a press (not a GET, those are polls) tries once more after a 401.
// Gives the Response, or null with no connection.
export async function srv(path, { method, body } = {}, retry = true) {
  method ||= body !== undefined ? 'POST' : 'GET';
  if (S.offline && method !== 'GET') return null;   // read only while offline (#327): the same as no connection
  if (S.token && expiry(S.token) && !fresh(S.token)) await refreshToken();
  const headers = { Authorization: `Bearer ${S.token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }).catch(() => null);
  if (r?.status === 401 && retry && method !== 'GET' && await refreshToken()) return srv(path, { method, body }, false);
  return r;
}
// #418: Vikunja sends no webhook for a column change, so each move made here is told to the history with our
// login (POST /history/move {"task", "to": column title}; the Server takes "from" from what it saw last). No wait.
function noteMove(task, bucket) {
  const to = S.projects.flatMap(p => p.buckets || []).find(b => b.id === bucket)?.title;
  if (!REWRITE || !to || histMoveOff) return;
  srv('/history/move', { body: { task: +task, to } }).then(r => { if (r?.status === 404) histMoveOff = true; }).catch(() => {});
}
let histMoveOff = false;

export async function archiveTask(id) {
  const r = await srv('/archive/task', { body: { id } });
  if (!r) throw new Error('no connection');
  const data = await r.json().catch(() => null);
  if (r.ok && data?.path) return data;
  throw new Error({ 401: 'only the Boss can archive', 404: 'the archive service is not there yet' }[r.status] || data?.message || `the service answered ${r.status}`);
}

function failed(e) {
  toast(`Not saved: ${e.message}`);
  load(true).catch(() => {});
}

// Writes on one task (key = its id) run one after another (#657): a quick second press (move, then Undo) can no
// longer land before the first. Without a key, or with nothing running on it, fn starts at once as before.
const chains = new Map();
export function write(fn, key) {
  pendingWrites++;
  const go = async () => { try { await fn(); } catch (e) { failed(e); } finally { pendingWrites--; } };
  const prev = key != null ? chains.get(key) : null, run = prev ? prev.then(go) : go();
  if (key != null) { chains.set(key, run); run.then(() => { if (chains.get(key) === run) chains.delete(key); }); }
  return run;
}
