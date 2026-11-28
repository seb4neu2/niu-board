// The reload bar and the last board offline (#327).
// 1) "New version, tap to reload": web/version.json ({"v": the commit of web/}, written by tests/version-hook after
//    every commit, merge or checkout of the served folder, never committed) is read when the board starts, every
//    5 minutes and when the tab comes back; another value shows an orange bar. It never reloads by itself.
// 2) The last board, read only: after every good load() a copy (projects, labels, the tasks with the comments already
//    read, the user) goes to IndexedDB on this device. Vikunja down or no network (fetch fails or 502/503/504: e.offline
//    from api.js) = the board draws that copy, a gray bar says from when, call() and srv() refuse every write, and it
//    tries again every 30 s and when the device is back online. Log out deletes the copy. The page's own files come
//    from sw.js's cache when there is no network (the board's own address only, where the service worker runs).
import { $, ACTIONS, S } from './state.js';
import { render } from './render.js';
import { load } from './data.js';
import { loadZones, stampZ } from './time.js';
import { saveDrafts } from './comments.js';

// --- the reload bar
let version = null;
export async function checkVersion() {
  const r = await fetch('version.json', { cache: 'no-store' }).catch(() => null);
  const v = r?.ok ? (await r.json().catch(() => null))?.v : null;
  if (!v) return;
  if (version === null) S.version = version = v;   // #666: error reports say which version ran
  $('newver').hidden = v === version;
}
setInterval(() => { if (!document.hidden) checkVersion(); }, 5 * 60e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkVersion(); });

// --- the copy in IndexedDB (one record, "last")
const db = () => new Promise((ok, no) => {
  const r = indexedDB.open('niu-board', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('snap');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
async function snapDo(mode, f) {
  const d = await db();
  try {
    return await new Promise((ok, no) => {
      const tx = d.transaction('snap', mode), req = f(tx.objectStore('snap'));
      tx.oncomplete = () => ok(req.result);
      tx.onerror = tx.onabort = () => no(tx.error);
    });
  } finally { d.close(); }
}
let saving = false;
// end of a good load(): keep the copy, and the board is live again
export function snapSave() {
  if (S.offline) backOnline();
  if (saving || !S.me || !window.indexedDB) return;
  saving = true;
  const snap = { at: S.snapAt = Date.now(), me: S.me, claude: S.claude, labels: S.labels, projects: S.projects, tasks: S.tasks };
  snapDo('readwrite', st => st.put(snap, 'last')).catch(() => {}).finally(() => { saving = false; });
}
export const snapDrop = () => (window.indexedDB ? snapDo('readwrite', st => st.delete('last')).catch(() => {}) : Promise.resolve());

// --- offline and back
function bar() {
  $('offbar').hidden = !S.offline;
  $('offbar').textContent = S.offline ? `Offline · board from ${stampZ(S.offline)} · read only` : '';
  document.body.classList.toggle('offline', !!S.offline);
}
// a load() that failed with no connection: keep what is on screen and say so
export function goOffline(e) {
  if (!e?.offline || !S.me) return;
  if (!S.offline) { S.offline = S.snapAt || Date.now(); bar(); }
}
// the board did not start (no connection at all): draw the last copy; false = there is none
export async function startOffline() {
  const snap = window.indexedDB ? await snapDo('readonly', st => st.get('last')).catch(() => null) : null;
  if (!snap?.me) return false;
  Object.assign(S, { me: snap.me, claude: snap.claude || S.claude, labels: snap.labels || [], projects: snap.projects || [], tasks: snap.tasks || [], notes: [] });
  S.snapAt = snap.at; S.offline = snap.at; S.snapStart = true;
  if (!S.projects.some(p => p.id === S.project)) S.project = S.projects[0]?.id ?? null;
  $('login').hidden = true;
  $('app').hidden = false;
  bar();
  render();
  return true;
}
function backOnline() {
  S.offline = 0;
  bar();
  if (S.snapStart) { S.snapStart = false; loadZones(); }
}
const retry = () => { if (S.offline && S.token && !document.hidden) load().catch(() => {}); };
setInterval(retry, 30e3);
addEventListener('online', retry);

Object.assign(ACTIONS, {
  reloadnew() { saveDrafts(); location.reload(); },
});
