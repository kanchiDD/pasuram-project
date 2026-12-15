// =============================================================
// pasuramFilm.js  →  js/render/pasuramFilm.js   (v4)
// Pasuram videos (e.g. the daily Margazhi Thiruppavai films).
//
// The list lives on R2, NOT in git, so a new day needs no code change:
//   https://audio.arulicheyal.org/films/pasuram_films.js
//   window.PASURAM_FILMS = { "474": { src, poster, label }, ... }
// It is loaded with a <script> tag (no CORS needed).
//
// numLinePlay() (globalAudio.js) calls filmBtn(global_no):
//   • list loaded, pasuram has a film → the 🎬 button
//   • list loaded, no film            → ""  (nothing added)
//   • list not loaded yet             → an empty slot, filled when it loads
// Tapping the button stops any pasuram audio and opens a floating
// player (same look as the story-page films). Starting pasuram audio
// pauses the video.
// Close: ✕ in the player bar, a tap on the dark area around the large
// player, or Esc. The large player always fits the screen height.
// Direct link (tree.html?p=474): that pasuram's 🎬 button glows.
// filmsReady() → Promise of the list (used by the home-page noticeboard).
//
// v4 – start date: an entry may carry "from": "2026-12-17" (India date). The film then
// shows only from 12:00 am India time (IST, +05:30) on that date – the 🎬 button, the
// player and the noticeboard. Films can be uploaded days ahead. A page left open
// over midnight gets the button at 12 am without a reload. Entries without "from"
// show at once (as before).
// =============================================================

const FILM_BASE = "https://audio.arulicheyal.org/";
const FILM_LIST = FILM_BASE + "films/pasuram_films.js";

let _films = null;          // null = not loaded yet; {} after load (even on failure)
let _readyDone;
const _ready = new Promise(r => { _readyDone = r; });
export function filmsReady() { return _ready; }

// Pasuram number from a direct link (?p=474) → its 🎬 button glows
const _glowNo = (() => {
  try { const v = new URLSearchParams(location.search).get("p"); return /^\d+$/.test(v || "") ? Number(v) : null; }
  catch (e) { return null; }
})();

// Glow style (needed before the player is ever opened)
(function _glowStyle() {
  if (typeof document === "undefined") return;
  const st = document.createElement("style");
  st.id = "pf-glow-style";
  st.textContent = `
    @keyframes pfGlow { 0% { box-shadow: 0 0 0 0 rgba(230,120,20,.85); } 100% { box-shadow: 0 0 0 11px rgba(230,120,20,0); } }
    .pf-btn.pf-glow { animation: pfGlow 1.2s ease-out 8; }`;
  (document.head || document.documentElement).appendChild(st);
})();

// ── Start date (v4) ──
function _startMs(f) {
  if (!f || !f.from) return 0;
  const t = Date.parse(String(f.from) + "T00:00:00+05:30");   // 12 am India time
  return isNaN(t) ? 0 : t;
}
function _live(f) { return !!(f && f.src) && Date.now() >= _startMs(f); }
function _liveList() {
  const out = {};
  Object.keys(_films || {}).forEach(k => { if (_live(_films[k])) out[k] = _films[k]; });
  return out;
}
// When the next film's 12 am comes while the page is open, fill its waiting slot.
function _scheduleNext() {
  const now = Date.now();
  const next = Object.values(_films || {}).map(_startMs).filter(t => t > now).sort((a, b) => a - b)[0];
  if (!next) return;
  setTimeout(() => { _fillSlots(); _scheduleNext(); }, Math.min(next - now + 1000, 2147000000));
}

function _esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// ── Load the list once (hour stamp so a new day shows within the hour) ──
(function _loadFilmList() {
  if (typeof document === "undefined") return;
  const d = new Date();
  const stamp = "" + d.getFullYear() + (d.getMonth() + 1) + d.getDate() + d.getHours();
  const s = document.createElement("script");
  s.src = FILM_LIST + "?h=" + stamp;
  s.async = true;
  s.onload  = () => { _films = window.PASURAM_FILMS || {}; _fillSlots(); _readyDone(_liveList()); _scheduleNext(); };
  s.onerror = () => { _films = {}; _fillSlots(); _readyDone({}); };
  (document.head || document.documentElement).appendChild(s);
})();

// ── The button (same size family as the green ▶ audio button) ──
function _btnHtml(no) {
  const f = _films && _films[String(no)];
  if (!_live(f)) return "";
  const label = f.label || "Video";
  return `<span class="pf-wrap" style="display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;margin:0 4px;line-height:1">
    <button class="pf-btn${Number(no) === _glowNo ? " pf-glow" : ""}" type="button" data-pf-no="${no}" onclick="_pfOpen(${Number(no)})"
      title="${_esc(label)}" aria-label="${_esc(label)}"
      style="background:#8a3b12;color:#fff;border:none;border-radius:50%;
             width:18px;height:18px;font-size:10px;cursor:pointer;
             line-height:1;padding:0;display:flex;align-items:center;justify-content:center">🎬</button>
    <span class="pf-sub" style="font-size:8px;color:#8a3b12;margin-top:2px;line-height:1;white-space:nowrap;font-weight:600">${_esc(label)}</span>
  </span>`;
}

export function filmBtn(globalNo) {
  if (globalNo == null) return "";
  const f = _films && _films[String(globalNo)];
  // not loaded yet, or a film that starts later (12 am IST on its "from" date) → a waiting slot
  if (_films === null || (f && f.src && !_live(f))) return `<span class="pf-slot" data-pf-no="${Number(globalNo)}"></span>`;
  return _btnHtml(globalNo);
}

function _fillSlots() {
  document.querySelectorAll(".pf-slot[data-pf-no]").forEach(el => {
    const f = _films && _films[el.getAttribute("data-pf-no")];
    if (f && f.src && !_live(f)) return;                     // starts later: keep the slot waiting
    const html = _btnHtml(el.getAttribute("data-pf-no"));
    if (html) el.outerHTML = html; else el.remove();
  });
}

// ── Floating player (built on first use; story.html look) ──
function _ensurePlayer() {
  let pip = document.getElementById("pfPip");
  if (pip) return pip;

  const st = document.createElement("style");
  st.id = "pf-style";
  st.textContent = `
    .pf-back { position: fixed; inset: 0; z-index: 99998; background: rgba(0,0,0,.6); display: none; }
    .pf-back.show { display: block; }
    .pf-pip { position: fixed; left: 10px; bottom: 20px; width: 42vw; max-width: 220px; z-index: 99999;
              background: #000; border-radius: 10px; overflow: hidden; box-shadow: 0 4px 16px rgba(0,0,0,.45); display: none; }
    .pf-pip.show { display: block; }
    /* large: as wide as fits, but never taller than the screen, so the ✕ bar always shows */
    .pf-pip.big { left: 50%; top: 50%; bottom: auto; transform: translate(-50%, -50%);
                  width: min(88vw, 420px, calc((100vh - 70px) * 9 / 16));
                  width: min(88vw, 420px, calc((100dvh - 70px) * 9 / 16)); max-width: none; }
    .pf-pip video { width: 100%; display: block; aspect-ratio: 9 / 16; background: #000; }
    .pf-pip-bar { display: flex; justify-content: space-between; align-items: center; background: #4a2c00; padding: 2px 4px 2px 8px; }
    .pf-pip-bar span { color: #fef0c0; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; }
    .pf-pip-bar button { background: none; border: none; color: #fef0c0; font-size: 18px; cursor: pointer;
                         min-width: 34px; height: 32px; padding: 0; line-height: 32px; }
    .pf-pip-bar .pf-x { font-size: 22px; font-weight: bold; }`;
  document.head.appendChild(st);

  const back = document.createElement("div");
  back.className = "pf-back";
  back.id = "pfBack";
  back.onclick = () => window._pfClose();          // tap outside the large player → close
  document.body.appendChild(back);

  pip = document.createElement("div");
  pip.className = "pf-pip";
  pip.id = "pfPip";
  pip.innerHTML = `
    <div class="pf-pip-bar">
      <span id="pfPipLabel"></span>
      <button type="button" onclick="_pfToggleSize()" title="Size" aria-label="Size">⤢</button>
      <button type="button" class="pf-x" onclick="_pfClose()" title="Close" aria-label="Close">✕</button>
    </div>
    <video id="pfPipVideo" controls playsinline preload="none"></video>`;
  document.body.appendChild(pip);
  return pip;
}

window._pfOpen = function (no) {
  const f = _films && _films[String(no)];
  if (!_live(f)) return;
  try { if (typeof window._gaStopAll === "function") window._gaStopAll(); } catch (e) {}
  const pip = _ensurePlayer();
  const v   = document.getElementById("pfPipVideo");
  document.getElementById("pfPipLabel").textContent = f.label || "";
  const src = FILM_BASE + f.src;
  if (v.getAttribute("src") !== src) {
    v.setAttribute("src", src);
    if (f.poster) v.setAttribute("poster", FILM_BASE + f.poster); else v.removeAttribute("poster");
  }
  pip.classList.add("show", "big");          // opens large so the captions can be read
  document.getElementById("pfBack").classList.add("show");
  document.querySelectorAll(".pf-btn.pf-glow").forEach(b => b.classList.remove("pf-glow"));
  const p = v.play();
  if (p && p.catch) p.catch(() => {});
};

window._pfClose = function () {
  const pip = document.getElementById("pfPip");
  const v   = document.getElementById("pfPipVideo");
  if (v) v.pause();
  if (pip) pip.classList.remove("show", "big");
  const back = document.getElementById("pfBack");
  if (back) back.classList.remove("show");
};

window._pfToggleSize = function () {
  const pip = document.getElementById("pfPip");
  if (!pip) return;
  const big = pip.classList.toggle("big");
  const back = document.getElementById("pfBack");
  if (back) back.classList.toggle("show", big);   // small player: page stays usable
};

// Esc closes the player (computers)
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { const pip = document.getElementById("pfPip"); if (pip && pip.classList.contains("show")) window._pfClose(); }
});

// Pasuram audio starting → pause the video (only one thing plays at a time)
window.addEventListener("ga-now-playing", (e) => {
  if (!e || !e.detail || !e.detail.url) return;
  const v = document.getElementById("pfPipVideo");
  if (v && !v.paused) v.pause();
});
