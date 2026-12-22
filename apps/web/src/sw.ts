/// <reference lib="webworker" />
// The service worker: the app shell from the precache (so the app opens without a network), the
// last answers of the read-only API calls (so Overblik, Lager, the products and Beredskab can be
// read offline), photos that have been seen, and push notifications. Built by vite-plugin-pwa
// (injectManifest), which fills in self.__WB_MANIFEST.
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: (string | { url: string; revision: string | null })[] };

const API_CACHE = 'shelfkeeper-api';
const PHOTO_CACHE = 'shelfkeeper-photos';
const PHOTOS_KEPT = 300;
/** The answers kept for offline reading; never anything that changes data. */
const CACHED_API = /^\/api\/(me|items|overview|settings|preparedness)(\/|$|\?)/;
/** How long to wait for the server before showing what was saved. */
const NETWORK_TIMEOUT_MS = 5000;

self.addEventListener('install', () => void self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
// Every page is index.html (the routes are in the hash).
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html'), { denylist: [/^\/api\//, /^\/photos\//] }));

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (CACHED_API.test(url.pathname + url.search)) event.respondWith(networkFirst(event.request));
  else if (url.pathname.startsWith('/photos/')) event.respondWith(photo(event.request));
});

/**
 * The server's answer, kept with the time it came; without a network, after 5 s or when the server
 * is down behind its proxy (5xx), the kept one, marked with that time in `x-shelfkeeper-offline` so the app can say how old it is.
 */
async function networkFirst(request: Request): Promise<Response> {
  const cache = await caches.open(API_CACHE);
  let failed: Response | undefined;
  try {
    const response = await withTimeout(fetch(request), NETWORK_TIMEOUT_MS);
    if (response.ok) {
      const headers = new Headers(response.headers);
      headers.set('x-shelfkeeper-saved', new Date().toISOString());
      await cache.put(request, new Response(await response.clone().blob(), { status: response.status, headers }));
    } else if (response.status === 401) {
      // signed out: nothing of theirs stays on the phone
      await caches.delete(API_CACHE);
      await caches.delete(PHOTO_CACHE);
    }
    if (response.status < 500) return response;
    failed = response;
  } catch {
    /* no network, or too slow */
  }
  const saved = await cache.match(request);
  if (!saved) return failed ?? offlineError();
  const headers = new Headers(saved.headers);
  headers.set('x-shelfkeeper-offline', saved.headers.get('x-shelfkeeper-saved') ?? '');
  return new Response(await saved.blob(), { status: saved.status, headers });
}

/** Photos never change (each has its own id): the saved one first, else the network. */
async function photo(request: Request): Promise<Response> {
  const cache = await caches.open(PHOTO_CACHE);
  const saved = await cache.match(request);
  if (saved) return saved;
  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(request, response.clone());
      const keys = await cache.keys();
      for (const old of keys.slice(0, Math.max(0, keys.length - PHOTOS_KEPT))) await cache.delete(old);
    }
    return response;
  } catch {
    return new Response(null, { status: 504 });
  }
}

function offlineError(): Response {
  return new Response(JSON.stringify({ error: { code: 'offline', message: 'Ingen forbindelse, og intet gemt at vise' } }), {
    status: 503,
    headers: { 'content-type': 'application/json', 'x-shelfkeeper-offline': '' },
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

// Push: the server sends { title, body, url }. A tap opens the app (or brings it forward) there.
self.addEventListener('push', (event) => {
  const data = (() => {
    try {
      return event.data?.json() as { title?: string; body?: string; url?: string; tag?: string };
    } catch {
      return { body: event.data?.text() };
    }
  })();
  event.waitUntil(
    self.registration.showNotification(data?.title || 'Shelfkeeper', {
      body: data?.body ?? '',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: data?.tag,
      data: { url: data?.url || '/#/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data as { url?: string })?.url || '/#/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const client = open[0];
      if (client) {
        await client.focus();
        return client.navigate(url);
      }
      return self.clients.openWindow(url);
    })(),
  );
});
