// A fake Vikunja and a fake of our own server routes (/status, /history/move...), held in memory.
// Nothing leaves the test browser: every request of the page is answered here (tests/run.js routes them).
// Add a task or an endpoint here when a new test needs it; an unknown address is listed in `unknown` and fails the run.

const H = 3600e3;
const PROJECTS = [
  { id: 13, title: 'Board', hex_color: '56b4e9', view: 50, done: 66, def: 60,
    cols: [[60, 'To-Do'], [61, 'Claude_Plan'], [62, 'Claude_Do'], [63, 'Doing'], [64, 'Recurrent/Planned'], [65, 'Claude_Done'], [66, 'Done']] },
  { id: 5, title: 'Lab', hex_color: '6c8cff', view: 51, done: 71, def: 70, cols: [[70, 'To-Do'], [71, 'Done']] },
];
const LABELS = [{ id: 1, title: 'Needs' }, { id: 2, title: 'Mine' }, { id: 3, title: 'App' }, { id: 4, title: 'Board' }];
const BOSS = { id: 1, username: 'boss', name: 'Boss' }, CLAUDE = { id: 2, username: 'claude', name: 'Claude' };
const att = (id, name, mime) => ({ id, task_id: 101, file: { id, name, mime, size: 2000 }, created_by: BOSS });

// The description lines the board must keep: ▶ Suggest, ⏳ After, ⏭ Then, 📦 Archive (last)
const DESC101 = '<p>Hello <strong>bold</strong> and <a href="https://example.com/x">a link</a></p><ul><li>one</li><li>two</li></ul>'
  + '<p>▶ Suggest: Do</p><p>⏳ After: #102</p><p>⏭ Then: Claude_Do</p><p>📦 Archive: notes.txt [15]</p>';

function fresh(board) {   // board: the board's own address (#710: ours or the public copy's)
  const now = Date.now(), iso = ms => new Date(ms).toISOString();
  const task = (id, p, bucket, title, more = {}) => ({
    id, project_id: p, bucket_id: bucket, title, description: '', done: false, done_at: '0001-01-01T00:00:00Z', priority: 0,
    labels: [], assignees: [], due_date: '0001-01-01T00:00:00Z', repeat_after: 0, repeat_mode: 0, attachments: [],
    created: iso(now - 48 * H), updated: iso(now - H), created_by: BOSS, ...more,
  });
  const tasks = [
    task(101, 13, 60, 'Fix the login', { description: DESC101, labels: [LABELS[3]], priority: 3,
      attachments: [att(11, 'report.pdf', 'application/pdf'), att(12, 'report (1).pdf', 'application/pdf'), att(13, 'shot.png', 'image/png'), att(14, 'shot.png', 'image/png'), att(15, 'notes.txt', 'text/plain')] }),
    task(102, 13, 61, 'Write the plan', { assignees: [CLAUDE] }),
    task(103, 13, 65, 'Done note card', { assignees: [CLAUDE] }),
    task(104, 13, 64, 'Daily check', { repeat_after: 86400, due_date: '2026-03-28T08:00:00Z', description: '<p>Every day</p>' }),
    task(105, 5, 70, 'Lab task'),
    task(106, 13, 66, 'Old finished', { done: true, done_at: iso(now - 24 * H) }),
    // the "Your turn" queue (#447): a card Claude waits on (Needs), and the Boss's own one (Mine)
    task(107, 13, 60, 'My own errand', { labels: [LABELS[1]], assignees: [BOSS], updated: iso(now - 6 * H) }),
    task(108, 13, 60, 'Pick a name', { labels: [LABELS[0], LABELS[3]], assignees: [BOSS] }),
    // #449: 25 more Done cards (only the newest 20 load), the oldest one a task inside #101
    ...Array.from({ length: 25 }, (_, i) => task(301 + i, 13, 66, i === 24 ? 'F#101 Old part' : `Done ${i + 1}`, { done: true, done_at: iso(now - (30 + i) * H) })),
  ];
  const comments = {
    101: [{ id: 501, comment: `<p>Please look at <a href="${board}/#102">#102</a></p>`, author: BOSS, created: iso(now - 3 * H), updated: iso(now - 3 * H) }],
    103: [
      { id: 502, comment: '<p>✅ Changed: the old note</p><p>➡ Next: old advice</p>', author: CLAUDE, created: iso(now - 5 * H), updated: iso(now - 5 * H) },
      { id: 503, comment: '<p>✅ Changed: the button works</p><p>👀 Check: press it</p>', author: CLAUDE, created: iso(now - 4 * H), updated: iso(now - 4 * H) },
      { id: 504, comment: '<p>Thanks</p>', author: BOSS, created: iso(now - 3 * H), updated: iso(now - 3 * H) },
      { id: 505, comment: '<p>➡ Next: ship it</p>', author: CLAUDE, created: iso(now - 2 * H), updated: iso(now - 2 * H) },
    ],
    102: [{ id: 506, comment: '<p>A question about the plan</p>', author: CLAUDE, created: iso(now - 2 * H), updated: iso(now - 2 * H) }],
    108: [{ id: 507, comment: '<p>Two names: Niu or Kanbo.</p><p>▶ Suggest: Plan</p><p>Your step: pick one of the names</p>', author: CLAUDE, created: iso(now - 2 * H), updated: iso(now - 2 * H) }],
    // #453: a long thread to scroll in (ids below seq, like Vikunja's growing ids)
    104: Array.from({ length: 25 }, (_, i) => ({ id: 520 + i, comment: `<p>Note ${i + 1}</p>${'<p>A line of the long thread to read through.</p>'.repeat(6)}`, author: BOSS, created: iso(now - (30 - i) * H), updated: iso(now - (30 - i) * H) })),
  };
  // unread: Claude's comment on 102 (a New card in the queue)
  const notifications = [{ id: 901, name: 'task.comment', read_at: '0001-01-01T00:00:00Z', notification: { task: { id: 102 }, comment: { id: 506 }, doer: CLAUDE } }];
  return { tasks, comments, notifications, seq: 600, moves: [], history: [], posts: [], reads: [], unknown: [], calls: [], newCols: {} };
}

// Answers one request; gives { status, json } or null for "not ours" (static files)
function answer(s, method, url, body) {
  // the demo (#710, site/demo) brings its own projects, labels and user in s; the tests use the ones above
  const PROJ = s.projects || PROJECTS, LBL = s.labels || LABELS, ME = s.me || BOSS;
  const u = new URL(url), path = u.pathname, q = u.searchParams;
  const ok = json => ({ status: 200, json });
  const byTask = id => s.tasks.find(t => t.id === id);
  const nowIso = () => new Date().toISOString();
  let m;
  // #327: s.down = Vikunja is down behind Caddy (503); s.version = what web/version.json says (none = 404)
  if (s.down && path.startsWith('/api/v1/')) return { status: 503, json: { message: 'down' } };
  if (path === '/version.json') return s.version ? ok({ v: s.version }) : { status: 404, json: { message: 'not here' } };
  if (!path.startsWith('/api/v1/')) {
    // our own server routes: the history of moves is recorded, the rest are "not here" like on Vikunja's address (/board/)
    if (path === '/history/move' && method === 'POST') { s.history.push(body); return ok({ ok: true }); }
    // #666: error reports from the device, kept in s.errlog
    if (path === '/log/error' && method === 'POST') { (s.errlog ||= []).push(body); return ok({ ok: true }); }
    if (path === '/status') return ok({ tasks: s.live || [], queue: s.queue || [], silence: s.silence || [] });
    // #581: the project folders' .md files (s.docs = {folder: {name: text}}); no s.docs = the route is not there (404)
    if (path.startsWith('/docs/') && !s.docs) return { status: 404, json: { message: 'not here' } };
    if (path.startsWith('/docs/') && (m = path.match(/^\/docs\/(\w+)(?:\/([\w.-]+))?$/)) && s.docs[m[1]]) {
      if (!m[2]) return ok({ files: Object.keys(s.docs[m[1]]) });
      const h = t => `h${t.length}`;   // stands in for the file's sha256
      if (method === 'PUT') {
        if (body.base && body.base !== h(s.docs[m[1]][m[2]])) return { status: 409, json: { message: 'the file changed after you opened it' } };
        s.docs[m[1]][m[2]] = body.text; s.docSaves = (s.docSaves || 0) + 1; return ok({ ok: true, hash: h(body.text) });
      }
      return ok({ text: s.docs[m[1]][m[2]], hash: h(s.docs[m[1]][m[2]]) });
    }
    // #483 (Server #485): the Boss's queue controls; s.queue holds the rows, s.queueOff = not live (404)
    if (path === '/advisor' && s.advisor) return ok(s.advisor);
    // #457 (Server #497): s.sessions = the /sessions answer (running rows with their card, recent closed ones)
    if (path === '/sessions' && s.sessions) return ok(s.sessions);
    if ((m = path.match(/^\/session\/([\w-]+)$/)) && s.sessions) return ok({ state: 'working', screen: `screen of ${m[1]}`, at: nowIso() });
    if (path === '/queue' && s.queueOff) return { status: 404, json: { message: 'not here' } };
    if (path === '/queue' && method === 'POST' && s.queue) {
      s.posts.push({ path, body });
      const row = s.queue.find(x => x.task === body.task);
      if (!row) return { status: 409, json: { message: `#${body.task} is not in Claude's queue` } };
      if (body.do === 'later' && !body.until) return { status: 400, json: { message: 'later needs until' } };
      Object.assign(row, { pending: true }, body.do === 'first' ? { state: 'next', pos: 1 } : body.do === 'now' ? { state: 'working', pos: 0 }
        : { state: 'waiting', held: true, ...(body.until ? { until: body.until } : {}) });
      return ok({ ok: true, queue: s.queue });
    }
    // #501 (Server #502): s.summary = the draft /ai/summarize answers; without it the route is "not here"
    if (path === '/ai/summarize' && method === 'POST' && s.summary) { s.posts.push({ path, body }); return ok({ text: s.summary }); }
    if (/^\/(advisor|sessions|session|settings|push|history|answer|ai|archive)\b/.test(path)) return { status: 404, json: { message: 'not here' } };
    return null;
  }
  const api = path.slice('/api/v1'.length);
  if (api === '/user' && method === 'GET') return ok({ ...ME, settings: { frontend_settings: s.front || { niu_zones: { 104: 'Europe/Warsaw' } } } });
  if (api === '/user/settings/general' && method === 'POST') { s.front = body.frontend_settings; return ok({}); }   // task zones, the board's zone (#496)
  if (api === '/users') return ok([CLAUDE]);
  if (api === '/labels') return ok(LBL);
  if (api === '/notifications') return ok(s.notifications);
  if ((m = api.match(/^\/notifications\/(\d+)$/)) && method === 'POST') { s.reads.push({ id: +m[1], read: body.read }); const n = s.notifications.find(x => x.id === +m[1]); if (n) n.read_at = body.read ? nowIso() : '0001-01-01T00:00:00Z'; return ok({}); }
  // labels and assignees, as → Plan / → Do change them
  if ((m = api.match(/^\/tasks\/(\d+)\/(labels|assignees)(?:\/(\d+))?$/))) {
    const t = byTask(+m[1]), key = m[2], all = key === 'labels' ? LBL : [ME, CLAUDE];
    if (method === 'PUT') { t[key] = [...t[key], all.find(x => x.id === (body.label_id ?? body.user_id))]; return ok({}); }
    if (method === 'DELETE') { t[key] = t[key].filter(x => x.id !== +m[3]); return ok({}); }
  }
  if (api === '/projects' && method === 'GET') {
    return ok(PROJ.map(p => ({ id: p.id, title: p.title, hex_color: p.hex_color, is_archived: false,
      views: [{ id: p.view, view_kind: 'kanban', done_bucket_id: p.done, default_bucket_id: p.def }] })));
  }
  // Vikunja's kanban: per_page counts per column, the filter applies inside each column, count = the column's matches
  if ((m = api.match(/^\/projects\/(\d+)\/views\/(\d+)\/tasks$/)) && method === 'GET') {
    const p = PROJ.find(x => x.id === +m[1]), f = (q.get('filter') || '').replace(/\s/g, '');
    const per = +q.get('per_page') || 50, page = +q.get('page') || 1;
    s.calls.push(path + u.search);
    const cols = [...p.cols.map(([id, title], i) => ({ id, title, position: i })), ...(s.newCols[p.id] || [])].sort((a, b) => a.position - b.position);
    return ok(cols.map(({ id, title, position }) => {
      const all = s.tasks.filter(t => t.bucket_id === id && (f === 'done=false' ? !t.done : f === 'done=true' ? t.done : true));
      return { id, title, position, limit: 0, count: all.length, tasks: all.slice((page - 1) * per, page * per) };
    }));
  }
  // a new column (#710: the public copy makes the missing Claude columns at start)
  if ((m = api.match(/^\/projects\/(\d+)\/views\/(\d+)\/buckets$/)) && method === 'PUT') {
    const c = { id: ++s.seq, title: body.title, position: body.position };
    (s.newCols[+m[1]] ||= []).push(c);
    return ok(c);
  }
  // /tasks with the filters the board uses (#449): a project's Done by done time, Done tasks with F# in the title
  if (api === '/tasks' && method === 'GET' && q.get('filter')) {
    const f = q.get('filter'), per = +q.get('per_page') || 50, page = +q.get('page') || 1;
    let list = s.tasks.filter(t => /done = true/.test(f) ? t.done : true);
    if ((m = f.match(/project = (\d+)/))) list = list.filter(t => t.project_id === +m[1]);
    if ((m = f.match(/title like (\S+)/))) list = list.filter(t => t.title.includes(m[1]));
    if (q.get('sort_by') === 'done_at') list = [...list].sort((a, b) => b.done_at.localeCompare(a.done_at));
    s.calls.push(path + u.search);
    return { status: 200, json: list.slice((page - 1) * per, page * per), headers: { 'x-pagination-total-pages': String(Math.ceil(list.length / per)) } };
  }
  if ((m = api.match(/^\/projects\/(\d+)\/views\/(\d+)\/buckets\/(\d+)\/tasks$/)) && method === 'POST') {
    const t = byTask(body.task_id), p = PROJ.find(x => x.id === +m[1]);
    t.bucket_id = +m[3];
    t.done = t.bucket_id === p.done;
    t.updated = nowIso();
    s.moves.push({ task: t.id, bucket: t.bucket_id });
    return ok({ task_id: t.id, bucket_id: t.bucket_id });
  }
  if ((m = api.match(/^\/projects\/(\d+)\/tasks$/)) && method === 'PUT') {
    const p = PROJ.find(x => x.id === +m[1]);
    const t = { ...s.tasks[0], id: ++s.seq, project_id: p.id, bucket_id: p.def, title: body.title, description: '', labels: [], attachments: [], priority: 0, created: nowIso(), updated: nowIso() };
    s.tasks.push(t);
    return ok(t);
  }
  // #579: a Markdown attachment to read, and the upload that saves a new version of it
  if ((m = api.match(/^\/tasks\/(\d+)\/attachments\/(\d+)$/)) && method === 'GET' && +m[2] >= 16) return { status: 200, raw: s.md || '# Plan\n\nSome **bold** text\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<script>window.pwned = 1</script>\n', type: 'text/markdown' };
  if ((m = api.match(/^\/tasks\/(\d+)\/attachments$/)) && method === 'PUT' && s.failUpload) return { status: 500, json: { message: 'disk full' } };
  if ((m = api.match(/^\/tasks\/(\d+)\/attachments\/(\d+)$/)) && method === 'DELETE') { s.deletedAtt = (s.deletedAtt || 0) + 1; return ok({ message: 'ok' }); }
  if ((m = api.match(/^\/tasks\/(\d+)\/attachments$/)) && method === 'PUT') { const a = att(17, 'plan.md', 'text/markdown'); byTask(+m[1]).attachments.push(a); s.uploads = (s.uploads || 0) + 1; return ok({ success: [a], errors: null }); }
  if ((m = api.match(/^\/tasks\/(\d+)\/comments$/))) {
    const id = +m[1];
    if (method === 'GET') return ok((+q.get('page') || 1) > 1 ? [] : s.comments[id] || []);
    if (method === 'PUT') {
      const c = { id: ++s.seq, comment: body.comment, author: ME, created: nowIso(), updated: nowIso() };
      (s.comments[id] ||= []).push(c);
      byTask(id).updated = nowIso();
      return ok(c);
    }
  }
  if ((m = api.match(/^\/tasks\/(\d+)\/comments\/(\d+)$/))) {
    const list = s.comments[+m[1]] || [], c = list.find(x => x.id === +m[2]);
    if (!c) return { status: 404, json: { message: 'no such comment' } };
    if (method === 'DELETE') { list.splice(list.indexOf(c), 1); byTask(+m[1]).updated = nowIso(); return ok({ message: 'deleted' }); }
    if (method === 'POST') { c.comment = body.comment; c.updated = nowIso(); byTask(+m[1]).updated = nowIso(); return ok(c); }
  }
  if ((m = api.match(/^\/tasks\/(\d+)$/))) {
    const t = byTask(+m[1]);
    if (!t) return { status: 404, json: { message: 'no such task' } };
    if (method === 'GET') return ok(t);
    if (method === 'POST') {
      s.posts.push({ id: t.id, ...body });
      const was = t.due_date;
      Object.assign(t, body, { id: t.id, updated: nowIso() });
      // Vikunja: done on a repeating task moves the due date on by repeat_after, keeps it open and puts it in the
      // project's default column (#730)
      if (body.done && t.repeat_after > 0 && !was.startsWith('0001')) {
        t.due_date = new Date(Date.parse(was) + t.repeat_after * 1000).toISOString().replace('.000', '');
        t.done = false;
        t.bucket_id = PROJ.find(x => x.id === t.project_id).def;
      }
      return ok(t);
    }
  }
  s.unknown.push(`${method} ${path}`);
  return { status: 404, json: { message: 'the fake API has no ' + path } };
}

// node (the tests) or the browser (the live demo on the website, site/demo/config.js)
if (typeof module === 'object') module.exports = { fresh, answer, DESC101 };
else globalThis.NiuFake = { answer, BOSS, CLAUDE, LABELS };
