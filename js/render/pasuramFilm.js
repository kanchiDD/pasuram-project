// =============================================================
// pasuramFilm.js  →  js/render/pasuramFilm.js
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
// =============================================================

const FILM_BASE = "https://audio.arulicheyal.org/";
const FILM_LIST = FILM_BASE + "films/pasuram_films.js";

let _films = null;          // null = not loaded yet; {} after load (even on failure)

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
  s.onload  = () => { _films = window.PASURAM_FILMS || {}; _fillSlots(); };
  s.onerror = () => { _films = {}; _fillSlots(); };
  (document.head || document.documentElement).appendChild(s);
})();

// ── The button (same size family as the green ▶ audio button) ──
function _btnHtml(no) {
  const f = _films && _films[String(no)];
  if (!f || !f.src) return "";
  const label = f.label || "Video";
  return `<span class="pf-wrap" style="display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;margin:0 4px;line-height:1">
    <button class="pf-btn" type="button" data-pf-no="${no}" onclick="_pfOpen(${Number(no)})"
      title="${_esc(label)}" aria-label="${_esc(label)}"
      style="background:#8a3b12;color:#fff;border:none;border-radius:50%;
             width:18px;height:18px;font-size:10px;cursor:pointer;
             line-height:1;padding:0;display:flex;align-items:center;justify-content:center">🎬</button>
    <span class="pf-sub" style="font-size:8px;color:#8a3b12;margin-top:2px;line-height:1;white-space:nowrap;font-weight:600">${_esc(label)}</span>
  </span>`;
}

export function filmBtn(globalNo) {
  if (globalNo == null) return "";
  if (_films === null) return `<span class="pf-slot" data-pf-no="${Number(globalNo)}"></span>`;
  return _btnHtml(globalNo);
}

function _fillSlots() {
  document.querySelectorAll(".pf-slot[data-pf-no]").forEach(el => {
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
    .pf-pip { position: fixed; left: 10px; bottom: 20px; width: 42vw; max-width: 220px; z-index: 99999;
              background: #000; border-radius: 10px; overflow: hidden; box-shadow: 0 4px 16px rgba(0,0,0,.45); display: none; }
    .pf-pip.show { display: block; }
    .pf-pip.big { left: 50%; bottom: 50%; transform: translate(-50%, 50%); width: 88vw; max-width: 420px; }
    .pf-pip video { width: 100%; display: block; aspect-ratio: 9 / 16; background: #000; }
    .pf-pip-bar { display: flex; justify-content: space-between; align-items: center; background: #4a2c00; padding: 3px 6px; }
    .pf-pip-bar span { color: #fef0c0; font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; }
    .pf-pip-bar button { background: none; border: none; color: #fef0c0; font-size: 16px; cursor: pointer; padding: 0 5px; }`;
  document.head.appendChild(st);

  pip = document.createElement("div");
  pip.className = "pf-pip";
  pip.id = "pfPip";
  pip.innerHTML = `
    <div class="pf-pip-bar">
      <span id="pfPipLabel"></span>
      <button type="button" onclick="_pfToggleSize()" title="Size">⤢</button>
      <button type="button" onclick="_pfClose()" title="Close">✕</button>
    </div>
    <video id="pfPipVideo" controls playsinline preload="none"></video>`;
  document.body.appendChild(pip);
  return pip;
}

window._pfOpen = function (no) {
  const f = _films && _films[String(no)];
  if (!f || !f.src) return;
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
  const p = v.play();
  if (p && p.catch) p.catch(() => {});
};

window._pfClose = function () {
  const pip = document.getElementById("pfPip");
  const v   = document.getElementById("pfPipVideo");
  if (v) v.pause();
  if (pip) pip.classList.remove("show", "big");
};

window._pfToggleSize = function () {
  const pip = document.getElementById("pfPip");
  if (pip) pip.classList.toggle("big");
};

// Pasuram audio starting → pause the video (only one thing plays at a time)
window.addEventListener("ga-now-playing", (e) => {
  if (!e || !e.detail || !e.detail.url) return;
  const v = document.getElementById("pfPipVideo");
  if (v && !v.paused) v.pause();
});
