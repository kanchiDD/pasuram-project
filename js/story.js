// story.js — life story (vaibhavam) page: story.html?id=periyazhwar
// Tamil script: Tamil + English cards. Any other script: English only.

const STORY_API  = "https://cdnaalayiram-api.kanchitrust.workers.dev/api/lifestory";
const FILM_BASE  = "https://audio.arulicheyal.org/";
const FONT_KEY   = "story_font";

function storyIsTamil() {
  try {
    const s = (localStorage.getItem("script") || "").toLowerCase();
    return s === "" || s === "ta";
  } catch (e) { return true; }
}

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function storyName(o, tamil) {
  if (!o) return "";
  return tamil
    ? `<span class="ta">${esc(o.name_ta)}</span>${esc(o.name_en)}`
    : esc(o.name_en);
}

async function loadStory() {
  const root  = document.getElementById("storyRoot");
  const id    = new URLSearchParams(location.search).get("id");
  const tamil = storyIsTamil();

  storyApplyFont();

  if (!id) { root.innerHTML = `<div class="st-msg">Story not found</div>`; return; }

  try {
    const res = await fetch(`${STORY_API}?id=${encodeURIComponent(id)}`);
    if (!res.ok) throw new Error("API " + res.status);
    const st = await res.json();

    document.title = st.name_en || "Vaibhavam";

    let html = `
      <div class="st-title">
        ${tamil ? `<div class="ta">${esc(st.name_ta)}</div>` : ""}
        <div class="en">${esc(st.name_en)}</div>
      </div>`;

    (st.parts || []).forEach((p, i) => {
      const ta = p.ta || {}, en = p.en || {};
      const head = tamil
        ? `<div class="ta">${esc(ta.heading)}</div><div class="en">${esc(en.heading)}</div>`
        : `<div class="ta">${esc(en.heading)}</div>`;
      const film = p.film_path
        ? `<button class="st-film" data-film="${esc(p.film_path)}" data-label="${esc(p.film_label || st.name_en)}" onclick="event.stopPropagation(); pipOpen(this.dataset.film, this.dataset.label)">▶ ${esc(p.film_label || "")}</button>`
        : "";
      const cards = (tamil && ta.body
        ? `<div class="st-card ta"><div class="st-card-label">தமிழ்</div><div class="st-text">${esc(ta.body)}</div></div>`
        : "")
        + (en.body
        ? `<div class="st-card en"><div class="st-card-label">ENGLISH</div><div class="st-text">${esc(en.body)}</div></div>`
        : "");

      html += `
        <div class="st-part" id="part-${p.part_no}">
          <div class="st-head" onclick="storyToggle(${p.part_no})">
            <span class="st-no">${p.part_no}</span>
            <div class="st-headtext">${head}${film ? `<div>${film}</div>` : ""}</div>
            <span class="st-arrow">▶</span>
          </div>
          <div class="st-body">${cards}</div>
        </div>`;
    });

    html += `
      <div class="st-nav">
        ${st.prev ? `<a href="story.html?id=${encodeURIComponent(st.prev.story_id)}">‹ ${storyName(st.prev, tamil)}</a>` : `<span></span>`}
        <span class="cur">${storyName(st, tamil)}</span>
        ${st.next ? `<a href="story.html?id=${encodeURIComponent(st.next.story_id)}">${storyName(st.next, tamil)} ›</a>` : `<span></span>`}
      </div>`;

    root.innerHTML = html;
  } catch (err) {
    console.error(err);
    root.innerHTML = `<div class="st-msg">Unable to load the story</div>`;
  }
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
