/* ================= PASURAM NOTES =================
   Draws the ¹ ² ³ marks in a pasuram's text as small raised numbers and shows
   that pasuram's notes underneath, in a smaller font:
       ¹ information note
       ² (பா) recital note  (பாடாந்தரம் — how it is recited)
   Works on every page by itself: any element carrying data-global-no="<n>"
   (the same marker the audio highlight uses) is decorated when it appears.
   The notes list is fetched once, only when a page actually shows a mark.
   Loaded by js/layout.js. Notes keep a fixed small size (11.5px) whatever the
   text-size setting; only the pasuram itself grows.
   v3: a reader who has chosen another script gets the notes in that script
   from the i18n worker (text_script). A note edited since it was converted
   comes back in Tamil marked raw, and is shown letter by letter in the
   reader's script (js/utils/translitLive.js) until transliterate_db.py runs.
   ================================================== */
(function () {
  if (window.__pasuramNotes) return;
  window.__pasuramNotes = true;

  const API = "https://cdnaalayiram-api.kanchitrust.workers.dev/api/pasuram-notes";
  const API_I18N = "https://workeri18n.kanchitrust.workers.dev/api/pasuram-notes";
  const SCRIPTS = ["te", "ml", "kn", "deva", "iast", "gu", "bn"];
  const SELF = (document.currentScript && document.currentScript.src) || (location.origin + "/js/pasuramNotes.js");

  // the reader's script, or "" for Tamil (same key every screen reads)
  function readerScript() {
    let s = "";
    try { s = (localStorage.getItem("script") || "").toLowerCase(); } catch (e) {}
    if (s === "hi") s = "deva";
    return SCRIPTS.includes(s) ? s : "";
  }

  let liveP = null;
  function liveTranslit() {
    if (!liveP) {
      liveP = import(new URL("./utils/translitLive.js", SELF).href)
        .then(m => m.translitLive)
        .catch(() => null);
    }
    return liveP;
  }
  const SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹";
  const MARK_RE = /[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g;
  const HAS_MARK = /[⁰¹²³⁴⁵⁶⁷⁸⁹]/;

  // "(பா)" — பாடாந்தரம் / पाठान्तरम् — in the reader's script
  const PAA = { ta: "பா", deva: "पा", hi: "पा", te: "పా", kn: "ಪಾ", ml: "പാ", bn: "পা", gu: "પા", iast: "pā" };
  function paaLabel() {
    return PAA[readerScript()] || PAA.ta;
  }

  const fromSup = s => parseInt(s.split("").map(c => SUP.indexOf(c)).join(""), 10);
  const esc = t => String(t == null ? "" : t).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  /* ---------- style: smaller than the pasuram, but clear ---------- */
  const st = document.createElement("style");
  st.textContent = `
    .pn-mark{font-size:.6em;vertical-align:super;line-height:0;font-weight:700;color:#a0522d;margin:0 1px;}
    /* fixed size: the A+ / A- text-size buttons enlarge the pasuram, never the notes */
    .pn-notes{margin:6px 0 2px;padding-top:4px;border-top:1px dashed #d8c08a;
              font-size:11.5px !important;font-weight:600;line-height:1.5;color:#5a3d00;text-align:left;}
    .pn-notes *{font-size:11.5px !important;line-height:1.5 !important;}
    .pn-note{display:flex;gap:5px;align-items:baseline;margin:1px 0;}
    .pn-note .pn-no{color:#a0522d;font-weight:700;min-width:.9em;}
    .pn-note .pn-paa{color:#8b0000;font-weight:700;white-space:nowrap;}
  `;
  document.head.appendChild(st);

  /* ---------- notes list, fetched once ---------- */
  let notesP = null;
  function getNotes() {
    if (!notesP) {
      const sc = readerScript();
      notesP = fetch(sc ? API_I18N + "?script=" + sc : API)
        .then(r => (r.ok ? r.json() : { notes: [] }))
        .then(async d => {
          const raw = sc ? (d.notes || []).filter(x => x.raw) : [];
          if (raw.length) {
            const tl = await liveTranslit();
            if (tl) raw.forEach(x => { x.t = tl(x.t, sc); });
          }
          const m = new Map();
          (d.notes || []).forEach(x => {
            const g = String(x.g);
            if (!m.has(g)) m.set(g, []);
            m.get(g).push(x);
          });
          return m;
        })
        .catch(() => new Map());
    }
    return notesP;
  }

  /* ---------- wrap the marks in one pasuram element ---------- */
  function wrapMarks(el) {
    const found = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: n =>
        HAS_MARK.test(n.nodeValue) && !n.parentElement.closest(".pn-notes, .pn-mark, script, style, textarea, input")
          ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);

    nodes.forEach(node => {
      const text = node.nodeValue;
      const frag = document.createDocumentFragment();
      let last = 0, m;
      MARK_RE.lastIndex = 0;
      while ((m = MARK_RE.exec(text)) !== null) {
        if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
        const sup = document.createElement("sup");
        sup.className = "pn-mark";
        sup.textContent = String(fromSup(m[0]));
        frag.appendChild(sup);
        found.push(fromSup(m[0]));
        last = m.index + m[0].length;
      }
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      node.parentNode.replaceChild(frag, node);
    });

    // marks already wrapped on an earlier pass still count
    el.querySelectorAll("sup.pn-mark").forEach(s => {
      const n = parseInt(s.textContent, 10);
      if (!found.includes(n)) found.push(n);
    });
    return found;
  }

  async function decorate(el) {
    const g = el.getAttribute("data-global-no");
    if (!g) return;
    el.dataset.pn = "1";

    if (!HAS_MARK.test(el.textContent) && !el.querySelector("sup.pn-mark")) return;

    const marks = wrapMarks(el);
    if (!marks.length) return;

    const list = ((await getNotes()).get(String(g)) || [])
      .filter(x => marks.includes(Number(x.n)))
      .sort((a, b) => a.n - b.n);

    const old = el.querySelector(":scope > .pn-notes");
    if (old) old.remove();
    if (!list.length) return;

    const paa = paaLabel();
    const box = document.createElement("div");
    box.className = "pn-notes";
    box.innerHTML = list.map(x =>
      `<div class="pn-note"><span class="pn-no">${esc(x.n)}</span>` +
      (x.k ? `<span class="pn-paa">(${esc(paa)})</span>` : "") +
      `<span class="pn-text">${esc(x.t)}</span></div>`
    ).join("");
    el.appendChild(box);
  }

  /* ---------- find pasurams as pages render them ---------- */
  function scan() {
    document.querySelectorAll("[data-global-no]").forEach(el => {
      if (el.dataset.pn === "1") return;
      // only the outermost element of a pasuram (inner play buttons etc. are skipped)
      const outer = el.parentElement && el.parentElement.closest("[data-global-no]");
      if (outer && outer.getAttribute("data-global-no") === el.getAttribute("data-global-no")) {
        el.dataset.pn = "1";
        return;
      }
      decorate(el);
    });
  }

  let timer = null;
  const later = () => { clearTimeout(timer); timer = setTimeout(scan, 120); };

  function start() {
    scan();
    new MutationObserver(later).observe(document.body, { childList: true, subtree: true });
  }

  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);
})();
