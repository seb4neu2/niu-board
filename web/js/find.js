// Search (#336): ⌕ in the top bar.
import { ALL_HIDE } from './config.js';
import { $, ACTIONS, bucketTitle, byId, colorOf, esc, isDone, S } from './state.js';
import { call } from './api.js';
import { bareTitle } from './card.js';
import { closeMenus } from './windows.js';
import { openLinked } from './nav.js';

Object.assign(ACTIONS, {
  find() { if ($('findmenu').hidden) openFind(); else closeMenus(); },
  findclose() { closeMenus(); },
  findopen(id) { closeMenus(); openLinked(id); },
});

// Search (#336): a number opens that task (any project, done ones too); words list the matching tasks:
// first the loaded cards (title, description, loaded comments), then Vikunja's own search (title and
// description, every project) adds the rest. NotBrokeLabStrategy stays out, as on the All tab.
const FIND_MAX = 30;
let findSeq = 0, findTimer = null, findFar = [];
export const plain = html => String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
export const findNum = q => +q.trim().match(/^#?(\d+)$/)?.[1] || 0;
export const findHidden = pid => ALL_HIDE.includes(pid) && S.project !== pid;
export function openFind() {
  closeMenus();
  $('findmenu').hidden = false;
  $('findb').setAttribute('aria-expanded', 'true');
  $('findq').focus();
  $('findq').select();
  findInput();
}
export function findInput() {
  const q = $('findq').value.trim(), seq = ++findSeq;
  clearTimeout(findTimer);
  findTimer = null;
  findFar = [];
  if (q.length >= 2 && !findNum(q)) findTimer = setTimeout(async () => {
    const raw = await call(`/tasks?s=${encodeURIComponent(q)}&per_page=50`, { soft: true }).catch(() => null);
    if (seq !== findSeq) return;
    findTimer = null;
    findFar = (raw || []).filter(x => !findHidden(x.project_id)).map(x => ({ id: x.id, title: x.title, p: x.project_id, done: x.done, far: true }));
    renderFind();
  }, 350);
  renderFind();
}
function findList(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = t => { const text = `#${t.id} ${t.title} ${plain(t.desc)} ${(t.comments || []).map(c => plain(c.comment)).join(' ')}`.toLowerCase(); return words.every(w => text.includes(w)); };
  const near = S.tasks.filter(t => !findHidden(t.p) && hit(t)), ids = new Set(near.map(t => t.id));
  const far = findFar.filter(x => !ids.has(x.id));
  const gone = x => x.far ? x.done : isDone(x);
  const inTitle = x => words.every(w => `#${x.id} ${x.title}`.toLowerCase().includes(w));
  return [...near, ...far].sort((a, b) => gone(a) - gone(b) || inTitle(b) - inTitle(a) || b.id - a.id);
}
function renderFind() {
  const q = $('findq').value.trim(), n = findNum(q), out = $('findres');
  if (!q) return void (out.innerHTML = '<p>A task number opens it; words find tasks in every project.</p>');
  if (n) return void (out.innerHTML = `<button data-act="findopen" data-id="${n}"><span class="ft">Open #${n}${byId(n) ? `: ${esc(bareTitle(byId(n)))}` : ''}</span><small>Enter</small></button>`);
  const list = findList(q);
  const row = x => {
    const p = S.projects.find(y => y.id === x.p), col = x.far ? (x.done ? 'Done' : p?.title || '') : bucketTitle(x) || '';
    const gone = x.far ? x.done : isDone(x);
    return `<button data-act="findopen" data-id="${x.id}" class="${gone ? 'gone' : ''}"><i class="pdot" style="--pc:${colorOf(p)}"></i><span class="ft"><span class="tnum">#${x.id}</span>${esc(x.far ? x.title : bareTitle(x))}</span><small>${esc(col)}</small></button>`;
  };
  out.innerHTML = list.length
    ? list.slice(0, FIND_MAX).map(row).join('') + (list.length > FIND_MAX ? `<p>${list.length - FIND_MAX} more: add a word to narrow it</p>` : '')
    : `<p>${findTimer ? 'Searching…' : 'Nothing found'}</p>`;
}
