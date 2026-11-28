// A project's own .md files (#581): long-press (or right-click) a project button in the top bar for a list of that
// project's files (CLAUDE.md first); one file opens at once. ⋯ settings: this project's CLAUDE.md and the global one.
// Files come from the Server's /docs route (the board's own address, the Boss only); a 404 hides every entry. They open in
// the markdown window (mdview.js `docopen`), Save writes the file and commits it.
import { DOC_DIRS } from './config.js';
import { ACTIONS, ALL, esc, REWRITE, S } from './state.js';
import { srv } from './api.js';
import { toast } from './render.js';

let off = !REWRITE;
const lists = {};   // folder -> file names, kept for the session

export async function docFiles(dir) {
  if (off) return null;
  if (lists[dir]) return lists[dir];
  const r = await srv(`/docs/${dir}`);
  if (r?.status === 404) { off = true; return null; }
  if (!r?.ok) throw new Error(r ? `the server answered ${r.status}` : 'no connection');
  const files = (await r.json()).files || [];
  return (lists[dir] = files.sort((a, b) => (b === 'CLAUDE.md') - (a === 'CLAUDE.md') || a.localeCompare(b)));
}

const attrs = (dir, name, project) => `data-act="docopen" data-dir="${esc(dir)}" data-name="${esc(name)}" data-project="${project || 0}"`;

export function docsMenuHtml() {
  if (off) return '';
  const p = S.project !== ALL && DOC_DIRS[S.project];
  return (p ? `<button ${attrs(p, 'CLAUDE.md', S.project)} title="The notes Claude reads in this project; view, edit, save">CLAUDE.md of this project</button>` : '')
    + `<button ${attrs('global', 'CLAUDE.md', 0)} title="The rules for every project">Global CLAUDE.md</button>`;
}

let pop = null;
const closePop = () => { pop?.remove(); pop = null; };
async function pick(project, x, y) {
  const dir = DOC_DIRS[project];
  if (!dir || off) return;
  let files;
  try { files = await docFiles(dir); } catch (e) { return toast(`Files not listed: ${e.message}`); }
  if (!files?.length) return;
  if (files.length === 1) return ACTIONS.docopen(0, { dataset: { dir, name: files[0], project } });
  closePop();
  pop = document.createElement('div');
  pop.className = 'menu docmenu';
  pop.style.left = `${Math.max(8, Math.min(x, innerWidth - 220))}px`;
  pop.style.top = `${Math.max(8, Math.min(y, innerHeight - 40 - files.length * 40))}px`;
  pop.innerHTML = `<h4>${esc(dir)}</h4>` + files.map(n => `<button ${attrs(dir, n, project)}>${esc(n)}</button>`).join('');
  document.body.append(pop);
}

// 0.5 s hold on a project button; the click that follows the hold must not switch the project
let hold = null, held = false;
const PROJ = '#projects [data-act="project"]';
document.addEventListener('pointerdown', e => {
  const b = e.target.closest?.(PROJ);
  if (!b || +b.dataset.id === ALL || !DOC_DIRS[+b.dataset.id] || e.button) return;
  held = false;
  const at = { x: e.clientX, y: e.clientY, id: +b.dataset.id };
  clearTimeout(hold);
  hold = setTimeout(() => { hold = null; held = true; pick(at.id, at.x, b.getBoundingClientRect().bottom + 4); }, 500);
});
document.addEventListener('pointermove', e => { if (hold && !e.target.closest?.(PROJ)) { clearTimeout(hold); hold = null; } });
for (const ev of ['pointerup', 'pointercancel']) document.addEventListener(ev, () => { clearTimeout(hold); hold = null; });
document.addEventListener('click', e => {
  if (held && e.target.closest?.(PROJ)) { held = false; e.stopPropagation(); e.preventDefault(); return; }
  if (pop && !e.target.closest('.docmenu')) closePop();
  else if (pop && e.target.closest('.docmenu [data-act]')) setTimeout(closePop, 0);
}, true);
document.addEventListener('contextmenu', e => {   // the phone's long-press, and the mouse's right button
  const b = e.target.closest?.(PROJ);
  if (!b || !DOC_DIRS[+b.dataset.id] || off) return;
  e.preventDefault();
  if (!held) pick(+b.dataset.id, e.clientX, b.getBoundingClientRect().bottom + 4);
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closePop(); });
