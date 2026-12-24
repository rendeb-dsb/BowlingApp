'use strict';

// CacheStorage is shared by all GitHub Pages apps on this origin.
// Ownership includes both the application name and the exact registration directory.
const SCOPE = new URL(self.registration.scope);
const PREFIX = 'bowling-pwa:' + encodeURIComponent(SCOPE.href) + ':';
const CACHE = PREFIX + 'b1v79';
const CORE = ['./', './index.html', './manifest.webmanifest', './sqlite-worker.js']
  .map(path => new URL(path, SCOPE).href);
const OPTIONAL = ['./icons/bowling.svg', './images/bowling-home.png',
  ...['top','high','lane'].flatMap(view=>['up','down'].map(state=>'./images/pin-'+view+'-'+state+'.png'))]
  .map(path => new URL(path, SCOPE).href);
const OWN_FILES = new Set([...CORE, ...OPTIONAL]);

function ownedCache(name) {
  return name.startsWith(PREFIX) && /^b1v[0-9]+$/.test(name.slice(PREFIX.length));
}

function ownFile(url) {
  const canonical = new URL(url);
  canonical.search = '';
  canonical.hash = '';
  return OWN_FILES.has(canonical.href) ? canonical.href : null;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const fresh = url => new Request(url, {cache: 'reload', redirect: 'error'});
    await cache.addAll(CORE.map(fresh));
    // Missing artwork/icons must not prevent installation or activation.
    await Promise.allSettled(OPTIONAL.map(url => cache.add(fresh(url))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => ownedCache(name) && name !== CACHE)
      .map(name => caches.delete(name)));
    // Leave unscoped legacy caches and every other application's cache alone.
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const key = ownFile(request.url);
  // Do not intercept sibling applications, unknown paths (including nested apps),
  // third-party SQLite dependencies, or the service worker script itself.
  if (!key) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    let response;
    try {
      response = await fetch(request, {cache: 'no-store'});
    } catch (error) {
      // Look up only our own exact asset. Never return HTML for a missing script.
      const cached = await cache.match(key);
      if (cached) return cached;
      throw error;
    }
    if (response.ok && !response.redirected && response.url && ownFile(response.url) === key) {
      try { await cache.put(key, response.clone()); } catch (_) { /* use the network response */ }
    }
    return response;
  })());
});
