// Tasks in and out: loading the projects, cards and comments, and the saves that a button press makes.
import { ALL, byId, coloring, COMMENT_PAGE, COMMENT_WORKERS, current, isDone, isRec, PALETTE, projectOf, S, store, unread } from './state.js';
import { call, pendingWrites, write } from './api.js';
import { render, toast } from './render.js';
import { loadLive, quiet } from './live.js';
import { DONE_SHOWN, doneOpen, loadWidths } from './board.js';
import { askRecDone } from './timepop.js';
import { nextDue, stampZ, zoneOf } from './time.js';
import { PLANNED } from './desc.js';
import { loadSessions } from './sessions.js';
import { extra } from './nav.js';
import { advLoad } from './advisor.js';
import { goOffline, snapSave } from './offline.js';
import { MAKE_COLUMNS } from './config.js';

export function toTask(raw, p, bucket) {
  const old = byId(raw.id);
  return {
    id: raw.id, p: p.id, bucket, title: raw.title, done: raw.done, created: raw.created, updated: raw.updated, desc: raw.description || '', priority: raw.priority || 0,
    labels: (raw.labels || []).map(l => l.id), who: (raw.assignees || []).map(a => a.id),
    due: raw.due_date && !raw.due_date.startsWith('0001') ? raw.due_date : null,
    every: raw.repeat_after || 0, mode: raw.repeat_mode || 0,
    doneAt: raw.done && raw.done_at && !raw.done_at.startsWith('0001') ? raw.done_at : null,
    files: raw.attachments || [], comments: old?.comments ?? null, cAt: old?.cAt ?? null, by: raw.created_by?.id ?? null,
  };
}

// #449: Done is most of the data and seldom changes. Every load reads the open cards (filter done = false); Done
// (its newest DONE_SHOWN by done time, all of it after Show older) is read again only when an open card left,
// a Done card came back, the board wrote something, or DONE_MS passed. Vikunja's kanban ignores sort_by, so
// Done comes from /tasks; its count from the last page (x-pagination-total-pages).
const DONE_MS = 15 * 60e3;
const doneCache = new Map();   // project id -> { at, all, count, list: raw tasks }
let doneFresh = false, doneKids = null;
// Done tasks inside a task (#204) are counted by their mother however old: one call for all of them (title has F#)
async function loadKids() {
  const out = [];
  for (let page = 1; page < 10; page++) {
    const part = await call(`/tasks?filter=${encodeURIComponent('done = true && title like F#')}&per_page=50&page=${page}`) || [];
    out.push(...part);
    if (part.length < 50) return out;
  }
  return out;
}
async function pages(url) {
  // Vikunja gives at most 50 tasks per column a page: read on while a column comes back full
  const buckets = await call(`${url}&per_page=50`) || [];
  for (let page = 2, last = buckets; page < 40 && last.some(b => (b.tasks || []).length >= 50); page++) {
    last = await call(`${url}&per_page=50&page=${page}`) || [];
    for (const b of last) { const mine = buckets.find(x => x.id === b.id); if (mine) mine.tasks = [...(mine.tasks || []), ...(b.tasks || [])]; }
  }
  return buckets;
}
const doneUrl = (pid, page, per) => `/tasks?filter=${encodeURIComponent(`done = true && project = ${pid}`)}&sort_by=done_at&order_by=desc&per_page=${per}&page=${page}`;
async function loadDone(pid, all) {
  const per = all ? 50 : DONE_SHOWN, first = await call(doneUrl(pid, 1, per), { pages: true });
  const list = first.data || [];
  let count = list.length;
  if (all) for (let page = 2; page <= first.pages && page < 40; page++) list.push(...(await call(doneUrl(pid, page, per)) || []));
  else if (first.pages > 1) count = per * (first.pages - 1) + (await call(doneUrl(pid, first.pages, per)) || []).length;
  return { at: Date.now(), all, count: all ? list.length : count, list };
}

async function loadProject(p, stale) {
  const view = p.views?.find(v => v.view_kind === 'kanban');
  if (!view) return null;
  const buckets = await pages(`/projects/${p.id}/views/${view.id}/tasks?filter=${encodeURIComponent('done = false')}`);
  const open = new Set(buckets.flatMap(b => (b.tasks || []).map(t => t.id)));
  const old = doneCache.get(p.id), all = doneOpen.has(p.id) || doneOpen.has(ALL);
  const left = S.tasks.some(t => t.p === p.id && !isDone(t) && !open.has(t.id));
  if (!old || stale || left || (all && !old.all) || Date.now() - old.at > DONE_MS || old.list.some(t => open.has(t.id))) {
    doneCache.set(p.id, await loadDone(p.id, all));
    doneFresh = true;
  }
  const done = doneCache.get(p.id);
  const doneBucket = buckets.find(b => b.id === view.done_bucket_id);
  if (doneBucket) doneBucket.tasks = done.list.filter(t => !open.has(t.id));
  return { id: p.id, title: p.title, color: (p.hex_color || '').toLowerCase().replace('#', ''), view: view.id, doneBucket: view.done_bucket_id, defaultBucket: view.default_bucket_id, doneCount: done.count, buckets };
}

export async function load(afterWrite = false) {
  S.lastLoadAt = Date.now();
  const stale = S.doneStale;
  S.doneStale = false;
  let list, ls, ns, loaded;
  try {
    [list, ls, ns] = await Promise.all([
      call('/projects'), call('/labels'), call('/notifications?per_page=50', { soft: true }).catch(() => []),
    ]);
    doneFresh = false;
    // #667: the first time, the old done F# tasks are read alongside the projects, not after them
    const kids = doneKids ? null : loadKids();
    kids?.catch(() => {});   // its error is met at the await below
    loaded = (await Promise.all(list.filter(p => !p.is_archived && p.id > 0).map(p => loadProject(p, stale)))).filter(Boolean);
    if (kids) doneKids = await kids;
    else if (doneFresh) doneKids = await loadKids();
  } catch (e) { if (stale) S.doneStale = true; goOffline(e); throw e; }
  for (const p of loaded) {
    const b = p.buckets.find(x => x.id === p.doneBucket), have = new Set(p.buckets.flatMap(x => (x.tasks || []).map(t => t.id)));
    if (b) b.tasks = [...(b.tasks || []), ...doneKids.filter(t => t.project_id === p.id && !have.has(t.id))];
  }
  if (pendingWrites && !afterWrite) return;
  if (!liveOnce) { liveOnce = true; setTimeout(() => { loadLive(); loadSessions(); advLoad(); }, 500); }
  S.labels = ls || [];
  S.notes = (ns || []).filter(n => !n.read_at || n.read_at.startsWith('0001'))
    .map(n => ({ id: n.id, task: n.notification?.task?.id, comment: n.notification?.comment?.id, kind: n.name, doer: n.notification?.doer?.id }))
    .filter(n => n.task && n.comment && n.doer !== S.me.id);
  S.tasks = loaded.flatMap(p => p.buckets.flatMap(b => (b.tasks || []).map(t => toTask(t, p, b.id))));
  for (const [id, t] of extra) {
    if (byId(id) || !(S.wins.some(w => w.id === id) || S.dock.includes(id))) extra.delete(id);
    else S.tasks.push(t);
  }
  S.projects = loaded.map(({ buckets, ...p }) => ({ ...p, buckets: buckets.map(b => ({ id: b.id, title: b.title, position: b.position, limit: b.limit })) }));
  if (!current()) S.project = +store.get('niu-board-project') || 0;
  if (!current()) S.project = S.projects[0]?.id ?? null;
  loadWidths();
  render();
  snapSave();   // #327: the copy for offline reading, and the board is live again
  loadComments().catch(() => {});
  colorProjects();
  if (MAKE_COLUMNS) makeColumns().catch(() => {});
}

// #710: a fresh Vikunja project has To-Do / Doing / Done only. A project with none of the Claude columns gets the
// missing ones of COLUMNS, each between its neighbours; one that has any of them was set up by hand and is left alone.
export const COLUMNS = ['To-Do', 'Claude_Plan', 'Claude_Do', 'Doing', 'Claude_Done', 'Done'];
export function missingCols(buckets, doneId) {
  if (buckets.some(b => /^Claude_(Plan|Do|Done)$/.test(b.title))) return [];
  const have = COLUMNS.map(t => buckets.find(b => (t === 'Done' ? b.id === doneId : b.title === t && b.id !== doneId)));
  const out = [];
  for (let i = 0; i < COLUMNS.length; i++) {
    if (have[i]) continue;
    let j = i;
    while (j < COLUMNS.length && !have[j]) j++;   // the run i..j-1 is missing
    const before = [...have.slice(0, i)].reverse().find(Boolean)?.position, after = have[j]?.position;
    const lo = before ?? (after ?? 0) - 100 * (j - i + 1), hi = after ?? lo + 100 * (j - i + 1);
    for (let k = i; k < j; k++) out.push({ title: COLUMNS[k], position: lo + (hi - lo) * (k - i + 1) / (j - i + 1) });
    i = j;
  }
  return out;
}
let colsMade = false;
async function makeColumns() {
  if (colsMade) return;
  colsMade = true;   // once per page load: a failure (no right to edit) is not tried again every minute
  let made = 0;
  for (const p of S.projects) {
    for (const c of missingCols(p.buckets, p.doneBucket)) {
      await call(`/projects/${p.id}/views/${p.view}/buckets`, { method: 'PUT', body: c });
      made++;
    }
  }
  if (made) { toast(`Made ${made} missing column${made > 1 ? 's' : ''}`); load(); }
}

async function colorProjects() {
  const used = PALETTE.map(c => S.projects.filter(p => p.color === c).length);
  for (const p of [...S.projects].sort((a, b) => a.id - b.id)) {
    if (PALETTE.includes(p.color) || coloring.has(p.id)) continue;
    const i = used.indexOf(Math.min(...used));
    used[i]++;
    p.color = PALETTE[i];
    coloring.add(p.id);
    call(`/projects/${p.id}`).then(full => call(`/projects/${p.id}`, { method: 'POST', body: { ...full, hex_color: PALETTE[i] } }))
      .catch(() => coloring.delete(p.id));
  }
  render();
}

// Vikunja's expand=comments stops at 50 comments for the whole list, oldest first, so ask per task
export async function allComments(id) {
  const out = [];
  for (let page = 1; ; page++) {
    const part = await call(`/tasks/${id}/comments?page=${page}`) || [];
    out.push(...part);
    if (part.length < COMMENT_PAGE) return out;
  }
}

// A new comment moves the task's "updated" time on, so only tasks that changed since their comments came are read again (#295)
export async function loadComments() {
  const list = S.tasks.filter(t => !t.done && (!t.comments || t.cAt !== t.updated));
  let changed = false;
  const worker = async () => {
    for (let t; (t = list.shift());) {
      const before = t.comments, at = t.updated, fresh = await allComments(t.id).catch(() => null);
      if (!fresh || t.comments !== before) continue;    // something newer arrived meanwhile
      t.cAt = at;
      if (fresh.length !== before?.length || fresh.at(-1)?.id !== before?.at(-1)?.id) changed = true;
      t.comments = fresh;
    }
  };
  await Promise.all(Array.from({ length: COMMENT_WORKERS }, worker));
  if (changed && !quiet()) render();
}

export async function ensureComments(t) {
  if (t.comments) return;
  const at = t.updated;
  t.comments = await allComments(t.id);
  t.cAt = at;
}

// One-press actions go through here, so that Undo is the same call in the other direction.

export function setTask(t, next, msg) {
  const before = { labels: [...t.labels], who: [...t.who], bucket: t.bucket };
  const { due: wantDue, ...rest } = next, after = { ...before, ...rest };
  // #631: a repeating card put back in Recurrent/Planned on a used, past date would never start again: its next date
  const roll = after.bucket !== before.bucket && projectOf(t).buckets.find(b => b.id === after.bucket)?.title === PLANNED ? nextDue(t) : null;
  if (roll) msg += ` · next ${stampZ(roll, zoneOf(t))}`;
  // a new date (the roll, or Undo giving the old one back, #657); undefined = the date stays
  const oldDue = t.due, newDue = roll ? roll.toISOString() : wantDue;
  if (newDue !== undefined) t.due = newDue;
  Object.assign(t, after);
  t.done = t.bucket === projectOf(t).doneBucket;
  if (t.done && before.bucket !== after.bucket) t.doneAt = new Date().toISOString();
  render();
  toast(msg, () => setTask(t, newDue !== undefined ? { ...before, due: oldDue } : before, 'Undone'));
  return write(async () => {
    const id = t.id;
    for (const l of before.labels) if (!after.labels.includes(l)) await call(`/tasks/${id}/labels/${l}`, { method: 'DELETE' });
    for (const l of after.labels) if (!before.labels.includes(l)) await call(`/tasks/${id}/labels`, { method: 'PUT', body: { label_id: l } });
    for (const u of before.who) if (!after.who.includes(u)) await call(`/tasks/${id}/assignees/${u}`, { method: 'DELETE' });
    for (const u of after.who) if (!before.who.includes(u)) await call(`/tasks/${id}/assignees`, { method: 'PUT', body: { user_id: u } });
    if (after.bucket !== before.bucket) {
      const p = projectOf(t);
      await call(`/projects/${p.id}/views/${p.view}/buckets/${after.bucket}/tasks`, { method: 'POST', body: { task_id: id } });
    }
    if (newDue !== undefined) await call(`/tasks/${id}`, { method: 'POST', body: { ...await call(`/tasks/${id}`), due_date: newDue || NO_DATE } });
  }, t.id);
}
const NO_DATE = '0001-01-01T00:00:00Z';   // Vikunja's "no date"

// A repeating card asks first (#730): btn = where the question shows, after = what runs once it is answered
export function pressDone(t, btn, after) {
  if (isRec(t) && !isDone(t)) return askRecDone(t, btn, after);
  const p = projectOf(t);
  if (!p.doneBucket) return toast('This project has no Done column');
  const was = isDone(t);
  setTask(t, { bucket: was ? p.defaultBucket || p.buckets[0].id : p.doneBucket }, was ? 'Moved back' : 'Marked as done');
  after?.();
}

// A full save of the task, for what the fast actions don't cover (POST replaces the whole task).
export async function moveToProject(t, target) {
  await saveFields(t, { project_id: target.id }, `Moved to ${target.title}`);
}

export async function saveFields(t, fields, msg, undo) {
  await write(async () => {
    const full = await call(`/tasks/${t.id}`);
    await call(`/tasks/${t.id}`, { method: 'POST', body: { ...full, ...(typeof fields === 'function' ? fields(full) : fields) } });
    toast(msg, undo);
    await load(true);
  }, t.id);
}

export function markSeen(list) {
  for (const n of list) {
    S.notes = S.notes.filter(x => x !== n);
    call(`/notifications/${n.id}`, { method: 'POST', body: { read: true }, soft: true }).catch(() => {});
  }
}

export const seenInThread = t => {
  const last = (t.comments || []).slice(-2).map(c => c.id);
  return unread(t).filter(n => last.includes(n.comment));
};
let liveOnce = false;
