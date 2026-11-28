// Time: zones, the clock change, the red hours and how a repeat reads. No screen here; the T popup is timepop.js.
import { RED, ZONE_PICKS } from './config.js';
import { isRec, S, store } from './state.js';
import { call } from './api.js';
import { toast } from './render.js';

// Recurring tasks (#117): Vikunja repeats them (repeat_after seconds; mode 1 = monthly, 2 = counted
// from when done). Marking one done moves its due date on and keeps it open, in its Recurring column.
const MIN = 60, HOUR = 3600;
export const DAY = 86400;
const WEEK = 604800;
export const UNITS = [['minutes', MIN], ['hours', HOUR], ['days', DAY], ['weeks', WEEK]];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const pad = n => String(n).padStart(2, '0');

// Time zones (#117): a task's time can be set and read in a chosen zone ("" = the board's, #496: else this device's).
// The zones live in the Boss's Vikunja user settings, so the phone and the laptop share them;
// Vikunja itself keeps the exact moment.
export const DEVICE_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
let zones = {};
export const zoneOf = t => zones[t.id] || '';
const ZONE_ALIAS = { 'Asia/Saigon': 'Asia/Ho_Chi_Minh', 'Asia/Calcutta': 'Asia/Kolkata', 'Europe/Kiev': 'Europe/Kyiv' };
export const zoneName = z => { const k = ZONE_ALIAS[z || viewZone()] || z || viewZone(); return ZONE_PICKS.find(([x]) => x === k)?.[1] || k.split('/').pop().replace(/_/g, ' '); };
const fmts = {};
export function partsIn(date, zone) {
  const z = zone || viewZone();   // "" = the board's zone (#496)
  const f = fmts[z] ||= new Intl.DateTimeFormat('en-US', { timeZone: z, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' });
  const o = Object.fromEntries(f.formatToParts(date).map(p => [p.type, p.value]));
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(o.weekday) };
}
export const offsetMin = (date, zone) => { const p = partsIn(date, zone); return Math.round((Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - Math.floor(date / 6e4) * 6e4) / 6e4); };
// The moment the clock in the zone shows y-mo-d h:mi (days and minutes past the end roll over)
export function atZone(y, mo, d, h, mi, zone) {
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  let at = wall - offsetMin(new Date(wall), zone) * 6e4;
  at = wall - offsetMin(new Date(at), zone) * 6e4;
  return new Date(at);
}
export const utcText = m => `UTC${m < 0 ? '−' : '+'}${Math.floor(Math.abs(m) / 60)}${m % 60 ? `:${pad(Math.abs(m) % 60)}` : ''}`;
export const hm = (date, zone) => { const p = partsIn(date, zone); return `${pad(p.h)}:${pad(p.mi)}`; };
export const isoDay = p => `${p.y}-${pad(p.mo)}-${pad(p.d)}`;
// The zone the board shows times in (#496): the Boss's pick, shared through his Vikunja settings, else the device's
export const viewZone = () => S.viewZone || DEVICE_ZONE;
// A time as the card shows it, in the task's own zone (else the board's), named when it isn't the board's
export const stampZ = (s, zone) => new Date(s).toLocaleString('en-GB', { timeZone: zone || viewZone(), weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) + (zone && zone !== viewZone() ? ` ${zoneName(zone)}` : '');
export const readTime = v => { const m = /^([01]?\d|2[0-3])[:.h ]?([0-5]\d)$/.exec(v.trim()); return m ? `${pad(+m[1])}:${m[2]}` : null; };

export function loadZones() {
  const front = S.me?.settings?.frontend_settings || {};
  try { zones = front.niu_zones || JSON.parse(store.get('niu-board-zones')) || {}; } catch { zones = {}; }
  const v = 'niu_view_zone' in front ? front.niu_view_zone : store.get('niu-view-zone');
  S.viewZone = v && validZone(v) ? v : '';
}
const validZone = z => { try { new Intl.DateTimeFormat('en', { timeZone: z }); return true; } catch { return false; } };
// One key of the Boss's Vikunja frontend settings, read fresh so another key saved meanwhile is kept
async function putFront(key, value) {
  try {
    const s = (await call('/user', { soft: true })).settings;
    await call('/user/settings/general', { method: 'POST', soft: true, body: { ...s, frontend_settings: { ...(s.frontend_settings || {}), [key]: value } } });
    if (S.me?.settings) S.me.settings.frontend_settings = { ...(S.me.settings.frontend_settings || {}), [key]: value };
  } catch { setTimeout(() => toast('The time zone is kept on this device only'), 4200); }
}
export async function saveZone(t, zone) {
  if (zoneOf(t) === zone) return;
  if (zone) zones[t.id] = zone; else delete zones[t.id];
  store.set('niu-board-zones', JSON.stringify(zones));
  await putFront('niu_zones', zones);
}
// The board's zone (#496), "" = the device's
export async function saveViewZone(zone) {
  if (zone && !validZone(zone)) return;
  S.viewZone = zone || '';
  store.set('niu-view-zone', S.viewZone);
  await putFront('niu_view_zone', S.viewZone);
}

export const redAt = date => RED.find(r => { const p = partsIn(date, r.zone), m = p.h * 60 + p.mi; return r.days.includes(p.wd) && m >= r.from && m < r.to; });
// The red parts of one day in a zone, as [from, to) minutes
export function redParts(day, zone) {
  const out = [];
  let start = null;
  for (let m = 0; m <= 1440; m += 15) {
    const on = m < 1440 && redAt(atZone(day.y, day.mo, day.d, 0, m, zone));
    if (on && start === null) start = m;
    if (!on && start !== null) { out.push([start, m]); start = null; }
  }
  return out;
}
export const minText = m => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
export function redText(parts) {
  const p = parts.length > 1 && parts[0][0] === 0 && parts.at(-1)[1] === 1440 ? [[parts.at(-1)[0], parts[0][1]], ...parts.slice(1, -1)] : parts;
  return p.map(([a, b]) => `${minText(a)}–${minText(b)}`).join(', ');
}

export function repeatParts(t, zone = zoneOf(t)) {
  const due = t.due && isRec(t) ? partsIn(new Date(t.due), zone) : null;
  const base = { time: due ? `${pad(due.h)}:${pad(due.mi)}` : '09:00', weekday: due ? due.wd : 1, day: due ? Math.min(due.d, 28) : 1, fromDone: t.mode === 2 };
  if (t.mode === 1) return { ...base, unit: 'month', x: 1 };
  const [unit, size] = [...UNITS].reverse().find(([, s]) => t.every && t.every % s === 0) || ['days', DAY];
  return { ...base, unit, x: t.every ? t.every / size : 1 };
}

export function repeatText(t) {
  const r = repeatParts(t);
  if (r.unit === 'month') return `Every month on day ${r.day}`;
  const one = { minutes: 'minute', hours: 'hour', days: 'day', weeks: 'week' }[r.unit];
  return `Every ${r.x === 1 ? one : `${r.x} ${r.unit}`}${r.fromDone ? ' after done' : ''}`;
}

// #631: the watcher starts a repeating card once per date, and the date moves on only when the card is marked done.
// A run that ends in To-Do leaves it on a used date, so back in Recurrent/Planned it would wait forever: the next
// date after now (whole repeats on, the same wall time in its zone), or null when its date is still ahead.
export function nextDue(t, now = Date.now(), zone = zoneOf(t)) {
  if (!t.due || !isRec(t) || Date.parse(t.due) > now) return null;
  const at = new Date(t.due), p = partsIn(at, zone), wall = t.mode === 1 || t.every % DAY === 0;
  const step = t.mode === 1 ? 0 : t.every * 1000;
  let i = step ? Math.max(1, Math.floor((now - at) / step)) : 1;
  for (; i < 1e6; i++) {
    const n = t.mode === 1 ? atZone(p.y, p.mo + i, p.d, p.h, p.mi, zone)
      : wall ? atZone(p.y, p.mo, p.d + i * t.every / DAY, p.h, p.mi, zone) : new Date(at.getTime() + i * step);
    if (n > now) return n;
  }
  return null;
}

// The first due time: the next one from now that fits the choice, in the zone
export function firstDue(unit, x, time, weekday, day, zone) {
  const now = new Date(), [h, m] = time.split(':').map(Number), p = partsIn(now, zone);
  if (unit === 'minutes' || unit === 'hours') return new Date(now.getTime() + x * (unit === 'minutes' ? MIN : HOUR) * 1000);
  const at = (add, mo = p.mo, d = p.d) => atZone(p.y, mo, d + add, h, m, zone);
  if (unit === 'days') return at(0) > now ? at(0) : at(1);
  if (unit === 'weeks') { const add = (weekday - p.wd + 7) % 7; return at(add) > now ? at(add) : at(add + 7); }
  return at(0, p.mo, day) > now ? at(0, p.mo, day) : at(0, p.mo + 1, day);
}

// Claude's recurring tasks run by themselves, and each run uses AI tokens: say so for short repeats
export function tokenOk(every, mode, assigned = true) {
  if (!assigned || mode === 1 || !every || every >= HOUR) return true;
  const runs = Math.round(DAY / every);
  return confirm(`Claude will run this every ${every < HOUR ? `${every / MIN} minutes` : `${every / HOUR} hours`}, about ${runs} times a day. Each run uses AI tokens. Save it?`);
}
