// What a card shows: Plan/Do buttons, the model buttons, Status, the chain, tags, done notes, tasks inside a task.
import { AI_LOGINS } from './config.js';
import {
  ACTIONS, ALL, allTitle, APP_LABEL, brk, bucketTitle, byClass, byId, CHEV, colorOf, commentBit, DO_COL, esc, expanded, isDone, isLate, isRec, labelId,
  LATER, MINE_LABEL, NEEDS_LABEL, PLAN_COL, plural, PRIO_NAMES, projectOf, REVIEW_COL, S, stamp, store, unread
} from './state.js';
import { saveFields, setTask } from './data.js';
import { afterOf, anyTask, clean, clinks, finished, groupBy, handOf, once, stalled, startsOf, thenOf, waitOf } from './desc.js';
import { nextDue, repeatText, stampZ, tokenOk, zoneOf } from './time.js';
import { thread } from './comments.js';
import { alarm, alarmOf, askHtml, askOf, liveLine, queued, queueLine, silenceHtml, stateBit } from './live.js';
import { stepLine } from './queue.js';
import { plain } from './find.js';
import { adv, advOk } from './advisor.js';
import { qCtl } from './queuectl.js';

// #428: "▶ Suggest: Plan|Do" in Claude's newest comment, else in the description: the advice for a card in To-Do.
const SUGGEST = /▶\uFE0F?\s*Suggest\s*:\s*(Plan|Do)\b/giu;
export function suggestion(t) {
  if (!/^To-Do$/i.test(bucketTitle(t))) return '';
  const last = h => { const m = [...String(h || '').replace(/<[^>]*>/g, ' ').matchAll(SUGGEST)]; return m.length ? m[m.length - 1][1].toLowerCase() : ''; };
  for (const c of [...(t.comments || [])].reverse()) if (AI_LOGINS.includes(c.author?.username) && last(c.comment)) return last(c.comment);
  return last(t.desc);
}
export function actions(t, chevron) {
  const sug = suggestion(t);
  const b = (act, label, on, cls = '') => {
    const hit = act === 'go' + sug;
    return `<button data-act="${act}" data-id="${t.id}" aria-pressed="${on}" class="${cls}${hit ? ' sug' : ''}"${hit ? ' title="Claude suggests"' : ''}>${label}</button>`;
  };
  const open = expanded.has(t.id);
  return `<div class="acts"><span class="seg">${b('goplan', '→ Plan', inOrder(t, 'plan'))}${b('godo', '→ Do', inOrder(t, 'do'))}</span>
    <span class="seg">${b('done', 'Done', isDone(t), 'done')}</span>${modelSeg(t)}
    ${chevron ? `<button class="chev" data-act="expand" data-id="${t.id}" aria-expanded="${open}" aria-label="${open ? 'Hide' : 'Show'} last comments">${CHEV}</button>` : ''}</div>`;
}

// (#415, Server #407) The model a card runs on: A = Auto (the Advisor picks; its pick shows green), S/O/F = the Boss's own
// pick, kept until A. Data in GET /advisor `models` {id: {boss, auto, why}}, set by POST /advisor/model {task, pick}.
// Boss only: shown when /advisor answers (advOk), like the Advisor's A button.
function modelSeg(t) {
  if (!advOk || !adv || isDone(t)) return '';
  const m = adv.models?.[t.id] || {}, why = m.why ? ` — ${m.why}` : '';
  const ap = !m.boss && m.auto;  // (#584) Auto's own pick shows green, the Boss's pick stays orange
  const b = (pick, label, on, title) => `<button data-act="model" data-id="${t.id}" data-to="${pick}" aria-pressed="${on}"${ap === pick ? ' class="sug"' : ''} title="${esc(ap === pick ? 'Auto picked this — ' + title : title)}">${label}</button>`;
  return `<span class="seg mdl">${b('auto', 'A', !m.boss,
    m.auto ? `Auto: the Advisor picked ${m.auto}${why}` : 'Auto: the Advisor picks the model')}${b('sonnet', 'S', m.boss === 'sonnet', 'Run on Sonnet')}${b('opus', 'O', m.boss === 'opus', 'Run on Opus')}${b('fable', 'F', m.boss === 'fable', 'Run on Fable (only you can pick it)')}</span>`;
}

// a plain-language summary from the lab (or claude) starts with 🔵 (#251); a 🔵 typed by a person stays normal
// (#355, #501) A task's Status: a comment that starts with "Status:" (old "Stan:" and the old blue 🔵 summaries of #251 count too),
// kept current by editing it in place; the newest one is pinned in the task's top card, plain gray with an orange edge
const STAN = /^\s*(<[^>]+>\s*)*(🔵️?|Stan:|Status:)/u;
export const isBrief = c => STAN.test(c.comment || '');
const stanBody = c => (c.comment || '').replace(/(🔵️?|Stan:|Status:)\s*/u, '').replace(/^\s*(<(p|b|strong)>\s*)*(<\/(b|strong|p)>\s*)+/, '');
export function stanHtml(t) {
  const c = [...(t.comments || [])].reverse().find(isBrief);
  if (!c) return '';
  const open = store.get('niu-board-stan') !== '0', when = c.updated || c.created;
  const one = plain(stanBody(c)).replace(/\s+/g, ' ').trim();
  return open
    ? `<div class="stan"><div class="st-h"><b>Status</b><span class="st-t">${esc(stamp(when))} · ${esc(c.author?.name || c.author?.username || '')}</span><button data-act="stan" aria-expanded="true">Hide ▴</button></div><div class="st-b">${clean(stanBody(c), t)}</div></div>`
    : `<div class="stan closed"><div class="st-h"><b>Status</b><span class="st-one">${esc(one)}</span><button data-act="stan" aria-expanded="false">Show ▾</button></div></div>`;
}

// #253: the whole chain this task belongs to, in order: finished ✓, running ●, waiting ○
export function chainHtml(t) {
  const seen = new Set([t.id]), q = [t.id];
  while (q.length && seen.size < 40) {
    const id = q.shift(), x = byId(id);
    for (const n of [...(x ? afterOf(x.desc)?.ids || [] : []), ...startsOf(id, true).map(y => y.id)]) if (!seen.has(n)) { seen.add(n); q.push(n); }
  }
  if (seen.size < 2) return '';
  const depth = new Map(), deep = (id, path = new Set()) => {
    if (depth.has(id)) return depth.get(id);
    if (path.has(id)) return 0;
    path.add(id);
    const ups = (byId(id) ? afterOf(byId(id).desc)?.ids || [] : []).filter(n => seen.has(n));
    const d = ups.length ? 1 + Math.max(...ups.map(n => deep(n, path))) : 0;
    depth.set(id, d);
    return d;
  };
  const rows = [...seen].sort((a, b) => deep(a) - deep(b) || a - b).map(id => {
    const x = anyTask(id), w = byId(id) ? waitOf(byId(id)) : null;
    const st = x?.gone ? 'gone' : finished(x, false) ? 'done' : w && w.done < w.ids.length ? 'wait' : x ? 'now' : 'wait';
    const title = x?.gone ? 'deleted' : x ? bareTitle(x) : '…';
    const where = x?.bucket !== undefined ? bucketTitle(x) : x?.done ? 'Done' : '';
    const more = w && w.ids.length > 1 ? ` <small>after ${w.ids.map(i => `#${i}`).join(' + ')}</small>` : '';
    return `<button class="crow ${st}${id === t.id ? ' me' : ''}" data-act="olink" data-id="${id}"><i>${st === 'done' ? '✓' : st === 'gone' ? '!' : ''}</i><b>#${id}</b><span>${esc(title)}${more}</span>${id === t.id ? '<em>this task</em>' : where ? `<small>${esc(where)}</small>` : ''}</button>`;
  }).join('');
  const w = waitOf(t);
  const foot = w ? `<div class="cfoot">Starts when ${w.ids.map(i => `#${i}`).join(' and ')} ${w.ids.length > 1 ? 'are' : 'is'} finished${w.doneOnly ? ' (Done only)' : ''} → <b>${esc(thenOf(t.desc) || 'To-Do')}</b>. <button class="linkbtn" data-act="tafter" data-id="${t.id}">Change</button></div>`
    : `<div class="cfoot"><button class="linkbtn" data-act="tafter" data-id="${t.id}">Change the chain</button></div>`;
  return `<div class="chainbox"><div class="ch-h">⛓ Chain</div>${rows}${foot}</div>`;
}

export const labelOf = id => S.labels.find(l => l.id === id);
export const topicIds = t => t.labels.filter(id => labelOf(id)?.title !== APP_LABEL);

export function tagsHtml(t) {
  const ids = topicIds(t).sort((a, b) => tagRank(labelOf(a)) - tagRank(labelOf(b)));
  if (!ids.length) return '';
  return `<div class="tags">${ids.map(id => {
    const l = labelOf(id);
    if (!l) return '';
    if (l.title === NEEDS_LABEL) return '<span class="tag needs">Needs you</span>';
    if (l.title === MINE_LABEL) return '<span class="tag mine">Mine</span>';
    return `<span class="tag" style="--c:#${esc(l.hex_color || '9aa7b8')}"><i></i>${esc(l.title)}</span>`;
  }).join('')}</div>`;
}
export const tagRank = l => l?.title === NEEDS_LABEL ? 0 : l?.title === MINE_LABEL ? 1 : 2;

// → Plan / → Do (#158): to Claude_Plan / Claude_Do when the project has them, assigned to Claude.
// Pressing the active one gives the task back to the Boss in To-Do.
const colOf = (p, title) => p.buckets.find(b => b.title === title);
export function inOrder(t, kind) {
  const col = colOf(projectOf(t), kind === 'plan' ? PLAN_COL : DO_COL);
  return !!col && t.bucket === col.id;
}
export function order(t, kind) {
  const p = projectOf(t), on = inOrder(t, kind), col = colOf(p, kind === 'plan' ? PLAN_COL : DO_COL);
  const drop = [NEEDS_LABEL, MINE_LABEL].map(labelId).filter(Boolean);
  const others = t.who.filter(u => u !== S.me.id && u !== S.claude.id);
  if (on) {
    const todo = p.buckets.find(b => b.title === 'To-Do') || p.buckets.find(b => b.id === p.defaultBucket) || p.buckets[0];
    return setTask(t, { who: [...others, S.me.id], bucket: todo.id }, 'Back to you');
  }
  if (!tokenOk(t.every, t.mode)) return;
  setTask(t, {
    labels: t.labels.filter(l => !drop.includes(l)),
    who: [...others, S.claude.id],
    ...(col ? { bucket: col.id } : {}),
  }, kind === 'plan' ? 'Claude will plan it' : 'Claude will do it');
}

function meta(t) {
  const bits = t.who.map(u => u === S.me.id ? '<span class="av" title="Assigned to you">M</span>' : u === S.claude.id ? '<span class="av claude" title="Assigned to Claude">C</span>' : '<span class="av" title="Assigned to someone else">?</span>');
  const kids = kidsOf(t.id);
  if (kids.length) bits.push(`<span class="kidn${kids.every(isDone) ? ' all' : ''}" title="Tasks inside done">☑ ${kids.filter(isDone).length}/${kids.length}</span>`);
  const n = unread(t).length;
  if (n) bits.push(`<span class="unread">${n} new</span>`);
  if (t.comments?.length) bits.push(`<span>${plural(t.comments.length, 'comment')}</span>`);
  bits.push(stateBit(t));
  if (t.comments?.length) bits.push(commentBit(t));
  if (t.priority === LATER) bits.push('<span>Later</span>');
  else if (t.priority >= 3 && !isDone(t)) bits.push(`<span class="prio p${t.priority}" title="Priority">${PRIO_NAMES[t.priority]}</span>`);
  const w = waitOf(t), st = finished(t, false) ? [] : startsOf(t.id), then = thenOf(t.desc);
  if (w && w.done < w.ids.length) bits.push(`<span class="cwait" title="Waits for these tasks to be finished${w.doneOnly ? ' (Done only)' : ''}">⏳ after ${clinks(w.ids)}${w.ids.length > 1 ? ` (${w.done} of ${w.ids.length} done)` : ''} → ${esc(then || 'To-Do')}</span>`);
  if (st.length) bits.push(`<span class="cstarts" title="These tasks start when this one is finished">▶ starts ${clinks(st.map(x => x.id)).replace(/ \+ /g, ' ')}</span>`);
  if (isRec(t)) bits.push(`<span class="${isLate(t) ? 'late' : ''}" title="Recurring">↻ ${esc(repeatText(t))}${then ? (handOf(t.desc) ? ' · by hand' : ' · auto') : ''}${t.due ? ` · next ${esc(stampZ(t.due, zoneOf(t)))}` : ''}</span>`);
  if (stalled(t)) bits.push(stallBtn(t));
  else if (t.due) bits.push(`<span class="${isLate(t) && !isDone(t) ? 'late' : ''}" title="Do at">Do at ${esc(stampZ(t.due, zoneOf(t)))}${then && !isDone(t) ? ` → ${esc(then)}` : ''}</span>`);
  return bits.length ? `<div class="meta">${bits.join('')}</div>` : '';
}

// #631: a stalled repeating card (desc.js stalled) says so; a press moves its date on to the next one
export const stallBtn = t => `<button class="stall" data-act="rollnext" data-id="${t.id}" title="Its date has passed and the watcher already used it, so it won't start. Press to move the date on to the next one">⚠ won't start · move on</button>`;
Object.assign(ACTIONS, {
  rollnext: el => {
    const t = byId(+el.dataset.id), n = t && nextDue(t);
    if (n) saveFields(t, { due_date: n.toISOString() }, `Next: ${stampZ(n, zoneOf(t))}`);
  }
});

// Cards folded to their title (#119), remembered on this device
export const small = new Set((() => { try { return JSON.parse(store.get('niu-board-small')) || []; } catch { return []; } })());

const allChip = t => {
  const other = allTitle(t) === 'Other' ? ` · ${esc(bucketTitle(t))}` : '';
  return `<div class="pchip" style="--c:${colorOf(projectOf(t))}"><i></i>${esc(projectOf(t).title)}${other}</div>`;
};
// Done notes (#285, #338): a session's done comment has "✅ Changed: …", "👀 Check: …", "➡ Next: …" (its
// recommendation, always) and, when it is hard to undo, "↩ Undo: …". A card in Claude_Done shows the newest note;
// a later comment with only a ➡ Next line (added to older cards) gives the recommendation.
const NOTE_LINE = /^\s*(✅|👀|↩\uFE0F?|➡\uFE0F?)\s*(Changed|Check|Undo|Next)\s*:\s*(.+?)\s*$/u, noteMemo = new Map();
// A comment's text, a line per paragraph or <br>
const lineMemo = new Map();
export function linesOf(c) {
  const key = `${c.id}:${c.updated}`;
  if (!lineMemo.has(key)) {
    const html = String(c.comment || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d|pre)>/gi, '$&\n');
    lineMemo.set(key, new DOMParser().parseFromString(html, 'text/html').body.textContent.split('\n'));
  }
  return lineMemo.get(key);
}
export function noteOf(c) {
  const key = `${c.id}:${c.updated}`;
  if (!noteMemo.has(key)) {
    const note = {};
    for (const l of linesOf(c)) { const m = l.match(NOTE_LINE); if (m && !note[m[2]]) note[m[2]] = m[3]; }
    noteMemo.set(key, note);
  }
  return noteMemo.get(key);
}
export function doneNote(t) {
  if (bucketTitle(t) !== REVIEW_COL) return null;
  const mine = [...(t.comments || [])].reverse().filter(c => AI_LOGINS.includes(c.author?.username) && /(Changed|Check|Next)\s*:/.test(c.comment || ''));
  const at = mine.findIndex(c => { const n = noteOf(c); return n.Changed || n.Check; });
  if (at < 0) return null;
  const next = mine.slice(0, at + 1).map(noteOf).find(n => n.Next)?.Next;
  return { ...noteOf(mine[at]), Next: next };
}
export const noteHtml = n => `${n.Changed ? `<div><b>✅</b> ${esc(n.Changed)}</div>` : ''}${n.Check ? `<div><b>👀</b> ${esc(n.Check)}</div>` : ''}${n.Undo ? `<div class="undo"><b>↩</b> ${esc(n.Undo)}</div>` : ''}${n.Next ? `<div class="next"><b>➡</b> ${esc(n.Next)}</div>` : '<div class="next none">➡ No recommendation yet</div>'}`;
const noteLine = t => {
  const n = doneNote(t);
  if (!n) return bucketTitle(t) === REVIEW_COL && t.comments ? '<div class="dnote none">No ✅ Changed line yet: open it to see what was done</div>' : '';
  return `<div class="dnote">${noteHtml(n)}</div>`;
};

// Tasks inside a task (#204): a task whose title starts with "F#214" belongs to #214 ("From #214"). The chip
// opens the mother; the mother lists its daughters at the top of its full view and counts them on its card.
const FROM = /^\s*F#(\d+)\s*/i;
export const fromOf = t => { const n = +(t.title.match(FROM)?.[1] || 0); return n !== t.id ? n : 0; };
export const bareTitle = t => fromOf(t) ? t.title.replace(FROM, '') : t.title;
export const kidsOf = id => [...(once('kids', () => groupBy(S.tasks, x => fromOf(x) ? [fromOf(x)] : [])).get(id) || [])].sort((a, b) => a.id - b.id);
export const fromChip = t => fromOf(t) ? `<button class="fchip" data-act="mother" data-id="${fromOf(t)}" title="From #${fromOf(t)}${byId(fromOf(t)) ? `: ${esc(byId(fromOf(t)).title)}` : ''}">F#${fromOf(t)}</button>` : '';
export function kidsHtml(t) {
  const kids = kidsOf(t.id), done = kids.filter(isDone).length;
  const row = k => `<button class="kid${isDone(k) ? ' done' : ''}" data-act="open" data-id="${k.id}"><i>${isDone(k) ? '✓' : ''}</i><b>#${k.id}</b><span>${esc(bareTitle(k))}</span><small>${esc(isDone(k) ? 'Done' : bucketTitle(k) || '')}${k.p !== t.p ? ` · ${esc(projectOf(k)?.title || '')}` : ''}</small></button>`;
  return `<div class="kids"><div class="kids-h"><span>${kids.length ? `Tasks inside · ${done} of ${kids.length} done` : 'Tasks inside'}</span></div>${kids.map(row).join('')}
    <form class="kid-add" data-kid="${t.id}"><input name="kid" placeholder="+ Task (gets F#${t.id} in its title)" aria-label="New task inside #${t.id}" autocomplete="off"></form></div>`;
}

export function card(t) {
  const mini = small.has(t.id), red = alarm(t);
  const html = `<article class="card${S.highlight === t.id ? ' hl' : ''}${mini ? ' mini' : ''}${isRec(t) && t.who.includes(S.me.id) ? ' recme' : ''}${red ? (alarmOf(t).kind === 'stuck' ? ' stale' : ' stuck') : ''}${askOf(t) ? ' asking' : ''}${queued(t)?.state === 'waiting' ? ' qwait' : ''}${byClass(t)}" style="--pc:${colorOf(projectOf(t))}" draggable="${!expanded.has(t.id)}" data-card="${t.id}">
    <div class="card-top"><div class="card-title"><span class="cbtns"><button class="tbtn${t.due ? ' on' : ''}" data-act="topen" data-id="${t.id}" data-tbtn="${t.id}" aria-label="Time: do at or repeat" title="Do at or repeat">T</button><button class="minib" data-act="mini" data-id="${t.id}" aria-expanded="${!mini}" aria-label="${mini ? 'Show the whole card' : 'Fold the card to its title'}" title="${mini ? 'Show the whole card' : 'Fold to the title'}">${CHEV}</button></span>${fromChip(t)}<span class="ctitle" role="button" tabindex="0" data-act="open" data-id="${t.id}"><span class="tnum">#${t.id}</span>${brk(bareTitle(t))}</span></div></div>${red ? `<div class="quiet">${esc(red)}</div>` : ''}${askHtml(t)}${queueLine(t)}${qCtl(t)}${liveLine(t)}${silenceHtml(t)}${noteLine(t)}${stepLine(t)}
    ${S.project === ALL ? allChip(t) : ''}${mini ? '' : `${tagsHtml(t)}${meta(t)}${actions(t, true)}${expanded.has(t.id) ? thread(t) : ''}`}</article>`;
  return html.replace('<article ', `<article data-h="${hash(html)}" `);   // morph skips a card whose HTML did not change
}
// FNV-1a: a short fingerprint of a card's HTML
function hash(str) { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619); return (h >>> 0).toString(36); }
