// A task's files: versions and the 📦 archive line, file buttons, the picture viewer.
import { $, ACTIONS, API, byId, CHEV, esc, images, S } from './state.js';
import { call, write } from './api.js';
import { saveFields } from './data.js';
import { ARCHIVE_LINE } from './desc.js';
import { render, toast } from './render.js';
import { renderOverlay } from './windows.js';
import { isMd } from './mdview.js';

const archOpen = new Set();
const isImage = f => (f.file?.mime || '').startsWith('image/') || /\.(png|jpe?g|gif|webp|heic|svg)$/i.test(f.file?.name || '');
export const fileSize = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round((n || 0) / 1e3))} kB`;

export function stem(name) {
  let s = name.toLowerCase().trim(), ext = '', prev;
  const m = s.match(/\.[a-z0-9]{1,6}$/);
  if (m) { ext = m[0]; s = s.slice(0, -ext.length); }
  do { prev = s; s = s.replace(/[\s_.-]*(\(\d+\)|v\d+|ver\d+|wersja\s*\d+|final|copy|kopia)$/i, ''); } while (s !== prev && s);
  return (s || prev) + ext;
}

export function archiveOf(desc) {
  const doc = new DOMParser().parseFromString(desc || '', 'text/html');
  const line = [...doc.body.querySelectorAll('p')].reverse().find(p => ARCHIVE_LINE.test(p.textContent));
  const text = line?.textContent || '';
  line?.remove();
  const [arch, kept = ''] = text.replace(ARCHIVE_LINE, '').split(/(?:·\s*)?(?:Kept|Zostaw)\s*:/i);
  const ids = s => new Set([...s.matchAll(/\[(\d+)\]/g)].map(x => +x[1]));
  const rest = doc.body.innerHTML.trim();
  return { rest: rest === '<p></p>' ? '' : rest, ids: ids(arch), kept: ids(kept) };
}

// a file other than the newest one of its name, images aside (every screenshot is "screenshot.png")
export function isOlder(t, f) {
  if (isImage(f)) return false;
  const k = stem(f.file?.name || '');
  return t.files.some(x => x.id > f.id && !isImage(x) && stem(x.file?.name || '') === k);
}

export function sortFiles(t) {
  const { ids, kept } = archiveOf(t.desc);
  const inArch = f => ids.has(f.id) || (isOlder(t, f) && !kept.has(f.id));
  return { now: t.files.filter(f => !inArch(f)), arch: t.files.filter(inArch), inArch };
}

export function archiveHtml(t, ids, kept) {
  const name = id => `${t.files.find(x => x.id === id)?.file?.name || 'file'} [${id}]`;
  const has = id => t.files.some(x => x.id === id);
  const a = [...ids].filter(has).map(name), k = [...kept].filter(has).map(name);
  if (!a.length && !k.length) return '';
  return `<p>📦 Archive: ${esc([a.join(', '), k.length ? `Kept: ${k.join(', ')}` : ''].filter(Boolean).join(' · '))}</p>`;
}

// the description with a new archive line, built from Vikunja's current text
function withArchive(t, change) {
  return full => {
    const { rest, ids, kept } = archiveOf(full.description);
    change(ids, kept);
    return { description: rest + archiveHtml(t, ids, kept) };
  };
}

// "📎 name" in any comment or description names a file of the task (#138): it becomes its button,
// so a comment can point at a file without a link; the newest file of that name, the longest name first
export function fileMentions(doc, t) {
  const names = [...new Set(t.files.map(f => f.file?.name).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!names.length) return;
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT), nodes = [];
  while (walker.nextNode()) if (walker.currentNode.nodeValue.includes('📎') && !walker.currentNode.parentElement.closest('a, pre, code')) nodes.push(walker.currentNode);
  for (let node of nodes) {
    let i;
    while (node && (i = node.nodeValue.indexOf('📎')) >= 0) {
      const after = node.nodeValue.slice(i + 2), lead = after.match(/^\s*/)[0];
      const name = names.find(n => after.slice(lead.length).startsWith(n));
      if (!name) { node = node.splitText(i + 2); continue; }
      const rest = node.splitText(i + 2 + lead.length);
      const tail = rest.splitText(name.length);
      const a = doc.createElement('a');
      a.textContent = name;
      rest.replaceWith(a);
      if (!lead) a.before(' ');
      fileButton(a, t, t.id, [...t.files].reverse().find(f => f.file?.name === name).id);
      node = tail;
    }
  }
}

export function fileButton(el, t, task, att) {
  const f = t?.id === task ? t.files.find(x => x.id === att) : null;
  const name = el.textContent.trim() || f?.file?.name || 'file';
  el.removeAttribute('href');
  el.className = 'filechip inline';
  if (t && !f && t.id === task) { el.textContent = `${name} · deleted`; el.classList.add('gone'); return; }
  Object.assign(el.dataset, { act: 'file', id: task, to: att, name: f?.file?.name || name });
  el.setAttribute('role', 'button');
  el.tabIndex = 0;
  if (f && sortFiles(t).inArch(f)) el.textContent = `${name} · archive`;
}

export function filesHtml(t) {
  if (!t.files.length) return '';
  const { now, arch } = sortFiles(t), open = archOpen.has(t.id);
  const item = (f, inArch) => `<span class="fileitem"><button class="filechip" data-act="file" data-id="${t.id}" data-to="${f.id}" data-name="${esc(f.file?.name)}">${esc(f.file?.name)} <small>${fileSize(f.file?.size)}</small></button><button class="fileact" data-act="archfile" data-id="${t.id}" data-to="${f.id}" title="${inArch ? 'Back from the archive' : 'Move to the archive'}" aria-label="${inArch ? 'Back from the archive' : 'Move to the archive'}">${inArch ? '↑' : '📦'}</button><button class="fileact" data-act="delfile" data-id="${t.id}" data-to="${f.id}" title="Delete the file" aria-label="Delete the file">×</button></span>`;
  return `${now.length ? `<div class="files">${now.map(f => item(f, false)).join('')}</div>` : ''}${arch.length ? `<div class="archive"><button class="archhead" data-act="archtoggle" data-id="${t.id}" aria-expanded="${open}">📦 Archive (${arch.length})${CHEV}</button>${open ? `<div class="files">${arch.map(f => item(f, true)).join('')}</div>` : ''}</div>` : ''}`;
}

// #256: a picture opens big: a tap switches fit / full size, ‹ › or a swipe go through the task's pictures,
// ×, Esc, a tap beside it or Back close it
export let viewer = null;
const showable = name => /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(name || '');
export function openViewer(task, att, name) {
  const t = byId(task);
  let list = (t?.files || []).filter(f => isImage(f) && showable(f.file?.name)).map(f => ({ task, att: f.id, name: f.file?.name || 'picture' }));
  if (!list.some(x => x.att === att)) list = [{ task, att, name: name || t?.files.find(f => f.id === att)?.file?.name || 'picture' }, ...list];
  viewer = { list, i: list.findIndex(x => x.att === att), big: false };
  renderViewer();
}
export function closeViewer() { viewer = null; renderViewer(); }
export function stepViewer(d) { if (!viewer || viewer.list.length < 2) return; viewer.i = (viewer.i + d + viewer.list.length) % viewer.list.length; viewer.big = false; renderViewer(); }
async function renderViewer() {
  let box = $('viewer');
  if (!box) { box = document.createElement('div'); box.id = 'viewer'; document.body.append(box); }
  if (!viewer) { box.innerHTML = ''; return; }
  const v = viewer, x = v.list[v.i], url = `${API}/tasks/${x.task}/attachments/${x.att}`;
  box.innerHTML = `<div class="vw${v.big ? ' big' : ''}" role="dialog" aria-label="Picture"><div class="vw-top"><span class="vw-name">${esc(x.name)}${v.list.length > 1 ? ` <small>· ${v.i + 1} of ${v.list.length}</small>` : ''} <small class="vw-hint">· tap the picture ${v.big ? 'to fit it' : 'for full size'}</small></span>
    <button data-act="vdown">Download</button><button data-act="vclose" aria-label="Close" title="Close (Esc)">×</button></div>
    <div class="vw-stage" data-act="vclose"><img alt="${esc(x.name)}" data-act="vbig" draggable="false"></div>
    ${v.list.length > 1 ? '<button class="vw-nav prev" data-act="vprev" aria-label="Previous picture">‹</button><button class="vw-nav next" data-act="vnext" aria-label="Next picture">›</button>' : ''}</div>`;
  try {
    const src = imageUrls[url] || await (images[url] ||= fetchFile(url).then(u => (imageUrls[url] = u)));
    if (!src) throw new Error('no picture');
    if (viewer === v && v.list[v.i] === x) box.querySelector('img').src = src;
  } catch (e) { delete images[url]; if (viewer === v) box.querySelector('img').alt = 'The picture could not be loaded'; }
}
let vSwipe = null;
document.addEventListener('pointerdown', e => { vSwipe = viewer && !viewer.big && e.target.closest('.vw-stage') ? { x: e.clientX, y: e.clientY } : null; });
document.addEventListener('pointerup', e => {
  if (!vSwipe) return;
  const dx = e.clientX - vSwipe.x, dy = e.clientY - vSwipe.y;
  vSwipe = null;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { S.swallowClick = true; setTimeout(() => { S.swallowClick = false; }, 300); stepViewer(dx < 0 ? 1 : -1); }
});

// the file's text; a blob: address cannot be fetched again (CSP connect-src 'self'), so no detour through fetchFile
export async function fetchText(url) {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${S.token}` }, credentials: 'same-origin' });
  if (!r.ok) throw new Error(`file answered ${r.status}`);
  return r.text();
}
export async function fetchFile(url) {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${S.token}` }, credentials: 'same-origin' });
  if (!r.ok) throw new Error(`file answered ${r.status}`);
  return URL.createObjectURL(await r.blob());
}

const imageUrls = {};
export function hydrateImages() {
  document.querySelectorAll('img[data-att]:not([src])').forEach(async img => {
    const url = img.dataset.att;
    if (imageUrls[url]) { img.src = imageUrls[url]; return; }
    images[url] ||= fetchFile(url).then(u => (imageUrls[url] = u)).catch(() => null);
    const blob = await images[url];
    if (blob) img.src = blob; else img.alt = 'Image could not be loaded';
  });
}

Object.assign(ACTIONS, {
  archtoggle(id) { if (archOpen.has(id)) archOpen.delete(id); else archOpen.add(id); renderOverlay(); },
  archfile(id, el, t) {
    const f = t.files.find(x => x.id === +el.dataset.to);
    if (!f) return;
    const out = sortFiles(t).inArch(f), older = isOlder(t, f);
    // moving out: drop it from the list, and for an older version mark it kept; moving in: the reverse
    saveFields(t, withArchive(t, (ids, kept) => {
      ids.delete(f.id); kept.delete(f.id);
      if (!out && !older) ids.add(f.id);
      if (out && older) kept.add(f.id);
    }), out ? 'Back from the archive' : 'Moved to the archive');
  },
  delfile(id, el, t) {
    const f = t.files.find(x => x.id === +el.dataset.to);
    if (!f || !confirm(`Delete ${f.file?.name} (${fileSize(f.file?.size)})? It cannot be undone.`)) return;
    write(async () => {
      await call(`/tasks/${id}/attachments/${f.id}`, { method: 'DELETE' });
      const { ids, kept } = archiveOf(t.desc);
      t.files = t.files.filter(x => x !== f);
      if (ids.has(f.id) || kept.has(f.id)) await saveFields(t, withArchive(t, () => {}), 'File deleted');
      else { toast('File deleted'); render(); }
    });
  },
  vclose(_, el, __, e) { closeViewer(); },
  vbig() { if (viewer) { viewer.big = !viewer.big; renderViewer(); } },
  vprev() { stepViewer(-1); },
  vnext() { stepViewer(1); },
  vdown() { const x = viewer?.list[viewer.i]; if (x) ACTIONS.file(x.task, { dataset: { to: x.att, name: x.name } }, null, true); },
  async file(id, el, _, save) {
    if (!save && showable(el.dataset.name)) return openViewer(id, +el.dataset.to, el.dataset.name);
    if (!save && isMd(el.dataset.name)) return ACTIONS.mdopen(id, el);   // #579
    try {
      const a = document.createElement('a');
      a.href = await fetchFile(`${API}/tasks/${id}/attachments/${el.dataset.to}`);
      a.download = el.dataset.name;
      a.click();
    } catch (e) { toast(e.message); }
  },
});
