// GitHub's writing syntax on top of marked's GFM, for the Markdown window (#587): alerts (> [!NOTE]), footnotes ([^1]),
// :emoji: names, colour swatches (`#f08c1c`), heading anchors and #N task links. mdDecor runs on mdSafe's output, so all
// it adds is our own markup. Anchors are data-slug, never id: a file's headings must not clash with the page's own ids.

// The footnote definitions ("[^x]: text", indented lines go on) are cut out before marked, outside code fences
export function footSplit(text) {
  const body = [], notes = [];
  let fence = null, cur = null;
  for (const line of String(text ?? '').split('\n')) {
    const f = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (f && (!fence || f[1][0] === fence[0] && f[1].length >= fence.length)) fence = fence ? null : f[1];
    const d = !fence && !f && line.match(/^\s{0,3}\[\^([^\]\s]+)\]:\s?(.*)$/);
    if (d) { cur = [d[1], d[2]]; notes.push(cur); continue; }
    if (cur && /^(\s{2,}|\t)\S/.test(line)) { cur[1] += '\n' + line.trim(); continue; }
    cur = null;
    body.push(line);
  }
  return { body: body.join('\n'), notes };
}

// GitHub's anchor for a heading: lower case, punctuation dropped, spaces to dashes; a second one gets -1, -2...
export const slugOf = (text, seen = new Map()) => {
  const base = String(text).trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
  const n = seen.get(base) || 0;
  seen.set(base, n + 1);
  return n ? `${base}-${n}` : base;
};

export const EMOJI = {
  '+1': '👍', thumbsup: '👍', '-1': '👎', thumbsdown: '👎', smile: '😄', smiley: '😃', grinning: '😀', laughing: '😆', joy: '😂',
  wink: '😉', blush: '😊', heart_eyes: '😍', thinking: '🤔', neutral_face: '😐', confused: '😕', cry: '😢', sob: '😭', angry: '😠',
  scream: '😱', sunglasses: '😎', sweat_smile: '😅', upside_down_face: '🙃', roll_eyes: '🙄', clap: '👏', pray: '🙏', wave: '👋',
  ok_hand: '👌', muscle: '💪', raised_hands: '🙌', point_right: '👉', point_up: '☝️', eyes: '👀', heart: '❤️', broken_heart: '💔',
  fire: '🔥', star: '⭐', sparkles: '✨', zap: '⚡', boom: '💥', tada: '🎉', rocket: '🚀', warning: '⚠️', x: '❌', heavy_check_mark: '✔️',
  white_check_mark: '✅', check: '✔️', question: '❓', exclamation: '❗', bulb: '💡', memo: '📝', pencil: '📝', pushpin: '📌',
  calendar: '📅', clock: '🕒', hourglass: '⏳', lock: '🔒', key: '🔑', bell: '🔔', bug: '🐛', wrench: '🔧', hammer: '🔨', gear: '⚙️',
  package: '📦', link: '🔗', chart_with_upwards_trend: '📈', chart_with_downwards_trend: '📉', moneybag: '💰', dollar: '💵',
  coffee: '☕', beer: '🍺', pizza: '🍕', sun: '☀️', sunny: '☀️', cloud: '☁️', umbrella: '☔', snowflake: '❄️', earth_asia: '🌏',
  house: '🏠', car: '🚗', airplane: '✈️', phone: '📱', computer: '💻', email: '📧', book: '📖', bookmark: '🔖', mag: '🔍',
  construction: '🚧', stop_sign: '🛑', no_entry: '⛔', recycle: '♻️', robot: '🤖', ghost: '👻', skull: '💀', poop: '💩', '100': '💯',
  arrow_right: '➡️', arrow_left: '⬅️', arrow_up: '⬆️', arrow_down: '⬇️', red_circle: '🔴', green_circle: '🟢', orange_circle: '🟠',
};

const ALERTS = { NOTE: 'Note', TIP: 'Tip', IMPORTANT: 'Important', WARNING: 'Warning', CAUTION: 'Caution' };
const COLOR = /^(#[0-9a-f]{6}|#[0-9a-f]{3}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|hsl\(\s*\d{1,3}\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%\s*\))$/i;
// in plain text: :emoji:, [^footnote], and #N (after a space, bracket or line start, as Vikunja links it)
const TEXT = /:([a-z0-9_+-]+):|\[\^([^\]\s]+)\]|(^|[\s(])#(\d+)\b/gi;

// html = mdSafe(marked(body)); notes = [[label, safe html]] from footSplit, each rendered the same way
export function mdDecor(html, notes = []) {
  const doc = new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html'), root = doc.body.firstChild;
  const mk = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  // > [!NOTE] on the quote's first line: a box with its title
  for (const q of root.querySelectorAll('blockquote')) {
    const p = q.firstElementChild, m = p?.tagName === 'P' && p.firstChild?.nodeType === 3 && p.firstChild.data.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(\n|$)/i);
    if (!m) continue;
    const kind = m[1].toUpperCase();
    p.firstChild.data = p.firstChild.data.slice(m[0].length);
    if (p.firstChild.data === '' && p.childNodes[1]?.tagName === 'BR') p.childNodes[1].remove();
    if (!p.textContent.trim() && !p.querySelector('*')) p.remove();
    q.className = `mdalert mdalert-${kind.toLowerCase()}`;
    q.prepend(mk('p', 'mdalert-t', ALERTS[kind]));
  }
  // a task list (☑/☐ from mdSafe's checkboxes) has no bullets, as on GitHub
  for (const li of root.querySelectorAll('li')) if (/^\s*[☑☐]/.test(li.textContent) && li.parentElement.tagName === 'UL') li.parentElement.className = 'mdtasks';
  const seen = new Map();
  for (const h of root.querySelectorAll('h1, h2, h3, h4, h5, h6')) h.dataset.slug = slugOf(h.textContent, seen);
  // `#f08c1c` gets a swatch in front (the colour is checked, so the style is safe)
  for (const c of root.querySelectorAll('code')) {
    if (c.parentElement.tagName === 'PRE' || !COLOR.test(c.textContent.trim())) continue;
    const s = mk('span', 'mdswatch'); s.style.background = c.textContent.trim();
    c.prepend(s);
  }
  const labels = new Map(notes.map(([k, v]) => [k.toLowerCase(), v])), used = [];
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => n.parentElement.closest('code, pre, a') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  const texts = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n);
  for (const n of texts) {
    const parts = [];
    let last = 0, hit = false;
    for (const m of n.data.matchAll(TEXT)) {
      let put = null, from = m.index;
      if (m[1] && EMOJI[m[1].toLowerCase()]) put = EMOJI[m[1].toLowerCase()];
      else if (m[2] && labels.has(m[2].toLowerCase())) {
        const k = m[2].toLowerCase();
        if (!used.includes(k)) used.push(k);
        const sup = mk('sup', 'mdfnref'), a = mk('a', null, String(used.indexOf(k) + 1));
        a.setAttribute('href', `#fn-${k}`); sup.dataset.slug = `fnref-${k}`; sup.append(a);
        put = sup;
      } else if (m[4]) {
        from += m[3].length;
        put = mk('a', 'mdtask', `#${m[4]}`); put.setAttribute('href', `#${m[4]}`);
      }
      if (put === null) continue;
      hit = true;
      parts.push(n.data.slice(last, from), put);
      last = m.index + m[0].length;
    }
    if (hit) n.replaceWith(...parts, n.data.slice(last));
  }
  if (used.length) {   // the notes that were used, in the order first used, each with a way back
    const sec = mk('section', 'mdfn'), ol = mk('ol');
    sec.append(mk('hr'), ol);
    for (const k of used) {
      const li = mk('li'), back = mk('a', 'mdfnback', '↩');
      li.dataset.slug = `fn-${k}`;
      li.innerHTML = labels.get(k);
      back.setAttribute('href', `#fnref-${k}`); back.setAttribute('aria-label', 'Back to the text');
      (li.lastElementChild?.tagName === 'P' ? li.lastElementChild : li).append(' ', back);
      ol.append(li);
    }
    root.append(sec);
  }
  return root.innerHTML;
}
