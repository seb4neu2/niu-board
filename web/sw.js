// Push notifications (#205): the server's push service (Server project) sends a JSON message,
//   {"title": "...", "body": "...", "task": 197, "tag": "...", "actions": [{"action": "allow", "title": "Allow"}],
//    "answer": "/push/answer/<one-time id>"}
// The board shows it; a tap opens the task in a board that is already open, or a new one.
// A button other than "open" posts {"action": ...} to "answer" (#202), with no login: the id is the key.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data?.text() || '' }; }
  const actions = Array.isArray(d.actions) ? d.actions.slice(0, 2) : [];
  e.waitUntil(self.registration.showNotification(d.title || 'Niu Board', {
    body: d.body || '',
    tag: d.tag || (d.task ? `task-${d.task}` : undefined),
    renotify: !!(d.tag || d.task),
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    data: { task: d.task || null, answer: d.answer || null },
    actions,
    requireInteraction: actions.length > 0,
  }));
});

self.addEventListener('notificationclick', e => {
  const n = e.notification, { task, answer } = n.data || {};
  n.close();
  if (e.action && e.action !== 'open' && answer) {
    e.waitUntil(fetch(new URL(answer, self.registration.scope), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: e.action }),
    }).catch(() => self.registration.showNotification('Niu Board', { body: 'The answer did not go through: open the task', data: { task } })));
    return;
  }
  e.waitUntil((async () => {
    const url = new URL(task ? `./#${task}` : './', self.registration.scope).href;
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = all.find(c => c.url.startsWith(self.registration.scope));
    if (win) {
      await win.focus();
      win.postMessage({ niuOpen: task });
      return;
    }
    await self.clients.openWindow(url);
  })());
});

// Share → Niu Board (#199): Android sends shared screenshots and files here as a POST to ./share (the manifest's
// share_target). They wait in the cache "niu-share" (file name in X-Name, shared text in /share-text) and the
// board opens with ?share=1 to ask which task they are for.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'POST' || url.origin !== self.location.origin || !url.pathname.endsWith('/share')) return;
  e.respondWith((async () => {
    const form = await e.request.formData(), cache = await caches.open('niu-share');
    for (const k of await cache.keys()) await cache.delete(k);
    let n = 0;
    for (const f of form.getAll('files')) {
      if (!(f instanceof File) || !f.size) continue;
      await cache.put(`./share-file/${n++}`, new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Name': encodeURIComponent(f.name || 'shared') } }));
    }
    const text = [form.get('title'), form.get('text'), form.get('url')].filter(x => typeof x === 'string' && x.trim()).join('\n');
    if (text) await cache.put('./share-text', new Response(text));
    return Response.redirect(new URL('./?share=1', self.registration.scope).href, 303);
  })());
});

// Offline reading (#327): the page's own files (the page, js/, css/, fonts/, vendor/, manual/, icons, manifest) are fetched
// fresh first and a copy is kept in the cache "niu-shell"; with no network the copy answers, so the board opens and
// draws the last board from IndexedDB (offline.js). Nothing else is ever cached here: not Vikunja, not our routes,
// not version.json (the reload bar must see the server's).
const SHELL = /^(?:|index\.html|(?:js|css|fonts|vendor|manual)\/.+|icon-\d+\.png|manifest\.webmanifest)$/;
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url), scope = new URL(self.registration.scope);
  if (e.request.method !== 'GET' || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const rel = url.pathname.slice(scope.pathname.length);
  if (!SHELL.test(rel)) return;
  const key = new URL(rel === 'index.html' ? '' : rel, scope).href;   // the page under one name, whatever its ?query
  e.respondWith((async () => {
    try {
      const r = await fetch(e.request);
      if (r.ok) { const c = r.clone(); caches.open('niu-shell').then(cache => cache.put(key, c)).catch(() => {}); }
      return r;
    } catch (err) {
      const hit = await caches.open('niu-shell').then(cache => cache.match(key)).catch(() => null);
      if (hit) return hit;
      throw err;
    }
  })());
});
