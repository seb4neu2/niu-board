// "Your turn" (#447): the queue of what waits for the Boss, one card at a time, with its keys.
import { AI_LOGINS } from './config.js';
import {
  ACTIONS, activity, ago, bucketTitle, byId, colorOf, DO_COL, esc, isDone, isRec, pending, PLAN_COL, plural, PRIO_NAMES, projectOf, REVIEW_COL, S, unread
} from './state.js';
import { call } from './api.js';
import { markSeen, pressDone } from './data.js';
import { clean, withoutAfter, withoutSuggest, withoutThen } from './desc.js';
import { archiveOf } from './files.js';
import { render, toast } from './render.js';
import { bareTitle, doneNote, inOrder, linesOf, noteHtml, order, suggestion } from './card.js';
import { commentHtml, compose, drafts, sendComment } from './comments.js';
import { alarm, alarmOf, askHtml, redNow, seeAlarm, silenceHtml, snoozeAlarm } from './live.js';
import { dotTasks, needsYou, seeRec } from './board.js';
import { listLine, openTask, renderOverlay } from './windows.js';

// "Your turn" queue (#447): one card at a time of what waits for the Boss, in four parts: Needs (To-Do with Needs, red
// cards first), Review (Claude_Done), New comments, then Mine (his own To-Do cards, not counted in the chip). Oldest
// first in each part; a card shows once, in its first part. Skip is per device and day: the card goes to the end.
// Every press but Skip marks the card's new comments read. Keys on a computer: D done (New: read), B back to Claude
// (Needs/Mine: → Do, or → Plan when Claude suggests it; Review: Back; New: send), S skip, ← → step, O open, Ctrl+Enter
// in the box = B, Esc leaves the box, Esc again closes.
const CLAUDE_COLS = [PLAN_COL, DO_COL, 'Doing', REVIEW_COL, 'Recurrent/Planned'];
const Q_PARTS = [
  ['needs', 'Needs', t => needsYou(t) || !!alarm(t)],
  ['review', 'Review', t => bucketTitle(t) === REVIEW_COL],
  ['new', 'New', t => unread(t).length > 0],
  ['mine', 'Mine', t => !isDone(t) && !isRec(t) && t.who.includes(S.me.id) && !CLAUDE_COLS.includes(bucketTitle(t))],
];
const redRank = t => redNow(t) ? 0 : alarmOf(t)?.kind === 'stuck' ? 2 : 1;   // #610: blocked on him first (not when skipped), stuck cards (a hint) last
const Q_SKIP = 'niu_q_skip', qDay = () => new Date().toDateString();
let qAt = 0, qCur = null, qSize = '', qFiltOpen = false;
// The Boss can drag the window's corner (CSS resize); the size is kept here, as a redraw rewrites the style
document.addEventListener('pointerup', () => {
  const el = document.querySelector('.queue');
  if (el && el.style.width) qSize = `width:${el.style.width};${el.style.height ? `height:${el.style.height};max-height:none;` : ''}`;
});
export let qList = false;
function qSkips() { try { const o = JSON.parse(localStorage.getItem(Q_SKIP) || 'null'); return o?.day === qDay() ? o.ids : []; } catch { return []; } }
// #583: filter by project and priority, and sort; per device, kept over reloads. qAll is unfiltered (the chip's count)
const Q_VIEW = 'niu_q_view';
const Q_PRIOS = [['all', 'Any priority', () => true], ['5', PRIO_NAMES[5], t => t.priority >= 5], ['3', `${PRIO_NAMES[3]}+`, t => t.priority >= 3], ['0', PRIO_NAMES[0], t => !t.priority]];
const Q_SORTS = [['default', 'Sort: Needs first'], ['prio', 'Sort: Priority'], ['new', 'Sort: Newest'], ['old', 'Sort: Oldest']];
function qView() {
  try { const o = JSON.parse(localStorage.getItem(Q_VIEW) || 'null') || {}; return { project: +o.project || 0, prio: Q_PRIOS.some(x => x[0] === o.prio) ? o.prio : 'all', sort: Q_SORTS.some(x => x[0] === o.sort) ? o.sort : 'default' }; }
  catch { return { project: 0, prio: 'all', sort: 'default' }; }
}
function qSetView(v) { try { localStorage.setItem(Q_VIEW, JSON.stringify({ ...qView(), ...v })); } catch {} qAt = 0; qCur = null; }
const qPass = (x, v) => (!v.project || x.t.p === v.project) && Q_PRIOS.find(p => p[0] === v.prio)[2](x.t);
export function qItems() {
  const v = qView(), sk = qSkips(), all = qAll().filter(x => qPass(x, v));
  if (v.sort === 'default') return all;
  const key = { prio: (a, b) => (b.t.priority > 0 ? b.t.priority : -1 + b.t.priority) - (a.t.priority > 0 ? a.t.priority : -1 + a.t.priority) || activity(a.t) - activity(b.t),
    new: (a, b) => activity(b.t) - activity(a.t), old: (a, b) => activity(a.t) - activity(b.t) }[v.sort];
  const sorted = [...all].sort(key), red = x => redNow(x.t);   // #610: red first in every sort, the sort inside
  return [...sorted.filter(red), ...sorted.filter(x => !red(x) && !sk.includes(x.t.id)), ...sorted.filter(x => !red(x) && sk.includes(x.t.id))];
}
export function qAll() {
  const seen = new Set(), out = [];
  for (const [kind, , f] of Q_PARTS) {
    const part = dotTasks(f).filter(t => !seen.has(t.id))
      .sort((a, b) => (kind === 'needs' ? redRank(a) - redRank(b) : 0) || activity(a) - activity(b));
    part.forEach(t => { seen.add(t.id); out.push({ t, kind }); });
  }
  const sk = qSkips();
  const red = x => redNow(x.t);   // a red card is never pushed back by an old skip; Skip on it snoozes it instead (#610)
  return [...out.filter(x => red(x) || !sk.includes(x.t.id)), ...sk.map(id => out.find(x => x.t.id === id)).filter(x => x && !red(x))];
}
// The "Your step" line (#158) of Claude's newest comment that has one
const STEP_LINE = /^\s*(?:Your step|Twój krok|Twoj krok)\s*:\s*(.+?)\s*$/iu;
function stepOf(t) {
  for (const c of [...(t.comments || [])].reverse()) {
    if (!AI_LOGINS.includes(c.author?.username)) continue;
    const m = linesOf(c).map(l => l.match(STEP_LINE)).find(Boolean);
    if (m) return { text: m[1], c };
  }
  return null;
}
export const stepLine = t => { const s = needsYou(t) && stepOf(t); return s ? `<div class="stepl" title="${esc(s.text)}">Your step: ${esc(s.text)}</div>` : ''; };
const qBtn = (t, to, label, cls = '') => `<button class="${cls}" data-act="qgo" data-id="${t.id}" data-to="${to}">${label}</button>`;
function qBody(t, kind) {
  seeAlarm(t);   // #610: met in the queue = seen, the chip stops pulsing for it
  const red = kind === 'needs' && !needsYou(t) ? alarm(t) : '';
  const sug = suggestion(t), box = red ? '' : compose(t, 'q', false);
  // #671: Send posts the box and leaves the card where it is (Needs: the main button)
  const moves = () => `${qBtn(t, 'plan', '→ Plan', sug === 'plan' ? 'sug' : '')}${qBtn(t, 'do', '→ Do', sug === 'do' ? 'sug' : '')}${qBtn(t, 'done', 'Done')}${qBtn(t, 'send', 'Send', kind === 'needs' ? 'qdone' : '')}`;
  if (red) return { body: `<div class="quiet${alarmOf(t)?.kind === 'stuck' ? ' amber' : redNow(t) ? '' : ' dim'}">${esc(red)}</div>${askHtml(t)}`, acts: `<button data-act="open" data-id="${t.id}">Open the task</button>` };
  if (kind === 'review') {
    const n = doneNote(t);
    return { body: `${silenceHtml(t)}<div class="dnote">${n ? noteHtml(n) : `<div class="none">${t.comments ? 'No ✅ Changed line yet: open it to see what was done' : 'Loading the comments…'}</div>`}</div>${box}`,
      acts: `${qBtn(t, 'done', 'Done', 'qdone')}${qBtn(t, 'back', 'Back to Claude')}${qBtn(t, 'send', 'Send')}` };
  }
  if (kind === 'new') {
    const ids = unread(t).map(n => n.comment), list = (t.comments || []).filter(c => ids.includes(c.id));
    return { body: `<div class="qtext">${list.map(c => commentHtml(c, t)).join('') || '<div class="none">Loading the comments…</div>'}</div>${box}`,
      acts: `${qBtn(t, 'read', 'Read', 'qdone')}${qBtn(t, 'send', 'Send')}` };
  }
  if (kind === 'needs') {
    const s = stepOf(t), c = s?.c || (t.comments || []).at(-1);
    return { body: `${s ? `<p class="step">Your step: ${esc(s.text)}</p>` : ''}${c ? `<div class="qtext">${commentHtml(c, t)}</div>` : t.comments ? '' : '<div class="none">Loading the comments…</div>'}${box}`, acts: moves() };
  }
  const desc = withoutAfter(withoutThen(withoutSuggest(archiveOf(t.desc).rest)));
  return { body: `${desc.trim() ? `<div class="qtext desc">${clean(desc, t)}</div>` : ''}${box}`, acts: moves() };
}
function qFilterHtml() {
  const v = qView(), all = qAll(), chip = (act, val, on, label, n) => `<button class="${on ? 'on' : ''}" data-act="${act}" data-v="${val}">${label}${n === undefined ? '' : ` ${n}`}</button>`;
  const projs = [...new Map(all.map(x => [x.t.p, projectOf(x.t)])).values()];
  const byPrio = all.filter(x => Q_PRIOS.find(p => p[0] === v.prio)[2](x.t)), byProj = all.filter(x => !v.project || x.t.p === v.project);
  // #671: on the phone the chips fold under one "Filter" button that names what is picked
  const pick = [v.project && projectOf({ p: v.project })?.title, v.prio !== 'all' && Q_PRIOS.find(p => p[0] === v.prio)[1], v.sort !== 'default' && Q_SORTS.find(x => x[0] === v.sort)[1].replace('Sort: ', '')].filter(Boolean);
  return `<button class="qftog${pick.length ? ' on' : ''}" data-act="qfilt" aria-expanded="${qFiltOpen}">Filter${pick.length ? `: ${esc(pick.join(' · '))}` : ''} ${qFiltOpen ? '▴' : '▾'}</button>`
    + `<div class="qfilter${qFiltOpen ? ' open' : ''}">${projs.length > 1 ? projs.map(p => chip('qproj', p.id, v.project === p.id, `<i style="background:${colorOf(p)}"></i>${esc(p.title)}`, byPrio.filter(x => x.t.p === p.id).length)).join('') : ''}`
    + Q_PRIOS.slice(1).map(([k, name, f]) => chip('qprio', k, v.prio === k, esc(name), byProj.filter(x => f(x.t)).length)).join('')
    + `<button class="qsort${v.sort === 'default' ? '' : ' on'}" data-act="qsort">${Q_SORTS.find(x => x[0] === v.sort)[1]}</button></div>`;
}
const qEmpty = () => { const v = qView(); return v.project || v.prio !== 'all' ? `<p class="rvempty">Nothing matches this filter. <button data-act="qclear">Clear</button></p>` : ''; };
export function qHtml() {
  const items = qItems(), head = n => `<div class="qhead"><h3>Your turn${n}</h3><button class="qx" data-act="close" aria-label="Close">×</button></div>`;
  if (!items.length) return `<div class="queue" role="dialog" aria-label="Your turn">${head('')}<div class="qbar">${qFilterHtml()}</div>${qEmpty() || '<p class="rvempty">Nothing waits for you 🎉</p>'}</div>`;
  let i = items.findIndex(x => x.t.id === qCur);
  if (i < 0) i = Math.min(qAt, items.length - 1);
  qAt = i; qCur = items[i].t.id;
  const { t, kind } = items[i], { body, acts } = qBody(t, kind);
  const parts = Q_PARTS.map(([k, name]) => { const c = items.filter(x => x.kind === k).length; return c ? `<span class="${k === kind ? 'on' : ''}">${name} ${c}</span>` : ''; }).join('');
  const where = [projectOf(t).title, bucketTitle(t), ago(activity(t))].map(esc).join(' · ');
  return `<div class="queue q-${kind}" role="dialog" aria-label="Your turn" style="--pc:${colorOf(projectOf(t))};${qSize}">${head(` · ${i + 1} of ${items.length}`)}
    <div class="qbar"><div class="qparts">${parts}</div>${qFilterHtml()}</div>
    <div class="rvcard${redNow(t) ? ' red' : alarmOf(t)?.kind === 'stuck' ? ' amber' : ''}"><div class="rvp"><i></i>${where}</div>
      <button class="rvtitle" data-act="open" data-id="${t.id}"><span class="tnum">#${t.id}</span>${esc(bareTitle(t))}</button>${body}</div>
    <div class="qacts">${acts}${qBtn(t, 'skip', 'Skip ›', 'qskip')}</div>
    <div class="qfoot"><button data-act="qstep" data-to="-1" aria-label="Previous">‹</button><button data-act="qstep" data-to="1" aria-label="Next">›</button><span class="qkeys">D done · B back · S skip · O open</span><button data-act="qlist">List</button></div></div>`;
}
export function qListHtml() {
  const items = qItems();
  return `<div class="list" role="dialog" aria-label="Your turn"><h3>Your turn</h3><div class="qbar">${qFilterHtml()}</div>${Q_PARTS.map(([k, name]) => {
    const part = items.filter(x => x.kind === k);
    return part.length ? `<h4>${name}</h4>${part.map(({ t: x }) => `<button data-act="jump" data-id="${x.id}" style="--pc:${colorOf(projectOf(x))}"><span class="tnum">#${x.id}</span>${esc(x.title)}${listLine(x)}</button>`).join('')}` : '';
  }).join('') || qEmpty() || '<p class="rvempty">Nothing waits for you 🎉</p>'}<button class="rvswitch" data-act="qlist">One at a time</button></div>`;
}
// The draft (text or files) of a task's box, sent as a comment; false when nothing was sent
const hasDraft = id => !!((drafts[id] || '').trim() || pending[id]?.length);
function qBox(t, msg) {
  const box = document.getElementById(`q-text-${t.id}`);
  box?.focus();
  toast(msg);
}
async function qAct(t, to) {
  const items = qItems(), kind = items.find(x => x.t.id === t.id)?.kind;
  if (to === 'skip') {
    const quiet = snoozeAlarm(t);   // #610: a red card is quiet for 12 h
    try { localStorage.setItem(Q_SKIP, JSON.stringify({ day: qDay(), ids: [...qSkips().filter(x => x !== t.id), t.id] })); } catch {}
    qCur = null;
    if (!quiet) return renderOverlay();
    render();   // the chip loses its red too
    return toast('Quiet for 12 h, unless Claude asks something new');
  }
  if ((to === 'back' || to === 'send') && !hasDraft(t.id)) return qBox(t, to === 'back' ? 'Say what is missing, then Back again' : 'Write the answer first');
  if (hasDraft(t.id) && to !== 'read' && !await sendComment(t.id)) return;
  const seen = unread(t);
  markSeen(seen);
  qCur = null;
  if (to === 'done') pressDone(t);
  else if (to === 'plan' || to === 'do') { if (!inOrder(t, to)) order(t, to); else render(); }
  else if (to === 'back') order(t, 'do');
  else if (to === 'read') {
    render();
    toast(`${plural(seen.length, 'comment')} marked read`, () => {
      S.notes.push(...seen);
      seen.forEach(n => call(`/notifications/${n.id}`, { method: 'POST', body: { read: false }, soft: true }).catch(() => {}));
      render();
    });
  } else render();
  if (to === 'send') toast('Answer sent');
  const undo = S.lastUndo;   // Undo shows the card again
  if (undo) S.lastUndo = () => { qCur = t.id; undo(); };
}
// Keys while the queue shows (true = handled)
export function qKey(e) {
  const t = byId(qCur), kind = qItems().find(x => x.t.id === qCur)?.kind;
  if (!t || e.altKey) return false;
  const inBox = e.target.closest?.('input, textarea, select, niu-box, [contenteditable]');
  const back = () => kind === 'review' ? 'back' : kind === 'new' ? 'send' : suggestion(t) === 'plan' ? 'plan' : 'do';
  const red = kind === 'needs' && !needsYou(t);
  if (inBox) {
    if (e.key === 'Escape') { e.preventDefault(); e.target.blur(); return true; }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !red) { e.preventDefault(); qAct(t, back()); return true; }
    return false;
  }
  if (e.ctrlKey || e.metaKey) return false;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const go = to => { e.preventDefault(); qAct(t, to); return true; };
  if (k === 's') return go('skip');
  if (k === 'o') { e.preventDefault(); openTask(t.id); return true; }
  if (k === 'ArrowLeft' || k === 'ArrowRight') { e.preventDefault(); ACTIONS.qstep(0, { dataset: { to: k === 'ArrowLeft' ? -1 : 1 } }); return true; }
  if (red) return false;
  if (k === 'd') return go(kind === 'new' ? 'read' : 'done');
  if (k === 'b') return go(back());
  return false;
}

Object.assign(ACTIONS, {
  dot(_, el) { if (el.dataset.id === 'rec') seeRec(); S.listKey = S.listKey === el.dataset.id ? null : el.dataset.id; S.openId = null; qAt = 0; qCur = null; renderOverlay(); },
  qgo(_, el, t) { qAct(t, el.dataset.to); },
  qstep(_, el) { const n = qItems().length; if (n) { qAt = ((qAt + +el.dataset.to) % n + n) % n; qCur = null; } renderOverlay(); },
  qproj(_, el) { qSetView({ project: qView().project === +el.dataset.v ? 0 : +el.dataset.v }); renderOverlay(); },
  qprio(_, el) { qSetView({ prio: qView().prio === el.dataset.v ? 'all' : el.dataset.v }); renderOverlay(); },
  qsort() { const i = Q_SORTS.findIndex(x => x[0] === qView().sort); qSetView({ sort: Q_SORTS[(i + 1) % Q_SORTS.length][0] }); renderOverlay(); },
  qfilt() { qFiltOpen = !qFiltOpen; renderOverlay(); },
  qclear() { qSetView({ project: 0, prio: 'all' }); renderOverlay(); },
  qlist() { qList = !qList; renderOverlay(); },
});
