// Getting to a task and back: the browser's Back, the reading spot of each open task, task links.
import { ALL_HIDE } from './config.js';
import { ACTIONS, byId, S, wide } from './state.js';
import { call } from './api.js';
import { toTask } from './data.js';
import { closeViewer, viewer } from './files.js';
import { toast } from './render.js';
import { histOpen } from './history.js';
import { closeT, tpop } from './timepop.js';
import { focusWin, lastSeen, mem, openTask, pins, renderOverlay, spots, tabs, WINS } from './windows.js';

// Back (#179): one browser history step per open task window (and the dots list), so the phone's Back closes
// what is in front and only leaves the board when nothing is open. history.state.niu = steps on top of the board.
let histGoing = false;
const histDepth = () => history.state?.niu || 0;
const shownCount = () => (wide() ? S.wins.length : S.wins.some(w => w.id === S.openId) ? 1 : 0) + (S.listKey ? 1 : 0);
export function syncHist() {
  if (histGoing) return;
  const want = shownCount(), have = histDepth(), url = S.openId !== null ? `#${S.openId}` : location.pathname + location.search;
  if (want > have) {
    if (!have) history.replaceState({ niu: 0 }, '', location.pathname + location.search);
    for (let n = have + 1; n <= want; n++) history.pushState({ niu: n }, '', url);
  } else if (want < have) { histGoing = true; history.go(want - have); }
}
addEventListener('popstate', () => {
  if (histGoing) { histGoing = false; syncHist(); return; }
  const popup = viewer || tpop || S.menuOpen || S.picker !== null;
  if (popup) {
    if (viewer) closeViewer();
    if (tpop) closeT();
    S.menuOpen = false; S.picker = null; S.confirmDelete = false; S.confirmArchive = false;
    histGoing = true;
    history.go(1);
    renderOverlay();
    return;
  }
  const want = histDepth();
  let guard = 8;
  while (shownCount() > want && guard--) {
    if (S.listKey) { S.listKey = null; continue; }
    const front = S.openId !== null && S.wins.some(w => w.id === S.openId) ? S.openId : lastSeen();
    S.wins = S.wins.filter(w => w.id !== front);
    if (S.openId === front) S.openId = lastSeen();
    const prev = backTo.get(front);
    backTo.delete(front);
    if (prev && !wide() && byId(prev) && !S.wins.length) { openTask(prev); return; }
  }
  focusWin(S.openId);
});

// Starts at the top of the last comment; images arriving later don't push it away, unless he scrolled
export let pinned = null;
export const winBody = id => document.querySelector(`#win-${id} .p-body`);
function holdAt(id, place) {
  const body = winBody(id);
  if (!body || !place(body)) return false;
  pinned = { id, at: body.scrollTop };
  body.querySelectorAll('img:not([src])').forEach(img => img.addEventListener('load', () => {
    if (S.openId === id && body.isConnected && pinned?.id === id && Math.abs(body.scrollTop - pinned.at) < 2) { place(body); pinned = { id, at: body.scrollTop }; }
  }, { once: true }));
  return true;
}
function toLastComment(id) {
  holdAt(id, body => {
    const last = [...body.querySelectorAll(':scope > .comment')].at(-1);
    if (last) body.scrollTop += last.getBoundingClientRect().top - body.getBoundingClientRect().top - 12;
    return !!last;
  });
}

// #453: the reading spot of each task with a tab: the first comment in view and how far into it (pictures
// load later, so not bare pixels), and the newest comment he has had in front of him (`seen`, for the ↓ N new pill).
// Back in the task he is where he left it; at the end (or first open) it goes to the last comment as before.
const maxCid = t => Math.max(0, ...(t?.comments || []).map(c => c.id || 0));
export function saveWins() { try { localStorage.setItem(WINS, JSON.stringify({ wins: S.wins, dock: S.dock, tabs, mem, pins, spots })); } catch {} }
function noteSpot(id) {
  const body = winBody(id), t = byId(id);
  if (!body || !t?.comments || histOpen.has(id)) return;
  const top = body.getBoundingClientRect().top, end = body.scrollTop + body.clientHeight >= body.scrollHeight - 30;
  const c = [...body.querySelectorAll(':scope > .comment[data-cid]')].find(x => x.getBoundingClientRect().bottom > top + 1);
  const was = spots[id], seen = end ? maxCid(t) : was?.seen ?? maxCid(t);
  spots[id] = c && !end ? { cid: +c.dataset.cid, off: Math.round(top - c.getBoundingClientRect().top), seen } : { top: Math.round(body.scrollTop), end, seen };
  if (seen !== was?.seen) body.querySelector('.newpill')?.remove();
}
// A window body drawn fresh (another task was in front, then closed, Back, minimized…) starts wherever the
// browser puts it: it records no spot until toSpot has put it back or he touches it himself, so a redraw can
// never overwrite his place with the top.
const restored = new WeakSet();
for (const ev of ['wheel', 'touchstart', 'keydown', 'pointerdown']) document.addEventListener(ev, e => {
  const b = e.target.closest?.('.panel[data-win]')?.querySelector(':scope .p-body');
  if (b) restored.add(b);
}, { capture: true, passive: true });
// After each redraw of the windows: a task window that was not on screen gets its spot back (every way back to it).
export function spotNewWins() {
  document.querySelectorAll('#overlay .panel[data-win] .p-body').forEach(b => {
    const id = +b.closest('.panel').dataset.win;
    if (id > 0 && !restored.has(b) && byId(id)?.comments) toSpot(id);
  });
}
let spotTimer = 0;
document.addEventListener('scroll', e => {
  const id = +e.target.closest?.('.panel[data-win]')?.dataset.win;
  if (!(id > 0) || !e.target.matches('.p-body') || !restored.has(e.target)) return;
  clearTimeout(spotTimer);
  spotTimer = setTimeout(() => { noteSpot(id); saveWins(); }, 150);
}, { capture: true, passive: true });
export function toSpot(id) {
  const sp = spots[id], b = winBody(id);
  if (b) restored.add(b);
  if (sp?.end) { sp.seen = maxCid(byId(id)); winBody(id)?.querySelector('.newpill')?.remove(); }   // he was at the end: the new ones are what he reads next
  if (!sp || sp.end) return toLastComment(id);
  const ok = holdAt(id, body => {
    const c = sp.cid && body.querySelector(`:scope > .comment[data-cid="${sp.cid}"]`);
    if (c) body.scrollTop += c.getBoundingClientRect().top - body.getBoundingClientRect().top + sp.off;
    else if (!sp.cid) body.scrollTop = sp.top;
    return !!c || !sp.cid;
  });
  if (!ok) toLastComment(id);   // that comment is gone
}
export function newPill(t) {
  const sp = spots[t.id], n = sp ? (t.comments || []).filter(c => c.id > sp.seen).length : 0;
  return n ? `<button class="newpill" data-act="tonew" data-id="${t.id}">↓ ${n} new</button>` : '';
}

// <board address>/#26 opens task 26
export function openFromLink(id = +location.hash.match(/^#(\d+)$/)?.[1]) {
  if (!id) return;
  const t = byId(id);
  if (t && t.p !== S.project && !ALL_HIDE.includes(t.p)) ACTIONS.project(t.p);
  openLinked(id);
}

// A task link (#239): opens the task as a window. One the board didn't load (older than the newest 50 of its
// column, or in a hidden project) is fetched alone and kept in `extra` while its window or dock tab exists.
export const extra = new Map();
const backTo = new Map();
export async function openLinked(id) {
  if (!wide() && S.openId !== null && S.openId !== id) backTo.set(id, S.openId);   // phone: Back returns to the task it came from
  if (byId(id)) return openTask(id);
  const raw = await call(`/tasks/${id}`, { soft: true }).catch(() => null);
  const p = raw && S.projects.find(x => x.id === raw.project_id);
  if (!p) return toast(`Task #${id} not found`);
  const t = toTask(raw, p, raw.bucket_id || 0);
  extra.set(id, t);
  if (!byId(id)) S.tasks.push(t);
  openTask(id);
}

Object.assign(ACTIONS, {
  olink(id) { openLinked(id); },
  // #453: the ↓ N new pill: to the first comment he has not had in view
  tonew(id) {
    const sp = spots[id], body = winBody(id), c = sp && [...(body?.querySelectorAll(':scope > .comment[data-cid]') || [])].find(x => +x.dataset.cid > sp.seen);
    if (c) body.scrollTo({ top: body.scrollTop + c.getBoundingClientRect().top - body.getBoundingClientRect().top - 12, behavior: 'smooth' });
    if (sp) sp.seen = maxCid(byId(id));
    body?.querySelector('.newpill')?.remove();
    saveWins();
  },
  mother(id) { openLinked(id); },
});

window.addEventListener('hashchange', () => { if (!history.state || !('niu' in history.state)) openFromLink(); });
