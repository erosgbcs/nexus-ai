const CACHE_NAME = 'nexus-ai-shell-v4';
const APP_SHELL = ['/', '/index.html', '/styles.css', '/app.js', '/office.js', '/manifest.webmanifest', '/favicon.svg', '/logo.svg', '/logo-mark.svg', '/logo-mark.png', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/apple-touch-icon.png', '/privacy.html', '/terms.html', '/legal.css', '/sprites/office-dev.png', '/sprites/office-bun.png', '/sprites/office-phones.png', '/sprites/office-glasses.png'];
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim())));
// Network first so a new deployment is picked up immediately; the cache is only an offline fallback.
// API calls are never cached or answered offline, so the app can never show data that was not saved.
self.addEventListener('fetch', event => {
 const req=event.request, url=new URL(req.url);
 if(req.method!=='GET'||url.origin!==self.location.origin||url.pathname.startsWith('/api/')) return;
 event.respondWith(fetch(req).then(res=>{if(res.ok){const copy=res.clone();caches.open(CACHE_NAME).then(cache=>cache.put(req,copy));}return res;}).catch(()=>caches.match(req).then(cached=>cached||caches.match('/index.html'))));
});
