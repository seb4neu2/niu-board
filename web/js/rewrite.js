// Shorten and Polish (#70): the server's rewrite route. Each press costs a little money.
import { $, ACTIONS, byId, esc, rewriting } from './state.js';
import { srv } from './api.js';
import { saveFields } from './data.js';
import { toast } from './render.js';
import { drafts } from './comments.js';

// Each press costs a little money.
async function rewrite(kind, text) {
  const r = await srv('/ai/rewrite', { body: { kind, text } });
  if (!r) throw new Error('no connection');
  const data = await r.json().catch(() => null);
  if (r.ok && data?.text?.trim()) return data.text.trim();
  throw new Error({ 401: 'only the Boss can use this', 413: 'the text is over 5000 characters', 429: 'the monthly AI limit is reached' }[r.status] || data?.message || `the service answered ${r.status}`);
}

// Shorten (#70) and Shorten + Polish (#118): the short title on the card, the full text in the
// description, polished in parallel for the twin; a failed polish keeps the raw text.
async function shortenTitle(id, t, polish) {
  const title = t.title, description = t.desc === '<p></p>' ? '' : t.desc;
  setRewriting('shorten', id, true);
  toast(polish ? 'Shortening and polishing' : 'Shortening the title');
  try {
    const [short, polished] = await Promise.all([rewrite('title', title), polish ? rewrite('comment', title).catch(() => null) : null]);
    const full = polished || title;
    const msg = polish ? (polished ? 'Title shortened, text polished' : 'Title shortened, not polished') : 'Title shortened';
    if (byId(id)?.title !== title) toast('The title changed meanwhile, nothing done');
    else if (short.length >= title.length) toast('The title stays, nothing shorter came back');
    else await saveFields(t, { title: short, description: `<p>${esc(full).replace(/\n/g, '<br>')}</p>${description}` }, msg, () => saveFields(t, { title, description }, 'Undone'));
  } catch (e) { toast(`Not shortened: ${e.message}`); }
  setRewriting('shorten', id, false);
}

async function polishField(id, act, field, kind) {
  const el = $(field), text = el?.value.trim();
  if (!text) return toast('Write something first');
  setRewriting(act, id, true);
  try {
    const polished = await rewrite(kind, text);
    const now = $(field);
    if (!now || now.value.trim() !== text) toast('You kept typing, the text stays as it is');
    else if (now.dataset.rich) {
      const was = now.innerHTML, rich = !!now.querySelector('ul, ol, table, pre, a, b, strong, h1, h2, h3, h4, img');
      now.innerHTML = polished.split(/\n{2,}/).map(p => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`).join('');
      toast(rich ? 'Polished as plain text: Undo brings the formatting back' : 'Polished, check it and save', () => { const x = $(field); if (x) x.innerHTML = was; });
    } else {
      now.value = polished;
      toast('Polished, check it and save', () => { const x = $(field); if (x) x.value = text; });
    }
  } catch (e) { toast(`Not polished: ${e.message}`); }
  setRewriting(act, id, false);
}

function setRewriting(act, id, on) {
  rewriting[on ? 'add' : 'delete'](`${act}-${id}`);
  const sel = `[data-act="${act}"][data-id="${id}"]`;
  document.querySelectorAll(sel).forEach(b => { b.disabled = on; });
}

Object.assign(ACTIONS, {
  shorten(id, _, t) { return shortenTitle(id, t, true); },
  // In the edit form (#162): the same rewrite service, into the field; nothing is saved until Save
  poltitle(id) { polishField(id, 'poltitle', 'edit-title', 'title'); },
  poldesc(id) { polishField(id, 'poldesc', 'edit-desc', 'comment'); },
  async polish(id) {
    const text = (drafts[id] || '').trim();
    if (!text) return toast('Write your comment first');
    const put = value => {
      drafts[id] = value;
      document.querySelectorAll(`[data-draft="${id}"]`).forEach(x => { x.value = value; });
    };
    setRewriting('polish', id, true);
    try {
      const polished = await rewrite('comment', text);
      if ((drafts[id] || '').trim() !== text) toast('You kept typing, the draft stays as it is');
      else {
        put(polished);
        toast('Polished, check it and send', () => put(text));
      }
    } catch (e) { toast(`Not polished: ${e.message}`); }
    setRewriting('polish', id, false);
  },
});
