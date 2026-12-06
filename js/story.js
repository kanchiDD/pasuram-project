// story.js — life story (vaibhavam) page: story.html?id=periyazhwar
// One language per page. Tamil script: a தமிழ் | English switch (default தமிழ், remembered).
// Any other script: English only, no switch. The film label is English everywhere.

const STORY_API = "https://cdnaalayiram-api.kanchitrust.workers.dev/api/lifestory";
const FILM_BASE = "https://audio.arulicheyal.org/";
const FONT_KEY  = "story_font";
const LANG_KEY  = "story_lang";

let STORY = null;   // loaded story data

function storyIsTamilScript() {
  try {
    const s = (localStorage.getItem("script") || "").toLowerCase();
    return s === "" || s === "ta";
  } catch (e) { return true; }
}

function storyLang() {
  if (!storyIsTamilScript()) return "en";
  try { return localStorage.getItem(LANG_KEY) === "en" ? "en" : "ta"; } catch (e) { return "ta"; }
}

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

async function loadStory() {
  const root = document.getElementById("storyRoot");
  const id   = new URLSearchParams(location.search).get("id");

  storyApplyFont();

  if (!id) { root.innerHTML = `<div class="st-msg">Story not found</div>`; return; }

  try {
    const res = await fetch(`${STORY_API}?id=${encodeURIComponent(id)}`);
    if (!res.ok) throw new Error("API " + res.status);
    STORY = await res.json();
    document.title = STORY.name_en || "Vaibhavam";
    renderStory();
  } catch (err) {
    console.error(err);
    root.innerHTML = `<div class="st-msg">Unable to load the story</div>`;
  }
}

function renderStory() {
  const root = document.getElementById("storyRoot");
  const st   = STORY;
  const lang = storyLang();
  const nm   = o => (o ? (lang === "ta" ? o.name_ta : o.name_en) : "");

  // keep parts the reader has opened
  const opened = new Set([...document.querySelectorAll(".st-part.open")].map(el => el.id));

  let html = "";

  if (storyIsTamilScript()) {
    html += `
      <div class="st-lang">
        <button class="${lang === "ta" ? "on" : ""}" onclick="storySetLang('ta')">தமிழ்</button>
        <button class="${lang === "en" ? "on" : ""}" onclick="storySetLang('en')">English</button>
      </div>`;
  }

  html += `<div class="st-title"><div class="ta">${esc(nm(st))}</div></div>`;

  (st.parts || []).forEach(p => {
    const t    = p[lang] || p.en || {};
    const film = p.film_path
      ? `<div><button class="st-film" data-film="${esc(p.film_path)}" data-label="${esc(p.film_label || st.name_en)}" onclick="event.stopPropagation(); pipOpen(this.dataset.film, this.dataset.label)">▶ ${esc(p.film_label || "")}</button></div>`
      : "";
    const pid = "part-" + p.part_no;

    html += `
      <div class="st-part${opened.has(pid) ? " open" : ""}" id="${pid}">
        <div class="st-head" onclick="storyToggle(${p.part_no})">
          <span class="st-no">${p.part_no}</span>
          <div class="st-headtext"><div class="ta">${esc(t.heading)}</div>${film}</div>
          <span class="st-arrow">▶</span>
        </div>
        <div class="st-body">
          <div class="st-card ${lang}"><div class="st-text">${esc(t.body)}</div></div>
        </div>
      </div>`;
  });

  html += `
    <div class="st-nav">
      ${st.prev ? `<a href="story.html?id=${encodeURIComponent(st.prev.story_id)}">‹ ${esc(nm(st.prev))}</a>` : `<span></span>`}
      <span class="cur">${esc(nm(st))}</span>
      ${st.next ? `<a href="story.html?id=${encodeURIComponent(st.next.story_id)}">${esc(nm(st.next))} ›</a>` : `<span></span>`}
    </div>`;

  root.innerHTML = html;
}

function storySetLang(l) {
  try { localStorage.setItem(LANG_KEY, l); } catch (e) {}
  renderStory();
}

function storyToggle(no) {
  const el = document.getElementById("part-" + no);
  if (el) el.classList.toggle("open");
}

function storyBack() {
  try {
    if (document.referrer && new URL(document.referrer).origin === location.origin) {
      history.back();
      return;
    }
  } catch (e) {}
  window.location.href = "tree.html";
}

/* ── Font size (A+ / A-) ── */
function storyApplyFont() {
  let v = 15;
  try { v = parseFloat(localStorage.getItem(FONT_KEY)) || 15; } catch (e) {}
  document.documentElement.style.setProperty("--sf", v + "px");
}
function storyFont(delta) {
  const root = document.documentElement;
  const cur  = parseFloat(getComputedStyle(root).getPropertyValue("--sf")) || 15;
  const nv   = Math.min(22, Math.max(12, cur + delta));
  root.style.setProperty("--sf", nv + "px");
  try { localStorage.setItem(FONT_KEY, String(nv)); } catch (e) {}
}

/* ── Floating (PIP) player ── */
function pipOpen(path, label) {
  const pip = document.getElementById("stPip");
  const v   = document.getElementById("stPipVideo");
  document.getElementById("stPipLabel").textContent = label || "";
  const src = FILM_BASE + path;
  if (v.getAttribute("src") !== src) v.setAttribute("src", src);
  pip.classList.add("show");
  const p = v.play();
  if (p && p.catch) p.catch(() => {});
}
function pipClose() {
  const pip = document.getElementById("stPip");
  const v   = document.getElementById("stPipVideo");
  v.pause();
  pip.classList.remove("show", "big");
}
function pipToggleSize() {
  document.getElementById("stPip").classList.toggle("big");
}
