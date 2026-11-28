// The History of a task (#255): who moved, assigned or changed it, read from the server.
import { CLAUDE_LOGIN } from './config.js';
import { ACTIONS, esc, S } from './state.js';
import { srv } from './api.js';
import { hm, isoDay, partsIn } from './time.js';
import { render } from './render.js';

// #255 History: who moved, assigned or changed a task, and when. Vikunja keeps no history, so the server
// records it from Vikunja's webhooks (Server project): GET /history/<id> (the board's own address only) answers
// {"events": [{"at": ISO, "who": "boss", "name": "Seb", "kind": "move|assign|unassign|label|unlabel|due|done|reopen|title|comment|file|created|session",
//   "from": "To-Do", "to": "Claude_Plan", "text": "..."}]}  ("via": "watcher" when the watcher did it with claude's key).
// What happened before recording started is rebuilt here from the task (created, comments, done) and shown faded.
export const histOpen = new Set();
const histData = new Map(), histFilter = new Map();
async function loadHistory(id) {
  histData.set(id, { loading: true, events: histData.get(id)?.events || [] });
  render();
  const r = await srv(`/history/${id}`);
  const events = r?.ok ? (await r.json().catch(() => null))?.events || [] : [];
  histData.set(id, { events, live: !!r?.ok });
  render();
}
export const COL_KIND = c => /^To-Do$|^Needs_Y$/i.test(c) ? 'you' : /^(Claude_Done|C_Done|Done)$/i.test(c) ? 'done' : /^(Claude_Plan|Claude_Do|Doing|In Progress)$/i.test(c) ? 'cl' : 'plan';
const colChip = c => `<span class="hc hc-${COL_KIND(c || '')}">${esc(c || '?')}</span>`;
// #418: "who" is a login (boss, claude, lab) or a script's file name (robot.py, watch.py…); "session" names
// Claude's session ("board #418"); "src": "vikunja" is a move only the minute check saw (made in Vikunja's page).
// Older lines: "via": "watcher" was watch.py or robot.py; a move with no name came before #418.
function whoOf(e) {
  const u = e.via === 'watcher' && (!e.who || e.who === CLAUDE_LOGIN) ? 'watch.py' : e.who || '';
  if (/\.(py|sh)$/.test(u) || u === 'robot') return { cls: 'bot', name: u };
  if (!u) return { cls: 'other', name: e.src === 'vikunja' ? 'Vikunja page' : 'unknown' };
  if (u === CLAUDE_LOGIN) return { cls: 'cl', name: `Claude${e.session ? ` · ${e.session}` : ''}` };
  const cls = u === S.me?.username ? 'me' : 'other';
  const name = u === S.me?.username ? (S.me.name || u) : e.name || u;
  return { cls, name };
}
function histLine(e) {
  const { cls, name } = whoOf(e), user = n => `<span class="hw-${n === S.me?.username ? 'me' : n === CLAUDE_LOGIN ? 'cl' : 'other'}">${esc(n === S.me?.username ? (S.me.name || n) : n)}</span>`;
  const what = {
    created: () => `created the task${e.to ? ` in ${colChip(e.to)}` : ''}`,
    move: () => `moved ${colChip(e.from)} → ${colChip(e.to)}`,
    assign: () => `assigned to ${user(e.text)}`,
    unassign: () => `took off ${user(e.text)}`,
    label: () => `label <span class="hc hc-plan">${esc(e.text)}</span>`,
    unlabel: () => `removed label <span class="hc hc-plan">${esc(e.text)}</span>`,
    due: () => `Do at changed: <span class="hc hc-plan">${esc(e.from || 'none')}</span> → <span class="hc hc-plan">${esc(e.to || 'none')}</span>`,
    done: () => `marked <span class="hc hc-done">Done</span>`,
    reopen: () => `<span class="hc hc-red">reopened</span> it`,
    title: () => `renamed it to <i>"${esc(e.to || e.text || '')}"</i>`,
    comment: () => `commented <i class="hq">"${esc((e.text || '').slice(0, 90))}${(e.text || '').length > 90 ? '…' : ''}"</i>`,
    file: () => `attached 📎 ${esc(e.text || 'a file')}`,
    // #429 (Server writes it from cards.py): a card's conversation. text start|resume|close|silent, "why" what woke it;
    // silent = it closed although Claude wrote no comment since it started (the card was handed back empty)
    session: () => e.text === 'silent' ? `<span class="hc hc-red">closed the conversation without a comment</span>`
      : `${{ start: 'started', resume: 'resumed', close: 'closed' }[e.text] || esc(e.text || '')} the conversation${e.why ? ` <small>(${esc(e.why)})</small>` : ''}`,
  }[e.kind];
  return { cls, name, html: what ? what() : esc(e.text || e.kind || '') };
}
const HIST_TABS = [['all', 'All', () => true], ['moves', 'Moves', e => ['move', 'created', 'done', 'reopen', 'session'].includes(e.kind)], ['assign', 'Assignments', e => ['assign', 'unassign'].includes(e.kind)], ['comments', 'Comments', e => e.kind === 'comment']];
export function historyHtml(t) {
  const d = histData.get(t.id) || { loading: true, events: [] };
  // A webhook can arrive twice (the same line written twice, #418): show it once.
  const rec = d.events.filter((e, i, a) => !i || JSON.stringify(e) !== JSON.stringify(a[i - 1])).map(e => ({ ...e, t: Date.parse(e.at) })).filter(e => e.t);
  const start = rec.length ? Math.min(...rec.map(e => e.t)) : Infinity;
  const nameOf = id => id === S.me?.id ? S.me.username : id === S.claude?.id ? CLAUDE_LOGIN : '';
  const old = [
    t.created && { at: t.created, kind: 'created', who: nameOf(t.by) },
    ...(t.comments || []).map(c => ({ at: c.created, kind: 'comment', who: c.author?.username, name: c.author?.name, text: new DOMParser().parseFromString(c.comment || '', 'text/html').body.textContent.trim() })),
    t.doneAt && { at: t.doneAt, kind: 'done' },
  ].filter(Boolean).map(e => ({ ...e, t: Date.parse(e.at), old: true })).filter(e => e.t < start);
  const tab = histFilter.get(t.id) || 'all', keep = HIST_TABS.find(x => x[0] === tab)[2];
  const all = [...rec, ...old].filter(keep).sort((a, b) => b.t - a.t);
  // Days and hours in the board's zone (#496)
  let day = '';
  const z = S.viewZone, now = partsIn(new Date(), z), today = isoDay(now), yday = isoDay(partsIn(new Date(Date.UTC(now.y, now.mo - 1, now.d - 1, 12)), 'UTC'));
  const rows = all.map(e => {
    const dd = new Date(e.t), p = partsIn(dd, z), key = isoDay(p);
    const head = key === day ? '' : `<div class="h-day">${key === today ? 'Today, ' : key === yday ? 'Yesterday, ' : ''}${esc(dd.toLocaleDateString('en-GB', { timeZone: z || undefined, weekday: 'short', day: 'numeric', month: 'short', ...(p.y !== now.y ? { year: 'numeric' } : {}) }))}</div>`;
    day = key;
    const l = histLine(e);
    return `${head}<div class="h-ev${e.old ? ' old' : ''}"><span class="h-tm">${hm(dd, z)}</span><i class="h-dot hd-${l.cls}"></i><div><b class="hw-${l.cls}">${esc(l.name)}</b> ${l.html}${e.old && e.kind === 'created' ? ' <small>(before history started)</small>' : ''}</div></div>`;
  }).join('');
  const note = d.loading ? '<div class="empty">Loading the history</div>'
    : !d.live ? '<div class="h-note">Recording isn\'t on yet, so only what Vikunja still knows is shown (faded): created, comments, done.</div>' : '';
  return `<div class="hist"><div class="h-tabs">${HIST_TABS.map(([k, n]) => `<button data-act="histtab" data-id="${t.id}" data-to="${k}" aria-pressed="${tab === k}">${n}</button>`).join('')}</div>${note}${rows || (d.loading ? '' : '<div class="empty">Nothing here</div>')}</div>`;
}

Object.assign(ACTIONS, {
  hist(id) { if (histOpen.has(id)) histOpen.delete(id); else { histOpen.add(id); loadHistory(id); } render(); },
  histtab(id, el) { histFilter.set(id, el.dataset.to); render(); },
});
