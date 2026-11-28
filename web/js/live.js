// What changes without a press: the sessions' status and queue (/status), the question a session asks, and the
// stream of changes (/history/stream) with the polls that stand in for it.
import { $, ACTIONS, activity, ago, APP_LABEL, REVIEW_COL, bucketTitle, byId, esc, hasLabel, isDone, projectOf, REWRITE, S, stamp } from './state.js';
import { call, expiry, fresh, pendingWrites, refreshToken, srv } from './api.js';
import { load, loadComments, toTask } from './data.js';
import { waitOf } from './desc.js';
import { render, toast } from './render.js';
import { colDrag, dragged, gripDrag } from './board.js';
import { loadSessions } from './sessions.js';
import { advLoad, advOk } from './advisor.js';

const REFRESH_MS = 60000;
export let streamOn = false;
let streamAt = 0, streamPend = new Map(), streamTimer = 0;
let streamOff = false;   // live line (#450), below
export const STREAM_LIVE_MS = 2 * 60e3;

// #184, #610: why a card is red. Blocked on the Boss (red, in Your turn): a session asks in the Claude app (label App)
// or on the board (/status ask), or waits for a task that is gone. Stuck (amber, a hint for Claude's side, never blinks):
// in Doing with no change for over 3 hours (and no fresh live status, #203). alarm(t) is the line shown on the card.
const STUCK_MS = 3 * 3600e3;
export function alarmOf(t) {
  if (isDone(t)) return null;
  if (hasLabel(t, APP_LABEL)) return { kind: 'ask', text: '⏳ Waits for you in the Claude app' };
  const a = askOf(t);
  if (a) return { kind: 'ask', text: `⏳ Claude asks: ${a.text}` };
  const gone = waitOf(t)?.gone;
  if (gone?.length) return { kind: 'gone', text: `⛓ Waits for a task that is gone: #${gone.join(', #')}` };
  if (bucketTitle(t) === 'Doing' && !['next', 'waiting'].includes(queued(t)?.state) && Date.now() - activity(t) > STUCK_MS && !(Date.now() - (live.get(t.id)?.at || 0) < LIVE_FRESH)) return { kind: 'stuck', text: `⏸ No change since ${ago(activity(t))}` };
  return null;
}
export const alarm = t => alarmOf(t)?.text || '';
export const blocked = t => !!alarmOf(t) && alarmOf(t).kind !== 'stuck';
// Seen (#610): a red card pulses the Your turn chip until the Boss has looked at it (opened it, or met it in the queue)
// on this device; a new cause (another kind or question) pulses again. Kept per device: {task: "kind|text"}.
const SEEN = 'niu_alarm_seen';
const seenSig = t => { const a = alarmOf(t); return a && a.kind !== 'stuck' ? `${a.kind}|${a.text}` : ''; };
function seenMap() { try { return JSON.parse(localStorage.getItem(SEEN) || '{}') || {}; } catch { return {}; } }
export const alarmSeen = t => !seenSig(t) || seenMap()[t.id] === seenSig(t);
export function seeAlarm(t) {
  const sig = seenSig(t);
  if (!sig || alarmSeen(t)) return false;
  const m = seenMap(); m[t.id] = sig;
  for (const id of Object.keys(m)) if (+id !== t.id && (!byId(+id) || !seenSig(byId(+id)))) delete m[id];   // keep only live causes
  try { localStorage.setItem(SEEN, JSON.stringify(m)); } catch {}
  setTimeout(render, 0);   // the chip stops pulsing
  return true;
}
// Skip (#610): a red card skipped in Your turn is quiet for 12 h on this device (chip and queue, not the board's card);
// a new cause (another question) is red again at once. Kept per device: {task: {sig, until}}.
const SNOOZE = 'niu_alarm_snooze', SNOOZE_MS = 12 * 3600e3;
function snoozeMap() { try { return JSON.parse(localStorage.getItem(SNOOZE) || '{}') || {}; } catch { return {}; } }
const snoozed = t => { const z = snoozeMap()[t.id]; return !!z && z.sig === seenSig(t) && z.until > Date.now(); };
export const redNow = t => blocked(t) && !snoozed(t);
export function snoozeAlarm(t) {
  if (!redNow(t)) return false;
  const m = snoozeMap(), now = Date.now();
  for (const id of Object.keys(m)) if (m[id].until <= now) delete m[id];
  m[t.id] = { sig: seenSig(t), until: now + SNOOZE_MS };
  try { localStorage.setItem(SNOOZE, JSON.stringify(m)); } catch {}
  return true;
}
// Live status (#203): what a session does now, from the Server's status page (/status, only on the board's own address):
// {"tasks": [{"task": 203, "session": "board", "text": "running the browser tests", "at": "<ISO time>",
//             "ask": {"kind": "permission"|"question", "text": "Bash command · touch x"}}]}  (ask only while it waits, #233).
// Shown on Doing cards, a green dot while the news is under 10 minutes old, grey after.
const LIVE_MS = 30000, LIVE_FRESH = 10 * 60e3;
let live = new Map(), liveNext = 0;
// The queue (#418, Server robot): /status also has "queue": [{"task", "kind": "plan"|"do", "state": "working"|"next"|
// "waiting", "pos": 1…, "since": ISO, "why": "deploy after 16:05"}]. Cards Claude takes wait in Doing in this order:
// working on top, then next 1, 2…, then cards not in the queue, waiting ones (gray) at the bottom. Since Server #607
// a waiting card goes to Recurrent/Planned instead; a waiting row is left only when that move failed.
// Since Server #618 several cards of a project work at once: one working row per conversation, with "branch"
// ("main" in the main folder, "card/N" in its own worktree) and "refused" = the merge gate's last refusal (red line).
export let queue = new Map();
let queueSig = '';
const inDoing = t => bucketTitle(t) === 'Doing';
export const queued = t => !isDone(t) && inDoing(t) ? queue.get(t.id) : null;
export const queueRank = t => { const q = queued(t); return !q ? 500 : q.state === 'working' ? 0 : q.state === 'next' ? 1 + q.pos : 1000 + q.pos; };
export const queueLine = t => {
  const q = queued(t);
  if (!q) return '';
  const kind = q.kind ? `<b>${q.kind}</b>` : '';
  const what = q.state === 'working' ? `working${q.since ? ` · ${mins(q.since)}` : ''}`
    : q.state === 'next' ? `next ${q.pos}` : q.held ? (q.until ? `held by you until ${esc(stamp(q.until))}` : 'stopped by you') : `waiting${q.why ? `: ${esc(q.why)}` : ''}`;
  const hold = q.open && q.state !== 'working' ? ' · its conversation still holds the slot (closes within 5 min)' : q.state === 'next' && q.pos === 1 ? holder(t) : '';
  const br = q.state === 'working' && q.branch.startsWith('card/') ? ` · <code title="Its own copy of the code: live after vk move done merges it">${esc(q.branch)}</code>` : '';
  const no = q.refused ? `<div class="qline q-refused" title="The merge gate refused it; Claude fixes it on the branch and tries again">Merge refused: ${esc(q.refused)}</div>` : '';
  return `<div class="qline q-${q.state}${hold ? ' q-hold' : ''}" title="Claude's queue for this project: several cards work at once, each on its own branch">${kind}<span>${what}${br}${q.pending ? ' · applying…' : ''}${hold}</span></div>${no}`;
};
// next 1 waits behind a card of its project whose conversation is still open though it is not working (#483)
const holder = t => { const h = [...queue].find(([id, q]) => q.open && id !== t.id && byId(id) && projectOf(byId(id)).id === projectOf(t).id);
  return h ? ` · behind #${h[0]}, its conversation still open (closes within 5 min)` : ''; };
// State icon (#440): before the comment bit, so one glance shows if Claude is on the card now (queue from /status).
export const stateBit = t => { const q = queued(t); if (!q) return '';
  if (q.state === 'working') {  // orange ping only while news is fresh (LIVE_FRESH, as the Doing line); then a still gray dot
    const l = live.get(t.id), fresh = Date.now() - (l?.at || q.since || 0) < LIVE_FRESH;
    const tip = fresh ? `Claude is working on it now${l?.text ? `: ${l.text}` : ''}` : 'In the queue as working, but no news for 10 minutes';
    return `<span class="st-t st-working${fresh ? '' : ' st-stale'}" title="${esc(tip)}"><svg class="st-i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle class="st-ring" style="animation-delay:-${(Date.now() % 1600) / 1000}s" cx="8" cy="8" r="3.4" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="8" cy="8" r="3.4" fill="currentColor"/></svg></span>`;
  }
  const k = q.state === 'next' ? ['next', `In Claude's queue, next ${q.pos}`, q.pos] : ['wait', `Waiting${q.why ? `: ${q.why}` : ''}`, ''];
  return `<span class="st-t st-${q.state}" title="${esc(k[1])}"><svg class="st-i" width="16" height="16" aria-hidden="true"><use href="#st-${k[0]}"/></svg>${k[2]}</span>`; };
const mins = at => { const m = Math.max(0, Math.round((Date.now() - at) / 60e3)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
export async function loadLive() {
  if (!REWRITE || !S.token || Date.now() < liveNext) return;
  const r = await srv('/status');
  if (!r?.ok) { liveNext = Date.now() + (r?.status === 404 ? 5 * 60e3 : LIVE_MS); return; }
  if (streamOn) liveNext = Date.now() + STREAM_LIVE_MS;
  const data = await r.json().catch(() => null), list = data?.tasks;
  if (!Array.isArray(list)) return;
  const next = new Map(list.filter(x => x?.task && (x.text || x.ask?.text)).map(x => [+x.task, { text: String(x.text || ''), at: Date.parse(x.at) || 0,
    ask: x.ask?.text ? { kind: x.ask.kind === 'permission' ? 'permission' : 'question', text: String(x.ask.text) } : null }]));
  const same = next.size === live.size && [...next].every(([k, v]) => live.get(k)?.text === v.text && live.get(k)?.at === v.at && live.get(k)?.ask?.text === v.ask?.text);
  live = next;
  const rawQ = Array.isArray(data.queue) ? data.queue : [], qs = JSON.stringify(rawQ);
  const qSame = qs === queueSig;
  queue = readQueue(rawQ); queueSig = qs;
  const sSame = readSilence(data.silence);
  if ((!same || !qSame || !sSame) && !quiet()) render();
}
// Server #485: open = its conversation still holds the slot while it is not working; held = the Boss's Later/Stop
// (until = when it comes back); pending = a press not applied by the robot yet (POST /queue answers, queuectl.js)
const readQueue = raw => new Map(raw.filter(x => x?.task && ['working', 'next', 'waiting'].includes(x.state)).map(x => [+x.task, {
  kind: x.kind === 'plan' ? 'Plan' : x.kind === 'do' ? 'Do' : '', state: x.state, pos: +x.pos || 0, since: Date.parse(x.since) || 0, why: String(x.why || ''),
  open: !!x.open, held: !!x.held, until: Date.parse(x.until) || 0, pending: !!x.pending,
  branch: String(x.branch || ''), refused: String(x.refused || '') }]));
// Silence countdown (#702, Server #701): /status "silence": [{task, until, left, red}] = a Claude_Done card that
// closes by itself unless the Boss comments. Between polls the board counts down from until with the server's rule.
export let silence = new Map();
let silenceSig = '';
function readSilence(raw) {
  const sig = JSON.stringify(Array.isArray(raw) ? raw : []);
  if (sig === silenceSig) return true;
  silenceSig = sig;
  silence = new Map((Array.isArray(raw) ? raw : []).filter(x => x?.task).map(x => [+x.task, { until: Date.parse(x.until) || 0, left: String(x.left || ''), red: !!x.red }]));
  return false;
}
// The Boss's text: "2 d 5 h"; under a day "5 h 20 min"; under an hour "40 min" (as silence.py left)
export const silenceLeft = ms => { const m = Math.floor(Math.max(0, ms) / 60e3), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60), mi = m % 60;
  return d ? `${d} d ${h} h` : h ? `${h} h ${mi} min` : `${mi} min`; };
const SILENCE_RED_MS = 3 * 3600e3;
export const silenceOf = t => { const s = !isDone(t) && bucketTitle(t) === REVIEW_COL ? silence.get(t.id) : null;
  if (!s) return null;
  const ms = s.until ? s.until - Date.now() : null;
  return { left: ms === null ? s.left : silenceLeft(ms), red: ms === null ? s.red : ms < SILENCE_RED_MS }; };
export const silenceHtml = t => { const s = silenceOf(t);
  return s ? `<div class="silence${s.red ? ' red' : ''}" title="Closes by itself unless you comment">⏳ ${esc(s.left)} <small>· closes by itself unless you comment</small></div>` : ''; };
// Called every minute (main.js): redraw only when a shown countdown's text changed
let silenceShown = '';
export function silenceTick() {
  if (!silence.size) return;
  const sig = [...silence.keys()].map(id => { const t = byId(id); return t ? JSON.stringify(silenceOf(t)) : ''; }).join('|');
  if (sig !== silenceShown && !quiet()) { silenceShown = sig; render(); }
}
export function setQueue(raw) { queue = readQueue(raw); queueSig = ''; liveNext = 0; render(); }
export const liveLine = t => {
  const l = live.get(t.id);
  if (!l?.text || isDone(t) || bucketTitle(t) !== 'Doing') return '';
  return `<div class="live${Date.now() - l.at < LIVE_FRESH ? ' on' : ''}" title="What the session does now"><i></i><span>Claude: ${esc(l.text)}</span><small>· ${ago(l.at)}</small></div>`;
};

// Answer from the board (#202, #233): while a session waits, the live status carries its question for the card
// ("ask"). The card and the task's head pulse red with it; Allow / Deny go straight to the Server
// (POST /answer {"task": N, "answer": "Allow"|"Deny"}, the Boss's login only), which presses the key in the
// session if the same prompt is still on screen. Nothing is written in the comments.
const ASK_MS = 4000;
const answered = new Map();   // task -> the question already answered (or gone): not shown again from an older status read
export const askOf = t => { const a = isDone(t) ? null : live.get(t.id)?.ask; return a && answered.get(t.id) !== a.text ? a : null; };
export function askHtml(t) {
  const a = askOf(t);
  if (!a) return '';
  const btn = (to, cls = '') => `<button class="${cls}" data-act="answer" data-id="${t.id}" data-to="${to}">${to}</button>`;
  return `<div class="ask"><b>⏳ Claude asks</b><span>${esc(a.text)}</span>${a.kind === 'permission' ? `<div class="ask-b">${btn('Allow', 'yes')}${btn('Deny')}</div>` : '<small>Answer it in the Claude app</small>'}</div>`;
}
// While something waits, the status is read every 4 s instead of every 30 s
setInterval(() => {
  if (!S.token || document.hidden || !REWRITE) return;
  if ([...live.values()].some(l => l.ask) || S.tasks.some(t => hasLabel(t, APP_LABEL) && !isDone(t))) { liveNext = 0; loadLive(); }
}, ASK_MS);

Object.assign(ACTIONS, {
  async answer(id, el, t) {
    if (!askOf(t)) return;
    const word = el.dataset.to, l = live.get(id);
    const r = await srv('/answer', { body: { task: id, answer: word } });
    if (!r?.ok && r?.status !== 409) return toast(r?.status === 404 ? 'The answer service is not there yet: answer in the Claude app' : 'Could not send it: answer in the Claude app');
    if (l?.ask) answered.set(id, l.ask.text);
    render();
    toast(r.status === 409 ? 'Already answered in the session, nothing was pressed' : word === 'Allow' ? 'Allowed' : 'Denied');
    setTimeout(() => { liveNext = 0; loadLive(); }, 1500);
  },
});

export const quiet = () => pendingWrites || gripDrag || colDrag || dragged !== null || S.menuOpen || S.picker !== null || S.editing || ['TEXTAREA', 'INPUT', 'NIU-BOX'].includes(document.activeElement?.tagName);
// Live changes (#450, Server #478): GET /history/stream is one open line of {task, kind} events. A comment, label,
// title... re-reads that one task; a move, done or an unknown task re-reads the board. With the line open the
// minute poll is one cheap check every 5 min (the newest "updated" moved?), /status and /sessions every 2 min.
// A broken line (the phone slept) is opened again after a pause and the board is read once. Plain polling as before without it.
const STREAM_POLL_MS = 5 * 60e3, STREAM_LOUD = new Set(['move', 'done', 'reopen', 'created', 'project']);
const polled = () => { S.lastLoadAt = Date.now(); };
async function streamFlush() {
  streamTimer = 0;
  if (!streamPend.size || !S.token || $('app').hidden) return;
  if (document.hidden || quiet()) { streamTimer = setTimeout(streamFlush, 2000); return; }
  const got = streamPend; streamPend = new Map();
  let board = false;
  const one = [...got].filter(([id, kinds]) => { const t = byId(id); if (!t || [...kinds].some(k => STREAM_LOUD.has(k))) { board = true; return false; } return true; });
  if (board) { await load().catch(() => {}); polled(); }
  else {
    let changed = false;
    await Promise.all(one.map(async ([id]) => {
      const t = byId(id), raw = await call(`/tasks/${id}`, { soft: true }).catch(() => null);
      if (!raw || !t) return;
      if (raw.done !== t.done || raw.project_id !== t.p) { board = true; return; }
      Object.assign(t, toTask(raw, projectOf(t), t.bucket));
      changed = true;
    }));
    if (board) { await load().catch(() => {}); polled(); }
    else if (changed) { render(); await loadComments().catch(() => {}); }
  }
  if (queue.size || live.size || one.length) { liveNext = 0; loadLive(); }
}
export function streamEvent(line) {
  if (!line.startsWith('data:')) return;
  let e; try { e = JSON.parse(line.slice(5)); } catch { return; }
  if (!e?.task) return;
  if (!streamPend.has(e.task)) streamPend.set(e.task, new Set());
  streamPend.get(e.task).add(String(e.kind || ''));
  if (!streamTimer) streamTimer = setTimeout(streamFlush, 300);
}
export async function streamRun() {
  for (let wait = 3000; !streamOff; wait = Math.min(wait * 2, 60000)) {
    if (!S.token || $('app').hidden) { await new Promise(r => setTimeout(r, 3000)); continue; }
    const ctl = new AbortController();
    let dog = 0;
    const arm = () => { clearTimeout(dog); dog = setTimeout(() => ctl.abort(), 60000); };   // the service pings every 20 s
    try {
      if (S.token && expiry(S.token) && !fresh(S.token)) await refreshToken();
      arm();
      const r = await fetch('/history/stream', { headers: { Authorization: `Bearer ${S.token}` }, signal: ctl.signal, cache: 'no-store' });
      if (r.status === 404 || r.status === 403) { streamOff = true; break; }
      if (r.status === 401) { await refreshToken(); throw new Error('401'); }
      if (!r.ok || !r.body) throw new Error(String(r.status));
      streamOn = true; wait = 3000;
      if (streamAt) { streamPend.clear(); load().then(polled).catch(() => {}); }   // what happened while the line was down
      streamAt = Date.now();
      const rd = r.body.getReader(), dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await rd.read();
        if (done) break;
        arm();
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) { streamEvent(buf.slice(0, i).trim()); buf = buf.slice(i + 1); }
      }
    } catch { /* reconnect below */ }
    clearTimeout(dog);
    streamOn = false;
    await new Promise(r => setTimeout(r, wait));
  }
  streamOn = false;
}
async function cheapCheck() {
  const r = await call('/tasks?sort_by=updated&order_by=desc&per_page=1', { soft: true }).catch(() => null);
  const top = Array.isArray(r) && r[0]?.updated;
  polled();
  if (top && top > S.tasks.reduce((m, t) => (t.updated > m ? t.updated : m), '')) await load().catch(() => {});
}
setInterval(() => {
  if (!S.token || $('app').hidden || document.hidden || quiet()) return;
  const age = Date.now() - S.lastLoadAt;
  if (streamOn) { if (age >= STREAM_POLL_MS) cheapCheck(); return; }
  if (age >= REFRESH_MS - 1000) { polled(); load().catch(() => {}); if (advOk) advLoad(); }
}, 5000);
setInterval(() => { if (S.token && !$('app').hidden && !document.hidden) { loadLive(); loadSessions(); } }, LIVE_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.token && streamOn && Date.now() - S.lastLoadAt > STREAM_POLL_MS) cheapCheck(); });
// a full read on coming back even with the live line open (#657 kept it): after the phone slept the line may be dead
// for up to a minute before the watchdog sees it, and this is the only quick catch-up
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.token && !$('app').hidden && !quiet()) load().catch(() => {}); });
