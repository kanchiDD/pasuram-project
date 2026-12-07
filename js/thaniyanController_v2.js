import { renderThaniyan } from "./render/thaniyan.js";

// midHtml (optional): placed after the pothu thaniyan, before the section
// thaniyan — used for the vaibhavam card in the full view.
export function getThaniyanHTML(section, state, context, midHtml = "") {

  if (!section || !state?.thaniyanData) return midHtml;

  const mode = Number(section.thaniyan_display_mode ?? 1);
  if (mode === 0) return midHtml;

  const data = state.thaniyanData?.data || state.thaniyanData || [];

  const global = data.filter(t => t.type === "global");
  const sectionOnly = data.filter(t => t.type === "section");

  let html = "";

  const key = context.thousandId ?? "global";

  if (!(key in context.globalTracker)) {
    context.globalTracker[key] = false;
  }

  // MODE 1
  if (mode === 1) {

    if (!context.globalTracker[key] && global.length) {
      html += renderThaniyan(global, state.prosodyMap);
      context.globalTracker[key] = true;
    }

    html += midHtml;

    if (sectionOnly.length) {
      html += renderThaniyan(sectionOnly, state.prosodyMap);
    }
  }

  // MODE 2
  else if (mode === 2) {
    html += midHtml;
    if (sectionOnly.length) {
      html += renderThaniyan(sectionOnly, state.prosodyMap);
    }
  }

  return html;
}