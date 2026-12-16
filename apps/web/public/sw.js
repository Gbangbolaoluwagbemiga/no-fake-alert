/* No Fake Alert service worker: installable app, offline fallback, cached circuits, deal push notifications.
 * Never caches API or RPC responses (deal state must always be live), only same-origin static files. */
const VERSION = "nfa-v3";
const STATIC = `${VERSION}-static`;
const PAGES = `${VERSION}-pages`;
const PRECACHE = ["/offline", "/icons/icon-192.png", "/icons/badge-96.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(STATIC).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const isStatic = (url) => url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/");
// Only what a page itself loads. The prover's Web Worker scripts and its wasm fetches go straight to
// the network: served from here, bb.js never started its proof on a cross-origin-isolated page.
const PAGE_ASSETS = new Set(["script", "style", "font", "image", "manifest"]);
// importScripts inside a worker also has destination "script"; its referrer is the worker's own URL.
const fromWorker = (req) => req.referrer.includes("/_next/static/");
const isCircuit = (url) => url.pathname.startsWith("/circuits/");

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // API, RPC, fonts CDN: straight to the network

  if (req.mode === "navigate") {
    // Network first (slow networks get 8 s), then the last good copy, then the offline page.
    e.respondWith((async () => {
      const cache = await caches.open(PAGES);
      try {
        const res = await Promise.race([fetch(req), new Promise((_, rej) => setTimeout(() => rej(new Error("slow")), 8000))]);
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch {
        return (await cache.match(req)) ?? (await caches.match("/offline")) ?? Response.error();
      }
    })());
    return;
  }

  if (isCircuit(url)) {
    // Circuits keep their URL across updates, and a stale circuit makes proofs the verifier
    // rejects. So: revalidate (a cheap 304 when unchanged), and use the cached copy only offline.
    e.respondWith((async () => {
      const cache = await caches.open(STATIC);
      try {
        const res = await fetch(req, { cache: "no-cache" });
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch {
        return (await cache.match(req)) ?? Response.error();
      }
    })());
    return;
  }

  if (isStatic(url) && PAGE_ASSETS.has(req.destination) && !fromWorker(req)) {
    // Hashed bundles never change under one URL: cache first, so repeat visits on a slow
    // network load from the phone.
    e.respondWith((async () => {
      const cached = await caches.match(req);
      if (cached) return cached;
      const res = await fetch(req);
      if (res.ok) (await caches.open(STATIC)).put(req, res.clone());
      return res;
    })());
  }
});

self.addEventListener("push", (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = { title: "No Fake Alert", body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(data.title || "No Fake Alert", {
    body: data.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-96.png",
    tag: data.tag,
    data: { url: data.url || "/market" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/market";
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = wins.find((w) => new URL(w.url).pathname === url);
    return open ? open.focus() : self.clients.openWindow(url);
  })());
});
