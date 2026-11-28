// The Boss's hand on Claude's queue (#483, Server #485): Now / First / Later / Stop on a queued Doing card, overview
// and task window. POST /queue {task, do: "now"|"first"|"later"|"stop", until?} (the Boss only, like /advisor/model):
// 200 {ok, queue: rows as in /status, the card "pending" until the robot applies it within a minute}; 400/409
// {message} = shown, buttons kept; 404 = not live here: the buttons hide. Shown only to the Boss (advOk).
// Since Server #607 (Board #599): Later moves the card to Recurrent/Planned with that time, Stop to the Boss's To-Do.
import { ACTIONS, esc } from './state.js';
import { srv } from './api.js';
import { render, toast } from './render.js';
import { advOk } from './advisor.js';
import { queued, setQueue } from './live.js';

let qOff = false;        // /queue answered 404 on this page
let laterOpen = 0;       // the card whose Later times are shown

// the Later choices, in the device's own time: in 1 hour, tonight 20:00 (until 19:00), tomorrow 08:00
export function laterTimes(now = new Date()) {
  const at = (days, h) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(h, 0, 0, 0); return d; };
  return [['1h', 'In 1 h', new Date(+now + 3600e3)], ...(now.getHours() < 19 ? [['20', 'Tonight 20:00', at(0, 20)]] : []), ['t8', 'Tomorrow 08:00', at(1, 8)]];
}

export function qCtl(t) {
  const q = queued(t);
  if (!q || !advOk || qOff) return '';
  const b = (to, label, title, on = false) => `<button data-act="qdo" data-id="${t.id}" data-to="${to}" title="${esc(title)}"${on ? ' aria-pressed="true"' : ''}>${label}</button>`;
  const btns = [];
  if (q.state !== 'working') btns.push(b('now', '▶ Now', 'Start this card now, beside the working cards (one is paused only when the server is full)'));
  if (q.state === 'waiting' || (q.state === 'next' && q.pos > 1)) btns.push(b('first', '↑ First', 'Next in line, without stopping a working card'));
  btns.push(`<button data-act="qlater" data-id="${t.id}" aria-expanded="${laterOpen === t.id}" title="Moves it to Recurrent/Planned until a time, then back in the queue first"${q.held && q.until ? ' aria-pressed="true"' : ''}>Later ▾</button>`);
  btns.push(b('stop', '■ Stop', 'Stop: back to your To-Do, assigned to you', q.held && !q.until));
  const later = laterOpen !== t.id ? '' : `<div class="qlater">${laterTimes().map(([k, label, d]) =>
    `<button data-act="qdo" data-id="${t.id}" data-to="later" data-in="${k}" title="${esc(d.toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}">${label}</button>`).join('')}
    <input type="datetime-local" class="qwhen" id="qwhen-${t.id}" aria-label="Later: a time you pick"><button data-act="qdo" data-id="${t.id}" data-to="later" data-in="pick">Set</button></div>`;
  return `<div class="qctl"><span class="seg">${btns.join('')}</span>${later}</div>`;
}

Object.assign(ACTIONS, {
  qlater(id) { laterOpen = laterOpen === id ? 0 : id; render(); },
  async qdo(id, el) {
    const what = el.dataset.to, body = { task: id, do: what };
    if (what === 'later') {
      const pick = el.dataset.in === 'pick' ? new Date(document.getElementById(`qwhen-${id}`)?.value || NaN)
        : laterTimes().find(x => x[0] === el.dataset.in)?.[2];
      if (!pick || isNaN(pick) || pick <= Date.now()) return toast('Pick a time later than now');
      body.until = pick.toISOString();
    }
    el.disabled = true;
    const r = await srv('/queue', { body });
    const d = await r?.json().catch(() => null);
    el.disabled = false;
    if (r?.status === 404) { qOff = true; render(); return toast('The queue controls are not live here'); }
    if (!r?.ok || !Array.isArray(d?.queue)) return toast(d?.message || (r?.status === 401 ? 'Only the Boss can change the queue' : 'The queue could not be changed'));
    laterOpen = 0;
    setQueue(d.queue);
    toast({ now: `#${id} starts now`, first: `#${id} is next`, later: `#${id} waits in Recurrent/Planned until ${new Date(body.until || 0).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`, stop: `#${id} back in your To-Do` }[what]);
  },
});
