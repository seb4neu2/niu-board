// The T popup (#117): Do at, Repeat and After for one task, and what its Save writes.
import { RED, ZONE_PICKS } from './config.js';
import { $, ACTIONS, bucketTitle, byId, esc, isDone, isRec, labelId, NEEDS_LABEL, projectOf, REWRITE, S } from './state.js';
import { call, write } from './api.js';
import { load, saveFields, setTask } from './data.js';
import { afterOf, anyTask, finished, handOf, NO_PLANNED, PLANNED, plannedCol, setAfter, setThen, startsOf, THEN_COLS, thenOf } from './desc.js';
import {
  atZone, DAY, DEVICE_ZONE, viewZone, firstDue, hm, isoDay, minText, offsetMin, pad, partsIn, readTime, redAt, redParts, redText, repeatParts, saveZone,
  stampZ, tokenOk, UNITS, utcText, WEEKDAYS, zoneName, zoneOf
} from './time.js';
import { toast } from './render.js';
import { bareTitle } from './card.js';
import { addColumn } from './board.js';
import { renderOverlay } from './windows.js';

// A tap on the bar sets the time, to the quarter hour
export function tbarClick(e, bar) {
  const r = bar.getBoundingClientRect(), m = Math.min(1425, Math.max(0, Math.round((e.clientX - r.left) / r.width * 96) * 15));
  const input = document.querySelector('.tpop #t-time, .tpop #rep-time');
  if (!input) return;
  input.value = minText(m);
  readT(); liveT();
}

// The T button (#117): one popup with "Do at" (a date and time) and "Repeat", both in a chosen zone.
// tpop holds what is typed, so changing the zone or the tab keeps it.
export let tpop = null;

function openT(t, btn) {
  const zone = zoneOf(t), r = repeatParts(t, zone);
  let day = partsIn(new Date(), zone), time = '09:00';
  if (t.due) { const p = partsIn(new Date(t.due), zone); day = p; time = `${pad(p.h)}:${pad(p.mi)}`; }
  else day = partsIn(new Date(Date.now() + 864e5), zone);
  const a = afterOf(t.desc), st = startsOf(t.id, true).map(x => x.id);
  tpop = { id: t.id, tab: a ? 'after' : isRec(t) ? 'rep' : 'at', after: [...(a?.ids || [])], doneOnly: !!a?.doneOnly, starts: [...st], startsWas: st, sthen: Object.fromEntries(st.map(i => [i, thenOf(byId(i)?.desc) || 'To-Do'])), more: st.length > 0, then: thenOf(t.desc) || 'To-Do', auto: !handOf(t.desc), zone, date: isoDay(day), time, x: r.x, unit: r.unit, wd: r.weekday, day: r.day, rtime: r.time, fromDone: r.fromDone, btn };
  renderT();
}

export function closeT() { tpop = null; renderT(); }

// The moment chosen in the popup, or null when the date or time can't be read
function tMoment(d = tpop) {
  if (d.tab === 'rep') {
    const time = readTime(d.rtime);
    if (!time && !['minutes', 'hours'].includes(d.unit)) return null;
    return firstDue(d.unit, Math.max(1, Math.round(+d.x || 1)), time || '00:00', +d.wd, Math.min(28, Math.max(1, +d.day || 1)), d.zone);
  }
  const time = readTime(d.time), m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(d.date || '');
  if (!time || !m) return null;
  const [h, mi] = time.split(':').map(Number);
  return atZone(+m[1], +m[2], +m[3], h, mi, d.zone);
}

// device: true = a "" choice for the board's zone (the device's when none is picked), 'device' = the device's own (#496)
export function zoneOptions(sel, device = true) {
  const off = z => utcText(offsetMin(new Date(), z));
  const opt = (z, label) => `<option value="${esc(z)}"${z === sel ? ' selected' : ''}>${esc(label)}</option>`;
  const picks = ZONE_PICKS.map(([z]) => z), all = Intl.supportedValuesOf?.('timeZone') || [];
  const rest = all.filter(z => !picks.includes(z));
  if (sel && !picks.includes(sel) && !rest.includes(sel)) rest.unshift(sel);
  const own = device === 'device' || !S.viewZone;
  return (device ? opt('', `${own ? 'Device' : 'Board'}: ${zoneName(own ? DEVICE_ZONE : '')} (${off(own ? DEVICE_ZONE : S.viewZone)})`) : '') + ZONE_PICKS.map(([z, n]) => opt(z, `${n} (${off(z)})`)).join('')
    + (rest.length ? `<optgroup label="All zones">${rest.map(z => opt(z, `${z.replace(/_/g, ' ')} (${off(z)})`)).join('')}</optgroup>` : '');
}

function tLiveHtml() {
  const d = tpop, at = tMoment(), z = d.zone, now = new Date();
  const nowText = z && z !== viewZone() ? `Now in ${esc(zoneName(z))}: <b>${hm(now, z)}</b> · ${S.viewZone ? 'on the board' : 'on this device'} (${esc(zoneName(''))}): ${hm(now)}` : `Now ${S.viewZone ? `in ${esc(zoneName(''))}` : 'on this device'}: <b>${hm(now)}</b>`;
  const eq = at && z && z !== viewZone() ? `= ${hm(at)} ${esc(zoneName(''))}` : '';
  const day = partsIn(at || now, z), parts = redParts(day, z), mark = at ? partsIn(at, z) : null;
  const bar = `<div class="tbar" title="Tap to set the time">${parts.map(([a, b]) => `<i style="left:${a / 14.4}%;width:${(b - a) / 14.4}%"></i>`).join('')}${mark ? `<u style="left:${(mark.h * 60 + mark.mi) / 14.4}%"></u>` : ''}</div>
    <div class="ticks"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>`;
  const where = `${redText(parts)} ${z && z !== viewZone() ? esc(zoneName(z)) : S.viewZone ? esc(zoneName('')) : 'your time'}`;
  const short = d.tab === 'rep' && ['minutes', 'hours'].includes(d.unit);
  const hit = at && redAt(at);
  const warn = !RED.length ? '' : hit ? `<span class="twarn">● ${hit.name} is trading then (${where})</span>`
    : short && parts.length ? `<span class="twarn">● It also runs while ${RED[0].name} is trading (${where})</span>`
      : parts.length ? `<span class="dim">Red: ${RED[0].name} trading, ${where}</span>` : `<span class="dim">No trading that day</span>`;
  return { nowText, eq, bar, warn };
}

// "?" in the T popup (#608): what the watcher does with each kind of time, and the link to the whole list (toolbox)
let help = false;
export const T_HELP = {
  at: 'The card waits in Recurrent/Planned. At that time the watcher moves it to the Then column: Claude_Do or Claude_Plan starts a Claude session, To-Do is yours.',
  rep: 'Start automatically On: on each date the watcher moves the card to the Then column from whichever column it sits in (unless it is running then); once done, Vikunja sets the next date. Off: the date still moves on when done, but nothing starts it: you drag it yourself.',
  after: 'The card waits in Recurrent/Planned. Once every task it waits for is finished (Claude_Done or Done), the watcher moves it where you picked: Me = your To-Do, Claude plans = Claude_Plan, Claude does = Claude_Do (a card that had a conversation picks it up again).',
};
const tHelpHtml = tab => `<div class="thelp"><p>${esc(T_HELP[tab])}</p><p class="dim">A session sets the same for itself with <code>vk wait</code>.</p>
    ${REWRITE ? '<button type="button" class="linkbtn" data-act="toolbox">All tools &amp; timers ↗</button>' : ''}</div>`;

// #619: where the card goes when its time comes, the same three buttons on every tab, with what that choice means
const THEN_NAMES = ['Me', 'Claude plans', 'Claude does'];
const THEN_HINT = ['Lands in your To-Do.', 'Claude writes a plan, no code.', 'Claude does it; a card that had a conversation picks it up again.'];
const thenSeg = (d, q) => `<div><div class="tl">${q}</div><div class="seg2" role="radiogroup" aria-label="${q}">${THEN_COLS.map((c, i) => `<button type="button" role="radio" aria-checked="${d.then === c}" data-act="tthen" data-to="${c}" class="${d.then === c ? 'on' : ''}" title="${c}">${THEN_NAMES[i]}</button>`).join('')}</div>
    <div class="dim tsmall">${THEN_HINT[Math.max(0, THEN_COLS.indexOf(d.then))]}</div></div>`;

function tHtml() {
  const d = tpop, t = byId(d.id), sel = (a, b) => String(a) === String(b) ? ' selected' : '';
  const live = tLiveHtml(), today = partsIn(new Date(), d.zone);
  const dayOf = add => isoDay(partsIn(atZone(today.y, today.mo, today.d + add, 12, 0, d.zone), d.zone));
  const toMon = (8 - today.wd) % 7 || 7;
  const chips = [['Today', dayOf(0)], ['Tomorrow', dayOf(1)], [WEEKDAYS[1].slice(0, 3), dayOf(toMon)]];
  const at = `<div class="r">${chips.map(([n, v]) => `<button type="button" class="chip${d.date === v ? ' on' : ''}" data-act="tday" data-to="${v}">${n}</button>`).join('')}
      <input id="t-date" type="date" value="${esc(d.date)}" aria-label="Date"></div>
    <div class="r">at <input id="t-time" class="hhmm" type="text" inputmode="numeric" maxlength="5" placeholder="HH:MM" value="${esc(d.time)}" aria-label="Time, HH:MM, 24 hours"><span class="dim teq">${live.eq}</span></div>
    ${thenSeg(d, 'At that time, move it to')}`;
  const rep = `<div class="r">Every <input id="rep-x" type="number" min="1" max="999" value="${esc(d.x)}" aria-label="How many">
      <select id="rep-unit" aria-label="Unit">${[...UNITS.map(([u]) => u), 'month'].map(u => `<option value="${u}"${sel(u, d.unit)}>${u === 'month' ? 'month (x = 1)' : u}</option>`).join('')}</select></div>
    <div class="r">${d.unit === 'weeks' ? `on <select id="rep-wd" aria-label="Weekday">${WEEKDAYS.map((n, i) => `<option value="${i}"${sel(i, d.wd)}>${n}</option>`).join('')}</select>` : ''}
      ${d.unit === 'month' ? `on day <input id="rep-day" type="number" min="1" max="28" value="${esc(d.day)}" aria-label="Day of the month">` : ''}
      ${['minutes', 'hours'].includes(d.unit) ? '' : `at <input id="rep-time" class="hhmm" type="text" inputmode="numeric" maxlength="5" placeholder="HH:MM" value="${esc(d.rtime)}" aria-label="Time, HH:MM, 24 hours"><span class="dim teq">${live.eq}</span>`}</div>
    <div class="r trauto"><span class="tl">Start automatically</span><div class="seg2" role="radiogroup" aria-label="Start automatically">${[[true, 'On'], [false, 'Off']].map(([v, n]) => `<button type="button" role="radio" aria-checked="${d.auto === v}" data-act="tauto" data-to="${v ? 1 : 0}" class="${d.auto === v ? 'on' : ''}">${n}</button>`).join('')}</div></div>
    <div class="${d.auto ? '' : 'toff'}">${thenSeg(d, d.auto ? 'Each time, move it to' : 'Off: you start it by hand (kept for when it is On)')}</div>`;
  const opts = S.tasks.filter(x => x.id !== d.id && !isDone(x)).sort((a, b) => b.id - a.id).slice(0, 500)
    .map(x => `<option value="#${x.id} ${esc(bareTitle(x))}"></option>`).join('');
  const name = i => { const x = anyTask(i); return esc(x && !x.gone ? bareTitle(x) : x?.gone ? 'deleted' : ''); };
  const chipsOf = (ids, act) => ids.map(i => `<span class="tchip"><b>#${i}</b> ${name(i)}<button type="button" data-act="${act}" data-to="${i}" aria-label="Remove #${i}">✕</button></span>`).join('');
  // #619: one list to fill (what this card waits for), one choice (where it goes then); the other way round is folded away
  const startRows = d.starts.map(i => `<div class="trow"><span class="tchip"><b>#${i}</b> ${name(i)}</span>→ <select data-sthen="${i}" aria-label="#${i} then goes to">${THEN_COLS.map((c, k) => `<option value="${c}"${(d.sthen[i] || 'To-Do') === c ? ' selected' : ''}>${THEN_NAMES[k]}</option>`).join('')}</select><button type="button" class="tx" data-act="tunstart" data-to="${i}" aria-label="Remove #${i}">✕</button></div>`).join('');
  const open = d.more;
  const after = `<div><div class="tl">Wait for</div><div class="tchips">${d.after.length ? chipsOf(d.after, 'tunafter') : '<span class="dim">Nothing yet: this card does not wait.</span>'}</div>
    <input id="t-addafter" class="tadd" list="t-tasks" placeholder="+ add a task: number or title" autocomplete="off" aria-label="Add a task this one waits for">
    <label class="check tsmall"><input id="t-doneonly" type="checkbox"${d.doneOnly ? ' checked' : ''}> Only when I move them to Done (Claude_Done is not enough)</label></div>
    ${d.after.length ? thenSeg(d, 'When they are finished, move this card to') : ''}
    <div class="tmore"><button type="button" class="linkbtn" data-act="tmore" aria-expanded="${!!open}">${open ? '▾' : '▸'} Other tasks that start after this one${d.starts.length ? ` (${d.starts.length})` : ''}</button>
    ${open ? `<div class="dim tsmall">They wait for this card; each goes where you pick once it is finished.</div>${startRows}
    <input id="t-addstart" class="tadd" list="t-tasks" placeholder="+ add a task: number or title" autocomplete="off" aria-label="Add a task that starts after this one">` : ''}</div>
    <datalist id="t-tasks">${opts}</datalist>`;
  const end = d.tab === 'after' ? '<div class="end"><span></span><button class="send" type="submit">Save</button></div>' : d.tab === 'rep'
    ? `${d.unit === 'month' ? '' : `<label class="check"><input id="rep-done" type="checkbox"${d.fromDone ? ' checked' : ''}> Count from when it's done</label>`}
      <div class="end">${isRec(t) ? '<button type="button" class="linkbtn" data-act="repeatoff">Off</button>' : '<span></span>'}<button class="send" type="submit">Save</button></div>`
    : `<div class="end">${t.due ? '<button type="button" class="linkbtn" data-act="tclear">Clear</button>' : '<span></span>'}<button class="send" type="submit">Save</button></div>`;
  return `<div class="tscrim" data-act="tclose"></div><form class="tpop" data-tform="${d.id}" role="dialog" aria-label="Time">
    <div class="thead"><div class="seg2"><button type="button" data-act="ttab" data-to="at" class="${d.tab === 'at' ? 'on' : ''}">Do at</button><button type="button" data-act="ttab" data-to="rep" class="${d.tab === 'rep' ? 'on' : ''}">Repeat</button><button type="button" data-act="ttab" data-to="after" class="${d.tab === 'after' ? 'on' : ''}">After</button></div><button type="button" class="thelpb" data-act="thelp" aria-expanded="${help}" aria-label="What happens then" title="What happens then">?</button></div>
    ${help ? tHelpHtml(d.tab) : ''}
    <div${d.tab === 'after' ? ' hidden' : ''}><label class="r">Time zone <select id="t-zone" aria-label="Time zone">${zoneOptions(d.zone)}</select></label>
    <div class="dim tnow">${live.nowText}</div></div>
    ${d.tab === 'at' ? at : d.tab === 'rep' ? rep : after}
    <div${d.tab === 'after' ? ' hidden' : ''}><div class="tbarbox">${live.bar}</div><div class="twarnbox">${live.warn}</div></div>${end}</form>`;
}

export function renderT() {
  let box = $('tpopbox');
  if (!box) { box = document.createElement('div'); box.id = 'tpopbox'; document.body.append(box); }
  if (!tpop) { box.innerHTML = ''; return; }
  const focus = document.activeElement?.id;
  box.innerHTML = tHtml();
  const f = box.querySelector('.tpop'), w = innerWidth;
  const r = (tpop.btn?.isConnected ? tpop.btn : document.querySelector(`[data-tbtn="${tpop.id}"]`))?.getBoundingClientRect();
  const width = w < 600 ? w - 32 : 340;
  f.style.width = `${width}px`;
  f.style.left = `${w < 600 ? 16 : Math.max(8, Math.min((r?.left ?? 16) - 10, w - width - 8))}px`;
  f.style.top = `${Math.max(8, Math.min((r?.bottom ?? 60) + 6, innerHeight - f.offsetHeight - 8))}px`;
  if (focus && box.querySelector(`#${focus}`)) box.querySelector(`#${focus}`).focus();
}

// What is typed goes into tpop; the parts that depend on it follow at once
export function readT() {
  const f = document.querySelector('.tpop'), v = id => f.querySelector(`#${id}`);
  if (!f || !tpop) return;
  tpop.zone = v('t-zone').value;
  if (v('t-date')) tpop.date = v('t-date').value;
  if (v('t-time')) tpop.time = v('t-time').value;
  for (const el of f.querySelectorAll('[data-sthen]')) tpop.sthen[el.dataset.sthen] = el.value;
  if (v('rep-x')) tpop.x = v('rep-x').value;
  if (v('rep-unit')) tpop.unit = v('rep-unit').value;
  if (v('rep-wd')) tpop.wd = v('rep-wd').value;
  if (v('rep-day')) tpop.day = v('rep-day').value;
  if (v('rep-time')) tpop.rtime = v('rep-time').value;
  if (v('rep-done')) tpop.fromDone = v('rep-done').checked;
  if (v('t-doneonly')) tpop.doneOnly = v('t-doneonly').checked;
}
// a task typed or picked in the After tab: "#147 …", "147" or a part of a title that fits one task
export function takeAdds() {
  const f = document.querySelector('.tpop');
  if (!f || !tpop) return;
  for (const [id, key] of [['t-addafter', 'after'], ['t-addstart', 'starts']]) {
    const el = f.querySelector(`#${id}`), text = el?.value.trim();
    if (!text) continue;
    let n = +(text.match(/^#?(\d+)\b/)?.[1] || 0);
    if (!n) { const hits = S.tasks.filter(x => !isDone(x) && x.title.toLowerCase().includes(text.toLowerCase())); if (hits.length === 1) n = hits[0].id; }
    if (!n) { toast('Type the task number, or pick it from the list'); continue; }
    if (n !== tpop.id && !tpop[key].includes(n)) { tpop[key].push(n); if (key === 'starts' && !tpop.sthen[n]) tpop.sthen[n] = thenOf(byId(n)?.desc) || 'To-Do'; }
    el.value = '';
  }
}
export function liveT() {
  const f = document.querySelector('.tpop');
  if (!f) return;
  const live = tLiveHtml();
  f.querySelector('.tnow').innerHTML = live.nowText;
  const eq = f.querySelector('.teq');
  if (eq) eq.innerHTML = live.eq;
  f.querySelector('.tbarbox').innerHTML = live.bar;
  f.querySelector('.twarnbox').innerHTML = live.warn;
}

export async function saveT() {
  readT();
  if (tpop.tab === 'after') { takeAdds(); return saveAfter(); }
  const d = tpop, t = byId(d.id), when = tMoment(d);
  if (!when) {
    toast(d.tab === 'at' && !/^\d{4}-\d\d-\d\d$/.test(d.date) ? 'Pick a date' : 'Write the time as HH:MM, for example 09:30');
    return document.querySelector(d.tab === 'at' ? '#t-time' : '#rep-time')?.focus();
  }
  if (d.tab === 'at') {
    closeT();
    saveZone(t, d.zone);
    // A dated To-Do card waits in Recurrent/Planned; the watcher moves it on to d.then when the time comes
    return write(async () => {
      const p = projectOf(t), full = await call(`/tasks/${t.id}`);
      await call(`/tasks/${t.id}`, { method: 'POST', body: { ...full, due_date: when.toISOString(), description: setThen(full.description, d.then) } });
      if (bucketTitle(t) === 'To-Do' && when > Date.now() && !NO_PLANNED(p)) {
        const col = plannedCol(p) || await addColumn(PLANNED, p);
        if (col && t.bucket !== col.id) await call(`/projects/${p.id}/views/${p.view}/buckets/${col.id}/tasks`, { method: 'POST', body: { task_id: t.id } });
      }
      toast(`Do at ${stampZ(when, d.zone)} → ${d.then}`);
      await load(true);
    });
  }
  const monthly = d.unit === 'month', size = UNITS.find(([u]) => u === d.unit)?.[1] || 0;
  const every = monthly ? 0 : Math.max(1, Math.round(+d.x || 1)) * size, mode = monthly ? 1 : d.fromDone ? 2 : 0;
  if (!tokenOk(every, mode, t.who.includes(S.claude.id))) return;
  closeT();
  saveZone(t, d.zone);
  await write(async () => {
    const p = projectOf(t);
    let col = plannedCol(p);
    if (!col) col = await addColumn(PLANNED, p);
    const full = await call(`/tasks/${t.id}`);
    await call(`/tasks/${t.id}`, { method: 'POST', body: { ...full, repeat_after: every, repeat_mode: mode, due_date: when.toISOString(), description: setThen(full.description, d.then, !d.auto) } });
    if (t.bucket !== col.id) await call(`/projects/${p.id}/views/${p.view}/buckets/${col.id}/tasks`, { method: 'POST', body: { task_id: t.id } });
    toast(`Repeats, next ${stampZ(when, d.zone)}`);
    await load(true);
  });
}

// #253: save the After tab: this task's "⏳ After" line, and the same line on each task that starts after it
function loopIn(d) {
  const deps = id => {
    if (id === d.id) return d.after;
    const own = afterOf(byId(id)?.desc)?.ids || [];
    return d.starts.includes(id) ? [...new Set([...own, d.id])] : d.startsWas.includes(id) ? own.filter(i => i !== d.id) : own;
  };
  const path = [], seen = new Set();
  const walk = id => {
    for (const n of deps(id)) {
      if (n === d.id) { path.push(id); return true; }
      if (seen.has(n)) continue;
      seen.add(n);
      if (walk(n)) { path.push(id); return true; }
    }
    return false;
  };
  return walk(d.id) ? path.reverse() : null;
}
export async function moveToPlanned(raw) {
  const p = S.projects.find(x => x.id === raw.project_id), x = byId(raw.id);
  if (!p || NO_PLANNED(p) || raw.done || (x && bucketTitle(x) === 'Doing')) return;
  const col = plannedCol(p) || await addColumn(PLANNED, p);
  if (col && x?.bucket !== col.id) await call(`/projects/${p.id}/views/${p.view}/buckets/${col.id}/tasks`, { method: 'POST', body: { task_id: raw.id } });
}
// waits for nothing any more and has no date: out of Recurrent/Planned, back to To-Do
async function moveOutOfPlanned(raw) {
  const p = S.projects.find(x => x.id === raw.project_id), x = byId(raw.id);
  if (!p || !x || raw.done || (raw.due_date && !raw.due_date.startsWith('0001')) || x.bucket !== plannedCol(p)?.id) return;
  const todo = p.buckets.find(b => b.title === 'To-Do') || p.buckets.find(b => b.id === p.defaultBucket);
  if (todo) await call(`/projects/${p.id}/views/${p.view}/buckets/${todo.id}/tasks`, { method: 'POST', body: { task_id: raw.id } });
}
async function saveAfter() {
  const d = tpop, t = byId(d.id);
  const loop = loopIn(d);
  if (loop) return toast(`That makes a loop: #${loop.join(' waits for #')} waits for #${d.id}`);
  closeT();
  const added = d.starts.filter(i => !d.startsWas.includes(i)), removed = d.startsWas.filter(i => !d.starts.includes(i));
  await write(async () => {
    const full = await call(`/tasks/${t.id}`);
    const had = afterOf(full.description);
    let desc = setAfter(full.description, d.after, d.doneOnly);
    if (d.after.length) desc = setThen(desc, d.then);
    else if (had && !t.due) desc = setThen(desc, null);
    if (desc !== full.description) await call(`/tasks/${t.id}`, { method: 'POST', body: { ...full, description: desc } });
    if (d.after.length && !d.after.every(i => finished(anyTask(i), d.doneOnly))) await moveToPlanned(full);
    else if (!d.after.length && had) await moveOutOfPlanned(full);
    const kept = d.starts.filter(i => !added.includes(i) && d.sthen[i] !== (thenOf(byId(i)?.desc) || 'To-Do'));
    for (const id of [...added, ...removed, ...kept]) {
      const o = await call(`/tasks/${id}`), a = afterOf(o.description);
      const ids = removed.includes(id) ? (a?.ids || []).filter(i => i !== t.id) : [...new Set([...(a?.ids || []), t.id])];
      let od = setAfter(o.description, ids, a?.doneOnly);
      if (ids.length) od = setThen(od, d.sthen[id] || thenOf(od) || 'To-Do');
      if (!ids.length && !(o.due_date && !o.due_date.startsWith('0001'))) od = setThen(od, null);
      if (od !== o.description) await call(`/tasks/${id}`, { method: 'POST', body: { ...o, description: od } });
      if (added.includes(id) && !finished(t, a?.doneOnly)) await moveToPlanned(o);
      if (!ids.length) await moveOutOfPlanned(o);
    }
    toast(d.after.length ? `Starts after #${d.after.join(' + #')} → ${d.then}` : had ? 'No longer waits' : 'Saved');
    await load(true);
  });
}

// #730: Done on a repeating card asks first. Vikunja's done on it only moves the date on, keeps it open and puts it in
// the project's default column (To-Do), Needs and all, so it looked like it came straight back.
// This time = the next date, the card waits in Recurrent/Planned (a card with no ⏭ Then line gets "To-Do", so the
// watcher brings it back on that date), Needs off. For good = repeat off, then Done.
export let rdpop = null;
export function askRecDone(t, btn, after) { rdpop = { id: t.id, btn, after }; renderRD(); }
export function closeRD() { rdpop = null; renderRD(); }
function renderRD() {
  let box = $('rdbox');
  if (!box) { box = document.createElement('div'); box.id = 'rdbox'; document.body.append(box); }
  const t = rdpop && byId(rdpop.id);
  if (!t) { rdpop = null; box.innerHTML = ''; return; }
  const p = projectOf(t), wait = !NO_PLANNED(p) && !!plannedCol(p);
  box.innerHTML = `<div class="tscrim" data-act="rdclose"></div><div class="tpop rdpop" role="dialog" aria-label="Done, repeating task">
    <div class="rdhead"><b>↻ It repeats. Done…</b><button type="button" class="linkbtn" data-act="rdclose" aria-label="Close">×</button></div>
    <button type="button" class="rdbtn" data-act="rdonce" data-id="${t.id}"><b>This time</b><small>Next date${wait ? ', waits in Recurrent/Planned' : ''}</small></button>
    <button type="button" class="rdbtn" data-act="rdgood" data-id="${t.id}"><b>For good</b><small>Stops repeating, goes to Done</small></button></div>`;
  const f = box.querySelector('.rdpop'), w = innerWidth, width = w < 600 ? w - 32 : 280;
  const r = rdpop.btn?.isConnected ? rdpop.btn.getBoundingClientRect() : null;
  f.style.width = `${width}px`;
  f.style.left = `${w < 600 || !r ? Math.max(8, (w - width) / 2) : Math.max(8, Math.min(r.left - 10, w - width - 8))}px`;
  f.style.top = `${w < 600 || !r ? innerHeight - f.offsetHeight - 16 : Math.max(8, Math.min(r.bottom + 6, innerHeight - f.offsetHeight - 8))}px`;
  f.querySelector('.rdbtn').focus();
}

// Vikunja adds whole days, so "every day 09:00 Berlin" would drift by an hour when the clocks
// change: after Done, the board puts the next one back on the same wall time in the task's zone.
const recBusy = new Set();   // #657: a second tap while the first is saving would move the date on twice
export async function recDone(t) {
  if (recBusy.has(t.id)) return toast('Still marking it done…');
  const due = t.due, zone = zoneOf(t), p = projectOf(t), wait = !NO_PLANNED(p) && plannedCol(p), needs = labelId(NEEDS_LABEL);
  const back = { bucket: t.bucket, labels: [...t.labels] };
  recBusy.add(t.id);
  toast('Marking it done…');
  await write(async () => {
    const full = await call(`/tasks/${t.id}`);
    const desc = wait && !thenOf(full.description) ? setThen(full.description, 'To-Do', false) : full.description;
    let next = await call(`/tasks/${t.id}`, { method: 'POST', body: { ...full, description: desc, done: true } });
    let nd = next?.due_date && !next.due_date.startsWith('0001') ? next.due_date : null;
    if (nd && due && t.mode !== 2 && (t.mode === 1 || t.every % DAY === 0)) {
      const was = partsIn(new Date(due), zone), now = partsIn(new Date(nd), zone);
      if (was.h !== now.h || was.mi !== now.mi) {
        nd = atZone(now.y, now.mo, now.d, was.h, was.mi, zone).toISOString();
        next = await call(`/tasks/${t.id}`, { method: 'POST', body: { ...next, due_date: nd } });
      }
    }
    if (wait && nd) await call(`/projects/${p.id}/views/${p.view}/buckets/${wait.id}/tasks`, { method: 'POST', body: { task_id: t.id } });
    if (needs && t.labels.includes(needs)) await call(`/tasks/${t.id}/labels/${needs}`, { method: 'DELETE' });
    const undo = due ? () => { const u = byId(t.id) || t; setTask(u, { ...back, due }, 'Undone'); } : undefined;
    toast(nd ? `Done, next ${stampZ(nd, zone)}${wait ? ' · in Recurrent/Planned' : ''}` : 'Done', undo);
    await load(true);
  }, t.id);
  recBusy.delete(t.id);
}

// For good: repeat off first (Vikunja would move the date on otherwise), then into Done
export async function recEnd(t) {
  if (recBusy.has(t.id)) return toast('Still marking it done…');
  const p = projectOf(t), back = { every: t.every, mode: t.mode, bucket: t.bucket };
  recBusy.add(t.id);
  await write(async () => {
    const full = await call(`/tasks/${t.id}`);
    await call(`/tasks/${t.id}`, { method: 'POST', body: { ...full, repeat_after: 0, repeat_mode: 0 } });
    if (p.doneBucket) await call(`/projects/${p.id}/views/${p.view}/buckets/${p.doneBucket}/tasks`, { method: 'POST', body: { task_id: t.id } });
    else await call(`/tasks/${t.id}`, { method: 'POST', body: { ...await call(`/tasks/${t.id}`), done: true } });
    toast('Done for good, it no longer repeats', () => recUnend(t.id, p, back));
    await load(true);
  }, t.id);
  recBusy.delete(t.id);
}
function recUnend(id, p, back) {
  return write(async () => {
    if (p.doneBucket) await call(`/projects/${p.id}/views/${p.view}/buckets/${back.bucket}/tasks`, { method: 'POST', body: { task_id: id } });
    const full = await call(`/tasks/${id}`);
    await call(`/tasks/${id}`, { method: 'POST', body: { ...full, done: false, repeat_after: back.every, repeat_mode: back.mode } });
    toast('Undone');
    await load(true);
  }, id);
}

Object.assign(ACTIONS, {
  topen(_, el, t) { S.menuOpen = false; S.picker = null; if (S.openId !== null) renderOverlay(); openT(t, el); },
  tclose() { closeT(); },
  rdclose() { closeRD(); },
  rdonce(_, __, t) { const a = rdpop?.after; closeRD(); if (t) { recDone(t); a?.(); } },
  rdgood(_, __, t) { const a = rdpop?.after; closeRD(); if (t) { recEnd(t); a?.(); } },
  ttab(_, el) { readT(); tpop.tab = el.dataset.to; renderT(); },
  thelp() { readT(); help = !help; renderT(); },
  tafter(_, el, t) { S.menuOpen = false; S.picker = null; openT(t, document.querySelector(`[data-win="${t.id}"] .tbtn`) || el); tpop.tab = 'after'; renderT(); },
  tunafter(_, el) { readT(); tpop.after = tpop.after.filter(i => i !== +el.dataset.to); renderT(); },
  tunstart(_, el) { readT(); tpop.starts = tpop.starts.filter(i => i !== +el.dataset.to); renderT(); },
  tthen(_, el) { readT(); tpop.then = el.dataset.to; renderT(); },
  tauto(_, el) { readT(); tpop.auto = el.dataset.to === '1'; renderT(); },
  tmore() { readT(); takeAdds(); tpop.more = !tpop.more; renderT(); },
  tday(_, el) { readT(); tpop.date = el.dataset.to; renderT(); },
  tclear() {
    const t = byId(tpop.id);
    closeT();
    saveFields(t, full => ({ due_date: '0001-01-01T00:00:00Z', description: setThen(full.description, null) }), 'Time removed');
  },
  repeatoff() {
    const t = byId(tpop.id);
    closeT();
    saveFields(t, { repeat_after: 0, repeat_mode: 0 }, 'Repeat off');
  },
});
