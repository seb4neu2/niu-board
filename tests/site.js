// The website and its live demo (#710, site/): served to the test browser on the paths of site/Caddyfile
// (change both together). Used by run.js (the checks) and tools/site-media.js (the video and pictures).
// Not in the public copy (tools/export.sh leaves site/ out): there site() finds no site/ and checks nothing.
const path = require('path'), fs = require('fs');
const TOP = path.join(__dirname, '..');
const WEB = path.resolve(process.env.BOARD_WEB || path.join(TOP, 'web'));
const ORIGIN = 'https://site.test';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.md': 'text/markdown',
  '.webmanifest': 'application/manifest+json', '.mp4': 'video/mp4', '.webm': 'video/webm', '.svg': 'image/svg+xml', '.json': 'application/json' };

// a path of the site -> the file Caddy serves for it, or null
function fileOf(p) {
  if (p.split('/').includes('..')) return null;   // Caddy's per-block root keeps /%2e%2e/ inside its folder
  if (['/demo/js/config.js', '/demo/js/demo-story.js', '/demo/js/demo.css'].includes(p)) return path.join(TOP, 'site', p);
  if (p === '/demo/js/demo-fake.js') return path.join(TOP, 'tests', 'fake.js');
  if (p.startsWith('/demo/')) return path.join(WEB, p.slice(6) || 'index.html');
  const f = path.join(TOP, 'site', p);
  return p.endsWith('/') ? path.join(f, 'index.html') : f;
}

async function serve(ctx, outside = []) {
  await ctx.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.origin !== ORIGIN) { outside.push(u.href); return route.abort(); }   // the site and the demo reach nothing else
    if (u.pathname === '/demo') return route.fulfill({ status: 301, headers: { Location: '/demo/' } });
    let f = fileOf(decodeURIComponent(u.pathname));
    if (f && f.endsWith(path.sep + 'index.html') === false && fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!f || !fs.existsSync(f)) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ path: f, contentType: TYPES[path.extname(f)] || 'application/octet-stream' });
  });
}

// The checks: the page loads with every picture and link of its own; the demo board starts on made-up cards with no
// request leaving the browser; a card sent to Claude_Do comes back in Claude_Done with a note.
async function site(browser, ok) {
  if (!fs.existsSync(path.join(TOP, 'site', 'index.html'))) return;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  const outside = [], errors = [];
  await serve(ctx, outside);
  await ctx.addInitScript(() => { window.DEMO_FAST = 20; });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });   // a 404 of a server part the demo has not is fine
  page.setDefaultTimeout(10000);
  await page.goto(ORIGIN + '/');
  const home = await page.evaluate(async () => {
    const own = [...document.querySelectorAll('img[src], video source[src], a[href^="/"], link[href]')].map(e => e.getAttribute('src') || e.getAttribute('href'));
    const bad = [];
    for (const u of own) { const r = await fetch(u.split('#')[0], { method: 'HEAD' }); if (!r.ok) bad.push(u); }
    return { h1: document.querySelector('h1')?.textContent, demo: !!document.querySelector('a[href="/demo/"]'), bad, n: own.length };
  });
  ok(home.h1 && home.demo && !home.bad.length && home.n > 5, 'site: the page loads, links to the demo, every own file is there', JSON.stringify(home));
  await page.goto(ORIGIN + '/demo/');
  await page.waitForSelector('.card', { timeout: 20000 });
  const cards = await page.locator('.card').count();
  ok(cards >= 8 && await page.locator('.demobar').count() === 1, 'demo: the board starts on made-up cards, with the demo bar', String(cards));
  const leak = await page.evaluate(async () => (await fetch('/demo/%2e%2e/tests/fake.js')).status + ' ' + (await fetch('/%2e%2e/CLAUDE.md')).status);
  ok(leak === '404 404', 'site: a path with .. reaches nothing outside its folder', leak);
  await page.locator('.demox').click();
  ok(await page.locator('.demobar').count() === 0, 'demo: the bar closes with its ×');
  await page.locator('[data-act="godo"][data-id="202"]').first().click();
  const went = await page.waitForFunction(async () => {
    const st = await import('/demo/js/state.js'), t = st.byId(202);
    return st.bucketTitle(t) === 'Claude_Done' && (t.comments || []).some(c => c.comment.includes('✅ Changed'));
  }, null, { timeout: 15000, polling: 300 }).then(() => true, () => false);
  ok(went, 'demo: a card sent to Claude_Do comes back in Claude_Done with a note');
  ok(!outside.length, 'demo: no request leaves the browser', outside.join(', '));
  ok(!errors.length, 'site and demo: no page errors', errors.join(' | '));
  await ctx.close();
}

module.exports = { site, serve, ORIGIN };
