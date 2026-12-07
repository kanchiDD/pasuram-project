// lifeStoryCards.js — slim "vaibhavam" card at the start of a section,
// placed after the common (pothu) thaniyan and before the section thaniyan.
// Tamil script: Tamil name, with the English name small below it.
// Any other script: English name only. Tapping opens story.html?id=…

const LS_API = "https://cdnaalayiram-api.kanchitrust.workers.dev/api/lifestory";

// Madal / Kootrirukkai pages may carry their global number as the section id.
const LS_SECTION_ALIAS = { 2672: 21, 2673: 22, 2674: 23 };

const lsCache = new Map();   // section_id -> rows (kept while the reader moves around)

function lsIsTamil() {
  try {
    const s = (localStorage.getItem("script") || "").toLowerCase();
    return s === "" || s === "ta";
  } catch (e) { return true; }
}

function lsEsc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function lsInjectCss() {
  if (document.getElementById("ls-card-css")) return;
  const st = document.createElement("style");
  st.id = "ls-card-css";
  st.textContent = `
    .ls-card-slot:empty { display: none; }
    .ls-card { display: flex; flex-direction: column; gap: 6px; margin: 8px 0; }
    .ls-card a {
      flex: 1; display: flex; align-items: center; gap: 8px; text-decoration: none;
      background: #FFF4D6; border: 1px solid #C9A84C; border-radius: 10px; padding: 7px 10px;
    }
    .ls-ic { font-size: 15px; }
    .ls-txt { flex: 1; line-height: 1.3; text-align: left; }
    .ls-ta { display: block; font-size: 13px; font-weight: 700; color: #4a2c00; }
    .ls-en { display: block; font-size: 10px; color: #7a4d00; }
    .ls-go { font-size: 14px; color: #b38b2e; }
  `;
  document.head.appendChild(st);
}

// HTML placeholder; filled in after the page is drawn.
export function lifeStorySlot(sectionId) {
  let id = Number(sectionId);
  if (LS_SECTION_ALIAS[id]) id = LS_SECTION_ALIAS[id];
  if (!id) return "";
  return `<div class="ls-card-slot" data-section="${id}"></div>`;
}

export function fillLifeStoryCards() {
  setTimeout(lsFill, 0);
}

async function lsFill() {
  const slots = [...document.querySelectorAll(".ls-card-slot:not([data-done])")];
  if (!slots.length) return;
  lsInjectCss();
  const tamil = lsIsTamil();

  // One request for every section on the page not yet in the cache
  // (the full Naalayiram view has many sections at once).
  const need = [...new Set(slots.map(s => Number(s.getAttribute("data-section"))))]
    .filter(id => id && !lsCache.has(id));
  if (need.length > 1) {
    try {
      const res = await fetch(`${LS_API}?sections=${need.join(",")}`);
      const all = res.ok ? await res.json() : null;
      if (Array.isArray(all)) {
        need.forEach(id => lsCache.set(id, []));
        all.forEach(r => lsCache.get(Number(r.section_id)).push(r));
      }
    } catch (e) { /* fall back to one request per section below */ }
  }

  for (const slot of slots) {
    slot.setAttribute("data-done", "1");
    const id = Number(slot.getAttribute("data-section"));
    if (!id) continue;

    let rows = lsCache.get(id);
    if (!rows) {
      try {
        const res = await fetch(`${LS_API}?section_id=${id}`);
        rows = res.ok ? await res.json() : [];
      } catch (e) { rows = []; }
      if (!Array.isArray(rows)) rows = [];
      lsCache.set(id, rows);
    }
    if (!rows.length) continue;

    const links = rows.map(r => `
      <a href="story.html?id=${encodeURIComponent(r.story_id)}">
        <span class="ls-ic">📜</span>
        <span class="ls-txt">${
          tamil
            ? `<span class="ls-ta">${lsEsc(r.name_ta)}</span><span class="ls-en">(${lsEsc(r.name_en)})</span>`
            : `<span class="ls-ta">${lsEsc(r.name_en)}</span>`
        }</span>
        <span class="ls-go">›</span>
      </a>`).join("");

    slot.innerHTML = `<div class="ls-card">${links}</div>`;
  }
}
