// =============================================================
// 📜 fullSattrumurai.js  →  js/render/fullSattrumurai.js
// =============================================================

import { state } from "../state.js";
import { t as uiText } from "../utils/uiStrings.js";
// imported as `cs`, not `c`: this file already uses `c` for item.content
import { c as cs, ensureContentStrings, isTamilScript } from "../utils/contentStrings.js";
import { getUserSect, getUserSubsect } from "../utils/sectUtils.js";

const API = "https://cdnaalayiram-api.kanchitrust.workers.dev/api";

const _fetchCache = new Map();
function cachedFetch(url) {
  if (!_fetchCache.has(url)) {
    _fetchCache.set(url, fetch(url).then(r => r.json()));
  }
  return _fetchCache.get(url);
}

// ── CSS ───────────────────────────────────────────────────────
function injectCSS() {
  if (document.getElementById("full-sattrumurai-style")) return;
  const style = document.createElement("style");
  style.id = "full-sattrumurai-style";
  style.textContent = `
    .fsat-page {
      background: #ffffff;
      max-width: 700px;
      margin: 0 auto;
      padding: 20px 14px 80px;
      font-family: "Noto Sans Tamil","Latha","Bamini",serif;
      font-size: var(--base-font, 18px);
    }
    .fsat-page-title {
      text-align: center;
      font-size: 22px;
      font-weight: 900;
      color: #4a2c00;
      margin-bottom: 8px;
    }
    .fsat-divider {
      width: 120px;
      height: 2px;
      background: #b38b2e;
      margin: 8px auto 16px;
    }
    /* ── Custom dropdown ── */
    .fsat-selector-wrap {
      display: flex;
      justify-content: center;
      margin-bottom: 20px;
      position: relative;
    }
    .fsat-custom-select {
      position: relative;
      width: 100%;
      max-width: 360px;
      font-family: "Noto Sans Tamil","Latha","Bamini",serif;
    }
    .fsat-custom-selected {
      font-family: "Noto Sans Tamil","Latha","Bamini",serif;
      font-size: 13px;
      padding: 8px 36px 8px 12px;
      border-radius: 8px;
      border: 1.5px solid #b38b2e;
      background: #fffdf5;
      color: #4a2c00;
      cursor: pointer;
      user-select: none;
      position: relative;
      white-space: normal;
      line-height: 1.5;
    }
    .fsat-custom-selected::after {
      content: "▾";
      position: absolute;
      right: 10px;
      top: 50%;
      transform: translateY(-50%);
      color: #b38b2e;
      font-size: 14px;
    }
    .fsat-custom-options {
      display: none;
      position: absolute;
      top: 100%;
      left: 0;
      right: 0;
      background: #fffdf5;
      border: 1.5px solid #b38b2e;
      border-radius: 8px;
      margin-top: 4px;
      z-index: 999;
      max-height: 260px;
      overflow-y: auto;
      box-shadow: 0 4px 12px rgba(0,0,0,0.15);
    }
    .fsat-custom-options.open { display: block; }
    .fsat-custom-option {
      font-family: "Noto Sans Tamil","Latha","Bamini",serif;
      font-size: 13px;
      padding: 10px 14px;
      color: #4a2c00;
      cursor: pointer;
      line-height: 1.6;
      border-bottom: 1px solid #f0e0b0;
    }
    .fsat-custom-option:last-child { border-bottom: none; }
    .fsat-custom-option:hover { background: #fff4d6; }
    .fsat-custom-option.selected { background: #ffedb0; font-weight: 700; }
    /* ── Double border box ── */
    .fsat-box {
      background: #ffffff;
      border: 3px double #b38b2e;
      border-radius: 8px;
      padding: 18px 16px 16px;
      margin-bottom: 24px;
      box-shadow: 0 2px 8px rgba(179,139,46,0.08);
    }
    .fsat-box-heading {
      text-align: center;
      font-size: 16px;
      font-weight: 800;
      color: #4a2c00;
      border-bottom: 1.5px solid #d4a843;
      padding-bottom: 10px;
      margin-bottom: 14px;
      line-height: 1.6;
    }
    /* ── Global no ── */
    .fsat-global-no {
      font-size: 13px;
      font-weight: 700;
      color: #b38b2e;
      text-align: left;
      margin-bottom: 4px;
    }
    /* ── Pasuram lines ── */
    .fsat-lines {
      font-size: var(--base-font, 18px);
      color: #1a2a00;
      line-height: 2;
      text-align: left;
    }
    .fsat-line {
      display: block;
    }
    /* gap between recital groups */
    .fsat-group-gap {
      display: block;
      height: 12px;
    }
    /* ★★ dual recital marker */
    .fsat-dual-mark {
      color: #1a7abf;
      font-weight: 900;
      font-size: 14px;
      margin-right: 5px;
    }
    /* ── Separator between sequence items ── */
    .fsat-sep {
      height: 1px;
      background: #e8d5a0;
      margin: 14px 0;
    }
    /* ── Fixed text ── */
    /* Author label lines: (பெரிய ஜீயர் அருளிச்செய்தது) */
    .fsat-author-label {
      display: block;
      text-align: center;
      font-size: 12px;
      font-weight: 600;
      color: #7a5a20;
      margin-top: 10px;
      margin-bottom: 4px;
    }
    /* Normal text lines */
    .fsat-fixed-lines {
      font-size: var(--base-font, 18px);
      color: #1a2a00;
      line-height: 2;
      text-align: left;
    }
    /* ── Vazhi ── */
    .fsat-section-heading {
      text-align: center;
      font-size: 13px;
      font-weight: 700;
      color: #7a5a20;
      letter-spacing: 0.04em;
      margin-bottom: 4px;
      display: block;
    }
    .fsat-vazhi-author {
      display: block;
      text-align: center;
      font-size: 12px;
      color: #a07840;
      margin-bottom: 8px;
    }
    .fsat-vazhi-lines {
      font-size: var(--base-font, 18px);
      color: #1a2a00;
      line-height: 2;
      text-align: left;
    }
    .fsat-vazhi-group {
      margin-bottom: 10px;
    }
    /* ── End ornament ── */
    .fsat-end-ornament {
      text-align: center;
      margin: 36px 0 16px;
      color: #b38b2e;
      font-size: 18px;
      letter-spacing: 5px;
    }
    /* ── Floating nav ── */
    .fsat-float-nav {
      position: fixed;
      bottom: 20px;
      right: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      z-index: 999;
    }
    .fsat-float-nav button {
      width: 44px;
      height: 44px;
      border-radius: 50%;
      border: 2px solid #b38b2e;
      background: #fff;
      color: #4a2c00;
      font-size: 18px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 2px 6px rgba(0,0,0,0.15);
    }
    /* ── Spinner ── */
    .fsat-spinner-wrap {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 60vh;
    }
    .fsat-lotus {
      font-size: 48px;
      animation: fsat-spin 1.6s linear infinite;
    }
    @keyframes fsat-spin {
      0%   { transform: rotate(0deg)   scale(1);   }
      50%  { transform: rotate(180deg) scale(1.1); }
      100% { transform: rotate(360deg) scale(1);   }
    }
    .fsat-loading-text {
      margin-top: 14px;
      font-size: 16px;
      color: #7a5a20;
      font-family: "Noto Sans Tamil","Latha","Bamini",serif;
    }
    /* ── rule-based sattrumurai ── */
    .fsat-custom-option.sub { padding-left: 30px; font-size: 12.5px; }
    .fsat-custom-option.full { font-weight: 700; background: #fff7e0; }
    .fsat-blk { margin: 0; }
    .fsat-blk-head { display: flex; align-items: center; justify-content: center; gap: 8px; margin: 2px 0 10px; }
    .fsat-blk-head input, .fsat-vz-head input, .fsat-opt input { width: 18px; height: 18px; accent-color: #7a4d00; cursor: pointer; flex-shrink: 0; }
    .fsat-blk-title { font-size: 15px; font-weight: 800; color: #7a4d00; text-align: center; line-height: 1.6; }
    .fsat-blk.off .fsat-blk-body { display: none; }
    .fsat-blk.off { opacity: 0.55; }
    .fsat-pas { padding: 6px 0; border-top: 1px solid #f0e0b0; }
    .fsat-pas:first-child { border-top: 0; }
    .fsat-last { display: flex; justify-content: space-between; align-items: baseline; }
    .fsat-last .fsat-line { flex: 1; }
    .fsat-local-no { font-size: 11px; font-weight: 600; color: #b38b2e; padding-left: 8px; flex-shrink: 0; font-family: sans-serif; }
    .fsat-opt { display: flex; gap: 8px; align-items: flex-start; cursor: pointer; }
    .fsat-opt-note { display: block; font-size: 11px; color: #9a7a50; }
    .fsat-opt-tag { display: inline-block; margin-left: 6px; font-size: 10px; font-weight: 700; color: #7a4d00; border: 1px solid #c9a75a; border-radius: 6px; padding: 0 6px; vertical-align: 2px; font-family: sans-serif; }
    .fsat-madal { padding: 6px 0; border-top: 1px solid #f0e0b0; }
    .fsat-madal:first-child { border-top: 0; }
    .fsat-iyal-title { display: block; text-align: center; font-size: 13px; font-weight: 800; color: #4a2c00; margin-bottom: 4px; }
    .fsat-vz { border: 1px solid #f0e0b0; border-radius: 8px; padding: 8px 12px; margin-bottom: 10px; background: #fffdf5; }
    .fsat-vz.off { opacity: 0.55; }
    .fsat-vz-head { display: flex; align-items: center; justify-content: center; gap: 8px; margin-bottom: 4px; }
    .fsat-vz-name { font-weight: 800; color: #4a2c00; font-size: var(--base-font, 18px); text-align: center; }
    .fsat-ana-sub { display: inline-block; margin-top: 8px; font-size: 13.5px; color: #7a5a20; }
    .fsat-ana-note { text-align: center; color: #4a2c00; font-size: 16px; line-height: 1.9; padding: 26px 18px; }
    .fsat-none { text-align: center; color: #7a5a20; padding: 20px 0; }
    .fsat-error {
      text-align: center;
      color: red;
      padding: 40px;
      font-size: 14px;
    }
  `;
  document.head.appendChild(style);
}

// ── Spinner ───────────────────────────────────────────────────
export function sattrumuraiSpinner() {
  return `
    <div class="fsat-spinner-wrap">
      <div class="fsat-lotus">🪷</div>
      <div class="fsat-loading-text">${uiText("adiyenContentLoading")}</div>
    </div>
  `;
}

// ── Floating nav ──────────────────────────────────────────────
function floatingNav() {
  return `
    <div class="fsat-float-nav">
      <button onclick="window.location.href='tree.html'" title="${uiText("home")}">🏠</button>
      <button onclick="window.scrollTo({top:0,behavior:'smooth'})" title="${uiText("top")}">⬆</button>
      <button onclick="window.scrollBy({top:-window.innerHeight*0.85,behavior:'smooth'})" title="${uiText("up")}">◀</button>
      <button onclick="window.scrollBy({top:window.innerHeight*0.85,behavior:'smooth'})" title="${uiText("down")}">▶</button>
      <button onclick="fsatAdjFont(2)" title="${uiText("fontBigger")}">A+</button>
      <button onclick="fsatAdjFont(-2)" title="${uiText("fontSmaller")}">A-</button>
    </div>
  `;
}

// ── Helper: is this line an author label? ─────────────────────
// Lines like (பெரிய ஜீயர் அருளிச்செய்தது) start and end with ( )
function isAuthorLabel(line) {
  const t = line.trim();
  return t.startsWith("(") && t.endsWith(")");
}

// ── MAIN EXPORT ───────────────────────────────────────────────
export async function renderFullSattrumurai(sattrumuraiId) {
  // The rule-based sattrumurai (/api/sattrumurai-plan). The older table-based
  // page (renderOldSattrumurai) is kept below, unused, for rollback.
  // every script now: the i18n worker carries /api/sattrumurai-plan too
  return renderPlanSattrumurai();
}

async function renderOldSattrumurai(sattrumuraiId) {
  // the converted overlay must be loaded before any cs() call below
  await ensureContentStrings();
  injectCSS();

  window.fsatAdjFont = function(delta) {
    let size = parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--base-font")
    ) || 18;
    if (delta < 0 && size <= 12) return;
    document.documentElement.style.setProperty("--base-font", (size + delta) + "px");
  };

  // ── Fetch list filtered by thousand ──────────────────────
  const thousandId = state.sattrumuraiThousandId || null;
  const listUrl = thousandId
    ? `${API}/sattrumurai/list?thousand_id=${thousandId}`
    : `${API}/sattrumurai/list`;

  let listData;
  try {
    listData = await cachedFetch(listUrl);
  } catch(e) {
    listData = { success: false };
  }

  const allSattrumurai = listData.success ? listData.data : [];

  // If no sattrumuraiId passed (first open), use first from filtered list
  if (!sattrumuraiId && allSattrumurai.length) {
    sattrumuraiId = allSattrumurai[0].sattrumurai_id;
  }

  // If this thousand has no sattrumurais at all, show message
  if (!sattrumuraiId) {
    return `<div class="fsat-error">No Sattrumurai wired for this Thousand yet.</div>`;
  }

  // ── Fetch selected sattrumurai ────────────────────────────
  let data;
  try {
    data = await cachedFetch(`${API}/sattrumurai/${sattrumuraiId}`);
  } catch (e) {
    return `<div class="fsat-error">Connection lost: ${e.message}</div>`;
  }

  if (!data.success) {
    return `<div class="fsat-error">Error: ${data.error || "Unknown"}</div>`;
  }

  const { sattrumurai, sequence } = data;

  // ── Dropdown — only if more than one sattrumurai ──────────
  const selectedLabel = allSattrumurai.find(s => s.sattrumurai_id == sattrumuraiId);
  const dropdownHtml = allSattrumurai.length > 1 ? `
    <div class="fsat-selector-wrap">
      <div class="fsat-custom-select" id="fsatDropdown">
        <div class="fsat-custom-selected" id="fsatSelected" onclick="fsatToggleDropdown()">
          ${selectedLabel ? (selectedLabel.tamil_name || selectedLabel.name) : ""}
        </div>
        <div class="fsat-custom-options" id="fsatOptions">
          ${allSattrumurai.map(s => `
            <div class="fsat-custom-option ${s.sattrumurai_id == sattrumuraiId ? 'selected' : ''}"
              onclick="fsatPickOption(${s.sattrumurai_id}, '${(s.tamil_name || s.name).replace(/'/g, "\'")}')">
              ${s.tamil_name || s.name}
            </div>
          `).join("")}
        </div>
      </div>
    </div>
  ` : "";

  window.fsatToggleDropdown = function() {
    const opts = document.getElementById("fsatOptions");
    if (opts) opts.classList.toggle("open");
  };

  window.fsatPickOption = function(id, label) {
    const opts = document.getElementById("fsatOptions");
    const sel = document.getElementById("fsatSelected");
    if (opts) opts.classList.remove("open");
    if (sel) sel.textContent = label;
    fsatSwitch(id);
  };

  // Close dropdown on outside click
  document.addEventListener("click", function fsatOutside(e) {
    const dd = document.getElementById("fsatDropdown");
    if (dd && !dd.contains(e.target)) {
      const opts = document.getElementById("fsatOptions");
      if (opts) opts.classList.remove("open");
    }
  }, { once: false });

  window.fsatSwitch = function(newId) {
    state.sattrumuraiId = Number(newId);
    // clear cache for this id so fresh data loads
    _fetchCache.delete(`${API}/sattrumurai/${newId}`);
    import("./layout.js").then(m => m.render());
  };

  // ── Build sequence HTML ───────────────────────────────────
  let itemsHtml = "";
  sequence.forEach((item, idx) => {
    if (idx > 0) itemsHtml += `<div class="fsat-sep"></div>`;
    itemsHtml += renderItem(item);
  });

  // ── Final HTML ────────────────────────────────────────────
  // Title "சாற்றுமுறை" shows ONCE at top
  // Heading inside box shows the specific sattrumurai name
  // NO subtitle repeated outside the box
  return `
    <div class="fsat-page">
      <div class="fsat-page-title">${cs("sat.page.title") || "சாற்றுமுறை"}</div>
      <div class="fsat-divider"></div>
      ${dropdownHtml}
      <div class="fsat-box">
        <div class="fsat-box-heading">${sattrumurai.tamil_name || sattrumurai.name}</div>
        ${itemsHtml}
      </div>
      <div class="fsat-end-ornament">❖ ❖ ❖ ❖ ❖ ❖ ❖ ❖ ❖</div>
    </div>
    ${floatingNav()}
  `;
}

// ── Item dispatcher ───────────────────────────────────────────
function renderItem(item) {
  if (item.entity_type === "pasuram")    return renderPasuramItem(item);
  if (item.entity_type === "fixed_text") return renderFixedItem(item);
  if (item.entity_type === "vazhi")      return renderVazhiItem(item);
  return "";
}

// ── Pasuram ───────────────────────────────────────────────────
function renderPasuramItem(item) {
  const c = item.content;
  if (!c) return `<div class="fsat-error">Pasuram #${item.entity_id} not found</div>`;

  let linesHtml = "";
  let prevGroup = null;

  c.lines.forEach((line, li) => {
    const text  = typeof line === "object" ? line.text  : line;
    const group = typeof line === "object" ? line.group : 1;

    // Insert gap when recital group changes
    if (prevGroup !== null && group !== prevGroup) {
      linesHtml += `<span class="fsat-group-gap"></span>`;
    }
    prevGroup = group;

    if (li === 0 && item.is_dual_recital) {
      linesHtml += `<span class="fsat-line"><span class="fsat-dual-mark">★★</span>${text}</span>`;
    } else {
      linesHtml += `<span class="fsat-line">${text}</span>`;
    }
  });

  return `
    <div>
      <div class="fsat-global-no">${c.global_no}</div>
      <div class="fsat-lines">${linesHtml}</div>
    </div>
  `;
}

// ── Fixed text ────────────────────────────────────────────────
// Lines starting and ending with ( ) are author labels → small centered gold
// All other lines → normal left-aligned text
function renderFixedItem(item) {
  const c = item.content;
  if (!c) return "";

  let linesHtml = "";
  c.lines.forEach(line => {
    if (isAuthorLabel(line)) {
      // e.g. (பெரிய ஜீயர் அருளிச்செய்தது)
      linesHtml += `<span class="fsat-author-label">${line}</span>`;
    } else {
      linesHtml += `<span class="fsat-line">${line}</span>`;
    }
  });

  return `
    <div>
      <div class="fsat-fixed-lines">${linesHtml}</div>
    </div>
  `;
}

// ── Vazhi Thirunamam ──────────────────────────────────────────
function renderVazhiItem(item) {
  const c = item.content;
  if (!c) return "";

  // vazhi_name comes from the worker and already carries the converted ஸ்ரீ
  const vazhiLabel = cs("sat.vazhi.heading") || "வாழி திருநாமம்";
  const authorLine = c.vazhi_name
    ? `<span class="fsat-vazhi-author">${c.vazhi_name} ${vazhiLabel}</span>`
    : "";

  let groupsHtml = "";
  c.groups.forEach(g => {
    const linesHtml = g.lines
      .map(l => `<span class="fsat-line">${l}</span>`)
      .join("");
    groupsHtml += `<div class="fsat-vazhi-group"><div class="fsat-vazhi-lines">${linesHtml}</div></div>`;
  });

  return `
    <div>
      <span class="fsat-section-heading">${vazhiLabel}</span>
      ${authorLine}
      ${groupsHtml}
    </div>
  `;
}

// =============================================================
// Rule-based sattrumurai (Tamil) — GET /api/sattrumurai-plan
// The choices for this page come from the worker (Margazhi and
// Anadhyayana decided there from the panchangam); ticks live here.
// =============================================================
let _planThousand = undefined;   // page the current choice belongs to
let _planData     = null;        // last sattrumurai fetched
let _planOff      = {};          // unticked items for the current choice

function satSegment() {
  const sect = getUserSect();
  if (sect === "V") return getUserSubsect() === "madam" ? "VM" : "V";
  return "T";
}
const fsEsc = s => String(s ?? "").replace(/ஶ்ரீ/g, "ஸ்ரீ")
  .replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));

async function renderPlanSattrumurai() {
  await ensureContentStrings();
  injectCSS();

  window.fsatAdjFont = function(delta) {
    let size = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--base-font")) || 18;
    if (delta < 0 && size <= 12) return;
    document.documentElement.style.setProperty("--base-font", (size + delta) + "px");
  };

  const thousandId = state.sattrumuraiThousandId || null;
  if (_planThousand !== thousandId) { _planThousand = thousandId; state.sattrumuraiScope = null; }
  const seg = satSegment();
  // Testing aid: tree.html?satdate=YYYY-MM-DD shows the sattrumurai as on that date
  // (e.g. a day outside Anadhyayana kalam, or a Margazhi day). Without it: today.
  const satDate = new URLSearchParams(location.search).get("satdate");
  const dq = /^\d{4}-\d{2}-\d{2}$/.test(satDate || "") ? `&date=${satDate}` : "";

  let list;
  try {
    list = await cachedFetch(`${API}/sattrumurai-plan?list=1&thousand=${thousandId || "all"}${dq}`);
  } catch (e) {
    return `<div class="fsat-error">Connection lost: ${e.message}</div>`;
  }
  if (!list.success) return `<div class="fsat-error">Sattrumurai not available.</div>`;

  // Anadhyayana kalam: no sattrumurai until Margazhi. In Margazhi the first
  // thousand and the full 4000 show only today's Thiruppavai sattrumurai (no
  // dropdown); every other page shows a polite note.
  if (list.anadhyayana) {
    const thiruppavaiPage = !thousandId || Number(thousandId) === 1;
    if (!list.margazhi || !thiruppavaiPage) {
      return `
        <div class="fsat-page">
          <div class="fsat-page-title">${cs("sat.page.title") || "சாற்றுமுறை"}</div>
          <div class="fsat-divider"></div>
          <div class="fsat-box fsat-ana-note">Adiyen 🙏<br>During Anadhyayana kalam, no sattrumurai pasurams ${thiruppavaiPage ? "are" : "of this thousand are"} recited.
            ${!list.margazhi ? `<br><span class="fsat-ana-sub">Thiruppavai sattrumurai will be shown from Margazhi.</span>` : ""}</div>
        </div>
        ${floatingNav()}`;
    }
    const today = list.items.find(i => i.scope === list.preferred) || list.items[0];
    list = { ...list, items: today ? [today] : [] };
  }
  if (!list.items.length) return `<div class="fsat-error">Sattrumurai not available.</div>`;

  let scope = state.sattrumuraiScope;
  if (!scope || !list.items.some(i => i.scope === scope)) scope = list.preferred || list.items[0].scope;
  state.sattrumuraiScope = scope;

  let data;
  try {
    data = await cachedFetch(`${API}/sattrumurai-plan?scope=${encodeURIComponent(scope)}&seg=${seg}${dq}`);
  } catch (e) {
    return `<div class="fsat-error">Connection lost: ${e.message}</div>`;
  }
  if (!data.success) return `<div class="fsat-error">Error: ${data.error || "Unknown"}</div>`;
  if (_planData !== data) { _planData = data; _planOff = {}; }

  const picked = list.items.find(i => i.scope === scope);
  const dropdownHtml = list.items.length > 1 ? `
    <div class="fsat-selector-wrap">
      <div class="fsat-custom-select" id="fsatDropdown">
        <div class="fsat-custom-selected" id="fsatSelected" onclick="fsatToggleDropdown()">${fsEsc(picked ? picked.label : "")}</div>
        <div class="fsat-custom-options" id="fsatOptions">
          ${list.items.map(i => `
            <div class="fsat-custom-option${i.sub ? " sub" : ""}${i.full ? " full" : ""}${i.scope === scope ? " selected" : ""}"
                 onclick="fsatPickScope('${i.scope}')">${fsEsc(i.label)}</div>`).join("")}
        </div>
      </div>
    </div>` : "";

  window.fsatToggleDropdown = function() {
    const opts = document.getElementById("fsatOptions");
    if (opts) opts.classList.toggle("open");
  };
  window.fsatPickScope = function(sc) {
    state.sattrumuraiScope = sc;
    import("./layout.js").then(m => m.render());
  };
  document.addEventListener("click", function(e) {
    const dd = document.getElementById("fsatDropdown");
    if (dd && !dd.contains(e.target)) {
      const opts = document.getElementById("fsatOptions");
      if (opts) opts.classList.remove("open");
    }
  });
  // ticks: redraw the box only
  window.fsatTick = function(key, on) {
    _planOff[key] = !on;
    const box = document.getElementById("fsatPlanBox");
    if (box) box.innerHTML = planBoxInner(_planData);
  };

  return `
    <div class="fsat-page">
      <div class="fsat-page-title">${cs("sat.page.title") || "சாற்றுமுறை"}</div>
      <div class="fsat-divider"></div>
      ${dropdownHtml}
      <div class="fsat-box" id="fsatPlanBox">${planBoxInner(data)}</div>
      <div class="fsat-end-ornament">❖ ❖ ❖ ❖ ❖ ❖ ❖ ❖ ❖</div>
    </div>
    ${floatingNav()}
  `;
}

function planBoxInner(data) {
  let html = `<div class="fsat-box-heading">${fsEsc(data.title)}</div>`;
  if (data.none) return html + `<div class="fsat-none">${fsEsc(data.none)}</div>`;
  data.blocks.forEach((b, i) => {
    if (i > 0) html += `<div class="fsat-sep"></div>`;
    html += planBlock(b);
  });
  return html;
}

function planBlock(b) {
  // an optional block (e.g. திருவிருத்தம் / பெரிய திருவந்தாதி in the third thousand) starts unticked
  const off = b.optional ? _planOff[b.key] !== false : _planOff[b.key] === true;
  const tick = b.type === "vazhi" ? "" :
    `<input type="checkbox" ${off ? "" : "checked"} onchange="fsatTick('${b.key}', this.checked)">`;
  let body = "";
  if (b.type === "pasurams") body = b.items.map(it => planPasuram(it, b.key)).join("");
  else if (b.type === "madal") body = b.records.map(rec =>
      `<div class="fsat-madal fsat-lines">${rec.map(l => `<span class="fsat-line">${l.dual ? '<span class="fsat-dual-mark">**</span>' : ""}${fsEsc(l.text)}</span>`).join("")}</div>`).join("");
  else if (b.type === "lines") body = `<div class="fsat-lines">${b.lines.map(t => `<span class="fsat-line">${fsEsc(t)}</span>`).join("")}</div>`;
  else if (b.type === "fixed" || b.type === "mangalam") body = planFixed(b.lines);
  else if (b.type === "vazhi") body = b.people.map(p => planVazhi(p)).join("");
  return `
    <div class="fsat-blk${off ? " off" : ""}">
      <div class="fsat-blk-head">${tick}<span class="fsat-blk-title">${fsEsc(b.heading)}${b.optional ? '<span class="fsat-opt-tag">Optional</span>' : ""}</span></div>
      <div class="fsat-blk-body">${body}</div>
    </div>`;
}

// the site's pasuram layout: global no above, ** before a dual pasuram,
// pasuram no at the right of the last line, a gap between recital groups
function planPasuram(it, blockKey) {
  let html = "", prev = null;
  const n = it.lines.length;
  it.lines.forEach((l, li) => {
    if (prev !== null && l.group !== prev) html += `<span class="fsat-group-gap"></span>`;
    prev = l.group;
    const mark = (it.dual && li === 0) ? `<span class="fsat-dual-mark">**</span>` : "";
    html += li === n - 1
      ? `<div class="fsat-last"><span class="fsat-line">${mark}${fsEsc(l.text)}</span><span class="fsat-local-no">${it.local_no ?? ""}</span></div>`
      : `<span class="fsat-line">${mark}${fsEsc(l.text)}</span>`;
  });
  if (it.optional) {
    const key = `${blockKey}_opt_${it.global_no}`;
    const on = _planOff[key] === false;            // optional: unticked until chosen
    const first = it.lines[0] ? fsEsc(it.lines[0].text) : "";
    return `
      <div class="fsat-pas">
        <label class="fsat-opt"><input type="checkbox" ${on ? "checked" : ""} onchange="fsatTick('${key}', this.checked)">
          <span class="fsat-lines"><span class="fsat-line"><span class="fsat-dual-mark">**</span>${first}</span>
          <span class="fsat-opt-note">Optional — recited in some places, not in others</span></span></label>
        ${on ? `<div class="fsat-global-no">${it.global_no}</div><div class="fsat-lines">${html}</div>` : ""}
      </div>`;
  }
  return `<div class="fsat-pas"><div class="fsat-global-no">${it.global_no}</div><div class="fsat-lines">${html}</div></div>`;
}

function planFixed(lines) {
  let html = "";
  (lines || []).forEach((t, i) => {
    if (!t) return;
    if (isAuthorLabel(t)) html += `<span class="fsat-author-label">${fsEsc(t)}</span>`;
    else if (i === 0 && /இயல்\s?சாத்து/.test(t)) html += `<span class="fsat-iyal-title">${fsEsc(t)}</span>`;
    else html += `<span class="fsat-line">${fsEsc(t)}</span>`;
  });
  return `<div class="fsat-fixed-lines">${html}</div>`;
}

function planVazhi(p) {
  const key = "vz_" + p.key;
  const off = _planOff[key] === true;
  const verses = off ? "" : p.verses.map(v =>
    `<div class="fsat-vazhi-group"><div class="fsat-vazhi-lines">${v.map(t => `<span class="fsat-line">${fsEsc(t)}</span>`).join("")}</div></div>`).join("");
  return `
    <div class="fsat-vz${off ? " off" : ""}">
      <label class="fsat-vz-head"><input type="checkbox" ${off ? "" : "checked"} onchange="fsatTick('${key}', this.checked)">
        <span class="fsat-vz-name">${fsEsc(p.name)}</span></label>
      ${verses}
    </div>`;
}
