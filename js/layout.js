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
  s.src = '/js/pasuramNotes.js?v=1';
  s.defer = true;
  s.setAttribute('data-pasuram-notes', '1');
  document.head.appendChild(s);
})();
