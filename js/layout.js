/* ================= LANDSCAPE FIX (injected via JS — bypasses SW cache) ================= */
(function () {
  const style = document.createElement('style');
  style.textContent = `
    @media (max-width: 900px) and (orientation: landscape) {
      .nav { display: none !important; }
      .hamburger { display: block !important; }
      .mobile-menu { overflow-y: auto; padding-top: 10px; padding-bottom: 20px; }
      .header { padding: 6px 10px !important; }
      .center-block img { height: 40px !important; }
      .site-title { font-size: 14px !important; }
      .content { padding: 0 12px; margin: 10px auto; }
      .cover { min-height: unset !important; padding: 10px 0; }
    }
  `;
  document.head.appendChild(style);
})();

/* ================= SECT FETCH PATCH ================= */
/* Auto-appends &sect= to all Cloudflare worker API calls */
/* Reads sect from localStorage (set at registration)     */
(function patchFetchForSect() {
  const WORKER_DOMAINS = ['workers.dev', 'kanchitrust'];
  const _origFetch = window.fetch;
  window.fetch = function(url, opts) {
    if (typeof url === 'string') {
      const isWorkerCall = WORKER_DOMAINS.some(d => url.includes(d));
      if (isWorkerCall && !url.includes('sect=')) {
        const sect = localStorage.getItem('sect') || 'T';
        const sep  = url.includes('?') ? '&' : '?';
        url = `${url}${sep}sect=${sect}`;
      }
      /* Madam (Ahobila) sub-sect: appended AFTER sect so cache keys
         are consistent (…&sect=V&subsect=madam). Only sent when the
         user is Madam — everyone else's URLs are unchanged. */
      if (isWorkerCall && !url.includes('subsect=')) {
        if ((localStorage.getItem('subsect') || '') === 'madam') {
          const sep2 = url.includes('?') ? '&' : '?';
          url = `${url}${sep2}subsect=madam`;
        }
      }
    }
    return _origFetch.call(this, url, opts);
  };
})();

function loadLayout() {

  /* ================= HEADER ================= */
  fetch("components/header.html?v=" + Date.now())
    .then(response => {
      if (!response.ok) {
        throw new Error("Header not found: " + response.status);
      }
      return response.text();
    })
    .then(html => {
      const headerEl = document.getElementById("header");

      if (headerEl) {
        headerEl.innerHTML = html;
        console.log("✅ Header loaded");

        // attach menu AFTER header is injected
        attachMenuHandlers();
        initPuzzleFab();
      } else {
        console.error("❌ #header element missing in HTML");
      }
    })
    .catch(err => {
      console.error("❌ HEADER LOAD ERROR:", err);
    });


  /* ================= FOOTER ================= */
  fetch("components/footer.html")
    .then(response => {
      if (!response.ok) {
        throw new Error("Footer not found: " + response.status);
      }
      return response.text();
    })
    .then(html => {
      const footerEl = document.getElementById("footer");

      if (footerEl) {
        footerEl.innerHTML = html;
        console.log("✅ Footer loaded");
      } else {
        console.error("❌ #footer element missing in HTML");
      }
    })
    .catch(err => {
      console.error("❌ FOOTER LOAD ERROR:", err);
    });
}


/* ========================= */
/* 🔥 GLOBAL MENU FUNCTION */
/* ========================= */

function attachMenuHandlers() {

  window.toggleMenu = function () {

    const menu = document.getElementById("mobileMenu");
    const overlay = document.getElementById("overlay");

    if (!menu || !overlay) {
      console.warn("⚠️ Menu or overlay missing");
      return;
    }

    const isOpen = menu.classList.contains("show");

    if (isOpen) {
      menu.classList.remove("show");
      overlay.classList.remove("show");
    } else {
      menu.classList.add("show");
      overlay.classList.add("show");
    }
  };

}


/* ========================= */
/* DAILY PUZZLE FLOATING BUTTON */
/* ========================= */
/* The markup and CSS live in components/header.html, but the logic has
   to sit here: a <script> inserted through innerHTML is parsed and never
   executed, which is the same reason toggleMenu is attached out here
   rather than inline. Called once the header has landed. */

function initPuzzleFab() {

  const fab = document.getElementById("pzFab");
  if (!fab) return;

  /* The reader's own date, not UTC \u2014 the puzzle should turn over at
     their midnight. */
  const d = new Date();
  const today = d.getFullYear() + "-" +
                String(d.getMonth() + 1).padStart(2, "0") + "-" +
                String(d.getDate()).padStart(2, "0");

  const get = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };

  /* Never on the puzzle page itself. */
  if (/\/puzzle\.html/i.test(location.pathname)) return;

  /* Dismissed comes back tomorrow rather than never: one tap should
     quiet it for the day, not remove it for good. */
  if (get("pzFabHidden") === today) return;

  if (get("pzDone:" + today)) {
    const pip = document.getElementById("pzPip");
    const lab = document.getElementById("pzLabel");
    if (pip) pip.className = "pz-pip done";
    if (lab) lab.textContent = "Today\u2019s puzzle \u2014 done";
  }

  fab.classList.add("show");

  const hide = document.getElementById("pzHide");
  if (hide) {
    hide.addEventListener("click", e => {
      e.preventDefault();
      set("pzFabHidden", today);
      fab.classList.remove("show");
    });
  }
}

/* ================= PASURAM NOTES ================= */
/* Loads js/pasuramNotes.js on every page: it styles the ¹ ² ³ marks in a  */
/* pasuram's text and shows that pasuram's notes (பா) underneath.          */
(function loadPasuramNotes() {
  if (document.querySelector('script[data-pasuram-notes]')) return;
  const s = document.createElement('script');
  s.src = '/js/pasuramNotes.js?v=3';
  s.defer = true;
  s.setAttribute('data-pasuram-notes', '1');
  document.head.appendChild(s);
})();

/* ================= AUTO REFRESH AFTER A PUSH ================= */
/* A page left open in the background never sees a new push. When the      */
/* reader comes back, the files this page is made of are compared with the */
/* site's (only their fingerprints travel, not the files). If one changed: */
/*   away 3 hours or more, and nothing going on  → the page refreshes      */
/*   otherwise                                   → a small "Refresh" bar   */
/* Never while sound plays, a lesson runs, the microphone was used or      */
/* something is typed; and only the bar on pages where a place could be    */
/* lost (recital, ghoshti, puzzle ...). No push step or setting is needed. */
(function autoRefresh() {
  const AWAY = 3 * 3600e3, GAP = 10 * 60e3, ONLY_BAR = /^\/(recital|recital-setup|ghoshti|puzzle|ramanama|register|spinner|update-acharya)/i;
  if (window.top !== window || !window.fetch) return;

  /* what is going on in the page */
  const sounds = new Set(); let mic = false;
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { sounds.add(this); return play.apply(this, arguments); };
  const md = navigator.mediaDevices;
  if (md && md.getUserMedia) { const g = md.getUserMedia.bind(md); md.getUserMedia = c => { mic = true; return g(c); }; }
  function busy() {
    for (const a of sounds) { if (a.paused || a.ended) sounds.delete(a); else return true; }
    if (mic) return true;
    try { if (typeof lrStop === "function" && playing !== "idle") return true; } catch (e) {}     /* the Learn page */
    return [...document.querySelectorAll("textarea, input")].some(i =>
      !/^(range|checkbox|radio|hidden|button|submit|color)$/.test(i.type) && i.value !== i.defaultValue);
  }

  /* fingerprints: file → mark, as this page was loaded */
  let marks = null, last = 0, awayFrom = 0, looking = false, found = false;
  async function mark(url, cache) {
    /* Cloudflare adds its own counter line to a page when it is opened, not when it is
       fetched: so a page's text is always fetched, never taken as it was opened. */
    if (!/\.(js|css)$/.test(url.split("?")[0])) cache = "no-cache";
    const r = await fetch(url, { cache: cache });
    if (!r.ok) return null;
    const tag = r.headers.get("etag");
    if (tag) return tag.replace(/^W\//, "");
    if (/\.(js|css)$/.test(url.split("?")[0])) return null;
    const t = await r.text(); let h = 0;
    for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
    return t.length + ":" + h;
  }
  async function marksOf(urls, cache) {
    const out = new Map(), q = [...urls];
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (q.length) { const u = q.shift(); try { const m = await mark(u, cache); if (m) out.set(u, m); } catch (e) {} }
    }));
    return out;
  }
  function files() {
    const own = performance.getEntriesByType("resource").map(r => r.name)
      .filter(u => u.startsWith(location.origin + "/") && /\.(js|css|html)$/.test(u.split("?")[0]) && !/service-worker|-sw\.js/.test(u));
    return new Set([location.href.split("#")[0], ...own]);
  }
  window.addEventListener("load", () => setTimeout(async () => { marks = await marksOf(files(), "force-cache"); last = Date.now(); }, 5000));

  async function look(away) {
    if (found) { act(away); return; }
    if (!marks || looking || Date.now() - last < GAP || navigator.onLine === false) return;
    looking = true; last = Date.now();
    try {
      const now = await marksOf(marks.keys(), "no-cache");
      for (const [u, m] of now) if (marks.get(u) !== m) { found = true; break; }
    } finally { looking = false; }
    if (found) act(away);
  }
  function act(away) {
    if (busy()) { setTimeout(() => act(0), 60e3); return; }          /* wait till it is over, then only the bar */
    if (away >= AWAY && !ONLY_BAR.test(location.pathname)) {
      let t = 0; try { t = +sessionStorage.getItem("arRefreshed") || 0; } catch (e) {}
      if (Date.now() - t > GAP) { try { sessionStorage.setItem("arRefreshed", Date.now()); } catch (e) {} location.reload(); return; }
    }
    bar();
  }
  function bar() {
    if (document.getElementById("arBar")) return;
    const b = document.createElement("div");
    b.id = "arBar"; b.lang = "en"; b.setAttribute("role", "status");
    b.style.cssText = "position:fixed;top:calc(8px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);z-index:10000;display:flex;align-items:center;gap:8px;width:max-content;max-width:94vw;box-sizing:border-box;background:#4a2c00;color:#fff;border-radius:12px;padding:6px 6px 6px 14px;font:600 14px Arial,sans-serif;box-shadow:0 3px 14px #0006";
    b.innerHTML = '<span style="white-space:nowrap">New version is ready</span><button type="button" style="min-height:40px;border:0;border-radius:9px;background:#f5c242;color:#2a1a00;font:700 14px Arial,sans-serif;padding:0 16px;cursor:pointer">Refresh</button><button type="button" aria-label="Later" style="min-width:40px;min-height:40px;border:0;background:none;color:#fff;font-size:18px;cursor:pointer">\u2715</button>';
    b.children[1].onclick = () => location.reload();
    b.children[2].onclick = () => b.remove();
    document.body.appendChild(b);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { awayFrom = Date.now(); return; }
    look(awayFrom ? Date.now() - awayFrom : 0);
  });
  window.addEventListener("pageshow", e => { if (e.persisted) look(awayFrom ? Date.now() - awayFrom : 0); });
  setInterval(() => { if (!document.hidden && !document.getElementById("arBar")) look(0); }, 30 * 60e3);
})();
