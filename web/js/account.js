// The ⋯ menu: the brief's send time, push notifications, the press counter, History setup, the system map,
// this device's last errors (#666, errors.js).
import { ZONE_PICKS } from './config.js';
import { $, ACTIONS, byId, esc, plural, REWRITE, S } from './state.js';
import { call, fresh, refreshToken, srv, write } from './api.js';
import { load } from './data.js';
import { render, toast } from './render.js';
import { zoneOptions } from './timepop.js';
import { DEVICE_ZONE, offsetMin, saveViewZone, stampZ, utcText, zoneName } from './time.js';
import { closeMenus, openTask } from './windows.js';
import { canLock, lockData, showLogin } from './login.js';
import { pressesHtml } from './events.js';
import { docsMenuHtml } from './docs.js';
import { clearErrors, deviceName, errorList } from './errors.js';

export async function openSysmap(to = '') {
  closeMenus();
  if (!fresh(S.token) && !await refreshToken()) return showLogin();
  Object.assign(document.createElement('a'), { href: '/system/#t=' + encodeURIComponent(S.token) + (to ? '&to=' + to : ''), target: '_blank', rel: 'noopener' }).click();
}

Object.assign(ACTIONS, {
  // The System map (#310, Server #309) can't reach our key when it is locked with the fingerprint, so it
  // gets a fresh one in the fragment (never sent to the server). A link's click, not window.open:
  // the click still counts as the user's for a few seconds, enough for a refresh.
  sysmap() { return openSysmap(); },
  // Tools & timers (#608): the toolbox skill, the one list of shared tools and of the waits (Do at, Repeat, After,
  // vk wait) every session reads; opened on the System map's Instructions page (`&to=`, Server's part of #608).
  toolbox() { return openSysmap('instr/s-toolbox'); },
  async histon() {
    closeMenus();
    const r = await srv('/history/setup');
    const setup = r?.ok ? await r.json().catch(() => null) : null;
    if (!setup?.url) return toast('History recording isn\'t ready on the server yet');
    await write(async () => {
      const kinds = (await call('/webhooks/events')).filter(k => k.startsWith('task.'));
      let added = 0;
      for (const p of S.projects) {
        const have = await call(`/projects/${p.id}/webhooks`, { soft: true }).catch(() => []);
        if ((have || []).some(w => w.target_url === setup.url)) continue;
        await call(`/projects/${p.id}/webhooks`, { method: 'PUT', body: { target_url: setup.url, secret: setup.secret || '', events: kinds } });
        added++;
      }
      toast(added ? `History is on for ${plural(added, 'project')}` : 'History was already on everywhere');
    });
  },
  acct() {
    const m = $('acctmenu');
    if (!m.hidden) return closeMenus();
    closeMenus();
    m.hidden = false;
    $('acct').setAttribute('aria-expanded', 'true');
    briefEdit = false; zoneEdit = false; errOpen = false;
    renderAcct();
    loadBrief().then(() => { if (!m.hidden && !briefEdit) renderAcct(); });
  },
  briefedit() { briefEdit = true; renderAcct().then(() => $('brief-time')?.focus()); },
  briefno() { briefEdit = false; renderAcct(); },
  zoneedit() { zoneEdit = true; renderAcct().then(() => $('view-zone')?.focus()); },
  zoneno() { zoneEdit = false; renderAcct(); },
  async zonesave() {
    const z = $('view-zone')?.value || '';
    zoneEdit = false;
    closeMenus();
    await saveViewZone(z);
    render();
    toast(`Times now show in ${zoneLabel()}`);
  },
  async briefsave() {
    const time = $('brief-time')?.value || '', tz = $('brief-tz')?.value || '';
    if (!/^\d\d:\d\d$/.test(time) || !tz) return toast('Pick a time and a zone');
    const r = await srv('/settings/brief', { method: 'PUT', body: { time, tz } });
    if (!r?.ok) return toast((r && (await r.json().catch(() => null))?.message) || 'Could not save it: try again');
    brief = await r.json().catch(() => ({ time, tz }));
    briefEdit = false;
    closeMenus();
    toast(`The daily brief now comes at ${brief.time} ${briefZone(brief.tz)}`);
  },
  errshow() { errOpen = !errOpen; renderAcct(); },
  async errcopy() {
    const text = errorList().map(errText).join('\n\n');
    try { await navigator.clipboard.writeText(text); toast('Errors copied: paste them into a card'); } catch { toast('Could not copy them'); }
  },
  errclear() { clearErrors(); errOpen = false; renderAcct(); toast('The error list on this device is empty'); },
  async pushon() {
    closeMenus();
    try { await turnOnPush(); toast('Notifications are on for this device'); } catch (e) { toast(`Notifications not on: ${e.message}`); }
  },
  async pushoff() { closeMenus(); await turnOffPush().catch(() => {}); toast('Notifications are off for this device'); },
});

async function renderAcct() {
  const on = !!lockData()?.data;
  const can = on || await canLock();
  const push = await pushState();
  $('acctmenu').innerHTML = (on ? '<button data-act="lockoff">Turn off fingerprint</button>'
    : can ? '<button data-act="lockon">Use fingerprint to log in</button>' : '')
    + (push === 'on' ? '<button data-act="pushoff">Turn off notifications</button>'
      : push === 'off' ? '<button data-act="pushon">Notifications on this device</button>' : '')
    + (REWRITE ? '<button data-act="histon" title="Vikunja tells the server about every change, so tasks get a History">Turn on history</button>' : '')
    + docsMenuHtml()
    + zoneHtml()
    + briefHtml()
    + pressesHtml()
    + errorsHtml()
    + (brief ? '<button data-act="sysmap" title="How the whole system is built (Server #309)">System map</button>' : '')
    + (brief ? '<button data-act="toolbox" title="Every shared tool, and how a task waits: Do at, Repeat, After, vk wait (the list the sessions read)">Tools &amp; timers</button>' : '')
    + '<button data-act="manual" title="Every function of the board, with pictures">Manual</button>'
    + '<button class="danger" data-act="logout">Log out</button>';
}

// The zone the board shows times in (#496): comments, Status, Created, History, the queue. "" = this device's.
let zoneEdit = false;
const zoneLabel = () => `${S.viewZone ? '' : 'Device: '}${zoneName(S.viewZone || DEVICE_ZONE)} (${utcText(offsetMin(new Date(), S.viewZone || DEVICE_ZONE))})`;
function zoneHtml() {
  if (!zoneEdit) return `<button data-act="zoneedit" title="The zone comment times and the History show in, on the phone and the laptop">Times in: ${esc(zoneLabel())}</button>`;
  return `<div class="briefset"><h4>Show times in</h4><div class="brow"><select id="view-zone" aria-label="Time zone">${zoneOptions(S.viewZone, 'device')}</select></div>`
    + '<div class="brow"><button class="primary" data-act="zonesave">Save</button><button data-act="zoneno">Cancel</button></div></div>';
}

// This device's last errors (#666): one line with the count, a tap lists them (newest first) with Copy and Clear.
let errOpen = false;
const errText = e => `${stampZ(e.at)}${e.n > 1 ? ` ×${e.n}` : ''} · ${e.v ? e.v.slice(0, 7) : 'version ?'} · ${e.device}\n${e.msg}${e.src ? `\n${e.src}` : ''}\n${e.page}`;
function errorsHtml() {
  const l = errorList();
  if (!l.length) return '';
  const head = `<button data-act="errshow" aria-expanded="${errOpen}" title="Errors the board hit on this device; sent to the server when it can">Errors on this device: ${l.length}</button>`;
  if (!errOpen) return head;
  return head + '<div class="errlist">' + l.map(e => `<div class="err"><div class="errh">${esc(stampZ(e.at))}${e.n > 1 ? ` ×${e.n}` : ''} · ${e.sent ? 'sent' : 'not sent'}</div>`
    + `<div class="errm">${esc(e.msg)}</div>${e.src ? `<div class="errs">${esc(e.src)}</div>` : ''}</div>`).join('')
    + '<div class="brow"><button data-act="errcopy">Copy</button><button data-act="errclear">Clear</button></div></div>';
}

// The daily brief's send time (#281): the Server's /settings/brief (the board's own address, the Boss's login only)
// reads and writes the brief's settings {time, tz}; the menu line stays hidden while it 404s.
let brief = null, briefEdit = false;
async function loadBrief() {
  if (!REWRITE) return;
  const r = await srv('/settings/brief');
  brief = r?.ok ? await r.json().catch(() => null) : null;
}
const briefZone = z => ZONE_PICKS.find(([x]) => x === z)?.[1] || String(z || '').replace(/_/g, ' ');
function briefHtml() {
  if (!brief?.time || !brief.tz) return '';
  if (!briefEdit) return `<button data-act="briefedit" title="When the morning brief with Decisions for you is sent">Daily brief: ${esc(brief.time)} ${esc(briefZone(brief.tz))}</button>`;
  return `<div class="briefset"><h4>Daily brief at</h4><div class="brow"><input type="time" id="brief-time" value="${esc(brief.time)}" aria-label="Time">`
    + `<select id="brief-tz" aria-label="Time zone">${zoneOptions(brief.tz, false)}</select></div>`
    + '<div class="brow"><button class="primary" data-act="briefsave">Save</button><button data-act="briefno">Cancel</button></div></div>';
}

// Push notifications (#205): sw.js shows what the server's push service (Server project, /push/* only on
// the board's own address) sends to the devices that turned them on here. GET /push/key gives its public key;
// POST /push/subscribe and /push/unsubscribe take the browser's subscription with the user's Vikunja key.
const PUSH = REWRITE && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const pushReg = PUSH ? navigator.serviceWorker.register('sw.js').catch(() => null) : Promise.resolve(null);

// 'on', 'off' (can be turned on), or '' (this browser or address can't)
async function pushState() {
  const reg = await pushReg;
  if (!reg || Notification.permission === 'denied') return '';
  return (await reg.pushManager.getSubscription().catch(() => null)) ? 'on' : 'off';
}

function b64url(s) {
  const raw = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

async function pushPost(path, body) {
  const r = await srv(path, { body });
  if (!r) throw new Error('no connection');
  if (!r.ok) throw new Error({ 401: 'only the Boss can get them', 404: 'the push service is not there yet' }[r.status] || `the service answered ${r.status}`);
}

async function turnOnPush() {
  const reg = await pushReg;
  if (!reg) throw new Error('this browser cannot get them');
  if (await Notification.requestPermission() !== 'granted') throw new Error('the browser did not allow them');
  const r = await fetch('/push/key').catch(() => null);
  const key = r?.ok ? (await r.json().catch(() => null))?.key : null;
  if (!key) throw new Error(r?.status === 404 || r?.ok ? 'the push service is not there yet' : 'no connection');
  let sub = await reg.pushManager.getSubscription();
  if (sub && b64url(key).join() !== new Uint8Array(sub.options.applicationServerKey || []).join()) { await sub.unsubscribe(); sub = null; }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64url(key) });
  try { await pushPost('/push/subscribe', { subscription: sub.toJSON(), device: deviceName() }); }
  catch (e) { await sub.unsubscribe().catch(() => {}); throw e; }
}

async function turnOffPush() {
  const sub = await (await pushReg)?.pushManager.getSubscription();
  if (!sub) return;
  await pushPost('/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}

// A tap on a notification while the board is open: sw.js asks it to open the task
if (PUSH) navigator.serviceWorker.addEventListener('message', async e => {
  const id = +e.data?.niuOpen;
  if (!id || !S.token) return;
  if (!byId(id)) await load();
  if (!byId(id)) return;
  if (byId(id).p !== S.project) ACTIONS.project(byId(id).p);
  openTask(id);
});
