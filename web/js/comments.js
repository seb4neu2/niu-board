// Comments: drafts kept on the device, the comment box, sending, editing and deleting your own.
import { BOARD_URL, CLAUDE_LOGIN, VIKUNJA } from './config.js';
import { $, ACTIONS, byId, CLIPBOARD, esc, pending, plural, REWRITE, rewriting, S, stamp, store, unread } from './state.js';
import { call, write } from './api.js';
import { clean, safeHtml } from './desc.js';
import { render, toast } from './render.js';
import { isBrief } from './card.js';
import { zoneName } from './time.js';
import { fmtSize, putFile, shrinkImage } from './upload.js';

// Half-typed comments (#448) are kept on the device: every change to `drafts` is saved a moment later, and when the page hides
const DRAFTS_KEY = 'niu_drafts';
let draftsTimer = 0;
export const saveDrafts = () => { clearTimeout(draftsTimer); draftsTimer = 0; const o = {}; for (const k in drafts) if ((drafts[k] || '').trim()) o[k] = drafts[k]; store.set(DRAFTS_KEY, JSON.stringify(o)); };
export const drafts = new Proxy((() => { try { const o = JSON.parse(localStorage.getItem(DRAFTS_KEY)) || {}; return Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'string')); } catch { return {}; } })(), {
  set(o, k, v) { o[k] = v; if (!draftsTimer) draftsTimer = setTimeout(saveDrafts, 300); return true; },
  deleteProperty(o, k) { delete o[k]; if (!draftsTimer) draftsTimer = setTimeout(saveDrafts, 300); return true; },
});
addEventListener('pagehide', saveDrafts);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveDrafts(); });
// A typed comment as HTML (#448): escaped, a web address and #123 become links (the task link is the board's own, see TASK_LINK)
export function linkify(text) {
  let out = '', last = 0;
  for (const m of String(text ?? '').matchAll(/https?:\/\/[^\s<>"]+|(?<![\w&\/#])#\d+\b/g)) {
    let w = m[0], tail = '';
    if (w[0] !== '#') {
      let n;
      while ((n = w.match(/[.,;:!?'"\]]$|\)$/)) && (n[0] !== ')' || (w.match(/\(/g) || []).length < (w.match(/\)/g) || []).length)) tail = n[0] + tail, w = w.slice(0, -1);
      if (!/^https?:\/\/[^/]/.test(w)) continue;
    }
    out += esc(text.slice(last, m.index)) + `<a href="${w[0] === '#' ? `${BOARD_URL}/${w}` : esc(w)}">${esc(w)}</a>`;
    last = m.index + w.length;
  }
  return (out + esc(text.slice(last))).replace(/\n/g, '<br>');
}

let editC = null;   // the own comment being edited: {cid, html}
export function commentHtml(c, t) {
  const isNew = unread(t).some(n => n.comment === c.id);
  const sum = c.author?.username === CLAUDE_LOGIN && /^\s*(<[^>]+>\s*)*(Done|Gotowe)\b/i.test(c.comment || '');
  const mine = !!c.id && !!c.author?.username && c.author.username === S.me?.username;   // edit and delete: own comments only (#448)
  const editingIt = mine && editC?.cid === c.id;
  const tools = mine && !editingIt ? ` <span class="ctools"><button class="linkbtn" data-act="cedit" data-id="${t.id}" data-to="${c.id}">Edit</button> <button class="linkbtn" data-act="cdel" data-id="${t.id}" data-to="${c.id}">Delete</button></span>` : '';
  const body = editingIt
    ? `<niu-box id="edit-c-${c.id}" class="cedit" data-rich="1" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Edit your comment">${safeHtml(editC.html)}</niu-box><div class="row"><button class="attach" type="button" data-act="ccancel" data-id="${t.id}" data-to="${c.id}">Cancel</button><button class="send" type="button" data-act="csave" data-id="${t.id}" data-to="${c.id}">Save</button></div>`
    : clean(isBrief(c) ? c.comment.replace(/🔵\uFE0F?\s*/u, '') : c.comment, t);
  return `<div class="comment${c.author?.username && c.author.username === S.me?.username ? ' mine' : ''}${sum ? ' summary' : ''}"${c.id ? ` data-cid="${c.id}"` : ''}><div class="who"><b>${esc(c.author?.name || c.author?.username)}</b> · <span title="${esc(zoneName(S.viewZone))} time">${esc(stamp(c.created))}</span>${isNew ? ' · <i>new</i>' : ''}${tools}</div>
    <div class="body">${body}</div></div>`;
}

// #626: each waiting file is a row with its own bar; it uploads at once, Send only posts the comment
function namesHtml(id) {
  return (pending[id] || []).map((f, i) => {
    const pct = Math.round((f.pct || 0) * 100);
    const note = f.state === 'fail' ? `<span class="uerr">${esc(f.err || 'failed')}</span><button type="button" class="linkbtn" data-act="uretry" data-id="${id}" data-i="${i}">Retry</button>`
      : f.state === 'done' ? '<span class="uok">✓</span>'
      : `<span>${f.state === 'prep' ? 'Shrinking' : `${pct}%`}</span>`;
    const orig = f.orig && f.state !== 'prep' ? `<button type="button" class="linkbtn" data-act="uorig" data-id="${id}" data-i="${i}" title="Upload the full-size picture instead">Original</button>` : '';
    return `<div class="urow ${f.state || ''}"><span class="uname" title="${esc(f.name)}">${esc(f.name)} · ${fmtSize(f.blob.size)}</span>${note}${orig}<button type="button" class="unattach" data-act="unattach" data-id="${id}" data-i="${i}" aria-label="Remove ${esc(f.name)}" title="Remove">×</button><div class="ubar"><i style="width:${f.state === 'done' ? 100 : pct}%"></i></div></div>`;
  }).join('');
}
const showNames = id => document.querySelectorAll(`[data-names="${id}"]`).forEach(s => { s.innerHTML = namesHtml(id); });

// Start (or restart) one file's upload; f.job settles when it is done or failed.
function startUpload(id, f) {
  f.state = 'up'; f.pct = 0; f.err = null;
  f.job = (async () => {
    if (!f.tried) {
      f.tried = true;
      f.state = 'prep'; showNames(id);
      const small = await shrinkImage(f.blob);
      if (small) { f.orig = f.blob; f.blob = small; f.name = f.name.replace(/\.\w+$/, '') + '.webp'; }
      f.state = 'up';
    }
    if (f.removed) return;
    showNames(id);
    let last = 0;
    try {
      f.att = await putFile(id, f, p => { f.pct = p; if (p - last >= 0.01 || p === 1) { last = p; showNames(id); } });
      f.state = 'done'; f.pct = 1;
      if (f.removed) { call(`/tasks/${id}/attachments/${f.att.id}`, { method: 'DELETE' }).catch(() => {}); return; }
    } catch (e) {
      if (e.aborted) return;
      f.state = 'fail'; f.err = e.message;
    }
    showNames(id);
  })();
}

export function addPending(id, files) {
  const add = files.map(f => ({ blob: f.blob, name: f.name }));
  pending[id] = [...(pending[id] || []), ...add];
  add.forEach(f => startUpload(id, f));
  showNames(id);
}
// A file that went up before Send is a loose attachment until the comment holds it: remove it from the task too.
async function dropFile(id, f) {
  f.xhr?.abort();
  f.removed = true;
  if (f.att) { try { await call(`/tasks/${id}/attachments/${f.att.id}`, { method: 'DELETE' }); } catch { /* stays on the task */ } }
}

// #199: the comment box is an editable area, not a textarea: only such a field takes a picture from the phone
// keyboard (Gboard's clipboard). To the rest of the code it acts like a textarea (value, selectionStart).
// Text stays plain; a picture, however it arrives, becomes one of the comment's attachments.
class NiuBox extends HTMLElement {
  get value() { return (this.innerText || '').replace(/\u00a0/g, ' ').replace(/\n$/, ''); }
  set value(v) { this.textContent = v; }
  get selectionStart() { return null; }
}
customElements.define('niu-box', NiuBox);
export const isBox = el => el?.tagName === 'TEXTAREA' || el?.tagName === 'NIU-BOX';
export function insertPlain(box, text) {
  box.focus();
  const sel = getSelection();
  if (box.lastRange && box.contains(box.lastRange.startContainer)) { sel.removeAllRanges(); sel.addRange(box.lastRange); }
  else if (!sel.rangeCount || !box.contains(sel.anchorNode)) { const r = document.createRange(); r.selectNodeContents(box); r.collapse(false); sel.removeAllRanges(); sel.addRange(r); }
  document.execCommand('insertText', false, text);
}
// Pictures that got into the box anyway (a keyboard inserting an image) go to the attachments
export async function boxPictures(box) {
  const imgs = [...box.querySelectorAll('img')];
  if (!imgs.length) return;
  const id = box.dataset.draft, files = [];
  for (const img of imgs) {
    try { const b = await (await fetch(img.src)).blob(); files.push({ blob: b, name: `screenshot.${(b.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}` }); }
    catch { toast('That picture could not be read: use the Screenshot or Attach file button'); }
    img.remove();
  }
  if (files.length) addPending(id, files);
  drafts[id] = box.value;
}
export function compose(t, where, send = true) {   // send false: the buttons around it send (the queue, #447)
  return `<form class="compose ${where}-c" data-compose="${t.id}">
    <niu-box id="${where}-text-${t.id}" data-draft="${t.id}" contenteditable="true" role="textbox" aria-multiline="true" placeholder="Write a comment" aria-label="Comment">${esc(drafts[t.id] || '')}</niu-box>
    <div class="uploads" data-names="${t.id}">${namesHtml(t.id)}</div>
    <div class="row"><label class="attach">Attach file<input id="${where}-file-${t.id}" type="file" multiple data-file="${t.id}"></label>${CLIPBOARD ? `<button class="attach" type="button" data-act="screenshot" data-id="${t.id}" title="Attach the picture on the clipboard, such as the screenshot you just took">Screenshot</button>` : ''}${t.files?.length ? `<select class="attach filepick" data-filepick="${t.id}" aria-label="Name a file of this task" title="Name a file of this task in the comment"><option value="">📎 File</option>${t.files.slice().reverse().map(f => `<option>${esc(f.file?.name)}</option>`).join('')}</select>` : ''}${REWRITE ? `<button class="attach" type="button" data-act="polish" data-id="${t.id}" title="Rewrite your draft, you check it before sending"${rewriting.has(`polish-${t.id}`) ? ' disabled' : ''}>Polish</button>` : ''}${send ? '<button class="send" type="submit">Send</button>' : ''}</div>
  </form>`;
}

export function thread(t) {
  if (!t.comments) return '<div class="thread"><div class="empty">Loading comments</div></div>';
  const last = t.comments.slice(-2), older = t.comments.length - last.length;
  return `<div class="thread">${older ? `<button class="older" data-act="open" data-id="${t.id}">${plural(older, 'earlier comment')}</button>` : ''}
    ${last.map(c => commentHtml(c, t)).join('') || '<div class="empty">No comments yet</div>'}${compose(t, 'card')}</div>`;
}

Object.assign(ACTIONS, {
  unattach(id, el) {
    const list = pending[id] || [], f = list[+el.dataset.i];
    if (!f) return;
    dropFile(id, f);
    pending[id] = list.filter(x => x !== f);
    if (!pending[id].length) delete pending[id];
    showNames(id);
  },
  uretry(id, el) { const f = pending[id]?.[+el.dataset.i]; if (f) { startUpload(id, f); showNames(id); } },
  async uorig(id, el) {   // the full-size picture instead of the shrunk one
    const f = pending[id]?.[+el.dataset.i];
    if (!f?.orig) return;
    const old = { ...f };
    f.xhr?.abort();
    if (old.att) call(`/tasks/${id}/attachments/${old.att.id}`, { method: 'DELETE' }).catch(() => {});
    f.blob = f.orig; f.orig = null; f.att = null; f.name = f.name.replace(/\.webp$/, '') + (f.blob.type === 'image/png' ? '.png' : f.blob.type === 'image/jpeg' ? '.jpg' : '.webp');
    startUpload(id, f); showNames(id);
  },
  async screenshot(id) {
    try {
      const files = [];
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find(x => x.startsWith('image/'));
        if (type) files.push({ blob: await item.getType(type), name: `screenshot-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.${type.split('/')[1]}` });
      }
      if (files.length) addPending(id, files);
      else toast(matchMedia('(pointer: coarse)').matches ? 'On the phone: after the screenshot tap Share → Niu Board' : 'No picture on the clipboard: take or copy a screenshot first');
    } catch { toast(matchMedia('(pointer: coarse)').matches ? 'On the phone: after the screenshot tap Share → Niu Board' : 'The browser did not allow reading the clipboard'); }
  },
  cedit(id, el, t) {
    const c = t.comments?.find(x => x.id === +el.dataset.to);
    if (!c) return;
    editC = { cid: c.id, html: c.comment };
    render();
    $(`edit-c-${c.id}`)?.focus();
  },
  ccancel() { editC = null; render(); },
  csave(id, el, t) {
    const c = t.comments?.find(x => x.id === +el.dataset.to), box = $(`edit-c-${el.dataset.to}`);
    if (!c || !box) return;
    const html = box.textContent.trim() || box.querySelector('img') ? safeHtml(box.innerHTML) : '';
    if (!html) return toast('Empty: use Delete to remove the comment');
    write(async () => {
      const done = await call(`/tasks/${id}/comments/${c.id}`, { method: 'POST', body: { comment: html } });
      Object.assign(c, { comment: html }, done?.updated ? { updated: done.updated } : {});
      editC = null;
      toast('Comment saved');
      render();
    });
  },
  cdel(id, el, t) {
    const c = t.comments?.find(x => x.id === +el.dataset.to);
    if (!c || !confirm('Delete this comment? It cannot be undone.')) return;
    write(async () => {
      await call(`/tasks/${id}/comments/${c.id}`, { method: 'DELETE' });
      t.comments = t.comments.filter(x => x !== c);
      toast('Comment deleted');
      render();
    });
  },
});

const sendingC = new Set();   // #657: a second Send while the first waits for its uploads would post it twice
export async function sendComment(id) {
  const t = byId(id), text = (drafts[id] || '').trim(), files = pending[id] || [];
  if (!text && !files.length) return false;
  if (sendingC.has(id)) { toast('Still sending…'); return false; }
  sendingC.add(id);
  let sent = false;
  await write(async () => {
    let html = text ? `<p>${linkify(text)}</p>` : '';
    if (files.length) {
      await Promise.all(files.map(f => f.job));
      for (const f of files) if (f.state === 'fail') { startUpload(id, f); showNames(id); await f.job; }   // one more try before giving up
      const bad = files.filter(f => f.state !== 'done');
      if (bad.length) { showNames(id); throw new Error(`${bad.map(f => f.name).join(', ')} did not upload: Retry or remove it`); }
      for (const f of files) {
        const att = f.att;
        html += (att.file?.mime || f.blob.type || '').startsWith('image/')
          ? `<img data-src="${VIKUNJA}/api/v2/tasks/${id}/attachments/${att.id}" src="#" id="tiptap-image-${id}-${att.id}">`
          : `<p>📎 <a href="${VIKUNJA}/api/v1/tasks/${id}/attachments/${att.id}">${esc(att.file?.name || f.name)}</a></p>`;
      }
      t.files = [...t.files, ...files.map(f => f.att)];
    }
    const c = await call(`/tasks/${id}/comments`, { method: 'PUT', body: { comment: html } });
    delete drafts[id];
    delete pending[id];
    showNames(id);
    document.querySelectorAll(`[data-draft="${id}"]`).forEach(x => { x.value = ''; });
    t.comments = [...(t.comments || []), { ...c, author: c.author?.name ? c.author : S.me }];
    render();
    const body = document.querySelector(`#win-${id} .p-body`);
    if (body) body.scrollTop = body.scrollHeight;
    toast('Comment added');
    sent = true;
  }, id);
  sendingC.delete(id);
  return sent;
}
// Where the caret was in a comment box, so the "📎 File" picker can type there
document.addEventListener('selectionchange', () => {
  const sel = getSelection(), box = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest('niu-box');
  if (box && sel.rangeCount) box.lastRange = sel.getRangeAt(0).cloneRange();
});

// A pasted screenshot waits as the comment's attachment, in the task's comment box or anywhere in the open task
document.addEventListener('paste', e => {
  const files = [...(e.clipboardData?.files || [])];
  const form = e.target.closest?.('[data-compose]') || document.querySelector(`#win-${S.openId} .panel-c`);
  const box = e.target.closest?.('niu-box');
  if (!files.length && box) { e.preventDefault(); insertPlain(box, e.clipboardData?.getData('text/plain') || ''); return; }   // text stays plain
  if (!files.length || !form) return;
  e.preventDefault();
  addPending(form.dataset.compose, files.map(f => ({ blob: f, name: f.name || 'screenshot.png' })));
});
