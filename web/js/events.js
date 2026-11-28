// The page's own listeners: every click goes to ACTIONS, then forms, typing, keys.
import { $, ACTIONS, ALL, byId, esc, S, store } from './state.js';
import { call, write } from './api.js';
import { load, saveFields } from './data.js';
import { AFTER_LINE, afterOf, BY_HAND, handOf, safeHtml, suggestLine, THEN_LINE, thenOf, WAIT_TAG, waitTagged, withoutAfter, withoutSuggest, withoutThen } from './desc.js';
import { archiveHtml, archiveOf, closeViewer, openViewer, stepViewer, viewer } from './files.js';
import { toast } from './render.js';
import { addPending, boxPictures, drafts, insertPlain, sendComment } from './comments.js';
import { addColumn, addingColumn, addingProject, closeNewColumn, closeNewProject, NEW_IN, newInId, renderBoard, resizeColumns } from './board.js';
import { closeRD, closeT, liveT, rdpop, readT, renderT, saveT, takeAdds, tbarClick, tpop } from './timepop.js';
import { pollSessions, sessCall, sessOf } from './sessions.js';
import { qKey, qList } from './queue.js';
import { closeMenus, openTask, renderOverlay } from './windows.js';
import { openLinked } from './nav.js';
import { logIn } from './login.js';
import { findInput, openFind } from './find.js';
import { advAsk, advSel, advSet, advSetPut, renderAdv } from './advisor.js';
import { sharePick } from './share.js';

Object.assign(ACTIONS, {
  async copy(_, el) {
    try {
      await navigator.clipboard.writeText(el.parentElement.querySelector('pre').textContent);
      toast('Copied');
    } catch { toast('Could not copy'); }
  },
});

document.addEventListener('click', e => {
  const link = e.target.closest?.('a[href^="#"]');
  const linked = link && +link.getAttribute('href').match(/^#(\d+)$/)?.[1];
  if (linked && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); closeMenus(); openLinked(linked); return; }
  if (!e.target.closest('.menu.top, #acct, #addb, #sessb, [data-act="find"]')) closeMenus();
  const bar = e.target.closest('.tbar');
  if (bar) return tbarClick(e, bar);
  const pic = e.target.closest?.('#viewer') ? null : e.target.closest?.('img[data-att]');
  const picAt = pic?.dataset.att.match(/tasks\/(\d+)\/attachments\/(\d+)/);
  if (picAt) { e.preventDefault(); return openViewer(+picAt[1], +picAt[2]); }
  if (S.tabMenu && !e.target.closest('.tabmenu')) { S.tabMenu = null; renderOverlay(); if (!e.target.closest('.dock')) return; }
  const el = e.target.closest('[data-act]');
  if (!el) {
    const c = e.target.closest('[data-card]');
    if (c && !e.target.closest('.thread')) openTask(+c.dataset.card);
    else if (S.highlight !== null) { S.highlight = null; renderBoard(); }
    return;
  }
  const id = +el.dataset.id;
  countPress(el.dataset.act);
  ACTIONS[el.dataset.act](id, el, byId(id));
});

// Button presses (#451): counted per device in localStorage, shown under ⋯; nothing leaves the device.
export const PRESS_KEY = 'niu_presses';
export function pressData() {
  try { const d = JSON.parse(localStorage.getItem(PRESS_KEY)); if (d && d.n) return d; } catch {}
  return { since: new Date().toISOString().slice(0, 10), n: {} };
}
export function countPress(act) {
  try { const d = pressData(); d.n[act] = (d.n[act] || 0) + 1; localStorage.setItem(PRESS_KEY, JSON.stringify(d)); } catch {}
}
export function pressesHtml() {
  const d = pressData(), rows = Object.entries(d.n).sort((a, b) => b[1] - a[1]);
  return `<details class="presses"><summary>Button presses since ${esc(d.since)}</summary>${rows.length ? rows.map(([k, v]) => `<div><span>${esc(k)}</span><b>${v}</b></div>`).join('') : '<p>None yet</p>'}</details>`;
}

document.addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target;
  if (f.id === 'login') return logIn();
  if (f.matches('[data-advask]')) return advAsk();
  if (f.matches('[data-find]')) { const first = $('findres').querySelector('[data-act="findopen"]'); if (first) ACTIONS.findopen(+first.dataset.id); return; }
  if (f.matches('[data-sharenew]')) return ACTIONS.sharenew();
  if (f.matches('[data-quick]')) {
    const title = $('quick').value.trim();
    if (!title) return;
    $('quick').value = '';
    const pid = S.project === ALL ? +($('quickp')?.value || newInId()) : S.project;
    if (S.project === ALL) store.set(NEW_IN, pid);
    write(async () => { await call(`/projects/${pid}/tasks`, { method: 'PUT', body: { title } }); toast(S.project === ALL ? `Task added to ${S.projects.find(p => p.id === pid)?.title}` : 'Task added'); await load(true); $('quick').focus(); });
  } else if (f.matches('[data-stype]')) {
    const id = +f.dataset.stype, x = sessOf(id), input = f.querySelector('input'), text = input.value.trim();
    if (!text || !x) return;
    input.value = '';
    sessCall(`/session/${encodeURIComponent(x.name)}/type`, { text }).then(() => setTimeout(pollSessions, 600), e => { input.value = text; toast(e.message); });
  } else if (f.matches('[data-kid]')) {
    const mid = +f.dataset.kid, m = byId(mid), input = f.querySelector('input'), text = input.value.trim();
    if (!text || !m) return;
    input.value = '';
    write(async () => { await call(`/projects/${m.p}/tasks`, { method: 'PUT', body: { title: `F#${mid} ${text}` } }); toast('Task added inside'); await load(true); document.querySelector(`#win-${mid} [data-kid] input`)?.focus(); });
  } else if (f.matches('[data-newp]')) {
    const title = $('newp').value.trim();
    if (!title) return;
    closeNewProject();
    write(async () => {
      const p = await call('/projects', { method: 'PUT', body: { title } });
      S.project = p.id;
      toast(`Project ${title} added`);
      await load(true);
    });
  } else if (f.matches('[data-newb]')) {
    const title = f.querySelector('input').value.trim();
    if (!title) return;
    closeNewColumn();
    write(async () => {
      await addColumn(title);
      toast(`Column ${title} added`);
      await load(true);
    });
  } else if (f.matches('[data-edit]')) {
    const t = byId(+f.dataset.edit);
    S.editing = false;
    const box = $('edit-desc'), text = box.textContent.trim() || box.querySelector('img') ? safeHtml(box.innerHTML) : '';
    const title = $('edit-title').value.trim() || t.title, from = S.editFrom;
    S.editFrom = null;
    saveFields(t, full => {
      // #657: someone (a session) changed the text since the edit opened: ask before writing over it; No keeps
      // the Boss's text as the comment draft, so nothing is lost
      if (from !== null && descBody(full.description) !== descBody(from) && descBody(full.description) !== text
        && !confirm('The description changed while you edited it (a session, or another device). Save yours over it?\n\nCancel: the newer one stays, yours goes into the comment box.')) {
        drafts[t.id] = [drafts[t.id], box.innerText.trim()].filter(Boolean).join('\n\n');
        throw new Error('the description changed meanwhile; your text is in the comment box');
      }
      const { ids, kept } = archiveOf(full.description), then = thenOf(full.description), after = afterOf(full.description);
      const tag = re => waitTagged(full.description, re) ? ` ${WAIT_TAG}` : '';   // #599: the robot's lines keep their tag
      const wait = after ? `<p>⏳ After: ${after.ids.map(i => `#${i}`).join(', ')}${after.doneOnly ? ', Done only' : ''}${tag(AFTER_LINE)}</p>` : '';
      const sug = suggestLine(full.description);
      return { title, description: text + (sug ? `<p>${esc(sug)}</p>` : '') + wait + (then ? `<p>⏭ Then: ${esc(then)}${handOf(full.description) ? ` ${BY_HAND}` : ''}${tag(THEN_LINE)}</p>` : '') + archiveHtml(t, ids, kept) };
    }, 'Saved');
  } else if (f.matches('[data-tform]')) saveT();
  else if (f.matches('[data-compose]')) sendComment(+f.dataset.compose);
});

document.addEventListener('change', e => { if (e.target.id === 'share-proj' && sharePick) sharePick.pid = +e.target.value; if (tpop && ['t-addafter', 't-addstart'].includes(e.target.id)) { readT(); takeAdds(); renderT(); } });
document.addEventListener('input', e => {
  if (e.target.id === 'findq') return findInput();
  if (e.target.id === 'share-q') { sharePick.q = e.target.value; return renderOverlay(); }
  if (e.target.id === 'share-title') { sharePick.title = e.target.value; return; }
  if (e.target.id === 'adv-q') { S.advDraft = e.target.value; return; }
  if (e.target.closest('.tpop')) { readT(); liveT(); }
  if (e.target.dataset.draft) {
    if (e.target.tagName === 'NIU-BOX') {
      if (e.target.querySelector('img')) boxPictures(e.target);
      if (!e.target.value.trim() && e.target.innerHTML && !e.target.textContent.trim()) e.target.innerHTML = '';   // the placeholder shows again
    }
    drafts[e.target.dataset.draft] = e.target.value;
  }
});

document.addEventListener('change', e => {
  if (e.target.dataset.advp) { const id = +e.target.dataset.advp, o = advSet(); advSetPut({ skipP: e.target.checked ? o.skipP.filter(x => x !== id) : [...o.skipP, id] }); return renderAdv(); }
  if (e.target.dataset.advsel) { const id = +e.target.dataset.advsel; if (e.target.checked) advSel.add(id); else advSel.delete(id); return renderAdv(); }
  if (['t-zone', 'rep-unit', 't-date'].includes(e.target.id)) { readT(); renderT(); }
  const files = e.target.dataset.file ? [...e.target.files] : [];
  if (files.length) addPending(e.target.dataset.file, files.map(f => ({ blob: f, name: f.name })));
  if (e.target.dataset.file) e.target.value = '';
  if (e.target.dataset.filepick && e.target.value) {
    const id = e.target.dataset.filepick, box = e.target.closest('form').querySelector('[data-draft]');
    const before = box.lastRange ? (() => { const r = document.createRange(); r.selectNodeContents(box); r.setEnd(box.lastRange.startContainer, box.lastRange.startOffset); return r.toString(); })() : box.value;
    insertPlain(box, `${before && !/\s$/.test(before) ? ' ' : ''}📎 ${e.target.value} `);
    drafts[id] = box.value;
    e.target.value = '';
    box.focus();
  }
});

document.addEventListener('keydown', e => {
  if (viewer) {
    if (e.key === 'Escape') closeViewer();
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') stepViewer(e.key === 'ArrowLeft' ? -1 : 1);
    return;
  }
  if (S.listKey === 'queue' && !qList && !tpop && !rdpop && qKey(e)) return;
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('span[role="button"][data-act]')) { e.preventDefault(); return e.target.click(); }
  if (e.key === 'Escape' && tpop) return closeT();
  if (e.key === 'Escape' && rdpop) return closeRD();
  if (e.key === 'Escape' && !$('findmenu').hidden) return closeMenus();
  if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.target.closest?.('input, textarea, select, [contenteditable]') && !$('app').hidden) { e.preventDefault(); return openFind(); }
  if (e.key === 'Escape') { ACTIONS.close(); if (addingProject) closeNewProject(); if (addingColumn) closeNewColumn(); }
  const g = e.target.dataset?.grip;
  if (g !== undefined && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) resizeColumns(+g, e.key === 'ArrowLeft' ? -20 : 20);
});

document.addEventListener('focusout', e => {
  if (e.target.id === 'newp' && !e.target.value.trim()) closeNewProject();
  if (e.target.id === 'newb' && !e.target.value.trim()) closeNewColumn();
});
// the text part of a description, as the edit box shows it (#657)
const descBody = html => withoutAfter(withoutThen(withoutSuggest(archiveOf(html || '').rest))).trim();
