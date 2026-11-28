// The overview: the top bar with its chips and projects, the filter row, the columns and their cards, and the
// columns' own moves (fold, width, order, drag a card).
import { ALL_HIDE } from './config.js';
import {
  $, ACTIONS, activity, ALL, ALL_COLS, bucketTitle, byId, CHEV, colIdOf, colorOf, current, dayDiff, esc, expanded, hasLabel, HOLD_MS, isDone,
  isLate, isRec, LATER, MINE_LABEL, NEEDS_LABEL, projectOf, REVIEW_COL, S, store, wide
} from './state.js';
import { call, write } from './api.js';
import { ensureComments, load, markSeen, seenInThread, setTask } from './data.js';
import { framed, once } from './desc.js';
import { morph, render, toast } from './render.js';
import { card, labelOf, small, tagRank, topicIds } from './card.js';
import { alarmOf, alarmSeen, queue, queueRank, redNow } from './live.js';
import { askRecDone } from './timepop.js';
import { sessRunning } from './sessions.js';
import { qAll } from './queue.js';
import { closeMenus, dockAdd, focusWin, mem, renderOverlay } from './windows.js';
import { ADV_LOGO, advOk, advOn } from './advisor.js';

export const needsYou = t => !isDone(t) && hasLabel(t, NEEDS_LABEL);
// Recent (#410): not done, touched or created in the last 7 days; "by Claude" = its newest comment is Claude's (no comments: Claude created it)
const RECENT_MS = 7 * 864e5;
export let recentNoClaude = LS_RECENT_GET();
function LS_RECENT_GET() { try { return localStorage.getItem('niu_recent_noclaude') === '1'; } catch { return false; } }
const byClaudeLast = t => { const c = (t.comments || [])[(t.comments || []).length - 1]; return c ? c.author?.id === S.claude.id : t.by === S.claude.id; };
export const DOTS = [
  ['recent', 'Recent tasks', '🕘 Recent', t => !isDone(t) && Date.now() - activity(t) < RECENT_MS && !(recentNoClaude && byClaudeLast(t))],
  ['queue', 'Your turn', 'Your turn', null],   // #447: Needs, Review, New and Mine in one queue (qItems)
  ['due', 'Due today or overdue', 'Due', t => !isDone(t) && !isRec(t) && t.due !== null && dayDiff(t.due) <= 0],
  ['rec', 'Your recurring tasks due', '↻', t => isRec(t) && t.who.includes(S.me.id) && t.due !== null && dayDiff(t.due) <= 0],
  ['work', 'Claude is working on', 'Claude', t => bucketTitle(t) === 'Doing' && t.who.includes(S.claude.id)],
];
export let addingProject = false, addingColumn = false;
let widths = [];
export let gripDrag = null;

// The filter row (#158): the labels in this project's tasks; any chosen label shows a card. Per project, per device.
const FILTER = 'niu-board-filter';
const filterOf = pid => once('filters', () => { try { return JSON.parse(store.get(FILTER) || '{}'); } catch { return {}; } })[pid] || [];
function setFilter(pid, list) {
  let all = {};
  try { all = JSON.parse(store.get(FILTER) || '{}'); } catch {}
  if (list.length) all[pid] = list; else delete all[pid];
  store.set(FILTER, JSON.stringify(all));
}
// In All the list also holds chosen projects as "p5"
const shown = t => {
  const f = filterOf(S.project === ALL ? ALL : t.p), ls = f.filter(x => typeof x === 'number'), ps = f.filter(x => typeof x === 'string');
  return (!ls.length || t.labels.some(id => ls.includes(id))) && (!ps.length || ps.includes(`p${t.p}`));
};

function renderFilter() {
  const p = current(), el = $('lblbar');
  if (!el) return;
  const list = p ? boardTasks().filter(t => !isDone(t)) : [];
  const count = {};
  list.forEach(t => topicIds(t).forEach(id => { count[id] = (count[id] || 0) + 1; }));
  const chosen = p ? filterOf(p.id) : [];
  chosen.filter(x => typeof x === 'number').forEach(id => { count[id] ||= 0; });
  // All: a chip per project, after the labels
  const pcount = {};
  if (p?.all) list.forEach(t => { pcount[t.p] = (pcount[t.p] || 0) + 1; });
  const pids = byActivity().filter(x => pcount[x.id] || chosen.includes(`p${x.id}`));
  const pchips = pids.map(x => `<button class="chip proj${chosen.includes(`p${x.id}`) ? ' on' : ''}" data-act="pfilter" data-id="${x.id}" aria-pressed="${chosen.includes(`p${x.id}`)}" style="--c:${colorOf(x)}"><i></i>${esc(x.title)} <b>${pcount[x.id] || 0}</b></button>`).join('');
  const ids = Object.keys(count).map(Number).filter(id => labelOf(id))
    .sort((a, b) => tagRank(labelOf(a)) - tagRank(labelOf(b)) || count[b] - count[a] || labelOf(a).title.localeCompare(labelOf(b).title));
  el.hidden = !ids.length && !pids.length;
  morph(el, ids.length || pids.length ? `<button class="chip${chosen.length ? '' : ' on'}" data-act="filter" data-id="0" aria-pressed="${!chosen.length}">All</button>${pchips}${pchips && ids.length ? '<span class="sep" aria-hidden="true"></span>' : ''}${ids.map(id => {
    const l = labelOf(id), c = [NEEDS_LABEL, MINE_LABEL].includes(l.title) ? 'var(--orange)' : `#${esc(l.hex_color || '9aa7b8')}`;
    return `<button class="chip${chosen.includes(id) ? ' on' : ''}" data-act="filter" data-id="${id}" aria-pressed="${chosen.includes(id)}" style="--c:${c}"><i></i>${esc(l.title === NEEDS_LABEL ? 'Needs you' : l.title)} <b>${count[id]}</b></button>`;
  }).join('')}` : '');
}

const boardTasks = () => S.tasks.filter(t => S.project === ALL ? !ALL_HIDE.includes(t.p) : t.p === S.project);
// Violet ↻ chip (#624): it flashes only for a due recurring card not yet seen on this device (the chip pressed);
// a next due time is new again. Kept per device: {task: due}.
const REC_SEEN = 'niu_rec_seen';
function recSeenMap() { try { return JSON.parse(localStorage.getItem(REC_SEEN) || '{}') || {}; } catch { return {}; } }
export const recFresh = t => isLate(t) && recSeenMap()[t.id] !== t.due;
export function seeRec() {
  const m = {};
  for (const t of S.tasks) if (isRec(t) && isLate(t)) m[t.id] = t.due;
  try { localStorage.setItem(REC_SEEN, JSON.stringify(m)); } catch {}
}
export const dotTasks = f => S.tasks.filter(t => t.priority !== LATER && f(t)).sort((a, b) => activity(b) - activity(a));
const allExpanded = () => boardTasks().length > 0 && boardTasks().every(t => expanded.has(t.id));

// The project bar (#91): the project with the latest new task, comment or move first
const lastActivity = p => once('pact', () => { const m = new Map(); for (const t of S.tasks) m.set(t.p, Math.max(m.get(t.p) || 0, activity(t))); return m; }).get(p.id) || 0;
const byActivity = () => [...S.projects].sort((a, b) => lastActivity(b) - lastActivity(a) || a.id - b.id);

export function renderTop() {
  const projectsLeft = $('projects').scrollLeft;
  morph($('projects'), `<button data-act="project" data-id="${ALL}" aria-pressed="${S.project === ALL}" class="allp">All</button>` + byActivity().filter(p => p.title !== 'Inbox' || p.id === S.project || S.tasks.some(t => t.p === p.id)).map(p => `<button data-act="project" data-id="${p.id}" aria-pressed="${p.id === S.project}"><i class="pdot" style="--pc:${colorOf(p)}"></i>${esc(p.title)}</button>`).join(''));
  $('projects').scrollLeft = projectsLeft;
  if (!$('newp') && !$('newb')) $('newpslot').innerHTML = addingProject
    ? '<form data-newp><input id="newp" placeholder="Project name" aria-label="New project name" autocomplete="off"></form>'
    : addingColumn
      ? `<form data-newb><input id="newb" placeholder="Column in ${esc(current()?.title || '')}" aria-label="New column name" autocomplete="off"></form>`
      : '<button class="addp" id="addb" data-act="addmenu" aria-label="Add" title="New project or column" aria-expanded="false">+</button>';
  morph($('dots'), DOTS.map(([k, label, short, f]) => {
    if (k === 'recent') return `<button class="dot recent" data-act="dot" data-id="recent" aria-label="${label}" title="${label}">${short}</button>`;
    if (k === 'queue') {   // the number counts what blocks Claude; only Mine left: the chip without a number
      // #610: red = Claude is blocked on him (pulses only while one is unseen on this device), amber = a stuck card (still)
      const items = qAll(), c = items.filter(x => x.kind !== 'mine').length;
      const why = items.filter(x => alarmOf(x.t)?.kind === 'stuck' || redNow(x.t)).map(x => alarmOf(x.t)), cnt = kind => why.filter(a => a.kind === kind).length;   // a skipped red card is quiet 12 h
      const ask = cnt('ask'), gone = cnt('gone'), red = ask + gone, stuck = cnt('stuck'), fresh = items.some(x => redNow(x.t) && !alarmSeen(x.t));
      const tip = [red && `${red} blocked on you`, stuck && `${stuck} stuck in Doing`].filter(Boolean).join(', ');
      const cls = red ? ` alarm${fresh ? ' fresh' : ''}` : stuck ? ' stuckq' : '';
      return items.length ? `<button class="dot needs qchip${cls}" data-act="dot" data-id="queue" aria-label="${label}${c ? `: ${c}` : ''}${tip ? `, ${tip}` : ''}" title="${label}: Needs, Review, New comments, Mine${tip ? `. ${tip}` : ''}">${c ? `<b>${c}</b>` : ''}${short}${why.length ? `<small class="qwhy">${[ask && `${ask} ask`, gone && `${gone} gone`, stuck && `${stuck} stuck`].filter(Boolean).join(' · ')}</small>` : ''}</button>` : '';
    }
    const n = dotTasks(f).length;
    const late = k === 'rec' && dotTasks(f).some(recFresh);
    return n ? `<button class="dot ${k}${late ? ' late' : ''}" data-act="dot" data-id="${k}" aria-label="${label}: ${n}" title="${label}"><b>${n}</b>${short}</button>` : '';
  }).join(''));
  const sb = $('sessb'), run = sessRunning(), has = run.length > 0;   // #457: the same list on every tab, running ones only
  if (sb) { sb.hidden = !has; sb.classList.toggle('wait', run.some(x => x?.state === 'waiting')); }
  const ab = $('advb');
  if (ab) { ab.hidden = !advOk; if (!ab.firstChild) ab.innerHTML = ADV_LOGO; ab.classList.toggle('on', advOn); }
  $('look').textContent = S.look === 'dark' ? '☀︎' : '☾︎';
  $('look').title = S.look === 'dark' ? 'Switch to light style' : 'Switch to dark style';
  $('look').setAttribute('aria-label', $('look').title);
  const all = allExpanded();
  $('allc').setAttribute('aria-pressed', all);
  $('allc').innerHTML = `<span class="allc-l">${all ? 'Hide comments' : 'All comments'}</span><span class="allc-s" aria-hidden="true">💬</span> ${CHEV}`;
  $('allc').title = all ? 'Hide comments' : 'All comments';
}

// Folded columns (#119): a narrow strip on the PC, remembered per project; Done starts folded.
// Done shows only its newest cards.
export const DONE_SHOWN = 20;
export const doneOpen = new Set();
const foldState = p => { try { return JSON.parse(store.get(`niu-board-fold-${p.id}`)) || {}; } catch { return {}; } };
const isFolded = (p, b) => foldState(p)[b.id] ?? b.id === p.doneBucket;
function setFold(id, folded) {
  const p = current(), state = foldState(p);
  state[id] = folded;
  store.set(`niu-board-fold-${p.id}`, JSON.stringify(state));
  renderBoard();
}
const doneTotal = p => p.all ? S.projects.filter(x => !ALL_HIDE.includes(x.id)).reduce((n, x) => n + (x.doneCount || 0), 0) : p.doneCount || 0;
const doneOrder = (a, b) => (Date.parse(b.doneAt) || activity(b)) - (Date.parse(a.doneAt) || activity(a));

// A new task from All goes to the project picked here, remembered on this device
export const NEW_IN = 'niu-board-all-new';
export const newInId = () => { const id = +store.get(NEW_IN); return S.projects.some(p => p.id === id && !ALL_HIDE.includes(id)) ? id : S.projects.find(p => !ALL_HIDE.includes(p.id))?.id; };
const newIn = () => `<select id="quickp" class="quickp" aria-label="Project of the new task" title="Project of the new task">${byActivity().filter(p => !ALL_HIDE.includes(p.id)).map(p => `<option value="${p.id}"${p.id === newInId() ? ' selected' : ''}>${esc(p.title)}</option>`).join('')}</select>`;

export function renderBoard() { framed(drawBoard); }
function drawBoard() {
  const p = current();
  const scroll = {};
  document.querySelectorAll('.stack').forEach(s => { scroll[s.dataset.col] = s.scrollTop; });
  const left = $('board').scrollLeft, quickText = $('quick')?.value || '';
  morph($('board'), !p ? '<div class="empty">No projects yet</div>' : p.buckets.map((b, i) => {
    let list = boardTasks().filter(t => colIdOf(t) === b.id && shown(t));
    const isDoneCol = b.id === p.doneBucket, folded = isFolded(p, b), last = i === p.buckets.length - 1;
    // Done holds only its newest cards until Show older (#449): the count is Vikunja's, unless a filter is on
    const count = isDoneCol && !filterOf(p.id).length ? Math.max(list.length, doneTotal(p)) : list.length;
    let older = '';
    if (b.title === 'Doing' && queue.size) list = list.sort((x, y) => queueRank(x) - queueRank(y));
    if (isDoneCol) {
      list = list.sort(doneOrder);
      if (!doneOpen.has(p.id) && count > DONE_SHOWN) {
        older = `<button class="older" data-act="olderdone">Show older (${count - Math.min(list.length, DONE_SHOWN)})</button>`;
        list = list.slice(0, DONE_SHOWN);
      }
    }
    const quick = i === 0 ? `<form class="quick" data-quick>${p.all ? newIn() : ''}<input id="quick" placeholder="New task, then Enter" aria-label="New task" autocomplete="off"></form>` : '';
    const grip = !last && !folded && !isFolded(p, p.buckets[i + 1]) ? `<div class="grip" data-grip="${i}" role="separator" aria-orientation="vertical" aria-label="Resize columns" tabindex="0" title="Drag to resize, double-click to reset"></div>` : '';
    const fold = `<button class="foldb" data-act="fold" data-id="${b.id}" aria-label="Fold the ${esc(b.title)} column" title="Fold">›</button>`;
    const strip = folded ? `<button class="strip" data-act="unfold" data-id="${b.id}" title="Open the ${esc(b.title)} column">${esc(b.title)} <b>${count}</b></button>` : '';
    return `<section class="column${folded ? ' folded' : ''}" data-col="${b.id}">${strip}<h2>${esc(b.title)}<span>${count}</span>${fold}</h2>
      <div class="stack" data-col="${b.id}">${quick}${list.map(card).join('') || '<div class="empty">Nothing here</div>'}${older}</div>${grip}</section>`;
  }).join(''));
  if ($('quick')) $('quick').value = quickText;
  applyWidths();
  document.querySelectorAll('.stack').forEach(s => { s.scrollTop = scroll[s.dataset.col] || 0; });
  $('board').scrollLeft = left;
  renderFilter();
  renderTabs();
}

function renderTabs() {
  const p = current();
  if (!p) return;
  // The keyboard opening resizes the page: rebuilding now would throw away the field being typed in
  if (colDrag) return;
  const b = $('board'), i = b.clientWidth ? Math.round(b.scrollLeft / b.clientWidth) : 0;
  const row = $('tabs'), left = row.scrollLeft;
  morph(row, p.buckets.map((c, n) => {
    const count = boardTasks().filter(t => colIdOf(t) === c.id).length;
    return `<button data-act="tab" data-id="${n}" class="${n === i ? 'on' : ''}">${esc(c.title)} ${count}</button>`;
  }).join(''));
  row.scrollLeft = left;
  if (i === shownTab) return;
  shownTab = i;
  const on = row.querySelector('.on')?.getBoundingClientRect(), box = row.getBoundingClientRect();
  if (on) row.scrollLeft += Math.min(on.left - box.left, 0) + Math.max(on.right - box.right, 0);
}

// From a dot's list: show the task in the overview, marked, without opening it.
function reveal(id) {
  const t = byId(id);
  S.project = t.p; S.highlight = id; S.listKey = null;
  loadWidths();
  render();
  const b = $('board');
  b.scrollLeft = projectOf(t).buckets.findIndex(c => c.id === t.bucket) * b.clientWidth;
  renderTabs();
  const c = document.querySelector(`[data-card="${id}"]`), s = c.closest('.stack');
  s.scrollTop = c.offsetTop - s.offsetTop - 40;
}

// Column widths, per project and device

export function applyWidths() {
  const p = current();
  const min = document.body.classList.contains('boxed') ? '210px' : '0';
  if (widths.length) $('board').style.gridTemplateColumns = widths.map((w, i) => p?.buckets[i] && isFolded(p, p.buckets[i]) ? '44px' : `minmax(${min}, ${w}fr)`).join(' ');
}

export function loadWidths() {
  const n = current()?.buckets.length || 0;
  let saved = null;
  try { saved = JSON.parse(store.get(`niu-board-columns-${S.project}`)); } catch {}
  widths = Array.isArray(saved) && saved.length === n && saved.every(w => w > 0) ? saved : Array(n).fill(1);
}

export function resizeColumns(i, dx) {
  const total = [...document.querySelectorAll('.column')].reduce((s, c) => s + c.offsetWidth, 0);
  const perFr = total / widths.reduce((s, w) => s + w, 0), min = 170 / perFr;
  const d = Math.max(min - widths[i], Math.min(dx / perFr, widths[i + 1] - min));
  widths[i] += d;
  widths[i + 1] -= d;
  applyWidths();
  store.set(`niu-board-columns-${S.project}`, JSON.stringify(widths));
}

Object.assign(ACTIONS, {
  look() {
    S.look = S.look === 'dark' ? 'light' : 'dark';
    store.set('niu-board-look', S.look);
    document.documentElement.dataset.look = S.look;
    renderTop();
  },
  // (#354) Pressed in the top bar (el given; other callers only switch): every window goes to the bottom bar with
  // its size kept, and the Advisor keeps its state (advLastF = null stops #352's hide)
  project(id, el) {
    if (el && S.wins.length) {
      for (const w of S.wins) { dockAdd(w.id); if (wide()) mem[w.id] = { slot: w.slot, prev: w.prev }; }
      S.wins = []; S.advLastF = null;
      focusWin(null);
    }
    S.project = id; S.highlight = null;
    store.set('niu-board-project', id);
    loadWidths();
    render();
    $('board').scrollLeft = 0;
    renderTabs();
  },
  tab(id) { $('board').scrollTo({ left: id * $('board').clientWidth, behavior: 'smooth' }); },
  recentf() { recentNoClaude = !recentNoClaude; try { localStorage.setItem('niu_recent_noclaude', recentNoClaude ? '1' : '0'); } catch {} renderTop(); renderOverlay(); },
  jump(id) { reveal(id); },
  fold(id) { setFold(id, true); },
  mini(id) {
    if (small.has(id)) small.delete(id); else small.add(id);
    store.set('niu-board-small', JSON.stringify([...small].filter(x => !S.tasks.length || byId(x))));
    renderBoard();
  },
  unfold(id) { setFold(id, false); },
  olderdone() { doneOpen.add(S.project); renderBoard(); load().catch(() => {}); },   // the older ones come with this load (#449)
  addmenu() {
    const m = $('addmenu');
    if (!m.hidden) return closeMenus();
    closeMenus();
    const p = current(), btn = $('addb');
    m.innerHTML = `<button data-act="addproject">New project</button>${p && !p.all ? `<button data-act="addcolumn">New column in ${esc(p.title)}</button>` : ''}`;
    m.style.left = `${Math.max(8, Math.min(btn.offsetLeft, btn.offsetParent.clientWidth - 248))}px`;
    m.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
  },
  addcolumn() { closeMenus(); addingColumn = true; addingProject = false; $('newpslot').innerHTML = ''; renderTop(); $('newb').focus(); },
  addproject() { closeMenus(); addingProject = true; addingColumn = false; $('newpslot').innerHTML = ''; renderTop(); $('newp').focus(); },
  async expand(id, _, t) {
    const adding = !expanded.has(id);
    if (adding) expanded.add(id); else expanded.delete(id);
    render();
    if (!adding) return;
    await ensureComments(t).catch(e => toast(e.message));
    render();
    markSeen(seenInThread(t));
    renderTop();
  },
  async expandall() {
    const list = boardTasks(), adding = !allExpanded();
    list.forEach(x => { if (adding) expanded.add(x.id); else expanded.delete(x.id); });
    render();
    if (!adding) return;
    await Promise.all(list.map(ensureComments)).catch(e => toast(e.message));
    render();
    list.forEach(x => markSeen(seenInThread(x)));
    renderTop();
  },
  filter(id) {
    const p = current();
    if (!p) return;
    const now = filterOf(p.id);
    setFilter(p.id, !id ? [] : now.includes(id) ? now.filter(x => x !== id) : [...now, id]);
    renderBoard();
  },
  pfilter(id) {
    const now = filterOf(ALL), key = `p${id}`;
    setFilter(ALL, now.includes(key) ? now.filter(x => x !== key) : [...now, key]);
    renderBoard();
  },
});

// A new column goes before the finished ones, like Claude_Done before Done
export async function addColumn(title, p = current()) {
  const list = p.buckets;
  const at = list.findIndex(b => b.title === REVIEW_COL || b.id === p.doneBucket);
  const next = at < 0 ? null : list[at], last = list[at < 0 ? list.length - 1 : at - 1];
  const position = next ? ((last?.position ?? 0) + next.position) / 2 : (last?.position ?? 0) + 100;
  return call(`/projects/${p.id}/views/${p.view}/buckets`, { method: 'PUT', body: { title, position } });
}

export function closeNewColumn() {
  addingColumn = false;
  $('newpslot').innerHTML = '';
  renderTop();
}

export function closeNewProject() {
  addingProject = false;
  $('newpslot').innerHTML = '';
  renderTop();
}

document.addEventListener('pointerdown', e => {
  const g = e.target.closest('[data-grip]');
  if (!g) return;
  e.preventDefault();
  g.setPointerCapture(e.pointerId);
  g.classList.add('on');
  gripDrag = { el: g, i: +g.dataset.grip, x: e.clientX };
});
document.addEventListener('pointermove', e => {
  if (!gripDrag) return;
  resizeColumns(gripDrag.i, e.clientX - gripDrag.x);
  gripDrag.x = e.clientX;
});
document.addEventListener('pointerup', () => {
  if (gripDrag) gripDrag.el.classList.remove('on');
  gripDrag = null;
});
document.addEventListener('dblclick', e => {
  if (e.target.closest('[data-grip]')) {
    widths = widths.map(() => 1);
    applyWidths();
    store.set(`niu-board-columns-${S.project}`, JSON.stringify(widths));
  }
});

export let dragged = null;
// All: a column of the joined board means the column of that name in the card's own project
function allTarget(t, col) {
  const title = ALL_COLS[-101 - col], p = projectOf(t);
  if (title === 'Other') { toast(`Open ${p.title} to move it to its other columns`); return t.bucket; }
  const b = title === 'Done' ? p.buckets.find(x => x.id === p.doneBucket) : p.buckets.find(x => x.title === title);
  if (!b) { toast(`${p.title} has no ${title} column`); return t.bucket; }
  return b.id;
}
document.addEventListener('dragstart', e => { const c = e.target.closest?.('[data-card]'); if (c) dragged = +c.dataset.card; });
document.addEventListener('dragover', e => {
  const c = e.target.closest?.('.column');
  document.querySelectorAll('.column.over').forEach(x => { if (x !== c) x.classList.remove('over'); });
  if (c && dragged !== null) { e.preventDefault(); c.classList.add('over'); }
});
document.addEventListener('drop', e => {
  const c = e.target.closest?.('.column');
  if (c && dragged !== null) {
    e.preventDefault();
    const t = byId(dragged);
    let to = +c.dataset.col;
    c.classList.remove('over');
    if (to < 0) to = allTarget(t, to);
    if (t.bucket !== to && isRec(t) && to === projectOf(t).doneBucket) askRecDone(t, c);
    else if (t.bucket !== to) setTask(t, { bucket: to }, `Moved to ${projectOf(t).buckets.find(b => b.id === to).title}`);
  }
  dragged = null;
});
document.addEventListener('dragend', () => { dragged = null; document.querySelectorAll('.column.over').forEach(x => x.classList.remove('over')); });

// Reordering columns: a heading on the laptop, a tab held down on the phone (a quick swipe still scrolls)

export let colDrag = null;
let shownTab = null;
const colItems = () => [...document.querySelectorAll(colDrag.tab ? '#tabs [data-act="tab"]' : '.column')];

function markColDrag() {
  colItems().forEach((el, i) => {
    el.classList.toggle('col-moving', i === colDrag.from);
    el.classList.toggle('col-target', i === colDrag.to && i !== colDrag.from);
  });
}

function startColDrag() {
  colDrag.on = true;
  navigator.vibrate?.(15);
  markColDrag();
}

function endColDrag() {
  clearTimeout(colDrag.timer);
  const { on, from, to } = colDrag;
  if (on) colItems().forEach(el => el.classList.remove('col-moving', 'col-target'));
  colDrag = null;
  return on ? [from, to] : null;
}

function moveColumn(from, to) {
  const p = current(), moved = p.buckets[from], rest = p.buckets.filter(b => b !== moved);
  const before = rest[to - 1], after = rest[to];
  const position = before && after ? (before.position + after.position) / 2 : after ? after.position / 2 : before.position + 100;
  rest.splice(to, 0, { ...moved, position });
  p.buckets = rest;
  renderBoard();
  $('board').scrollLeft = to * $('board').clientWidth;
  write(async () => {
    await call(`/projects/${p.id}/views/${p.view}/buckets/${moved.id}`, { method: 'POST', body: { title: moved.title, limit: moved.limit, position } });
    toast(`Column ${moved.title} moved`);
    await load(true);
  });
}

document.addEventListener('pointerdown', e => {
  const tab = e.target.closest('#tabs [data-act="tab"]'), head = e.target.closest('.column h2');
  if ((!tab && !head) || e.button || e.target.closest('.addc, form') || S.project === ALL) return;
  const from = tab ? +tab.dataset.id : [...document.querySelectorAll('.column')].indexOf(head.parentElement);
  colDrag = { from, to: from, tab: !!tab, x: e.clientX, y: e.clientY, on: false, touch: e.pointerType !== 'mouse' };
  if (colDrag.touch) colDrag.timer = setTimeout(startColDrag, HOLD_MS);
});

document.addEventListener('pointermove', e => {
  if (!colDrag) return;
  if (!colDrag.on) {
    const far = Math.hypot(e.clientX - colDrag.x, e.clientY - colDrag.y);
    if (colDrag.touch && far > 10) endColDrag();
    else if (!colDrag.touch && far > 6) startColDrag();
    return;
  }
  const centre = el => { const r = el.getBoundingClientRect(); return (r.left + r.right) / 2; };
  const items = colItems();
  colDrag.to = items.reduce((best, el, i) => Math.abs(centre(el) - e.clientX) < Math.abs(centre(items[best]) - e.clientX) ? i : best, 0);
  if (colDrag.tab) {
    const box = $('tabs').getBoundingClientRect();
    if (e.clientX < box.left + 30) $('tabs').scrollLeft -= 12;
    if (e.clientX > box.right - 30) $('tabs').scrollLeft += 12;
  }
  markColDrag();
});

document.addEventListener('pointerup', () => {
  if (!colDrag) return;
  const move = endColDrag();
  if (!move) return;
  S.swallowClick = true;
  setTimeout(() => { S.swallowClick = false; }, 300);
  if (move[0] !== move[1]) moveColumn(...move);
});
document.addEventListener('pointercancel', () => { if (colDrag) endColDrag(); });
document.addEventListener('click', e => { if (S.swallowClick) { S.swallowClick = false; e.stopPropagation(); e.preventDefault(); } }, true);
document.addEventListener('touchmove', e => { if (colDrag?.on) e.preventDefault(); }, { passive: false });
document.addEventListener('contextmenu', e => { if (colDrag) e.preventDefault(); });

$('board').addEventListener('scroll', renderTabs, { passive: true });
addEventListener('resize', renderTabs);

// The project bar on a computer (#91): it has no scrollbar, so the mouse wheel and dragging scroll it
const bar = $('projects');
let barDrag = null;
bar.addEventListener('wheel', e => {
  if (bar.scrollWidth <= bar.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  e.preventDefault();
  bar.scrollLeft += e.deltaY;
}, { passive: false });
bar.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse' && !e.button) barDrag = { x: e.clientX, left: bar.scrollLeft, moved: false };
});
document.addEventListener('pointermove', e => {
  if (!barDrag) return;
  const dx = e.clientX - barDrag.x;
  if (Math.abs(dx) > 5) barDrag.moved = true;
  if (barDrag.moved) bar.scrollLeft = barDrag.left - dx;
});
document.addEventListener('pointerup', () => { if (barDrag && !barDrag.moved) barDrag = null; });
// A drag ends without opening the project it started on
bar.addEventListener('click', e => { if (barDrag?.moved) { e.stopPropagation(); e.preventDefault(); } barDrag = null; }, true);
