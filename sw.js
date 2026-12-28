/* Offline support. The app opens from a copy saved on the device; the page asks for updates.
   Caches are shared by all sites on this origin, so only the two names below are ever touched. */
'use strict';
const APP = 'vocab-app';
const FONTS = 'vocab-fonts';
const FILES = ['./', 'app.js', 'style.css', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];
const ROOT = new URL('./', self.location).href;
const urls = FILES.map((f) => new URL(f, ROOT).href);

/** Download every file, then replace the saved copy in one go. A failed download changes nothing. */
async function refresh() {
  const fresh = await Promise.all(urls.map(async (u) => {
    const r = await fetch(u, { cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r;
  }));
  const cache = await caches.open(APP);
  let changed = false;
  for (let i = 0; i < urls.length && !changed; i++) {
    const old = await cache.match(urls[i]);
    changed = !old || !sameBytes(await old.arrayBuffer(), await fresh[i].clone().arrayBuffer());
  }
  if (changed) await Promise.all(urls.map((u, i) => cache.put(u, fresh[i])));
  return changed;
}
function sameBytes(a, b) {
  if (a.byteLength !== b.byteLength) return false;
  const x = new Uint8Array(a), y = new Uint8Array(b);
  return x.every((v, i) => v === y[i]);
}
/** When the saved copy was published (newest file), or null. */
async function version() {
  const cache = await caches.open(APP);
  const rs = await Promise.all(urls.map((u) => cache.match(u)));
  if (rs.some((r) => !r)) return null;
  const times = rs.map((r) => Date.parse(r.headers.get('last-modified') || '')).filter(Boolean);
  return times.length ? Math.max(...times) : 0;
}

self.addEventListener('install', (ev) => { ev.waitUntil(refresh().then(() => self.skipWaiting())); });
self.addEventListener('activate', (ev) => { ev.waitUntil(self.clients.claim()); });

self.addEventListener('message', (ev) => {
  const port = ev.ports[0];
  if (!port) return;
  ev.waitUntil((async () => {
    try {
      const changed = ev.data === 'refresh' ? await refresh() : false;
      port.postMessage({ ok: true, changed, version: await version() });
    } catch (err) { port.postMessage({ ok: false, error: String(err.message || err) }); }
  })());
});

self.addEventListener('fetch', (ev) => {
  const { request } = ev;
  if (request.method !== 'GET') return;
  const u = new URL(request.url);
  if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
    ev.respondWith((async () => {
      const cache = await caches.open(FONTS);
      const hit = await cache.match(request.url);
      if (hit) return hit;
      const r = await fetch(request);
      if (r.ok) await cache.put(request.url, r.clone());
      return r;
    })());
    return;
  }
  let key = u.origin + u.pathname;
  if (key === ROOT + 'index.html') key = ROOT;
  if (!urls.includes(key)) return; // word lists from GitHub and everything else: straight to the network
  ev.respondWith(caches.open(APP).then((c) => c.match(key)).then((hit) => hit || fetch(request)));
});
