// munnadiAudio.js  →  js/render/munnadiAudio.js
// Play button for each part of the Munnadi Pinnadi page.
// v2 (29 Dec 2026): speed choice (Normal / 1.25x / 1.5x) beside every Play button, one
//   choice for the whole page, remembered on the phone. The last lines stay at normal speed.
// v3 (29 Dec 2026): Play All for a pathu and for a full section. The button shows only when
//   every recording in it is ready. Marking and speed follow all through a Play All.
// v5 (31 Dec 2026): thaniyans. A full section or a pathu begins with the thaniyan of its
//   prabandham; one thirumozhi alone starts straight with munnadi pinnadi. The
//   Play All of a full thousand begins with the pothu thaniyan (by sect), then each
//   prabandham with its own thaniyan, as in the site's full-thousand play.
// v6 (1 Jan 2027): every full thousand and the full 4000 begin with the pothu thaniyan,
//   once, also where the thousand has one prabandham only (4th thousand). Its button no
//   longer shares its id with the Play All of Thiruvaimozhi.
//
// A button shows by itself only where munnadi_publish.py has put a recording on
// audio.arulicheyal.org/munnadi/ (index.json lists them), so new works need no
// change here. The line being recited is marked while it plays.
//
// Playing is done by the site's one player (globalAudio.js): Pause / Stop bar,
// one sound at a time, and the Anadhyayana Kalam rule. The rule and the player
// know a recording by "/pasurams/pasuram_<no>.mp3" in its address, so the part's
// first pasuram is added after a "#" (that piece is never sent to the server).

import { audioBtn, audioRulesReady, thaniyanFileUrl, globalThaniyanUrls } from "./globalAudio.js";
import { t as uiText } from "../utils/uiStrings.js";

const MP_BASE = "https://audio.arulicheyal.org/munnadi/";
let mpList = null;                 // promise of the list, asked for once
const mpLines = new Map();         // part → promise of its line times
let mpFilling = false;

function mpLoad() {
  if (!mpList) {
    mpList = fetch(MP_BASE + "index.json", { cache: "no-cache" })
      .then(r => { if (!r.ok) throw Error(r.status); return r.json(); })
      .then(j => j.items || {})
      .catch(() => { mpList = null; return {}; });
  }
  return mpList;
}

// ── Speed: the reader's choice, for munnadi pinnadi recordings only ──
const MP_SPEEDS = [1, 1.25, 1.5];
let mpSpeed = 1;
try { const v = Number(localStorage.getItem("mpSpeed")); if (MP_SPEEDS.includes(v)) mpSpeed = v; } catch (e) {}
function mpRate(p, v) {
  if (!p || p.playbackRate === v) return;
  try { p.preservesPitch = true; p.webkitPreservesPitch = true; p.playbackRate = v; } catch (e) {}
}
window._mpSpeed = function (v) {
  mpSpeed = v;
  try { localStorage.setItem("mpSpeed", String(v)); } catch (e) {}
  mpMarkSpeed();                                   // a playing recital follows at the next tick
};
function mpMarkSpeed() {
  document.querySelectorAll(".mp-sp").forEach(b => b.setAttribute("aria-pressed", String(Number(b.dataset.v) === mpSpeed)));
}
const mpSpeedHtml = () => `<span class="mp-spw" role="group" aria-label="Speed">` + MP_SPEEDS.map(v =>
  `<button type="button" class="mp-sp" data-v="${v}" aria-pressed="${v === mpSpeed}" onclick="_mpSpeed(${v})">${v === 1 ? "Normal" : v + "x"}</button>`).join("") + `</span>`;

const esc = s => String(s || "").replace(/<[^>]*>/g, "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

// Empty place, filled after the page is on screen.
// groupId = pathu_id / thirumozhi_id, or null for a section without groups.
export function mpAudioSlot(sectionId, groupId, label) {
  const key = groupId == null ? String(sectionId) : `${sectionId}-${groupId}`;
  if (!mpFilling) { mpFilling = true; setTimeout(mpFill, 0); }
  return `<div class="mp-au-slot" data-k="${key}" data-l="${esc(label)}"></div>`;
}

// Play All place: groupIds = every part in it, in recital order.
export function mpAudioAllSlot(sectionId, groupIds, name, label) {
  if (!groupIds || groupIds.length < 2) return "";
  if (!mpFilling) { mpFilling = true; setTimeout(mpFill, 0); }
  return `<div class="mp-au-slot mp-au-all" data-k="${groupIds.map(g => `${sectionId}-${g}`).join(" ")}" data-n="${esc(name)}" data-l="${esc(label)}"></div>`;
}

const mpUrl = it => `${MP_BASE}${it.f}.mp3?v=${it.v}#/pasurams/pasuram_${Number(it.no)}.mp3`;

// Recordings with their thaniyans. keys = "section" or "section-group", in recital order.
const MP_SAME_THANIYAN = [2, 12, 13];   // no thaniyan of their own inside a full thousand (as on the site)
function mpQueue(keys, items, full) {   // full = Play All of a full thousand / full 4000
  const secs = keys.map(k => Number(k.split("-")[0]));
  const many = new Set(secs).size > 1, q = [];
  if (full) {
    let sect = "T", sub = "";
    try { sect = localStorage.getItem("sect") || "T"; sub = localStorage.getItem("subsect") || ""; } catch (e) {}
    q.push(...globalThaniyanUrls(sect, sub));
  }
  keys.forEach((k, i) => {
    if (secs[i] !== secs[i - 1] && !(many && MP_SAME_THANIYAN.includes(secs[i]))) q.push(thaniyanFileUrl(secs[i]));
    q.push(mpUrl(items[k]));
  });
  return q;
}

async function mpFill() {
  // the whole page is built as one text and put on screen at the end: wait for it
  for (let n = 0; n < 80 && !document.querySelector(".mp-au-slot:not([data-done])"); n++) {
    await new Promise(r => setTimeout(r, 250));
  }
  mpFilling = false;
  const [items] = await Promise.all([mpLoad(), audioRulesReady()]);
  mpStyle();
  document.querySelectorAll(".mp-au-slot:not([data-done])").forEach(el => {
    el.setAttribute("data-done", "1");
    const keys = el.dataset.k.split(" "), its = keys.map(k => items[k]);
    if (!its.every(Boolean)) return;               // Play All waits until every part is ready
    const full = !!el.parentElement && el.parentElement.id === "mp-content";   // the button at the top of the page
    el.innerHTML = el.classList.contains("mp-au-all")
      ? `<span class="mp-au-name">${esc(el.dataset.n)}</span>` + audioBtn(`${full ? "mpfull" : "mpall"}-${keys[0]}-${keys.length}`, mpQueue(keys, items, full), "lg", uiText("playAllPlain")) + mpSpeedHtml()
      : audioBtn("mpau-" + keys[0], keys[0].includes("-") ? mpUrl(its[0]) : mpQueue(keys, items), "lg") + mpSpeedHtml();   // one thirumozhi: no thaniyan
    const b = el.querySelector(".ga-btn");
    if (b) b.setAttribute("data-ga-label", el.dataset.l);
  });
}

function mpStyle() {
  if (document.getElementById("mp-au-style")) return;
  const s = document.createElement("style");
  s.id = "mp-au-style";
  s.textContent = `
    .mp-au-slot:not(:empty) { display:flex; justify-content:center; align-items:flex-start; gap:12px; padding:6px 0 7px; }
    .mp-au-all:not(:empty) { flex-wrap:wrap; background:#f6ecd0; border-radius:8px; margin:6px 8px; }
    .mp-au-name { align-self:center; color:#4a2c00; font-weight:700; font-size:14px; }
    .mp-spw { display:inline-flex; gap:6px; }
    .mp-sp { min-width:52px; height:36px; padding:0 10px; border-radius:18px; border:1px solid #b38b2e; background:#fffdf5; color:#4a2c00; font:700 13px Arial,sans-serif; cursor:pointer; }
    .mp-sp[aria-pressed="true"] { background:#4a2c00; color:#fef0c0; }
    .mp-au-slot .ga-btn { width:36px !important; height:36px !important; font-size:14px !important; }
    .mp-page .mp-pasuram-row .mp-au-now { background:#d9f2d9 !important; }`;
  document.head.appendChild(s);
}

// ── Mark the munnadi / pinnadi being recited ──
let mpTimer = null, mpRow = null, mpNow = "";
// The site's player uses three <audio> elements in turn: in a Play All each part
// may sound from a different one, so take the one that holds this recording.
const mpPlayers = () => ["ga-player", "ga-player-2", "ga-player-3"].map(id => document.getElementById(id)).filter(Boolean);
const mpPlayer = url => mpPlayers().find(p => p.src === url);
function mpClear() {
  document.querySelectorAll(".mp-au-now").forEach(e => e.classList.remove("mp-au-now"));
}
function mpEnd() {
  if (mpTimer) clearInterval(mpTimer);
  mpTimer = null; mpRow = null; mpClear();
  mpPlayers().forEach(p => mpRate(p, 1));             // everything else on the site plays at normal speed
}
window.addEventListener("ga-now-playing", async e => {
  mpEnd();
  const url = (e.detail && e.detail.url) || "";
  mpNow = url;
  const m = url.match(/\/munnadi\/([^?#]+)\.mp3(\?v=[0-9a-z]+)?/);
  if (!m) return;
  mpRate(mpPlayer(url), mpSpeed);
  if (!mpLines.has(m[0])) {
    mpLines.set(m[0], fetch(MP_BASE + m[1] + ".json" + (m[2] || ""))
      .then(r => { if (!r.ok) throw Error(r.status); return r.json(); })
      .catch(() => { mpLines.delete(m[0]); return null; }));
  }
  const lines = await mpLines.get(m[0]);          // [[seconds, global_no, "M" | "P"], …]
  const p = mpPlayer(url);
  if (!lines || !p || mpNow !== url || mpTimer) return;
  let last = -1;
  mpTimer = setInterval(() => {
    if (p.src !== url || p.ended) { mpEnd(); return; }
    mpRate(p, p.currentTime >= lines[lines.length - 1][0] - 0.05 ? 1 : mpSpeed);   // last lines: normal
    let i = -1;
    while (i + 1 < lines.length && lines[i + 1][0] <= p.currentTime + 0.05) i++;
    if (i === last || i < 0) return;
    last = i; mpClear();
    const row = document.getElementById("mp-p-" + lines[i][1]);
    const cell = row && row.querySelector(lines[i][2] === "M" ? ".mp-line1" : ".mp-line2");
    if (!cell) return;
    cell.classList.add("mp-au-now");
    if (row !== mpRow) {                           // follow the recital only when it leaves the screen
      mpRow = row;
      const r = row.getBoundingClientRect(), h = window.innerHeight;
      if (r.top < 90 || r.bottom > h - 110) row.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, 100);
});
