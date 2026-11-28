// One task's window: its head, menu, pickers, edit form, and the buttons that change the task.
import { VIKUNJA } from './config.js';
import {
  ACTIONS, bucketTitle, FILE_BASE, byClass, byId, CHEV, colorOf, esc, ICON_HALF, ICON_MAX, ICON_MIN, isDone, isRec, LATER, pending, PRIO_NAMES, projectOf,
  REWRITE, rewriting, S, stamp, store, TITLE_MAX
} from './state.js';
import { archiveTask, call, write } from './api.js';
import { moveToProject, pressDone, saveFields, setTask } from './data.js';
import { clean, safeHtml, stalled, withoutAfter, withoutSuggest, withoutThen } from './desc.js';
import { stampZ, zoneOf } from './time.js';
import { archiveOf, filesHtml } from './files.js';
import { render, toast } from './render.js';
import { actions, bareTitle, chainHtml, fromChip, kidsHtml, kidsOf, order, stallBtn, stanHtml, tagsHtml } from './card.js';
import { histOpen, historyHtml } from './history.js';
import { commentHtml, compose, drafts } from './comments.js';
import { askHtml, askOf, queueLine, silenceHtml } from './live.js';
import { qCtl } from './queuectl.js';
import { mdHtml } from './mdview.js';
import { sessHtml } from './sessions.js';
import { clearLink, renderOverlay } from './windows.js';
import { newPill } from './nav.js';
import { advOk } from './advisor.js';
import { listHtml } from './summary.js';

let kidOpen = null;

function menuHtml(t) {
  const row = (act, label, to = '', cls = '') => `<button data-act="${act}" data-id="${t.id}" data-to="${esc(to)}" class="${cls}">${esc(label)}</button>`;
  const other = S.labels;
  return `<div class="menu"><h4>Priority</h4>${[LATER, 0, 1, 2, 3, 4, 5].map(v => row('priority', (t.priority === v ? '✓ ' : '') + PRIO_NAMES[v], v)).join('')}
    ${other.length ? `<h4>Other labels</h4>${other.map(l => row('label', (t.labels.includes(l.id) ? '✓ ' : '') + l.title, l.id)).join('')}` : ''}
    <h4>Other</h4>${row('edit', 'Edit title and description')}${row('addkid', 'Add a task inside')}
    ${REWRITE && t.title.length > TITLE_MAX ? `<span class="phoneonly">${row('shorten', 'Shorten the title')}</span>` : ''}
    <a class="menulink" href="${VIKUNJA}/tasks/${t.id}" target="_blank" rel="noopener">Open in Vikunja</a>
    ${REWRITE ? row('archive', S.confirmArchive ? 'Press again: save to the archive, then remove' : 'Archive') : ''}
    ${row('delete', S.confirmDelete ? 'Press again to delete for good' : 'Delete', '', 'danger')}</div>`;
}

// The task's project or column, each with its own list
function pickerHtml(t) {
  const row = (act, on, label, to) => `<button data-act="${act}" data-id="${t.id}" data-to="${to}">${on ? '✓ ' : ''}${esc(label)}</button>`;
  return `<div class="menu picker">${S.picker === 'project'
    ? S.projects.map(x => row('pickproject', x.id === t.p, x.title, x.id)).join('')
    : projectOf(t).buckets.map(b => row('pickcolumn', b.id === t.bucket, b.title, b.id)).join('')}</div>`;
}

// The window of one task; menus, pickers and editing belong to the focused one
export function winHtml(w, geo) {
  if (w.id >= FILE_BASE) return mdHtml(w, geo);
  if (w.id < 0) return sessHtml(w, geo);
  const t = byId(w.id), on = w.id === S.openId;
    const list = listHtml(t, commentHtml);   // the archive before the newest Summary folded (#501)
    const files = filesHtml(t), desc = withoutAfter(withoutThen(withoutSuggest(archiveOf(t.desc).rest)));
    const top = on && S.editing
      ? `<form class="edit" data-edit="${t.id}"><input id="edit-title" value="${esc(t.title)}" aria-label="Title"><niu-box id="edit-desc" class="desc" data-rich="1" contenteditable="true" role="textbox" aria-multiline="true" placeholder="Description" aria-label="Description">${safeHtml(desc)}</niu-box><div class="compose"><div class="row">${REWRITE ? `<button class="attach" type="button" data-act="poltitle" data-id="${t.id}" title="Polish the title, you check it before saving"${rewriting.has(`poltitle-${t.id}`) ? ' disabled' : ''}>Polish title</button><button class="attach" type="button" data-act="poldesc" data-id="${t.id}" title="Polish the description, you check it before saving"${rewriting.has(`poldesc-${t.id}`) ? ' disabled' : ''}>Polish description</button>` : ''}<span></span><button class="send" type="submit">Save</button></div></div></form>`
      : desc ? `<div class="desc">${clean(desc, t)}</div>` : '';
    return `<aside class="panel${geo ? ' win' : ''}${on ? ' focus' : ''}${w.slot === 'F' ? ' full' : ''}${askOf(t) ? ' asking' : ''}${byClass(t)}" id="win-${t.id}" data-win="${t.id}" role="dialog" aria-label="Task" style="--pc:${colorOf(projectOf(t))};${geo}">
      <div class="p-top"><div class="p-head"><h3>${fromChip(t)}${esc(bareTitle(t))}</h3></div>${askHtml(t)}${queueLine(t)}${silenceHtml(t)}${qCtl(t)}
      <div class="p-sub"><button class="place" data-act="togglepicker" data-to="project" aria-expanded="${on && S.picker === 'project'}">${esc(projectOf(t).title)}${CHEV}</button>
        <button class="place" data-act="togglepicker" data-to="column" aria-expanded="${on && S.picker === 'column'}">${esc(bucketTitle(t))}${CHEV}</button>${kidsOf(t.id).length ? `<button class="place kidn${kidsOf(t.id).every(isDone) ? ' all' : ''}" data-act="kidsjump" data-id="${t.id}" title="Tasks inside: show the list">☑ ${kidsOf(t.id).filter(isDone).length}/${kidsOf(t.id).length} inside</button>` : ''}
        ${stalled(t) ? stallBtn(t) : ''}<span>${t.due ? `${isRec(t) ? 'Next' : 'Do at'} ${esc(stampZ(t.due, zoneOf(t)))} · ` : ''}#${t.id}${t.created ? ` · <span title="Created" class="long">Created ${t.by === S.me.id ? 'by you, ' : ''}${stamp(t.created)}</span><span class="short">${t.by === S.me.id ? 'yours, ' : ''}${new Date(t.created).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>` : ''}</span>
        ${REWRITE && t.title.length > TITLE_MAX ? `<button class="place shorten" data-act="shorten" data-id="${t.id}" title="Shorten the title, the full text goes to the description polished"${rewriting.has(`shorten-${t.id}`) ? ' disabled' : ''}>Shorten</button>` : ''}${on && S.picker !== null ? pickerHtml(t) : ''}</div>
      ${tagsHtml(t).replace('class="tags"', 'class="tags p-tags"')}<div class="p-acts">${actions(t)}<span class="wbtns">
        <button class="icon tbtn${t.due ? ' on' : ''}" data-act="topen" data-id="${t.id}" aria-label="Time: do at or repeat" title="Do at or repeat">T</button>
        <button class="icon findw" data-act="find" aria-label="Search tasks" title="Search tasks (/)">⌕</button>${advOk ? '<button class="icon advw" data-act="adv" aria-label="Advisor" title="Advisor: what next">A</button>' : ''}<button class="icon refb" data-act="refresh" aria-label="Refresh" title="Refresh">↻</button><button class="icon histb${histOpen.has(t.id) ? ' on' : ''}" data-act="hist" data-id="${t.id}" aria-pressed="${histOpen.has(t.id)}" aria-label="History" title="History: who moved or changed this task, and when">🕘</button>${REWRITE && t.title.length > TITLE_MAX ? `<button class="icon tbtn spb" data-act="shorten" data-id="${t.id}" aria-label="Shorten the title" title="Shorten the title, the full text goes to the description polished"${rewriting.has(`shorten-${t.id}`) ? ' disabled' : ''}>S</button>` : ''}
        <button class="icon" data-act="togglemenu" aria-label="More options" data-id="${t.id}" aria-expanded="${on && S.menuOpen}">⋯</button>
        <button class="icon" data-act="minimize" data-id="${t.id}" aria-label="Minimize" title="Minimize to the bar at the bottom">${ICON_MIN}</button>
        <button class="icon maxb" data-act="maximize" data-id="${t.id}" aria-label="${w.slot === 'F' ? 'Back to its place' : 'Full screen'}" title="${w.slot === 'F' ? 'Back to its place, the board shows again' : 'Full screen'}">${w.slot === 'F' ? ICON_HALF : ICON_MAX}</button>
        <button class="icon" data-act="close" data-id="${t.id}" aria-label="Close">×</button></span>${on && S.menuOpen ? menuHtml(t) : ''}</div>${stanHtml(t)}</div>
      <div class="p-body">${histOpen.has(t.id) ? historyHtml(t) : `${kidsOf(t.id).length || (on && kidOpen === t.id) ? kidsHtml(t) : ''}${top}${chainHtml(t)}${files}${list}${newPill(t)}`}</div>
      ${compose(t, 'panel')}</aside>`;
}

Object.assign(ACTIONS, {
  kidsjump(id) { const b = document.querySelector(`#win-${id} .p-body`); if (b) b.scrollTo({ top: 0, behavior: 'smooth' }); },
  addkid(id) { S.menuOpen = false; kidOpen = id; renderOverlay(); document.querySelector(`#win-${id} [data-kid] input`)?.focus(); },
  stan() { store.set('niu-board-stan', store.get('niu-board-stan') === '0' ? '1' : '0'); renderOverlay(); },
  togglemenu() { S.menuOpen = !S.menuOpen; S.picker = null; S.confirmDelete = false; S.confirmArchive = false; renderOverlay(); },
  goplan(_, __, t) { order(t, 'plan'); },
  godo(_, __, t) { order(t, 'do'); },
  done(_, el, t) {
    // In the full view, Done also closes it (#165), unless a comment is still being written
    const closing = S.openId === t.id && !isDone(t) && (isRec(t) || projectOf(t).doneBucket);
    if (closing && ((drafts[t.id] || '').trim() || pending[t.id]?.length)) return toast('Send or clear the comment first');
    pressDone(t, el, closing ? () => ACTIONS.close(t.id) : undefined);
  },
  priority(_, el, t) { S.menuOpen = false; saveFields(t, { priority: +el.dataset.to }, 'Priority set'); },
  label(_, el, t) {
    const l = +el.dataset.to, on = t.labels.includes(l);
    S.menuOpen = false;
    setTask(t, { labels: on ? t.labels.filter(x => x !== l) : [...t.labels, l] }, on ? 'Label removed' : 'Label set');
  },
  togglepicker(_, el) { S.picker = S.picker === el.dataset.to ? null : el.dataset.to; S.menuOpen = false; renderOverlay(); },
  pickproject(_, el, t) {
    S.picker = null;
    if (+el.dataset.to !== t.p) moveToProject(t, S.projects.find(x => x.id === +el.dataset.to)); else renderOverlay();
  },
  pickcolumn(_, el, t) {
    const to = +el.dataset.to;
    S.picker = null;
    if (to !== t.bucket && isRec(t) && to === projectOf(t).doneBucket) { renderOverlay(); pressDone(t); }
    else if (to !== t.bucket) setTask(t, { bucket: to }, `Moved to ${projectOf(t).buckets.find(b => b.id === to).title}`); else renderOverlay();
  },
  edit(id, el, t) { S.menuOpen = false; S.editing = true; S.editFrom = t?.desc ?? null; renderOverlay(); },
  delete(id, _, t) {
    if (!S.confirmDelete) { S.confirmDelete = true; renderOverlay(); return; }
    S.openId = null; S.menuOpen = false; S.confirmDelete = false; S.confirmArchive = false; clearLink();
    S.tasks = S.tasks.filter(x => x !== t);
    render();
    toast('Task deleted');
    write(() => call(`/tasks/${id}`, { method: 'DELETE' }));
  },
  // Archive (#154): the server's archive service (Server project, only on the board's own address) writes the
  // task with its comments and files to /srv/archive (a folder with task.html), checks it, then deletes the task in Vikunja
  async archive(id, _, t) {
    if (!S.confirmArchive) { S.confirmArchive = true; S.confirmDelete = false; renderOverlay(); return; }
    S.confirmArchive = false; S.menuOpen = false;
    renderOverlay();
    toast('Archiving');
    try {
      await archiveTask(id);
      S.openId = null; clearLink();
      S.tasks = S.tasks.filter(x => x !== t);
      render();
      toast('Archived');
    } catch (e) { toast(`Not archived: ${e.message}`); }
  },
});
