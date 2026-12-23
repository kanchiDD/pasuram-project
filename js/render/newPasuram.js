// =============================================================
// newPasuram.js  →  js/render/newPasuram.js
// Used ONLY by layout.js (replaces pasuram.js for PASURAM case).
// Imports newThaniyan.js for isolated bordered-box thaniyan.
// Original pasuram.js is untouched — all other callers unaffected.
// =============================================================

import { state } from "../state.js";
import { renderThaniyan } from "./newThaniyan.js"; // isolated — only for section view
import { THANIYAN_URL, PASURAM_URL, sectionListenBtn, sectionQueueBtn, inlinePlayBtn, numLinePlay } from "./globalAudio.js";
import { renderMadal, renderKootrirukkai } from "./newSpecial.js";
import { isAdivaravu } from "../utils/displayTags.js";
import { sectionTitle } from "../utils/contentStrings.js";
import { lifeStorySlot, fillLifeStoryCards } from "./lifeStoryCards.js";
import { learnSlot } from "./learnButton.js";


export function renderPasuram(displayMapOverride, sectionClosingOverride) {
const displayMap = displayMapOverride || state.displayMap;
const sectionClosing = sectionClosingOverride || state.sectionClosing;

  console.log("RENDER PASURAM FUNCTION RUNNING");

  if (!state) return "";

  let html = "";

  // 🔥 SAFE STANDALONE FILTER (NON-DESTRUCTIVE)
  let originalData = state.pasuramData;

  if (state.selectedThirumozhiId) {
    state.pasuramData = originalData.filter(p =>
      p.thirumozhi_id === state.selectedThirumozhiId
    );
  }

  const closingText = sectionClosing?.[0]?.closing_text || ""; 

 // console.log("MADAL?", state.madalData);
 // console.log("KOOTRIRUKKAI?", state.kootrirukkaiData);

  // 🔥 ALWAYS HANDLE SPECIAL FIRST

if (state.madalData) {
  html += renderMadal(state.madalData);
  return html;
}

if (state.kootrirukkaiData) {
  html += renderKootrirukkai(state.kootrirukkaiData);
  return html;
}

  function getProsodyName(globalNo) {
    if (!state.prosodyScope || !state.prosodyMaster) return null;

    const row = state.prosodyScope.find(r =>
      globalNo >= r.start_global_no &&
      globalNo <= r.end_global_no
    );

    if (!row) return null;

    return state.prosodyMaster[row.prosody_id]?.canonical_name_tamil;
  }

  /* ================= THANIYAN — separate box per type ================= */

  // Thaniyan-inclusion rule (matches the voice audio path):
  //   • Whole section / whole pathu → show thaniyan.
  //   • Single thirumozhi in a PATHU-MODEL section (2/11/26) → NO thaniyan.
  //   • Single thirumozhi in a STANDALONE section (4/5) → keep thaniyan.
  const _STANDALONE_SECTIONS = [4, 5];
  const _suppressThaniyan =
    !!state.selectedThirumozhiId &&
    !_STANDALONE_SECTIONS.includes(Number(state.selectedSectionId));

  /* அடிவரவு and the closing line mark the END OF A UNIT: the அடிவரவு
     names the opening of the song that follows, and the closing line is what
     is said when the work is finished. Neither means anything above a single
     pasuram a reader looked up - there is no next song in view, and nothing
     has been completed.

     They were printed anyway, because the end of a unit was detected as
     "there is no next row". With one pasuram on screen there never is one, so
     every single-pasuram view looked like the end of its pathu.

     Counting the rows settles it without a flag to set and clear: no pathu or
     thirumozhi in the whole 4000 is a single pasuram - the smallest is nine -
     so one row can only be a single-pasuram selection. Being derived from the
     data each render, it also cannot go stale the way a flag on state would
     when the reader navigates on afterwards. */
  const _singlePasuram =
    Array.isArray(state.pasuramData) && state.pasuramData.length === 1;

  if (!state.isFullRender && state.thaniyanData && !_suppressThaniyan) {
    const allRows = state.thaniyanData?.data || state.thaniyanData?.rows || state.thaniyanData;
    if (Array.isArray(allRows) && allRows.length > 0) {
      const globalRows  = allRows.filter(r => r.type === "global" || r.type === "thousand");
      const sectionRows = allRows.filter(r => r.type === "section");
      // Each gets its own bordered box via newThaniyan.js
      if (globalRows.length  > 0) html += renderThaniyan(globalRows,  state.prosodyMap);
      // Vaibhavam card: after the pothu thaniyan, before the section thaniyan (section start only)
      html += lifeStorySlot(state.selectedSectionId);
      fillLifeStoryCards();
      if (sectionRows.length > 0) {
        const thSec = sectionRows.find(r => r.has_audio) || sectionRows[0];
        const secId = thSec.section_id || state.selectedSectionId;
        const thBtn = (thSec.has_audio && secId)
          ? sectionListenBtn("ga-th-" + secId, THANIYAN_URL(secId))
          : "";
        html += renderThaniyan(sectionRows, state.prosodyMap, thBtn);
      }
      if (globalRows.length === 0 && sectionRows.length === 0) {
        html += renderThaniyan(allRows, state.prosodyMap);
      }
    }
  }

  /* ================= SECTION HEADER — content-outer box ================= */

  {
    const sectionName = (!state.isFullRender && state.selectedSectionName) ? state.selectedSectionName : "";
    const title = sectionName ? sectionTitle(state.selectedSectionId, sectionName) : "";
    html += title
      ? `<div class="content-outer"><div class="content-heading">${title}</div>`
      : `<div class="content-outer">`;
  }

  /* ============ SECTION PLAY ALL — thaniyan + every audio pasuram, in order ============ */

  if (!state.isFullRender && Array.isArray(state.pasuramData) && state.pasuramData.length > 0) {
    const queue = [];

    // Lead with the section thaniyan if it has a recording
    const secThaniyan = (state.thaniyanData || [])
      .find(t => t.type === "section" && t.has_audio && t.section_id);
    if (secThaniyan) queue.push(THANIYAN_URL(secThaniyan.section_id));

    // Then every pasuram in the section, in order, that has an audio file
    for (const p of state.pasuramData) {
      if (p.has_audio) queue.push(PASURAM_URL(p.global_no));
    }

    // Learn (santhai) sits beside Play All, only where a lesson has been published
    html += '<div style="display:flex;justify-content:center;align-items:center">';
    if (queue.length > 0) {
      html += sectionQueueBtn("ga-sec-" + (state.selectedSectionId || "x"), queue);
    }
    html += learnSlot(state.selectedSectionId, state.pasuramData, !state.selectedThirumozhiId && !_singlePasuram) + '</div>';
  }

  /* ================= SECTION DISPLAY ================= */

  if (displayMap && displayMap.section && displayMap.section.length > 0) {

    html += `
      <div class="section-display">
        ${(displayMap && displayMap.section ? displayMap.section : [])
          .filter(d =>
            d &&
            d.text &&
            typeof d.text === "string" &&
            d.text.trim() !== "" &&
            !isAdivaravu(d)
          )
          .map(d => `
            <div class="display-item ${d.type || ""}">
              ${d.text}
            </div>
          `).join("")}
      </div>
    `;
  }

  /* ================= PASURAM ================= */

  if (Array.isArray(state.pasuramData) && state.pasuramData.length > 0) {

    window._lastPathu = null;
    window._lastThiru = null;

    let currentProsody = null;

    state.pasuramData.forEach(function(p, index) {
    
      
      const key = String(p.global_no);

      /* ===== PATHU HEADER ===== */

if (p.pathu_id !== null && p.pathu_id !== undefined) {

  if (window._lastPathu !== p.pathu_id) {

    window._lastPathu = p.pathu_id;
    window._lastThiruHeading = null;

    html += '<div class="prabandham-header">';
    html += '<div class="line1">' + (p.section_name || '') + '</div>';
    html += '<div class="line2">' + (p.pathu_name || '') + ' - ' + (p.pathu_subunit_name || '') + '</div>';
    html += '</div>';
  }

  if (
    p.thirumozhi_heading &&
    window._lastThiruHeading !== p.thirumozhi_heading
  ) {
    window._lastThiruHeading = p.thirumozhi_heading;

    // ✅ ORIGINAL (RESTORED)
    html += '<div class="line3-bold">' + p.thirumozhi_heading + '</div>';

    const pathuKey = String(p.pathu_id);

    if (
      state.displayMap &&
      state.displayMap.pathu &&
      displayMap.pathu[pathuKey]
    ) {
      html += '<div class="display-block">';

      state.displayMap.pathu[pathuKey]
        .filter(d => d && d.text && !isAdivaravu(d))
        .forEach(function(d) {
          html += '<div class="display-item">' + d.text + '</div>';
        });

      html += '</div>';
    }
  }
}

      /* ===== DIRECT THIRUMOZHI ===== */

else if (p.thirumozhi_id !== null && p.thirumozhi_id !== undefined) {

  if (window._lastThiru !== p.thirumozhi_id) {

    window._lastThiru = p.thirumozhi_id;

    html += '<div class="prabandham-header">';
    html += '<div class="line1">' + (p.section_name || '') + '</div>';
    html += '<div class="line2">' + (p.thirumozhi_name || '') + '</div>';
    html += '</div>';

    // ✅ ORIGINAL (RESTORED)
    html += '<div class="line3-bold">' + (p.thirumozhi_heading || '') + '</div>';

    const thiruKey = String(p.thirumozhi_id);

    if (
      state.displayMap &&
      state.displayMap.thirumozhi &&
      displayMap.thirumozhi[thiruKey] &&
      state.displayMap.thirumozhi[thiruKey].items
    ) {
      html += '<div class="display-block">';

      state.displayMap.thirumozhi[thiruKey].items
        .filter(d => d && d.text && !isAdivaravu(d))
        .forEach(function(d) {
          html += '<div class="display-item">' + d.text + '</div>';
        });

      html += '</div>';
    }
  }
}

      /* ================= PROSODY ================= */

      const pProsody = getProsodyName(p.global_no);

      if (pProsody && pProsody !== currentProsody) {
        html += '<div class="prosody">' + pProsody + '</div>';
        currentProsody = pProsody;
      }

      /* ===== DISPLAY BLOCK ===== */

      if (
        state.displayMap &&
        state.displayMap.pasuram &&
        displayMap.pasuram[key]
      ) {

        html += '<div class="display-block">';

        state.displayMap.pasuram[key]
          .filter(d => d && d.text && !isAdivaravu(d))
          .forEach(function(d) {
            html += '<div class="display-item">' + d.text + '</div>';
          });

        html += '</div>';
      }

      /* ===== PASURAM ===== */

      html += '<div class="tree-item pasuram-item" data-global-no="' + p.global_no + '">';
      // Number pinned left, small green ▶ (Play/Stop subscript) centered on the SAME line.
      html += numLinePlay('<b>' + p.global_no + '</b>', 'ga-p-' + p.global_no, PASURAM_URL(p.global_no), p.has_audio);

     /* 🔥 FINAL — UNIVERSAL GROUP HANDLING (UPDATED) */

/* 🟢 UPDATED BLOCK START */

if (Array.isArray(p.lines)) {

  let prevGroup = null;

  /* 🟢 ADD index 'i' */
  p.lines.forEach(function(l, i) {

    const group = l.recital_group || l.group || 1;

    /* 🟡 SAME LOGIC — GAP ONLY ON GROUP CHANGE */
    if (prevGroup !== null && prevGroup !== group) {
      html += '<div class="group-gap"></div>';
    }

    /* 🟢 INLINE DUAL MARK (ONLY FIRST LINE) */
    const dualPrefix =
      (i === 0 && Number(p.double_recital) === 1)
        ? '<span class="dual-mark-inline">**</span> '
        : '';

    /* 🟢 SAFE TEXT FALLBACK */
    const text = l.text || l.line_text || '';

    /* 🟢 FINAL RENDER */
    html += '<div class="pasuram-line group' + group + '">'
          + dualPrefix + text +
          '</div>';

    prevGroup = group;
  });

}

/* 🟢 UPDATED BLOCK END */


/* 🟡 UNCHANGED BELOW */

html += '<div class="pasuram-local">';
html += (p.local_no || p.local_pasuram_no || "");
html += '</div>';

html += '</div>';
      /* ===== END DETECTION (UNCHANGED) ===== */

      const next = state.pasuramData[index + 1];

      const isLastOfPathu =
        !_singlePasuram &&
        p.pathu_id &&
        (!next || next.pathu_id !== p.pathu_id);

      const isLastOfThirumozhi =
        !_singlePasuram &&
        p.thirumozhi_id &&
        (!next || next.thirumozhi_id !== p.thirumozhi_id);

      if (isLastOfPathu) {
        const pathuKey = String(p.pathu_id);

        ((state.displayMap && state.displayMap.pathu && state.displayMap.pathu[pathuKey]) || [])
          .filter(d => d && d.text && isAdivaravu(d))
          .forEach(function(d) {
            html += '<div class="display-item">' + d.text + '</div>';
          });

        if (closingText) {
          html += '<div class="section-close">' + closingText + '</div>';
        }
      }

      if (isLastOfThirumozhi) {
        const thiruKey = String(p.thirumozhi_id);

        ((state.displayMap &&
          state.displayMap.thirumozhi &&
          state.displayMap.thirumozhi[thiruKey] &&
          state.displayMap.thirumozhi[thiruKey].items) || [])
          .filter(d => d && d.text && isAdivaravu(d))
          .forEach(function(d) {
            html += '<div class="display-item">' + d.text + '</div>';
          });

        if (closingText) {
          html += '<div class="section-close">' + closingText + '</div>';
        }
      }

      const hasPathuData =
        state.displayMap &&
        displayMap.pathu &&
        Object.keys(state.displayMap.pathu).length > 0;

      const hasThiruData =
        state.displayMap &&
        displayMap.thirumozhi &&
        Object.keys(state.displayMap.thirumozhi).length > 0;

      const isLastStandalone =
        !_singlePasuram &&
        !hasPathuData &&
        !hasThiruData &&
        (!next || next.section_id !== p.section_id);

      if (isLastStandalone) {

        ((state.displayMap && displayMap.section) || [])
          .filter(d => d && d.text && isAdivaravu(d))
          .forEach(function(d) {
            html += '<div class="display-item">' + d.text + '</div>';
          });

        if (closingText) {
          html += '<div class="section-close">' + closingText + '</div>';
        }
      }

    });
  }

  state.pasuramData = originalData;

  html += `</div>`; /* close content-outer */



  return html;
}