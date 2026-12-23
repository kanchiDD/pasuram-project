// learnButton.js — the orange "Learn" button beside a section's Play All
// (section page, each thousand, and the full 4000).
// It shows by itself only where santhai_publish.py has put a lesson on
// audio.arulicheyal.org/learn/ (index.json lists them), so a new section
// needs no change here. Tapping opens learn.html?s=<section>[&p=<pasuram>].

const LEARN_INDEX = "https://audio.arulicheyal.org/learn/index.json";
let lbIndex = null;      // promise of the list, asked for once

function lbLoad() {
  if (!lbIndex) {
    lbIndex = fetch(LEARN_INDEX, { cache: "no-cache" })
      .then(r => { if (!r.ok) throw Error(r.status); return r.json(); })
      .then(j => j.sections || [])
      .catch(() => { lbIndex = null; return []; });
  }
  return lbIndex;
}

// HTML placeholder, filled in after the page is drawn.
// rows = the pasurams on screen; whole = true when that is the whole section.
export function learnSlot(sectionId, rows, whole) {
  if (!Array.isArray(rows)) return "";
  const id = Number(sectionId || (rows[0] && rows[0].section_id));
  if (!id || !rows.length) return "";
  setTimeout(lbFill, 0);
  return `<span class="learn-slot" data-s="${id}" data-a="${Number(rows[0].global_no)}" data-b="${Number(rows[rows.length - 1].global_no)}" data-w="${whole ? 1 : 0}"></span>`;
}

// The full 4000 is built as one long text and put on screen only at the end:
// wait for it to be there, then fill all its places together.
export function fillLearnButtons() {
  let n = 0;
  const wait = () => {
    if (document.querySelector(".learn-slot:not([data-done])")) lbFill();
    else if (n++ < 40) setTimeout(wait, 250);
  };
  setTimeout(wait, 0);
}

async function lbFill() {
  const list = await lbLoad();
  document.querySelectorAll(".learn-slot:not([data-done])").forEach(el => {
    el.setAttribute("data-done", "1");
    const a = Number(el.dataset.a), b = Number(el.dataset.b);
    const sec = list.find(x => Number(x.id) === Number(el.dataset.s));
    const hit = sec && (sec.nos || []).find(r => r[0] <= b && r[1] >= a);
    if (!hit) return;
    const url = "learn.html?s=" + Number(sec.id) + (el.dataset.w === "1" ? "" : "&p=" + Math.max(a, Number(hit[0])));
    el.innerHTML = `<a href="${url}" aria-label="Learn (Santhai), also offline" style="display:inline-flex;align-items:center;gap:6px;min-height:36px;margin:4px 10px;padding:0 14px;border-radius:18px;background:#c76a00;color:#fff;font:700 14px Arial,sans-serif;text-decoration:none">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M11 5.2C8.6 3.6 5.4 3 2 3.2v15.3c3.4-.2 6.6.4 9 2zM13 5.2c2.4-1.6 5.6-2.2 9-2v15.3c-3.4-.2-6.6.4-9 2z"/></svg>Learn</a>`;
  });
}
