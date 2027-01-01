/* =========================================================================
 * SmartLead 2W — Progressive Web App Service Worker
 * Strategy:
 *   - HTML navigations & manifest: Network-First (instant GitHub updates,
 *     seamless offline fallback when showroom signal drops)
 *   - Icons & CDN libraries (Tailwind, SheetJS, Fonts): Stale-While-Revalidate
 *   - API / external actions (Apps Script, WhatsApp, tel:): Never intercepted
 * NOTE: Never clears localStorage or IndexedDB user data.
 * ========================================================================= */

const CACHE_PREFIX = 'smartlead-2w-pwa-';
const CACHE_NAME = `${CACHE_PREFIX}v1`;

// Core files to attempt precaching (failures on optional icons are ignored safely)
const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './icon-512-maskable.png'
];

// External hosts safe for stale-while-revalidate caching
const CACHEABLE_CDN_HOSTS = [
  'cdn.tailwindcss.com',
  'cdn.jsdelivr.net',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
];

/**
 * Install handler: safely caches available app shell files without failing
 * if optional PNG icons have not been uploaded yet.
 */
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE_NAME);
      await Promise.allSettled(
        PRECACHE_URLS.map(async (url) => {
          try {
            const req = new Request(url, { cache: 'no-cache' });
            const res = await fetch(req);
            if (res && res.ok) {
              await cache.put(url, res);
            }
          } catch (err) {
            // Skip missing optional asset cleanly so SW still activates
          }
        })
      );
    } catch (err) {
      // Fail gracefully if Cache Storage is unavailable
    }
    await self.skipWaiting();
  })());
});

/**
 * Activate handler: removes older SmartLead cache versions only.
 */
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
    } catch (err) {
      // Ignore cleanup errors
    }
    await self.clients.claim();
  })());
});

/**
 * Determines whether a request is safe for cache storage.
 */
function isCacheableResponse(res) {
  return res && (res.status === 200 || res.type === 'opaque');
}

/**
 * Fetch handler: routes HTML/manifest as Network-First so GitHub Pages
 * updates appear automatically on next launch.
 */
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (err) {
    return;
  }

  // Never intercept non-HTTP schemes, Google Sheets API, or WhatsApp redirects
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
  if (
    url.hostname.includes('script.google.com') ||
    url.hostname.includes('script.googleusercontent.com') ||
    url.hostname === 'wa.me' ||
    url.hostname.includes('whatsapp.com')
  ) {
    return;
  }

  const isSameOrigin = url.origin === self.location.origin;
  const isNav = req.mode === 'navigate';
  const isAppShellFile = isSameOrigin && (
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('/index.html') ||
    url.pathname.endsWith('/manifest.json') ||
    url.pathname.endsWith('/smartlead-2w.html')
  );

  // 1) Network-First for HTML navigations & manifest.json (keeps updates fresh)
  if (isNav || isAppShellFile) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const fresh = await fetch(new Request(req.url, { cache: 'no-cache' }));
        if (fresh && fresh.ok) {
          cache.put(req, fresh.clone()).catch(() => {});
          if (isNav) {
            cache.put('./index.html', fresh.clone()).catch(() => {});
          }
        }
        return fresh;
      } catch (err) {
        const cachedExact = await cache.match(req);
        if (cachedExact) return cachedExact;
        if (isNav) {
          return (
            (await cache.match('./index.html')) ||
            (await cache.match('./')) ||
            new Response('Offline — please reconnect once to load SmartLead 2W.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain;charset=utf-8' }
            })
          );
        }
        throw err;
      }
    })());
    return;
  }

  // 2) Stale-While-Revalidate for same-origin icons & allowed CDN assets
  const isAllowedCdn = CACHEABLE_CDN_HOSTS.includes(url.hostname);
  if (isSameOrigin || isAllowedCdn) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(req);
      const networkFetch = fetch(req)
        .then((res) => {
          if (isCacheableResponse(res)) {
            cache.put(req, res.clone()).catch(() => {});
          }
          return res;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(networkFetch);
        return cached;
      }
      const fresh = await networkFetch;
      if (fresh) return fresh;
      return new Response('', { status: 504, statusText: 'Offline' });
    })());
  }
});

/**
 * Message handler: supports manual "Update" and skipWaiting activation
 * without ever clearing user CRM storage.
 */
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (data.type === 'CLEAR_APP_CACHE') {
    event.waitUntil((async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX))
          .map((key) => caches.delete(key))
      );
    })());
  }
});
