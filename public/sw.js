/**
 * ForgeStudio production app-shell Service Worker.
 * Strictly same-origin (zero external requests) and version-scoped so a new
 * deploy evicts stale bundles automatically before clients load newer schemas.
 */
const CACHE = 'forgestudio-shell-2.0.0'
const PRECACHE = [
  '/',
  '/index.html',
  '/privacy.html',
  '/manifest.webmanifest',
  '/THIRD_PARTY_NOTICES.txt',
  '/icons/favicon-32.png?v=2',
  '/icons/icon-192.png?v=2',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  // Network-first to avoid stale shell vs new storage schema; fallback to cache when offline.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone()
          void caches
            .open(CACHE)
            .then((c) => c.put(req, copy))
            .catch(() => {})
        }
        return res
      })
      .catch(() =>
        caches.match(req).then((cached) => {
          if (cached) return cached
          if (req.mode === 'navigate') {
            return caches.match('/index.html').then((idx) => idx ?? new Response('', { status: 503 }))
          }
          return new Response('', { status: 504, statusText: 'Offline or aborted' })
        }),
      ),
  )
})
