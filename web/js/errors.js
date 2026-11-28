// Error reports from this device (#666, Server #668): a JS error on the Boss's phone was invisible to us (the tests
// run in a simulated browser only). Every uncaught error and unhandled rejection is kept here, the last 5 in
// localStorage `niu_errors` (the ⋯ menu lists them: account.js), and sent once a day each to the Server's
// POST /log/error {at, msg, src, stack, v, page, device, n} (the board's own address only; a 404 stops the sending for this page).
// index.html loads this file on its own, before main.js: a module that fails to load stops main.js's whole graph,
// and that is the error we most need. So it imports only state.js (+ config.js) and reaches api.js when it sends.
import { REWRITE, S } from './state.js';

const KEY = 'niu_errors', MAX = 5, DAY = 864e5, PAGE_MAX = 10;
// browser noise, not ours: a resize loop warning, an error from another origin or an extension (no file, no line)
const NOISE = /^ResizeObserver loop|^Script error\.?$/;

let list = [];
try { list = JSON.parse(localStorage.getItem(KEY)) || []; } catch { list = []; }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {} };

export const errorList = () => list;
export function clearErrors() { list = []; save(); }

export function deviceName() {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'Linux';
  return `${os} · ${/Edg\//.test(ua) ? 'Edge' : /Firefox/.test(ua) ? 'Firefox' : /Chrome/.test(ua) ? 'Chrome' : 'Safari'}`;
}

const own = s => String(s || '').split(location.origin).join('');   // our files by their path only
// one error: the same message from the same place again only counts up (×n) and is sent again after a day
export function noteError(msg, src = '', stack = '') {
  msg = String(msg || '').trim().slice(0, 300);
  if (!msg || NOISE.test(msg) || (src && !src.startsWith(location.origin) && !src.startsWith('/'))) return;
  src = own(src).slice(0, 200);
  const at = Date.now(), page = `${location.pathname}${S.openId ? ` #${S.openId}` : ''} · ${innerWidth}×${innerHeight}`;
  const old = list.find(e => e.msg === msg && e.src === src);
  if (old) list.splice(list.indexOf(old), 1);
  list.unshift({ ...old, at, msg, src, stack: own(stack).slice(0, 1500), v: S.version || old?.v || '', page, device: deviceName(), n: (old?.n || 0) + 1 });
  list.length = Math.min(list.length, MAX);
  save();
  sendErrors();
}

let off = false, busy = false, sentHere = 0;
// plain = the board never started (main.js's modules did not load, so no login and no api.js): a bare POST with
// the key kept on this device, if any (none with the fingerprint lock); the server may refuse it, the list stays.
export async function sendErrors(plain = false) {
  if (!REWRITE || off || busy || S.offline || (!S.token && !plain)) return;
  const due = list.filter(e => !e.sent || Date.now() - e.sent > DAY);
  if (!due.length || sentHere >= PAGE_MAX) return;
  busy = true;
  try {
    const post = S.token ? (await import('./api.js')).srv : bare;
    for (const e of due) {
      if (sentHere++ >= PAGE_MAX) break;
      const { sent, ...body } = e;
      const r = await post('/log/error', { body: { ...body, at: new Date(e.at).toISOString() } });
      if (r?.status === 404 || (!S.token && r?.status === 401)) { off = true; break; }
      if (!r?.ok) break;   // no connection or refused: tried again with the next error or when the tab comes back
      e.sent = Date.now();
      save();
    }
  } catch {} finally { busy = false; }
}
function bare(path, { body }) {
  let key = null;
  try { key = localStorage.getItem('token'); } catch {}
  const headers = { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) };
  return fetch(path, { method: 'POST', headers, body: JSON.stringify(body) }).catch(() => null);
}

addEventListener('error', e => noteError(e.message || e.error?.message, e.filename, e.error?.stack));
addEventListener('unhandledrejection', e => {
  const r = e.reason;
  let text;
  try { text = typeof r === 'string' ? r : JSON.stringify(r) ?? String(r); } catch { text = String(r); }
  noteError(r instanceof Error ? `${r.name}: ${r.message}` : `Unhandled rejection: ${text}`, '', r?.stack);
});
// what could not go out (before the login, offline, the server not answering) goes when the tab is back
document.addEventListener('visibilitychange', () => { if (!document.hidden) sendErrors(); });
addEventListener('online', () => sendErrors());
setTimeout(() => sendErrors(!S.me && !document.querySelector('.card')), 15e3);   // no user and no board by then: it did not start
