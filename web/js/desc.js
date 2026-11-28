// A task's text: the cleaner for what Vikunja stores, and the description lines ▶ Suggest, ⏳ After, ⏭ Then.
import { ALL_HIDE, VIKUNJA } from './config.js';
import { BLOCK_TAGS, bucketTitle, byId, DO_COL, isDone, isRec, KEEP_TAGS, PLAN_COL, REVIEW_COL, S, TASK_LINK } from './state.js';
import { call } from './api.js';
import { fileButton, fileMentions } from './files.js';
import { render } from './render.js';

// The description in its edit box and on the way back (#443): the same allowed tags as clean(), only href and
// src kept, nothing added, so lists, bold, links and tables that Claude wrote survive an edit.
export function safeHtml(html) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  const walk = node => {
    for (const el of [...node.children]) {
      walk(el);
      if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED'].includes(el.tagName)) { el.remove(); continue; }
      if (!KEEP_TAGS.has(el.tagName)) { BLOCK_TAGS.has(el.tagName) ? el.replaceWith(' ', ...el.childNodes, ' ') : el.replaceWith(...el.childNodes); continue; }
      const href = el.getAttribute('href'), src = el.getAttribute('data-src') || el.getAttribute('src');
      for (const a of [...el.attributes]) el.removeAttribute(a.name);
      if (el.tagName === 'A' && href && /^(https?:|\/)/i.test(href)) el.setAttribute('href', href);
      if (el.tagName === 'IMG') { if (src && /^(https?:|\/)/i.test(src)) el.setAttribute('src', src); else el.remove(); }
    }
  };
  walk(doc.body);
  return doc.body.innerHTML.trim();
}
const SUGGEST_P = /^\s*▶\uFE0F?\s*Suggest\s*:\s*(Plan|Do)\s*$/iu;
export const suggestLine = html => [...new DOMParser().parseFromString(html || '', 'text/html').body.querySelectorAll('p')].find(p => SUGGEST_P.test(p.textContent))?.textContent.trim() || '';

// A list written as plain lines inside one <p> ("Cheaper\n1. …\n2. …", #513): HTML shows a newline as a space,
// so it ran together. Each line becomes its own <p>, "- "/"• "/"* " lines a <ul>, "1. "/"1) " lines an <ol>;
// a short first line right before a list becomes its bold lead.
const LIST_LINE = /^\s*(?:([-•*])|(\d{1,3})[.)])\s+/;
export function unrunLists(doc) {
  doc.querySelectorAll('p').forEach(p => {
    const lines = p.innerHTML.split(/\s*\n\s*/).filter(l => l.trim());
    if (lines.length < 2 || !lines.some(l => LIST_LINE.test(l))) return;
    let out = '', open = '';
    lines.forEach((l, i) => {
      const m = l.match(LIST_LINE), kind = m ? (m[1] ? 'ul' : 'ol') : '';
      if (open && kind !== open) { out += `</${open}>`; open = ''; }
      if (kind) {
        if (!open) { out += kind === 'ol' && m[2] !== '1' ? `<ol start="${+m[2]}">` : `<${kind}>`; open = kind; }
        out += `<li>${l.slice(m[0].length)}</li>`;
      } else {
        const lead = LIST_LINE.test(lines[i + 1] || '') && l.replace(/<[^>]*>/g, '').length <= 60 && !/[.:;!?]$/.test(l.trim()) && !/<(b|strong)>/.test(l);
        out += lead ? `<p><b>${l}</b></p>` : `<p>${l}</p>`;
      }
    });
    if (open) out += `</${open}>`;
    const box = doc.createElement('template');
    box.innerHTML = out;
    p.replaceWith(box.content);
  });
}

export function clean(html, t) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const walk = node => {
    for (const el of [...node.children]) {
      walk(el);
      if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED'].includes(el.tagName)) { el.remove(); continue; }
      if (!KEEP_TAGS.has(el.tagName)) { BLOCK_TAGS.has(el.tagName) ? el.replaceWith(' ', ...el.childNodes, ' ') : el.replaceWith(...el.childNodes); continue; }
      const href = el.getAttribute('href'), src = el.getAttribute('data-src') || el.getAttribute('src');
      for (const a of [...el.attributes]) el.removeAttribute(a.name);
      const taskLink = el.tagName === 'A' && href?.match(TASK_LINK);
      const fileLink = el.tagName === 'A' && href?.match(FILE_LINK);
      if (fileLink) fileButton(el, t, +fileLink[1], +fileLink[2]);
      else if (taskLink) el.href = `#${taskLink[1]}`;
      else if (el.tagName === 'A' && href && /^(https?:|\/)/i.test(href)) { el.href = href; el.target = '_blank'; el.rel = 'noopener'; }
      if (el.tagName === 'IMG') {
        const url = src ? new URL(src, location.href) : null;
        if (url && [location.origin, VIKUNJA].includes(url.origin) && src.includes('/attachments/')) { el.dataset.att = url.pathname; el.alt = 'Attached image'; } else el.remove();
      }
    }
  };
  walk(doc.body);
  unrunLists(doc);   // after the cleaning, so an <ol start> stays
  // tables (#263): side-scroll when wide; in a narrow window each row becomes a small card, cells named by the header
  doc.querySelectorAll('table').forEach(tb => {
    const head = [...tb.querySelectorAll('tr')].find(tr => tr.querySelector('th'));
    const names = head ? [...head.children].map(c => c.textContent.trim()) : [];
    if (head) head.classList.add('thead');
    tb.querySelectorAll('tr').forEach(tr => { if (tr !== head) [...tr.children].forEach((c, i) => { if (names[i]) c.dataset.label = names[i]; }); });
    const wrap = doc.createElement('div');
    wrap.className = 'tablewrap';
    tb.before(wrap);
    wrap.append(tb);
  });
  // the line that says what the Boss has to do (#158) stands out
  doc.querySelectorAll('p').forEach(p => { if (/^\s*(Your step|Twój krok|Twoj krok)\s*:/i.test(p.textContent)) p.className = 'step'; else if (SUGGEST_P.test(p.textContent)) p.className = 'sugl'; });
  if (t) fileMentions(doc, t);
  // older comments from the board only name the file: the newest file of that name
  if (t) doc.querySelectorAll('p').forEach(p => {
    const m = p.textContent.match(/^Attached file: (.+)$/);
    const f = m && [...t.files].reverse().find(x => x.file?.name === m[1].trim());
    if (f) { p.textContent = ''; const a = doc.createElement('a'); a.textContent = f.file.name; p.append('📎 ', a); fileButton(a, t, t.id, f.id); }
  });
  doc.querySelectorAll('pre').forEach(pre => {
    pre.insertAdjacentHTML('beforebegin', '<div class="code"><button class="copy" data-act="copy">Copy</button></div>');
    pre.previousElementSibling.prepend(pre);
  });
  return doc.body.innerHTML;
}

// Files (#138): links to a task's attachment show as file buttons in comments; the full view lists
// the current files and folds the rest into "Archive". Vikunja has no archive for files, so the list
// is the last line of the description, "📦 Archive: a.pdf [12], b.pdf [13] · Kept: c.pdf [14]",
// readable in Vikunja too; Claude writes the same line. Older versions of a file (same name but
// "(1)", "-v2", "final", "copy"...) go there by themselves; "Kept" holds those taken back out.
const FILE_LINK = /\/api\/v\d\/tasks\/(\d+)\/attachments\/(\d+)\/?$/;
export const ARCHIVE_LINE = /^\s*📦\s*(?:Archive|Archiwum)\s*:/i;
// #206: a planned task's column for when its time comes, kept as a description line "⏭ Then: Claude_Plan"
// (sessions and the watcher read it too). Planned and recurring tasks wait in one column.
export const THEN_LINE = /^\s*⏭\s*Then\s*:\s*(\S+)/i;
export const THEN_COLS = ['To-Do', PLAN_COL, DO_COL];
export const PLANNED = 'Recurrent/Planned';
// #676: a repeating card's switch "Start automatically", off = "⏭ Then: Claude_Do · by hand" (the watcher then never
// moves it; on, it starts it on each date from any column). The column stays on the line, so On again remembers it.
export const BY_HAND = '· by hand';
const HAND_RE = /·\s*by hand/i;
export function handOf(desc) {
  if (!desc || !desc.includes('⏭')) return false;
  return [...new DOMParser().parseFromString(desc, 'text/html').body.querySelectorAll('p')].some(p => THEN_LINE.test(p.textContent) && HAND_RE.test(p.textContent));
}
// #631: a repeating card in Recurrent/Planned on a date past for 5 minutes: the watcher has used that date, so it won't start
export const stalled = (t, now = Date.now()) => isRec(t) && !handOf(t.desc) && !isDone(t) && !!t.due && Date.parse(t.due) < now - 3e5 && bucketTitle(t) === PLANNED && !!thenOf(t.desc);
const thenMemo = new Map();
export function thenOf(desc) {
  if (!desc || !desc.includes('⏭')) return '';
  if (!thenMemo.has(desc)) {
    if (thenMemo.size > 3000) thenMemo.clear();
    thenMemo.set(desc, [...new DOMParser().parseFromString(desc, 'text/html').body.querySelectorAll('p')].map(p => p.textContent.match(THEN_LINE)?.[1]).find(Boolean) || '');
  }
  return thenMemo.get(desc);
}
export function withoutSuggest(html) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  doc.body.querySelectorAll('p').forEach(p => { if (SUGGEST_P.test(p.textContent)) p.remove(); });
  return doc.body.innerHTML.trim();
}
// #599 (Server #607): vk wait's own lines end in WAIT_TAG; the robot removes those lines when the card comes back,
// so an edit of the line or the description keeps the tag
export const WAIT_TAG = '(vk wait)';
export function waitTagged(html, re) {
  return [...new DOMParser().parseFromString(html || '', 'text/html').body.querySelectorAll('p')].some(p => re.test(p.textContent) && p.textContent.includes(WAIT_TAG));
}
const tagIf = (html, re) => waitTagged(html, re) ? ` ${WAIT_TAG}` : '';
export function withoutThen(html) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  doc.body.querySelectorAll('p').forEach(p => { if (THEN_LINE.test(p.textContent)) p.remove(); });
  return doc.body.innerHTML.trim();
}
// hand: true/false sets the switch (#676), left out keeps what the line had
export function setThen(html, col, hand = handOf(html)) {
  const doc = new DOMParser().parseFromString(withoutThen(html), 'text/html');
  if (col) {
    const line = doc.createElement('p');
    line.textContent = `⏭ Then: ${col}${hand ? ` ${BY_HAND}` : ''}${tagIf(html, THEN_LINE)}`;
    const arch = [...doc.body.querySelectorAll('p')].reverse().find(p => ARCHIVE_LINE.test(p.textContent));
    arch ? arch.before(line) : doc.body.append(line);
  }
  return doc.body.innerHTML;
}
// #253 chains: a task that waits for others keeps "⏳ After: #147, #145" (", Done only" when only Done counts)
// next to its "⏭ Then: <column>" line; the watcher (Server) moves it from Recurrent/Planned to that column once
// every task it waits for is finished: Claude_Done or Done, with "Done only" Done alone.
export const AFTER_LINE = /^\s*⏳\s*After\s*:(.*)$/i;
const afterMemo = new Map();
export function afterOf(desc) {
  if (!desc || !desc.includes('⏳')) return null;
  if (afterMemo.has(desc)) return afterMemo.get(desc);
  const m = [...new DOMParser().parseFromString(desc, 'text/html').body.querySelectorAll('p')].map(p => p.textContent.match(AFTER_LINE)).find(Boolean);
  const out = m ? { ids: [...new Set([...m[1].matchAll(/#(\d+)/g)].map(x => +x[1]))], doneOnly: /done only/i.test(m[1]) } : null;
  if (afterMemo.size > 3000) afterMemo.clear();
  afterMemo.set(desc, out);
  return out;
}
export function withoutAfter(html) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  doc.body.querySelectorAll('p').forEach(p => { if (AFTER_LINE.test(p.textContent)) p.remove(); });
  return doc.body.innerHTML.trim();
}
export function setAfter(html, ids, doneOnly) {
  const doc = new DOMParser().parseFromString(withoutAfter(html), 'text/html');
  if (ids.length) {
    const line = doc.createElement('p');
    line.textContent = `⏳ After: ${ids.map(i => `#${i}`).join(', ')}${doneOnly ? ', Done only' : ''}${tagIf(html, AFTER_LINE)}`;
    const ps = [...doc.body.querySelectorAll('p')];
    const at = ps.find(p => THEN_LINE.test(p.textContent)) || ps.reverse().find(p => ARCHIVE_LINE.test(p.textContent));
    at ? at.before(line) : doc.body.append(line);
  }
  return doc.body.innerHTML;
}
// tasks the board didn't load (another project, hidden ones): read once, only to know if they are finished
const far = new Map(), farAsked = new Set();
function farTask(id) {
  if (farAsked.has(id)) return far.get(id);
  farAsked.add(id);
  call(`/tasks/${id}`, { soft: true }).then(raw => { far.set(id, raw?.id ? { id, title: raw.title, done: raw.done, p: raw.project_id } : { id, gone: true }); render(); })
    .catch(e => { if (/not exist|404|not found/i.test(e.message || '')) { far.set(id, { id, gone: true }); render(); } });
  return undefined;
}
export const anyTask = id => byId(id) || far.get(id) || farTask(id);
export const finished = (x, doneOnly) => !!x && !x.gone && (x.bucket !== undefined ? isDone(x) || (!doneOnly && bucketTitle(x) === REVIEW_COL) : x.done);
// #449: a redraw works out the lists below once (`frame`), not once per card; outside a redraw they are fresh
let frame = null;
export const once = (key, fn) => frame ? (frame[key] ??= fn()) : fn();
export function framed(fn) { if (frame) return fn(); frame = {}; try { return fn(); } finally { frame = null; } }
export const groupBy = (list, keys) => { const m = new Map(); for (const x of list) for (const k of keys(x)) { if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
export const startsOf = (id, all) => (once('starts', () => groupBy(S.tasks, x => afterOf(x.desc)?.ids || [])).get(id) || []).filter(x => all || !isDone(x));
// what a task waits for now: null when nothing (no After line, or it is done)
export function waitOf(t) {
  const a = afterOf(t.desc);
  if (!a || isDone(t)) return null;
  const deps = a.ids.map(id => ({ id, x: anyTask(id) }));
  return { ...a, deps, done: deps.filter(d => finished(d.x, a.doneOnly)).length, gone: deps.filter(d => d.x?.gone).map(d => d.id) };
}
export const clinks = ids => ids.map(id => `<button class="clink" data-act="olink" data-id="${id}">#${id}</button>`).join(' + ');
export const NO_PLANNED = p => p.title === 'Inbox' || ALL_HIDE.includes(p.id);
export const plannedCol = p => p.buckets.find(b => b.title === PLANNED);
