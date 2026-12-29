// munnadiAudio.js  →  js/render/munnadiAudio.js
// Play button for each part of the Munnadi Pinnadi page.
//
// A button shows by itself only where munnadi_publish.py has put a recording on
// audio.arulicheyal.org/munnadi/ (index.json lists them), so new works need no
// change here. The line being recited is marked while it plays.
//
// Playing is done by the site's one player (globalAudio.js): Pause / Stop bar,
// one sound at a time, and the Anadhyayana Kalam rule. The rule and the player
// know a recording by "/pasurams/pasuram_<no>.mp3" in its address, so the part's
// first pasuram is added after a "#" (that piece is never sent to the server).

import { audioBtn, audioRulesReady } from "./globalAudio.js";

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

const esc = s => String(s || "").replace(/<[^>]*>/g, "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

// Empty place, filled after the page is on screen.
// groupId = pathu_id / thirumozhi_id, or null for a section without groups.
export function mpAudioSlot(sectionId, groupId, label) {
  const key = groupId == null ? String(sectionId) : `${sectionId}-${groupId}`;
  if (!mpFilling) { mpFilling = true; setTimeout(mpFill, 0); }
  return `<div class="mp-au-slot" data-k="${key}" data-l="${esc(label)}"></div>`;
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
    const it = items[el.dataset.k];
    if (!it) return;
    const url = `${MP_BASE}${it.f}.mp3?v=${it.v}#/pasurams/pasuram_${Number(it.no)}.mp3`;
    el.innerHTML = audioBtn("mpau-" + el.dataset.k, url, "lg");
    const b = el.querySelector("button");
    if (b) b.setAttribute("data-ga-label", el.dataset.l);
  });
}

function mpStyle() {
  if (document.getElementById("mp-au-style")) return;
  const s = document.createElement("style");
  s.id = "mp-au-style";
  s.textContent = `
    .mp-au-slot:not(:empty) { display:flex; justify-content:center; padding:6px 0 7px; }
    .mp-au-slot .ga-btn { width:36px !important; height:36px !important; font-size:14px !important; }
    .mp-page .mp-pasuram-row .mp-au-now { background:#d9f2d9 !important; }`;
  document.head.appendChild(s);
}

// ── Mark the munnadi / pinnadi being recited ──
let mpTimer = null, mpRow = null;
function mpClear() {
  document.querySelectorAll(".mp-au-now").forEach(e => e.classList.remove("mp-au-now"));
}
function mpEnd() {
  if (mpTimer) clearInterval(mpTimer);
  mpTimer = null; mpRow = null; mpClear();
}
window.addEventListener("ga-now-playing", async e => {
  mpEnd();
  const url = (e.detail && e.detail.url) || "";
  const m = url.match(/\/munnadi\/([^?#]+)\.mp3(\?v=[0-9a-z]+)?/);
  if (!m) return;
  if (!mpLines.has(m[0])) {
    mpLines.set(m[0], fetch(MP_BASE + m[1] + ".json" + (m[2] || ""))
      .then(r => { if (!r.ok) throw Error(r.status); return r.json(); })
      .catch(() => { mpLines.delete(m[0]); return null; }));
  }
  const lines = await mpLines.get(m[0]);          // [[seconds, global_no, "M" | "P"], …]
  const p = document.getElementById("ga-player");
  if (!lines || !p || p.src !== url || mpTimer) return;
  let last = -1;
  mpTimer = setInterval(() => {
    if (p.src !== url || p.ended) { mpEnd(); return; }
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
