#!/usr/bin/env node
// All board tests: `node tests/run.js` (the pre-commit hook runs it; a failure stops the commit).
// web/ is served to a headless Chromium at https://board.test/ with a fake API (tests/fake.js): no network,
// no real Vikunja, no token. 1) unit.js: the pure functions; 2) a flow on a desktop and a phone screen:
// open the board, open a task, edit it, comment, move the card, mark a repeating task done over the clock change.
// Tested in a simulated browser only, not on a real phone. --show: keep screenshots in tests/out/.
const path = require('path'), fs = require('fs');
const { fresh, answer } = require('./fake');
const unit = require('./unit');

const WEB = path.resolve(process.env.BOARD_WEB || path.join(__dirname, '..', 'web'));   // BOARD_WEB=dir: test a copy
const SHOW = process.argv.includes('--show'), OUT = path.join(__dirname, 'out');
const PW = [process.env.PLAYWRIGHT, path.join(process.env.HOME, '.local/share/mcp/node_modules/playwright'), 'playwright'].filter(Boolean);
const { chromium } = require(PW.find(p => { try { require.resolve(p); return true; } catch { return false; } }) || 'playwright');
const ORIGIN = 'https://board.test';
// the board's own address from js/config.js: ours, or this page's (the public copy, #710)
const BOARD = /BOARD_URL = '([^']+)'/.exec(fs.readFileSync(path.join(WEB, 'js', 'config.js'), 'utf8'))?.[1] || ORIGIN;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
// a key that is good for a day, so the board never tries to renew it
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const TOKEN = `${b64({ alg: 'none' })}.${b64({ iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 86400 })}.x`;

// web/ is browser modules (#445): the tests reach every export, and the fields of S (state.js), by their bare names
const MODULES = fs.readdirSync(path.join(WEB, 'js')).filter(f => f.endsWith('.js'));
const globals = page => page.evaluate(async files => {
  const put = (k, d) => { try { Object.defineProperty(window, k, { configurable: true, ...d }); } catch {} };
  for (const f of files) { const m = await import(`/js/${f}`); for (const k of Object.keys(m)) put(k, { get: () => m[k] }); }
  const { S } = await import('/js/state.js');
  for (const k of Object.keys(S)) put(k, { get: () => S[k], set: v => { S[k] = v; } });
}, MODULES);

let fails = 0, count = 0;
const ok = (cond, name, extra = '') => { count++; if (!cond) { fails++; console.log(`✘ ${name} ${extra}`); } else if (process.env.VERBOSE) console.log(`✔ ${name}`); };

async function newPage(browser, viewport) {
  const ctx = await browser.newContext({ viewport, hasTouch: viewport.width < 600, serviceWorkers: 'block', timezoneId: 'Asia/Ho_Chi_Minh', locale: 'en-GB' });
  const s = fresh(BOARD), errors = [];
  await ctx.addInitScript(([t, p]) => { localStorage.setItem('token', t); localStorage.setItem('niu-board-project', p); }, [TOKEN, '13']);
  await ctx.route('**/*', async route => {
    const r = route.request(), u = new URL(r.url());
    if (u.origin !== ORIGIN) return route.abort();   // nothing leaves the test
    if (s.dropUpload > 0 && r.method() === 'PUT' && /\/attachments$/.test(u.pathname)) { s.dropUpload--; return route.abort(); }   // #626: a dropped connection
    let body;
    try { body = r.postData() ? JSON.parse(r.postData()) : undefined; } catch { body = undefined; }
    const a = answer(s, r.method(), r.url(), body);
    if (a) return route.fulfill({ status: a.status, contentType: a.type || 'application/json', headers: a.headers, body: a.raw ?? JSON.stringify(a.json) });
    const file = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
    if (file.startsWith(WEB) && fs.existsSync(file)) return route.fulfill({ path: file, contentType: TYPES[path.extname(file)] || 'application/octet-stream' });
    s.unknown.push(`${r.method()} ${u.pathname}`);
    return route.fulfill({ status: 404, body: '' });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });   // a module that does not parse or link is only a console error
  await page.goto(ORIGIN + '/');
  // a module that fails to load (a missing export, a name used before its line ran) leaves the page empty: say why
  await page.waitForSelector('.card', { timeout: 15000 }).catch(e => { throw new Error(`the board did not start: ${errors.join(' | ') || e.message}`); });
  await globals(page);
  return { ctx, page, s, errors };
}

async function flow(browser, name, viewport) {
  const { ctx, page, s, errors } = await newPage(browser, viewport);
  const shot = async n => { if (SHOW) await page.screenshot({ path: path.join(OUT, `${name}-${n}.png`) }); };
  const t = (n, extra) => `[${name}] ${n}`;
  const settle = () => page.waitForFunction(() => !pendingWrites, null, { timeout: 5000 });
  // #625: a press on any button while typing keeps the field focused (the phone keyboard stays, the button stays put)
  const keeps = sel => page.evaluate(sel => { const f = document.activeElement, e = new MouseEvent('mousedown', { bubbles: true, cancelable: true }); document.querySelector(sel).dispatchEvent(e); return e.defaultPrevented && document.activeElement === f && f !== document.body; }, sel);
  const press = sel => name === 'phone' ? page.locator(sel).tap() : page.locator(sel).click();   // the phone page has touch: a real tap

  ok(await page.locator('.card').count() === 26, t('board: the six open Board cards and the newest 20 Done'), String(await page.locator('.card').count()));
  // #716: with every chip shown and two-digit counts, none spills over its own border (it did on the phone)
  const spill = await page.evaluate(() => {
    const box = document.getElementById('dots'), q = box.querySelector('.qchip b'), was = q.textContent;
    q.textContent = '23';
    const more = ['due|<b>8</b>Due', 'rec|<b>1</b>↻', 'work|<b>1</b>Claude'].map(x => {
      const [cls, html] = x.split('|'), el = Object.assign(document.createElement('button'), { className: `dot ${cls}`, innerHTML: html });
      return box.appendChild(el);
    });
    const out = [...box.children].filter(d => d.scrollWidth > d.clientWidth).map(d => d.textContent);
    const wide = document.documentElement.scrollWidth > innerWidth;
    more.forEach(el => el.remove()); q.textContent = was;
    return { out, wide };
  });
  ok(!spill.out.length && !spill.wide, t('top bar: every chip holds its text'), JSON.stringify(spill));
  // #449: Done loads only its newest 20 (by done time) and is not read again while nothing changed
  if (name === 'desktop') {
    const doneCol = page.locator('section.column[data-col="66"]');
    ok(await doneCol.locator('h2 span').innerText() === '26', t('done: the count is Vikunja\'s, not the loaded 20'), await doneCol.locator('h2 span').innerText());
    ok(await doneCol.locator('.card[data-card="106"]').count() === 1 && await doneCol.locator('.card[data-card="324"]').count() === 0, t('done: the newest 20 by done time'));
    ok(await page.locator('.card[data-card="101"] .kidn').innerText() === '☑ 1/1', t('done: an old Done task inside #101 still counts'));
    const before = s.calls.length;
    await page.evaluate(() => load());
    ok(s.calls.slice(before).length > 0 && s.calls.slice(before).every(c => !c.startsWith('/api/v1/tasks')), t('done: an idle refresh reads only the open cards'), s.calls.slice(before).join(' '));
    await doneCol.locator('[data-act="olderdone"]').dispatchEvent('click');   // Done starts folded
    await page.waitForFunction(() => document.querySelectorAll('section.column[data-col="66"] .card').length === 26);
    ok(await doneCol.locator('[data-act="olderdone"]').count() === 0, t('done: Show older brings all 26'));
    await page.evaluate(() => { doneOpen.clear(); renderBoard(); });
    // a redraw leaves an unchanged card alone and redraws a changed one
    const r = await page.evaluate(() => {
      const a = document.querySelector('.card[data-card="102"]'), b = document.querySelector('.card[data-card="107"]');
      a.dataset.probe = b.dataset.probe = '1';
      byId(107).title = 'Changed title';
      render();
      const c = document.querySelector('.card[data-card="107"]');
      return { same: document.querySelector('.card[data-card="102"]').dataset.probe === '1', changed: /Changed title/.test(c.textContent) };
    });
    ok(r.same && r.changed, t('redraw: an unchanged card is skipped, a changed one redrawn'), JSON.stringify(r));
    await page.evaluate(() => { byId(107).title = 'My own errand'; render(); });
  }
  ok(await page.locator('.card[data-card="105"]').count() === 0, t('board: another project\'s card not shown'));
  // #445: the style sheet is two files (css/), the script is modules (js/)
  const css = await page.evaluate(() => ({ sheets: [...document.styleSheets].map(x => x.cssRules.length), bg: getComputedStyle(document.body).backgroundColor, font: getComputedStyle(document.body).fontFamily }));
  ok(css.sheets.length === 2 && css.sheets.every(n => n > 50) && css.bg === 'rgb(25, 26, 28)' && /Lato/.test(css.font), t('style: both style sheets are loaded'), JSON.stringify(css));
  await shot('board');

  // open a task
  await page.locator('.card[data-card="101"] .card-title').first().click({ position: { x: 60, y: 8 } });
  const win = page.locator('#win-101');
  await win.waitFor();
  const desc = await win.locator('.desc').first().innerHTML();
  ok(/<strong>bold<\/strong>/.test(desc) && !/Suggest|Then:|After:|Archive:/.test(desc), t('task: description shown without its ⏭ ⏳ ▶ 📦 lines'), desc);
  await win.locator('.p-body .comment, .p-body .c').first().waitFor({ timeout: 5000 }).catch(() => {});
  ok(await win.locator('a[href="#102"]').count() >= 1, t('task: the comment\'s task link is a board link'));
  await shot('task');

  // edit the description through the menu
  await win.locator('[data-act="togglemenu"]').click();
  await win.locator('.menu [data-act="edit"]').click();
  const box = page.locator('#edit-desc');
  await box.waitFor();
  await box.locator('li').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' plus');
  await page.evaluate(() => render());   // a redraw while typing must not wipe the box
  await page.locator('#edit-title').click();
  await page.keyboard.press('End');
  ok(await keeps('#win-101 form.edit button[type=submit]'), t('save: a press keeps focus in the title (#625)'));
  await press('#win-101 form.edit button[type=submit]');
  await settle();
  const d = s.tasks.find(x => x.id === 101).description;
  ok(/<li>one plus<\/li>/.test(d) && /<strong>bold<\/strong>/.test(d) && /<a href="https:\/\/example.com\/x">a link<\/a>/.test(d), t('edit: text saved with its formatting'), d);
  ok(/<p>▶ Suggest: Do<\/p><p>⏳ After: #102<\/p><p>⏭ Then: Claude_Do<\/p><p>📦 Archive: [^<]*\[15\]<\/p>$/.test(d), t('edit: ▶ ⏳ ⏭ 📦 lines kept, in order, archive last'), d);

  // comment
  const cbox = page.locator('#panel-text-101');
  await cbox.click();
  await page.keyboard.type('A test comment');
  ok(await page.evaluate(() => { const b = document.querySelector('#win-101 form[data-compose] button.send'); const e = new MouseEvent('mousedown', { bubbles: true, cancelable: true }); b.dispatchEvent(e); return e.defaultPrevented && document.activeElement?.id === 'panel-text-101'; }), t('send: a press keeps focus in the box (#516)'));
  await page.locator('#win-101 form[data-compose] button.send').click();
  await settle();
  const sent = (s.comments[101] || []).at(-1)?.comment || '';
  ok(sent === '<p>A test comment</p>', t('comment: sent to the API'), sent);
  ok(await win.getByText('A test comment').count() >= 1, t('comment: shown in the task'));

  // links in typed text, edit and delete of an own comment, a draft that survives a reload (#448)
  await cbox.click();
  await page.keyboard.type('see #102 and https://example.com/x.');
  await page.locator('#win-101 form[data-compose] button.send').click();
  await settle();
  const linked = (s.comments[101] || []).at(-1)?.comment || '';
  ok(linked === `<p>see <a href="${BOARD}/#102">#102</a> and <a href="https://example.com/x">https://example.com/x</a>.</p>`, t('links: #102 and the address sent as links'), linked);
  const lc = win.locator('.comment.mine').last();
  ok(await lc.locator('a[href="#102"]').count() === 1 && await lc.locator('a[href="https://example.com/x"]').count() === 1, t('links: shown as links in the comment'));
  // #625: a link, Attach file and a picture keep the keyboard too; another field, a <select> and an empty spot don't
  await cbox.click();
  ok(await keeps('#win-101 .comment.mine:last-of-type a[href="#102"], #win-101 a[href="#102"]') && await keeps('#win-101 form[data-compose] label.attach'), t('tap: a link and Attach file keep focus in the box (#625)'));
  ok(await page.evaluate(() => { const box = document.querySelector('#panel-text-101'), f = document.createElement('input'), sel = document.createElement('select'), lab = document.createElement('label');
    lab.appendChild(document.createElement('input')); const r = [keepsFocus(f, box), keepsFocus(sel, box), keepsFocus(lab, box), keepsFocus(box.closest('.panel'), box), keepsFocus(document.createElement('button'), document.body)]; return r.every(x => !x); }),
    t('tap: another field, a list, a field\'s label, an empty spot, or no typing: focus moves as usual'));
  await page.evaluate(() => document.activeElement.blur());
  ok(await win.locator('.comment:not(.mine) [data-act="cedit"]').count() === 0, t('edit: no Edit on another author\'s comment'));
  await lc.locator('[data-act="cedit"]').click();
  await win.locator('.cedit').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' EDITED');
  await win.locator('[data-act="csave"]').click();
  await settle();
  ok(/ EDITED/.test((s.comments[101] || []).at(-1)?.comment || '') && await win.locator('.comment.mine').last().innerText().then(x => x.includes('EDITED')), t('edit: own comment saved and shown'), (s.comments[101] || []).at(-1)?.comment);
  const nBefore = (s.comments[101] || []).length;
  page.once('dialog', d => d.accept());
  await win.locator('.comment.mine').last().locator('[data-act="cdel"]').click();
  await settle();
  ok((s.comments[101] || []).length === nBefore - 1 && !(s.comments[101] || []).some(c => /EDITED/.test(c.comment)), t('delete: own comment removed'));
  // #450: a stream event for a comment re-reads that one task (no kanban call), a move re-reads the board
  if (name === 'desktop') {
    const kan = () => s.calls.filter(c => /\/views\/\d+\/tasks/.test(c)).length, k0 = kan();
    (s.comments[101] ||= []).push({ id: 9001, comment: '<p>Live from the stream</p>', author: { id: 1, username: 'claude', name: 'Claude' }, created: new Date().toISOString(), updated: new Date().toISOString() });
    s.tasks.find(x => x.id === 101).updated = new Date(Date.now() + 1000).toISOString();
    await page.evaluate(() => streamEvent('data: {"task": 101, "kind": "comment", "at": "x"}'));
    await win.getByText('Live from the stream').waitFor({ timeout: 5000 }).catch(() => {});
    ok(await win.getByText('Live from the stream').count() >= 1, t('live: a stream event shows the new comment'));
    ok(kan() === k0, t('live: a comment event re-reads only the task, not the board'), `${k0} -> ${kan()}`);
    await page.evaluate(() => streamEvent('data: {"task": 101, "kind": "move", "at": "x"}'));
    await page.waitForTimeout(900);
    ok(kan() > k0, t('live: a move event re-reads the board'));
    s.comments[101] = s.comments[101].filter(c => c.id !== 9001);
  }
  // #501: the newest "Summary:" comment folds the older ones into the archive line; Show/Hide; the Summarize press
  if (name === 'desktop') {
    const at = n => new Date(Date.now() - n * 60000).toISOString(), by = { id: 1, username: 'claude', name: 'Claude' }, kept = s.comments[101] || [];
    ok(await win.locator('.archline [data-act="summarize"]').count() === 1 && await win.locator('.archline .hot').count() === 0, t('summary: Summarize is there on a short card with no summary, not orange'));
    s.comments[101] = [1, 2, 3].map(i => ({ id: 9100 + i, comment: `<p>Old talk ${i}</p>`, author: by, created: at(60 - i), updated: at(60 - i) }))
      .concat([{ id: 9110, comment: '<p><b>Summary:</b> the plan now</p>', author: by, created: at(10), updated: at(10) }, { id: 9111, comment: '<p>After the cut</p>', author: by, created: at(5), updated: at(5) }]);
    s.tasks.find(x => x.id === 101).updated = new Date(Date.now() + 2000).toISOString();
    await page.evaluate(() => streamEvent('data: {"task": 101, "kind": "comment", "at": "x"}'));
    await win.getByText('After the cut').waitFor({ timeout: 5000 }).catch(() => {});
    ok(await win.locator('.archline').innerText().then(x => x.includes('3 older comments')) && await win.getByText('Old talk 1').count() === 0, t('summary: older comments folded into the archive line'));
    await win.locator('[data-act="cutshow"]').click();
    ok(await win.locator('.comment.arch').count() === 3 && await win.getByText('Old talk 1').count() === 1, t('summary: Show puts the archive back, grayed'));
    await win.locator('[data-act="cutshow"]').click();
    ok(await win.getByText('Old talk 1').count() === 0, t('summary: Hide folds it again'));
    s.summary = `<p>New plan</p><table><tr><th>Done</th></tr><tr><td><a href="${BOARD}/#102">#102</a></td></tr></table><svg></svg>`;
    await win.locator('[data-act="summarize"]').click();
    await win.locator('.sumdraft').waitFor({ timeout: 5000 }).catch(() => {});
    ok(await win.locator('.sumdraft table').count() === 1 && await win.locator('.sumdraft svg').count() === 0, t('summary: the draft keeps tables, drops what the filter does not allow'));
    await win.locator('[data-act="sumpost"]').click();
    await settle();
    const posted = s.comments[101].at(-1)?.comment || '';
    ok(/^<p><b>Summary:<\/b><\/p><p>New plan/.test(posted), t('summary: Post sends it with "Summary:" first'), posted);
    ok(await win.locator('.archline').innerText().then(x => x.includes('5 older comments')) && await win.getByText('After the cut').count() === 0, t('summary: the new summary is the cut'));
    ok(await page.locator('.stan b').first().innerText().catch(() => 'Status') === 'Status', t('status: the pinned label is English'));
    s.comments[101] = kept;
    s.tasks.find(x => x.id === 101).updated = new Date(Date.now() + 3000).toISOString();
    await page.evaluate(() => streamEvent('data: {"task": 101, "kind": "comment", "at": "x"}'));
    await page.waitForTimeout(500);
  }
  await cbox.click();
  await page.keyboard.type('half typed');
  await page.waitForTimeout(450);
  ok(await page.evaluate(() => JSON.parse(localStorage.getItem('niu_drafts'))[101]) === 'half typed', t('draft: kept on the device while typing'));
  await page.reload();
  await page.waitForSelector('.card');
  await globals(page);
  ok(await page.evaluate(() => drafts[101]) === 'half typed', t('draft: still there after a reload'));
  await page.evaluate(() => { delete drafts[101]; saveDrafts(); });

  // move the card through the column picker
  await win.locator('[data-act="togglepicker"][data-to="column"]').click();
  await win.locator('.picker [data-act="pickcolumn"][data-to="62"]').click();
  await settle();
  ok(s.tasks.find(x => x.id === 101).bucket_id === 62, t('move: card in Claude_Do'), JSON.stringify(s.moves));
  for (let i = 0; i < 40 && !s.history.length; i++) await page.waitForTimeout(50);   // the board does not wait for this post
  ok(s.history.some(h => h.task === 101 && h.to === 'Claude_Do'), t('move: told to the history'), JSON.stringify(s.history));
  await shot('moved');

  // a daily task done over the spring clock change keeps its 09:00 Warsaw
  await page.evaluate(() => recDone(byId(104)));
  await settle();
  const due = s.tasks.find(x => x.id === 104).due_date;
  ok(due === '2026-03-29T07:00:00.000Z' || due === '2026-03-29T07:00:00Z', t('repeat: next due keeps the wall time across the clock change'), due);

  // #576: the Repeat tab has "Then move to", saved as the ⏭ Then: line
  await page.evaluate(() => openTask(104));
  await page.locator('#win-104 [data-act="topen"]').first().click();
  await page.locator('.tpop [data-act="tthen"][data-to="Claude_Do"]').click();
  ok(/Claude does it/.test(await page.locator('.tpop').innerText()), t('then: the picked choice says what it means'));
  await page.locator('.tpop button.send').click();
  await settle();
  const thenDesc = s.tasks.find(x => x.id === 104).description || '';
  ok(/⏭ Then: Claude_Do/.test(thenDesc), t('repeat: Then move to is saved on the Repeat tab'), thenDesc);

  // #676: Start automatically On/Off on the Repeat tab, Off = "· by hand" on the Then line, the column kept
  await page.evaluate(() => openTask(104));
  await page.locator('#win-104 [data-act="topen"]').first().click();
  ok(await page.locator('.tpop [data-act="tauto"][data-to="1"].on').count() === 1, t('auto switch: On by default'));
  await page.locator('.tpop [data-act="tauto"][data-to="0"]').click();
  ok(await page.locator('.tpop .toff').count() === 1, t('auto switch: Off greys out the column'));
  await page.locator('.tpop button.send').click();
  await settle();
  const offDesc = s.tasks.find(x => x.id === 104).description || '';
  ok(/⏭ Then: Claude_Do · by hand/.test(offDesc), t('auto switch: Off saved on the Then line'), offDesc);
  ok(/· by hand/.test(await page.locator('.card[data-card="104"] .meta').first().innerText()), t('auto switch: the card says by hand'));
  await page.locator('#win-104 [data-act="topen"]').first().click();
  ok(await page.locator('.tpop [data-act="tauto"][data-to="0"].on').count() === 1, t('auto switch: Off read back'));
  await page.locator('.tpop [data-act="tauto"][data-to="1"]').click();
  await page.locator('.tpop button.send').click();
  await settle();
  const onDesc = s.tasks.find(x => x.id === 104).description || '';
  ok(/⏭ Then: Claude_Do/.test(onDesc) && !/by hand/.test(onDesc), t('auto switch: On again drops it, keeps the column'), onDesc);

  // #608: "?" in the T popup says what the watcher does for that tab, and links to the toolbox
  await page.evaluate(() => openTask(104));
  await page.locator('#win-104 [data-act="topen"]').first().click();
  await page.locator('.tpop [data-act="thelp"]').click();
  const helpTxt = await page.locator('.tpop .thelp').innerText();
  await shot('timehelp');
  ok(/each date/.test(helpTxt) && /vk wait/.test(helpTxt), t('time help: the Repeat tab explains itself'), helpTxt);
  await page.locator('.tpop [data-act="ttab"][data-to="after"]').click();
  ok(/every task it waits for is finished/.test(await page.locator('.tpop .thelp').innerText()), t('time help: follows the tab'));
  await page.locator('.tpop [data-act="thelp"]').click();
  ok(await page.locator('.tpop .thelp').count() === 0, t('time help: ? hides it again'));
  await page.locator('.tpop [data-act="tclose"]').first().click({ force: true }).catch(() => page.evaluate(() => ACTIONS.tclose()));

  // #619: After tab = one Wait for list, a Then choice once it has one, other tasks folded away with their own column
  const keep619 = JSON.parse(JSON.stringify(s.tasks.filter(x => [102, 107, 108].includes(x.id))));
  await page.evaluate(() => openTask(108));
  await page.locator('#win-108 [data-act="topen"]').first().click();
  await page.locator('.tpop [data-act="ttab"][data-to="after"]').click();
  ok(await page.locator('.tpop [data-act="tthen"]').count() === 0 && await page.locator('.tpop #t-addstart').count() === 0, t('after: only the Wait for list at first'));
  await page.locator('.tpop #t-addafter').fill('107');
  await page.locator('.tpop #t-addafter').dispatchEvent('change');
  await page.locator('.tpop [data-act="tthen"][data-to="Claude_Plan"]').click();
  await page.locator('.tpop [data-act="tmore"]').click();
  await page.locator('.tpop #t-addstart').fill('102');
  await page.locator('.tpop #t-addstart').dispatchEvent('change');
  await page.locator('.tpop [data-sthen="102"]').selectOption('Claude_Do');
  await shot('aftertab');
  await page.locator('.tpop button.send').click();
  await settle();
  const d108 = s.tasks.find(x => x.id === 108).description || '', d102 = s.tasks.find(x => x.id === 102).description || '';
  ok(/⏳ After: #107/.test(d108) && /⏭ Then: Claude_Plan/.test(d108), t('after: wait and Then saved'), d108);
  ok(/⏳ After: #108/.test(d102) && /⏭ Then: Claude_Do/.test(d102), t('after: a task starting after it gets its own column'), d102);
  for (const k of keep619) Object.assign(s.tasks.find(x => x.id === k.id), k);
  await page.evaluate(async () => { ACTIONS.close(108); ACTIONS.undock(108); await load(true); });

  // #453: the reading spot is kept when another task comes in front, and given back with a ↓ N new pill
  await page.evaluate(() => openTask(104));
  await page.locator('#win-104 .comment[data-cid="544"]').waitFor();
  const spotNow = () => page.evaluate(() => {
    const b = document.querySelector('#win-104 .p-body'), top = b.getBoundingClientRect().top;
    const c = [...b.querySelectorAll('.comment[data-cid]')].find(x => x.getBoundingClientRect().bottom > top + 1);
    return c ? `${c.dataset.cid}@${Math.round(top - c.getBoundingClientRect().top)}` : '';
  });
  await page.evaluate(() => { const b = document.querySelector('#win-104 .p-body'), c = b.querySelector('[data-cid="530"]'); b.scrollTop += c.getBoundingClientRect().top - b.getBoundingClientRect().top + 20; });
  await page.waitForTimeout(250);
  const before = await spotNow();
  const away = async () => { await page.evaluate(() => openTask(101)); if (name === 'desktop') await page.evaluate(() => ACTIONS.minimize(104)); await page.locator('#win-104').waitFor({ state: 'detached' }); };
  await away();
  await page.evaluate(() => ACTIONS.wtab(104));
  await page.locator('#win-104 .comment[data-cid="544"]').waitFor();
  await page.waitForTimeout(150);
  ok(before === '530@20' && await spotNow() === before, t('spot: back in the task at the same place'), `${before} → ${await spotNow()}`);
  // the Boss's way (#453): another task through search, then close it (× and, on the phone, Back too)
  await page.evaluate(() => ACTIONS.findopen(101));
  await page.locator('#win-101').waitFor();
  await page.evaluate(() => ACTIONS.close(101));
  if (name !== 'desktop') await page.evaluate(() => ACTIONS.wtab(104));   // the phone shows the board, then his tab
  await page.locator('#win-104 .comment[data-cid="544"]').waitFor();
  await page.waitForTimeout(150);
  ok(await spotNow() === before, t('spot: closing the task in front gives the place back'), `${before} → ${await spotNow()}`);
  // #611: a shared picture can start a new task
  await page.evaluate(async () => {
    const c = await caches.open('niu-share');
    await c.put('./share-file/0', new Response(new Blob(['x'], { type: 'image/png' }), { headers: { 'Content-Type': 'image/png', 'X-Name': 'shot.png' } }));
    await takeShare();
  });
  await page.locator('#share-title').waitFor();
  await page.fill('#share-title', 'From a screenshot');
  await page.selectOption('#share-proj', '13');   // #710: the public copy hides no project, so the default may differ
  const before611 = await page.evaluate(() => S.tasks.length);
  await page.click('.sp-new button[type=submit]');
  await page.waitForFunction(n => S.tasks.length > n, before611, { timeout: 10000 });   // a full reload: slow on a busy server
  await page.waitForFunction(() => { const t = S.tasks.find(x => x.title === 'From a screenshot'); return t && (pending[t.id] || []).length; }).catch(() => {});
  const made = await page.evaluate(() => { const t = S.tasks.find(x => x.title === 'From a screenshot'); return { title: t.title, pend: (pending[t.id] || []).length, open: S.openId === t.id }; });
  ok(made.title === 'From a screenshot' && made.pend === 1 && made.open, t('share: Create task makes the task, opens it, picture waits in its comment box'), JSON.stringify(made));
  await page.evaluate(() => ACTIONS.close(S.openId));
  if (name !== 'desktop') await page.evaluate(() => ACTIONS.wtab(104));
  if (name !== 'desktop') {
    await page.evaluate(() => ACTIONS.findopen(101));
    await page.locator('#win-101').waitFor();
    await page.goBack();
    await page.locator('#win-104 .comment[data-cid="544"]').waitFor();
    await page.waitForTimeout(150);
    ok(await spotNow() === before, t('spot: Back gives the place back'), `${before} → ${await spotNow()}`);
  }
  await away();
  (s.comments[104] ||= []).push({ id: ++s.seq, comment: '<p>A new note</p>', author: { id: 2, username: 'claude', name: 'Claude' }, created: new Date().toISOString(), updated: new Date().toISOString() });
  await page.evaluate(() => ACTIONS.wtab(104));
  const pill = page.locator('#win-104 .newpill');
  await pill.waitFor();
  ok((await pill.innerText()).trim() === '↓ 1 new' && await spotNow() === before, t('spot: a new comment shows the pill, the place is kept'), await pill.innerText());
  await shot('spot-pill');
  await pill.click();
  ok(await pill.count() === 0 && await page.evaluate(() => spots[104].seen) === s.seq, t('spot: the pill goes to the new one and goes away'));
  // #612: a list sheet (↻, Recent…) stands above the tab bar, not behind it
  if (name !== 'desktop') {
    await page.evaluate(() => { ACTIONS.minimize(104); ACTIONS.dot({}, { dataset: { id: 'recent' } }); });
    await page.locator('.list button[data-act="jump"]').last().waitFor();
    await page.waitForTimeout(150);
    const gap = await page.evaluate(() => { const l = document.querySelector('.list').getBoundingClientRect(), d = document.querySelector('.dock').getBoundingClientRect(); return d.top - l.bottom; });
    await shot('list-over-dock');
    ok(gap >= -1, t('list sheet: ends above the tab bar'), `gap ${gap}px`);
    await page.evaluate(() => { S.listKey = null; renderOverlay(); ACTIONS.wtab(104); });
  }
  await page.evaluate(() => { ACTIONS.close(104); ACTIONS.undock(104); });
  ok(await page.evaluate(() => !(104 in spots) && !JSON.parse(localStorage.getItem('niu-board-wins')).spots[104]), t('spot: closing the tab forgets it'));

  // #483: the Boss's queue controls on Doing cards (Server #485: POST /queue), shown to the Boss only (advOk)
  if (name === 'desktop') {
    const at = new Date().toISOString(), base = s.tasks.find(x => x.id === 102);
    for (const [id, title] of [[401, 'Queued one'], [402, 'Queued two'], [403, 'Queued three'], [404, 'Second working']]) s.tasks.push({ ...base, id, title, bucket_id: 63 });
    s.queue = [{ task: 101, kind: 'do', state: 'working', pos: 0, since: at, open: true }, { task: 401, kind: 'plan', state: 'next', pos: 1, since: at },
      { task: 404, kind: 'do', state: 'working', pos: 0, since: at, branch: 'card/404', refused: 'rebase conflict in web/js/queue.js' },
      { task: 402, kind: 'do', state: 'next', pos: 2, since: at }, { task: 403, kind: 'do', state: 'waiting', pos: 1, since: at, why: 'a time' }];
    s.advisor = { at, cards: {}, order: [], models: {} };
    await page.evaluate(async () => { for (const id of [101, 104]) { ACTIONS.close(id); ACTIONS.undock(id); } await load(); await advLoad(); setQueue([]); await loadLive(); });
    const card = id => page.locator(`.card[data-card="${id}"]`), btns = async id => (await card(id).locator('.qctl .seg button').allInnerTexts()).join('|');
    await shot('queue-ctl');
    ok(/behind #101/.test(await card(401).locator('.qline').innerText()), t('queue ctl: next 1 says which open conversation holds the slot'), await card(401).locator('.qline').innerText());
    // #599 (Server #618): several working cards per project, each with its branch; the gate's refusal is a red line
    ok(/working.*card\/404/.test(await card(404).locator('.qline.q-working').innerText()) && !/card\//.test(await card(401).locator('.qline').innerText()),
      t('queue: a second working card shows its own branch'), await card(404).locator('.qline.q-working').innerText());
    ok(/Merge refused: rebase conflict in web\/js\/queue\.js/.test(await card(404).locator('.qline.q-refused').innerText()) && await page.locator('.card .q-refused').count() === 1,
      t('queue: the merge gate\'s refusal is a red line on its card only'));
    ok(await btns(401) === '▶ Now|Later ▾|■ Stop' && await btns(402) === '▶ Now|↑ First|Later ▾|■ Stop', t('queue ctl: Now/First/Later/Stop as fits the place'), `${await btns(401)} / ${await btns(402)}`);
    await card(402).locator('[data-to="first"]').click();
    await card(402).locator('.qline').filter({ hasText: 'applying' }).waitFor({ timeout: 3000 }).catch(() => {});
    ok(JSON.stringify(s.posts.at(-1)?.body) === '{"task":402,"do":"first"}' && /applying/.test(await card(402).locator('.qline').innerText()), t('queue ctl: First is sent, the card shows it pending'), JSON.stringify(s.posts.at(-1)));
    await card(403).locator('[data-act="qlater"]').click();
    await shot('queue-later');
    await card(403).locator('.qlater [data-in="t8"]').click();
    await card(403).locator('.qline').filter({ hasText: 'held by you' }).waitFor({ timeout: 3000 }).catch(() => {});
    const later = s.posts.at(-1)?.body;
    ok(later?.do === 'later' && Date.parse(later.until) > Date.now() + 3600e3 && /held by you until/.test(await card(403).locator('.qline').innerText()), t('queue ctl: Later sends a time and shows it'), JSON.stringify(later));
    // #584: Auto's pick is green on its model button, the Boss's own pick stays orange
    s.advisor.models = { 402: { boss: null, auto: 'opus' }, 403: { boss: 'sonnet', auto: 'opus' } };
    await page.evaluate(async () => { await advLoad(); renderBoard(); });
    const mg = id => card(id).locator('.mdl button.sug').allInnerTexts();
    ok(JSON.stringify(await mg(402)) === '["O"]' && await card(402).locator('.mdl [data-to="auto"][aria-pressed="true"]').count() === 1 && (await mg(403)).length === 0,
      t('model: Auto picked O shows green with A pressed; a Boss pick shows no green'), JSON.stringify([await mg(402), await mg(403)]));
    await page.evaluate(() => openTask(401));
    ok(await page.locator('#win-401 .p-top .qctl [data-to="now"]').count() === 1, t('queue ctl: also in the task window'));
    await page.evaluate(() => ACTIONS.close(401));
    s.queue = s.queue.filter(x => x.task !== 401);
    await card(401).locator('[data-to="stop"]').click();
    await page.locator('#toast').filter({ hasText: 'not in Claude' }).waitFor({ timeout: 3000 }).catch(() => {});
    ok(/not in Claude's queue/.test(await page.locator('#toast').innerText()) && await card(401).locator('.qctl').count() === 1, t('queue ctl: a 409 is shown, the buttons stay'));
    s.queueOff = true;
    await card(402).locator('[data-to="now"]').click();
    await page.waitForTimeout(300);
    ok(await page.locator('.qctl').count() === 0, t('queue ctl: hidden once /queue answers 404'));
    s.tasks = s.tasks.filter(x => ![401, 402, 403, 404].includes(x.id)); s.queue = null; s.advisor = null;
    await page.evaluate(async () => { await advLoad(); setQueue([]); await load(); });
  }
  // #702 (Server #701): the silence countdown on a Claude_Done card, counted from until, red under 3 hours
  if (name === 'desktop') {
    const until = h => new Date(Date.now() + h * 3600e3 + 30e3).toISOString(), sil = () => page.locator('.card[data-card="103"] .silence');
    s.silence = [{ task: 103, until: until(53), left: '2 d 5 h', red: false }, { task: 101, until: until(2), left: '2 h 0 min', red: true }];
    await page.evaluate(async () => { setQueue([]); await loadLive(); });
    await sil().waitFor();
    ok(/⏳ 2 d 5 h/.test(await sil().innerText()) && !(await sil().getAttribute('class')).includes('red') && await sil().getAttribute('title') === 'Closes by itself unless you comment',
      t('silence: countdown on the Claude_Done card, gray-orange, with the tooltip'), await sil().innerText());
    ok(await page.locator('.card[data-card="101"] .silence').count() === 0, t('silence: only on a Claude_Done card'));
    s.silence = [{ task: 103, until: until(2), left: '2 h 0 min', red: true }];
    await page.evaluate(async () => { setQueue([]); await loadLive(); });
    await page.waitForTimeout(200);
    await shot('silence');
    ok(/⏳ 2 h 0 min/.test(await sil().innerText()) && (await sil().getAttribute('class')).includes('red'), t('silence: under 3 hours in red'), await sil().innerText());
    s.silence = null;
    await page.evaluate(async () => { setQueue([]); await loadLive(); });
  }

  // #457: ▶ Session lists card conversations on every tab: running ones only (live window), never closed ones (the Boss)
  {
    const ago = new Date(Date.now() - 2 * 3600e3).toISOString();
    s.sessions = { sessions: [{ name: 'board', title: 'Board', projects: [13], state: 'waiting', app: null, card: '101', card_title: 'Running card' },
      { name: 'board-102', title: 'Board', projects: [13], state: 'working', app: 'https://claude.ai/code/session_x2', card: '102', card_title: 'Lane card', branch: 'card/102' },
      { name: 'board-103', title: 'Board', projects: [13], state: 'idle', app: null, card: '103', card_title: 'Third card', branch: 'card/103' }, { name: 'lab', title: 'Lab', projects: [5], state: 'idle', app: null, card: null, card_title: null }],
      recent: [{ card: '102', card_title: 'Closed card', session: 'board', project: 13, app: 'https://claude.ai/code/session_x1', closed_at: ago }] };
    await page.evaluate(async () => { S.project = ALL; render(); await loadSessions(true); });
    const sb = page.locator('#sessb');
    ok(await sb.isVisible() && await sb.evaluate(b => b.classList.contains('wait')), t('sessions: ▶ Session shown on All, orange-red while one waits'));
    await sb.click();
    const menu = page.locator('#addmenu');
    const txt = await menu.innerText();
    ok(/#101 Running card/.test(txt) && !/Closed card|Recent/i.test(txt), t('sessions: the list names the running cards, no closed ones'), txt);
    ok(!/Lab/.test(txt), t('sessions: a session with no card running is not listed'), txt);
    ok(/#102 Lane card/.test(txt) && /#103 Third card/.test(txt) && /card\/102/.test(txt), t('sessions: every card of one project is listed, with its branch (#627)'), txt);
    ok(await menu.locator('.srow').count() === 3 && await menu.locator('.srow').evaluateAll(r => r.every(x => x.querySelectorAll('.sbtn').length === 2)), t('sessions: each row has a Board and a Claude button (#627)'));
    ok(await menu.locator('a.sbtn[href="https://claude.ai/code/session_x2"][target="_blank"]').count() === 1 && await menu.locator('.sbtn.off').count() === 2, t('sessions: Claude opens the link in a new tab, gray with no link (#627)'));
    ok(new Set(await menu.locator('.sopen').evaluateAll(r => r.map(x => x.dataset.id))).size === 3, t('sessions: one window id per card, not per project (#627)'));
    await shot('sessions-menu');
    const wide = await menu.evaluate(m => m.scrollWidth <= m.clientWidth + 1 && m.getBoundingClientRect().right <= innerWidth);
    ok(wide, t('sessions: the list fits the screen'));
    await menu.locator('.sbtn[data-act="restore"]').first().click();
    const win = page.locator('#win--1000101');
    await win.waitFor();
    ok(/#101 Running card/.test(await win.locator('h3').innerText()) && /screen of board/.test(await win.locator('.sscr').innerText()), t('sessions: a running row opens its window, named by the card'), await win.locator('h3').innerText());
    ok(await win.locator(".sscr").evaluate(e => getComputedStyle(e).display) === "block", t("sessions: screen box is a block, not the flex column that squeezed lines together (#518)"));
    // #515: terminal rules become thin lines, runs fold, ⏵ is swapped
    const th = await page.evaluate(() => tidyScreen('hi\n' + '─'.repeat(60) + '\n\n' + '─'.repeat(40) + '\n──── #508 - Server - Is it… —\n❯\n⏵⏵ auto mode\n\n\n'));
    ok(!th.includes('─') && th.split('class="srule').length === 2 && th.includes('srule ttl"><span>#508 - Server - Is it…</span>') && th.includes('›› auto mode') && !th.endsWith('sblank"></div>'), t('sessions: tidyScreen folds rules and blanks, keeps a title, swaps ⏵'), th);
    await page.evaluate(() => { ACTIONS.close(-1000101); ACTIONS.undock(-1000101); S.project = 13; render(); });
    await sb.click();
    ok(/#101 Running card/.test(await menu.innerText()), t('sessions: a project tab shows the same list, no auto-pick'));
    await page.evaluate(() => closeMenus());
    s.sessions = { sessions: [{ name: 'board', title: 'Board', projects: [13], state: 'idle', app: null }] };   // an old server: no card, no recent
    await page.evaluate(() => loadSessions(true));
    await sb.click();
    ok(/^Board$/i.test((await menu.locator('.st').innerText()).trim()) && await menu.locator('#addmenu .sopen[data-id="-13"], .sopen[data-id="-13"]').count() === 1, t('sessions: an old /sessions still lists the project'), JSON.stringify(await menu.innerText()));
    await page.evaluate(() => closeMenus());
    s.sessions = { sessions: [{ name: 'board', title: 'Board', projects: [13], state: 'idle', app: null, card: null, card_title: null }],
      recent: [{ card: '102', card_title: 'Closed card', session: 'board', project: 13, app: null, closed_at: ago }] };
    await page.evaluate(() => loadSessions(true));
    ok(await sb.isHidden(), t('sessions: hidden when nothing runs, even with closed ones'));
    s.sessions = null;
  }

  // #626: a picked file uploads at once with a progress row; a failed one can be retried; × removes it
  {
    s.uploads = 0; s.deletedAtt = 0;
    await page.evaluate(() => { openTask(101); });
    await settle();
    await page.evaluate(() => addPending(101, [{ blob: new Blob(['hello'], { type: 'text/plain' }), name: 'a.txt' }]));
    await page.waitForFunction(() => pending[101]?.[0]?.state === 'done');
    ok(s.uploads === 1 && await page.locator('#win-101 .urow.done .uname', { hasText: 'a.txt' }).count() === 1, t('upload: a picked file goes up at once and shows its row'));
    s.dropUpload = 1; s.uploads = 0;
    await page.evaluate(() => addPending(101, [{ blob: new Blob(['y'], { type: 'text/plain' }), name: 'c.txt' }]));
    await page.waitForFunction(() => pending[101]?.[1]?.state === 'done');
    ok(s.uploads === 1, t('upload: one dropped connection is tried again without Retry'));
    await page.evaluate(() => { pending[101].pop(); });
    s.failUpload = true;
    await page.evaluate(() => addPending(101, [{ blob: new Blob(['x'], { type: 'text/plain' }), name: 'b.txt' }]));
    await page.waitForFunction(() => pending[101]?.[1]?.state === 'fail');
    ok(await page.locator('#win-101 .urow.fail [data-act="uretry"]').count() === 1, t('upload: a refused file shows Retry'));
    s.failUpload = false;
    await page.locator('#win-101 .urow.fail [data-act="uretry"]').click();
    await page.waitForFunction(() => pending[101]?.[1]?.state === 'done');
    await page.locator('#win-101 .urow .unattach').first().click();
    await settle();
    ok(await page.evaluate(() => pending[101].length) === 1 && s.deletedAtt === 1, t('upload: × drops the row and deletes the loose attachment'));
    await page.evaluate(() => { for (const f of pending[101] || []) f.removed = true; delete pending[101]; });
    const t101 = s.tasks.find(x => x.id === 101);
    t101.attachments = t101.attachments.filter(a => a.id !== 17);
    await page.evaluate(() => { const t = byId(101); t.files = t.files.filter(a => a.id !== 17); });
  }

  // the pure functions, in this page
  {   // #624: the violet chip flashes until it is pressed, then stays still; reduced motion never flashes
    const rec = page.locator('.dot.rec');
    if (await rec.count()) {
      ok(await rec.evaluate(e => e.classList.contains('late')), t('violet chip: flashes while a due card is unseen'));
      await page.evaluate(() => { ACTIONS.dot(null, { dataset: { id: 'rec' } }); ACTIONS.dot(null, { dataset: { id: 'rec' } }); });   // open the list, close it again
      ok(!(await page.locator('.dot.rec').evaluate(e => e.classList.contains('late'))), t('violet chip: still after it was pressed'));
    }
  }
  // #631: a repeating card put back in Recurrent/Planned on a used date gets its next date; a stuck one shows ⚠ won't start
  if (name === 'desktop') {
    const r104 = s.tasks.find(x => x.id === 104);
    r104.description = '<p>Every day</p><p>⏭ Then: Claude_Do</p>';
    r104.bucket_id = 60;
    r104.due_date = '2026-03-28T08:00:00Z';
    await page.evaluate(() => { const c = byId(104); c.due = '2026-03-28T08:00:00Z'; c.desc = '<p>Every day</p><p>⏭ Then: Claude_Do</p>'; c.bucket = 64; render(); });
    ok(await page.locator('.card[data-card="104"] [data-act="rollnext"]').count() === 1, t('stalled: the card says it won\'t start'));
    await page.evaluate(() => { byId(104).bucket = 60; setTask(byId(104), { bucket: 64 }, 'Moved'); });
    await settle();
    ok(Date.parse(r104.due_date) > Date.now() && r104.bucket_id === 64 && /\d\d:00$/.test(r104.due_date.replace(/Z$/, '').slice(0, 16)), t('stalled: moved back, its date goes on to the next one'), r104.due_date);
    await page.evaluate(() => render());
    ok(await page.locator('.card[data-card="104"] [data-act="rollnext"]').count() === 0, t('stalled: no warning once the date is ahead'));
  }
  // #730: the Done question of a repeating card fits the screen (phone: at the bottom), a tap beside it closes it
  {
    await page.evaluate(() => askRecDone(byId(104)));
    const b = await page.locator('.rdpop').boundingBox(), vw = page.viewportSize();
    ok(b && b.x >= 0 && b.x + b.width <= vw.width && b.y >= 0 && b.y + b.height <= vw.height, t('repeat done: the question fits the screen'), JSON.stringify(b));
    await shot('repeat-ask');
    await page.mouse.click(4, 4);
    ok(await page.locator('.rdpop').count() === 0, t('repeat done: a tap beside it closes it'));
  }
  if (name === 'desktop') for (const [n, actual, expected] of await page.evaluate(unit)) ok(actual === expected, `unit: ${n}`, `got ${actual}, want ${expected}`);

  // #579: a .md attachment opens as a window of its own, formatted, and Save uploads a new version
  {
    s.tasks.find(x => x.id === 101).attachments.push({ id: 16, task_id: 101, file: { id: 16, name: 'plan.md', mime: 'text/markdown', size: 90 }, created_by: { id: 1 } });
    await page.evaluate(() => openTask(101));
    await settle();
    await page.locator('#win-101 .filechip[data-name="plan.md"]').click();
    await page.locator('.mdwin .md h1').waitFor();
    ok(await page.locator('.mdwin .md table td').count() === 2 && await page.evaluate(() => !window.pwned) && !(await page.locator('.mdwin script').count()), t('md: opens formatted (table), script in it is not run'));
    await page.locator('.mdwin [data-act="mdedit"]').click();
    await page.locator('.mdwin.mded .mdtext').waitFor();
    const wide = await page.evaluate(() => matchMedia('(min-width: 761px)').matches);
    if (wide) ok(await page.locator('.mdwin:not(.mded) .md h1').count() === 1, t('md: Edit opens the editor beside the view'));
    await page.locator('.mdwin.mded .mdtext').fill('# Plan 2\n\nchanged');
    if (wide) {
      await page.waitForFunction(() => document.querySelector('.mdwin:not(.mded) .md h1')?.textContent === 'Plan 2');
      ok(true, t('md: the view follows the typing'));
      // #587: GitHub's extras; a heading link scrolls the window and leaves the address alone
      await page.locator('.mdwin.mded .mdtext').fill('[go](#end)\n\n> [!TIP]\n> Hi :tada:\n\n<details><summary>More</summary>\n\nin\n\n</details>\n\nNote[^1] #101\n\n' + 'x\n\n'.repeat(80) + '## End\n\n[^1]: The note');
      await page.locator('.mdwin:not(.mded) .md .mdfn').waitFor();
      ok(await page.locator('.mdwin:not(.mded) .md .mdalert-tip').count() === 1 && await page.locator('.mdwin:not(.mded) .md details summary').textContent() === 'More'
        && (await page.locator('.mdwin:not(.mded) .md .mdalert-tip').textContent()).includes('🎉'), t('md: alert, folded part, emoji, footnote'));
      await page.locator('.mdwin:not(.mded) .md a[href="#end"]').click();
      await page.waitForFunction(() => { const h = document.querySelector('.mdwin:not(.mded) .md [data-slug="end"]'), b = h?.closest('.mdbody').getBoundingClientRect(); return h && h.getBoundingClientRect().top < b.bottom; });
      ok(await page.evaluate(() => location.hash) !== '#end' && await page.locator('.mdwin:not(.mded)').count() === 1, t('md: a heading link scrolls the window, the address stays'));
      await page.locator('.mdwin.mded .mdtext').click();   // back to the editor, as a hand would
    } else {
      await page.locator('.mdwin.mded [data-act="mdswap"]').click();
      await page.waitForFunction(() => document.querySelector('.mdwin:not(.mded) .md h1')?.textContent === 'Plan 2');
      ok(await page.locator('.mdwin.mded').count() === 0, t('md: phone swap shows the view, with the typed text'));
      await page.locator('.mdwin [data-act="mdswap"]').click();
      await page.locator('.mdwin.mded .mdtext').waitFor();
    }
    await page.locator('.mdwin.mded [data-act="mdhelp"]').click();
    await page.locator('.mdwin.mded .mdcheat').waitFor();
    await page.locator('.mdwin.mded .mdtext').fill('x');
    await page.locator('.mdwin.mded .mdcheat button[title="Bold"]').click();
    ok((await page.locator('.mdwin.mded .mdtext').inputValue()).includes('**'), t('md: cheat sheet row puts its syntax into the text'));
    await page.locator('.mdwin.mded .mdtext').fill('# Plan 2\n\nchanged');
    s.uploads = 0;
    await page.locator('.mdwin.mded [data-act="mdsave"]').click();
    await settle();
    ok(s.uploads === 1, t('md: Save uploads a new version'));
    ok(await page.locator('.dock .docktab', { hasText: 'plan.md' }).count() >= 1, t('md: has a tab in the bar'));
    await page.evaluate(() => Object.keys(fileWins).forEach(k => ACTIONS.close(+k)));
    await page.locator('.mdwin').first().waitFor({ state: 'detached' });
    await page.evaluate(() => ACTIONS.close(101));
    await page.locator('#win-101').waitFor({ state: 'detached' });
  }

  // #581: long-press a project button lists its .md files (one file opens at once); the file opens in the md window and Save writes it
  if (name === 'desktop' && await page.evaluate(() => !!DOC_DIRS[13])) {   // #710: the public copy has no project folders
    s.docs = { board: { 'CLAUDE.md': '# Board notes\n\ntext', 'ARCHIVE.md': '# Old' } };
    const btn = page.locator('#projects [data-act="project"][data-id="13"]');
    const was = await page.evaluate(() => S.project);
    await btn.dispatchEvent('contextmenu');
    await page.locator('.docmenu').waitFor();
    ok(await page.locator('.docmenu button').first().textContent() === 'CLAUDE.md' && await page.locator('.docmenu button').count() === 2, t('docs: a menu of the project\'s md files, CLAUDE.md first'));
    await page.locator('.docmenu button').first().click();
    await page.locator('.mdwin .md h1').waitFor();
    ok(await page.locator('.mdwin .md h1').textContent() === 'Board notes' && await page.locator('.docmenu').count() === 0, t('docs: CLAUDE.md opens formatted, the menu is gone'));
    ok(await page.locator('.mdwin [data-act="mddown"]').count() === 0, t('docs: no Download on a project file'));
    await page.locator('.mdwin [data-act="mdedit"]').click();
    await page.locator('.mdwin.mded .mdtext').fill('# Board notes 2');
    await page.locator('.mdwin.mded [data-act="mdsave"]').click();
    await settle();
    ok(s.docSaves === 1 && s.docs.board['CLAUDE.md'] === '# Board notes 2', t('docs: Save writes the file through /docs'));
    s.docs.board['CLAUDE.md'] = '# a session wrote this meanwhile';
    await page.locator('.mdwin.mded .mdtext').fill('# Board notes 3');
    await page.locator('.mdwin.mded [data-act="mdsave"]').click();
    await settle();
    ok(s.docSaves === 1 && s.docs.board['CLAUDE.md'] === '# a session wrote this meanwhile' && /changed after you opened it/.test(await page.locator('#toast, .toast').first().textContent().catch(() => '')), t('docs: a file changed meanwhile is refused with the server\'s reason, not overwritten'));
    ok(await page.evaluate(() => S.project) === was, t('docs: long-press does not switch the project'));
    await page.evaluate(() => Object.keys(fileWins).forEach(k => ACTIONS.close(+k)));
    s.docs = null;
    await page.locator('#projects [data-act="project"][data-id="5"]').dispatchEvent('contextmenu');
    await settle();
    ok(await page.locator('.docmenu').count() === 0, t('docs: no route (404) = no menu'));
  }

  // #496: the board's own time zone for comment times (this browser runs in Hanoi)
  if (name === 'desktop') {
    const at = '2026-11-12T07:05:00Z';
    const z = await page.evaluate(async at => {
      const r = { dev: stamp(at), devZ: stampZ(at, 'Europe/Warsaw') };
      await saveViewZone('Europe/Warsaw');
      r.wa = stamp(at); r.waOwn = stampZ(at, 'Europe/Warsaw'); r.waNone = stampZ(at, ''); r.waHanoi = stampZ(at, 'Asia/Ho_Chi_Minh');
      r.hm = hm(new Date(at)); r.kept = store.get('niu-view-zone');
      await saveViewZone('');
      r.back = stamp(at);
      return r;
    }, at);
    ok(z.dev === 'Thu 12 Nov, 14:05' && z.back === z.dev, t('zone: Device = the device\'s time'), JSON.stringify(z));
    ok(z.wa === 'Thu 12 Nov, 08:05' && z.waNone === z.wa && z.hm === '08:05' && z.kept === 'Europe/Warsaw', t('zone: Warsaw picked, comment times and undated zones show Warsaw'), JSON.stringify(z));
    ok(/Warsaw$/.test(z.devZ) && z.waOwn === z.wa && /14:05 Hanoi$/.test(z.waHanoi), t('zone: a task\'s own zone wins and is named only when not the board\'s'), JSON.stringify(z));
    await page.locator('#acct').click();
    await page.locator('[data-act="zoneedit"]').click();
    await page.locator('#view-zone').selectOption('Europe/Warsaw');
    await shot('zone-menu');
    await page.locator('[data-act="zonesave"]').click();
    await page.locator('.card[data-card="101"] .card-title').first().click({ position: { x: 60, y: 8 } });
    const who = await page.locator('#win-101 .comment .who span[title]').first().getAttribute('title');
    await shot('zone-comments');
    ok(who === 'Warsaw time', t('zone: the menu saves it, a comment time says its zone'), who);
    await page.evaluate(() => saveViewZone(''));
  }

  // #447: the "Your turn" queue, one card at a time: Needs 108, Review 103, New 102, then Mine 107 (not counted)
  await page.evaluate(() => ACTIONS.close(101));
  await page.waitForFunction(() => [102, 103, 107, 108].every(id => byId(id).comments));
  await page.evaluate(() => render());
  const chip = page.locator('.dot.qchip');
  ok(/^3\s*Your turn$/.test((await chip.innerText()).trim()), t('queue: the chip counts Needs + Review + New, not Mine'), await chip.innerText());
  // #610: a card asking in the Claude app makes the chip red and pulsing with its reason; opened = seen, steady red
  const f108 = s.tasks.find(x => x.id === 108), app = { id: 3, title: 'App' };
  f108.labels.push(app);   // the fake API keeps it too, as opening re-reads the task
  await page.evaluate(() => { localStorage.removeItem('niu_alarm_seen'); byId(108).labels.push(labelId('App')); render(); });
  const cls = () => chip.getAttribute('class');
  await shot('alarm-chip');
  ok(/alarm/.test(await cls()) && /fresh/.test(await cls()) && (await chip.locator('.qwhy').innerText()) === '1 ask', t('alarm: red chip pulses, says 1 ask'), await cls());
  await page.evaluate(async () => { await openTask(108); ACTIONS.close(108); render(); });
  await page.waitForFunction(() => !document.querySelector('.dot.qchip.fresh'));
  ok(/alarm/.test(await cls()) && !/fresh/.test(await cls()), t('alarm: once opened, steady red, no pulse'), await cls());
  // #610: in Your turn the red card comes first with a red background; Skip makes it quiet (12 h) and the chip loses its red
  await page.evaluate(() => localStorage.setItem('niu_q_view', JSON.stringify({ sort: 'new' })));
  await chip.click();
  await page.locator('.queue .rvcard').waitFor();
  ok((await page.locator('.queue .rvtitle').innerText()).includes('#108') && await page.locator('.queue .rvcard.red').count() === 1, t('alarm: queue opens on the red card, red background, in any sort'));
  await shot('alarm-queue');
  await page.locator('.queue [data-to="skip"]').click();
  await page.waitForFunction(() => !document.querySelector('.dot.qchip.alarm'));
  ok(!/alarm/.test(await cls()) && await page.locator('.queue .rvcard.red').count() === 0, t('alarm: Skip on a red card quiets the chip and the queue'), await cls());
  await page.evaluate(() => { ['niu_q_view', 'niu_q_skip', 'niu_alarm_snooze'].forEach(k => localStorage.removeItem(k)); S.listKey = null; renderOverlay(); });
  f108.labels.splice(f108.labels.indexOf(app), 1);
  await page.evaluate(() => { const t = byId(108); t.labels = t.labels.filter(id => id !== labelId('App')); render(); });
  ok(await page.locator('.card[data-card="108"] .stepl').innerText() === 'Your step: pick one of the names', t('queue: the Your step line on the To-Do card'));
  await chip.click();
  const q = page.locator('.queue'), title = () => q.locator('.rvtitle').innerText();
  await q.waitFor();
  ok((await title()).includes('#108') && await q.locator('.rvcard > p.step').count() === 1, t('queue: Needs first, with its step'), await title());
  ok(await q.locator('[data-to="plan"].sug').count() === 1 && await q.locator('[data-to="do"].sug').count() === 0, t('queue: the suggested → Plan is green'));
  ok(await q.locator('.qacts [data-to="send"].qdone').count() === 1, t('queue: Needs has Send, the main button (#671)'));
  if (name === 'phone') {   // #671: the filter is one folded line, the buttons sit on the screen without scrolling
    const vh = page.viewportSize().height, box = await q.locator('.qacts').boundingBox();
    ok(await q.locator('.qfilter').isHidden() && await q.locator('.qftog').isVisible() && box && box.y + box.height <= vh,
      t('queue: on the phone the filter folds and the buttons stay in view'), JSON.stringify({ box, vh }));
    await page.evaluate(() => { const c = document.querySelector('.queue .qtext'); if (c) c.innerHTML += '<p>long</p>'.repeat(80); });
    const box2 = await q.locator('.qacts').boundingBox(), sc = await page.evaluate(() => { const c = document.querySelector('.queue .rvcard'); return c.scrollHeight > c.clientHeight; });
    ok(box2 && box2.y + box2.height <= vh && sc, t('queue: a long card scrolls inside, the buttons stay put'), JSON.stringify({ box2, vh, sc }));
    await page.evaluate(() => renderOverlay());
  }
  await shot('queue');
  await q.locator('niu-box').click();
  await page.keyboard.type('Niu');
  ok(await keeps('.queue [data-to="plan"]'), t('queue: a press on → Plan keeps focus in the box (#625)'));
  if (name === 'desktop') await page.keyboard.press('Control+Enter'); else await press('.queue [data-to="plan"]');
  await q.locator('.rvtitle', { hasText: '#103' }).waitFor();
  await settle();
  const t108 = s.tasks.find(x => x.id === 108);
  ok(s.comments[108].at(-1).comment === '<p>Niu</p>', t('queue: the answer sent as a comment'), s.comments[108].at(-1).comment);
  ok(t108.bucket_id === 61 && !t108.labels.some(l => l.title === 'Needs') && t108.assignees.some(a => a.id === 2), t('queue: answered card in Claude_Plan, Needs off, Claude on it'), JSON.stringify(t108));
  ok(/the button works/.test(await q.locator('.dnote').innerText()), t('queue: Review shows the done note'));
  ok(await q.locator('.qacts [data-to="send"]').count() === 1, t('queue: Review has Send too (#671)'));
  if (name === 'phone') {   // Send posts the box and leaves the card where it is
    await q.locator('niu-box').click();
    await page.keyboard.type('Just a note');
    await q.locator('[data-to="send"]').click();
    await settle();
    ok(s.comments[103].at(-1).comment === '<p>Just a note</p>' && s.tasks.find(x => x.id === 103).bucket_id === 65 && (await title()).includes('#103'),
      t('queue: Send posts the comment, the card stays in its column'), s.comments[103].at(-1).comment);
  }
  await shot('queue-review');
  if (name === 'desktop') {
    await page.keyboard.press('d');
    await q.locator('.rvtitle', { hasText: '#102' }).waitFor();
    await settle();
    ok(s.tasks.find(x => x.id === 103).bucket_id === 66, t('queue: D = Done'));
    await page.locator('.toast [data-act="undo"]').click();
    await q.locator('.rvtitle', { hasText: '#103' }).waitFor();
    await settle();
    ok(s.tasks.find(x => x.id === 103).bucket_id === 65, t('queue: Undo brings the card back'));
    await page.keyboard.press('b');
    ok(await page.evaluate(() => document.activeElement?.id) === 'q-text-103' && s.tasks.find(x => x.id === 103).bucket_id === 65, t('queue: B with an empty box asks what is missing first'));
    await page.keyboard.type('One more thing');
    await page.keyboard.press('Escape');
    ok(await q.count() === 1, t('queue: Esc in the box only leaves the box'));
    await page.keyboard.press('b');
  } else {
    await q.locator('niu-box').click();
    await page.keyboard.type('One more thing');
    await q.locator('[data-to="back"]').click();
  }
  await q.locator('.rvtitle', { hasText: '#102' }).waitFor();
  await settle();
  ok(s.tasks.find(x => x.id === 103).bucket_id === 62 && s.comments[103].at(-1).comment === '<p>One more thing</p>', t('queue: Back = comment + Claude_Do'));
  ok(/A question about the plan/.test(await q.locator('.qtext').innerText()), t('queue: New shows the unread comment'));
  await shot('queue-new');
  if (name === 'desktop') await page.keyboard.press('d'); else await q.locator('[data-to="read"]').click();
  await q.locator('.rvtitle', { hasText: '#107' }).waitFor();
  ok(s.reads.some(r => r.id === 901 && r.read), t('queue: Read marks the comment read'), JSON.stringify(s.reads));
  ok(await q.locator('.qparts .on').innerText() === 'Mine 1', t('queue: Mine last'));
  if (name === 'desktop') await page.keyboard.press('s'); else await q.locator('[data-to="skip"]').click();
  ok(await page.evaluate(() => JSON.parse(localStorage.getItem('niu_q_skip')).ids.join()) === '107', t('queue: Skip kept for today on this device'));
  ok((await chip.innerText()).trim() === 'Your turn', t('queue: only Mine left, the chip has no number'), await chip.innerText());
  // #583: filter by project and priority, sort; the chip count stays unfiltered
  const pj = await page.evaluate(() => qItems()[0].t.p);
  ok(await q.locator('.qfilter').count() === 1, t('queue filter: the row shows'));
  ok(await q.locator('.qacts [data-to="send"]').count() === 1, t('queue: Mine has Send too (#671)'));
  if (name === 'phone') {
    await q.locator('.qftog').click();
    ok(await q.locator('.qfilter').isVisible(), t('queue filter: the Filter button opens the chips on the phone'));
  }
  await q.locator('[data-act="qprio"][data-v="5"]').click();
  ok(await page.evaluate(() => qItems().length) === 0 && await q.locator('[data-act="qclear"]').count() === 1, t('queue filter: priority with no match shows Clear'));
  await q.locator('[data-act="qclear"]').click();
  ok(await page.evaluate(() => qItems().length) === 1, t('queue filter: Clear brings the card back'));
  await page.evaluate(p => ACTIONS.qproj(0, { dataset: { v: p + 999 } }), pj);
  ok(await page.evaluate(() => qItems().length) === 0, t('queue filter: another project hides it'), await page.evaluate(() => localStorage.getItem('niu_q_view') + ' ' + qItems().length));
  await page.evaluate(() => ACTIONS.qclear());
  await q.locator('[data-act="qsort"]').click();
  ok(/Priority/.test(await q.locator('.qsort').innerText()) && await page.evaluate(() => JSON.parse(localStorage.getItem('niu_q_view')).sort) === 'prio', t('queue filter: sort button cycles and is kept'));
  await page.evaluate(() => { ACTIONS.qsort(); ACTIONS.qsort(); ACTIONS.qsort(); });
  if (name === 'desktop') {   // the window's size, set by dragging the corner, survives a redraw
    await page.evaluate(() => { const e = document.querySelector('.queue'); e.style.width = '555px'; e.style.height = '480px'; document.dispatchEvent(new Event('pointerup')); renderOverlay(); });
    ok(await page.evaluate(() => document.querySelector('.queue').getBoundingClientRect().width) === 555, t('queue: a resized window keeps its size'));
    ok(await page.evaluate(() => getComputedStyle(document.querySelector('.qfilter')).flexWrap) === 'wrap', t('queue: the filter row wraps'));
  }
  if (name === 'desktop') await page.keyboard.press('Escape'); else await q.locator('.qx').click();
  ok(await q.count() === 0, t('queue: closes'));

  // #657 (review): double taps, Undo of a rolled date, the live line only in Doing, a description changed meanwhile
  if (name === 'desktop') {
    const r104 = s.tasks.find(x => x.id === 104), D0 = '2026-03-28T08:00:00Z';
    r104.bucket_id = 60; r104.due_date = D0;
    await page.evaluate(d => { const c = byId(104); c.due = d; c.bucket = 60; setTask(c, { bucket: 64 }, 'Moved'); }, D0);
    await settle();
    const rolled = r104.due_date;
    await page.locator('.toast [data-act="undo"]').click();
    await settle();
    ok(r104.bucket_id === 60 && Date.parse(r104.due_date) === Date.parse(D0) && Date.parse(rolled) > Date.now(), t('undo: the rolled date comes back with the card'), `${rolled} -> ${r104.due_date}`);

    r104.bucket_id = 64; r104.due_date = D0;
    await page.evaluate(d => { const c = byId(104); c.due = d; c.bucket = 64; return Promise.all([recDone(c), recDone(c)]); }, D0);
    await settle();
    const step = Date.parse(r104.due_date) - Date.parse(D0);
    ok(step > 20 * 3600e3 && step < 28 * 3600e3, t('repeat: a second Done tap while saving moves the date only once'), r104.due_date);

    // #730: Done on a repeating card asks; This time = next date, waits in Recurrent/Planned, Needs off; For good = Done
    r104.bucket_id = 60; r104.due_date = D0; r104.description = '<p>Every day</p>'; r104.labels = [{ id: 1, title: 'Needs' }];
    await page.evaluate(() => load(true));
    await settle();
    await page.locator('.card[data-card="104"] [data-act="done"]').first().click();
    ok(await page.locator('.rdpop').count() === 1 && r104.bucket_id === 60, t('repeat done: Done asks first, nothing changed yet'));
    await shot('repeat-done');
    await page.keyboard.press('Escape');
    ok(await page.locator('.rdpop').count() === 0 && r104.bucket_id === 60, t('repeat done: Esc closes the question, nothing changed'));
    await page.locator('.card[data-card="104"] [data-act="done"]').first().click();
    await page.locator('.rdpop [data-act="rdonce"]').click();
    await settle();
    ok(r104.bucket_id === 64 && Date.parse(r104.due_date) > Date.parse(D0) && !r104.labels.length && /⏭ Then: To-Do/.test(r104.description),
      t('repeat done: This time = next date, in Recurrent/Planned, Needs off, Then To-Do'), JSON.stringify([r104.bucket_id, r104.due_date, r104.labels, r104.description]));
    await page.locator('.toast [data-act="undo"]').click();
    await settle();
    ok(r104.bucket_id === 60 && Date.parse(r104.due_date) === Date.parse(D0) && r104.labels.some(l => l.id === 1),
      t('repeat done: Undo puts back the column, date and Needs'), JSON.stringify([r104.bucket_id, r104.due_date, r104.labels]));
    await page.locator('.card[data-card="104"] [data-act="done"]').first().click();
    await page.locator('.rdpop [data-act="rdgood"]').click();
    await settle();
    ok(r104.bucket_id === 66 && r104.done && r104.repeat_after === 0 && Date.parse(r104.due_date) === Date.parse(D0),
      t('repeat done: For good = repeat off, in Done'), JSON.stringify([r104.bucket_id, r104.done, r104.repeat_after, r104.due_date]));
    await page.locator('.toast [data-act="undo"]').click();
    await settle();
    ok(r104.bucket_id === 60 && !r104.done && r104.repeat_after === 86400, t('repeat done: Undo of For good repeats again'), JSON.stringify([r104.bucket_id, r104.done, r104.repeat_after]));
    r104.labels = [];

    const n0 = (s.comments[101] || []).length;
    await page.evaluate(() => { drafts[101] = 'Only once'; return Promise.all([sendComment(101), sendComment(101)]); });
    await settle();
    ok(s.comments[101].length === n0 + 1, t('send: a second Send while the first runs posts nothing'), String(s.comments[101].length - n0));

    s.live = [{ task: 103, text: 'old line', at: new Date().toISOString() }, { task: 102, text: 'busy', at: new Date().toISOString() }];
    const lines = await page.evaluate(async () => { setQueue([]); await loadLive(); const b = byId(102).bucket; byId(102).bucket = 63;
      const r = [liveLine(byId(103)), liveLine(byId(102))]; byId(102).bucket = b; return r; });
    ok(lines[0] === '' && /busy/.test(lines[1]), t('live: the Claude line only on Doing cards'), JSON.stringify(lines));
    s.live = [];
    await page.evaluate(async () => { setQueue([]); await loadLive(); });   // clean again: a later status read would redraw mid-test

    // the description changes on the server while the Boss edits: Cancel keeps the newer one, his text goes to the comment box
    const r101 = s.tasks.find(x => x.id === 101);
    await page.evaluate(() => openTask(101));
    const w = page.locator('#win-101');
    await w.locator('[data-act="togglemenu"]').click();
    await w.locator('.menu [data-act="edit"]').click();
    await page.locator('#edit-desc').waitFor();
    await page.evaluate(() => { document.getElementById('edit-desc').innerHTML = '<p>Mine wins</p>'; });
    r101.description = '<p>Claude changed it</p>' + r101.description.slice(r101.description.indexOf('<p>▶'));
    let asked = '';
    page.once('dialog', d => { asked = d.message(); d.dismiss(); });
    await w.locator('form.edit button[type=submit]').click();
    await settle();
    ok(/changed while you edited/.test(asked) && /Claude changed it/.test(r101.description) && !/Mine wins/.test(r101.description)
      && /Mine wins/.test(await page.evaluate(() => drafts[101] || '')), t('edit: a description changed meanwhile asks first; Cancel keeps both'), r101.description);
    await page.evaluate(() => { delete drafts[101]; saveDrafts(); ACTIONS.close(101); ACTIONS.undock(101); });
    await page.evaluate(() => load());
  }
  // #327: the reload bar shows when web/version.json changes, and only then
  s.version = 'a1';
  await page.evaluate(() => checkVersion());
  ok(await page.locator('#newver').isHidden(), t('reload bar: hidden while the version is the one the tab started with'));
  s.version = 'b2';
  await page.evaluate(() => checkVersion());
  ok(await page.locator('#newver').isVisible(), t('reload bar: a new version shows it'));
  s.version = 'a1';
  await page.evaluate(() => checkVersion());

  // #327: Vikunja down = the last board from this device, read only; back when Vikunja answers
  await page.waitForFunction(() => snapAt > 0);
  await page.waitForTimeout(100);   // the copy is written
  s.down = true;
  await page.evaluate(() => load().catch(() => {}));
  ok(await page.locator('#offbar').isVisible() && /Offline · board from .* · read only/.test(await page.locator('#offbar').innerText()), t('offline: a failed load shows the gray bar'));
  ok(await page.locator('.card').count() > 0, t('offline: the cards on screen stay'));
  const posts = s.calls.length;
  const refused = await page.evaluate(() => call('/tasks/101', { method: 'POST', body: { title: 'x' } }).then(() => 'saved', e => e.message));
  ok(/read only/.test(refused) && s.calls.length === posts, t('offline: a write is refused without a call'), refused);
  await page.reload();
  await page.waitForSelector('.card[data-card="101"]', { timeout: 15000 }).catch(() => {});
  await globals(page);
  ok(await page.locator('.card[data-card="101"]').count() === 1 && await page.locator('#offbar').isVisible(), t('offline: a reload with Vikunja down draws the last copy'));
  s.down = false;
  await page.evaluate(() => load());
  ok(await page.locator('#offbar').isHidden() && !await page.evaluate(() => offline || snapStart), t('offline: a good load ends it'));

  // #446: the CSP allows only our own address: no outside font, script or inline handler
  if (name === 'desktop') {
    const html = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8'), js = MODULES.map(f => fs.readFileSync(path.join(WEB, 'js', f), 'utf8')).join('\n');
    ok(!/https?:\/\/fonts\.(googleapis|gstatic)/.test(html), 'csp: no Google fonts in index.html');
    ok(fs.existsSync(path.join(WEB, 'fonts', 'lato-400.woff2')), 'csp: Lato files are ours');
    ok(!/<script(?![^>]*\ssrc=)[^>]*>/.test(html) && !/\son[a-z]+="/.test(html + js), 'csp: no inline script or on…= handler');
  }
  // #666: an uncaught error is kept on the device (last 5), sent once to POST /log/error, listed in ⋯
  await page.evaluate(() => { clearErrors(); void Promise.reject(new Error('boom 666')); });
  await page.waitForFunction(() => errorList().length === 1 && errorList()[0].sent, null, { timeout: 5000 }).catch(() => {});
  const rep = (s.errlog || [])[0];
  ok(rep?.msg === 'Error: boom 666' && /boom 666/.test(rep.stack) && rep.device && /^\//.test(rep.page) && !('sent' in rep), t('errors: an unhandled rejection is sent with its stack'), JSON.stringify(rep));
  await page.evaluate(() => { void Promise.reject(new Error('boom 666')); });
  await page.waitForFunction(() => errorList()[0]?.n === 2, null, { timeout: 5000 }).catch(() => {});
  ok(await page.evaluate(() => errorList().length) === 1 && s.errlog.length === 1, t('errors: the same error again counts up, not sent again the same day'), String(s.errlog.length));
  await page.evaluate(() => { for (let i = 0; i < 7; i++) noteError(`other ${i}`, location.origin + '/js/x.js'); noteError('from an extension', 'chrome-extension://abc/x.js'); noteError('ResizeObserver loop limit exceeded'); });
  ok(await page.evaluate(() => errorList().length === 5 && errorList()[0].msg === 'other 6' && errorList()[0].src === '/js/x.js' && !errorList().some(e => /extension|Resize/.test(e.msg))), t('errors: the last 5 kept, our files by path, noise left out'));
  await press('#acct');
  await page.locator('#acctmenu [data-act="errshow"]').waitFor().catch(() => {});
  ok(/Errors on this device: 5/.test(await page.locator('#acctmenu').innerText()), t('errors: ⋯ shows the count'));
  await press('#acctmenu [data-act="errshow"]');
  await page.locator('#acctmenu .errlist').waitFor().catch(() => {});   // the menu draws after its async checks
  ok(await page.locator('#acctmenu .errlist .err').count() === 5, t('errors: a tap lists them'));
  await press('#acctmenu [data-act="errclear"]');
  await page.locator('#acctmenu .errlist').waitFor({ state: 'detached' }).catch(() => {});
  ok(await page.evaluate(() => errorList().length === 0 && !JSON.parse(localStorage.getItem('niu_errors')).length) && await page.locator('#acctmenu .errlist').count() === 0, t('errors: Clear empties the list'));
  await page.evaluate(() => closeMenus());
  // #710: ⋯ → Manual opens web/manual/MANUAL.md read-only, with its pictures; every contents link has its heading
  await press('#acct');
  await press('#acctmenu [data-act="manual"]');
  await page.locator('.mdwin .md h1').waitFor({ timeout: 10000 }).catch(() => {});
  const man = await page.evaluate(async () => {
    const md = document.querySelector('.mdwin .md');
    if (!md) return null;
    const links = [...md.querySelectorAll('a[href^="#"]')].map(a => a.getAttribute('href').slice(1)).filter(h => !/^\d+$/.test(h));
    const imgs = [...md.querySelectorAll('img')].map(i => i.getAttribute('src'));
    const bad = [];
    for (const src of new Set(imgs)) { const r = await fetch(src); if (!r.ok) bad.push(src); }
    return { h1: md.querySelector('h1')?.textContent, imgs: imgs.length, bad, lost: links.filter(h => !md.querySelector(`[data-slug="${CSS.escape(h)}"]`)),
      edit: !!document.querySelector('.mdwin [data-act="mdedit"]'), chapters: md.querySelectorAll('h2').length };
  });
  ok(man?.h1 === 'Niu Board manual' && man.imgs >= 10 && !man.bad.length && !man.lost.length && !man.edit && man.chapters >= 11,
    t('manual: ⋯ → Manual opens it read-only, every picture is there, every contents link has its heading'), JSON.stringify(man));
  await shot('manual');
  await page.evaluate(() => { for (const w of [...S.wins]) if (w.id >= FILE_BASE) ACTIONS.close(w.id); });
  // #710: the public copy makes the Claude columns a fresh project lacks (Lab: To-Do, Done); ours never does
  const newCols = JSON.stringify(Object.fromEntries(Object.entries(s.newCols).map(([p, l]) => [p, l.map(c => c.title).join(',')])));
  const wantCols = JSON.stringify(await page.evaluate(() => MAKE_COLUMNS) ? { 5: 'Claude_Plan,Claude_Do,Doing,Claude_Done' } : {});
  ok(newCols === wantCols, t('missing columns made only in the public copy, only where none of the Claude columns is'), newCols);
  errors.splice(0, errors.length, ...errors.filter(e => !/boom 666/.test(e)));   // the test's own error
  ok(errors.length === 0, t('no page errors'), errors.join(' | '));
  ok(s.unknown.length === 0, t('no call the fake API does not know'), s.unknown.join(', '));
  await ctx.close();
}

(async () => {
  const t0 = Date.now();
  if (SHOW) fs.mkdirSync(OUT, { recursive: true });
  // #710: the public copy's settings (public/config.js, put over js/config.js by tools/export.sh) name the same settings as ours
  const pub = path.join(__dirname, '..', 'public', 'config.js');
  if (fs.existsSync(pub)) {
    const names = f => [...fs.readFileSync(f, 'utf8').matchAll(/(?:^export const |, )([A-Z_][A-Z_0-9]*) = /gm)].map(m => m[1]).sort().join(' ');
    ok(names(pub) === names(path.join(WEB, 'js', 'config.js')), 'public/config.js has the same settings as js/config.js', `${names(pub)} | ${names(path.join(WEB, 'js', 'config.js'))}`);
  }
  const browser = await chromium.launch();
  try {
    // the modules' names (names.js); a name none of them declares must be the browser's own
    const names = require('./names')(path.join(WEB, 'js')), blank = await browser.newPage();
    await blank.route('**/*', r => r.fulfill({ contentType: 'text/html', body: '' }));   // an https page: passkeys and caches exist only there
    await blank.goto(ORIGIN + '/blank');
    const known = new Set(await blank.evaluate(list => list.filter(n => n in window), [...new Set(names.unknown.map(u => u.name))]));
    await blank.close();
    for (const u of names.unknown) if (!known.has(u.name)) names.problems.push(`${u.where}: ${u.name} is not declared or imported`);
    ok(names.problems.length === 0, 'modules: every name is declared or imported, every import exists and is used', `\n  ${names.problems.join('\n  ')}`);
    // #667: index.html preloads every module main.js reaches, so a slow phone line asks for them all at once
    ok(!require('./preload').stale(WEB), 'start: index.html preloads every module (node tests/preload.js writes the list)');
    await flow(browser, 'desktop', { width: 1440, height: 900 });
    await flow(browser, 'phone', { width: 390, height: 844 });
    await require('./site').site(browser, ok);   // #710: the website and its live demo (ours only: no site/ in the public copy)
  } catch (e) { fails++; console.log(`✘ the run stopped: ${e.message.split('\n').slice(0, 2).join(' ')}\n${(e.stack || '').split('\n').find(l => l.includes('run.js')) || ''}`); }
  await browser.close();
  console.log(`${fails ? `✘ ${fails} of ${count} FAILED` : `✔ all ${count} tests passed`} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  process.exit(fails ? 1 : 0);
})();
