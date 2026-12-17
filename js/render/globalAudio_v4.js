import { t as uiText } from "../utils/uiStrings.js";
import { filmBtn } from "./pasuramFilm.js";
// =============================================================
// globalAudio.js  →  js/render/globalAudio.js
// v3 (17 Dec 2026): screen stays on while audio plays (released on Pause/Stop/end);
//   with the screen off, the next file no longer starts silent (fade needed animation frames).
// v4 (17 Dec 2026): screen off / minimised → the next file plays in the same <audio>
//   element (switching elements in the background could stop Play All between pasurams).
// ONE audio design for the whole site:
//   small round GREEN button, ▶ symbol, "Play" subscript below.
//   While playing: RED button, ■ symbol, "Stop" subscript.
//   Tap again to stop. Only one thing plays at a time.
//
// Levels:
//   inline  (pasuram)        → 18px circle, next to global_no
//   section (thaniyan/whole) → 26px circle, centered
//
// A button can hold ONE url or a QUEUE of urls (plays in order:
// thaniyan → pasuram 1 → pasuram 2 → …).
//
// R2 conventions:
//   thaniyans/thaniyan_{thaniyan_id}.mp3
//   pasurams/pasuram_{global_no}.mp3
// =============================================================

const AUDIO_BASE = "https://audio.arulicheyal.org";
export const THANIYAN_URL = id => `${AUDIO_BASE}/thaniyans/thaniyan_${id}.mp3`;
export const THANIYAN_SEC_URL = section_id => `${AUDIO_BASE}/thaniyans/thaniyan_${section_id}.mp3`;
export const PASURAM_URL  = no => `${AUDIO_BASE}/pasurams/pasuram_${no}.mp3`;

// Special sections (kootrirukkai 21 / madal 22,23) name their thaniyan file
// by thaniyan_id (22/23/24), NOT section_id. Everything else uses section_id.
const SPECIAL_THANIYAN = { 21: 22, 22: 23, 23: 24 };
export function thaniyanFileUrl(sectionId, thaniyanId) {
  const sp = SPECIAL_THANIYAN[Number(sectionId)];
  return THANIYAN_URL(sp || sectionId);
}

// id → { urls: [] }
const _registry = new Map();

// ═══════════════════════════════════════════════════════════════
//  ANADHYAYANA KALAM — audio play gate (PASURAM audio only).
//  Thaniyan URLs (/thaniyans/…) always play, all year. Pasuram URLs
//  (/pasurams/pasuram_<no>.mp3) are gated during Anadhyayana:
//   • non-margazhi → Ithara Prabandham only (sect-scoped)
//   • margazhi     → also Thiruppavai (474–503) & Thiruppalliyezhuchi (917–926)
//   • post-Anadhyayana → everything
//  Covers EVERY play path (tree pasuram / section-pathu "play all" /
//  voice / navboot) since all audio flows through _gaToggle or _playQueue.
//  Test hook: ?anadhi_test=YYYY-MM-DD or localStorage.anadhi_test
// ═══════════════════════════════════════════════════════════════
const _RECITAL_WORKER = "https://recitalworker.kanchitrust.workers.dev";
let _gAudioAna = null;   // { active, margazhi } — loaded once on module init
const _gAudioAnaReady = (function _loadGAudioAna() {
  let date = null;
  try { date = new URLSearchParams(location.search).get("anadhi_test"); } catch (e) {}
  if (!date) { try { date = localStorage.getItem("anadhi_test"); } catch (e) {} }
  if (!date) {
    const d = new Date();
    date = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  }
  return fetch(`${_RECITAL_WORKER}/recital/panchangam?date=${date}`)
    .then(r => r.ok ? r.json() : null)
    .then(p => { _gAudioAna = p ? { active: p.is_anadhyayana === 1, margazhi: p.is_margazhi === 1 } : { active:false, margazhi:false }; })
    .catch(() => { _gAudioAna = { active:false, margazhi:false }; });
})();

// Resolves once today's Anadhyayana status is known. play.html (opened from
// the PDF ▶ links) waits for this before enabling its button, so a tap can
// never get in before the rule is loaded. Nothing else needs it.
export function audioRulesReady() { return _gAudioAnaReady; }

function _pasuramQualified(no, ana, uSect, madam) {
  if (!ana || !ana.active) return true;
  if (ana.margazhi && ((no >= 474 && no <= 503) || (no >= 917 && no <= 926))) return true; // Thiruppavai / Thiruppalliyezhuchi
  if (no < 25001) return false;                               // 4000 → not Ithara
  const pSect = no < 32000 ? "T" : no < 52000 ? "V" : "VM";   // Ithara global-no ranges → sect
  return uSect === "V" ? (pSect === "V" || (pSect === "VM" && madam)) : (pSect === "T");
}
// true → the queue contains a non-qualified pasuram and must be blocked.
function _anaBlocksQueue(urls) {
  const ana = _gAudioAna;
  if (!ana || !ana.active) return false;
  const uSect = (localStorage.getItem("sect") || "T").toUpperCase();
  const madam = (localStorage.getItem("subsect") || "").toLowerCase() === "madam";
  for (const u of (Array.isArray(urls) ? urls : [urls])) {
    const m = String(u).match(/\/pasurams\/pasuram_(\d+)\.mp3/);   // pasuram URLs only; thaniyans pass
    if (m && !_pasuramQualified(Number(m[1]), ana, uSect, madam)) return true;
  }
  return false;
}
function _anaAudioNotice() {
  const ana = _gAudioAna || {};
  const ov = document.createElement("div");
  ov.style.cssText = "position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:99999;"
    + "max-width:88%;background:#fff6e0;color:#7a4d00;border:1px solid #e0c070;border-radius:12px;"
    + "padding:12px 16px;font-family:inherit;font-size:14px;box-shadow:0 6px 20px rgba(0,0,0,0.18);text-align:center";
  ov.innerHTML = ana.margazhi
    ? "\uD83D\uDE4F Adiyen, during Anadhyayana Kalam we can play Ithara Prabandham, and in Margazhi, Thiruppavai and Thiruppalliyezhuchi."
    : "\uD83D\uDE4F Adiyen, during Anadhyayana Kalam we can play only Ithara Prabandham.";
  document.body.appendChild(ov);
  setTimeout(() => ov.remove(), 4600);
}

// ── Cross-page playback state (Option B: resume on navigation) ──────
// The single <audio> dies on each full page load, so we persist the queue +
// position to sessionStorage and auto-resume on the next page. No service
// worker / caching involved — pure JS.
let _gaState  = { urls: [], idx: 0, label: "" };
let _gaNext   = null;
let _saveTimer = null;
// Double-buffering for gapless (butt-joined) sequential playback: two <audio>
// elements ping-pong so the next pasuram is fully loaded and starts the instant
// the current one ends — no src-swap reload gap.
// Triple-buffering: three <audio> elements rotate so TWO pasurams ahead are
// always fully preloaded — double the network runway before each swap, which
// is what closes the audible stitch gap between short pasurams.
const _GA_BUFFER_IDS = ["ga-player", "ga-player-2", "ga-player-3"];
let _gaActiveIdx = 0;                // index into _GA_BUFFER_IDS of the PLAYING buffer
let _gaRebindUI = null;              // set by ensureControlBar → rebinds seek UI on swap

function saveState() {
  try {
    const p = getPlayer();
    if (!_gaState.urls.length || !p || !p.src) { sessionStorage.removeItem("gaPlayback"); return; }
    sessionStorage.setItem("gaPlayback", JSON.stringify({
      urls: _gaState.urls, idx: Math.max(0, _gaState.idx - 1), label: _gaState.label,
      time: p.currentTime || 0, paused: p.paused
    }));
  } catch (e) {}
}
function clearState() { try { sessionStorage.removeItem("gaPlayback"); } catch (e) {} }

function setMediaSession(label) {
  if (!("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title:  label || "நாலாயிர திவ்யப்பிரபந்தம்",
      artist: "arulicheyal.org",
      album:  "Naalayira Divya Prabandham"
    });
    navigator.mediaSession.setActionHandler("play",  () => { const p = getPlayer(); p.play().catch(() => {}); updatePauseIcon(); });
    navigator.mediaSession.setActionHandler("pause", () => { getPlayer().pause(); updatePauseIcon(); });
    navigator.mediaSession.setActionHandler("stop",  () => stopAll());
    try { navigator.mediaSession.setActionHandler("nexttrack", () => { if (_gaNext) _gaNext(); }); } catch (e) {}
  } catch (e) {}
}

function _mkAudio(id) {
  let p = document.getElementById(id);
  if (!p) {
    p = document.createElement("audio");
    p.id = id;
    p.preload = "auto";
    p.style.display = "none";
    document.body.appendChild(p);
  }
  return p;
}
// Active buffer (what controls act on). getPlayer() stays the single entry point
// used everywhere; it just follows whichever buffer is currently active.
function getPlayer() {
  return _mkAudio(_GA_BUFFER_IDS[_gaActiveIdx]);
}
// The other (idle) buffer, used to preload the next file.
// Buffer sitting `offset` slots ahead of the active one in the rotation
// (offset 1 = next to play, offset 2 = the one after that).
function _bufferAt(offset) {
  return _mkAudio(_GA_BUFFER_IDS[(_gaActiveIdx + offset) % _GA_BUFFER_IDS.length]);
}

// ── Autoplay unlock ────────────────────────────────────────────
// Double-buffering plays the 2nd element programmatically on swap, which the
// browser blocks unless that element was activated by a user gesture. On the
// first user gesture we "unlock" both buffers with a tiny silent clip (no real
// content touched → no race with playback), so later programmatic play() works.
let _gaUnlocked = false;
const _SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=";
function _gaUnlockBuffers() {
  if (_gaUnlocked) return;
  _gaUnlocked = true;
  ["ga-player", "ga-player-2", "ga-player-3"].forEach(id => {
    const el = _mkAudio(id);
    if (el.getAttribute("src")) return;      // already has (real) content — don't disturb it
    try {
      el.muted = true;
      el.src = _SILENT_WAV;
      const revert = () => {
        try { el.pause(); } catch (e) {}
        el.muted = false;
        if (el.getAttribute("src") === _SILENT_WAV) el.removeAttribute("src");  // only if still the silent clip
      };
      const pr = el.play();
      if (pr && pr.then) pr.then(revert).catch(revert);
      else revert();
    } catch (e) { el.muted = false; }
  });
}
if (typeof document !== "undefined") {
  ["pointerdown", "touchend", "mousedown", "keydown"].forEach(ev =>
    document.addEventListener(ev, _gaUnlockBuffers, { capture: true, passive: true }));
}

// ── Button visual state ────────────────────────────────────────
function setBtnState(btn, playing) {
  if (!btn) return;
  const label = btn.parentElement?.querySelector(".ga-sub");
  if (playing) {
    btn.style.background = "#c0392b";     // red
    btn.textContent = "■";
    btn.classList.add("ga-playing");
    if (label) { label.textContent = uiText("stop"); label.style.color = "#c0392b"; }
  } else {
    btn.style.background = "#2e7d32";     // green
    btn.textContent = "▶";
    btn.classList.remove("ga-playing");
    if (label) { label.textContent = label.dataset.idle || uiText("playPlain"); label.style.color = "#2e7d32"; }
  }
}

// ── Now-playing notification (for highlighting the active pasuram) ──
// URLs already encode global_no, so we can derive "what's playing" for
// free — no offsets/master-file infrastructure needed for this.
function _parseGlobalNo(url) {
  if (!url) return null;
  const m = String(url).match(/\/pasurams\/pasuram_(\d+)\.mp3/);
  return m ? Number(m[1]) : null;
}
function _gaNotifyNow() {
  const url = _gaState.urls[_gaState.idx - 1];
  const global_no = _parseGlobalNo(url);
  try {
    window.dispatchEvent(new CustomEvent("ga-now-playing", { detail: { url, global_no, label: _gaState.label } }));
  } catch (e) {}
}
export function gaCurrentGlobalNo() {
  return _parseGlobalNo((_gaState.urls || [])[_gaState.idx - 1]);
}

// ── Auto-highlight (self-registering, works on EVERY page) ──────────
// Any element carrying data-global-no="<n>" gets .ga-highlight while
// pasuram n is playing. No per-page wiring needed — pages only need the
// data attribute on their pasuram containers.
(function _gaResumeBoot() {
  if (typeof window === "undefined" || window._gaResumeBooted) return;
  window._gaResumeBooted = true;
  window.addEventListener("DOMContentLoaded", () => {
    try {
      const raw = sessionStorage.getItem("gaPlayback");
      if (!raw || _gaState.urls.length) return;
      const s = JSON.parse(raw);
      if (!s || !Array.isArray(s.urls) || !s.urls.length) return;
      showAudioControls((s.label || uiText("nowPlaying")) + " " + uiText("tapToResume"));
      const bar = (typeof ensureControlBar === "function") ? ensureControlBar() : null;
      if (!bar) return;
      const resume = (ev) => {
        ev.stopPropagation();
        bar.removeEventListener("click", resume, true);
        _playQueue(s.urls, s.label, s.idx || 0, s.time || 0);
      };
      bar.addEventListener("click", resume, true);
    } catch (e) {}
  });
})();

(function _gaHighlightBoot() {
  if (typeof window === "undefined" || window._gaHighlightBooted) return;
  window._gaHighlightBooted = true;
  try {
    const st = document.createElement("style");
    st.id = "ga-highlight-style";
    st.textContent = "html body [data-global-no].ga-highlight, html body [data-global-no].ga-highlight *{background:#d9f2d9 !important;} html body [data-global-no].ga-highlight{transition:background .25s;}";
    document.head.appendChild(st);
  } catch (e) {}
  window.addEventListener("ga-now-playing", (e) => {
    document.querySelectorAll(".ga-highlight").forEach(el => el.classList.remove("ga-highlight"));
    const no = e && e.detail ? e.detail.global_no : null;
    if (no == null) return;
    const el = document.querySelector('[data-global-no="' + no + '"]');
    if (el) {
      el.classList.add("ga-highlight");
      try { el.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e2) {}
    }
  });
})();

function stopAll() {
  // Stop and clear BOTH buffers (double-buffering)
  ["ga-player", "ga-player-2", "ga-player-3"].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.pause(); el.src = ""; el.onended = null; el.onerror = null; try { el.volume = 1; } catch (e) {} }
  });
  _gaActiveIdx = 0;
  document.querySelectorAll(".ga-btn").forEach(b => setBtnState(b, false));
  hideAudioControls();
  _gaState = { urls: [], idx: 0, label: "" };
  clearState();
  try { window.dispatchEvent(new CustomEvent("ga-now-playing", { detail: { url: null, global_no: null, label: "" } })); } catch (e) {}
}

// ── Floating playback control bar (Pause / Stop) ───────────────────
// A shared bar so any queue playback (voice "play", play-all thaniyans,
// thousand, etc.) can be paused, resumed, or stopped.
function ensureControlBar() {
  let bar = document.getElementById("ga-controls");
  if (bar) return bar;
  bar = document.createElement("div");
  bar.id = "ga-controls";
  bar.style.cssText = "position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:99998;"
    + "display:none;align-items:center;gap:10px;background:#4A3728;color:#fff;border:1px solid #C9A84C;"
    + "border-radius:30px;padding:8px 12px 8px 16px;box-shadow:0 6px 20px rgba(0,0,0,0.35);font-family:inherit";
  // Two rows: (1) label + pause/stop, (2) seek slider + time readout.
  // The seek bar is how a listener scrubs past an included thaniyan.
  bar.style.flexDirection = "column";
  bar.style.alignItems = "stretch";
  bar.style.padding = "10px 16px";
  bar.style.gap = "6px";
  bar.innerHTML = `
    <div style="display:flex;align-items:center;gap:10px">
      <span id="ga-ctl-label" style="flex:1;font-size:13px;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">\u0b87\u0b9a\u0bc8 / Playing…</span>
      <button id="ga-ctl-pause" title="${uiText("pausePlain")}" style="width:38px;height:38px;border-radius:50%;border:none;background:#C9A84C;color:#3a2a18;font-size:16px;cursor:pointer">\u2225</button>
      <button id="ga-ctl-stop" title="${uiText("stop")}" style="width:38px;height:38px;border-radius:50%;border:none;background:#c0392b;color:#fff;font-size:14px;cursor:pointer">\u25A0</button>
    </div>
    <div style="display:flex;align-items:center;gap:8px">
      <span id="ga-ctl-cur" style="font-size:11px;color:#e8d9b5;min-width:34px;text-align:right">0:00</span>
      <input id="ga-ctl-seek" type="range" min="0" max="1000" value="0" step="1"
        style="flex:1;accent-color:#C9A84C;cursor:pointer;height:4px" />
      <span id="ga-ctl-dur" style="font-size:11px;color:#e8d9b5;min-width:34px">0:00</span>
    </div>`;
  document.body.appendChild(bar);
  bar.querySelector("#ga-ctl-pause").onclick = () => {
    const p = getPlayer();
    if (p.paused) { p.play().catch(() => {}); }
    else { p.pause(); }
    updatePauseIcon();
  };
  bar.querySelector("#ga-ctl-stop").onclick = () => stopAll();

  // ── Seek wiring ──────────────────────────────────────────────
  const seek = bar.querySelector("#ga-ctl-seek");
  const curE = bar.querySelector("#ga-ctl-cur");
  const durE = bar.querySelector("#ga-ctl-dur");
  let _seeking = false;
  const fmt = s => {
    if (!isFinite(s) || s < 0) s = 0;
    const m = Math.floor(s / 60), ss = Math.floor(s % 60);
    return m + ":" + (ss < 10 ? "0" : "") + ss;
  };
  // Seek acts on the ACTIVE buffer at the moment of interaction.
  seek.addEventListener("input", () => {
    _seeking = true; const p = getPlayer();
    if (p.duration) curE.textContent = fmt((seek.value / 1000) * p.duration);
  });
  seek.addEventListener("change", () => {
    const p = getPlayer();
    if (p.duration) { try { p.currentTime = (seek.value / 1000) * p.duration; } catch (e) {} }
    _seeking = false;
  });
  // The time/duration listeners must follow the active buffer across swaps.
  const _uiTimeUpdate = () => {
    const p = getPlayer();
    if (_seeking || !p.duration) return;
    seek.value = Math.round((p.currentTime / p.duration) * 1000) || 0;
    curE.textContent = fmt(p.currentTime);
    durE.textContent = fmt(p.duration);
  };
  const _uiLoadedMeta = () => {
    const p = getPlayer();
    durE.textContent = fmt(p.duration);
    if (!_seeking) { seek.value = 0; curE.textContent = "0:00"; }
  };
  let _uiBoundEl = null;
  _gaRebindUI = () => {
    const p = getPlayer();
    if (_uiBoundEl === p) return;
    if (_uiBoundEl) {
      _uiBoundEl.removeEventListener("timeupdate", _uiTimeUpdate);
      _uiBoundEl.removeEventListener("loadedmetadata", _uiLoadedMeta);
    }
    p.addEventListener("timeupdate", _uiTimeUpdate);
    p.addEventListener("loadedmetadata", _uiLoadedMeta);
    _uiBoundEl = p;
  };
  _gaRebindUI();
  return bar;
}
// ── Keep the screen on while audio plays (Screen Wake Lock) ────────
// A ghoshti reads along with the recital: while anything plays (Play All, a
// section, one pasuram) the phone's screen stays on, so it never sleeps in the
// middle. Released on Pause, Stop, or when the queue finishes — then the phone
// sleeps as usual. The browser drops the lock when the page is hidden, so it is
// asked for again when the page comes back. Browsers without it: no change.
let _gaWakeLock = null, _gaWakeWant = false;
function _gaWake(on) {
  _gaWakeWant = !!on;
  if (!("wakeLock" in navigator)) return;
  if (on) {
    if (_gaWakeLock || document.visibilityState !== "visible") return;
    navigator.wakeLock.request("screen").then(l => {
      if (!_gaWakeWant) { l.release().catch(() => {}); return; }
      _gaWakeLock = l;
      l.addEventListener("release", () => { if (_gaWakeLock === l) _gaWakeLock = null; });
    }).catch(() => {});
  } else if (_gaWakeLock) {
    const l = _gaWakeLock; _gaWakeLock = null;
    l.release().catch(() => {});
  }
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    const p = document.getElementById(_GA_BUFFER_IDS[_gaActiveIdx]);
    if (p && !p.paused && _gaState.urls.length) _gaWake(true);
    if (p && !p.paused) { try { p.volume = 1; } catch (e) {} }
  });
}

function updatePauseIcon() {
  const p = getPlayer();
  _gaWake(!p.paused && _gaState.urls.length > 0);
  const btn = document.getElementById("ga-ctl-pause");
  if (!btn) return;
  btn.textContent = p.paused ? "\u25B6" : "\u2225";
  btn.title = p.paused ? uiText("resume") : uiText("pausePlain");
}
function showAudioControls(label) {
  const bar = ensureControlBar();
  const lbl = bar.querySelector("#ga-ctl-label");
  if (lbl && label) lbl.textContent = label;
  bar.style.display = "flex";
  updatePauseIcon();
}
function hideAudioControls() {
  _gaWake(false);                          // finished or stopped: let the screen sleep again
  const bar = document.getElementById("ga-controls");
  if (bar) bar.style.display = "none";
}

// ── The single toggle used by every button ─────────────────────
window._gaToggle = function (id) {
  const btn  = document.getElementById(id);
  const data = _registry.get(id);
  if (!btn || !data || !data.urls.length) return;

  // Tapping the playing button stops it
  if (btn.classList.contains("ga-playing")) { stopAll(); return; }

  // Anadhyayana Kalam — block non-qualified pasuram audio (thaniyans pass)
  if (_anaBlocksQueue(data.urls)) { _anaAudioNotice(); return; }

  // Delegate to the double-buffered queue player for gapless (butt-joined)
  // playback; reset this button's state when the queue finishes naturally.
  const label = btn.getAttribute("data-ga-label") || uiText("nowPlaying");
  const ok = _playQueue(data.urls, label, 0, 0, true, () => setBtnState(btn, false));
  if (ok) setBtnState(btn, true);
};
window._gaStopAll = stopAll;

// ── Headless queue playback (voice "play" commands — no button needed) ──
// Plays a list of audio URLs in order, skipping any that fail, reusing the
// single shared <audio> player so it behaves exactly like the on-page buttons.
// Core queue player — persists state so it can resume across page loads.
function _playQueue(urls, label, startIdx, startTime, autoplay, onDone) {
  const list = (Array.isArray(urls) ? urls : [urls]).filter(Boolean);
  if (!list.length) return false;
  // Anadhyayana Kalam — block non-qualified pasuram audio (notice only on
  // user-initiated play; a cross-page restore is blocked silently).
  if (_anaBlocksQueue(list)) { if (autoplay !== false) _anaAudioNotice(); return false; }
  startIdx  = startIdx  || 0;
  startTime = startTime || 0;
  stopAll();
  _gaActiveIdx = 0;
  _gaState = { urls: list, idx: startIdx, label: label || "" };
  showAudioControls(label || uiText("nowPlaying"));
  setMediaSession(label);

  // Bind the per-queue handlers (pause/play icon, state-save) to a buffer.
  const bindHandlers = (p) => {
    p.onpause = () => { updatePauseIcon(); saveState(); };
    p.onplay  = () => { updatePauseIcon(); saveState(); };
    p.ontimeupdate = () => {
      if (!_saveTimer) _saveTimer = setTimeout(() => { _saveTimer = null; saveState(); }, 2000);
    };
  };

  // Preload a url into the given (idle) buffer so it's ready to play instantly.
  const preloadInto = (el, url) => {
    if (!el || !url) return;
    el.onended = null; el.onerror = null;
    if (el.src !== url) { el.src = url; try { el.load(); } catch (e) {} }
  };

  // Prime the first buffer + preload the second (next) buffer.
  const first = getPlayer();               // ga-player
  first.src = list[startIdx];
  try { first.load(); } catch (e) {}
  bindHandlers(first);
  if (typeof _gaRebindUI === "function") _gaRebindUI();
  if (startIdx + 1 < list.length) preloadInto(_bufferAt(1), list[startIdx + 1]);
  if (startIdx + 2 < list.length) preloadInto(_bufferAt(2), list[startIdx + 2]);

  _gaState.idx = startIdx + 1;             // idx = the NEXT file to advance to
  _gaNotifyNow();

  // Advance to the already-preloaded idle buffer (butt-join: play instantly).
  // Invariant: _gaState.idx = index of the file to play NEXT (currently playing = idx-1).
  const advance = () => {
    if (_gaState.idx >= list.length) { hideAudioControls(); clearState(); if (typeof onDone === "function") onDone(); return; }
    // Screen off / browser minimised: stay on the SAME <audio> element and just give it
    // the next file. Phone browsers keep one element playing in the background, but a
    // switch to another (idle, preloaded) element there can fail silently — Play All
    // then stops between pasurams. A tiny gap is the price; on screen it is gapless.
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      const cur = getPlayer();
      cur.onended = advance;
      cur.onerror = advance;               // skip a bad file, keep going
      try { cur.volume = 1; } catch (e) {}
      cur.src = list[_gaState.idx];
      cur.play().catch(() => {});          // now playing index _gaState.idx
      _gaState.idx++;
      saveState();
      _gaNotifyNow();
      // keep the two-ahead lookahead right for when the screen comes back
      if (_gaState.idx < list.length) preloadInto(_bufferAt(1), list[_gaState.idx]);
      if (_gaState.idx + 1 < list.length) preloadInto(_bufferAt(2), list[_gaState.idx + 1]);
      return;
    }
    const oldActive = getPlayer();
    oldActive.onended = null; oldActive.onerror = null;
    oldActive.onpause = null; oldActive.onplay = null; oldActive.ontimeupdate = null;
    oldActive.pause();

    // Swap: the idle buffer (already holding list[_gaState.idx]) becomes active.
    // Rotate: the buffer one slot ahead (already holding list[_gaState.idx],
    // preloaded two steps ago) becomes active.
    _gaActiveIdx = (_gaActiveIdx + 1) % _GA_BUFFER_IDS.length;
    const p = getPlayer();
    p.muted = false;                       // in case the unlock step left it muted
    bindHandlers(p);
    p.onended = advance;
    p.onerror = advance;                   // skip a bad file, keep going
    if (typeof _gaRebindUI === "function") _gaRebindUI();

    // Short fade-in (~60ms) to soften the onset of the next pasuram so the join
    // isn't abrupt. Harmless no-op on iOS (which locks .volume at 1).
    // Screen off / page hidden: the browser runs no animation frames, so a fade
    // that waits for them would leave the next pasuram at volume 0 (silent —
    // "Play All stops when the phone sleeps"). Then it plays at full volume at once.
    const _hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    try { p.volume = _hidden ? 1 : 0; } catch (e) {}
    p.play().catch(() => {});              // now playing index _gaState.idx
    if (!_hidden) {
      const _t0 = (typeof performance !== "undefined" ? performance.now() : Date.now());
      const _fadeIn = () => {
        const now = (typeof performance !== "undefined" ? performance.now() : Date.now());
        const k = Math.min(1, (now - _t0) / 60);
        try { p.volume = k; } catch (e) {}
        if (k < 1 && getPlayer() === p) requestAnimationFrame(_fadeIn);
        else { try { p.volume = 1; } catch (e) {} }
      };
      requestAnimationFrame(_fadeIn);
      // safety: if the screen goes off during the 60 ms fade, finish it anyway
      setTimeout(() => { try { if (p.volume < 1) p.volume = 1; } catch (e) {} }, 300);
    }

    _gaState.idx++;                        // idx now = next-to-play (currently playing = idx-1)
    saveState();
    _gaNotifyNow();

    // Preload the following file into the now-idle buffer.
    // oldActive is now the free buffer two slots ahead of the new active one —
    // load it with the pasuram two-ahead, keeping the 2-deep lookahead full.
    if (_gaState.idx + 1 < list.length) preloadInto(oldActive, list[_gaState.idx + 1]);
  };

  // Start the first file (honouring resume position).
  first.onended = advance;
  first.onerror = advance;
  if (startTime && startIdx === (_gaState.idx - 1)) {
    first.onloadedmetadata = () => { try { first.currentTime = startTime; } catch (e) {} first.play().catch(() => {}); };
  } else {
    first.play().catch(() => {});
  }
  saveState();

  _gaNext = () => { const p = getPlayer(); p.onended = null; advance(); };
  if (autoplay === false) { first.pause(); updatePauseIcon(); }
  return true;
}

export function playUrls(urls, label) {
  return _playQueue(urls, label, 0, 0, true);
}
export function stopPlayback() { stopAll(); }

// The queue a play button was built with (Play All / Play full), so the PDF
// edition can hand the same list to play.html. Nothing on the site needs it.
export function queueUrls(id) {
  const d = _registry.get(id);
  return d ? d.urls.slice() : null;
}

// Global pothu thaniyan audio queue for a sect. Madam recites Kesavarya
// (thaniyan_k.mp3) before the Vadakalai pothu (thaniyan_v.mp3).
//   Thenkalai      → [t]
//   Vadakalai      → [v]
//   Vadakalai Madam→ [k, v]
export function globalThaniyanUrls(sect, subsect) {
  const s = (sect || "T").toUpperCase();
  const isMadam = (subsect || "").toLowerCase() === "madam";
  if (s === "V" && isMadam) return [THANIYAN_URL("k"), THANIYAN_URL("v")];
  if (s === "V")            return [THANIYAN_URL("v")];
  return [THANIYAN_URL("t")];
}

// ── ONE builder ────────────────────────────────────────────────
// size: "sm" (inline pasuram) | "lg" (thaniyan / section)
// label: idle subscript text ("Play", "Play All")
export function audioBtn(id, urls, size = "sm", label = uiText("playPlain")) {
  _registry.set(id, { urls: Array.isArray(urls) ? urls : [urls] });
  const d    = size === "lg" ? 26 : 18;
  const fs   = size === "lg" ? 12 : 9;
  const lfs  = size === "lg" ? 10 : 8;
  // label omitted (empty) → no subscript, just the green circle
  const sub  = label
    ? `<span class="ga-sub" data-idle="${label}"
        style="font-size:${lfs}px;color:#2e7d32;margin-top:2px;line-height:1">${label}</span>`
    : "";
  return `<span class="ga-wrap" style="display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;margin:0 4px;line-height:1">
    <button id="${id}" class="ga-btn" type="button" onclick="_gaToggle('${id}')"
      style="background:#2e7d32;color:#fff;border:none;border-radius:50%;
             width:${d}px;height:${d}px;font-size:${fs}px;cursor:pointer;
             line-height:1;padding:0;display:flex;align-items:center;justify-content:center">▶</button>
    ${sub}
  </span>`;
}

// ── Centered, label-less green ▶ (the ONE look used everywhere) ──
// centerPlayBtn : plays a single url (thaniyan / pasuram)
// centerQueueBtn: plays a queue (section Play All) — same look
export function centerPlayBtn(id, url) {
  return `<div class="ga-center" style="display:flex;justify-content:center;margin:3px 0 5px">${audioBtn(id, url, "sm", uiText("playPlain"))}</div>`;
}
export function centerQueueBtn(id, urls) {
  return `<div class="ga-center" style="display:flex;justify-content:center;margin:3px 0 5px">${audioBtn(id, urls, "sm", uiText("playAllPlain"))}</div>`;
}

// ── Pasuram number + play on ONE line (no extra row) ──
// numberHtml : the view's own number markup (e.g. "<b>927</b>")
// The number pins to the left; the small green ▶ (with Play/Stop
// subscript that flips green→red automatically) centers on the SAME line.
export function numLinePlay(numberHtml, id, url, hasAudio) {
  const btn  = hasAudio ? audioBtn(id, url, "sm", uiText("playPlain")) : "";
  const film = filmBtn(_parseGlobalNo(url));   // 🎬 video beside ▶ when this pasuram has one
  return `<div class="ga-numline" style="display:flex;align-items:center;min-height:24px">
    <span style="flex:0 0 auto">${numberHtml}</span>
    <span style="flex:1;display:flex;justify-content:center;align-items:flex-start">${btn}${film}</span>
  </div>`;
}

// ── Section Play All (data-driven) ──
// Builds a queue from ONLY the audio items in this section:
//   section thaniyan (if it has audio) → each pasuram that has audio.
// Returns "" when the section has no audio at all, so the button appears
// on its own the moment has_audio is set in the DB — no .js changes needed.
export function sectionAudioUrls(sectionId, thaniyanData, pasuramData) {
  const rows = Array.isArray(thaniyanData)
    ? thaniyanData
    : (thaniyanData?.thaniyan || thaniyanData?.data || thaniyanData?.rows || []);
  const urls = [];
  const secThan = (rows || []).find(t => t.type === "section" && t.has_audio);
  if (secThan) urls.push(thaniyanFileUrl(secThan.section_id || sectionId, secThan.thaniyan_id));
  // Regular pasurams AND special segments (madal/kootrirukkai) share the same
  // shape: rows with global_no + has_audio, file pasuram_{global_no}.mp3.
  const pas = normalizeSegments(pasuramData);
  for (const p of pas) { if (p && p.has_audio && p.global_no != null) urls.push(PASURAM_URL(p.global_no)); }
  return urls;
}

// Accepts an array, or the {rows:[...]}/{data:[...]}/{pasurams:[...]}/{segments:[...]}
// shapes that madal/kootrirukkai data may arrive in, and returns a flat row array.
function normalizeSegments(d) {
  if (!d) return [];
  if (Array.isArray(d)) return d;
  return d.rows || d.data || d.pasurams || d.segments || d.lines || [];
}
export function sectionPlayAll(sectionId, thaniyanData, pasuramData) {
  // Only show Play All when the section has at least one recorded PASURAM.
  // A section with only a thaniyan already shows the thaniyan's own button,
  // so a "Play All" there would be redundant/misleading.
  const pas = normalizeSegments(pasuramData);
  const pasUrls = [];
  for (const p of pas) { if (p && p.has_audio && p.global_no != null) pasUrls.push(PASURAM_URL(p.global_no)); }
  if (!pasUrls.length) return "";
  const rows = Array.isArray(thaniyanData)
    ? thaniyanData
    : (thaniyanData?.thaniyan || thaniyanData?.data || thaniyanData?.rows || []);
  const secThan = (rows || []).find(t => t.type === "section" && t.has_audio);
  const queue = [];
  if (secThan) queue.push(thaniyanFileUrl(secThan.section_id || sectionId, secThan.thaniyan_id));
  queue.push(...pasUrls);
  return centerQueueBtn("ga-sec-" + (sectionId || "x"), queue);
}

// ── Full-Thousand Play (data-driven) ──
// Slightly bigger green ▶ that plays the whole thousand in order:
// "Play full" (bold) with the thousand name below in a subtle font.
// urls is the accumulated audio queue for that thousand; "" if none.
export function thousandPlayAll(thousandId, thousandName, urls) {
  if (!urls || !urls.length) return "";
  const id = "ga-thousand-" + thousandId;
  _registry.set(id, { urls: Array.isArray(urls) ? urls : [urls] });
  const nameHtml = thousandName
    ? `<span style="font-size:11px;color:#8a6a30;font-weight:400;margin-top:1px;line-height:1.1">${thousandName}</span>`
    : "";
  return `<div class="ga-thousand" style="display:flex;justify-content:center;margin:14px 0 22px">
    <span class="ga-wrap" style="display:inline-flex;flex-direction:column;align-items:center;line-height:1.15">
      <button id="${id}" class="ga-btn" type="button" onclick="_gaToggle('${id}')"
        style="background:#2e7d32;color:#fff;border:none;border-radius:50%;
               width:30px;height:30px;font-size:15px;cursor:pointer;
               line-height:1;padding:0;display:flex;align-items:center;justify-content:center">▶</button>
      <span class="ga-sub" data-idle="${uiText("playFull")}"
        style="font-size:12px;color:#2e7d32;margin-top:3px;line-height:1.1;font-weight:600">${uiText("playFull")}</span>
      ${nameHtml}
    </span>
  </div>`;
}

// ── Special sections (kootrirukkai / madal) ──
// These are single recorded works, NOT per-pasuram rows. The thaniyan file
// is named by thaniyan_id (22/23/24), and the work by its global_no
// (2672/2673/2674). Mirrors SECTION_AUDIO_MAP in newSpecial.js — keep in
// sync if those files ever change. Keyed by both section_id and work global_no.
const SPECIAL_AUDIO = {
  21:   { thaniyan: 22, work: 2672 },  // திருவெழுகூற்றிருக்கை
  2672: { thaniyan: 22, work: 2672 },
  22:   { thaniyan: 23, work: 2673 },  // சிறியதிருமடல்
  2673: { thaniyan: 23, work: 2673 },
  23:   { thaniyan: 24, work: 2674 },  // பெரியதிருமடல்
  2674: { thaniyan: 24, work: 2674 }
};
export function specialSectionUrls(sectionId) {
  const m = SPECIAL_AUDIO[Number(sectionId)];
  if (!m) return [];
  return [
    `${AUDIO_BASE}/thaniyans/thaniyan_${m.thaniyan}.mp3`,
    `${AUDIO_BASE}/pasurams/pasuram_${m.work}.mp3`
  ];
}
export function specialSectionPlayAll(sectionId) {
  const urls = specialSectionUrls(sectionId);
  if (!urls.length) return "";
  return centerQueueBtn("ga-sec-" + sectionId, urls);
}

// ── Compatibility wrappers (existing renderer imports keep working) ──
export function inlinePlayBtn(id, url) {
  return audioBtn(id, url, "sm", "");
}
export function sectionListenBtn(id, url) {
  return centerPlayBtn(id, url);
}
export function sectionQueueBtn(id, urls) {
  return centerQueueBtn(id, urls);
}
// ── Per-page audio (Option 1) ───────────────────────────────────────────────
// Audio plays on the page it was started on and stops on navigation. No
// cross-page resume (that needs a native app to work cleanly with the back
// button). Stop the player when leaving so nothing lingers in bfcache.
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => { try { stopAll(); } catch (e) {} });
}