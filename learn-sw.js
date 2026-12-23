// learn-sw.js — lets saved Learn lessons open without internet.
// It looks after the Learn page only (addresses that begin with /learn) and is
// started only when a learner presses "Save for offline". The rest of the site never
// passes through it. With internet the page always comes fresh from the site and the
// saved copy is renewed; the saved copy is used only when the net does not answer.
// The recordings and the lesson itself are kept by js/learn.js.

const SHELL = "learn-shell";
let offlineAt = 0;                                       // when the net last failed to answer

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", e => {
  const r = e.request, url = new URL(r.url);
  if (r.method !== "GET" || url.origin !== location.origin) return;
  const page = r.mode === "navigate";
  if (page && !/^\/learn(\.html)?$/.test(url.pathname)) return;
  e.respondWith(answer(r, page ? "/learn" : url.pathname, page));
});

async function answer(r, key, page) {
  const box = await caches.open(SHELL), saved = await box.match(key);
  if (!saved) return fetch(r);
  if (!page && Date.now() - offlineAt < 30000) return saved;
  try {
    const res = await Promise.race([fetch(r), new Promise((ok, no) => setTimeout(() => no(Error("slow")), 5000))]);
    if (res.ok) {                                         // header.html is answered from /components/header: kept as a plain copy
      keep(box, key, res.clone());
    }
    if (res.status >= 500) return saved;
    return res;
  } catch (err) { offlineAt = Date.now(); return saved; }
}

async function keep(box, key, res) {
  try { await box.put(key, new Response(await res.arrayBuffer(), { headers: { "content-type": res.headers.get("content-type") || "text/html" } })); } catch (err) {}
}
