// What every module shares (#445): the state several of them change (S), the fixed names, and the small lookups
// on a task or a project. It imports only config.js, so it is always ready before the module that needs it.
import { BOARD_URL, CLAUDE_ID, VIKUNJA } from './config.js';

// What more than one module changes. An import can be read but never assigned (the browser throws), so a `let`
// that another module must set lives here, as S.name; what one module changes alone stays that module's own `let`.
// Markdown file windows (#579, mdview.js): their ids start here; the windows' own data is in fileWins
export const FILE_BASE = 10000000;
export const fileWins = {};
export const S = {
  token: null, me: null, claude: { id: CLAUDE_ID },   // the login key, the Boss, Claude
  projects: [], tasks: [], labels: [], notes: [],   // what load() read
  project: null, openId: null, menuOpen: false, editing: false, editFrom: null, confirmDelete: false, confirmArchive: false, listKey: null,   // the project shown, the focused task and its open menus
  picker: null, highlight: null, lastUndo: null,
  sumOff: false,   // #501: the server has no /ai/summarize (404), the Summarize press hides
  look: 'dark',
  viewZone: '',   // the zone the board shows times in (#496); '' = this device's (time.js)
  doneStale: false,   // a write may have touched Done: read it again (#449)
  lastLoadAt: Date.now(),
  swallowClick: false,   // a drag just ended: its click is not a press
  dock: [], wins: [], tabMenu: null,   // open windows and the bottom bar (windows.js)
  advDraft: '',   // the Advisor: its question box, the task it followed last
  advLastF: null,
  offline: 0, snapAt: 0, snapStart: false,
  version: '',   // web/'s commit this page started with (offline.js), for the error reports (#666, errors.js)   // #327: offline since (the copy's time), last copy kept, started from the copy
};

export const API = '/api/v1';
// a link to a task, on the board (/#12) or in Vikunja (/tasks/12)
export const TASK_LINK = new RegExp(`^(?:${[BOARD_URL, VIKUNJA].map(u => u.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|')})/(?:tasks/|#)(\\d+)/?$`, 'i');
// Columns say whose turn it is, labels the topic (#158): To-Do (the Boss's: label Needs = Claude waits
// for him, Mine = his own), Claude_Plan, Claude_Do, Doing, Claude_Done, Done.
export const PLAN_COL = 'Claude_Plan', DO_COL = 'Claude_Do', REVIEW_COL = 'Claude_Done';
export const NEEDS_LABEL = 'Needs', MINE_LABEL = 'Mine', APP_LABEL = 'App';
// Priority (#443): one scale everywhere, the one vk and the Advisor use (1 to 5); 0 = not set.
// Later is the board's own: Vikunja stores the number but has no name for it.
export const LATER = -1;
export const PRIO_NAMES = { [LATER]: 'Later', 0: 'Not set', 1: 'Low', 2: 'Medium', 3: 'High', 4: 'Urgent', 5: 'Do now' };
export const ICON_MIN = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3.5 12.5h9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>', ICON_MAX = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3 3h10v10H3z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>', ICON_HALF = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M8 3h5v10H8zM3 3h10v10H3z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
export const CHEV = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 6l4.5 4.5L12.5 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
export const COMMENT_PAGE = 50, COMMENT_WORKERS = 6;
export const HOLD_MS = 350;
// Project colors (#90): easy to tell apart on dark gray and with color blindness (after Okabe-Ito).
// No orange, green or red, which mean highlight, good and bad. A project without one of these gets
// the least used one, saved in Vikunja, so it is the same everywhere; others are replaced.
export const PALETTE = ['56b4e9', '6c8cff', 'b07cff', 'e879b9', 'f0d04a', '3cc7c2', 'c9a27a', '9aa7b8'];
// The Shorten and Polish buttons (#70): the rewrite service has a route only on the board's own
// address, not on Vikunja's address (/board/), so the buttons stay away there.
export const REWRITE = !location.pathname.startsWith('/board');
export const TITLE_MAX = 50;
// Attachments wait in pending[task] as a list until Send (#95); the clipboard button needs a browser that can read pictures there
export const CLIPBOARD = !!navigator.clipboard?.read;
export const KEEP_TAGS = new Set(['P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'CODE', 'PRE', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'H4', 'BLOCKQUOTE', 'A', 'IMG', 'SPAN', 'DIV', 'HR',
  'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD']);
// tags dropped by clean() that stood as their own block: a space keeps the words around them apart (#263)
export const BLOCK_TAGS = new Set(['SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'ASIDE', 'NAV', 'MAIN', 'FIGURE', 'FIGCAPTION', 'DL', 'DT', 'DD', 'H5', 'H6', 'CAPTION', 'DETAILS', 'SUMMARY', 'ADDRESS', 'CENTER']);
export const wide = () => matchMedia('(min-width: 761px)').matches;
export const expanded = new Set(), pending = {}, images = {}, rewriting = new Set(), coloring = new Set();

export const $ = id => document.getElementById(id);
export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// A card title (#337): words wrap whole, so a very long one (a link, a file name) gets break points after / . _ -
// and every 20 letters, and can't run out of the card
export const brk = s => String(s ?? '').split(/(\s+)/).map(w => w.length < 20 ? esc(w) : w.split(/(?<=[\/._-])|(?<=^(?:.{20})+)/).map(esc).join('<wbr>')).join('');
export const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
export const byId = id => S.tasks.find(t => t.id === id);
export const projectOf = t => S.projects.find(p => p.id === t.p);
// All (#169): one board of every project's tasks, NotBrokeLabStrategy left out; columns joined by name
export const ALL = -1, ALL_COLS = ['To-Do', 'Claude_Plan', 'Claude_Do', 'Doing', 'Claude_Done', 'Done', 'Other'];
const allBoard = () => ({ id: ALL, title: 'All', all: true, doneBucket: -106, buckets: ALL_COLS.map((title, i) => ({ id: -101 - i, title })) });
export const current = () => S.project === ALL ? (S.projects.length ? allBoard() : undefined) : S.projects.find(p => p.id === S.project);
export const allTitle = t => {
  if (t.bucket === projectOf(t)?.doneBucket) return 'Done';
  const title = bucketTitle(t);
  const name = title;
  return ALL_COLS.includes(name) && name !== 'Done' ? name : 'Other';
};
export const colIdOf = t => S.project === ALL ? -101 - ALL_COLS.indexOf(allTitle(t)) : t.bucket;
export const bucketTitle = t => projectOf(t)?.buckets.find(b => b.id === t.bucket)?.title;
export const isDone = t => t.done || t.bucket === projectOf(t)?.doneBucket;
export const isRec = t => t.every > 0 || t.mode === 1;
export const isLate = t => t.due !== null && Date.parse(t.due) < Date.now();
export const labelId = title => S.labels.find(l => l.title === title)?.id;
export const hasLabel = (t, title) => t.labels.includes(labelId(title));
export const dayDiff = d => Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
// A time in the board's zone (#496): comments, Status, Created, the queue and the Advisor
export const stamp = s => new Date(s).toLocaleString('en-GB', { timeZone: S.viewZone || undefined, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const unread = t => S.notes.filter(n => n.task === t.id);
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// Who created a task (#168): the Boss (orange) or Claude (silver); anyone else gets no mark
export const byClass = t => t.by === S.me?.id ? ' byme' : t.by === S.claude.id ? ' byclaude' : '';
export const colorOf = p => PALETTE.includes(p?.color) ? `#${p.color}` : 'transparent';
// The later of the task's last change and its newest comment: a comment does not always touch the task
// #449: worked out once per task until its time or comments change (a redraw asks for it many times per card)
const actMemo = new WeakMap();
function lastComment(t) {
  let m = actMemo.get(t);
  if (!m || m.updated !== t.updated || m.comments !== t.comments) {
    let at = 0, last = null;
    for (const c of t.comments || []) { const ms = Date.parse(c.created) || 0; if (ms >= at) { at = ms; last = c; } }
    actMemo.set(t, m = { updated: t.updated, comments: t.comments, at, last, act: Math.max(Date.parse(t.updated) || 0, at) });
  }
  return m;
}
export const activity = t => lastComment(t).act;
// Last comment time (#413): up to 15 min "x minutes ago", then hh:mm, with the date when not today
const lastCommentAt = t => lastComment(t).at;
const HM = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
const DATE_F = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }), DATE_FY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
function commentWhen(ms) {
  const m = Math.floor((Date.now() - ms) / 6e4);
  if (m < 1) return 'just now';
  if (m <= 15) return m === 1 ? '1 minute ago' : `${m} minutes ago`;
  const d = new Date(ms), n = new Date();
  const hm = HM.format(d);
  if (d.toDateString() === n.toDateString()) return hm;
  return `${(d.getFullYear() !== n.getFullYear() ? DATE_FY : DATE_F).format(d)} ${hm}`;
}
// The emoji is orange when the newest comment is the Boss's, white when Claude's (or anyone else's)
export const commentBit = t => { const ms = lastCommentAt(t); if (!ms) return ''; const c = lastComment(t).last; const mine = c?.author?.id === S.me?.id; return `<span class="cm-t" title="Newest comment: ${mine ? 'you' : 'not you'}"><svg class="cm-i${mine ? ' cm-me' : ''}" width="16" height="16" aria-hidden="true"><use href="#${mine ? 'cm-me' : 'cm-cl'}"/></svg>${commentWhen(ms)}</span>`; };
export const ago = ms => {
  const m = Math.max(0, Math.round((Date.now() - ms) / 6e4));
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
// Every button: data-act="name" calls ACTIONS.name(id, element, task, event); each module adds its own.
export const ACTIONS = {};
