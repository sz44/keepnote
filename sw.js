// Cache only the authenticated application shell, never API data or login pages.
const cacheName = 'keepnote-shell-v2'
const assets = ['/', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png']

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName)
    for (const path of assets) {
      const response = await fetch(path, {credentials:'include', redirect:'error', cache:'no-store'})
      if (!response.ok || response.headers.get('X-Keepnote') !== 'shell')
        throw Error('App installation failed')
      await cache.put(path, response)
    }
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('keepnote-shell-') && key !== cacheName) await caches.delete(key)
    }
    if (self.registration.navigationPreload) await self.registration.navigationPreload.disable()
    await self.clients.claim()
  })())
})

// Launch from this profile's installed shell. Login redirects and errors must
// never replace it. A successful refresh is used on the next launch.
async function load(event, request, key) {
  const cached = await caches.match(key, {cacheName})
  if (cached) {
    const refresh = fetch(key, {credentials:'include', redirect:'manual', cache:'no-store'})
    event.waitUntil(refresh.then(async response => {
      if (response.ok && response.headers.get('X-Keepnote') === 'shell') {
        const cache = await caches.open(cacheName)
        await cache.put(key, response)
      }
    }).catch(() => {}))
    return cached
  }
  const response = await fetch(request)
  if (response.ok && response.headers.get('X-Keepnote') === 'shell') {
    const copy = response.clone()
    event.waitUntil(caches.open(cacheName).then(cache => cache.put(key, copy)).catch(() => {}))
  }
  return response
}

// Android delivers a POST. Render an unsaved preview locally without putting
// shared text into URLs, server logs, or the offline shell cache.
async function receiveShare(event) {
  const form = await event.request.formData()
  const fields = ['title','text','url'].map(k => String(form.get(k) || ''))
  const encoded = encodeURIComponent(JSON.stringify(fields))
  const shell = await load(event, new Request(new URL('/', self.location.origin), {
    credentials:'include', redirect:'manual', cache:'no-store'
  }), '/')
  if (!shell.ok || shell.headers.get('X-Keepnote') !== 'shell')
    return new Response('Open Keepnote and sign in before sharing again.', {status:401})
  const html = (await shell.text()).replace('<html ', '<html data-share="'+encoded+'" ')
  return new Response(html, {headers:{
    'Content-Type':'text/html; charset=utf-8',
    'Content-Security-Policy':shell.headers.get('Content-Security-Policy'),
    'Cache-Control':'no-store'
  }})
}

self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (request.mode === 'navigate' && request.method === 'POST' && url.pathname === '/share') {
    event.respondWith(receiveShare(event))
    return
  }
  const shortcut = url.pathname === '/' && ['?action=search','?action=new'].includes(url.search)
  if (request.method !== 'GET' || (url.search && !shortcut)) return
  const key = url.pathname === '/index.html' ? '/' : url.pathname
  if (assets.includes(key)) event.respondWith(load(event,request,key))
})
