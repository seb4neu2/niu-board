// Summarize a task (#501, Server #502): the newest comment that starts with "Summary:" is the cut. Every comment
// written before it is the archive: folded into one gray line, Show/Hide per device and task. Nothing is deleted.
// The Summarize press asks POST /ai/summarize {task} for a draft; the Boss edits it here and posts it himself.
import { ACTIONS, byId, plural, REWRITE, S, store } from './state.js';
import { call, srv, write } from './api.js';
import { safeHtml } from './desc.js';
import { render, toast } from './render.js';

const SUMMARY = /^\s*(<[^>]+>\s*)*Summary:/u;
export const isSummary = c => SUMMARY.test(c.comment || '');
export const LONG = 15;   // this many comments since the last cut: the Summarize press turns orange (it is always shown, #501)

// {cut, old, rest}: the newest Summary comment, the comments before it (the archive), the ones from it on
export function cutOf(t) {
  const cs = t.comments || [];
  let i = cs.length - 1;
  while (i >= 0 && !isSummary(cs[i])) i--;
  if (i < 0) return { cut: null, old: [], rest: cs };
  return { cut: cs[i], old: cs.slice(0, i), rest: cs.slice(i) };
}

const OPEN_KEY = 'niu_arch_open';
const openSet = () => { try { return new Set(JSON.parse(store.get(OPEN_KEY) || '[]')); } catch { return new Set(); } };
export const archOpen = id => openSet().has(id);

const drafts = {};   // task id: the summary draft's HTML, until posted or thrown away
const busy = new Set();

// The comment list of a task window: the archive line, the archive when shown (grayed), the rest; the draft at the end
export function listHtml(t, commentHtml) {
  if (!t.comments) return '<div class="empty">Loading comments</div>';
  const { old, rest } = cutOf(t), open = archOpen(t.id);
  const since = old.length ? rest.length - 1 : rest.length;
  const can = REWRITE && !S.sumOff;
  const press = can ? `<button class="linkbtn${since > LONG ? ' hot' : ''}" data-act="summarize" data-id="${t.id}"${busy.has(t.id) ? ' disabled' : ''} title="Write a summary draft (costs about 1-3 cents); you check it before it is posted">${busy.has(t.id) ? 'Summarizing…' : 'Summarize'}</button>` : '';
  const line = old.length
    ? `<div class="archline">Archive: ${plural(old.length, 'older comment')} · <button class="linkbtn" data-act="cutshow" data-id="${t.id}" aria-expanded="${open}">${open ? 'Hide' : 'Show'}</button>${press ? ` · ${press}` : ''}</div>`
    : press ? `<div class="archline">${since ? `${plural(since, 'comment')}, no` : 'No'} summary yet · ${press}</div>` : '';
  const body = [...(open ? old.map(c => commentHtml(c, t).replace('class="comment', 'class="comment arch')) : []), ...rest.map(c => commentHtml(c, t))].join('');
  return line + (body || '<div class="empty">No comments yet</div>') + draftHtml(t);
}

function draftHtml(t) {
  if (drafts[t.id] == null) return '';
  return `<div class="sumdraft"><div class="who"><b>Summary draft</b> · posted only when you press Post; older comments then go to the archive</div>
    <niu-box id="sum-${t.id}" class="cedit" data-rich="1" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Summary draft">${safeHtml(drafts[t.id])}</niu-box>
    <div class="row"><button class="attach" type="button" data-act="sumdrop" data-id="${t.id}">Discard</button><button class="send" type="button" data-act="sumpost" data-id="${t.id}">Post</button></div></div>`;
}

// "Summary:" stays the first text, whatever the edit did to it
export function withLead(html) {
  if (SUMMARY.test(html)) return html;
  return `<p><b>Summary:</b></p>${html}`;
}

Object.assign(ACTIONS, {
  cutshow(id) {
    const s = openSet();
    s.has(id) ? s.delete(id) : s.add(id);
    store.set(OPEN_KEY, JSON.stringify([...s].slice(-200)));
    render();
  },
  async summarize(id) {
    if (busy.has(id)) return;
    if (drafts[id] != null) return document.getElementById(`sum-${id}`)?.focus();
    busy.add(id);
    render();
    try {
      const r = await srv('/ai/summarize', { body: { task: id } });
      if (!r) throw new Error('no connection');
      if (r.status === 404 && !byId(id)) throw new Error('the task is gone');
      if (r.status === 404 || r.status === 405) { S.sumOff = true; throw new Error('the server cannot summarize yet'); }
      const data = await r.json().catch(() => null);
      if (!r.ok || !data?.text?.trim()) throw new Error({ 401: 'only the Boss can use this', 429: 'the monthly AI limit is reached' }[r.status] || data?.message || `the service answered ${r.status}`);
      drafts[id] = withLead(safeHtml(data.text.trim()));
      toast('Summary draft ready: check it, then Post');
    } catch (e) { toast(`Not summarized: ${e.message}`); }
    busy.delete(id);
    render();
    document.getElementById(`sum-${id}`)?.scrollIntoView({ block: 'nearest' });
  },
  sumdrop(id) { delete drafts[id]; render(); },
  sumpost(id, _, t) {
    const box = document.getElementById(`sum-${id}`);
    if (!box || !box.textContent.trim()) return toast('The summary is empty');
    const html = withLead(safeHtml(box.innerHTML));
    write(async () => {
      const c = await call(`/tasks/${id}/comments`, { method: 'PUT', body: { comment: html } });
      t.comments = [...(t.comments || []), { ...c, author: c.author?.name ? c.author : S.me }];
      delete drafts[id];
      toast('Summary posted, the older comments are in the archive');
      render();
    });
  },
});
