import { HOME_ZONE } from './config.js';
import {
  $, ACTIONS, bucketTitle, byId, colorOf, esc, isDone, isRec, plural, PRIO_NAMES, projectOf, REWRITE, S, stamp, store, wide
} from './state.js';
import { call, srv, write } from './api.js';
import { load } from './data.js';
import { afterOf, PLANNED, setThen } from './desc.js';
import { atZone, stampZ, zoneOf } from './time.js';
import { morph, toast } from './render.js';
import { bareTitle } from './card.js';
import { renderBoard, renderTop } from './board.js';
import { moveToPlanned } from './timepop.js';
import { renderOverlay, stacked } from './windows.js';
import { openLinked } from './nav.js';

Object.assign(ACTIONS, {
  async model(_, el, t) {
    const pick = el.dataset.to, m = (adv.models ||= {});
    const before = m[t.id];
    m[t.id] = { ...(before || {}), boss: pick === 'auto' ? null : pick };
    renderBoard(); renderOverlay();
    const d = await advCall('/advisor/model', { task: t.id, pick });
    if (d?.models) adv.models = d.models; else { m[t.id] = before; toast('The model could not be set'); }
    renderBoard(); renderOverlay();
  },
});

// The Advisor (#347, Server #339): advice per open card from the Advisor session, through server-push:
// GET /advisor {at, cards: {id: {why, do, prio, plan_at, close_why, at}}, order, close, pending}, GET /advisor/chat/ID,
// POST /advisor/ask {task, text}, POST /advisor/refresh {task}. The A button advises the focused task (none: the
// first of `order`, opened). PC: a panel on the right, task windows shrink beside it; phone: a sheet from below.
// Skipped cards come back the next day (per device). Only on the board's own address; the button hides when the route is missing.
const ADV_W = 380, ADV_STRIP = 18, ADV_SKIP = 'niu-board-adv-skip';
export const ADV_LOGO = '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="25" fill="none" stroke="currentColor" stroke-width="3" opacity=".35"/><path d="M18 47 L32 15 L46 47" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="M24.5 36 H39.5" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><circle cx="47" cy="17" r="3.2" fill="#ffd29a"/></svg>';
export let adv = null, advOk = null, advOn = false;
let advHidden = false, advTab = 'card', advCur = null, advBack = [], advFocusWas = null;
let advChat = { id: null, list: [] }, advPollT = null;
export let advSel = new Set();
let advAsked = new Set(), advBusy = false;
async function advCall(path, body) {
  const r = await srv(path, body ? { body } : {});
  if (!r?.ok) { if (r && [401, 404, 405].includes(r.status) && !body) advOk = false; return null; }
  return r.json().catch(() => ({}));
}
export async function advLoad() {
  if (!REWRITE) { advOk = false; return; }
  const d = await advCall('/advisor');
  const was = JSON.stringify(adv?.models || null) + advOk;
  if (d) { adv = d; advOk = true; }
  renderTop();
  if (JSON.stringify(adv?.models || null) + advOk !== was) { renderBoard(); renderOverlay(); }
}
const advSkipped = () => { try { const s = JSON.parse(store.get(ADV_SKIP) || '{}'); return s.day === new Date().toDateString() ? s.ids || [] : []; } catch { return []; } };
const advSkipAdd = id => store.set(ADV_SKIP, JSON.stringify({ day: new Date().toDateString(), ids: [...new Set([...advSkipped(), id])] }));
// The task in front: the front window on a computer, the open task on the phone; none when all are minimized
export function advFocus() {
  const front = wide() ? stacked().filter(w => w.id > 0).pop()?.id : S.wins.some(w => w.id === S.openId) ? S.openId : null;
  return front > 0 ? front : null;
}
const advPending = id => (adv?.pending || []).filter(p => p.task === id);
// (#361) Settings under ⚙, per device: planned cards hidden, projects left out, lowest priority, follow the front task,
// the advice's language (sent to the Server with ask/refresh as `lang`)
const ADV_SET = 'niu-board-adv-set', ADV_SET0 = { planned: false, skipP: [6], prio: 0, follow: true, lang: 'task' };
export const advSet = () => { try { return { ...ADV_SET0, ...JSON.parse(store.get(ADV_SET) || '{}') }; } catch { return { ...ADV_SET0 }; } };
export const advSetPut = x => store.set(ADV_SET, JSON.stringify({ ...advSet(), ...x }));
// Waiting for later: in Recurrent/Planned, or a ⏳ After line (the watcher brings it back when its time comes)
const advPlanned = t => !!t && !isDone(t) && (bucketTitle(t) === PLANNED || !!afterOf(t.desc));
const advKeep = id => { const t = byId(id), o = advSet(); return !!t && !isDone(t) && !o.skipP.includes(t.p) && (o.planned || !advPlanned(t)) && (t.priority || 0) >= o.prio; };
const advOrder = () => (adv?.order || []).filter(id => !advSkipped().includes(id) && advKeep(id));
function advShow(id, openIt) {
  if (advCur !== null && advCur !== id) advBack.push(advCur);
  advCur = id;
  advTab = 'card';
  S.advDraft = '';
  if (openIt && advFocus() !== id) { advFocusWas = id; setTimeout(() => { if (advFocusWas === id) advFocusWas = null; }, 8000); openLinked(id); }
  advLoadChat(id);
  advMaybeRefresh(id);
  renderAdv();
}
async function advLoadChat(id) {
  const d = await advCall(`/advisor/chat/${id}`);
  if (advCur !== id) return;
  advChat = { id, list: d?.chat || [] };
  renderAdv();
  advPoll();
}
// Fresh advice when the card changed after it was written (once per card a session); the old one shows meanwhile
function advMaybeRefresh(id) {
  const c = adv?.cards?.[id], t = byId(id);
  if (!c || !t || advAsked.has(id) || advPending(id).length) return;
  if (Date.parse(t.updated) > Date.parse(c.at) + 60000) { advAsked.add(id); advCall('/advisor/refresh', { task: id, lang: advSet().lang }).then(() => advLoad().then(() => { renderAdv(); advPoll(); })); }
}
// While the Advisor owes an answer on the card shown: read again every 3 s
function advPoll() {
  clearTimeout(advPollT);
  if (!advOn || advCur === null || !advPending(advCur).length) return;
  advPollT = setTimeout(async () => {
    const id = advCur;
    await advLoad();
    const d = await advCall(`/advisor/chat/${id}`);
    if (advCur === id && d) advChat = { id, list: d.chat || [] };
    renderAdv();
    advPoll();
  }, 3000);
}
function advPlanAt(s) {
  const m = String(s || '').match(/^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::\d\d)?(Z|[+-]\d\d:?\d\d)?$/);
  if (!m) return null;
  return m[6] ? new Date(s) : atZone(+m[1], +m[2], +m[3], +m[4], +m[5], HOME_ZONE);
}
const advAgo = at => { const m = Math.round((Date.now() - Date.parse(at)) / 6e4); return m < 60 ? `${Math.max(1, m)} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
// (#357) Task numbers in the Advisor's text are links (the click handler opens them through openLinked)
const advText = s => esc(s || '').replace(/(^|[^\w&;#])#(\d+)\b/g, '$1<a href="#$2">#$2</a>');
function advCardHtml() {
  const id = advCur, t = id && byId(id), c = adv?.cards?.[id], p = t && projectOf(t);
  if (!Object.keys(adv?.cards || {}).length) return '<p class="adv-empty">The Advisor is reading your cards…</p>';
  if (!id) return '<p class="adv-empty">No card waits for you: all done for today 🎉</p>';
  const prio = t?.priority ? PRIO_NAMES[t.priority] : '';
  const head = `<div class="adv-task"><b>#${id}</b> ${esc(t ? bareTitle(t) : '')}${p ? ` · ${esc(p.title)}` : ''}${t?.created ? ` · made ${esc(stamp(t.created))}` : ''}${prio ? ` <span class="adv-prio">${prio}</span>` : ''}</div>`;
  const busy = advPending(id);
  const later = advPlanned(t) ? `<p class="adv-old">Zaplanowane${t.due ? ` na ${esc(stampZ(t.due, zoneOf(t)))}` : ''}${afterOf(t.desc) ? `, czeka na ${afterOf(t.desc).ids.map(x => `#${x}`).join(', ')}` : ''}: to jeszcze nie teraz</p>` : '';
  const stale = c && t && Date.parse(t.updated) > Date.parse(c.at) + 60000;
  const plan = c?.plan_at && advPlanAt(c.plan_at);
  const body = !c ? `<p class="adv-empty">${busy.length ? 'The Advisor is writing advice for this card…' : 'No advice for this card yet.'}</p>`
    : `${stale ? `<p class="adv-old">Advice from ${advAgo(c.at)}${busy.some(b => b.kind === 'refresh') ? ', fresh advice coming…' : ''}</p>` : ''}
      <h5>Why now</h5><p>${advText(c.why)}</p><h5>What to do</h5><p>${advText(c.do)}</p>
      ${plan && t && !isDone(t) ? `<div class="adv-plan"><span>⏰</span><div>Plan it for <b>${esc(stampZ(plan, HOME_ZONE))}</b><small>to Recurrent/Planned, back in To-Do then</small></div><button class="adv-go" data-act="advplan" data-id="${id}">Plan it</button></div>` : ''}`;
  const chat = advChat.id === id ? advChat.list.map(m => `<div class="adv-msg ${m.who === 'boss' ? 'me' : 'ai'}">${advText(m.text)}</div>`).join('') : '';
  const waits = busy.some(b => b.kind === 'ask') && advChat.id === id && advChat.list[advChat.list.length - 1]?.who === 'boss';
  const writing = waits ? '<p class="adv-writing">Advisor is writing…</p>' : '';
  return `${head}${later}<div class="adv-advice">${body}</div><div class="adv-chat">${chat}${writing}</div>`;
}
function advSetHtml() {
  const o = advSet(), n = advSkipped().length;
  const seg = (key, opts) => `<div class="seg">${opts.map(([v, label]) => `<button data-act="advset" data-k="${key}" data-v="${v}" class="${String(o[key]) === String(v) ? 'on' : ''}">${label}</button>`).join('')}</div>`;
  const ps = S.projects.filter(p => p.title !== 'Inbox');
  return `<div class="adv-set">
    <div><h6>Planned tasks</h6>${seg('planned', [[false, 'Hidden'], [true, 'Shown']])}<small>Recurrent/Planned and ⏳ After cards wait outside the queue until their time comes</small></div>
    <div><h6>Projects in the queue</h6><div class="chk">${ps.map(p => `<label class="${o.skipP.includes(p.id) ? 'off' : ''}"><input type="checkbox" data-advp="${p.id}"${o.skipP.includes(p.id) ? '' : ' checked'}><i style="--pc:${colorOf(p)}"></i>${esc(p.title)}</label>`).join('')}</div></div>
    <div><h6>From which priority</h6>${seg('prio', [[0, 'All'], [2, 'From Medium'], [4, 'Urgent / Do now']])}</div>
    <div><h6>Follows the task</h6>${seg('follow', [[true, 'Yes'], [false, 'No']])}<small>Yes: you open a task, the Advisor shows its advice</small></div>
    <div><h6>Language of the advice</h6>${seg('lang', [['task', 'As in the task'], ['pl', 'Polski'], ['en', 'English']])}</div>
    ${n ? `<button class="rst" data-act="advunskip">Bring back today's skipped (${n})</button>` : ''}</div>`;
}
function advCloseHtml() {
  const list = (adv?.close || []).filter(advKeep).map(byId).filter(t => t.p !== 6);
  if (!list.length) return '<p class="adv-empty">Nothing to close right now.</p>';
  const sel = list.filter(t => advSel.has(t.id));
  return `<div class="adv-closelist">${list.map(t => `<label class="adv-row"><input type="checkbox" data-advsel="${t.id}"${advSel.has(t.id) ? ' checked' : ''}><span><b>#${t.id}</b> ${esc(bareTitle(t))} · ${esc(projectOf(t).title)}${t.created ? ` · ${esc(stamp(t.created))}` : ''}<small>${advText(adv.cards?.[t.id]?.close_why)}</small></span></label>`).join('')}</div>
    <div class="adv-btns">${sel.length ? `<button data-act="advcloseset">${sel.length} to Done ✓</button>` : ''}<button class="adv-go" data-act="advcloseall">All ${list.length} to Done</button></div>`;
}
export function renderAdv() {
  const el = $('advisor');
  if (!el) return;
  const on = advOn && advOk;
  const hb = document.querySelector('#app > header')?.getBoundingClientRect().bottom;
  if (hb) document.body.style.setProperty('--advtop', `${Math.round(hb)}px`);
  document.body.classList.toggle('advon', on && !advHidden);
  document.body.classList.toggle('advhid', on && advHidden);
  const w = on && wide() ? (advHidden ? ADV_STRIP : ADV_W) : 0;
  if (document.body.style.getPropertyValue('--advw') !== `${w}px`) { document.body.style.setProperty('--advw', `${w}px`); if (S.wins.length) setTimeout(renderOverlay); }
  if (!on) { el.innerHTML = ''; return; }
  if (advHidden) { morph(el, `<button class="adv-strip" data-act="advunhide" aria-label="Show the Advisor" title="Show the Advisor"><span>${ADV_LOGO}</span></button>`); return; }
  const n = (adv?.close || []).filter(id => advKeep(id) && byId(id).p !== 6).length;
  const focus = advFocus();
  const tabs = advTab === 'set' ? '<div class="adv-tabs"><button class="on" data-act="advgear">⚙ Settings</button><button data-act="advgear">← Back to the advice</button></div>' : `<div class="adv-tabs">${focus ? `<button class="${advTab === 'card' && advCur === focus ? 'on' : ''}" data-act="advthis">This task</button>` : ''}<button class="${advTab === 'card' && advCur !== focus ? 'on' : ''}" data-act="advnext">Next task</button><button class="${advTab === 'close' ? 'on' : ''}" data-act="advtabclose">Can be closed · ${n}</button></div>`;
  const pos = advCur !== null ? advOrder().indexOf(advCur) : -1;
  const foot = advTab !== 'card' ? '' : `<form class="adv-ask" data-advask><input id="adv-q" placeholder="Ask the Advisor…" aria-label="Ask the Advisor" autocomplete="off" value="${esc(S.advDraft)}"${advCur ? '' : ' disabled'}><button class="adv-go" aria-label="Send the question"${advCur ? '' : ' disabled'}>↑</button></form>
    <div class="adv-btns"><button data-act="advback"${advBack.length ? '' : ' disabled'}>← Back</button><button data-act="advskip" title="Hide this card until tomorrow (this device)"${advCur ? '' : ' disabled'}>Not today</button><button class="adv-go" data-act="advnext">Next task →</button></div>`;
  morph(el, `<aside class="adv" role="complementary" aria-label="Advisor">
    ${wide() ? '<button class="adv-hide" data-act="advhide" aria-label="Hide the Advisor" title="Hide">›</button>' : ''}
    <div class="adv-head"><span class="adv-logo">${ADV_LOGO}</span><b>Advisor</b>${pos >= 0 && advTab === 'card' ? `<span class="adv-n">${pos + 1} of ${advOrder().length}</span>` : ''}<button class="icon gear${advTab === 'set' ? ' on' : ''}" data-act="advgear" aria-label="Advisor settings" title="Settings">⚙</button>${wide() ? '' : '<button class="icon" data-act="advhide" aria-label="Hide the Advisor">⌄</button>'}<button class="icon" data-act="advoff" aria-label="Close the Advisor">✕</button></div>
    ${tabs}<div class="adv-body">${advTab === 'close' ? advCloseHtml() : advTab === 'set' ? advSetHtml() : advCardHtml()}</div>${foot}</aside>`);
  const chat = el.querySelector('.adv-body');
  if (chat && advTab === 'card' && advChat.list.length) chat.scrollTop = chat.scrollHeight;
}
// The advice follows the task the Boss brings to the front
// (#352) With every task minimized or closed it hides to the right edge; a task brought to the front brings it back
export function advFollow() {
  if (!advOn || advTab === 'set') return;
  if (!advSet().follow) return;   // (#361) off: the advice stays put; This task still asks for the front one
  const f = advFocus();
  if (advFocusWas !== null) { if (f === advFocusWas) { advFocusWas = null; S.advLastF = f; } return; }   // a card the Advisor is opening
  if (!f) { if (S.advLastF !== null) { S.advLastF = null; if (!advHidden) { advHidden = true; setTimeout(renderAdv); } } return; }
  if (f === S.advLastF) return;
  S.advLastF = f;
  if (advHidden) advHidden = false;
  if (advTab === 'card' && f !== advCur) advShow(f, false); else setTimeout(renderAdv);
}
async function advNextCard() {
  const order = advOrder(), at = order.indexOf(advCur);
  const id = order.find((x, i) => i > at && x !== advCur) ?? order.find(x => x !== advCur) ?? null;
  if (id === null) { advCur = null; return renderAdv(); }
  advShow(id, true);
}
async function advDone(ids) {
  const list = ids.map(byId).filter(t => t && !isDone(t) && t.p !== 6 && projectOf(t)?.doneBucket && !isRec(t));
  if (!list.length) return;
  advSel = new Set();
  await write(async () => {
    for (const t of list) { const p = projectOf(t); await call(`/projects/${p.id}/views/${p.view}/buckets/${p.doneBucket}/tasks`, { method: 'POST', body: { task_id: t.id } }); }
    toast(`${plural(list.length, 'card')} moved to Done`);
    await load(true);
  });
  renderAdv();
}
Object.assign(ACTIONS, {
  async adv() {
    if (advOn) return ACTIONS.advoff();   // shown or hidden at the edge: A turns it off (#352)
    advOn = true; advHidden = false;
    renderAdv();
    await advLoad();
    if (!advOk) { advOn = false; renderAdv(); return toast('The Advisor is not reachable from here'); }
    const f = advFocus();
    S.advLastF = f;
    if (f) advShow(f, false);
    else if (advCur && advOrder().includes(advCur)) advShow(advCur, true);
    else { advCur = null; advNextCard(); }
  },
  advoff() { advOn = false; clearTimeout(advPollT); renderAdv(); },
  advhide() { advHidden = true; renderAdv(); },
  advunhide() { advHidden = false; renderAdv(); },
  advthis() { const f = advFocus(); if (f) advShow(f, false); },
  advnext() { advTab = 'card'; advNextCard(); },
  advgear() { advTab = advTab === 'set' ? 'card' : 'set'; renderAdv(); },
  advset(_, el) { const v = el.dataset.v, k = el.dataset.k; advSetPut({ [k]: v === 'true' ? true : v === 'false' ? false : /^\d+$/.test(v) ? +v : v }); renderAdv(); },
  advunskip() { store.set(ADV_SKIP, '{}'); renderAdv(); },
  advtabclose() { advTab = 'close'; renderAdv(); },
  advback() { const id = advBack.pop(); if (id) { advCur = null; advShow(id, true); advBack.pop(); } },
  advskip() {
    const id = advCur;
    if (!id) return;
    advSkipAdd(id);
    advNextCard();   // first, so closing the skipped window doesn't hide the panel on the way
    if (S.wins.some(w => w.id === id)) ACTIONS.close(id);
  },
  advcloseset() { advDone([...advSel]); },
  advcloseall() { advDone((adv?.close || []).filter(id => byId(id) && advKeep(id) && byId(id).p !== 6)); },
  async advplan(id) {
    const c = adv?.cards?.[id], when = c && advPlanAt(c.plan_at), t = byId(id);
    if (!when || !t) return;
    await write(async () => {
      const full = await call(`/tasks/${id}`);
      await call(`/tasks/${id}`, { method: 'POST', body: { ...full, due_date: when.toISOString(), description: setThen(full.description, 'To-Do') } });
      await moveToPlanned(full);
      toast(`Planned for ${stampZ(when, HOME_ZONE)}, back in To-Do then`);
      await load(true);
    });
  },
});
export async function advAsk() {
  const text = ($('adv-q')?.value || '').trim(), id = advCur;
  if (!text || !id || advBusy) return;
  advBusy = true;
  const ok = await advCall('/advisor/ask', { task: id, text, lang: advSet().lang });
  advBusy = false;
  if (!ok) return toast('The question did not go through: try again');
  S.advDraft = '';
  if ($('adv-q')) $('adv-q').value = '';
  advChat.list = [...(advChat.id === id ? advChat.list : []), { who: 'boss', text, at: new Date().toISOString() }];
  advChat.id = id;
  await advLoad();
  renderAdv();
  advPoll();
}
