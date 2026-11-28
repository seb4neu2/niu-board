// Session windows (#223): a project's Claude session as a window, its screen and a typing line.
import { $, ACTIONS, byId, colorOf, esc, FILE_BASE, fileWins, ICON_HALF, ICON_MAX, ICON_MIN, projectOf, REWRITE, S, wide } from './state.js';
import { srv } from './api.js';
import { render, toast } from './render.js';
import { STREAM_LIVE_MS, streamOn } from './live.js';
import { renderTop } from './board.js';
import { closeMenus, placeNew, renderOverlay } from './windows.js';

// Session windows (#223): a project's Claude session as a window like a task's: its screen and a typing line.
// Server routes, only on the board's own address (the Boss's login only):
//   GET  /sessions              {"sessions": [{"name": "board", "title": "Board", "projects": [13], "state": "working|waiting|idle", "app": "<claude.ai link>|null",
//                                 "card": "457"|null, "card_title": "..."}],   (#457, Server #497: the card its conversation is for)
//                                "recent": [...]}   closed card conversations: not shown, the Boss wants running ones only (#457)
//   An old server sends no card: the rows then show the project only. Several cards of a project run at once (Server #618):
//   one row each (#627, name e.g. "board-627"), so a row's window id comes from its card, not its project.
//   GET  /session/<name>        {"state": "...", "screen": "<the terminal's last lines, plain text>", "at": "<ISO time>"}
//   POST /session/<name>/type   {"text": "..."} types it and Enter;  {"key": "Escape"} presses Esc
// A session window's id is below 0: minus (CARD_BASE + card) for a card's conversation (#627), else minus its first project's id.
export let sessList = null;
let sessNext = 0;
const screens = {};
const SESS_MS = 2500;
// #515: the terminal's rules (──── lines, also with a title in them) wrap into stacked broken lines on a phone: draw each as one thin line,
// fold runs of rules and blank lines into one, and swap ⏵ (a box in most phone fonts) for ›. Returns HTML, every line a <div>.
export function tidyScreen(text) {
  const out = [];
  let last = '';
  for (const raw of String(text ?? '').replace(/⏵/g, '›').split('\n')) {
    const l = raw.trimEnd();
    let kind = 'text', html;
    const t = /^\s*[─━═]{3,}\s+(\S.*?)\s*[─━═—-]*$/.exec(l);
    if (/^[\s─━═—_-]*$/.test(l) && /[─━═—_-]{6,}/.test(l)) { kind = 'rule'; html = '<div class="srule"></div>'; }
    else if (t) { kind = 'rule'; html = `<div class="srule ttl"><span>${esc(t[1])}</span></div>`; }
    else if (!l.trim()) { kind = 'blank'; html = '<div class="sblank"></div>'; }
    else html = `<div>${esc(l)}</div>`;
    if (t && kind === 'rule' && last === 'rule') out.pop();   // a title replaces the plain rule just before it
    else if (kind !== 'text' && last === kind) continue;
    if (kind === 'text' || last !== 'rule' || kind !== 'blank') { out.push(html); last = kind; }
  }
  while (out.length && /sblank/.test(out[out.length - 1])) out.pop();
  return out.join('');
}
const CARD_BASE = 1e6;
const sessId = s => { const n = parseInt(s.card, 10); return n > 0 ? -(CARD_BASE + n) : -s.projects[0]; };
export const sessOf = id => sessList?.find(s => sessId(s) === id);
export const isWin = id => id >= FILE_BASE ? !!fileWins[id] : id < 0 ? sessList === null || !!sessOf(id) : !!byId(id);
const cardOf = x => x?.card ? `#${x.card}${x.card_title ? ` ${x.card_title}` : ''}` : '';
export const winTitle = id => id >= FILE_BASE ? (fileWins[id]?.name || 'file') : id < 0 ? (cardOf(sessOf(id)) || `${sessOf(id)?.title || 'Claude'} session`) : byId(id).title;
export const winColor = id => id >= FILE_BASE ? colorOf(byId(fileWins[id]?.task) ? projectOf(byId(fileWins[id].task)) : S.projects[0]) : colorOf(S.projects.find(p => p.id === (id < 0 ? sessOf(id)?.projects[0] ?? -id : 0)) || projectOf(byId(id)));
export async function sessCall(path, body) {
  const r = await srv(path, body ? { body } : {});
  if (!r) throw new Error('No connection');
  if (!r.ok) throw new Error(r.status === 404 ? 'The session service is not there yet' : `The session service said ${r.status}`);
  return r.json();
}
export async function loadSessions(force) {
  if (!REWRITE || !S.token || (!force && Date.now() < sessNext)) return;
  sessNext = Date.now() + (streamOn ? STREAM_LIVE_MS : 60000);
  const got = await sessCall('/sessions').catch(() => null), list = got?.sessions;
  sessList = Array.isArray(list) ? list.filter(x => x?.name && x.projects?.length) : sessList || [];
  renderTop();
  renderOverlay();
}
const shownSess = () => (wide() ? S.wins.map(w => w.id) : [S.openId]).filter(id => id < 0 && sessOf(id));
export async function pollSessions() {
  for (const id of shownSess()) {
    const s = sessOf(id), x = await sessCall(`/session/${encodeURIComponent(s.name)}`).catch(() => null);
    if (!x) continue;
    screens[id] = x;
    s.state = x.state || s.state;
    const el = document.getElementById(`scr-${id}`);
    if (!el) continue;
    const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 30;
    const html = tidyScreen(x.screen);
    if (el.dataset.h !== html) { el.dataset.h = html; el.innerHTML = html; }
    if (atEnd) el.scrollTop = el.scrollHeight;
    const st = document.querySelector(`#win-${id} .sstate`);
    if (st) { st.className = `sstate ${s.state}`; st.querySelector('span').textContent = stateText(s.state); }
  }
}
setInterval(() => { if (S.token && !document.hidden) pollSessions(); }, SESS_MS);
const stateText = st => ({ working: 'working', waiting: 'waits for you', idle: 'idle' }[st] || 'connecting');
export function sessHtml(w, geo) {
  const s = sessOf(w.id), on = w.id === S.openId, x = screens[w.id];
  if (!s) return '';
  return `<aside class="panel sess${geo ? ' win' : ''}${on ? ' focus' : ''}${w.slot === 'F' ? ' full' : ''}" id="win-${w.id}" data-win="${w.id}" role="dialog" aria-label="${esc(s.title)} session" style="--pc:${winColor(w.id)};${geo}">
    <div class="p-top"><div class="p-head"><h3>${s.card ? `${esc(cardOf(s))} <small class="sproj">${esc(s.title)}</small>` : `${esc(s.title)} session`}</h3></div>
    <div class="p-acts"><span class="sstate ${esc(s.state || '')}"><i></i><span>${stateText(s.state)}</span></span><span class="wbtns">
      ${s.app ? `<a class="place sapp" href="${esc(s.app)}" target="_blank" rel="noopener">Open in app</a>` : ''}
      <button class="icon" data-act="minimize" data-id="${w.id}" aria-label="Minimize" title="Minimize to the bar at the bottom">${ICON_MIN}</button>
      <button class="icon maxb" data-act="maximize" data-id="${w.id}" aria-label="${w.slot === 'F' ? 'Back to its place' : 'Full screen'}">${w.slot === 'F' ? ICON_HALF : ICON_MAX}</button>
      <button class="icon" data-act="close" data-id="${w.id}" aria-label="Close">×</button></span></div></div>
    <div class="p-body sscr" id="scr-${w.id}">${x ? tidyScreen(x.screen) : 'Loading the screen…'}</div>
    <form class="stype" data-stype="${w.id}"><input name="say" placeholder="Message to the session, then Enter" aria-label="Message to the ${esc(s.title)} session" autocomplete="off" enterkeyhint="send">
      <button type="button" data-act="sesc" data-id="${w.id}" title="Press Esc in the session: stops what it is doing">Esc</button><button class="send" type="submit">Send</button></form></aside>`;
}
export async function openSess(id) {
  placeNew(id);
  S.wins.find(w => w.id === id).seen = Date.now();
  S.dock = S.dock.filter(x => x !== id);
  S.highlight = null; S.openId = id; S.picker = null; S.menuOpen = false; S.editing = false; S.listKey = null;
  render();
  await pollSessions();
  const el = document.getElementById(`scr-${id}`);
  if (el) el.scrollTop = el.scrollHeight;
  if (wide()) document.querySelector(`[data-stype="${id}"] input`)?.focus();
}

// a new server names each row's card; a row with card null has no conversation running (#457), an old server's rows all count
export const sessRunning = () => (sessList || []).filter(x => x.card || !('card' in x));
// #457: only the running conversations (live window); closed ones are not listed (the Boss).
// #627: each row has two buttons, Board (the session window here) and Claude (the conversation in the Claude app, gray with no link).
export function sessMenuHtml() {
  const run = sessRunning().map(x => `<div class="srow"><button class="sopen" data-act="restore" data-id="${sessId(x)}"><i class="sdot ${esc(x.state || '')}"></i>`
    + `<span class="st">${x.card ? `${esc(cardOf(x))}<small>${esc(x.title)}${x.branch ? ` · ${esc(x.branch)}` : ''}</small>` : esc(x.title)}</span></button>`
    + `<button class="sbtn" data-act="restore" data-id="${sessId(x)}" title="Open the session here: its screen and a typing line">Board</button>`
    + (x.app ? `<a class="sbtn" href="${esc(x.app)}" target="_blank" rel="noopener" title="Open this conversation in Claude">Claude</a>`
      : '<span class="sbtn off" title="No Claude link for this session yet">Claude</span>') + '</div>').join('');
  return run || '<div class="empty">No sessions running</div>';
}

Object.assign(ACTIONS, {
  // #457: always the list, whatever tab: one conversation per card, so the project no longer picks it
  sessopen() {
    const m = $('addmenu');
    if (!m.hidden) return closeMenus();
    closeMenus();
    const btn = $('sessb');
    m.innerHTML = sessMenuHtml();
    m.classList.add('sessmenu');
    m.style.left = `${Math.max(8, Math.min(btn.offsetLeft, btn.offsetParent.clientWidth - 388))}px`;
    m.hidden = false;
  },
  sesc(id) { const x = sessOf(id); if (x) sessCall(`/session/${encodeURIComponent(x.name)}/type`, { key: 'Escape' }).then(() => { toast('Esc pressed'); setTimeout(pollSessions, 600); }, e => toast(e.message)); },
});
