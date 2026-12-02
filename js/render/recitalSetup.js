// ── recitalSetup.js ──────────────────────────────────────────────
import { state } from "../state.js";
import { t as uiText } from "../utils/uiStrings.js";
import { playUrls, globalThaniyanUrls, THANIYAN_SEC_URL, PASURAM_URL } from "./globalAudio.js";

const WORKER              = "https://recitalworker.kanchitrust.workers.dev";
const KOIL_API            = "https://cdnaalayiram-api.kanchitrust.workers.dev/api";
const PATHU_SECTIONS      = new Set([2, 11, 26]);
const THIRUMOZHI_SECTIONS = new Set([4, 5]);
const SPECIAL_DIRECT      = new Set([21]); // no popup, no modal, add directly
const NO_RETTAI           = new Set([21]); // no rettai option
// Munnadi Pinnadi exists for the 4000 only, and not for the sections the
// Munnadi Pinnadi page itself leaves out (19, 21, 22, 23).
const MP_NOT_FOR          = new Set([19, 21, 22, 23]);
const MP_SUFFIX           = " — முன்னடி பின்னடி";
function mpAllowed(section_id) {
  const sid = Number(section_id);
  return sid > 0 && sid <= 26 && !MP_NOT_FOR.has(sid);
}

// ═══════════════════════════════════════════════════════════════
//  ANADHYAYANA KALAM  (panchangam-driven, sect-aware)
//  During Anadhyayana only Ithara Prabandham (thousand_id = 99) of the
//  reciter's sect is recited — T→25,27–31 · V→32–51 · VM→32–53 — plus,
//  in Margazhi only, Thiruppavai (3) & Thiruppalliyezhuchi (8). Everything
//  else (incl. Ramanuja Nootrandadi 24, which is thousand 3) is not.
//  is_anadhyayana / is_margazhi come precomputed from the panchangam table.
// ═══════════════════════════════════════════════════════════════
const THOUSAND_99 = new Set([25,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53]);
let _anaState = null;   // { active, margazhi } for the effective "today"

// Demo/testing hook — force a date without waiting for the calendar:
//   ?anadhi_test=2026-12-01  (URL)  or  localStorage.anadhi_test = "2026-12-01"
function _anaTestDate() {
  try {
    const p = new URLSearchParams(location.search).get("anadhi_test");
    if (p) return p;
  } catch (e) {}
  try { return localStorage.getItem("anadhi_test") || null; } catch (e) { return null; }
}
function _isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}
async function _fetchPanchangam(dateStr) {
  try {
    const r = await fetch(`${WORKER}/recital/panchangam?date=${dateStr}`);
    if (!r.ok) return { is_anadhyayana: 0, is_margazhi: 0 };  // date not in table → normal
    return await r.json();
  } catch (e) { return { is_anadhyayana: 0, is_margazhi: 0 }; }
}
async function loadAnadhyayana() {
  const today = _anaTestDate() || _isoDate(new Date());
  const p = await _fetchPanchangam(today);
  _anaState = { active: p?.is_anadhyayana === 1, margazhi: p?.is_margazhi === 1 };
  return _anaState;
}
// Does a section qualify to be recited *today*? (true when not in Anadhyayana)
function anaSectionQualifies(sec) {
  if (!_anaState || !_anaState.active) return true;
  const id = Number(sec.section_id);
  if (_anaState.margazhi && (id === 3 || id === 8)) return true;  // Margazhi: Thiruppavai / Thiruppalliyezhuchi
  return THOUSAND_99.has(id);                                      // Ithara Prabandham (sect already filtered)
}
// Day-before nudge: today NOT anadhyayana but tomorrow IS → one-time alert.
async function maybeAnadhyayanaDayBeforeAlert() {
  try {
    const base    = _anaTestDate() ? new Date(_anaTestDate() + "T00:00:00") : new Date();
    const todayP  = await _fetchPanchangam(_isoDate(base));
    if (todayP?.is_anadhyayana === 1) return;              // already inside
    const tmr = new Date(base); tmr.setDate(tmr.getDate() + 1);
    const tmrStr  = _isoDate(tmr);
    const tmrP    = await _fetchPanchangam(tmrStr);
    if (tmrP?.is_anadhyayana !== 1) return;                // tomorrow not the start
    const key = "ana_alert_" + tmrStr;
    if (localStorage.getItem(key)) return;                 // shown once already
    localStorage.setItem(key, "1");
    alert("🙏 Adiyen, starting tomorrow is Anadhyayana kalam, so only pasurams qualified "
      + "for this period will be shown in recital.\n\nIf you wish to recite non-qualified items "
      + "(not recommended), please use the Naalayiram Tree.");
  } catch (e) {}
}

// ── Module state ──
let selectedDay      = 0;     // default Sunday (0-6 = Sun-Sat, 7 = All Days)
let selectedItems    = [];    // { entity_type, entity_id, label, global_no_start }
let catalogData      = [];
let modalStack       = [];
let dragSrcIndex     = null;
let pendingItem      = null;  // for Full/Rettai popup
let isDirty          = false; // true when user has unsaved changes on current day
let planLoadedForDay = null;  // which day's plan is currently shown
let userOrdered      = false; // true → user set a custom recital order (is_user_ordered)

// ─────────────────────────────────────────────
// ENTRY POINT
// ─────────────────────────────────────────────
export async function renderRecitalModule() {
  const mobile = localStorage.getItem("mobile");
  if (!mobile) {
    return `<div style="padding:24px;text-align:center">
      <div style="font-size:15px;color:#4a2c00;margin-bottom:16px">
        Please sign in to use the Recital Plan feature.
      </div>
      <button onclick="window.location.href='register.html'"
        style="padding:12px 24px;background:#7a4d00;color:#fef0c0;
               border:none;border-radius:8px;font-size:14px;
               font-weight:700;cursor:pointer">
        Sign In / Register
      </button>
    </div>`;
  }
  loadCatalog();
  maybeAnadhyayanaDayBeforeAlert();   // one-time "starts tomorrow" nudge
  return buildIntroHTML();
}

// ─────────────────────────────────────────────
// INTRO SCREEN
// ─────────────────────────────────────────────
function buildIntroHTML() {
  return `
  <div class="recital-wrap">
    ${recitalCSS()}
    <div class="recital-title">${uiText("myRecitalPlan")}</div>
    <div class="recital-sub">
      Your personal daily recital from the Naalayira Divya Prabandham
    </div>
    <div class="recital-intro-card">
      <div class="recital-intro-how">${uiText("howItWorks")}</div>
      <div class="recital-intro-step">
        <span class="recital-step-no">1</span>
        Choose sections, pathus or thirumozhi from the full 4000
      </div>
      <div class="recital-intro-step">
        <span class="recital-step-no">2</span>
        Assign to a day of the week or all days
      </div>
      <div class="recital-intro-step">
        <span class="recital-step-no">3</span>
        Your plan renders daily with thaniyans and sattrumurai automatically
      </div>
    </div>
    <div class="recital-intro-btns">
      <button class="recital-btn-primary" onclick="window._recitalGoSetup()">
        Setup My Plan
      </button>
      <button class="recital-btn-secondary" onclick="window._recitalGoToday()">
        Today's Recital
      </button>
    </div>
  </div>`;
}

// ─────────────────────────────────────────────
// SETUP SCREEN
// ─────────────────────────────────────────────
function buildSetupHTML() {
  const dayNames = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat","All Days"];
  let dayBtns = "";
  for (let i = 0; i <= 7; i++) {
    dayBtns += `<button class="r-day-btn ${i === selectedDay ? "active" : ""}"
      onclick="window._recitalSelectDay(${i})">${dayNames[i]}</button>`;
  }

  return `
  <div class="recital-wrap">
    ${recitalCSS()}
    <div class="recital-nav-row">
      <span class="recital-back-link" onclick="window._recitalGoIntro()">${uiText("backArrow")}</span>
      <div class="recital-title" style="margin:0">${uiText("setupMyPlan")}</div>
      <span></span>
    </div>

    <div class="r-section-label">${uiText("assignToDay")}</div>
    <div class="r-day-row">${dayBtns}</div>

    <div class="r-selected-wrap">
      <div class="r-selected-label">Your Selection
        <span style="float:right;font-size:12px;color:#7a4d00;cursor:pointer;text-decoration:underline;font-weight:400"
              onclick="window._recitalReorder()">${uiText("reorder")}</span>
      </div>
      <div id="r-selected-list">
        <div class="r-selected-empty">${uiText("nothingSelected")}</div>
      </div>
    </div>

    <div class="r-pasuram-box">
      <div class="r-pasuram-label">Add specific Pasuram — enter pasuram number (1–3776)</div>
      <div class="r-pasuram-row">
        <input type="number" id="r-pasuram-input" class="r-pasuram-input"
               placeholder="${uiText("egPasuramNo")}" min="1" max="3776">
        <button class="r-pasuram-btn" onclick="window._recitalLookupPasuram()">${uiText("add")}</button>
      </div>
      <div id="r-pasuram-preview" class="r-pasuram-preview"></div>
    </div>

    <div class="r-section-label">${uiText("selectPrabandham")}</div>
    <div id="r-catalog-list">
      <div style="text-align:center;color:#bbb;font-size:13px;padding:20px">${uiText("loading")}</div>
    </div>

    <div class="r-section-label">${avL("th")} · ${avL("vz")} · ${avL("tg")}</div>
    <div id="r-av-list">
      <div style="text-align:center;color:#bbb;font-size:13px;padding:20px">${uiText("loading")}</div>
    </div>

    <div class="r-section-label">ஸ்தோத்ரம் · Sthothram</div>
    <div id="r-stotra-list">
      <div style="text-align:center;color:#bbb;font-size:13px;padding:20px">${uiText("loading")}</div>
    </div>

    <button class="recital-btn-primary" style="width:100%;margin-top:8px"
            onclick="window._recitalSavePlan()">
      Save Plan 🙏
    </button>
    <div id="r-save-msg" class="r-save-msg"></div>
  </div>

  <!-- Full/Rettai popup -->
  <div class="r-popup-overlay" id="r-popup-overlay">
    <div class="r-popup-box">
      <div class="r-popup-title">${uiText("adiyen")}</div>
      <div class="r-popup-sub" id="r-popup-sub"></div>
      <button class="recital-btn-primary" style="width:100%;margin-bottom:8px"
              onclick="window._recitalPickFull()">
        Full — All Pasurams
      </button>
      <button class="recital-btn-secondary" style="width:100%"
              onclick="window._recitalPickRettai()">
        Rettai — இரட்டை Pasurams only
      </button>
      <button class="recital-btn-secondary" id="r-popup-mp" style="width:100%;margin-top:8px"
              onclick="window._recitalPickMunnadi()">
        Munnadi Pinnadi — முன்னடி பின்னடி
      </button>
      <div style="text-align:center;margin-top:10px">
        <span style="font-size:12px;color:#b38b2e;cursor:pointer;text-decoration:underline"
              onclick="window._recitalCancelPopup()">${uiText("cancel")}</span>
      </div>
    </div>
  </div>

  <!-- Modal -->
  <div class="r-modal-overlay" id="r-modal-overlay"
       onclick="window._recitalCloseModalOutside(event)">
    <div class="r-modal-box">
      <div class="r-modal-header">
        <div class="r-modal-title" id="r-modal-title"></div>
        <div class="r-modal-close" onclick="window._recitalCloseModal()">✕</div>
      </div>
      <div class="r-modal-back" id="r-modal-back"
           onclick="window._recitalModalBack()">${uiText("backArrow")}</div>
      <div id="r-modal-content"></div>
    </div>
  </div>

  <!-- Message toast -->
  <div id="r-toast" class="r-toast"></div>`;
}

// ─────────────────────────────────────────────
// RECITAL DISPLAY
// ─────────────────────────────────────────────
async function buildRecitalHTML() {
  const mobile = localStorage.getItem("mobile");
  const today  = new Date().getDay();
  const app    = document.getElementById("app");

  app.innerHTML = `<div style="text-align:center;padding:40px;color:#b38b2e">
    Loading today's recital...
  </div>`;

  try {
    const planRes  = await fetch(
      `${WORKER}/recital/plan?mobile=${encodeURIComponent(mobile)}&day=${today}`
    );
    const planData = await planRes.json();

    if (!planData.plan) {
      app.innerHTML = `
        <div class="recital-wrap">
          ${recitalCSS()}
          <div class="recital-title">${uiText("todaysRecitalTitle")}</div>
          <div style="text-align:center;padding:30px;color:#999;font-size:14px">
            No plan set up for today.<br>
            <button class="recital-btn-primary" style="margin-top:16px"
                    onclick="window._recitalGoSetup()">
              Setup My Plan
            </button>
          </div>
        </div>`;
      return;
    }

    const renderRes  = await fetch(
      `${WORKER}/recital/render?plan_id=${planData.plan.plan_id}`
    );
    const renderData = await renderRes.json();
    app.innerHTML    = buildRecitalDisplayHTML(renderData.blocks, planData.plan);

  } catch(e) {
    app.innerHTML = `<div style="padding:20px;color:#c0392b">
      Error loading recital: ${e.message}
    </div>`;
  }
}

function buildRecitalDisplayHTML(blocks, plan) {
  // ── Play-All queue (audio for the whole recital, in recital order) ──
  // Rules: pothu thaniyan for the user's sect first (when present as a
  // block), each section thaniyan, then pasurams. Sattrumurai is skipped
  // (its separate-pitch audio isn't recorded yet). Items without audio
  // are queued anyway and skipped gracefully by the player's onerror.
  const _sect    = localStorage.getItem("sect") || "T";
  const _subsect = localStorage.getItem("subsect") || "";
  const _queue   = [];
  for (const block of blocks) {
    if (block.block_type === "global_thaniyan") {
      _queue.push(...globalThaniyanUrls(_sect, _subsect));
    } else if (block.block_type === "section_thaniyan") {
      if (block.section_id) _queue.push(THANIYAN_SEC_URL(block.section_id));
    } else if (block.block_type === "pasurams") {
      for (const p of groupPasurams(block.pasurams)) {
        if (p.global_no != null && (p.has_audio === undefined || p.has_audio)) {
          _queue.push(PASURAM_URL(p.global_no));
        }
      }
    }
    // sattrumurai: intentionally no audio yet
  }
  window._recitalPlayAll = () => { if (_queue.length) playUrls(_queue, "Today's Recital"); };

  const _playBtn = _queue.length ? `
    <div style="text-align:center;margin:6px 0 12px;">
      <button onclick="window._recitalPlayAll && window._recitalPlayAll()"
        style="background:linear-gradient(135deg,#2f7d32,#1b5e20);color:#fff;border:none;
               border-radius:22px;padding:9px 20px;font-size:14px;font-weight:700;cursor:pointer;
               box-shadow:0 3px 10px rgba(0,0,0,0.2)">${uiText("playAll")}</button>
    </div>` : "";

  let html = `
  <div class="recital-wrap">
    ${recitalCSS()}
    <div class="recital-nav-row">
      <span class="recital-back-link" onclick="window._recitalGoIntro()">${uiText("backArrow")}</span>
      <div class="recital-title" style="margin:0">${uiText("todaysRecital")}</div>
      <span></span>
    </div>
    ${_playBtn}
    <div class="r-recital-content">`;

  for (const block of blocks) {
    if (block.block_type === "global_thaniyan") {
      html += `<div class="r-block r-block-thaniyan">
        <div class="r-block-badge">பொது தனியன்</div>`;
      html += renderLines(block.lines);
      html += `</div>`;
    } else if (block.block_type === "section_thaniyan") {
      html += `<div class="r-block r-block-thaniyan">
        <div class="r-block-badge">தனியன்</div>`;
      html += renderLines(block.lines);
      html += `</div>`;
    } else if (block.block_type === "pasurams" && block.is_munnadi && block.munnadi) {
      // Munnadi Pinnadi: number, munnadi, then pinnadi under it
      for (const m of block.munnadi) {
        html += `<div class="r-block r-block-pasuram" data-global-no="${m.global_no}">
          <div class="r-pasuram-no">${m.merged ? "1&amp;2" : m.local_pasuram_no}</div>
          <div class="r-pasuram-lines">
            <div class="r-line">${m.line_1 || ""}</div>
            <div class="r-line" style="padding-left:14px;color:#7a5a20">${m.line_2 || ""}</div>
          </div></div>`;
      }
    } else if (block.block_type === "pasurams") {
      const grouped = groupPasurams(block.pasurams);
      for (const pasuram of grouped) {
        html += `<div class="r-block r-block-pasuram" data-global-no="${pasuram.global_no}">
          <div class="r-pasuram-no">${pasuram.local_pasuram_no}</div>
          <div class="r-pasuram-lines">`;
        for (const group of pasuram.groups) {
          html += `<div class="r-recital-group">`;
          for (const line of group) {
            html += `<div class="r-line">${line.line_text}</div>`;
          }
          html += `</div>`;
        }
        html += `</div></div>`;
      }
    } else if (block.block_type === "stotra") {
      html += `<div class="r-block r-block-thaniyan">
        <div class="r-block-badge">${block.title || ""}${block.part_title ? " — " + block.part_title : ""}</div>`;
      for (const l of (block.lines || [])) {
        if (l.line_type === "part_title" || l.line_type === "heading") html += `<div class="r-line" style="font-weight:700;text-align:center">${l.text}</div>`;
        else html += `<div class="r-line">${l.text}${l.sloka_no != null ? ` <span style="font-size:11px;color:#999">${l.sloka_no}</span>` : ""}</div>`;
      }
      html += `</div>`;
    } else if (block.block_type === "acharya_vazhi") {
      // thaniyan / vazhi thirunamam / naal pattu / thongal, in the chosen order
      for (const it of (block.items || [])) {
        html += `<div class="r-block r-block-thaniyan">
          <div class="r-block-badge">${escHtml(it.name || "")} — ${escHtml(avL(it.kind))}</div>`;
        for (const l of (it.lines || [])) html += `<div class="r-line">${escHtml(l.line_text || "")}</div>`;
        html += `</div>`;
      }
    } else if (block.block_type === "sattrumurai") {
      html += `<div class="r-block r-block-sattrumurai">
        <div class="r-block-badge">சாற்றுமுறை</div>
      </div>`;
    }
  }

  html += `</div>
    <button class="recital-btn-secondary" style="width:100%;margin-top:16px"
            onclick="window._recitalCreateGhoshti(${plan.plan_id})">
      Create Ghoshti Link 🔗
    </button>
    <div id="r-ghoshti-result" style="margin-top:10px;font-size:13px;
         text-align:center;color:#b38b2e"></div>
  </div>`;

  return html;
}

// ─────────────────────────────────────────────
// OVERLAP DETECTION
// ─────────────────────────────────────────────

// Get section_id for any item (from catalog data)
function getSectionIdForItem(entity_type, entity_id) {
  if (entity_type === "section") return entity_id;
  // For pathu/thirumozhi/pasuram we check catalogData hierarchy
  // We store section_id on items when we add them
  const found = selectedItems.find(
    i => i.entity_type === entity_type && i.entity_id === entity_id
  );
  return found?.section_id || null;
}

// Check if a superior item already covers the new item.
// "Superior" means: an existing item that already CONTAINS the new item.
// A full pathu X is superior to its child thirumozhi Y.
// A child Y is NOT superior to anything — it never blocks adding its parent X.
function findSuperiorConflict(entity_type, entity_id, section_id, pathu_id, is_child) {
  for (const item of selectedItems) {

    // ── 1. Full section blocks everything inside it ──────────
    if (item.entity_type === "section" && item.entity_id === section_id
        && entity_type !== "section") {
      return { type: "block", existing: item };
    }

    // ── 1b. Koil item blocks new individual items from same section ──
    if (item.entity_type === "koil" && item.section_id === section_id
        && entity_type !== "koil") {
      return { type: "block", existing: item };
    }

    // ── 2. Full pathu blocks new children of that pathu ──────
    // Full pathu: entity_type=pathu, pathu_id=null, is_child=false
    // Its entity_id = first_child_id of the pathu group
    if (item.entity_type === "pathu" && item.pathu_id === null && !item.is_child) {
      const firstChildId = item.entity_id; // first child's pathu_id = group identifier
      // Block: new child pathu whose parent group matches (pathu_id = firstChildId)
      // Must also match section to avoid cross-section false positives
      if (is_child && entity_type === "pathu"
          && pathu_id === firstChildId
          && Number(item.section_id) === Number(section_id)) {
        return { type: "block", existing: item };
      }
      // NOTE: do NOT block thirumozhi items here — thirumozhi sections (4,5) are
      // completely separate from pathu sections (2,11,26) and pathu_id=null on
      // thirumozhi items would cause null===null false match
    }

    // ── 3. Rettai group conflicts ─────────────────────────────
    if (item.entity_type === "rettai_group") {
      const src = item.rettai_source;
      // 3a. Exact duplicate rettai (same source, same type) — block
      // But allow if new item is full pathu/section replacing it
      if (src.entity_type === entity_type && src.entity_id === entity_id
          && is_child) {
        return { type: "block", existing: item };
      }
      // 3b. Full pathu rettai (not child rettai) blocks new child of that pathu
      if (!item.is_child && entity_type === "pathu" && is_child
          && pathu_id === src.entity_id) {
        return { type: "block", existing: item };
      }
    }
  }
  return null;
}

// Check if inferior items exist that should be silently replaced by a new superior.
// Only called when adding a FULL pathu or FULL section (never for children).
function findInferiorItems(entity_type, entity_id, section_id, pathu_id, is_child, global_no_start, global_no_end, pathu_no) {
  // Only full pathus and full sections can have inferiors
  const newItemIsFullPathu = entity_type === "pathu" && pathu_id === null && !is_child;
  const newItemIsSection   = entity_type === "section";
  const newItemIsThirumozhi = entity_type === "thirumozhi";
  const newItemIsChildPathu = entity_type === "pathu" && is_child;

  // For thirumozhi or child pathu: remove pasurams that belong to it.
  // Prefer the reliable id key (pasuram.pathu_id === this thirumozhi's id);
  // fall back to global_no range when available.
  if (newItemIsThirumozhi || newItemIsChildPathu) {
    return selectedItems.filter(i =>
      i.entity_type === "pasuram" && (
        (i.pathu_id != null && Number(i.pathu_id) === Number(entity_id)) ||
        (global_no_start && global_no_end &&
         i.entity_id >= global_no_start && i.entity_id <= global_no_end)
      )
    );
  }

  if (!newItemIsFullPathu && !newItemIsSection) return [];

  const toRemove = [];
  for (const item of selectedItems) {
    if (newItemIsSection) {
      // Full section replaces everything from same section (pathu, child, pasuram, rettai)
      if (item.section_id === section_id && item.entity_id !== entity_id) {
        toRemove.push(item);
      }
    } else if (newItemIsFullPathu) {
      // Full pathu X replaces:
      //  - child thirumozhi items whose parent = X (stored pathu_id = X, entity_id ≠ X)
      // Remove all children of this pathu: is_child=true AND pathu_id = first_child_id (entity_id)
      // Note: child 1 has entity_id === first_child_id, so the old entity_id !== entity_id
      // check wrongly excluded it. Use is_child flag instead.
      // Child pathu: identified by pathu_id being non-null (full pathu has pathu_id=null)
      // Do NOT use item.is_child — it may be undefined after reload from DB
      if (item.entity_type === "pathu"
          && item.pathu_id !== null
          && item.pathu_id === entity_id) {
        toRemove.push(item);
      }
      //  - rettai_group for a child of this pathu (pathu_id = X = full pathu id)
      //    OR rettai_group for the full pathu itself (rettai_source.entity_id = X)
      if (item.entity_type === "rettai_group" && item.rettai_source) {
        const srcId = item.rettai_source.entity_id;
        if (
          item.pathu_id === entity_id ||          // child rettai under this pathu
          srcId === entity_id                      // full-pathu rettai for same pathu
        ) {
          toRemove.push(item);
        }
      }
      //  - individual pasurams within this pathu's global_no range (if range known)
      if (item.entity_type === "pasuram" && global_no_start && global_no_end &&
          item.entity_id >= global_no_start && item.entity_id <= global_no_end) {
        toRemove.push(item);
      }
      //  - individual pasurams by section_id + pathu_no (when range not available)
      if (item.entity_type === "pasuram" && pathu_no &&
          Number(item.section_id) === Number(section_id)) {
        // pasuram's pathu_id is a specific thirumozhi — check it belongs to same pathu_no
        // We compare via section_id match only as a safe approximation since
        // pathu_no is not stored on pasuram items
        // Actually use: pasuram item stores pathu_id which IS a pathu_master.pathu_id
        // We need to check if that pathu_id belongs to our pathu_no group
        // Store pathu_no on pasuram items at confirm time to enable this check
        if (item.pathu_no && Number(item.pathu_no) === Number(pathu_no)) {
          toRemove.push(item);
        }
      }
    }
  }
  // Deduplicate
  const seen = new Set();
  return toRemove.filter(i => {
    const key = `${i.entity_type}_${i.entity_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Final de-overlap pass (applied at save/build time). Koil is added as a
// block and does NOT swallow at add-time, so a koil item can still coexist
// with individually-picked items of the same section, or a late parent with
// its children. This pass drops any item that a superior already covers, so
// no two overlapping items ever reach render. Chronological order is handled
// separately by the reorder system, so order here does not matter.
function isSuperiorItem(sup, sub) {
  if (sup === sub) return false;
  // Full section covers everything in that section
  if (sup.entity_type === "section"
      && Number(sup.entity_id) === Number(sub.section_id)
      && sub.entity_type !== "section") return true;
  // Koil covers non-koil items of the same section (legacy koil items only)
  if (sup.entity_type === "koil"
      && Number(sup.section_id) === Number(sub.section_id)
      && sub.entity_type !== "koil") return true;
  // Full pathu (pathu_id=null, not a child) covers its child pathus
  if (sup.entity_type === "pathu" && (sup.pathu_id == null) && !sup.is_child
      && sub.entity_type === "pathu" && sub.pathu_id != null
      && Number(sub.pathu_id) === Number(sup.entity_id)
      && Number(sub.section_id) === Number(sup.section_id)) return true;

  // Pasuram is the lowest unit — any ancestor covers it (id-based, reload-safe):
  if (sub.entity_type === "pasuram") {
    // Full pathu covers pasurams of the same section + pathu_no
    if (sup.entity_type === "pathu" && (sup.pathu_id == null) && !sup.is_child
        && sup.pathu_no != null && sub.pathu_no != null
        && Number(sup.section_id) === Number(sub.section_id)
        && Number(sup.pathu_no) === Number(sub.pathu_no)) return true;
    // Child thirumozhi/thiruvaimozhi (entity_id = that thirumozhi) covers its pasurams
    if ((sup.entity_type === "thirumozhi" || (sup.entity_type === "pathu" && sup.is_child))
        && sub.pathu_id != null && Number(sub.pathu_id) === Number(sup.entity_id)) return true;
  }
  return false;
}
function removeCoexisting(items) {
  const kept = items.filter(sub => !items.some(sup => isSuperiorItem(sup, sub)));
  const seen = new Set();
  return kept.filter(i => {
    const key = `${i.entity_type}_${i.entity_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ─────────────────────────────────────────────
// ADD / REMOVE
// ─────────────────────────────────────────────
function addItem(entity_type, entity_id, label, global_no_start, section_id, pathu_id, is_child, global_no_end, pathu_no, from_koil, item_opt) {
  // Ahobila Madam Arulicheyals: inform before adding — their selection
  // switches the sattrumurai to the Madam order.
  if (entity_type === "section" && (Number(entity_id) === 52 || Number(entity_id) === 53)) {
    const ok = confirm(uiText("ahobilaConfirm"));
    if (!ok) return;
  }
  // For full pathu (pathu_id=null, is_child=false): skip early-return duplicate check
  // because child 1 has the same entity_id and would wrongly block the full pathu from being added.
  // Full pathu needs to proceed to findInferiorItems to swallow existing children.
  const isFullPathu = entity_type === "pathu" && pathu_id === null && !is_child;
  if (isFullPathu) {
    // Dedupe full pathu by: same entity_id AND pathu_id===null AND !is_child
    if (selectedItems.some(i => i.entity_type === "pathu" && i.entity_id === entity_id && i.pathu_id === null && !i.is_child)) return;
  } else {
    if (isSelected(entity_type, entity_id)) return;
  }

  const storedPathuId = entity_type === "pathu"
    ? (is_child ? pathu_id : (pathu_id == null ? null : (pathu_id !== entity_id ? pathu_id : entity_id)))
    : (pathu_id || null);

  const conflict = findSuperiorConflict(entity_type, entity_id, section_id, storedPathuId, is_child);
  if (conflict) {
    showToast(`Adiyen, you already selected "${conflict.existing.label}". Please delete it first to change.`);
    return;
  }

  const inferiors = findInferiorItems(entity_type, entity_id, section_id, storedPathuId, is_child, global_no_start, global_no_end, pathu_no);
  if (inferiors.length) {
    const removedLabels = inferiors.map(i => i.label).join(", ");
    inferiors.forEach(i => {
      selectedItems = selectedItems.filter(
        s => !(s.entity_type === i.entity_type && s.entity_id === i.entity_id)
      );
    });
    showToast(`Adiyen, previous selection "${removedLabels}" replaced with "${label}"`);
  }

  placeNew({
    entity_type, entity_id, label,
    global_no_start: global_no_start || 0,
    global_no_end:   global_no_end   || 0,
    section_id:      section_id      || null,
    pathu_id:        storedPathuId,
    is_child:        !!(is_child),
    pathu_no:        pathu_no        || null,
    from_koil:       from_koil ? 1 : 0,
    item_opt:        item_opt        || null
  });
  isDirty = true;
  renderSelected();
}

function removeItem(entity_type, entity_id) {
  selectedItems = selectedItems.filter(
    i => !(i.entity_type === entity_type && i.entity_id === entity_id)
  );
  isDirty = true;
  renderSelected();
}

function isSelected(entity_type, entity_id) {
  return selectedItems.some(
    i => i.entity_type === entity_type && i.entity_id === entity_id
  );
}

// ─────────────────────────────────────────────
// PRIORITY ORDER
// ─────────────────────────────────────────────
// ── Recital order rules (all sects, Vadakalai included) ──
// 1 / 8 / 3 (and their Rettai) ALWAYS come first, in that order, and can
// never be moved — not by Reorder, drag, or All Days. Everything else is
// chronological (global_no_start) unless the user reordered it, in which
// case the user's order is kept for those items.
const PINNED_SECTIONS = [1, 8, 3];
function pinnedRank(item) {
  const sid = item.entity_type === "section"      ? Number(item.entity_id)
            : item.entity_type === "rettai_group" ? Number(item.section_id)
            : null;
  return PINNED_SECTIONS.indexOf(sid);       // -1 = not pinned
}
function isPinned(item) { return pinnedRank(item) >= 0; }
function byChrono(a, b) { return (a.global_no_start || 9999) - (b.global_no_start || 9999); }
function finalOrder(items, keepUserOrder) {
  const pinned = items.filter(isPinned).sort((a, b) => pinnedRank(a) - pinnedRank(b));
  const rest   = items.filter(i => !isPinned(i) && !isStotraItem(i) && !isAvItem(i));
  if (!keepUserOrder) rest.sort(byChrono);
  // Thaniyan / vazhi after the pasurams, in their chosen order (global_no_start)
  const av      = items.filter(isAvItem).sort(byChrono);
  // Sthothram always after them, in the Sthothram page order
  const stotras = items.filter(isStotraItem).sort(byChrono);
  return [...pinned, ...rest, ...av, ...stotras];
}
function applyPriorityOrder(items) { return finalOrder(items, false); }

// In a list with the user's own order, a NEW item goes to its chronological
// place: just before the first item (top to bottom) that comes later in the
// 4000; items the user moved stay where they are. No later item → at the end.
function insertChrono(list, item) {
  const g   = item.global_no_start || 9999;
  const idx = list.findIndex(x => (x.global_no_start || 9999) > g);
  return idx < 0 ? [...list, item] : [...list.slice(0, idx), item, ...list.slice(idx)];
}
// Add one item to selectedItems. Without a custom order the list is simply
// chronological (finalOrder sorts it); with one, place it chronologically.
function placeNew(item) {
  if (!userOrdered || isPinned(item) || isStotraItem(item) || isAvItem(item)) { selectedItems.push(item); return; }
  const ordered = finalOrder(selectedItems, true);
  selectedItems = [...ordered.filter(isPinned),
                   ...insertChrono(ordered.filter(i => !isPinned(i)), item)];
}

// Same rule for worker-format items (rettai items keep entity_type "section")
function pinnedRankW(w) {
  return w.entity_type === "section" ? PINNED_SECTIONS.indexOf(Number(w.entity_id)) : -1;
}

// "How should All Days be applied?" — Add / Replace / Cancel.
// Resolves "add", "replace" or null (Cancel: nothing is saved or changed).
function askApplyAllDays() {
  return new Promise(resolve => {
    const ov = document.createElement("div");
    ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px";
    ov.innerHTML = `
      <div style="background:#fff9ed;border:2px solid #c8a84b;border-radius:12px;max-width:380px;width:100%;padding:16px;font-family:inherit">
        <div style="font-weight:700;color:#7a4d00;font-size:15px;margin-bottom:6px">${uiText("adiyen")}</div>
        <div style="font-size:13px;color:#2a1a00;margin-bottom:14px">
          How should this All Days selection be applied to every day (Sun – Sat)?
        </div>
        <button class="recital-btn-primary" data-c="add" style="width:100%;margin-bottom:8px">
          Add to every day<br>
          <span style="font-size:11px;font-weight:400">each day keeps its own items, these are added</span>
        </button>
        <button class="recital-btn-primary" data-c="replace" style="width:100%;margin-bottom:8px">
          Replace every day<br>
          <span style="font-size:11px;font-weight:400">every day gets exactly this list</span>
        </button>
        <button class="recital-btn-secondary" data-c="" style="width:100%">Cancel</button>
      </div>`;
    ov.addEventListener("click", e => {
      const b = e.target.closest("button[data-c]");
      if (!b) return;
      if (ov.parentNode) document.body.removeChild(ov);
      document.body.style.overflow = "";
      resolve(b.dataset.c || null);
    });
    document.body.appendChild(ov);
    document.body.style.overflow = "hidden";
  });
}

// ─────────────────────────────────────────────
// TOAST MESSAGE
// ─────────────────────────────────────────────
function showToast(msg) {
  const toast = document.getElementById("r-toast");
  if (!toast) return;
  toast.textContent = msg;
  toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 4000);
}

// ─────────────────────────────────────────────
// FULL / RETTAI POPUP
// ─────────────────────────────────────────────
function showFullRettaiPopup(entity_type, entity_id, label, global_no_start, section_id, pathu_id, global_no_end, is_child, pathu_no) {
  pendingItem = { entity_type, entity_id, label, global_no_start, section_id, pathu_id,
                  global_no_end: global_no_end || 0, is_child: !!is_child,
                  pathu_no: pathu_no || null };
  const sub   = document.getElementById("r-popup-sub");
  if (sub) sub.textContent = `What would you like to add for "${label}"?`;
  const mpBtn = document.getElementById("r-popup-mp");
  if (mpBtn) mpBtn.style.display = mpAllowed(section_id) ? "" : "none";
  const overlay = document.getElementById("r-popup-overlay");
  if (overlay) overlay.classList.add("open");
}

// ─────────────────────────────────────────────
// CATALOG
// ─────────────────────────────────────────────
async function loadCatalog() {
  try {
    const sect  = localStorage.getItem("sect") || "T";
    await loadAnadhyayana();                 // know if today is Anadhyayana before we render
    const res   = await fetch(`${WORKER}/recital/catalog?sect=${sect}`);
    catalogData = await res.json();
    renderCatalogIntoDOM();
  } catch(e) {}
  loadStotraCatalog();
}

// Per-section sect, mirroring section_master (B=both, T=Thenkalai, V=Vadakalai).
// Only the non-B sections are listed; everything else defaults to "B".
// 52 & 53 are Vadakalai but Ahobila-Madam-only (handled in recitalSectAllows).
const SECTION_SECT = {
  25:"T", 27:"T", 28:"T", 29:"T", 30:"T", 31:"T",
  32:"V", 33:"V", 34:"V", 35:"V", 36:"V", 37:"V", 38:"V", 39:"V", 40:"V", 41:"V",
  42:"V", 43:"V", 44:"V", 45:"V", 46:"V", 47:"V", 48:"V", 49:"V", 50:"V", 51:"V",
  52:"V", 53:"V"
};
function sectOfSection(sec) {
  if (sec && sec.sect) return String(sec.sect).toUpperCase();
  return SECTION_SECT[Number(sec.section_id)] || "B";
}
// Personal recital: show only the registered user's sect.
//   Thenkalai → B or T
//   Vadakalai → B or V, but 52/53 only when subsect = madam
function recitalSectAllows(sec) {
  const s     = sectOfSection(sec);
  const sect  = (localStorage.getItem("sect") || "T").toUpperCase();
  const madam = (localStorage.getItem("subsect") || "").toLowerCase() === "madam";
  const id    = Number(sec.section_id);
  if (sect === "V") {
    if (s === "T") return false;                       // Thenkalai-only work
    if ((id === 52 || id === 53) && !madam) return false; // Madam-only additions
    return true;                                       // B or V
  }
  return s !== "V";                                    // Thenkalai: B or T
}

function renderCatalogIntoDOM() {
  const el = document.getElementById("r-catalog-list");
  if (!el) return;
  let html = "";

  // Anadhyayana Kalam → focused catalog: only the qualified Prabandhams, with
  // a one-line note so the short list reads as intentional, not broken.
  if (_anaState && _anaState.active) {
    html += `<div style="background:#fff6e0;border:1px solid #e0c070;border-radius:10px;
      padding:10px 14px;margin-bottom:12px;font-size:13px;color:#7a4d00;line-height:1.5">
      🙏 <b>${uiText("anadhyayanaLabel")}</b> — only these Prabandhams are recited in this period.
      To recite anything else, please use the Naalayiram Tree.</div>`;
  }

  const KOIL_HTML = `<div class="r-thousand-group">
    <div class="r-thousand-name">கோயில் திருமொழிகள்</div>
    <div class="r-section-card" onclick="window._recitalAddKoil(1)">
      <div class="r-section-name">கோயில் திருமொழி</div>
      <div style="color:#b38b2e">+</div>
    </div>
    <div class="r-section-card" onclick="window._recitalAddKoil(2)">
      <div class="r-section-name">கோயில் திருவாய்மொழி</div>
      <div style="color:#b38b2e">+</div>
    </div>
  </div>`;
  for (const thousand of catalogData) {
    if (!thousand.sections.length) continue;
    const allowed = thousand.sections.filter(sec => recitalSectAllows(sec) && anaSectionQualifies(sec));
    if (!allowed.length) continue;
    html += `<div class="r-thousand-group">
      <div class="r-thousand-name">${thousand.thousand_name}</div>`;
    for (const sec of allowed) {
      html += `<div class="r-section-card"
        onclick="window._recitalOpenSection(
          ${sec.section_id},'${escHtml(sec.section_name)}',
          ${sec.global_no_start || 0})">
        <div class="r-section-name">${sec.section_name}</div>
        <div style="color:#b38b2e">›</div>
      </div>`;
    }
    html += `</div>`;
    // Koil thirumozhis are part of the 4000 (B) — not recited during Anadhyayana.
    if (!(_anaState && _anaState.active) && thousand.thousand_id === 4) html += KOIL_HTML;
  }
  el.innerHTML = html;
}

// ─────────────────────────────────────────────
// SELECTED LIST
// ─────────────────────────────────────────────
// ─────────────────────────────────────────────
// RE-ORDER MY SELECTION (Reorder ⇅ button)
// Vadagalai sub-sect traditions carry their own recital orders —
// this lets the user set one. Sets userOrdered only when the final
// order differs from canonical.
// ─────────────────────────────────────────────
function showReorderScreen(onDone) {
  // 1 / 8 / 3 are fixed at the top; only the other items can be moved
  const pinned = finalOrder(selectedItems, false).filter(isPinned);
  let order = finalOrder(selectedItems, userOrdered).filter(i => !isPinned(i) && !isStotraItem(i) && !isAvItem(i));
  const avFixed      = finalOrder(selectedItems, userOrdered).filter(isAvItem);   // ordered in their own box
  const stotrasFixed = selectedItems.filter(isStotraItem);   // always last, never moved
  const canonicalKey = applyPriorityOrder(selectedItems).filter(i => !isPinned(i) && !isStotraItem(i) && !isAvItem(i))
    .map(i => `${i.entity_type}_${i.entity_id}`).join("|");

  const overlay = document.createElement("div");
  overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9998;display:flex;align-items:center;justify-content:center;padding:16px";

  const btnCss = "border:1px solid #c8a84b;background:#fff;color:#7a4d00;border-radius:6px;width:30px;height:30px;font-size:13px;cursor:pointer;flex-shrink:0";
  const draw = () => {
    overlay.innerHTML = `
      <div style="background:#fff9ed;border:2px solid #c8a84b;border-radius:12px;max-width:430px;width:100%;max-height:82vh;display:flex;flex-direction:column;font-family:inherit">
        <div style="padding:14px 16px 4px;display:flex;align-items:center;justify-content:space-between">
          <span style="font-weight:700;color:#7a4d00;font-size:15px">${uiText("reorderSelection")}</span>
          <span style="cursor:pointer;font-size:18px;color:#7a4d00;line-height:1;padding:0 4px"
                onclick="window._rReorderExit()" title="Close">✕</span>
        </div>
        <div style="padding:0 16px 6px;font-size:12px;color:#b38b2e">${uiText("recitalOrderNote")}</div>
        <div style="overflow-y:auto;padding:6px 16px;flex:1">
          ${pinned.map(it => `
            <div style="display:flex;align-items:center;gap:8px;background:#f5ecd2;border:1px solid #e8d9b0;border-radius:8px;padding:8px 10px;margin-bottom:6px">
              <span style="flex:1;font-size:13px;color:#2a1a00">${it.label}</span>
              <span style="font-size:11px;color:#b38b2e;flex-shrink:0">🔒 always first</span>
            </div>`).join("")}
          ${order.map((it, i) => `
            <div style="display:flex;align-items:center;gap:8px;background:#fff;border:1px solid #e8d9b0;border-radius:8px;padding:8px 10px;margin-bottom:6px">
              <span style="flex:1;font-size:13px;color:#2a1a00">${it.label}</span>
              <button style="${btnCss};${i === 0 ? "opacity:.35" : ""}" ${i === 0 ? "disabled" : ""}
                      onclick="window._rReorderMove(${i},-1)">▲</button>
              <button style="${btnCss};${i === order.length - 1 ? "opacity:.35" : ""}" ${i === order.length - 1 ? "disabled" : ""}
                      onclick="window._rReorderMove(${i},1)">▼</button>
            </div>`).join("")}
        </div>
        <div style="padding:10px 16px 14px;display:flex;gap:8px">
          <button class="recital-btn-secondary" style="flex:1"
                  onclick="window._rReorderReset()">${uiText("resetOrder")}</button>
          <button class="recital-btn-primary" style="flex:1"
                  onclick="window._rReorderDone()">${uiText("apply")}</button>
        </div>
      </div>`;
  };

  window._rReorderMove = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    draw();
  };
  window._rReorderReset = () => { order = applyPriorityOrder(selectedItems).filter(i => !isPinned(i) && !isStotraItem(i) && !isAvItem(i)); draw(); };
  // Exit without applying the order or saving (used when neither option is done)
  window._rReorderExit = () => {
    if (overlay.parentNode) document.body.removeChild(overlay);
    document.body.style.overflow = "";
  };
  window._rReorderDone  = () => {
    const newKey = order.map(i => `${i.entity_type}_${i.entity_id}`).join("|");
    userOrdered   = (newKey !== canonicalKey);
    selectedItems = [...pinned, ...order, ...avFixed, ...stotrasFixed];
    isDirty       = true;
    document.body.removeChild(overlay);
    document.body.style.overflow = "";
    renderSelected();
    onDone();
  };

  draw();
  document.body.appendChild(overlay);
  document.body.style.overflow = "hidden";
}

function renderSelected() {
  renderStotraCatalog();                 // keep the Sthothram ticks in step
  renderAvPicker();                      // and the thaniyan / vazhi ticks
  const el = document.getElementById("r-selected-list");
  if (!el) return;
  if (!selectedItems.length) {
    el.innerHTML = `<div class="r-selected-empty">${uiText("nothingSelected")}</div>`;
    return;
  }
  // Canonical priority order (sec1 → sec8 → sec3 → others by global_no_start)
  // unless the user set a custom order via Reorder ⇅ (Vadagalai sub-sect
  // traditions carry their own recital orders — is_user_ordered flag).
  selectedItems = finalOrder(selectedItems, userOrdered);
  const displayItems = selectedItems;
  let html = "";
  displayItems.forEach((item, i) => {
    // Find original index for drag-drop (drag operates on selectedItems array)
    const origIdx = selectedItems.indexOf(item);
    html += `<div class="r-selected-item" draggable="true"
      ondragstart="window._recitalDragStart(${origIdx})"
      ondragover="window._recitalDragOver(event)"
      ondrop="window._recitalDragDrop(${origIdx})"
      ondragend="window._recitalDragEnd()">
      <span style="color:#ccc;cursor:grab;font-size:16px;flex-shrink:0">☰</span>
      <span class="r-selected-item-label">${item.label}</span>
      <span style="color:#c0392b;cursor:pointer;font-weight:700;flex-shrink:0"
            onclick="window._recitalRemoveItem('${item.entity_type}',${item.entity_id})">✕</span>
    </div>`;
  });
  el.innerHTML = html;
}

// ─────────────────────────────────────────────
// MODAL
// ─────────────────────────────────────────────
async function openSectionModal(section_id, section_name, global_no_start) {

  // Special direct sections — no modal, no popup
  if (SPECIAL_DIRECT.has(section_id)) {
    addItem("section", section_id, section_name, global_no_start, section_id, null);
    return;
  }

  // Standalone sections (Type 3) — show Full/Rettai popup directly
  if (!PATHU_SECTIONS.has(section_id) && !THIRUMOZHI_SECTIONS.has(section_id)) {
    showFullRettaiPopup("section", section_id, section_name, global_no_start, section_id, null);
    return;
  }

  // Type 1 and 2 — open modal
  const res  = await fetch(`${WORKER}/recital/catalog?section_id=${section_id}`);
  const data = await res.json();
  modalStack = [];
  modalStack.push({ level:"section", section_id, section_name, data, global_no_start });
  renderModalContent();
  document.getElementById("r-modal-overlay").classList.add("open");
}

function renderModalContent() {
  const frame = modalStack[modalStack.length - 1];
  document.getElementById("r-modal-title").textContent = frame.section_name;
  document.getElementById("r-modal-back").style.display =
    modalStack.length > 1 ? "block" : "none";

  let html = "";

  if (frame.level === "section") {
    html += `<div class="r-modal-option">
      <input type="checkbox" ${isSelected("section", frame.section_id) ? "checked" : ""}
             onchange="window._recitalToggleSection(
               ${frame.section_id},'${escHtml(frame.section_name)}',
               ${frame.global_no_start||0},this.checked)">
      <span class="r-modal-option-label">Full ${frame.section_name}</span>
    </div>
    <div class="r-modal-divider">${uiText("orSelectSpecific")}</div>`;

    if (frame.data.type === "pathu") {
      for (const p of frame.data.items) {
        html += `<div class="r-modal-option">
          <input type="checkbox" ${selectedItems.some(i => i.entity_type==="pathu" && i.entity_id===p.pathu_id && i.pathu_id===null && !i.is_child) ? "checked" : ""}
                 onchange="window._recitalTogglePathuCheck(
                   ${frame.section_id},'${escHtml(frame.section_name)}',
                   ${p.pathu_id},'${escHtml(p.pathu_name)}',${p.pathu_no},${p.global_no_start||0},this.checked)">
          <span class="r-modal-option-label">${p.pathu_name}</span>
          <span class="r-modal-drill"
                onclick="window._recitalOpenPathu(
                  ${frame.section_id},'${escHtml(frame.section_name)}',
                  ${p.pathu_no},'${escHtml(p.pathu_name)}',${p.pathu_id},${p.global_no_start||0})">
            Thirumozhi ›
          </span>
        </div>`;
      }
    } else if (frame.data.type === "thirumozhi") {
      for (const t of frame.data.items) {
        const thiruName    = t.thirumozhi_name    || "";
        const thiruHeading = t.thirumozhi_heading || "";
        const label = [frame.section_name, thiruName, thiruHeading].filter(Boolean).join(" — ");
        html += `<div class="r-modal-option">
          <input type="checkbox" ${isSelected("thirumozhi", t.thirumozhi_id) ? "checked" : ""}
                 onchange="window._recitalToggleThirumozhiCheck(
                   ${t.thirumozhi_id},'${escHtml(label)}',
                   ${t.global_no_start||0},${t.global_no_end||0},
                   ${frame.section_id},null,this.checked)">
          <span class="r-modal-option-label">
            ${t.thirumozhi_no}. ${[thiruName, thiruHeading].filter(Boolean).join(" — ")}
          </span>
        </div>`;
      }
    }
  }

  if (frame.level === "pathu") {
    html += `<div class="r-modal-option">
      <input type="checkbox" ${selectedItems.some(i => i.entity_type==="pathu" && i.entity_id===frame.pathu_id && i.pathu_id===null && !i.is_child) ? "checked" : ""}
             onchange="window._recitalTogglePathuCheck(
               ${frame.section_id},'${escHtml(frame.section_name)}',
               ${frame.pathu_id},'${escHtml(frame.pathu_name)}',${frame.pathu_no||0},${frame.global_no_start||0},this.checked)">
      <span class="r-modal-option-label">Full ${frame.pathu_name}</span>
    </div>
    <div class="r-modal-divider">${uiText("orSelectThirumozhi")}</div>`;

    for (const t of frame.data.items) {
      const subunit  = t.pathu_subunit_name || "";
      const heading  = t.thirumozhi_heading  || t.pathu_heading || "";
      const label    = [frame.section_name, frame.pathu_name, subunit, heading]
                         .filter(Boolean).join(" — ");
      html += `<div class="r-modal-option">
        <input type="checkbox" ${isSelected("pathu", t.pathu_id) ? "checked" : ""}
               onchange="window._recitalToggleThirumozhiPathuCheck(
                 ${t.pathu_id},'${escHtml(label)}',
                 ${t.global_no_start||0},${t.global_no_end||0},
                 ${frame.section_id},${frame.pathu_id},this.checked)">
        <span class="r-modal-option-label">
          ${t.sub_unit_no}. ${t.thirumozhi_heading || t.pathu_subunit_name}
        </span>
      </div>`;
    }
  }

  document.getElementById("r-modal-content").innerHTML = html;
}

// ─────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────
function groupPasurams(rows) {
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.global_no)) {
      map.set(row.global_no, {
        global_no:        row.global_no,
        local_pasuram_no: row.local_pasuram_no,
        double_recital:   row.double_recital,
        groups:           new Map()
      });
    }
    const p = map.get(row.global_no);
    if (!p.groups.has(row.recital_group)) p.groups.set(row.recital_group, []);
    p.groups.get(row.recital_group).push(row);
  }
  return [...map.values()].map(p => ({ ...p, groups: [...p.groups.values()] }));
}

function renderLines(lines) {
  let html = "";
  let currentGroup = null;
  for (const line of lines) {
    if (line.line_role === "title") {
      html += `<div class="r-thaniyan-title">${line.line_text}</div>`;
    } else if (line.line_role === "subhead") {
      html += `<div class="r-thaniyan-subhead">${line.line_text}</div>`;
    } else {
      if (line.line_group !== currentGroup) {
        if (currentGroup !== null) html += `</div>`;
        html += `<div class="r-thaniyan-group">`;
        currentGroup = line.line_group;
      }
      html += `<div class="r-line">${line.line_text}</div>`;
    }
  }
  if (currentGroup !== null) html += `</div>`;
  return html;
}

function escHtml(str) {
  return String(str || "")
    .replace(/&/g,"&amp;")
    .replace(/'/g,"&#39;")
    .replace(/"/g,"&quot;");
}

function buildLabel(entity_type, entity_id) {
  if (entity_type === "section") {
    for (const t of catalogData) {
      const sec = t.sections.find(s => s.section_id === entity_id);
      if (sec) return sec.section_name;
    }
  }
  if (entity_type === "pasuram")    return `Pasuram ${entity_id}`;
  if (entity_type === "pathu")      return `Pathu ${entity_id}`;
  if (entity_type === "thirumozhi") return `Thirumozhi ${entity_id}`;
  return `${entity_type} ${entity_id}`;
}

async function loadExistingPlan() {
  const mobile      = localStorage.getItem("mobile");
  const dayToLoad   = selectedDay;
  try {
    const res  = await fetch(
      `${WORKER}/recital/plan?mobile=${encodeURIComponent(mobile)}&day=${dayToLoad}`
    );
    const data = await res.json();

    // Guard: if user switched day while loading, discard stale result
    if (dayToLoad !== selectedDay) return;

    if (!data.plan || !data.items || !data.items.length) {
      // No plan saved for this day — start blank (not a load error)
      selectedItems    = [];
      isDirty          = false;
      userOrdered      = false;
      planLoadedForDay = dayToLoad;
      renderSelected();
      avMadamDefaults(dayToLoad);   // Vadakalai Madam: Desikan + Adivan vazhi start ticked
      return;
    }
    // Restore user-order flag for this day's plan
    userOrdered = Number(data.plan.is_user_ordered) === 1;

    // Resolve proper labels from worker
    const labelRes  = await fetch(`${WORKER}/recital/resolve-labels`, {
      method:  "POST",
      headers: { "Content-Type": "application/json" },
      body:    JSON.stringify({ items: data.items })
    });
    const labelData = await labelRes.json();

    if (dayToLoad !== selectedDay) return; // guard again after async

    // Build a lookup of DB items by entity_type+entity_id for metadata
    const dbItemMap = new Map();
    for (const dbItem of data.items) {
      dbItemMap.set(`${dbItem.entity_type}_${dbItem.entity_id}`, dbItem);
    }

    selectedItems = labelData.labels.map(item => {
      const dbItem = dbItemMap.get(`${item.entity_type}_${item.entity_id}`) || {};

      // Restore rettai_group items
      if (dbItem.is_rettai) {
        // Determine pathu_id: for child rettai = parent pathu id; for full = entity_id
        const restoredPathuId = dbItem.pathu_id || item.pathu_id || null;
        // is_child: pathu_id is set (child rettai always has pathu_id stored)
        // Do NOT use pathu_id !== entity_id — MIN child has them equal (coincidence)
        // Any rettai with a pathu_id stored is a child rettai
        const isChild = !!(restoredPathuId);
        // Append rettai marker to label — count not available on reload, show just இரட்டை
        const rettaiLabel = item.label.includes("இரட்டை")
          ? item.label
          : `${item.label} — இரட்டை`;
        return {
          entity_type:     "rettai_group",
          entity_id:       item.entity_id,
          rettai_key:      `${item.entity_type}_${item.entity_id}`,
          rettai_source:   { entity_type: item.entity_type, entity_id: item.entity_id },
          label:           rettaiLabel,
          global_no_start: dbItem.global_no_start || item.global_no_start || 0,
          section_id:      dbItem.section_id  || item.section_id  || null,
          pathu_id:        isChild ? restoredPathuId : (item.entity_id),
          is_child:        isChild,
          pasurams:        []
        };
      }

      // For pathu items: restore pathu_id from DB
      // Full pathu: pathu_id=null in DB (worker convention) → restore as null → is_child=false
      // Child pathu: pathu_id=first_child_id in DB (non-null) → restore as-is → is_child=true
      const restoredPathuId = (item.pathu_id !== undefined && item.pathu_id !== null)
        ? item.pathu_id
        : (dbItem.pathu_id !== undefined ? dbItem.pathu_id : null);
      const finalPathuId = item.entity_type === "pathu"
        ? restoredPathuId   // null = full pathu, non-null = child — no fallback
        : restoredPathuId;

      return {
        entity_type:     item.entity_type,
        entity_id:       item.entity_id,
        label:           item.label,
        global_no_start: item.entity_type === "pasuram" ? item.entity_id
                       : (item.global_no_start || dbItem.global_no_start || 0),
        section_id:      item.section_id  || dbItem.section_id  || null,
        pathu_id:        finalPathuId,
        is_child:        item.entity_type === "pathu" ? (finalPathuId !== null) : false,
        from_koil:       (dbItem.from_koil || item.from_koil) ? 1 : 0,
        item_opt:        dbItem.item_opt || item.item_opt || null,
        label:           (dbItem.item_opt === "mp" && !item.label.includes(MP_SUFFIX))
                           ? item.label + MP_SUFFIX : item.label
      };
    });

    isDirty          = false;   // freshly loaded = clean
    planLoadedForDay = dayToLoad;
    renderSelected();
    avRelabel();                // names for the thaniyan / vazhi items

    // Background: update rettai labels with actual pasuram count
    const rettaiItems = selectedItems.filter(i => i.entity_type === "rettai_group");
    if (rettaiItems.length) {
      Promise.all(rettaiItems.map(async item => {
        try {
          const src = item.rettai_source;
          const params = new URLSearchParams({ entity_type: src.entity_type, entity_id: src.entity_id });
          if (item.is_child) {
            params.set("is_child", "1");
            if (item.global_no_start) params.set("gns", item.global_no_start);
            // gne not stored — worker will look it up from pathu_master
          }
          const res  = await fetch(`${WORKER}/recital/rettai?${params}`);
          const data = await res.json();
          const count = data.pasurams?.length || 0;
          if (count > 0) {
            // Update label: replace "— இரட்டை" with "— இரட்டை (N pasurams)"
            item.label = item.label.replace(/ — இரட்டை.*$/, "") + ` — இரட்டை (${count} pasurams)`;
          }
        } catch(e) {}
      })).then(() => renderSelected());
    }

  } catch(e) {
    console.error("loadExistingPlan error:", e);
  }
}
// ─────────────────────────────────────────────
// STHOTHRAM
// A whole stotra is one item: entity_type "stotra", entity_id = stotra_id.
// One sarga / dasakam of a long work (Ramayanam kandas, Narayaneeyam) is
// "stotra_part", entity_id = stotra_id * 1000 + part_no, so every existing
// type + id key stays unique. Stotras always follow the pasurams, in the
// Sthothram page order: global_no_start = 100000 + place * 1000 + part_no.
// Full only for every other stotra (no single slokas), and they are not
// held back in Anadhyayana Kalam.
// ─────────────────────────────────────────────
const STOTRA_BASE    = 100000;
const STOTRA_LOCALE  = { ta: "ta", deva: "hi", te: "te", kn: "kn", ml: "ml", bn: "bn", gu: "gu", iast: "en" };
// Converted text writes Sri with ஶ (ஶ்ரீ); typed text often with ஸ (ஸ்ரீ).
const STOTRA_SRI     = /^\s*(ஶ்ரீ|ஸ்ரீ|श्री|శ్రీ|ಶ್ರೀ|ശ്രീ|শ্রী|શ્રી|śrī|sri|shri)\s*/i;
let stotraCatalog    = null;   // groups, in Sthothram page order
let stotraById       = {};     // stotra_id → catalog row (with .rank)
let stotraOpen       = {};     // which groups are open
const stotraParts    = {};     // stotra_id → [{part_no, title, section}]

function isStotraItem(i) { return !!i && (i.entity_type === "stotra" || i.entity_type === "stotra_part"); }
function stotraIdOf(i)   { return i.entity_type === "stotra" ? Number(i.entity_id) : Math.floor(Number(i.entity_id) / 1000); }
function stotraScriptParam() {
  try {
    const s = (localStorage.getItem("script") || "ta").toLowerCase();
    return ["te", "kn", "ml", "deva", "iast", "gu", "bn"].includes(s) ? s : "ta";
  } catch (e) { return "ta"; }
}
function stotraPartWord(r) { return /Kandam/i.test(r.name_en || "") ? "sargas" : "dasakams"; }
function stotraGns(stotra_id, part_no) {
  const r = stotraById[stotra_id];
  return STOTRA_BASE + (r ? r.rank : 999) * 1000 + (part_no || 0);
}
function stotraByGns(a, b) { return (a.global_no_start || 0) - (b.global_no_start || 0); }
function stotraLast(items) {
  return [...items.filter(i => !isStotraItem(i)), ...items.filter(isStotraItem).sort(stotraByGns)];
}

// Same order as the Sthothram page: groups in their order; inside a group the
// sub-group of long works first (Srimad Valmiki Ramayanam), then the group's
// stotras alphabetically in the reader's script (Sri and voicing digits set
// aside, long works first), then other sub-groups (Desika Stotras).
function stotraKey(s) {
  return String(s.title || s.name_en || "").normalize("NFC")
    .replace(/[⁰-₟²³¹]/g, "")
    .replace(STOTRA_SRI, "").trim();
}
function buildStotraGroups(rows) {
  let coll = null;
  try { coll = new Intl.Collator(STOTRA_LOCALE[stotraScriptParam()] || "en", { sensitivity: "base" }); } catch (e) {}
  const sortItems = arr => arr.sort((a, b) => {
    if (a.by_part || b.by_part) return a.by_part && b.by_part ? 0 : (a.by_part ? -1 : 1);
    const x = stotraKey(a), y = stotraKey(b);
    return coll ? coll.compare(x, y) : (x < y ? -1 : x > y ? 1 : 0);
  });
  const groups = [], byId = {};
  for (const r of rows) {
    let g = byId[r.group_id];
    if (!g) {
      g = byId[r.group_id] = { id: r.group_id, name: r.group_name || "", order: r.group_order || 999,
                               items: [], subs: [], subById: {} };
      groups.push(g);
    }
    if (r.sub_group_id) {
      let sg = g.subById[r.sub_group_id];
      if (!sg) {
        sg = g.subById[r.sub_group_id] = { id: r.sub_group_id, name: r.sub_group_name || "",
                                          order: r.sub_group_order || 999, items: [] };
        g.subs.push(sg);
      }
      sg.items.push(r);
    } else {
      g.items.push(r);
    }
  }
  groups.sort((a, b) => a.order - b.order);
  let rank = 0;
  stotraById = {};
  const isLong = sg => sg.items.length > 0 && sg.items.every(r => r.by_part);
  for (const g of groups) {
    sortItems(g.items);
    g.subs.sort((a, b) => a.order - b.order);
    g.subs.forEach(sg => sortItems(sg.items));
    g.sections = [
      ...g.subs.filter(isLong).map(sg => ({ sub: sg, items: sg.items })),
      { sub: null, items: g.items },
      ...g.subs.filter(sg => !isLong(sg)).map(sg => ({ sub: sg, items: sg.items }))
    ];
    g.total = 0;
    for (const sec of g.sections) for (const r of sec.items) {
      rank++; r.rank = rank; stotraById[r.stotra_id] = r; g.total++;
    }
  }
  return groups;
}

async function loadStotraCatalog() {
  if (stotraCatalog) { renderStotraCatalog(); return; }
  try {
    const res = await fetch(`${WORKER}/recital/stotra-catalog?script=${stotraScriptParam()}`);
    const j   = await res.json();
    stotraCatalog = buildStotraGroups(j.stotras || []);
  } catch (e) { stotraCatalog = []; }
  renderStotraCatalog();
}

const STOTRA_CSS = `<style>
  .r-sth-group { border:1.5px solid #e8c060; border-radius:10px; margin-bottom:8px; background:#fff; overflow:hidden; }
  .r-sth-head { display:flex; justify-content:space-between; align-items:center; gap:8px; padding:11px 14px;
    background:#fff8e6; cursor:pointer; font-weight:700; color:#4a2c00; font-size:15px; }
  .r-sth-head::before { content:"▶"; font-size:10px; color:#b38b2e; margin-right:6px; transition:transform .15s; }
  .r-sth-group.open .r-sth-head::before { transform:rotate(90deg); }
  .r-sth-head span:first-child { flex:1; }
  .r-sth-n { font-size:11px; background:#d4a843; color:#fff; border-radius:999px; padding:1px 9px; }
  .r-sth-list { display:none; padding:4px 8px 8px; }
  .r-sth-group.open .r-sth-list { display:block; }
  .r-sth-sub { font-size:12px; font-weight:700; color:#7a4d00; background:#fdf3d8; border-radius:6px; padding:5px 10px; margin:6px 0 2px; }
  .r-sth-item, .r-sth-part { display:flex; align-items:center; gap:10px; padding:9px 8px; border-bottom:1px solid #f0e4c4; cursor:pointer; }
  .r-sth-item:last-child, .r-sth-part:last-child { border-bottom:none; }
  .r-sth-item.on, .r-sth-part.on { background:#fff8e6; }
  .r-sth-title { flex:1; min-width:0; font-size:15px; font-weight:600; color:#2a1a00; line-height:1.55; overflow-wrap:anywhere; }
  .r-sth-en { display:block; font-family:Arial,sans-serif; font-size:11px; font-weight:400; color:#8a6a45; }
  .r-sth-mark { flex-shrink:0; font-size:14px; font-weight:700; color:#b38b2e; }
  .r-sth-item.on .r-sth-mark, .r-sth-part.on .r-sth-mark { color:#2f7d32; }
  .r-sth-pno { flex-shrink:0; min-width:2.2em; text-align:right; font-family:Arial,sans-serif; font-size:11px; color:#8a6a45; }
  .r-sth-section { text-align:center; font-weight:700; color:#4a2c00; font-size:13px; margin:10px 0 2px; border-bottom:1px solid #e8d8a0; padding-bottom:3px; }
  .r-sth-note { font-size:12px; color:#8a6a45; text-align:center; margin:10px 0 4px; }
  .r-sth-empty { font-size:13px; color:#999; text-align:center; padding:12px; }
</style>`;

function renderStotraCatalog() {
  const el = document.getElementById("r-stotra-list");
  if (!el || !stotraCatalog) return;
  if (!stotraCatalog.length) {
    el.innerHTML = `<div class="r-sth-empty">The Sthothram list could not be loaded. Please try again.</div>`;
    return;
  }
  const row = r => {
    const full  = isSelected("stotra", r.stotra_id);
    const parts = r.by_part
      ? selectedItems.filter(i => i.entity_type === "stotra_part" && stotraIdOf(i) === r.stotra_id).length : 0;
    const mark  = full ? "✓" : parts ? `✓ ${parts}` : (r.by_part ? "›" : "+");
    const sub   = escHtml(r.name_en || "") + (r.by_part ? ` · ${r.part_count} ${stotraPartWord(r)}` : "");
    return `<div class="r-sth-item${full || parts ? " on" : ""}" onclick="window._recitalStotraTap(${r.stotra_id})">
      <span class="r-sth-title">${r.title || ""}<span class="r-sth-en">${sub}</span></span>
      <span class="r-sth-mark">${mark}</span></div>`;
  };
  let h = STOTRA_CSS;
  for (const g of stotraCatalog) {
    const open = !!stotraOpen[g.id];
    h += `<div class="r-sth-group${open ? " open" : ""}">
      <div class="r-sth-head" onclick="window._recitalStotraGroup(${g.id})"><span>${escHtml(g.name)}</span><span class="r-sth-n">${g.total}</span></div>
      <div class="r-sth-list">`;
    for (const sec of g.sections) {
      if (!sec.items.length) continue;
      if (sec.sub) h += `<div class="r-sth-sub">${escHtml(sec.sub.name)}</div>`;
      h += sec.items.map(row).join("");
    }
    h += `</div></div>`;
  }
  el.innerHTML = h;
}

function addStotraItem(entity_type, entity_id, label, gns) {
  if (isSelected(entity_type, entity_id)) return;
  const sid = entity_type === "stotra" ? Number(entity_id) : Math.floor(Number(entity_id) / 1000);
  if (entity_type === "stotra_part" && isSelected("stotra", sid)) {
    showToast(`Adiyen, the full "${(stotraById[sid] || {}).title || ""}" is already selected.`);
    return;
  }
  if (entity_type === "stotra") {
    // the full kanda / work replaces any single sargas / dasakams of it
    const parts = selectedItems.filter(i => i.entity_type === "stotra_part" && stotraIdOf(i) === sid);
    if (parts.length) {
      selectedItems = selectedItems.filter(i => !parts.includes(i));
      showToast(`Adiyen, ${parts.length} single ${stotraPartWord(stotraById[sid] || {})} replaced with the full one`);
    }
  }
  placeNew({
    entity_type, entity_id, label,
    global_no_start: gns, global_no_end: 0,
    section_id: null, pathu_id: null, is_child: false, pathu_no: null, from_koil: 0
  });
  isDirty = true;
  renderSelected();
}

async function openStotraParts(r) {
  const ov = document.getElementById("r-modal-overlay");
  if (!ov) return;
  document.getElementById("r-modal-title").textContent = r.title || r.name_en || "";
  const back = document.getElementById("r-modal-back");
  if (back) back.style.display = "none";
  const box = document.getElementById("r-modal-content");
  box.innerHTML = `<div class="r-sth-empty">Loading…</div>`;
  ov.classList.add("open");
  if (!stotraParts[r.stotra_id]) {
    try {
      const res = await fetch(`${WORKER}/recital/stotra-parts?id=${r.stotra_id}&script=${stotraScriptParam()}`);
      const j   = await res.json();
      stotraParts[r.stotra_id] = j.parts || [];
    } catch (e) { stotraParts[r.stotra_id] = []; }
  }
  drawStotraParts(r);
}

function drawStotraParts(r) {
  const box = document.getElementById("r-modal-content");
  if (!box) return;
  const parts = stotraParts[r.stotra_id] || [];
  const full  = isSelected("stotra", r.stotra_id);
  const word  = stotraPartWord(r);
  let h = STOTRA_CSS + `<button class="recital-btn-primary" style="width:100%"
      onclick="window._recitalStotraFull(${r.stotra_id})">${full ? "✓ Full selected — tap to remove" : "Add full — " + (r.title || "")}</button>
    <div class="r-sth-note">or tap the ${word} you want</div>`;
  if (!parts.length) h += `<div class="r-sth-empty">The list of ${word} could not be loaded.</div>`;
  for (const p of parts) {
    if (p.section) h += `<div class="r-sth-section">${p.section}</div>`;
    const on = full || isSelected("stotra_part", r.stotra_id * 1000 + p.part_no);
    h += `<div class="r-sth-part${on ? " on" : ""}" onclick="window._recitalStotraPart(${r.stotra_id},${p.part_no})">
      <span class="r-sth-pno">${p.part_no}</span><span class="r-sth-title">${p.title || ""}</span>
      <span class="r-sth-mark">${on ? "✓" : "+"}</span></div>`;
  }
  box.innerHTML = h;
}

window._recitalStotraGroup = (id) => { stotraOpen[id] = !stotraOpen[id]; renderStotraCatalog(); };
window._recitalStotraTap = (id) => {
  const r = stotraById[id];
  if (!r) return;
  if (r.by_part) { openStotraParts(r); return; }
  if (isSelected("stotra", id)) { removeItem("stotra", id); return; }
  addStotraItem("stotra", id, r.title, stotraGns(id, 0));
};
window._recitalStotraFull = (id) => {
  const r = stotraById[id];
  if (!r) return;
  if (isSelected("stotra", id)) removeItem("stotra", id);
  else addStotraItem("stotra", id, r.title, stotraGns(id, 0));
  drawStotraParts(r);
};
window._recitalStotraPart = (id, part_no) => {
  const r = stotraById[id];
  if (!r) return;
  const eid = id * 1000 + part_no;
  if (isSelected("stotra_part", eid)) removeItem("stotra_part", eid);
  else {
    const p = (stotraParts[id] || []).find(x => x.part_no === part_no) || {};
    addStotraItem("stotra_part", eid, `${r.title} — ${p.title || part_no}`, stotraGns(id, part_no));
  }
  drawStotraParts(r);
};

// ─────────────────────────────────────────────
// THANIYAN · VAZHI THIRUNAMAM · NAAL PATTU · THONGAL
// From the Thaniyan & Vazhi page's tables, tabs per the reader's sect:
//   Thenkalai        ஆசார்ய பரம்பரை · முதலியாண்டான் திருமாளிகை · வானமாமலை மடம்
//   Vadakalai        ஆசார்ய பரம்பரை · ஆண்டவன் ஆஶ்ரமம் · பரகால மடம்
//   Vadakalai Madam  ஆசார்ய பரம்பரை · அஹோபில மடம்
// Each item is its own plan item: entity_type acharya_thaniyan / acharya_vazhi /
// acharya_naal / acharya_thongal, entity_id = that table's id (stored by the
// worker as 'custom' + item_opt, like the stotras). They are recited after the
// pasurams and before the stotras, in the order chosen here (▲ ▼), carried in
// global_no_start = 90000 + place. Outside the Anadhyayana rule. A new plan of
// a Vadakalai Madam reader starts with Swami Desikan's first vazhi and the
// Adivan Satakopa vazhi ticked.
// ─────────────────────────────────────────────
const AV_LABELS = {
  ta: {"th": "தனியன்", "vz": "வாழித்திருநாமம்", "np": "நாள்பாட்டு", "tg": "தொங்கல்", "main": "ஆசார்ய பரம்பரை", "VMM": "வானமாமலை மடம்", "MT": "முதலியாண்டான் திருமாளிகை", "AA": "ஆண்டவன் ஆஶ்ரமம்", "PM": "பரகால மடம்", "AM": "அஹோபில மடம்", "flip": "வரிசையைத் திருப்பு"},
  te: {"th": "తనియన్", "vz": "వాఴిత్తిరునామం", "np": "నాళ్బాట్టు", "tg": "తొంగల్", "main": "ఆచార్య పరంబరై", "VMM": "వానమామలై మడం", "MT": "ముదలియాండాన్ తిరుమాళిగై", "AA": "ఆండవన్ ఆశ్రమం", "PM": "పరకాల మడం", "AM": "అహోబిల మడం", "flip": "వరిసైయైత్ తిరుప్పు"},
  kn: {"th": "ತನಿಯನ್", "vz": "ವಾೞಿತ್ತಿರುನಾಮಂ", "np": "ನಾಳ್ಬಾಟ್ಟು", "tg": "ತೊಂಗಲ್", "main": "ಆಚಾರ್ಯ ಪರಂಬರೈ", "VMM": "ವಾನಮಾಮಲೈ ಮಡಂ", "MT": "ಮುದಲಿಯಾಂಡಾನ್ ತಿರುಮಾಳಿಗೈ", "AA": "ಆಂಡವನ್ ಆಶ್ರಮಂ", "PM": "ಪರಕಾಲ ಮಡಂ", "AM": "ಅಹೋಬಿಲ ಮಡಂ", "flip": "ವರಿಸೈಯೈತ್ ತಿರುಪ್ಪು"},
  ml: {"th": "തനിയൻ", "vz": "വാഴിത്തിരുനാമം", "np": "നാൾബാട്ടു", "tg": "തൊംഗൽ", "main": "ആചാര്യ പരംബരൈ", "VMM": "വാനമാമലൈ മഡം", "MT": "മുദലിയാണ്ഡാൻ തിരുമാളിഗൈ", "AA": "ആണ്ഡവൻ ആശ്രമം", "PM": "പരകാല മഡം", "AM": "അഹോബില മഡം", "flip": "വരിസൈയൈത് തിരുപ്പു"},
  deva: {"th": "तनियन्", "vz": "वाऴित्तिरुनामम्", "np": "नाळ्बाट्टु", "tg": "तॊङ्गल्", "main": "आचार्य परम्बरै", "VMM": "वानमामलै मडम्", "MT": "मुदलियाण्डान् तिरुमाळिगै", "AA": "आण्डवन् आश्रमम्", "PM": "परकाल मडम्", "AM": "अहोबिल मडम्", "flip": "वरिसैयैत् तिरुप्पु"},
  iast: {"th": "taniyan", "vz": "vāḻittirunāmam", "np": "nāl̤bāṭṭu", "tg": "tŏṅgal", "main": "ācārya parambarai", "VMM": "vānamāmalai maḍam", "MT": "mudaliyāṇḍān tirumāl̤igai", "AA": "āṇḍavan āśramam", "PM": "parakāla maḍam", "AM": "ahobila maḍam", "flip": "varisaiyait tiruppu"},
  gu: {"th": "તનિયન્", "vz": "વાળ઼િત્તિરુનામમ્", "np": "નાળ્બાટ્ટુ", "tg": "તોઙ્ગલ્", "main": "આચાર્ય પરમ્બરૈ", "VMM": "વાનમામલૈ મડમ્", "MT": "મુદલિયાણ્ડાન્ તિરુમાળિગૈ", "AA": "આણ્ડવન્ આશ્રમમ્", "PM": "પરકાલ મડમ્", "AM": "અહોબિલ મડમ્", "flip": "વરિસૈયૈત્ તિરુપ્પુ"},
  bn: {"th": "তনিয়ন্", "vz": "বাষ়িত্তিরুনামম্", "np": "নাল়্বাট্টু", "tg": "তোঙ্গল্", "main": "আচার্য পরম্বরৈ", "VMM": "বানমামলৈ মডম্", "MT": "মুদলিয়াণ্ডান্ তিরুমাল়িগৈ", "AA": "আণ্ডবন্ আশ্রমম্", "PM": "পরকাল মডম্", "AM": "অহোবিল মডম্", "flip": "বরিসৈয়ৈৎ তিরুপ্পু"}
};
const AV_ENTITY  = { th: "acharya_thaniyan", vz: "acharya_vazhi", np: "acharya_naal", tg: "acharya_thongal" };
const AV_KIND_OF = { acharya_thaniyan: "th", acharya_vazhi: "vz", acharya_naal: "np", acharya_thongal: "tg" };
const AV_GNS     = 90000;   // after every pasuram, before the stotras (100000 +)
const AV_DESIKAN_ID = 65;   // ஸ்ரீ வேதாந்த தேசிகன்
let avTabKey = null;        // current tab: "" = general, or a lineage
const avData = {};          // tab → [{ acharya_id, name, pattam_no, items: [{kind, id, lines}] }]
const avInfo = {};          // "vz:105" → { kind, id, acharya_id, name, rank }
const avOpen = {};          // acharya_id → open in the list
let avSectionOpen = false;  // the whole section starts collapsed (keeps the setup screen short)

function isAvItem(i)  { return !!i && !!AV_KIND_OF[i.entity_type]; }
function avKeyOf(i)   { return AV_KIND_OF[i.entity_type] + ":" + Number(i.entity_id); }
function avL(k) {
  let sc = "ta";
  try { sc = (localStorage.getItem("script") || "ta").toLowerCase(); } catch (e) {}
  if (sc === "hi") sc = "deva";
  return (AV_LABELS[sc] || AV_LABELS.ta)[k] || AV_LABELS.ta[k] || "";
}
function avSect()  { return (localStorage.getItem("sect") || "T") === "V" ? "V" : "T"; }
function avMadam() { return (localStorage.getItem("subsect") || "") === "madam"; }
function avTabs()  {
  if (avSect() === "T") return ["", "MT", "VMM"];
  return avMadam() ? ["", "AM"] : ["", "AA", "PM"];
}
async function avLoad(tab) {
  if (avData[tab]) return avData[tab];
  try {
    const res = await fetch(`${WORKER}/recital/acharya-vazhi?sect=${avSect()}${tab ? "&lineage=" + tab : ""}&full=1`);
    const j   = await res.json();
    avData[tab] = Array.isArray(j.acharyas) ? j.acharyas : [];
  } catch (e) { avData[tab] = []; }
  const tabNo = avTabs().indexOf(tab);
  avData[tab].forEach((a, ai) => (a.items || []).forEach((it, ii) => {
    avInfo[it.kind + ":" + it.id] = { kind: it.kind, id: it.id, acharya_id: a.acharya_id, name: a.name,
                                      rank: tabNo * 100000 + ai * 10 + ii };
  }));
  return avData[tab];
}
// "ஸ்ரீ பெரிய பெருமாள் — வாழித்திருநாமம் 2" (numbered when the acharya has more than one)
function avItemLabel(key) {
  const it = avInfo[key];
  if (!it) return key;
  const same = Object.values(avInfo).filter(x => x.acharya_id === it.acharya_id && x.kind === it.kind)
                     .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0) || a.id - b.id);
  const n = same.length > 1 ? " " + (same.findIndex(x => x.id === it.id) + 1) : "";
  return `${it.name} — ${avL(it.kind)}${n}`;
}
function avChosen() { return selectedItems.filter(isAvItem).sort(byChrono); }
// Write the chosen order back into selectedItems (global_no_start 90000 + place)
function avSetChosen(list) {
  list.forEach((it, i) => { it.global_no_start = AV_GNS + i; it.label = avItemLabel(avKeyOf(it)); });
  selectedItems = [...selectedItems.filter(i => !isAvItem(i)), ...list];
}
function avToggle(kind, id, checked) {
  const key  = kind + ":" + id;
  const list = avChosen();
  const at   = list.findIndex(i => avKeyOf(i) === key);
  if (checked && at < 0) {
    const item = { entity_type: AV_ENTITY[kind], entity_id: Number(id), label: "", global_no_start: 0, global_no_end: 0,
                   section_id: null, pathu_id: null, is_child: false, pathu_no: null, from_koil: 0 };
    // its natural place among the chosen ones (list order), so the order is right to start with
    const r   = avInfo[key]?.rank;
    const pos = r == null ? -1 : list.findIndex(i => (avInfo[avKeyOf(i)]?.rank ?? -1) > r);
    if (pos < 0) list.push(item); else list.splice(pos, 0, item);
  }
  if (!checked && at >= 0) list.splice(at, 1);
  avSetChosen(list);
  isDirty = true;
  renderSelected();
}
// Labels (and ranks where known) for items loaded with a saved plan
async function avRelabel() {
  const mine = selectedItems.filter(isAvItem);
  const need = mine.filter(i => !avInfo[avKeyOf(i)]);
  if (need.length) {
    try {
      const res = await fetch(`${WORKER}/recital/acharya-vazhi?items=${need.map(avKeyOf).join(",")}`);
      const j   = await res.json();
      for (const it of (j.items || [])) {
        const k = it.kind + ":" + it.id;
        if (!avInfo[k]) avInfo[k] = { kind: it.kind, id: it.id, acharya_id: it.acharya_id, name: it.name, rank: null };
      }
    } catch (e) {}
  }
  mine.forEach(i => { if (avInfo[avKeyOf(i)]) i.label = avItemLabel(avKeyOf(i)); });
  renderSelected();
}
// A new plan of a Vadakalai Madam reader: Swami Desikan's first vazhi and the
// Adivan Satakopa vazhi start ticked.
async function avMadamDefaults(forDay) {
  if (avSect() !== "V" || !avMadam()) return;
  const general = await avLoad("");
  let adivan = null;
  try {
    const j = await fetch(`${WORKER}/recital/acharya-vazhi?adivan=1`).then(r => r.json());
    adivan = j && j.item;
  } catch (e) {}
  if (forDay !== selectedDay || selectedItems.some(isAvItem)) return;   // user moved on or chose already
  await avLoad("AM");
  const desikan = general.find(a => a.acharya_id === AV_DESIKAN_ID);
  const first   = desikan && (desikan.items || []).find(it => it.kind === "vz");
  const list = [];
  for (const it of [first, adivan]) {
    if (!it) continue;
    list.push({ entity_type: AV_ENTITY[it.kind], entity_id: Number(it.id), label: "", global_no_start: 0, global_no_end: 0,
                section_id: null, pathu_id: null, is_child: false, pathu_no: null, from_koil: 0 });
  }
  if (!list.length) return;
  avSetChosen(list);
  renderSelected();
}

const AV_CSS = `<style>
  .r-av-head { display:flex; align-items:center; gap:8px; padding:11px 14px; border:1.5px solid #e8c060; border-radius:10px;
    background:#fff8e6; cursor:pointer; font-size:13px; color:#7a4d00; margin-bottom:8px; }
  .r-av-head::before { content:"▶"; font-size:10px; color:#b38b2e; transition:transform .15s; }
  .r-av-head.open::before { transform:rotate(90deg); }
  .r-av-head span:first-of-type { flex:1; min-width:0; }
  .r-av-chosen { background:#fffbf0; border:1.5px solid #e8c060; border-radius:10px; padding:4px 10px; margin-bottom:8px; }
  .r-av-row { display:flex; align-items:center; gap:8px; padding:7px 0; border-bottom:1px dashed #efdca8; font-size:13px; color:#4a2c00; }
  .r-av-row:last-child { border-bottom:none; }
  .r-av-flip-row { display:flex; justify-content:flex-end; padding:6px 0 4px; border-bottom:1px dashed #efdca8; }
  .r-av-flip { padding:5px 12px; border:1.5px solid #b07a00; border-radius:14px; background:#fff; color:#7a4d00; font-weight:bold; font-size:13px; cursor:pointer; }
  .r-av-no { min-width:18px; font-size:11px; font-weight:700; color:#b38b2e; }
  .r-av-name { flex:1; min-width:0; font-weight:600; overflow-wrap:anywhere; }
  .r-av-btn { width:30px; height:30px; display:inline-flex; align-items:center; justify-content:center; border:1px solid #d8c48a; border-radius:6px; background:#fff; color:#7a4d00; cursor:pointer; font-size:12px; flex-shrink:0; }
  .r-av-btn.off { opacity:.3; pointer-events:none; }
  .r-av-btn.x { color:#c0392b; border-color:#e8b0b0; }
  .r-av-tabs { display:flex; flex-wrap:wrap; gap:6px; margin:4px 0 8px; }
  .r-av-tab { padding:7px 12px; border:1.5px solid #b38b2e; border-radius:16px; background:#fffdf5; color:#7a4d00; font-size:12px; font-weight:700; cursor:pointer; }
  .r-av-tab.on { background:#7a4d00; color:#fff; }
  .r-av-ach { border:1px solid #f0e4c4; border-radius:8px; margin-bottom:5px; background:#fff; }
  .r-av-ach-head { display:flex; align-items:center; gap:8px; padding:9px 10px; cursor:pointer; font-size:14px; font-weight:600; color:#2a1a00; }
  .r-av-ach-head::before { content:"▶"; font-size:9px; color:#b38b2e; transition:transform .15s; }
  .r-av-ach.open .r-av-ach-head::before { transform:rotate(90deg); }
  .r-av-ach-head span:first-of-type { flex:1; min-width:0; overflow-wrap:anywhere; }
  .r-av-n { font-size:11px; background:#2f7d32; color:#fff; border-radius:999px; padding:1px 8px; }
  .r-av-items { display:none; padding:0 10px 8px 26px; }
  .r-av-ach.open .r-av-items { display:block; }
  .r-av-item { display:flex; align-items:center; gap:8px; padding:6px 0; font-size:13px; color:#4a2c00; }
  .r-av-item input { width:17px; height:17px; accent-color:#7a4d00; flex-shrink:0; }
</style>`;

function renderAvPicker() {
  const el = document.getElementById("r-av-list");
  if (!el) return;
  // Collapsed: one line with a note and the count already chosen
  const nChosen = avChosen().length;
  const head = `<div class="r-av-head${avSectionOpen ? " open" : ""}" onclick="window._recitalAvSection()">
      <span>${avSectionOpen ? "Tap to close" : "(Click to expand and add Vazhi Thirunamam, Thaniyan and Thongal)"}</span>
      ${nChosen ? `<span class="r-av-n">✓ ${nChosen}</span>` : ""}</div>`;
  if (!avSectionOpen) { el.innerHTML = AV_CSS + head; return; }
  if (avTabKey === null) {
    avTabKey = "";
    avLoad("").then(() => renderAvPicker());
    el.innerHTML = AV_CSS + head + `<div style="text-align:center;color:#bbb;font-size:13px;padding:20px">${uiText("loading")}</div>`;
    return;
  }
  const chosen = avChosen();
  const chosenKeys = new Set(chosen.map(avKeyOf));
  let h = AV_CSS + head;
  if (chosen.length) {
    h += `<div class="r-av-chosen">` +
      (chosen.length > 1 ? `<div class="r-av-flip-row"><span class="r-av-flip" onclick="window._recitalAvFlip()">⇅ ${escHtml(avL("flip"))}</span></div>` : "") +
      chosen.map((it, i) => `<div class="r-av-row">
        <span class="r-av-no">${i + 1}</span>
        <span class="r-av-name">${it.label || avItemLabel(avKeyOf(it))}</span>
        <span class="r-av-btn${i === 0 ? " off" : ""}" onclick="window._recitalAvMove(${i},-1)">▲</span>
        <span class="r-av-btn${i === chosen.length - 1 ? " off" : ""}" onclick="window._recitalAvMove(${i},1)">▼</span>
        <span class="r-av-btn x" onclick="window._recitalAvToggle('${AV_KIND_OF[it.entity_type]}',${Number(it.entity_id)},false)">✕</span>
      </div>`).join("") + `</div>`;
  }
  const tabs = avTabs();
  h += `<div class="r-av-tabs">` + tabs.map(t =>
    `<span class="r-av-tab${t === avTabKey ? " on" : ""}" onclick="window._recitalAvTab('${t}')">${escHtml(t ? avL(t) : avL("main"))}</span>`
  ).join("") + `</div>`;
  const list = avData[avTabKey];
  if (!list) { h += `<div style="text-align:center;color:#bbb;font-size:13px;padding:12px">${uiText("loading")}</div>`; el.innerHTML = h; return; }
  for (const a of list) {
    const items = a.items || [];
    const counts = {}, seen = {};
    items.forEach(it => { counts[it.kind] = (counts[it.kind] || 0) + 1; });
    const nOn = items.filter(it => chosenKeys.has(it.kind + ":" + it.id)).length;
    h += `<div class="r-av-ach${avOpen[a.acharya_id] ? " open" : ""}">
      <div class="r-av-ach-head" onclick="window._recitalAvOpen(${a.acharya_id})"><span>${escHtml(a.name)}</span>${nOn ? `<span class="r-av-n">✓ ${nOn}</span>` : ""}</div>
      <div class="r-av-items">` + items.map(it => {
        seen[it.kind] = (seen[it.kind] || 0) + 1;
        const key = it.kind + ":" + it.id, on = chosenKeys.has(key);
        const lbl = avL(it.kind) + (counts[it.kind] > 1 ? " " + seen[it.kind] : "");
        const first = (it.lines && it.lines[0] && it.lines[0].line_text) || "";
        return `<label class="r-av-item"><input type="checkbox" ${on ? "checked" : ""}
            onchange="window._recitalAvToggle('${it.kind}',${it.id},this.checked)">
          <span><b>${escHtml(lbl)}</b><br><span style="font-size:12px;color:#8a6a45">${escHtml(first)}…</span></span></label>`;
      }).join("") + `</div></div>`;
  }
  if (!list.length) h += `<div style="text-align:center;color:#999;font-size:13px;padding:12px">—</div>`;
  el.innerHTML = h;
}

window._recitalAvSection = () => { avSectionOpen = !avSectionOpen; renderAvPicker(); };
window._recitalAvTab    = async (t) => { if (!avTabs().includes(t)) return; avTabKey = t; renderAvPicker(); await avLoad(t); renderAvPicker(); };
window._recitalAvOpen   = (id) => { avOpen[id] = !avOpen[id]; renderAvPicker(); };
window._recitalAvToggle = (kind, id, checked) => avToggle(kind, Number(id), checked);
window._recitalAvMove   = (i, d) => {
  const list = avChosen(), j = i + d;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  avSetChosen(list);
  isDirty = true;
  renderSelected();
};
// ⇅ reverse the whole chosen list in one tap (daily anusandhanam: present acharya first, up to Perumal);
// single items are then fixed with ▲ ▼. Saved with the plan like any other order.
window._recitalAvFlip   = () => {
  const list = avChosen();
  if (list.length < 2) return;
  avSetChosen(list.reverse());
  isDirty = true;
  renderSelected();
};

// ─────────────────────────────────────────────
// WINDOW BINDINGS
// ─────────────────────────────────────────────
export function registerRecitalBindings() {

  window._recitalGoIntro = () => {
    import("./layout.js").then(m => {
      state.level = "RECITAL";
      m.render();
    });
  };

  window._recitalGoSetup = () => {
    // Reset state fresh — loadExistingPlan will populate selectedItems
    selectedItems    = [];
    isDirty          = false;
    planLoadedForDay = null;
    const app = document.getElementById("app");
    app.innerHTML = buildSetupHTML();
    loadCatalog();
    loadExistingPlan();
    registerRecitalBindings();
  };

  window._recitalGoToday = () => { buildRecitalHTML(); };

  window._recitalSelectDay = async (day) => {
    if (day === selectedDay) return;

    const dayNames = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat","All Days"];

    // Prompt if user made any unsaved changes (including deletions)
    if (isDirty) {
      const current   = dayNames[selectedDay];
      const confirmed = confirm(
        `Adiyen, do you want to save your changes for ${current} before switching?`
      );
      if (confirmed) {
        // Leaving "All Days" (7): save it AND apply it to every day
        if (selectedDay === 7 && selectedItems.length > 0) {
          const mode = await askApplyAllDays();
          if (!mode) return;                       // Cancel: stay on All Days, nothing saved
          await window._recitalSavePlan(true);     // All Days list stays saved
          await _applyAllDaysToDays(mode, day);    // then go to the day tapped
          return;
        }
        await window._recitalSavePlan(true); // silent save
      }
    }

    await _switchToDay(day);
  };

  // Switch to a day: update state, buttons, load plan
  async function _switchToDay(day) {
    const dayNames = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat","All Days"];
    selectedDay      = day;
    selectedItems    = [];
    isDirty          = false;
    planLoadedForDay = null;
    renderSelected();

    const row = document.querySelector(".r-day-row");
    if (row) {
      row.innerHTML = "";
      for (let i = 0; i <= 7; i++) {
        const btn       = document.createElement("button");
        btn.className   = `r-day-btn${i === day ? " active" : ""}`;
        btn.textContent = dayNames[i];
        btn.onclick     = () => window._recitalSelectDay(i);
        row.appendChild(btn);
      }
    }
    await loadExistingPlan();
  }

  // Apply the saved "All Days" list to Sun–Sat.
  //   mode "replace": every day = exactly the All Days list, in its order.
  //   mode "add":     each day keeps its own items; All Days items are added.
  // Order everywhere: 1 / 8 / 3 first (fixed), then chronological — or, if
  // All Days was reordered, the All Days order with the day's own extra items
  // placed chronologically inside it; if only the day was reordered, the
  // day's order with the new All Days items placed chronologically inside it.
  // targetDay: day to open afterwards; null = stay on All Days.
  async function _applyAllDaysToDays(mode, targetDay) {
    const mobile    = localStorage.getItem("mobile");
    const adOrdered = userOrdered;
    const adItems   = _buildWorkerItems(finalOrder(selectedItems, adOrdered));
    const key       = i => `${i.entity_type}_${i.entity_id}`;
    const adByKey   = new Map(adItems.map(i => [key(i), i]));
    const dayNames  = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
    let failed = 0;

    for (let d = 0; d <= 6; d++) {
      try {
        let items   = adItems;
        let ordered = adOrdered;

        if (mode === "add") {
          const res  = await fetch(
            `${WORKER}/recital/plan?mobile=${encodeURIComponent(mobile)}&day=${d}`
          );
          const data = await res.json();
          // The worker falls back to the All Days plan when a day has none —
          // that is not the day's own selection.
          const own = (data.plan && Number(data.plan.day_of_week) === d) ? (data.items || []) : [];
          const dayOrdered = own.length > 0 && Number(data.plan.is_user_ordered) === 1;

          // Keep every stored field (is_rettai, from_koil, pathu/section ids)
          const ownW = own.map(i => ({
            entity_type:     i.entity_type,
            entity_id:       i.entity_id,
            ...(i.is_rettai ? { is_rettai: true } : {}),
            section_id:      i.section_id || null,
            pathu_id:        i.pathu_id ?? null,
            global_no_start: i.entity_type === "pasuram" ? Number(i.entity_id) : (i.global_no_start || 0),
            from_koil:       i.from_koil ? 1 : 0,
            ...(i.item_opt ? { item_opt: i.item_opt } : {})
          }));

          // Same item in both: the All Days version is used
          const ownSwapped = ownW.map(i => adByKey.get(key(i)) || i);
          const ownKeys    = new Set(ownW.map(key));
          const newFromAD  = adItems.filter(i => !ownKeys.has(key(i)));
          const all        = [...ownSwapped, ...newFromAD];

          const pinned = all.filter(i => pinnedRankW(i) >= 0)
                            .sort((a, b) => pinnedRankW(a) - pinnedRankW(b));
          const notPin = i => pinnedRankW(i) < 0;
          let rest;
          if (adOrdered) {
            // All Days order kept; the day's own extra items go to their
            // chronological places within it
            rest = adItems.filter(notPin);
            for (const x of ownW.filter(i => notPin(i) && !adByKey.has(key(i)))) rest = insertChrono(rest, x);
          } else if (dayOrdered) {
            // The day's order kept; new All Days items go to their
            // chronological places within it
            rest = ownSwapped.filter(notPin);
            for (const x of newFromAD.filter(notPin).sort(byChrono)) rest = insertChrono(rest, x);
          } else {
            rest = all.filter(notPin).sort(byChrono);
          }
          items   = [...pinned, ...rest];
          ordered = adOrdered || dayOrdered;
        }

        const r = await fetch(`${WORKER}/recital/plan`, {
          method:  "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mobile,
            day_of_week:     d,
            plan_name:       `My Recital — Day ${d}`,
            items,
            is_user_ordered: ordered ? 1 : 0
          })
        });
        const out = await r.json().catch(() => ({}));
        if (!r.ok || out.success === false) throw new Error(out.error || ("HTTP " + r.status));
      } catch (e) {
        failed++;
        console.error(`Failed to apply All Days to ${dayNames[d]}:`, e);
      }
    }

    showToast(failed
      ? `Adiyen, ${7 - failed} of 7 days updated — please try again for the rest`
      : (mode === "add" ? "Added to all 7 days 🙏" : "Replaced all 7 days with this selection 🙏"));

    if (targetDay !== null && targetDay !== undefined) {
      await _switchToDay(targetDay);
    }
  }

  // Build worker-ready items array from selectedItems (expands rettai_group)
  function _buildWorkerItems(items) {
    const result = [];
    for (const item of removeCoexisting(items)) {
      if (item.entity_type === "rettai_group") {
        result.push({
          entity_type:     item.rettai_source.entity_type,
          entity_id:       item.rettai_source.entity_id,
          is_rettai:       true,
          section_id:      item.section_id || null,
          pathu_id:        item.pathu_id   || null,
          global_no_start: item.global_no_start || 0
        });
      } else {
        // Save pathu_id and section_id so reload can restore parent/child relationships
        result.push({
          entity_type:     item.entity_type,
          entity_id:       item.entity_id,
          section_id:      item.section_id || null,
          pathu_id:        item.pathu_id   || null,
          global_no_start: item.global_no_start || 0,
          from_koil:       item.from_koil ? 1 : 0,
          ...(item.item_opt ? { item_opt: item.item_opt } : {})
        });
      }
    }
    return result;
  }

  // Koil card → checkbox modal of individual pathus (T + V groups from
  // entity_master tags via /api/koil-pathus). Selected pathus save as
  // ordinary pathu items. Covered pathus render disabled (auto-disable).
  // Legacy plans with entity_type="koil" items still load/render.
  window._recitalAddKoil = async (koilId) => {
    const sid   = koilId === 1 ? 11 : 26;
    const title = koilId === 1 ? "கோயில் திருமொழி" : "கோயில் திருவாய்மொழி";
    // (Koil is no longer a single block — Add Full expands into child
    //  thirumozhis/thiruvaimozhis, so there is no koil item to guard against.)

    // Personal recital is sect-aware: show ONLY the registered user's sect.
    // Koil has just two variants — Thenkalai or Vadakalai (Ahobila Madam uses
    // the Vadakalai koil), so no sect rows are shown here.
    const sectKey = ((localStorage.getItem("sect") || "T").toUpperCase() === "V") ? "V" : "T";

    let data;
    try {
      const res = await fetch(`${KOIL_API}/koil-pathus?sub=${koilId === 1 ? "THIRUMOZHI" : "THIRUVAIMOZHI"}&sect=ALL`);
      data = await res.json();
    } catch (e) { showToast("Could not load koil list. Please try again."); return; }

    const list        = (data.groups && data.groups[sectKey]) || [];
    const fullSection = isSelected("section", sid);

    // Child list — hidden until "Select from the List" is tapped
    const childHtml = list.map(p => {
      const parentSelected = selectedItems.some(i =>
        i.entity_type === "pathu" && i.pathu_id === null && !i.is_child &&
        i.entity_id === p.parent_pathu_id);
      const alreadyChild = selectedItems.some(i =>
        i.entity_type === "pathu" && i.is_child && Number(i.entity_id) === Number(p.pathu_id));
      const covered = fullSection || alreadyChild || parentSelected;
      return `<label style="display:flex;align-items:center;gap:8px;font-size:13px;padding:4px 0;${covered ? "opacity:.45;cursor:not-allowed" : "cursor:pointer"}">
        <input type="checkbox" class="r-koil-cb" value="${p.pathu_id}"
               data-label="${escHtml(p.label)}" data-gns="${p.global_no_start || 0}"
               data-gne="${p.global_no_end || 0}" data-parent="${p.parent_pathu_id || p.pathu_id}"
               data-sid="${p.section_id}" ${covered ? "disabled" : ""}>
        <span>${escHtml(p.label)}${covered ? " — already covered" : ""}</span>
      </label>`;
    }).join("");

    document.getElementById("r-modal-title").textContent = title;
    const backEl = document.getElementById("r-modal-back");
    if (backEl) backEl.style.display = "none";
    document.getElementById("r-modal-content").innerHTML = `
      <div style="display:flex;flex-direction:column;gap:8px">
        <button class="recital-btn-primary" style="width:100%"
                onclick="window._recitalKoilAddFull(${koilId})">${uiText("addFull")}</button>
        <button type="button"
                style="width:100%;padding:10px;border:1px solid #d4a843;background:#fff;color:#7a4d00;border-radius:8px;cursor:pointer;font-size:14px"
                onclick="window._recitalKoilToggleList()">Select from the List</button>
      </div>
      <div id="r-koil-list" style="display:none;margin-top:10px">
        ${childHtml || `<div style="font-size:13px;color:#999;padding:6px 0">No items available.</div>`}
        <button class="recital-btn-primary" style="width:100%;margin-top:12px"
                onclick="window._recitalKoilConfirm()">Add Selected</button>
      </div>`;
    document.getElementById("r-modal-overlay").classList.add("open");
  };

  // Reveal / hide the individual child list (rare path — most users Add Full)
  window._recitalKoilToggleList = () => {
    const el = document.getElementById("r-koil-list");
    if (el) el.style.display = (el.style.display === "none") ? "block" : "none";
  };

  // Add Full: expand the koil into its individual child thirumozhis (§11) /
  // thiruvaimozhis (§26) and add each as a normal child item, in chronological
  // order, skipping any already covered (already a child, its full parent pathu,
  // or the full section). Koil is no longer a block — non-koil items can coexist.
  window._recitalKoilAddFull = async (koilId) => {
    const sid     = koilId === 1 ? 11 : 26;
    const sectKey = ((localStorage.getItem("sect") || "T").toUpperCase() === "V") ? "V" : "T";

    let data;
    try {
      const res = await fetch(`${KOIL_API}/koil-pathus?sub=${koilId === 1 ? "THIRUMOZHI" : "THIRUVAIMOZHI"}&sect=ALL`);
      data = await res.json();
    } catch (e) { showToast("Could not load koil list. Please try again."); return; }

    const list = ((data.groups && data.groups[sectKey]) || [])
      .slice()
      .sort((a, b) => (Number(a.global_no_start) || 0) - (Number(b.global_no_start) || 0));

    let added = 0;
    for (const p of list) {
      if (isSelected("section", sid)) break;   // whole section covers everything
      const parentSelected = selectedItems.some(i =>
        i.entity_type === "pathu" && i.pathu_id === null && !i.is_child &&
        Number(i.entity_id) === Number(p.parent_pathu_id));
      const alreadyChild = selectedItems.some(i =>
        i.entity_type === "pathu" && i.is_child && Number(i.entity_id) === Number(p.pathu_id));
      if (parentSelected || alreadyChild) continue;

      addItem("pathu", Number(p.pathu_id), p.label, Number(p.global_no_start) || 0,
              Number(p.section_id), Number(p.parent_pathu_id) || Number(p.pathu_id), true,
              Number(p.global_no_end) || undefined, undefined, 1);
      added++;
    }

    if (!added) showToast("All of these are already in your selection.");
    window._recitalCloseModal();
  };

  window._recitalKoilConfirm = () => {
    const boxes = [...document.querySelectorAll(".r-koil-cb:checked")];
    if (!boxes.length) { showToast("Nothing selected."); return; }
    for (const b of boxes) {
      const pid = Number(b.value);
      // pathu_id arg = PARENT group id (like all child thirumozhis) so the
      // parent/child conflict machinery sees koil children. Render is
      // unaffected — it fetches by entity_id (WHERE p.pathu_id = entity_id).
      addItem("pathu", pid, b.dataset.label, Number(b.dataset.gns) || 0,
              Number(b.dataset.sid), Number(b.dataset.parent) || pid, true,
              Number(b.dataset.gne) || undefined, undefined, 1);
    }
    window._recitalCloseModal();
  };

  window._recitalReorder = () => {
    if (!selectedItems.length) { showToast("Nothing selected yet."); return; }
    showReorderScreen(async () => {
      if (selectedDay === 7) {
        // All Days: the new order is applied to every day too
        const mode = await askApplyAllDays();
        if (!mode) return;          // Cancel: order shown but not saved (asked again on leaving)
        await window._recitalSavePlan(true);
        await _applyAllDaysToDays(mode, null);
        return;
      }
      window._recitalSavePlan(true);
    });
  };

  window._recitalOpenSection = openSectionModal;

  // Section checkbox in modal
  window._recitalToggleSection = (section_id, section_name, global_no_start, checked) => {
    if (checked) {
      // Section 21 (திருவெழுகூற்றிருக்கை) has no rettai — add full directly
      if (Number(section_id) === 21) {
        addItem("section", section_id, section_name, global_no_start, section_id, null);
        return;
      }
      showFullRettaiPopup("section", section_id, section_name,
        global_no_start, section_id, null);
    } else {
      removeItem("section", section_id);
    }
  };

  // Pathu checkbox in modal
  window._recitalTogglePathuCheck = (section_id, section_name, pathu_id, pathu_name, pathu_no, global_no_start, checked) => {
    if (checked) {
      const label = `${section_name} — ${pathu_name}`;
      showFullRettaiPopup("pathu", pathu_id, label, global_no_start||0, section_id, null, 0, false, pathu_no);
    } else {
      // Remove full pathu only (pathu_id=null, !is_child) — not a child with same entity_id
      selectedItems = selectedItems.filter(
        i => !(i.entity_type === "pathu" && i.entity_id === pathu_id && i.pathu_id === null && !i.is_child)
      );
      isDirty = true;
      renderSelected();
    }
  };

  // Thirumozhi checkbox (Type 2 sections)
  window._recitalToggleThirumozhiCheck = (thirumozhi_id, label, global_no_start, global_no_end, section_id, pathu_id, checked) => {
    if (checked) {
      showFullRettaiPopup("thirumozhi", thirumozhi_id, label,
        global_no_start, section_id, pathu_id, global_no_end);
    } else {
      removeItem("thirumozhi", thirumozhi_id);
    }
  };

  // Thirumozhi checkbox (Type 1 pathu drill)
  // global_no_end passed so rettai can be scoped to this child's range
  window._recitalToggleThirumozhiPathuCheck = (pathu_id, label, global_no_start, global_no_end, section_id, parent_pathu_id, checked) => {
    if (checked) {
      // Always true — every item in pathu drill is a child by definition
      showFullRettaiPopup("pathu", pathu_id, label,
        global_no_start, section_id, parent_pathu_id, global_no_end, true);
    } else {
      removeItem("pathu", pathu_id);
    }
  };

  // Full/Rettai popup actions
  window._recitalPickFull = () => {
    if (!pendingItem) return;
    const { entity_type, entity_id, label, global_no_start, section_id, pathu_id, is_child, global_no_end, pathu_no } = pendingItem;
    addItem(entity_type, entity_id, label, global_no_start, section_id, pathu_id, is_child, global_no_end, pathu_no);
    document.getElementById("r-popup-overlay").classList.remove("open");
    pendingItem = null;
  };

  // Munnadi Pinnadi: the same item as Full (it covers what Full covers and
  // counts as a full recital for sattrumurai), saved with item_opt = 'mp'.
  window._recitalPickMunnadi = () => {
    if (!pendingItem) return;
    const { entity_type, entity_id, label, global_no_start, section_id, pathu_id, is_child, global_no_end, pathu_no } = pendingItem;
    addItem(entity_type, entity_id, label + MP_SUFFIX, global_no_start, section_id, pathu_id, is_child,
            global_no_end, pathu_no, 0, "mp");
    document.getElementById("r-popup-overlay").classList.remove("open");
    pendingItem = null;
  };

  window._recitalPickRettai = async () => {
    if (!pendingItem) return;
    const { entity_type, entity_id, label, global_no_start, section_id, pathu_id } = pendingItem;
    document.getElementById("r-popup-overlay").classList.remove("open");

    try {
      // Pass is_child flag so worker scopes to exact thirumozhi vs full pathu
      const rettaiParams = new URLSearchParams({ entity_type, entity_id });
      if (pendingItem.is_child) {
        rettaiParams.set("is_child", "1");
        if (pendingItem.global_no_start) rettaiParams.set("gns", pendingItem.global_no_start);
        if (pendingItem.global_no_end)   rettaiParams.set("gne", pendingItem.global_no_end);
      }
      const res  = await fetch(`${WORKER}/recital/rettai?${rettaiParams}`);
      const data = await res.json();

      if (!data.pasurams || !data.pasurams.length) {
        showToast("No Rettai pasurams found for this selection.");
        pendingItem = null;
        return;
      }

      // Store as ONE grouped rettai item — not individual pasurams
      // entity_id = first pasuram global_no (for uniqueness); pasurams array stored inside
      const rettaiId    = `${entity_type}_${entity_id}`; // e.g. "pathu_42"
      const rettaiLabel = `${label} — இரட்டை (${data.pasurams.length} pasurams)`;

      // Check duplicate
      if (selectedItems.some(i => i.entity_type === "rettai_group" && i.rettai_key === rettaiId)) {
        showToast(`Rettai for "${label}" already added.`);
        pendingItem = null;
        return;
      }

      // Check if a non-rettai superior (full pathu or section) already covers this
      const conflict = findSuperiorConflict(entity_type, entity_id, section_id, pathu_id, false);
      if (conflict && conflict.existing.entity_type !== "rettai_group") {
        showToast(`Adiyen, "${conflict.existing.label}" already covers this. Delete it first.`);
        pendingItem = null;
        return;
      }

      // Determine hierarchy for this rettai item
      // PATHU type: child = pathu_id differs from entity_id; parent = pathu_id
      // THIRUMOZHI type: always a child of its section; section_id = parent
      // SECTION type: full section rettai — superior to all thirumozhi rettai of same section
      const isThirumozhiType = entity_type === "thirumozhi";
      const isChildRettai = pendingItem.is_child ||
        isThirumozhiType ||
        (pathu_id && pathu_id !== entity_id);
      const parentPathuId = isChildRettai && !isThirumozhiType ? pathu_id : entity_id;

      if (isChildRettai) {
        if (isThirumozhiType) {
          // Thirumozhi rettai: check if full section rettai exists for same section
          const fullSectionRettai = selectedItems.find(i =>
            i.entity_type === "rettai_group" &&
            i.rettai_source.entity_type === "section" &&
            Number(i.rettai_source.entity_id) === Number(section_id) &&
            !i.is_child
          );
          if (fullSectionRettai) {
            showToast(`Adiyen, section rettai "${fullSectionRettai.label}" already covers this.`);
            pendingItem = null;
            return;
          }
        } else {
          // Pathu child rettai: check if full-pathu rettai of same parent exists
          const fullPathuRettai = selectedItems.find(i =>
            i.entity_type === "rettai_group" &&
            i.rettai_source.entity_id === parentPathuId &&
            !i.is_child
          );
          if (fullPathuRettai) {
            showToast(`Adiyen, full pathu rettai "${fullPathuRettai.label}" already covers this.`);
            pendingItem = null;
            return;
          }
        }
      } else {
        // Adding full pathu/section rettai:
        // Remove child rettai items from same pathu/section
        let childRettaiToRemove;
        if (entity_type === "section") {
          // Remove all thirumozhi rettai of same section
          // Match by section_id (coerce to number for safety) OR by rettai_source being thirumozhi
          childRettaiToRemove = selectedItems.filter(i =>
            i.entity_type === "rettai_group" &&
            i.is_child && (
              Number(i.section_id) === Number(section_id) ||
              (i.rettai_source?.entity_type === "thirumozhi" &&
               Number(i.section_id) === Number(section_id))
            )
          );
        } else {
          // Remove child thirumozhi rettai of same pathu
          childRettaiToRemove = selectedItems.filter(i =>
            i.entity_type === "rettai_group" &&
            i.is_child &&
            i.pathu_id === entity_id
          );
        }
        if (childRettaiToRemove.length) {
          const removedLabels = childRettaiToRemove.map(i => i.label).join(", ");
          const removeKeys = new Set(childRettaiToRemove.map(i => i.rettai_key));
          selectedItems = selectedItems.filter(i =>
            !(i.entity_type === "rettai_group" && removeKeys.has(i.rettai_key))
          );
          showToast(`Replaced "${removedLabels}" with full rettai`);
        }
        // Remove individual pasurams from same section (full section rettai covers all)
        if (entity_type === "section") {
          selectedItems = selectedItems.filter(i =>
            !(i.entity_type === "pasuram" && Number(i.section_id) === Number(section_id))
          );
        }
      }

      // Remove individual pasurams covered by this rettai's range
      if (pendingItem.global_no_start && pendingItem.global_no_end) {
        const gns = pendingItem.global_no_start;
        const gne = pendingItem.global_no_end;
        selectedItems = selectedItems.filter(i =>
          !(i.entity_type === "pasuram" && i.entity_id >= gns && i.entity_id <= gne)
        );
      }
      // Full pathu rettai: remove pasurams by section_id + pathu_no
      if (pendingItem.pathu_no && pendingItem.section_id) {
        selectedItems = selectedItems.filter(i =>
          !(i.entity_type === "pasuram" &&
            Number(i.section_id) === Number(pendingItem.section_id) &&
            i.pathu_no && Number(i.pathu_no) === Number(pendingItem.pathu_no))
        );
      }

      placeNew({
        entity_type:     "rettai_group",
        entity_id:       data.pasurams[0].global_no, // first pasuram no as numeric id
        rettai_key:      rettaiId,                   // unique key for duplicate check
        rettai_source:   { entity_type, entity_id }, // original source for saving
        label:           rettaiLabel,
        global_no_start: data.pasurams[0].global_no,
        section_id:      section_id || null,
        // pathu_id: for pathu-child rettai = parent id; for full pathu = entity_id; for thirumozhi/section = null
        // Store pathu_id ONLY for children — null for full pathu/section rettai
        // This lets reload distinguish: pathu_id=null → full; pathu_id set → child
        pathu_id:        isThirumozhiType ? null
                       : (isChildRettai ? parentPathuId : null),
        is_child:        isChildRettai,
        pasurams:        data.pasurams.map(p => p.global_no) // actual pasuram nos
      });
      isDirty = true;
      renderSelected();
      showToast(`இரட்டை pasurams added for "${label}" 🙏`);
    } catch(e) {
      showToast("Error fetching Rettai pasurams: " + e.message);
    }
    pendingItem = null;
  };

  window._recitalCancelPopup = () => {
    document.getElementById("r-popup-overlay").classList.remove("open");
    pendingItem = null;
  };

  // Pathu drill down
  window._recitalOpenPathu = async (section_id, section_name, pathu_no, pathu_name, pathu_id, global_no_start) => {
    const res  = await fetch(
      `${WORKER}/recital/catalog?section_id=${section_id}&pathu_no=${pathu_no}`
    );
    const data = await res.json();
    modalStack.push({
      level: "pathu", section_id, section_name,
      pathu_id, pathu_no, pathu_name, global_no_start: global_no_start||0, data
    });
    renderModalContent();
  };

  window._recitalModalBack = () => {
    if (modalStack.length > 1) { modalStack.pop(); renderModalContent(); }
  };

  window._recitalCloseModal = () => {
    document.getElementById("r-modal-overlay").classList.remove("open");
    modalStack = [];
  };

  window._recitalCloseModalOutside = (e) => {
    if (e.target.id === "r-modal-overlay") window._recitalCloseModal();
  };

  window._recitalRemoveItem = (entity_type, entity_id) => {
    removeItem(entity_type, Number(entity_id));
  };

  window._recitalDragStart = (i)      => { dragSrcIndex = i; };
  window._recitalDragEnd   = ()       => { dragSrcIndex = null; };
  window._recitalDragOver  = (e)      => { e.preventDefault(); };
  window._recitalDragDrop  = (target) => {
    if (dragSrcIndex === null || dragSrcIndex === target) return;
    if (!selectedItems[dragSrcIndex] || !selectedItems[target]) return;
    if (isPinned(selectedItems[dragSrcIndex]) || isPinned(selectedItems[target])) {
      showToast("Adiyen, 1 / 8 / 3 always stay first and cannot be moved");
      return;
    }
    const moved = selectedItems.splice(dragSrcIndex, 1)[0];
    selectedItems.splice(target, 0, moved);
    userOrdered = true;
    isDirty = true;
    renderSelected();
  };

  window._recitalLookupPasuram = async () => {
    const no      = parseInt(document.getElementById("r-pasuram-input")?.value?.trim());
    const preview = document.getElementById("r-pasuram-preview");
    if (!preview) return;

    if (!no || isNaN(no)) {
      preview.innerHTML = `<span style="color:#c0392b">Enter a valid pasuram number</span>`;
      return;
    }
    if (no < 1 || no > 3776) {
      preview.innerHTML = `<span style="color:#c0392b">
        Pasuram number must be between 1 and 3776</span>`;
      return;
    }

    try {
      const [lookupRes, linesRes] = await Promise.all([
        fetch(`${WORKER}/recital/pasuram-lookup?no=${no}`),
        fetch(`${WORKER}/recital/pasuram-lines?no=${no}`)
      ]);
      const data      = await lookupRes.json();
      const linesData = await linesRes.json();

      if (data.error) {
        preview.innerHTML = `<span style="color:#c0392b">Pasuram ${no} not found</span>`;
        return;
      }

      const label = `Pasuram ${data.global_no} — ${data.section_name}` +
                    (data.pathu_name      ? ` — ${data.pathu_name}`      : "") +
                    (data.thirumozhi_name ? ` — ${data.thirumozhi_name}` : "");

      let previewLines = "";
      if (linesData.lines?.length) {
        previewLines = linesData.lines.slice(0, 4).map(l =>
          `<div style="font-size:13px;color:#4a2c00;line-height:1.7">${l.line_text}</div>`
        ).join("");
      }

      preview.innerHTML = `
        <div style="background:#fef3d0;border:1px solid #e8c060;
                    border-radius:8px;padding:10px;margin-top:6px">
          <div style="font-size:12px;font-weight:700;color:#7a4d00;
                      margin-bottom:6px">${label}</div>
          ${previewLines}
          <button onclick="window._recitalConfirmPasuram(
                    ${data.global_no},
                    '${escHtml(label)}',
                    ${data.section_id || 0},
                    ${data.pathu_id   || 0},
                    ${data.pathu_no   || 0})"
            style="margin-top:8px;padding:6px 14px;background:#7a4d00;
                   color:#fff;border:none;border-radius:6px;font-size:12px;
                   font-weight:700;cursor:pointer;width:100%">
            Add Pasuram ✓
          </button>
        </div>`;
    } catch(e) {
      preview.innerHTML = `<span style="color:#c0392b">Error: ${e.message}</span>`;
    }
  };

  window._recitalConfirmPasuram = (global_no, label, section_id, pathu_id, pathu_no) => {
  if (!label || label === "undefined") {
    label = `Pasuram ${global_no}`;
  }
  const gno = Number(global_no);
  // Check if this pasuram is already covered by any existing selection
  const alreadyCovered = selectedItems.some(i => {
    // Full section covers all pasurams in that section
    if (i.entity_type === "section" &&
        i.section_id && Number(i.section_id) === Number(section_id)) return true;
    // Koil covers its section
    if (i.entity_type === "koil" &&
        i.section_id && Number(i.section_id) === Number(section_id)) return true;
    // Full pathu (pathu_id=null, not a child): covers all in that section+pathu_no
    // Child pathu: only covers its own global_no range — checked below
    if (i.entity_type === "pathu" && !i.is_child && !i.pathu_id &&
        i.section_id && Number(i.section_id) === Number(section_id)) return true;
    // Child pathu/thirumozhi: covers this pasuram if the pasuram belongs to it
    // (reliable id key: pasuram.pathu_id === the thirumozhi's id) or falls in range
    if ((i.entity_type === "pathu" && i.is_child) || i.entity_type === "thirumozhi") {
      if (i.entity_id != null && pathu_id && Number(i.entity_id) === Number(pathu_id)) return true;
      const gns = i.global_no_start || 0;
      const gne = i.global_no_end   || 0;
      if (gns && gne && gno >= gns && gno <= gne) return true;
    }
    // Individual pasuram already added
    if (i.entity_type === "pasuram" && i.entity_id === gno) return true;
    // Rettai group — check if this pasuram is in the rettai list
    if (i.entity_type === "rettai_group" && i.pasurams?.includes(gno)) return true;
    return false;
  });
  if (alreadyCovered) {
    showToast(`Adiyen, Pasuram ${gno} is already covered by an existing selection.`);
    const inp = document.getElementById("r-pasuram-input");
    const pre = document.getElementById("r-pasuram-preview");
    if (inp) inp.value = "";
    if (pre) pre.innerHTML = "";
    return;
  }
  addItem(
    "pasuram",
    gno,
    label,
    gno,
    section_id ? Number(section_id) : null,
    pathu_id   ? Number(pathu_id)   : null,
    false, 0,
    pathu_no   ? Number(pathu_no)   : null
  );
  const inp = document.getElementById("r-pasuram-input");
  const pre = document.getElementById("r-pasuram-preview");
  if (inp) inp.value  = "";
  if (pre) pre.innerHTML = "";
};

  // silent=true skips DOM feedback (used when auto-saving before day switch)
  window._recitalSavePlan = async (silent = false) => {
    const mobile  = localStorage.getItem("mobile");
    const saveMsg = document.getElementById("r-save-msg");

    // Save Plan on "All Days": ask how to apply it to every day first.
    // Cancel = nothing is saved. (Silent saves come from the day switch /
    // reorder paths, which ask themselves.)
    let applyMode = null;
    if (!silent && selectedDay === 7 && selectedItems.length > 0) {
      applyMode = await askApplyAllDays();
      if (!applyMode) return;
    }

    // ── Anadhyayana Kalam: block non-qualified selections (explicit save only) ──
    // The recital plan is treated as standing, so a plan built earlier may hold
    // items not recited in this period. We tell the user and drop them from what's
    // saved now; the escape is the Naalayiram Tree, per the observance.
    if (!silent) {
      if (!_anaState) await loadAnadhyayana();
      if (_anaState && _anaState.active) {
        // stotras and the thaniyan / vazhi items are outside the Anadhyayana rule
        const nonQualified = selectedItems.filter(it => !isStotraItem(it) && !isAvItem(it) && !anaSectionQualifies({ section_id: it.section_id }));
        if (nonQualified.length) {
          const names = nonQualified.map(i => i.label).filter(Boolean).join(", ");
          alert("🙏 Adiyen — during Anadhyayana Kalam only the qualified Prabandhams are recited. "
            + "The following are not part of this period and will not be included:\n\n" + names + "\n\n"
            + "If you still wish to recite them, please use the Naalayiram Tree.");
          const drop = new Set(nonQualified.map(i => `${i.entity_type}_${i.entity_id}`));
          selectedItems = selectedItems.filter(it => !drop.has(`${it.entity_type}_${it.entity_id}`));
          renderSelected();
        }
      }
    }

    const orderedItems = finalOrder(selectedItems, userOrdered);

    // Expand rettai_group items into worker-ready format
    const workerItems = _buildWorkerItems(orderedItems);


    // If empty, still save — this marks it as a recital-free day
    // Worker must accept empty items array; if it returns 500 for empty,
    // we guard here and just mark clean locally
    if (workerItems.length === 0) {
      // Try to save empty; if worker rejects, treat as locally saved (free day)
      try {
        const res = await fetch(`${WORKER}/recital/plan`, {
          method:  "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mobile,
            day_of_week: selectedDay,
            plan_name:   `My Recital — Day ${selectedDay}`,
            items:       []
          })
        });
        // Accept both success and 500 for empty (worker may not support yet)
        const data = await res.json().catch(() => ({ success: true }));
        isDirty = false;
        if (!silent && saveMsg) {
          saveMsg.style.color   = "#b38b2e";
          saveMsg.textContent   = "Recital-free day saved 🙏";
          saveMsg.style.display = "block";
          setTimeout(() => { saveMsg.style.display = "none"; }, 3000);
        }
      } catch(e) {
        // Even on error, mark clean — user's intent is clear
        isDirty = false;
      }
      return;
    }

    try {
      const res  = await fetch(`${WORKER}/recital/plan`, {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mobile,
          day_of_week: selectedDay,
          plan_name:   `My Recital — Day ${selectedDay}`,
          items:       workerItems,
          is_user_ordered: userOrdered ? 1 : 0
        })
      });
      const data = await res.json();

      if (data.success) {
        selectedItems = orderedItems;
        isDirty       = false;
        renderSelected();
        if (!silent && saveMsg) {
          saveMsg.style.color   = "#b38b2e";
          saveMsg.textContent   = "Plan saved successfully 🙏";
          saveMsg.style.display = "block";
          setTimeout(() => { saveMsg.style.display = "none"; }, 3000);
        }
        if (applyMode) await _applyAllDaysToDays(applyMode, null);
      } else {
        throw new Error(data.error || "Save failed");
      }
    } catch(e) {
      if (!silent && saveMsg) {
        saveMsg.style.color   = "#c0392b";
        saveMsg.textContent   = "Error: " + e.message;
        saveMsg.style.display = "block";
      }
    }
  };

  window._recitalCreateGhoshti = async (plan_id) => {
    const mobile     = localStorage.getItem("mobile");
    const resultEl   = document.getElementById("r-ghoshti-result");
    if (!resultEl) return;
    const ghoshti_name = prompt("Enter a name for this Ghoshti session:");
    if (!ghoshti_name) return;
    const start_time   = new Date().toISOString();
    try {
      const res  = await fetch(`${WORKER}/recital/ghoshti`, {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan_id, mobile, ghoshti_name, start_time })
      });
      const data = await res.json();
      if (data.success) {
        resultEl.innerHTML = `
          Ghoshti link created! 🙏<br>
          <a href="${data.link}" target="_blank"
             style="color:#b38b2e;font-weight:700">${data.link}</a><br>
          <span style="font-size:11px;color:#999">
            Expires: ${new Date(data.expires_at).toLocaleString()}
          </span>`;
      } else throw new Error(data.error);
    } catch(e) {
      resultEl.style.color = "#c0392b";
      resultEl.textContent = "Error: " + e.message;
    }
  };
}

// ─────────────────────────────────────────────
// CSS
// ─────────────────────────────────────────────
function recitalCSS() {
  return `<style>
  .recital-wrap {
    max-width:680px; margin:0 auto;
    padding:20px 16px 40px;
    background:#fffdf5; min-height:calc(100vh - 160px);
  }
  .recital-title {
    text-align:center; font-size:18px; font-weight:900;
    color:#4a2c00; margin-bottom:4px;
  }
  .recital-sub {
    text-align:center; font-size:12px; color:#b38b2e; margin-bottom:20px;
  }
  .recital-nav-row {
    display:flex; align-items:center; justify-content:space-between;
    margin-bottom:16px;
  }
  .recital-back-link {
    font-size:13px; color:#b38b2e; cursor:pointer; text-decoration:underline;
  }
  .recital-intro-card {
    background:#fff; border:1.5px solid #e8c060; border-radius:12px;
    padding:16px; margin-bottom:20px;
  }
  .recital-intro-how {
    font-size:11px; font-weight:700; color:#b38b2e;
    text-transform:uppercase; letter-spacing:.08em; margin-bottom:10px;
  }
  .recital-intro-step {
    display:flex; align-items:flex-start; gap:10px;
    font-size:13px; color:#4a2c00; margin-bottom:8px; line-height:1.5;
  }
  .recital-step-no {
    background:#7a4d00; color:#fef0c0; border-radius:50%;
    width:20px; height:20px; display:flex; align-items:center;
    justify-content:center; font-size:11px; font-weight:900; flex-shrink:0;
  }
  .recital-intro-btns { display:flex; gap:10px; margin-bottom:20px; }
  .recital-btn-primary {
    flex:1; padding:13px; background:#7a4d00; color:#fef0c0;
    border:none; border-radius:10px; font-size:15px; font-weight:700;
    cursor:pointer; transition:background .2s;
  }
  .recital-btn-primary:hover { background:#4a2c00; }
  .recital-btn-secondary {
    flex:1; padding:13px; background:#fff; color:#7a4d00;
    border:2px solid #e8c060; border-radius:10px; font-size:15px;
    font-weight:700; cursor:pointer; transition:all .2s;
  }
  .recital-btn-secondary:hover { background:#fef3d0; }
  .r-section-label {
    font-size:11px; font-weight:700; color:#b38b2e;
    text-transform:uppercase; letter-spacing:.08em; margin-bottom:10px;
  }
  .r-day-row {
    display:flex; gap:6px; flex-wrap:wrap;
    justify-content:center; margin-bottom:20px;
  }
  .r-day-btn {
    padding:7px 12px; border:1.5px solid #e8c060; border-radius:20px;
    font-size:12px; font-weight:700; color:#7a4d00; background:#fff;
    cursor:pointer; transition:all .2s;
  }
  .r-day-btn.active { background:#7a4d00; color:#fef0c0; border-color:#7a4d00; }
  .r-selected-wrap {
    background:#fef3d0; border:2px solid #e8c060; border-radius:12px;
    padding:14px; margin-bottom:16px;
  }
  .r-selected-label {
    font-size:11px; font-weight:700; color:#b38b2e;
    text-transform:uppercase; letter-spacing:.08em; margin-bottom:10px;
  }
  .r-selected-empty { font-size:13px; color:#bbb; text-align:center; padding:8px 0; }
  .r-selected-item {
    background:#fff; border:1px solid #e8c060; border-radius:8px;
    padding:8px 10px; margin-bottom:6px;
    display:flex; align-items:center; gap:8px;
  }
  .r-selected-item-label {
    flex:1; font-size:12px; color:#4a2c00; font-weight:600; line-height:1.4;
  }
  .r-pasuram-box {
    background:#fff; border:1.5px solid #e8c060; border-radius:10px;
    padding:14px; margin-bottom:16px;
  }
  .r-pasuram-label { font-size:12px; font-weight:700; color:#7a4d00; margin-bottom:8px; }
  .r-pasuram-row { display:flex; gap:8px; }
  .r-pasuram-input {
    flex:1; padding:10px 12px; border:1.5px solid #e8c060; border-radius:8px;
    font-size:15px; color:#4a2c00; background:#fffdf5; outline:none;
  }
  .r-pasuram-btn {
    padding:10px 16px; background:#7a4d00; color:#fef0c0;
    border:none; border-radius:8px; font-size:14px; font-weight:700; cursor:pointer;
  }
  .r-pasuram-preview { margin-top:8px; font-size:12px; color:#7a4d00; }
  .r-thousand-group { margin-bottom:16px; }
  .r-thousand-name {
    font-size:12px; font-weight:700; color:#b38b2e;
    border-bottom:1px solid #e8c060; padding-bottom:4px; margin-bottom:8px;
  }
  .r-section-card {
    background:#fff; border:1.5px solid #e8c060; border-radius:10px;
    padding:12px 14px; margin-bottom:8px;
    display:flex; align-items:center; justify-content:space-between;
    cursor:pointer; transition:background .2s;
  }
  .r-section-card:hover { background:#fef3d0; }
  .r-section-name { font-size:15px; font-weight:700; color:#4a2c00; }
  .r-save-msg { text-align:center; font-size:13px; margin-top:10px; display:none; }
  .r-modal-overlay {
    display:none; position:fixed; inset:0;
    background:rgba(0,0,0,0.45); z-index:1000;
    align-items:center; justify-content:center;
  }
  .r-modal-overlay.open { display:flex; }
  .r-modal-box {
    background:#fff; border:3px double #b38b2e; border-radius:16px;
    width:96%; max-width:420px; max-height:85vh; overflow-y:auto;
    padding:16px; animation:modalIn .25s ease;
  }
  @keyframes modalIn {
    from{opacity:0;transform:translateY(16px)} to{opacity:1;transform:none}
  }
  .r-modal-header {
    display:flex; align-items:center; justify-content:space-between;
    margin-bottom:14px;
  }
  .r-modal-title { font-size:14px; font-weight:900; color:#4a2c00; }
  .r-modal-close { font-size:20px; cursor:pointer; color:#b38b2e; font-weight:700; }
  .r-modal-back {
    font-size:12px; color:#b38b2e; cursor:pointer;
    text-decoration:underline; margin-bottom:10px; display:none;
  }
  .r-modal-option {
    display:flex; align-items:center; gap:8px;
    padding:8px 0; border-bottom:1px solid #f0e0b0; text-align:left;
  }
  .r-modal-option:last-child { border-bottom:none; }
  .r-modal-option input[type="checkbox"] {
    width:16px; height:16px; accent-color:#7a4d00; flex-shrink:0; cursor:pointer;
  }
  .r-modal-option-label {
    flex:1; font-size:12px; color:#4a2c00; font-weight:600;
    line-height:1.4; text-align:left;
  }
  .r-modal-drill {
    font-size:11px; color:#b38b2e; cursor:pointer;
    padding:2px 6px; border:1px solid #e8c060;
    border-radius:6px; white-space:nowrap; flex-shrink:0;
  }
  .r-modal-divider { text-align:left; font-size:11px; color:#bbb; margin:6px 0; }
  .r-popup-overlay {
    display:none; position:fixed; inset:0;
    background:rgba(0,0,0,0.45); z-index:1001;
    align-items:center; justify-content:center;
  }
  .r-popup-overlay.open { display:flex; }
  .r-popup-box {
    background:#fff; border:3px double #b38b2e; border-radius:16px;
    width:90%; max-width:360px; padding:20px;
    animation:modalIn .25s ease;
  }
  .r-popup-title {
    font-size:15px; font-weight:900; color:#4a2c00;
    text-align:center; margin-bottom:6px;
  }
  .r-popup-sub {
    font-size:12px; color:#7a4d00; text-align:center; margin-bottom:16px;
  }
  .r-toast {
    position:fixed; bottom:80px; left:50%; transform:translateX(-50%);
    background:#4a2c00; color:#fef0c0; padding:10px 18px;
    border-radius:20px; font-size:13px; font-weight:600;
    opacity:0; transition:opacity .3s; z-index:2000;
    max-width:90%; text-align:center; pointer-events:none;
  }
  .r-toast.show { opacity:1; }
  .r-recital-content { padding-bottom:20px; }
  .r-block { margin-bottom:20px; }
  .r-block-thaniyan {
    background:#fef3d0; border:1.5px solid #e8c060;
    border-radius:10px; padding:14px;
  }
  .r-block-pasuram {
    display:flex; gap:10px; padding:10px 0;
    border-bottom:1px solid #f0e0b0;
  }
  .r-pasuram-no {
    font-size:11px; font-weight:700; color:#b38b2e;
    width:24px; flex-shrink:0; padding-top:2px;
  }
  .r-pasuram-lines { flex:1; }
  .r-recital-group { margin-bottom:8px; }
  .r-line { font-size:16px; color:#4a2c00; line-height:1.8; }
  .r-thaniyan-title {
    font-size:13px; font-weight:900; color:#7a4d00; margin-bottom:4px;
  }
  .r-thaniyan-subhead {
    font-size:12px; color:#b38b2e; margin-bottom:6px; font-style:italic;
  }
  .r-thaniyan-group { margin-bottom:10px; }
  .r-block-badge {
    font-size:10px; font-weight:700; color:#b38b2e;
    text-transform:uppercase; letter-spacing:.08em; margin-bottom:8px;
  }
  .r-block-sattrumurai {
    background:#fff8e8; border:1px solid #e8c060;
    border-radius:8px; padding:10px;
  }
  </style>`;
}