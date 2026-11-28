// Task windows (#170, #340): slots and layout, the overlay that draws them, opening and focusing, the bottom bar.
import {
  $, ACTIONS, activity, ago, bucketTitle, byId, colorOf, FILE_BASE, commentBit, dayDiff, esc, isDone, isRec, projectOf, S, unread, wide
} from './state.js';
import { call } from './api.js';
import { allComments, load, markSeen, toTask } from './data.js';
import { stampZ, zoneOf } from './time.js';
import { morph, render, toast } from './render.js';
import { bareTitle } from './card.js';
import { alarm, seeAlarm, stateBit } from './live.js';
import { applyWidths, DOTS, dotTasks, recentNoClaude, renderTop } from './board.js';
import { isWin, openSess, sessList, sessOf, winColor, winTitle } from './sessions.js';
import { qHtml, qList, qListHtml } from './queue.js';
import { winHtml } from './task.js';
import { pinned, saveWins, spotNewWins, syncHist, toSpot, winBody } from './nav.js';
import { advFollow, renderAdv } from './advisor.js';
import { sharePick, sharePickHtml } from './share.js';

let refreshing = false;
// Task windows (#170, #340): on a computer tasks sit under the top bar, each in a slot (F = full, L/R/T/B = a
// half, TL/TR/BL/BR = a quarter); the board fills what is left. A task opens full screen on top of the others and
// never moves or resizes another window: only the Boss does (dragging a head snaps it to the third of the screen
// it is dropped on, or ⛶). Windows may overlap; the one looked at last is in front. The bar at the bottom has a
// tab per open or minimized task (front one lit); a window's size is kept while it is minimized and forgotten
// when it is closed. The phone shows one task at a time. All of it is remembered on this device.
export const WINS = 'niu-board-wins';
const SLOTS = { F: ['TL', 'TR', 'BL', 'BR'], L: ['TL', 'BL'], R: ['TR', 'BR'], T: ['TL', 'TR'], B: ['BL', 'BR'], TL: ['TL'], TR: ['TR'], BL: ['BL'], BR: ['BR'] };
const QUADS = ['TL', 'TR', 'BL', 'BR'];
const fits = (k, quads) => SLOTS[k].every(q => quads.includes(q));
export let tabs = [], mem = {}, pins = [], spots = {};
try { ({ wins: S.wins = [], dock: S.dock = [], tabs = [], mem = {}, pins = [], spots = {} } = JSON.parse(localStorage.getItem(WINS)) || {}); } catch {}

// The space under the top bar (and above the dock) that windows share with the board
function winArea() {
  const top = $('app').querySelector('header').getBoundingClientRect().bottom + 6;
  const bottom = innerHeight - (document.body.classList.contains('docked') ? document.querySelector('.dock')?.offsetHeight || 46 : 0);
  return { top, w: innerWidth - (parseFloat(document.body.style.getPropertyValue('--advw')) || 0), h: Math.max(200, bottom - top) };
}
function geoOf(slot) {
  const { top, w, h } = winArea(), g = 8, qs = SLOTS[slot];
  const x0 = qs.some(q => q[1] === 'L') ? 0 : w / 2, x1 = qs.some(q => q[1] === 'R') ? w : w / 2;
  const y0 = qs.some(q => q[0] === 'T') ? 0 : h / 2, y1 = qs.some(q => q[0] === 'B') ? h : h / 2;
  const l = x0 + (x0 ? g / 2 : g), r = x1 - (x1 < w ? g / 2 : g), t = y0 + (y0 ? g / 2 : 0), b = y1 - (y1 < h ? g / 2 : g);
  return `left:${l}px;top:${top + t}px;width:${r - l}px;height:${b - t}px`;
}
// The board takes the biggest free part: a free half (left first), else a free quarter, else it hides
function layoutBoard() {
  const body = document.body.style, on = wide() && S.wins.length > 0;
  const used = new Set(S.wins.filter(w => w.slot !== 'F').flatMap(w => SLOTS[w.slot]));
  const free = QUADS.filter(q => !used.has(q));
  const box = !on ? 'F' : ['L', 'R', 'B', 'T'].find(k => fits(k, free)) || free[0] || (S.wins.every(w => w.slot === 'F') ? 'F' : null);
  document.body.classList.toggle('noboard', box === null);
  document.body.classList.toggle('boxed', !!box && box !== 'F');
  const { w, h } = on ? winArea() : { w: 0, h: 0 }, qs = SLOTS[box || 'F'];
  body.setProperty('--bl', qs.some(q => q[1] === 'L') ? '0px' : `${w / 2}px`);
  body.setProperty('--br', qs.some(q => q[1] === 'R') ? '0px' : `${w / 2}px`);
  body.setProperty('--bt', qs.some(q => q[0] === 'T') ? '0px' : `${h / 2}px`);
  body.setProperty('--bb', qs.some(q => q[0] === 'B') ? '0px' : `${h / 2}px`);
  applyWidths();
}
export const lastSeen = () => S.wins.reduce((a, b) => (a?.seen || 0) >= (b.seen || 0) ? a : b, null)?.id ?? null;
export const dockAdd = id => { S.dock = [...S.dock.filter(x => x !== id), id]; if (!tabs.includes(id)) tabs.push(id); };
// A new window opens full screen (or at the size it had when minimized) on top; the others stay as they are
export function placeNew(id) {
  if (S.wins.some(w => w.id === id)) return;
  if (!tabs.includes(id)) tabs.push(id);
  if (!wide()) { S.wins.forEach(w => dockAdd(w.id)); S.wins = [{ id, slot: 'F' }]; return; }
  const m = mem[id];
  S.wins.push(m ? { id, slot: m.slot, prev: m.prev } : { id, slot: 'F' });
  delete mem[id];
}
// A window dropped on a slot takes it; the others keep theirs (they may now be behind it)
function dropTo(id, slot) {
  const w = S.wins.find(x => x.id === id);
  if (!w) return;
  if (w.slot !== slot) w.prev = w.slot;
  w.slot = slot;
}
// Front to back: which windows show (one fully under windows in front of it is left out)
export function stacked() {
  const order = [...S.wins].sort((a, b) => (b.seen || 0) - (a.seen || 0)), covered = new Set(), out = [];
  for (const w of order) {
    if (SLOTS[w.slot].every(q => covered.has(q))) continue;
    out.push(w);
    SLOTS[w.slot].forEach(q => covered.add(q));
  }
  return out.reverse();
}

// #197: one line under each title in the dots lists: where, created, last activity, due (red overdue, orange today)
export function listLine(x) {
  const c = x.created ? new Date(x.created) : null;
  const made = c ? c.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(c.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }) : '';
  const due = x.due && !isDone(x) ? `<b class="${dayDiff(x.due) < 0 ? 'late' : dayDiff(x.due) === 0 ? 'today' : ''}" title="${isRec(x) ? 'Next time' : 'Do at'}">${isRec(x) ? '↻' : '⏰'} ${esc(stampZ(x.due, zoneOf(x)))}</b>` : '';
  const red = alarm(x);
  if (red) return `<small><span class="where">${esc(projectOf(x).title)} · ${esc(bucketTitle(x))}</span><b class="late">${esc(red)}</b></small>`;
  return `<small><span class="where">${esc(projectOf(x).title)} · ${esc(bucketTitle(x))}</span>${made ? `<span title="Created">+${made}</span>` : ''}<span title="Last change or comment">${ago(activity(x))}</span>${stateBit(x)}${commentBit(x)}${due}</small>`;
}
export function renderOverlay() {
  S.wins = S.wins.filter(w => isWin(w.id));
  if (S.openId !== null && !S.wins.some(w => w.id === S.openId)) S.openId = lastSeen();
  S.dock = S.dock.filter(id => isWin(id) && (id > 0 || sessOf(id) || sessList === null) && !S.wins.some(w => w.id === id));
  pins = pins.filter(id => isWin(id) || sessList === null);
  pins.forEach(id => { if (!S.wins.some(w => w.id === id) && !S.dock.includes(id)) S.dock.push(id); });   // a pinned tab stays (#353)
  tabs = tabs.filter(id => S.wins.some(w => w.id === id) || S.dock.includes(id));
  [...S.wins.map(w => w.id), ...S.dock].forEach(id => { if (!tabs.includes(id)) tabs.push(id); });
  tabs = [...tabs.filter(id => pins.includes(id)), ...tabs.filter(id => !pins.includes(id))];
  for (const k of Object.keys(mem)) if (!S.dock.includes(+k)) delete mem[k];
  for (const k of Object.keys(spots)) if (!tabs.includes(+k)) delete spots[k];   // closing the tab forgets the spot (#453)
  saveWins();
  const barTabs = tabs.filter(id => id > 0 || sessOf(id)), bar = barTabs.length > 1 || S.dock.length > 0;
  document.body.classList.toggle('docked', bar);
  layoutBoard();
  let html = '';
  if (S.listKey) html += '<div class="scrim" data-act="close"></div>';
  const shownWins = wide() ? stacked() : S.wins.filter(w => w.id === S.openId);
  html += shownWins.map((w, i) => winHtml(w, wide() ? `${geoOf(w.slot)};z-index:${30 + Math.min(i, 8)}` : '')).join('');
  if (sharePick) html += sharePickHtml();
  if (S.listKey === 'queue') html += qList ? qListHtml() : qHtml();
  else if (S.listKey) {
    const [, label, , f] = DOTS.find(d => d[0] === S.listKey);
    html += `<div class="list" role="dialog" aria-label="${label}"><h3>${label}</h3>${S.listKey === 'recent' ? `<button class="rvswitch recentf" data-act="recentf" aria-pressed="${recentNoClaude}">${recentNoClaude ? "Show Claude's tasks" : "Hide Claude's tasks"}</button>` : ''}${dotTasks(f).map(x =>
      `<button data-act="jump" data-id="${x.id}" style="--pc:${colorOf(projectOf(x))}"><span class="tnum">#${x.id}</span>${esc(x.title)}${listLine(x)}</button>`).join('')}</div>`;
  }
  const front = shownWins[shownWins.length - 1]?.id ?? null;
  if (bar) html += `<nav class="dock" aria-label="Open tasks">${barTabs.map(id => {
    const min = S.dock.includes(id) && wide(), on = !S.dock.includes(id) && id === front;
    const pin = pins.includes(id);
    return `<span class="docktab${id < 0 ? ' sesstab' : ''}${on ? ' on' : ''}${min ? ' min' : ''}${pin ? ' pin' : ''}" data-tabid="${id}" style="--pc:${winColor(id)}"><button data-act="wtab" data-id="${id}" aria-current="${on}" title="${esc(winTitle(id))}${min ? ' (minimized)' : on ? ' (tap to minimize)' : ''}">${id >= FILE_BASE ? '📄 ' : id < 0 ? '▶ ' : `<span class="tnum">#${id}</span>`}${esc(id < 0 || id >= FILE_BASE ? winTitle(id) : bareTitle(byId(id)))}</button>${pin ? '' : `<button class="dockx" data-act="tabx" data-id="${id}" aria-label="Close ${esc(winTitle(id))}">×</button>`}</span>`;
  }).join('')}</nav>`;
  if (bar && S.tabMenu && barTabs.includes(S.tabMenu.id)) {
    const pin = pins.includes(S.tabMenu.id);
    html += `<div class="menu tabmenu" style="left:${Math.max(8, Math.min(S.tabMenu.x, innerWidth - 200))}px"><button data-act="tabpin" data-id="${S.tabMenu.id}">${pin ? 'Unpin' : '📌 Pin'}</button><button data-act="tabclose" data-id="${S.tabMenu.id}">${pin ? 'Unpin and close' : 'Close'}</button></div>`;
  }
  morph($('overlay'), html);
  const dk = document.querySelector('.dock');
  if (dk) document.body.style.setProperty('--dockh', `${dk.offsetHeight}px`);
  spotNewWins();
  syncHist();
  advFollow();
  renderAdv();
}

// The button and the pull at the end of a list: the whole board, and the open task with it
export async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    await load();
    if (S.openId !== null && byId(S.openId)) await openTask(S.openId);
    else if (S.openId !== null) ACTIONS.close();
    toast('Refreshed');
  } catch (e) { toast(e.message); }
  refreshing = false;
}

// The window being worked in: its menus, Esc and the link in the address bar
export function focusWin(id) {
  if (id !== S.openId) { S.picker = null; S.menuOpen = false; S.editing = false; S.confirmDelete = false; S.confirmArchive = false; }
  S.openId = id;
  const w = S.wins.find(x => x.id === id);
  if (w) w.seen = Date.now();
  if (id !== null) history.replaceState(history.state, '', `#${id}`); else clearLink();
  renderOverlay();
}

export function clearLink() {
  history.replaceState(history.state, '', location.pathname + location.search);
}

// a Markdown file window (#579): its text is already there (mdview.js), so it only comes to the front
function openFileWin(id) {
  placeNew(id);
  S.wins.find(w => w.id === id).seen = Date.now();
  S.dock = S.dock.filter(x => x !== id);
  S.highlight = null; S.openId = id; S.picker = null; S.menuOpen = false; S.editing = false; S.listKey = null;
  clearLink();
  render();
}

export async function openTask(id) {
  if (id >= FILE_BASE) return openFileWin(id);
  if (id < 0) return openSess(id);
  const t = byId(id);
  if (t) seeAlarm(t);   // #610: an opened red card no longer makes the chip pulse
  placeNew(id);
  S.wins.find(w => w.id === id).seen = Date.now();
  S.dock = S.dock.filter(x => x !== id);
  S.highlight = null; S.openId = id; S.picker = null; S.menuOpen = false; S.editing = false; S.confirmDelete = false; S.confirmArchive = false; S.listKey = null;
  history.replaceState(history.state, '', `#${id}`);
  render();
  const pb = winBody(id);
  if (t.comments) toSpot(id); else if (pb) pb.scrollTop = 0;
  try {
    const [comments, full] = await Promise.all([allComments(id), call(`/tasks/${id}`)]);
    const { title, desc, priority, due, labels: fresh, who } = toTask(full, projectOf(t), t.bucket);
    Object.assign(t, { title, desc, priority, due, labels: fresh, who, comments, files: full.attachments || [] });
    render();
    const body = document.querySelector(`#win-${id} .p-body`);
    if (S.openId === id && body && (pinned?.id !== id || Math.abs(body.scrollTop - pinned.at) < 2)) toSpot(id);
    markSeen(unread(t));
    renderTop();
  } catch (e) { toast(e.message); }
}

Object.assign(ACTIONS, {
  open(id) { openTask(id); },
  refresh() { refresh(); },
  minimize(id) {
    id = id || S.openId;
    const w = S.wins.find(x => x.id === id);
    if (!w) return;
    S.wins = S.wins.filter(x => x !== w);
    dockAdd(id);
    if (wide()) mem[id] = { slot: w.slot, prev: w.prev };
    focusWin(id === S.openId ? lastSeen() : S.openId);
  },
  maximize(id) {
    const w = S.wins.find(x => x.id === (id || S.openId));
    if (!w) return;
    if (w.slot === 'F') { const back = w.prev && w.prev !== 'F' ? w.prev : 'R'; dropTo(w.id, back); } else dropTo(w.id, 'F');
    focusWin(w.id);
  },
  restore(id) { openTask(id); },
  // A tab in the bar (wtab: "tab" is the phone's column tabs): a minimized task comes back, one behind comes to
  // the front, the front one minimizes
  wtab(id) {
    if (S.dock.includes(id) || !S.wins.some(w => w.id === id)) return openTask(id);
    const shown = wide() ? stacked() : S.wins.filter(w => w.id === S.openId);
    if (shown[shown.length - 1]?.id === id && id === S.openId) return ACTIONS.minimize(id);
    if (!wide()) return openTask(id);
    focusWin(id);
  },
  tabpin(id) { pins = pins.includes(id) ? pins.filter(x => x !== id) : [...pins, id]; S.tabMenu = null; renderOverlay(); },
  tabclose(id) { pins = pins.filter(x => x !== id); S.tabMenu = null; ACTIONS.tabx(id); },
  tabx(id) { if (S.wins.some(w => w.id === id)) ACTIONS.close(id); else ACTIONS.undock(id); },
  undock(id) { S.dock = S.dock.filter(x => x !== id); renderOverlay(); },
  close(id) {
    const shut = Number.isFinite(id) && id ? id : S.listKey ? null : S.openId;
    S.listKey = null;
    if (shut !== null) S.wins = S.wins.filter(w => w.id !== shut);
    if (shut !== null && pins.includes(shut)) dockAdd(shut);   // a pinned task closes to its tab (#353)
    focusWin(shut === S.openId || shut === null ? lastSeen() : S.openId);
  },
});

export function closeMenus() {
  $('acctmenu').hidden = true;
  $('addmenu').hidden = true;
  $('addmenu').classList.remove('sessmenu');
  $('acct').setAttribute('aria-expanded', 'false');
  $('addb')?.setAttribute('aria-expanded', 'false');
  $('findmenu').hidden = true;
  $('findb').setAttribute('aria-expanded', 'false');
}

// Windows (#170): a press in a window focuses it; dragging its head snaps it to a third of the screen
document.addEventListener('pointerdown', e => {
  const win = e.target.closest?.('.panel[data-win]');
  if (!win) return;
  const id = +win.dataset.win;
  if (id !== S.openId && !e.target.closest('[data-act="close"], [data-act="minimize"]')) focusWin(id);
  const head = e.target.closest('.p-head, .p-acts');
  if (!head || !wide() || e.button || e.target.closest('button, input, textarea, niu-box, .menu')) return;
  snap = { id, x: e.clientX, y: e.clientY, on: false, el: win, zone: null };
}, true);
let snap = null;
const ZONES = [['TL', 'T', 'TR'], ['L', 'F', 'R'], ['BL', 'B', 'BR']];
document.addEventListener('pointermove', e => {
  if (!snap) return;
  if (!snap.on) {
    if (Math.hypot(e.clientX - snap.x, e.clientY - snap.y) < 6) return;
    snap.on = true;
    snap.el.classList.add('dragging');
    document.body.insertAdjacentHTML('beforeend', '<div id="snapguide" aria-hidden="true"><i class="v"></i><i class="h"></i><b></b></div>');
  }
  snap.el.style.transform = `translate(${e.clientX - snap.x}px, ${e.clientY - snap.y}px)`;
  const { top, w, h } = winArea();
  const col = Math.min(2, Math.max(0, Math.floor(e.clientX / (w / 3)))), row = Math.min(2, Math.max(0, Math.floor((e.clientY - top) / (h / 3))));
  snap.zone = ZONES[row][col];
  const g = $('snapguide');
  g.style.setProperty('--top', `${top}px`);
  g.querySelector('b').setAttribute('style', geoOf(snap.zone));
});
document.addEventListener('pointerup', () => {
  if (!snap) return;
  const { on, id, zone, el } = snap;
  snap = null;
  $('snapguide')?.remove();
  el.classList.remove('dragging');
  el.style.transform = '';
  if (!on || !zone) return;
  S.swallowClick = true;
  setTimeout(() => { S.swallowClick = false; }, 300);
  dropTo(id, zone);
  focusWin(id);
});
addEventListener('resize', () => { if (S.wins.length) renderOverlay(); });

// The bottom bar's tabs (#353): drag one to move it (on the phone, hold it first); right-click, or hold without
// moving on the phone, opens Pin / Close. Pinned tabs stay at the left, in their project's colour, and stay after closing.
let tabDrag = null;
function tabAt(x) { return [...document.querySelectorAll('.dock .docktab')].find(el => { const r = el.getBoundingClientRect(); return x >= r.left && x <= r.right; }); }
function tabMove(x) {
  const over = tabAt(x), id = tabDrag.id;
  if (!over || +over.dataset.tabid === id) return;
  const to = +over.dataset.tabid;
  if (pins.includes(to) !== pins.includes(id)) return;   // pinned and loose tabs keep to their own group
  const from = tabs.indexOf(id), at = tabs.indexOf(to);
  tabs.splice(from, 1);
  tabs.splice(at, 0, id);
  renderOverlay();
}
function tabMenuAt(id, x) { S.tabMenu = { id, x: x - 40 }; renderOverlay(); }
document.addEventListener('contextmenu', e => {
  const t = e.target.closest?.('.dock .docktab');
  if (!t) return;
  e.preventDefault();
  tabMenuAt(+t.dataset.tabid, e.clientX);
});
document.addEventListener('mousedown', e => {
  const t = e.target.closest?.('.dock .docktab');
  if (!t || e.button || e.target.closest('.dockx')) return;
  tabDrag = { id: +t.dataset.tabid, x: e.clientX, moved: false };
});
document.addEventListener('mousemove', e => {
  if (!tabDrag || tabDrag.touch) return;
  if (!tabDrag.moved && Math.abs(e.clientX - tabDrag.x) < 6) return;
  tabDrag.moved = true;
  document.body.classList.add('tabdragging');
  tabMove(e.clientX);
});
document.addEventListener('mouseup', () => {
  if (tabDrag?.moved) { S.swallowClick = true; setTimeout(() => { S.swallowClick = false; }, 300); }
  if (tabDrag && !tabDrag.touch) { tabDrag = null; document.body.classList.remove('tabdragging'); }
});
document.addEventListener('touchstart', e => {
  const t = e.target.closest?.('.dock .docktab');
  if (!t || e.touches.length > 1 || e.target.closest('.dockx')) return;
  const x = e.touches[0].clientX, y = e.touches[0].clientY;
  tabDrag = { id: +t.dataset.tabid, x, y, touch: true, armed: false, moved: false };
  tabDrag.timer = setTimeout(() => { if (tabDrag) { tabDrag.armed = true; document.body.classList.add('tabdragging'); navigator.vibrate?.(15); } }, 450);
}, { passive: true });
document.addEventListener('touchmove', e => {
  if (!tabDrag?.touch) return;
  const p = e.touches[0];
  if (!tabDrag.armed) { if (Math.hypot(p.clientX - tabDrag.x, p.clientY - tabDrag.y) > 8) { clearTimeout(tabDrag.timer); tabDrag = null; } return; }
  e.preventDefault();
  if (Math.abs(p.clientX - tabDrag.x) > 6) tabDrag.moved = true;
  if (tabDrag.moved) tabMove(p.clientX);
}, { passive: false });
document.addEventListener('touchend', e => {
  if (!tabDrag?.touch) return;
  clearTimeout(tabDrag.timer);
  const d = tabDrag;
  tabDrag = null;
  document.body.classList.remove('tabdragging');
  if (!d.armed) return;
  e.preventDefault();   // no tap after a hold
  S.swallowClick = true; setTimeout(() => { S.swallowClick = false; }, 400);
  if (!d.moved) tabMenuAt(d.id, d.x);
});
