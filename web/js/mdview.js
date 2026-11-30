// Markdown file window (#579): an attached .md file opens as a window like a task's (drag, ⛶, minimize, tab), read
// formatted, with Edit. Vikunja cannot overwrite an attachment, so Save uploads a new file of the same name: the
// board already treats the newest of a name as current and folds older ones into the 📦 archive (files.js).
// Windows live in memory only (a reload closes them); ids from FILE_BASE up (state.js), tasks > 0, sessions < 0.
import { $, ACTIONS, API, colorOf, esc, FILE_BASE, fileWins, ICON_HALF, ICON_MAX, ICON_MIN, projectOf, S, byId, wide } from './state.js';
import { call, srv, write } from './api.js';
import { render, toast } from './render.js';
import { closeMenus, placeNew } from './windows.js';
import { fetchText } from './files.js';
import { footSplit, mdDecor } from './mdext.js';

export const isMd = name => /\.(md|markdown)$/i.test(name || '');
const ALLOW = new Set(['P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'DEL', 'CODE', 'PRE', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'A', 'HR', 'SUP', 'SUB', 'KBD',
  'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD', 'SPAN', 'DIV', 'DETAILS', 'SUMMARY', 'INS', 'MARK']);

// What marked wrote, cut to safe tags: no script, no outside picture (the page may load our own address only), links open in a new tab.
// base (the board's own files only, e.g. the manual): a picture with a plain relative path stays, read from that folder.
export function mdSafe(html, base = '') {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  const walk = node => {
    for (const el of [...node.children]) {
      walk(el);
      if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(el.tagName)) { el.remove(); continue; }
      const src = el.getAttribute('src') || '';
      if (el.tagName === 'IMG' && base && /^[\w-][\w./-]*$/.test(src) && !src.includes('..')) {
        const alt = el.getAttribute('alt') || '';
        for (const a of [...el.attributes]) el.removeAttribute(a.name);
        el.setAttribute('src', base + src); el.setAttribute('alt', alt); el.setAttribute('loading', 'lazy');
        continue;
      }
      if (el.tagName === 'IMG') { el.replaceWith(`🖼 ${el.getAttribute('alt') || el.getAttribute('src') || 'picture'}`); continue; }
      if (el.tagName === 'INPUT') { el.replaceWith(el.hasAttribute('checked') ? '☑ ' : '☐ '); continue; }
      if (!ALLOW.has(el.tagName)) { el.replaceWith(...el.childNodes); continue; }
      const href = el.getAttribute('href'), align = el.getAttribute('align');
      for (const a of [...el.attributes]) el.removeAttribute(a.name);
      if (el.tagName === 'A' && href && /^(https?:|mailto:|#)/i.test(href)) {
        el.setAttribute('href', href);
        if (!href.startsWith('#')) { el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer'); }
      }
      if (align && /^(left|right|center)$/.test(align)) el.setAttribute('align', align);
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}
let lib = null;
export async function mdRender(text, base = '') {
  lib ||= import('../vendor/marked.esm.js');   // loaded on the first file opened, not at start-up
  const { marked } = await lib, md = t => mdSafe(marked.parse(t, { gfm: true, async: false }), base);
  const { body, notes } = footSplit(text);   // GitHub's extras (#587): mdext.js
  return mdDecor(md(body), notes.map(([k, t]) => [k, md(t)]));
}

// The editor's cheat sheet: what you type, what it gives; a tap puts it at the cursor ("▮" = where the selected text goes)
// A plain string is a group's title (#587: GitHub's basic writing syntax).
const CHEAT = ['Text', ['# Title', 'Heading (## smaller, ### smaller)', '# ▮'], ['**bold**', 'Bold', '**▮**'], ['*italic*', 'Italic', '*▮*'],
  ['***both***', 'Bold and italic', '***▮***'], ['~~gone~~', 'Strikethrough', '~~▮~~'], ['<ins>under</ins>', 'Underline', '<ins>▮</ins>'],
  ['H<sub>2</sub>O', 'Subscript', '<sub>▮</sub>'], ['x<sup>2</sup>', 'Superscript', '<sup>▮</sup>'], ['`code`', 'Code in a line', '`▮`'],
  ['line\\', 'New line, same paragraph (\\ at the end)', '\\\n▮'], [':+1:', 'Emoji (:smile: :tada: :rocket: …)', '▮:+1:'],
  ['`#f08c1c`', 'Colour with a swatch', '▮`#f08c1c`'], ['\\*', 'Show a sign as it is (\\ before it)', '\\▮'],
  'Lists', ['- item', 'Bullet list', '- ▮'], ['1. item', 'Numbered list', '1. ▮'], ['  - inner', 'List inside a list (2 spaces in)', '\n  - ▮'],
  ['- [ ] task', 'Checkbox', '- [ ] ▮'],
  'Blocks', ['> quote', 'Quote', '> ▮'], ['> [!NOTE]', 'Note box', '> [!NOTE]\n> ▮'], ['> [!TIP]', 'Tip box', '> [!TIP]\n> ▮'],
  ['> [!IMPORTANT]', 'Important box', '> [!IMPORTANT]\n> ▮'], ['> [!WARNING]', 'Warning box', '> [!WARNING]\n> ▮'],
  ['> [!CAUTION]', 'Caution box', '> [!CAUTION]\n> ▮'], ['```', 'Code block (three backticks, again to close)', '```\n▮\n```'],
  ['<details>', 'Folded part (a tap opens it)', '<details>\n<summary>Title</summary>\n\n▮\n\n</details>'],
  ['| a | b |', 'Table (second row |---|---|)', '| ▮ | b |\n|---|---|\n| 1 | 2 |'], ['---', 'Line across', '\n---\n'],
  ['<!-- note -->', 'Hidden note (not shown)', '<!-- ▮ -->'],
  'Links', ['[text](url)', 'Link', '[▮](https://)'], ['[text](#heading)', 'Link to a heading here', '[▮](#heading)'], ['#587', 'Task link', '#▮'],
  ['text[^1]', 'Footnote mark', '▮[^1]'], ['[^1]: note', 'Footnote text (own line, anywhere)', '\n[^1]: ▮']];
const cheatHtml = id => `<div class="mdcheat" role="group" aria-label="Markdown help">${CHEAT.map((r, i) => typeof r === 'string' ? `<h4>${esc(r)}</h4>` :
  `<button type="button" data-act="mdput" data-id="${id}" data-i="${i}" title="${esc(r[1])}"><code>${esc(r[0])}</code><span>${esc(r[1])}</span></button>`).join('')}</div>`;

let next = FILE_BASE;
const MANUAL = 'manual/MANUAL.md';
// A file has a view window (fileWins[id] = the file) and, after Edit, an editor window ({of: view id, role: 'edit'}) that
// shares its text: view on the left, editor on the right, the view redrawn as you type (#579).
const docOf = id => { const w = fileWins[id]; return w && w.role === 'edit' ? fileWins[w.of] : w; };
const fileOf = docOf;
export const fileColor = id => { const f = docOf(id), t = byId(f?.task); return colorOf(t ? projectOf(t) : S.projects.find(p => p.id === f?.project) || S.projects[0]); };

export function mdHtml(w, geo) {
  const f = docOf(w.id), me = fileWins[w.id];
  if (!f) return '';
  const on = w.id === S.openId, editor = me.role === 'edit', both = f.ed && fileWins[f.ed];
  const body = f.err ? `<p class="mderr">${esc(f.err)}</p>`
    : f.text === null ? '<p class="mdwait">Loading…</p>'
    : editor ? `${me.help ? cheatHtml(w.id) : ''}<textarea class="mdtext" id="mdt-${w.id}" data-md="${w.id}" spellcheck="false" aria-label="Markdown text">${esc(f.draft)}</textarea>`
    : `<div class="md">${f.html || ''}</div>`;
  const swap = both ? `<button class="place mdswap" data-act="mdswap" data-id="${w.id}" title="Switch between the view and the editor" aria-label="Switch between view and editor">⇄</button>` : '';
  return `<aside class="panel mdwin${editor ? ' mded' : ''}${geo ? ' win' : ''}${on ? ' focus' : ''}${w.slot === 'F' ? ' full' : ''}" id="win-${w.id}" data-win="${w.id}" role="dialog" aria-label="Markdown file" style="--pc:${fileColor(w.id)};${geo}">
    <div class="p-top"><div class="p-head"><h3>${editor ? '✎' : '📄'} ${esc(f.name)}</h3></div>
    <div class="p-acts"><span class="mdsub">${f.task ? `#${f.task}` : esc(f.doc?.dir || '')}</span><span class="wbtns">${swap}
      ${editor ? `<button class="place${me.help ? ' on' : ''}" data-act="mdhelp" data-id="${w.id}" title="Markdown cheat sheet" aria-label="Markdown cheat sheet" aria-pressed="${!!me.help}">Aa?</button><button class="place mdsave" data-act="mdsave" data-id="${w.id}">Save</button>`
        : f.own ? ''
        : `<button class="place" data-act="mdedit" data-id="${w.id}"${f.text === null ? ' disabled' : ''}>${both ? 'Editor' : 'Edit'}</button>${f.doc ? '' : `<button class="place" data-act="mddown" data-id="${w.id}">Download</button>`}`}
      <button class="icon" data-act="minimize" data-id="${w.id}" aria-label="Minimize" title="Minimize to the bar at the bottom">${ICON_MIN}</button>
      <button class="icon maxb" data-act="maximize" data-id="${w.id}" aria-label="${w.slot === 'F' ? 'Back to its place' : 'Full screen'}">${w.slot === 'F' ? ICON_HALF : ICON_MAX}</button>
      <button class="icon" data-act="close" data-id="${w.id}" aria-label="Close">×</button></span></div></div>
    <div class="p-body mdbody">${body}</div></aside>`;
}

async function load(id) {
  const f = fileOf(id);
  try {
    if (f.doc) {   // a project's own file on the server (#581)
      const r = await srv(`/docs/${f.doc.dir}/${encodeURIComponent(f.doc.name)}`);
      const j = await r?.json().catch(() => null);
      if (!r?.ok) throw new Error(j?.message || (r ? `the server answered ${r.status}` : 'no connection'));
      f.text = j.text ?? ''; f.hash = j.hash;   // the hash goes back with Save: a file a session changed meanwhile is refused, not overwritten
    } else if (f.own) {   // one of the board's own files (the manual, #710): read-only, its pictures beside it
      const r = await fetch(f.own, { cache: 'no-cache' });
      if (!r.ok) throw new Error(`the page answered ${r.status}`);
      f.text = await r.text();
    } else f.text = await fetchText(`${API}/tasks/${f.task}/attachments/${f.att}`);
    f.html = await mdRender(f.text, f.own ? f.own.replace(/[^/]*$/, '') : '');
  } catch (e) { f.err = `The file could not be opened: ${e.message}`; }
  render();
}

function shut(id) {   // forget a closed window's text (the tab goes with it, windows.js); the view outlives its editor's text
  const w = fileWins[id], open = x => S.wins.some(q => q.id === x) || S.dock.includes(x);
  if (!w || open(id)) return;
  if (w.role === 'edit') { const f = fileWins[w.of]; if (f) f.ed = null; delete fileWins[id]; } else if (!(w.ed && fileWins[w.ed])) delete fileWins[id];
}
const show = wid => {   // bring a file window to the front, as opening a task does
  placeNew(wid);
  S.wins.find(w => w.id === wid).seen = Date.now();
  S.dock = S.dock.filter(x => x !== wid);
  S.highlight = null; S.openId = wid; S.picker = null; S.menuOpen = false; S.editing = false; S.listKey = null;
};
let tick = 0;
const live = (id, f) => {   // the view follows the text while typing; only its body is redrawn, so the editor keeps its focus
  clearTimeout(tick);
  tick = setTimeout(async () => {
    f.html = await mdRender(f.draft);
    const box = f.ed && document.querySelector(`#win-${f.id} .md`);
    if (box) box.innerHTML = f.html;
  }, 150);
};

Object.assign(ACTIONS, {
  // a file chip of task `id`, attachment el.dataset.to (files.js sends every .md here)
  mdopen(id, el) {
    const att = +el.dataset.to, name = el.dataset.name;
    let wid = Object.keys(fileWins).map(Number).find(k => fileWins[k].task === id && fileWins[k].att === att);
    if (!wid) {
      wid = next++;
      fileWins[wid] = { id: wid, task: id, att, name, text: null, html: '', draft: '', err: '', ed: null };
    }
    show(wid);
    history.replaceState(history.state, '', location.pathname + location.search);
    render();
    if (fileWins[wid].text === null && !fileWins[wid].err) load(wid);
  },
  // a project's file (#581): dir = its folder on the server, project = its Vikunja id (the colour)
  docopen(id, el) {
    const dir = el.dataset.dir, name = el.dataset.name, project = +el.dataset.project || 0;
    let wid = Object.keys(fileWins).map(Number).find(k => fileWins[k].doc?.dir === dir && fileWins[k].doc?.name === name);
    if (!wid) {
      wid = next++;
      fileWins[wid] = { id: wid, doc: { dir, name }, project, name: dir === 'global' ? 'Global CLAUDE.md' : `${dir}/${name}`, text: null, html: '', draft: '', err: '', ed: null };
    }
    show(wid);
    history.replaceState(history.state, '', location.pathname + location.search);
    render();
    if (fileWins[wid].text === null && !fileWins[wid].err) load(wid);
  },
  // the manual (#710): web/manual/MANUAL.md, the same file GitHub shows as MANUAL.md
  manual() {
    let wid = Object.keys(fileWins).map(Number).find(k => fileWins[k].own === MANUAL);
    if (!wid) { wid = next++; fileWins[wid] = { id: wid, own: MANUAL, name: 'Manual', text: null, html: '', draft: '', err: '', ed: null }; }
    closeMenus();
    show(wid);
    history.replaceState(history.state, '', location.pathname + location.search);
    render();
    if (fileWins[wid].text === null && !fileWins[wid].err) load(wid);
  },
  mdedit(id) {   // the editor opens beside the view: view left, editor right (one at a time on the phone)
    const f = fileOf(id); if (!f || f.text === null) return;
    if (!(f.ed && fileWins[f.ed])) { f.ed = next++; fileWins[f.ed] = { role: 'edit', of: f.id, name: `✎ ${f.name}` }; f.draft = f.text; }
    show(f.id);
    if (wide()) {
      const v = S.wins.find(w => w.id === f.id); if (v) v.slot = 'L';
      show(f.ed);
      const e = S.wins.find(w => w.id === f.ed); if (e) e.slot = 'R';
    } else show(f.ed);
    render();
    $(`mdt-${f.ed}`)?.focus();
  },
  mdhelp(id) { const me = fileWins[id]; if (!me) return; me.help = !me.help; render(); $(`mdt-${id}`)?.focus(); },
  mdput(id, el) {   // id is the editor's (from the window), el the tapped row
    const box = $(`mdt-${id}`), f = fileOf(id), row = CHEAT[+el.dataset.i];
    if (!box || !f || !Array.isArray(row)) return;
    const a = box.selectionStart, b = box.selectionEnd, sel = box.value.slice(a, b), [pre, post = ''] = row[2].split('▮');
    const put = pre + sel + post;
    box.setRangeText(put, a, b, 'end');
    box.setSelectionRange(a + pre.length, a + pre.length + sel.length);
    f.draft = box.value; live(f.id, f); box.focus();
  },
  mdswap(id) { const f = fileOf(id), to = fileWins[id]?.role === 'edit' ? f.id : f.ed; if (!to) return; show(to); render(); $(`mdt-${to}`)?.focus(); },
  mddown(id) {
    const f = fileOf(id);
    if (f) ACTIONS.file(f.task, { dataset: { to: f.att, name: f.name } }, null, true);
  },
  mdsave(id) {
    const f = fileOf(id);
    if (!f || f.saving) return;
    if (f.draft === f.text) return toast('Nothing changed');
    f.saving = true;
    if (f.doc) {
      srv(`/docs/${f.doc.dir}/${encodeURIComponent(f.doc.name)}`, { method: 'PUT', body: { text: f.draft, ...(f.hash ? { base: f.hash } : {}) } }).then(async r => {
        const j = await r?.json().catch(() => null);
        if (!r?.ok) throw new Error(j?.message || (r ? `the server answered ${r.status}` : 'no connection'));
        f.text = f.draft; f.hash = j?.hash || f.hash; f.html = await mdRender(f.text);
        toast('Saved and committed');
      }).catch(e => toast(`Not saved: ${e.message}`)).finally(() => { f.saving = false; render(); });
      return;
    }
    write(async () => {
      try {
        const data = new FormData();
        data.append('files', new File([f.draft], f.name, { type: 'text/markdown' }));
        const done = await call(`/tasks/${f.task}/attachments`, { method: 'PUT', form: data });
        const att = done?.success?.[0];
        if (!att) throw new Error(done?.errors?.[0]?.message || 'the file was refused');
        const t = byId(f.task);
        if (t) t.files = [...t.files, att];
        f.att = att.id; f.text = f.draft; f.html = await mdRender(f.text);
        toast('Saved as a new version');
      } finally { f.saving = false; render(); }
    });
  },
});
document.addEventListener('input', e => {
  const box = e.target.closest?.('textarea[data-md]');
  const f = box && fileOf(+box.dataset.md);
  if (f) { f.draft = box.value; live(f.id, f); }
});
// a closed window's text is dropped a moment later, once windows.js has let go of it
document.addEventListener('click', e => { if (e.target.closest?.('[data-act="close"], [data-act="tabx"], [data-act="tabclose"]')) setTimeout(() => Object.keys(fileWins).forEach(k => shut(+k)), 50); });
// a link to a heading or footnote in the file (#587) scrolls its own window; #N stays a task link (events.js)
document.addEventListener('click', e => {
  const a = e.target.closest?.('.md a[href^="#"]'), h = a?.getAttribute('href').slice(1) || '';
  let to = h; try { to = decodeURIComponent(h); } catch {}
  to = to.toLowerCase();
  if (!a || !to || /^\d+$/.test(to)) return;
  e.preventDefault();
  // again after the click's redraw (it brings the window to the front and may draw its body fresh), only while the target is not at the top
  const win = a.closest('[data-win]')?.dataset.win;
  const go = () => {
    const el = document.querySelector(`#win-${win} .md [data-slug="${CSS.escape(to)}"]`), box = el?.closest('.mdbody');
    if (el && Math.abs(el.getBoundingClientRect().top - box.getBoundingClientRect().top) > 30) el.scrollIntoView({ block: 'start' });
  };
  [0, 80, 250, 600].forEach(ms => setTimeout(go, ms));
});
