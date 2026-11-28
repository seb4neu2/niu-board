import { $, ACTIONS, ALL, byId, colorOf, esc, isDone, projectOf, S, store } from './state.js';
import { ALL_HIDE } from './config.js';
import { call, write } from './api.js';
import { load } from './data.js';
import { NEW_IN, newInId } from './board.js';
import { toast } from './render.js';
import { bareTitle } from './card.js';
import { addPending, drafts } from './comments.js';
import { renderOverlay } from './windows.js';
import { openLinked } from './nav.js';
import { findHidden, findNum } from './find.js';
import { advFocus } from './advisor.js';

// Share → Niu Board (#199): sw.js keeps what Android shared; here the Boss picks the task (the one he had in
// front first, then the newest), and the files wait in its comment box as attachments, the text as its draft.
export let sharePick = null;
export async function takeShare() {
  history.replaceState(history.state, '', location.pathname + location.hash);
  const cache = await caches?.open('niu-share').catch(() => null);
  if (!cache) return;
  const files = [];
  let text = '';
  for (const req of await cache.keys()) {
    const r = await cache.match(req);
    if (/share-text$/.test(req.url)) text = await r.text();
    else files.push({ blob: await r.blob(), name: decodeURIComponent(r.headers.get('X-Name') || 'shared') });
    await cache.delete(req);
  }
  if (!files.length && !text) return;
  sharePick = { files, text, q: '', title: '', pid: S.project === ALL ? newInId() : S.project, first: advFocus?.() || (S.wins.some(w => w.id === S.openId) ? S.openId : null) };
  renderOverlay();
  setTimeout(() => $('share-q')?.focus({ preventScroll: true }), 50);
}
export function sharePickHtml() {
  const { files, text, q, first } = sharePick, words = q.toLowerCase().split(/\s+/).filter(Boolean), num = findNum(q);
  const hit = t => !words.length || words.every(w => `#${t.id} ${t.title}`.toLowerCase().includes(w));
  let list = S.tasks.filter(t => !isDone(t) && !findHidden(t.p) && t.id > 0 && (num ? String(t.id).startsWith(String(num)) : hit(t)))
    .sort((a, b) => (b.id === first) - (a.id === first) || Date.parse(b.updated) - Date.parse(a.updated)).slice(0, 12);
  const what = files.length ? `${files.length === 1 ? (files[0].blob.type.startsWith('image/') ? 'Picture' : 'File') : `${files.length} files`}` : 'Text';
  const pics = files.filter(f => f.blob.type.startsWith('image/')).slice(0, 3).map(f => `<img src="${(f.url ||= URL.createObjectURL(f.blob))}" alt="">`).join('');
  return `<div class="list sharepick" role="dialog" aria-label="${what} for which task"><h3>${what} for which task?</h3>
    ${pics ? `<div class="sp-pics">${pics}</div>` : ''}${text ? `<p class="sp-text">${esc(text.slice(0, 200))}</p>` : ''}
    <form class="sp-new" data-sharenew><b>New task</b>
      <input id="share-title" placeholder="${text ? 'Title (empty: first line of the text)' : 'Title of the new task'}" aria-label="Title of the new task" autocomplete="off" value="${esc(sharePick.title)}">
      <select id="share-proj" aria-label="Project of the new task">${S.projects.filter(p => !ALL_HIDE.includes(p.id) && p.id > 0).map(p => `<option value="${p.id}"${p.id === sharePick.pid ? ' selected' : ''}>${esc(p.title)}</option>`).join('')}</select>
      <button class="send" type="submit">Create task</button></form>
    <h4 class="sp-old">Or add to an open task</h4>
    <input id="share-q" type="search" placeholder="Task number or words" aria-label="Find the task" autocomplete="off" value="${esc(q)}">
    ${list.map(t => `<button data-act="sharego" data-id="${t.id}" style="--pc:${colorOf(projectOf(t))}"><span class="tnum">#${t.id}</span>${esc(bareTitle(t))}${t.id === first ? ' <small>open now</small>' : ''}</button>`).join('') || (num ? `<button data-act="sharego" data-id="${num}"><span class="tnum">#${num}</span>Open #${num}</button>` : '<p class="sp-text">No open task matches</p>')}
    <button class="rvswitch" data-act="sharenone">Cancel</button></div>`;
}
Object.assign(ACTIONS, {
  async sharego(id) {
    const { files, text } = sharePick;
    sharePick = null;
    await openLinked(id);
    if (!byId(id)) return;
    if (text) { drafts[id] = [drafts[id], text].filter(Boolean).join('\n'); document.querySelectorAll(`[data-draft="${id}"]`).forEach(b => { b.value = drafts[id]; }); }
    if (files.length) addPending(id, files);
    else toast('The text waits in the comment box: press Send');
  },
  async sharenew() {
    const { files, text, title, pid } = sharePick, first = text.trim().split('\n')[0].slice(0, 80), name = title.trim() || first;
    if (!name) return toast('Type a title first');
    if (!pid) return;
    sharePick = null;
    renderOverlay();
    store.set(NEW_IN, pid);
    await write(async () => {
      const t = await call(`/projects/${pid}/tasks`, { method: 'PUT', body: { title: name, ...(text.trim() && text.trim() !== name ? { description: `<p>${esc(text.trim()).replace(/\n/g, '<br>')}</p>` } : {}) } });
      await load(true);
      toast('Task added');
      await openLinked(t.id);
      if (files.length) addPending(t.id, files);
    });
  },
  sharenone() { sharePick = null; renderOverlay(); toast('Nothing was added'); },
});
