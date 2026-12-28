const CACHE_NAME = 'anita-rent-pwa-v41';

const APP_SHELL = [
  './',
  './index.html',
  './config.js',
  './no-login.js',
  './date-dmy.js',
  './caps-input.js?v=20261202a',
  './sarv-qr.js?v=20261123a',
  './app-docs.js?v=20261228a',
  './app-okcredit.js?v=20261228a',
  './app-scanner.js?v=20261228b',
  './app-staff-vault.js?v=20261228b',
  './manifest.json?v=anita2',
  './icons/icon-192.png?v=anita2',
  './icons/icon-512.png?v=anita2',
  './icons/icon-maskable-192.png?v=anita2',
  './icons/icon-maskable-512.png?v=anita2',
  './icons/apple-touch-icon.png?v=anita2',
  './icons/logo-anita-godown.png?v=anita2',
  './icons/logo-docs-vault.png?v=docs1',
  './icons/logo-ok-credit.png?v=okc1',
  './icons/upi-scanner-satinder.jpg?v=upi1',
  './icons/logo-staff-salary.png?v=stf1',
  './icons/logo-vault-safe.png?v=vlt1',
  './icons/logo-cam-scanner.png?v=scan1',
  './icons/screenshot-mobile.png?v=anita2',
  './icons/screenshot-wide.png?v=anita2'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async cache => {
      await Promise.allSettled(
        APP_SHELL.map(url =>
          fetch(url, { cache: 'reload' }).then(res => {
            if (res && res.ok) return cache.put(url, res);
          })
        )
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys =>
        Promise.all(
          keys
            .filter(key => key !== CACHE_NAME)
            .map(key => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  if (
    url.hostname.endsWith('supabase.co') ||
    url.pathname.includes('/rest/v1/') ||
    (url.hostname === '127.0.0.1' && url.port === '3080')
  ) {
    return;
  }

  if (url.origin !== self.location.origin) {
    if (url.hostname === 'cdnjs.cloudflare.com') {
      event.respondWith(
        caches.match(req).then(cached => {
          if (cached) return cached;
          return fetch(req).then(res => {
            if (res && res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then(cache => cache.put(req, copy));
            }
            return res;
          }).catch(() => cached || new Response('', { status: 503 }));
        })
      );
    }
    return;
  }

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(cache => cache.put('./index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html').then(r => r || caches.match('./')))
    );
    return;
  }

  event.respondWith(
    fetch(req)
      .then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then(r => r || new Response('', { status: 503 })))
  );
});
