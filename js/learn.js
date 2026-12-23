// learn.js — Learn (Santhai) page
//   learn.html            the sections that can be learnt
//   learn.html?s=8        one section
//   learn.html?s=8&p=920  one section, opened at that pasuram
// Everything about a section (marks, words, recordings) is on audio.arulicheyal.org/learn/,
// put there by santhai_publish.py. A new section needs no change to the site files.
//
// The Acharya recites once (orange). Then the same part sounds again softly, with a breath
// between, for each turn of the student (green), who recites along with it: twice for a
// Sanskrit thaniyan, three times for all Tamil. The slider sets how soft; at Off the turns are silent.
//   Split     = santhai recording, part by part
//   Full line = our own recording, two lines at a time

const LEARN_BASE = "https://audio.arulicheyal.org/learn/";
const LEARN_API  = "https://cdnaalayiram-api.kanchitrust.workers.dev/api/";
const LEARN_I18N = "https://workeri18n.kanchitrust.workers.dev/api/";
const LEARN_CAL  = "https://recitalworker.kanchitrust.workers.dev/recital/panchangam?date=";

const lr$   = i => document.getElementById(i);
const lrGet = k => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };
const lrEsc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

let UNITS = [], PAUSE = 0.5;
let mode = "split", u = 0, k = 0;                       // choice, unit, part
let ctx = null, srcs = [], guide = null, run = 0, playing = "idle", t0 = 0;
const bufs = new Map();

/* ================= THE READER'S SCRIPT ================= */
function lrScript() {
  const s = lrGet("script").toLowerCase();
  return ["te", "ml", "kn", "deva", "iast", "gu", "bn"].includes(s) ? s : "";
}
// for matching only: no joiners, no note numbers, single spaces
const lrPlain = s => String(s || "").replace(/[\u200b-\u200d\ufeff⁰¹²³⁴⁵⁶⁷⁸⁹]/g, "").replace(/\s+/g, " ").trim();
const lrShown = s => String(s || "").replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, "").replace(/\s+/g, " ").trim();

// The eight scripts of the site, each shown by a letter of its own.
const LEARN_SCRIPTS = [["ta", "த", "தமிழ்"], ["te", "తె", "తెలుగు"], ["kn", "ಕ", "ಕನ್ನಡ"], ["ml", "മ", "മലയാളം"],
                       ["deva", "अ", "देवनागरी"], ["gu", "ગુ", "ગુજરાતી"], ["bn", "বা", "বাংলা"], ["iast", "Aa", "Roman"]];
let LESSON = null;                                                 // the lesson in Tamil, as published
let TEXTS = {};                                                    // its words in the other scripts, as they are fetched
let tamilText = null;                                              // the site's Tamil texts, fetched once

const lrJson = url => fetch(url).then(r => { if (!r.ok) throw Error("text " + r.status); return r.json(); });
async function lrText(script) {
  if (TEXTS[script]) return TEXTS[script];
  const d = JSON.parse(JSON.stringify(LESSON));
  await lrConvert(d, script);
  return TEXTS[script] = { name: d.name, units: d.units.map(x => ({ lines: x.lines, heads: x.heads, title: x.title })) };
}
// puts the words of one script on the lesson; marks and recordings stay the same
function lrDress(t) {
  t = t || LESSON;
  UNITS.forEach((x, i) => { x.lines = t.units[i].lines; x.heads = t.units[i].heads; x.title = t.units[i].title; });
  return t.name;
}

// Tamil line → the same line in the reader's script, taken from the site's own texts.
async function lrConvert(data, script) {
  const q = "section_id=" + data.section;
  if (!tamilText) tamilText = Promise.all([lrJson(LEARN_API + "pasuram?" + q), lrJson(LEARN_API + "thaniyan?" + q)]).catch(e => { tamilText = null; throw e; });
  const [[pt, tt], px, tx] = await Promise.all([tamilText,
    lrJson(LEARN_I18N + "pasuram?" + q + "&script=" + script), lrJson(LEARN_I18N + "thaniyan?" + q + "&script=" + script)]);
  const map = new Map();
  pt.forEach((p, i) => {
    const x = px[i]; if (!x || x.global_no !== p.global_no) return;
    p.lines.forEach((l, n) => { if (x.lines[n]) map.set(lrPlain(l.text), lrShown(x.lines[n].text)); });
  });
  (tt.thaniyan || []).forEach(t => {
    const x = (tx.thaniyan || []).find(y => y.thaniyan_id === t.thaniyan_id); if (!x) return;
    t.lines.forEach(l => {
      const y = x.lines.find(z => z.line_no === l.line_no);
      if (y) map.set(lrPlain(l.line_text), lrShown(y.line_text));
    });
  });
  for (const un of data.units) {
    un.lines = un.lines.map(line => {
      const tamil = line.reduce((s, w, i) => s + (i && !w[2] ? " " : "") + w[0], "");
      const other = map.get(lrPlain(tamil));
      if (!other) return line;                                        // not found: stays in Tamil
      if (line.length === 1) return [[other, line[0][1], 0]];
      const words = other.split(" "), n = line.map(w => w[0].trim().split(/\s+/).length);
      if (line.some(w => w[2]) || n.reduce((a, b) => a + b, 0) !== words.length) return line;
      let at = 0;
      return line.map((w, i) => { const s = words.slice(at, at + n[i]).join(" "); at += n[i]; return [s, w[1], 0]; });
    });
    for (const h in (un.heads || {})) un.heads[h] = map.get(lrPlain(un.heads[h])) || un.heads[h];
    if (!un.no) un.title = "Thaniyan";
  }
  if (px[0] && px[0].section_name) data.name = px[0].section_name;
}

/* ================= ANADHYAYANA KALAM =================
   The same rule as the site's Play buttons (js/render/globalAudio.js):
   thaniyans always; pasurams of the 4000 only outside Anadhyayana, except
   Thiruppavai and Thiruppalliyezhuchi in Margazhi; Ithara Prabandham by sect. */
let lrDay = { active: false, margazhi: false, unknown: false };
const lrYmd = n => n.getFullYear() + "-" + String(n.getMonth() + 1).padStart(2, "0") + "-" + String(n.getDate()).padStart(2, "0");
async function lrLoadDay() {
  let d = "";
  try { d = new URLSearchParams(location.search).get("anadhi_test") || ""; } catch (e) {}
  d = d || lrGet("anadhi_test") || lrYmd(new Date());
  let v = null;
  try { v = await lrAskDay(d); } catch (e) { v = lrDays()[d] || null; }       // no net: the dates saved with the lesson
  lrDay = v ? { active: v[0] === 1, margazhi: v[1] === 1, unknown: false } : { active: false, margazhi: false, unknown: fromPhone };
}
async function lrAskDay(d) {
  const r = await lrNet(LEARN_CAL + d);
  if (r.status === 404) return [0, 0];
  if (!r.ok) throw Error(r.status);
  const p = await r.json(); return [p.is_anadhyayana === 1 ? 1 : 0, p.is_margazhi === 1 ? 1 : 0];
}
function lrDays() { try { return JSON.parse(lrGet("learnDays")) || {}; } catch (e) { return {}; } }
function lrAllowed(un) {
  const no = un.no;
  if (no && lrDay.unknown) return false;
  if (!no || !lrDay.active) return true;
  if (lrDay.margazhi && ((no >= 474 && no <= 503) || (no >= 917 && no <= 926))) return true;
  if (no < 25001) return false;
  const p = no < 32000 ? "T" : no < 52000 ? "V" : "VM";
  if ((lrGet("sect") || "T").toUpperCase() !== "V") return p === "T";
  return p === "V" || (p === "VM" && lrGet("subsect").toLowerCase() === "madam");
}
const lrNotice = () => lrDay.unknown
  ? "🙏 Adiyen, please open this page once with internet, to check the Anadhyayana Kalam dates."
  : lrDay.margazhi
  ? "🙏 Adiyen, during Anadhyayana Kalam we can play Ithara Prabandham, and in Margazhi, Thiruppavai and Thiruppalliyezhuchi."
  : "🙏 Adiyen, during Anadhyayana Kalam we can play only Ithara Prabandham.";

/* ================= SAVED FOR OFFLINE =================
   "Save for offline" keeps on the phone: the lesson, all its recordings, the page itself
   (learn-sw.js opens it without internet) and the Anadhyayana dates of the next 60 days.
   With internet, the newest lesson is always fetched and the saved copy is renewed. */
const LEARN_KEPT = "learn-lessons", LEARN_DAYS = 60;
const LEARN_SHELL = ["/learn", "/css/main.css", "/js/layout.js", "/js/learn.js", "/js/pasuramNotes.js",
                     "/components/header.html", "/components/footer.html", "/assets/images/vaishnava_transparent.png"];
let fromPhone = false;                                             // this time the lesson came from the phone

function lrNet(url, opt, ms) {                                     // a fetch that does not wait for ever
  if (ms === 0) return fetch(url, opt);
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms || 6000);
  return fetch(url, Object.assign({ signal: c.signal }, opt)).finally(() => clearTimeout(t));
}
const lrSame = kept => JSON.stringify(kept.tamil) === JSON.stringify(LESSON);
const lrKeptUrl = s => LEARN_BASE + "saved/" + s;
async function lrKept(s) {
  try { const r = await (await caches.open(LEARN_KEPT)).match(lrKeptUrl(s)); return r ? await r.json() : null; } catch (e) { return null; }
}
async function lrAllKept() {
  try {
    const box = await caches.open(LEARN_KEPT), all = [];
    for (const q of await box.keys()) { const d = await (await box.match(q)).json(); const t = (d.texts || {})[lrScript()] || d.tamil; all.push({ id: d.tamil.section, name: t.name }); }
    return all.sort((a, b) => a.id - b.id);
  } catch (e) { return []; }
}
// throws away recordings of this section that the lesson no longer uses
async function lrClean() {
  try {
    const box = await caches.open("learn-audio"), now = new Set(UNITS.map((_, i) => lrUrl(i))), mine = new Set([...now].map(x => x.split("?")[0]));
    for (const q of await box.keys()) if (!now.has(q.url) && mine.has(q.url.split("?")[0])) await box.delete(q);
  } catch (e) {}
}
async function lrSave(s, tell) {
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  await navigator.serviceWorker.register("/learn-sw.js", { scope: "/learn" });
  const shell = await caches.open("learn-shell");
  for (const p of LEARN_SHELL) {
    const r = await fetch(p, { cache: "no-cache" });
    if (!r.ok) throw Error("page file " + p + " " + r.status);
    // a plain copy: the site answers header.html from /components/header, and a forwarded answer can't be reused
    await shell.put(p, new Response(await r.arrayBuffer(), { headers: { "content-type": r.headers.get("content-type") || "text/html" } }));
  }
  const t = new Date(), ask = [], old = lrDays(), enough = !tell && old[lrYmd(new Date(t.getFullYear(), t.getMonth(), t.getDate() + 45))];
  const days = enough ? old : {};
  for (let i = 0; !enough && i < LEARN_DAYS; i++) ask.push(lrYmd(new Date(t.getFullYear(), t.getMonth(), t.getDate() + i)));
  await Promise.all(Array.from({ length: 6 }, async () => { while (ask.length) { const d = ask.shift(); days[d] = await lrAskDay(d).catch(() => lrAskDay(d)); } }));
  localStorage.setItem("learnDays", JSON.stringify(days));
  const box = await caches.open("learn-audio"), todo = UNITS.map((_, i) => i); let n = 0;
  await Promise.all([0, 1].map(async () => {
    while (todo.length) {
      const i = todo.shift(), url = lrUrl(i);
      if (!await box.match(url)) {
        const r = await fetch(url); if (!r.ok) throw Error(r.status);
        await box.put(url, new Response(await r.arrayBuffer(), { headers: { "content-type": "audio/mpeg" } }));   // fails when the phone is full
      }
      n++; if (tell) tell(n);
    }
  }));
  // the lesson goes in last: it counts as saved only when all the rest is there
  // with its words in all the scripts, so that the language can be changed without internet too.
  TEXTS = Object.assign({}, tell ? TEXTS : {});
  for (const x of LEARN_SCRIPTS) if (x[0] !== "ta") await lrText(x[0]);
  await (await caches.open(LEARN_KEPT)).put(lrKeptUrl(s), new Response(JSON.stringify({ v: 2, at: Date.now(), tamil: LESSON, texts: TEXTS })));
}
function lrOffline(s, kept) {
  if (!("serviceWorker" in navigator) || !window.caches || !window.isSecureContext) return;
  const b = lr$("lrSave"), rm = lr$("lrUnsave"); let busy = false;
  const show = on => { b.hidden = false; b.disabled = on; rm.hidden = !on; b.textContent = on ? "Saved for offline ✓" : "⬇ Save for offline"; };
  show(!!kept);
  if (kept && !fromPhone) {                                        // renew the saved copy quietly: when the lesson changed, or once a week
    if (kept.v !== 2 || !lrSame(kept) || Date.now() - kept.at > 7 * 864e5) lrSave(s).then(lrClean).catch(() => {});
  }
  else if (!kept) lrClean();
  b.onclick = async () => {
    if (busy) return; busy = true; b.textContent = "Saving…";
    try { await lrSave(s, n => { b.textContent = `Saving… ${n} of ${UNITS.length}`; }); await lrClean(); show(true); }
    catch (e) { console.error(e); show(false); b.textContent = e && e.name === "QuotaExceededError" ? "No space on the phone" : "Not saved. Tap to try again"; lrSay("Not saved: " + String(e && e.message || e).slice(0, 140), "note"); }
    busy = false;
  };
  rm.onclick = async () => {
    if (!confirm("Remove this lesson from the phone?")) return;
    try { await (await caches.open(LEARN_KEPT)).delete(lrKeptUrl(s)); const box = await caches.open("learn-audio"); for (let i = 0; i < UNITS.length; i++) await box.delete(lrUrl(i)); } catch (e) {}
    show(false);
  };
}

/* ================= PAGE ================= */
async function loadLearn() {
  const qs = new URLSearchParams(location.search);
  const s  = parseInt(qs.get("s"), 10), p = parseInt(qs.get("p"), 10);
  lr$("lrHome").onclick = () => { location.href = "tree.html"; };
  lr$("lrBack").onclick = () => {
    try {
      if (document.referrer && new URL(document.referrer).origin === location.origin) { history.back(); return; }
    } catch (e) {}
    location.href = s ? "tree.html" + (UNITS.find(x => x.no) ? "?p=" + UNITS.find(x => x.no).no : "") : "tree.html";
  };
  try {
    if (!s) { await lrList(); return; }
    const kept = await lrKept(s), sc = lrScript();
    try {
      const res = await lrNet(LEARN_BASE + s + "/data.json", { cache: "no-cache" }, kept ? 6000 : 0);
      if (!res.ok) throw Error(res.status);
      LESSON = await res.json();
    } catch (e) { if (!kept) throw e; LESSON = kept.tamil; fromPhone = true; }
    if (kept && kept.texts && lrSame(kept)) TEXTS = kept.texts;
    const [, text] = await Promise.all([lrLoadDay(), sc ? lrText(sc).catch(e => { console.warn("Learn: text stays in Tamil", e); return null; }) : null]);
    UNITS = LESSON.units.map(x => Object.assign({}, x)); PAUSE = LESSON.pause == null ? 0.5 : LESSON.pause;
    const name = lrDress(text);
    lrDraw(name, sc && !text ? "" : sc); lrLangs(sc && !text ? "" : sc); lrOffline(s, kept);
    const at = p ? UNITS.findIndex(x => x.no === p) : -1;
    if (at > 0) lrGo(at, 0, false); else lrWarm();
  } catch (e) {
    console.error(e);
    lr$("lrTxt").innerHTML = '<div class="lr-msg" lang="en">This lesson could not be loaded. Please try again.</div>';
  }
}

async function lrList() {
  let list;
  try {
    const res = await lrNet(LEARN_BASE + "index.json", { cache: "no-cache" });
    if (!res.ok) throw Error(res.status);
    list = (await res.json()).sections || [];
  } catch (e) {                                                   // no net: the lessons saved on this phone
    list = await lrAllKept(); if (!list.length) throw e;
  }
  lr$("lrName").textContent = "arulicheyal.org";
  lr$("lrTxt").innerHTML = '<div class="lr-list">' + list.map(x =>
    `<a href="learn.html?s=${Number(x.id)}"><span>${lrEsc(x.name)}</span><span>›</span></a>`).join("") + "</div>";
}

const lrParts  = () => UNITS[u][mode];
const lrLineOf = (q, m, i) => Math.max(0, m === "full" ? q.fullOf.indexOf(i) : q.lines.findIndex(l => l.some(w => w[1] === i)));
const lrReps   = () => UNITS[u].reps[lrLineOf(UNITS[u], mode, k)];

// the words only: also used when the language is changed, in the middle of playing too
function lrWords(name, sc) {
  lr$("lrName").textContent = name;
  document.title = name + " – Learn";
  lr$("lrTxt").lang = lr$("lrName").lang = { deva: "sa", iast: "ta-Latn" }[sc] || sc || "ta";
  const span = (ui, li, w) => `<span class="lr-p" role="button" tabindex="0" data-u="${ui}" data-split="${w[1]}" data-full="${UNITS[ui].fullOf[li]}">${lrEsc(w[0])}</span>`;
  lr$("lrTxt").innerHTML = UNITS.map((q, ui) => {
    const L = q.lines.map((l, li) => {
      const head = q.heads && q.heads[li];
      return (head ? `<div class="lr-c lr-s">${lrEsc(head)}</div>` : "")
        + (q.half.includes(li) && !head ? '<div class="lr-gap"></div>' : "")
        + `<div class="lr-ln">${q.dual && li === 0 ? '<span class="lr-dual">**</span> ' : ""}${l.map((w, i) => (i && !w[2] ? " " : "") + span(ui, li, w)).join("")}</div>`;
    }).join("");
    const top = q.no ? `<div class="lr-no"><span>${q.no}</span><span>${lrEsc(q.local)}</span></div>` : `<div class="lr-c lr-t">${lrEsc(q.title)}</div>`;
    return `<section class="lr-box${q.no ? "" : " th"}">${top}${L}</section>`;
  }).join("");
  lr$("lrIdx").innerHTML = UNITS.map((q, i) => `<button type="button" data-i="${i}">${q.no ? lrEsc(q.local || q.no) : sc ? "Thaniyan" : "தனியன்"}</button>`).join("");
  lr$("lrIdx").children[u].classList.add("on");
  lrPaint(painted); lrFit();
}

function lrLangs(sc) {
  const box = lr$("lrLang"), cur = sc || "ta";
  box.innerHTML = LEARN_SCRIPTS.map(x => `<button type="button" data-sc="${x[0]}" aria-pressed="${x[0] === cur}" aria-label="${x[2]}" title="${x[2]}">${x[1]}</button>`).join("");
  box.hidden = false;
  box.onclick = async e => {
    const b = e.target.closest("button"); if (!b || b.getAttribute("aria-pressed") === "true") return;
    const c = b.dataset.sc === "ta" ? "" : b.dataset.sc;
    box.dataset.want = b.dataset.sc; b.classList.add("wait");
    let t = null;
    try { t = c ? await lrText(c) : LESSON; } catch (err) { console.warn(err); }
    b.classList.remove("wait");
    if (box.dataset.want !== b.dataset.sc) return;                    // another one was tapped meanwhile
    if (!t) { lrSay("This language needs internet", "note"); return; }
    try { if (c) localStorage.setItem("script", c); else localStorage.removeItem("script"); } catch (err) {}   // the same choice as the Tree page
    [...box.children].forEach(x => x.setAttribute("aria-pressed", x === b));
    const mid = document.querySelector(`.lr-p[data-u="${u}"][data-${mode}="${k}"]`), was = mid && mid.getBoundingClientRect().top;
    lrWords(lrDress(t), c);
    const now = document.querySelector(`.lr-p[data-u="${u}"][data-${mode}="${k}"]`);
    if (painted && now && was > 0 && was < innerHeight - 235) scrollBy(0, now.getBoundingClientRect().top - was);     // the line being recited stays where it was
  };
}

function lrDraw(name, sc) {
  lrWords(name, sc);
  lr$("lrNav").hidden = false; lr$("lrPlayer").hidden = false; document.body.classList.add("lr-on");

  lr$("lrPlay").onclick = lrPlayPause;
  lr$("lrNext").onclick = () => { const on = playing === "on"; if (k + 1 < lrParts().length) lrGo(u, k + 1, on); else if (u + 1 < UNITS.length) lrGo(u + 1, 0, on); };
  lr$("lrPrev").onclick = () => { const on = playing === "on"; if (k) lrGo(u, k - 1, on); else if (u) lrGo(u - 1, Math.max(0, UNITS[u - 1][mode].length - 1), on); else lrGo(0, 0, on); };
  lr$("lrMode").onclick = lrSetMode;
  lr$("lrSoft").oninput = e => lrSoft(+e.target.value); lrSoft(soft);
  lr$("lrIdx").onclick = e => { const i = e.target.dataset.i; if (i !== undefined) lrGo(+i, 0, playing === "on"); };
  const tap = e => { const p = e.target.closest(".lr-p"); if (p) { e.preventDefault(); lrGo(+p.dataset.u, +p.dataset[mode], true); } };
  lr$("lrTxt").onclick = tap;
  lr$("lrTxt").onkeydown = e => { if (e.key === "Enter" || e.key === " ") tap(e); };

  lrFit(); if (document.fonts) document.fonts.ready.then(lrFit);
  addEventListener("load", lrFit);
  if (window.ResizeObserver) new ResizeObserver(() => requestAnimationFrame(lrFit)).observe(lr$("lrTxt"));   // phone turned, or the Tamil font arrived late
  addEventListener("pagehide", lrStop);
  lrPips();
}

// one line of the text per row: all lines shrink together until the longest fits the phone
function lrFit() {
  const box = lr$("lrTxt"), L = [...document.querySelectorAll(".lr-ln")];
  if (!L.length) return;
  box.classList.remove("wrap");                       // measure on single rows, also the second time
  let f = Math.min(20, Math.max(16, innerWidth * .046));
  for (; f >= 13.5; f -= .25) { box.style.setProperty("--lf", f + "px"); if (L.every(l => l.scrollWidth <= l.clientWidth)) break; }
  box.classList.toggle("wrap", f < 13.5);
}

let painted;
function lrPaint(who) {
  painted = who;
  document.querySelectorAll(".lr-p.ach,.lr-p.you").forEach(e => e.classList.remove("ach", "you"));
  if (who) document.querySelectorAll(`.lr-p[data-u="${u}"][data-${mode}="${k}"]`).forEach(e => e.classList.add(who));
}
function lrFollow() {
  const e = document.querySelector(`.lr-p[data-u="${u}"][data-${mode}="${k}"]`);
  if (e) {
    const r = e.getBoundingClientRect();
    if (r.top < 150 || r.bottom > innerHeight - 235)
      scrollBy({ top: r.top - innerHeight * .36, behavior: matchMedia("(prefers-reduced-motion:reduce)").matches ? "auto" : "smooth" });
  }
  const box = lr$("lrIdx");
  [...box.children].forEach((b, i) => b.classList.toggle("on", i === u));
  box.scrollTo({ left: box.children[u].offsetLeft - 60 });
}
function lrPips() { lr$("lrTurns").innerHTML = "<i><b></b></i>".repeat(1 + lrReps()); }
function lrSay(t, c) { lr$("lrSay").textContent = t; lr$("lrSay").className = "lr-say " + (c || ""); }

/* ================= PLAYING ================= */
let lrLock = null;
function lrAwake(on) {                                              // the screen stays on while learning
  if (on) { if (navigator.wakeLock) navigator.wakeLock.request("screen").then(l => { lrLock = l; }).catch(() => {}); }
  else { if (lrLock) lrLock.release().catch(() => {}); lrLock = null; }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && playing === "on") lrAwake(true); });

/* Recordings are fetched ahead, from the moment the page opens, and kept on the phone
   (Cache Storage), so pressing Start or tapping a line does not wait for the net.
   A short section is fetched whole; a long one, the next few pasurams at a time. */
const LEARN_CACHE = "learn-audio", LEARN_WHOLE = 15, LEARN_AHEAD = 5;
const lrUrl = i => new URL(UNITS[i].src, LEARN_BASE).href;
const coming = new Map(), held = new Map(), here = new Set();    // on the way / in memory / on the phone

function lrBytes(i) {
  if (held.has(i)) return Promise.resolve(held.get(i));
  if (!coming.has(i)) coming.set(i, lrFetch(i).then(b => {
    here.add(i); if (UNITS.length <= LEARN_WHOLE) held.set(i, b);
    lrReady(); return b;
  }).finally(() => coming.delete(i)));
  return coming.get(i);
}
async function lrFetch(i) {
  const url = lrUrl(i); let box = null;
  try {
    box = await caches.open(LEARN_CACHE);
    const hit = await box.match(url); if (hit) return await hit.arrayBuffer();
  } catch (e) { box = null; }                                    // private window: simply not kept
  const r = await fetch(url); if (!r.ok) throw Error(r.status);
  const b = await r.arrayBuffer();
  if (box) try {
    await box.put(url, new Response(b.slice(0), { headers: { "content-type": "audio/mpeg" } }));
  } catch (e) {}
  return b;
}
let aheadRun = 0;
async function lrAhead() {
  const id = ++aheadRun, all = UNITS.length <= LEARN_WHOLE, n = all ? UNITS.length : LEARN_AHEAD + 1;
  const list = [];
  for (let d = 0; d < n; d++) { const i = all ? (u + d) % UNITS.length : u + d; if (i < UNITS.length && !here.has(i)) list.push(i); }
  const work = async () => { while (list.length && id === aheadRun) { try { await lrBytes(list.shift()); } catch (e) {} } };
  await Promise.all([work(), work()]);
}
function lrReady() {
  if (UNITS.length > LEARN_WHOLE) return;
  const n = here.size, t = UNITS.length;
  lr$("lrReady").textContent = n < t ? `Getting the recordings ready: ${n} of ${t}` : "All recordings are ready ✓";
}

const lrDecoder = () => new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 44100);   // needs no tap
function lrLoad(i) {
  if (!bufs.has(i)) {
    const o = { buf: null };
    o.p = lrBytes(i).then(b => new Promise((ok, no) => lrDecoder().decodeAudioData(b.slice(0), ok, no)))
      .then(b => (o.buf = b)).catch(e => { bufs.delete(i); throw e; });
    bufs.set(i, o);
  }
  for (const j of [...bufs.keys()]) if (j !== i && (j < u - 1 || j > u + 1)) bufs.delete(j);     // a phone keeps three at most
  return bufs.get(i).p;
}
function lrWarm() {                                                // this pasuram and the next, ready to sound
  lrLoad(u).then(() => { if (u + 1 < UNITS.length) return lrLoad(u + 1); }).catch(() => {});
  lrAhead();
}
function lrSilence() { run++; srcs.forEach(x => { try { x.stop(); } catch (e) {} }); srcs = []; }

async function lrStart() {
  lrSilence(); const id = run;
  if (!lrAllowed(UNITS[u])) { lrStop(); lrPaint("ach"); lrFollow(); lrSay(lrNotice(), "note"); return; }
  if (!ctx) {
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) {}   // iPhone: also with the silent switch on
    ctx = new (window.AudioContext || window.webkitAudioContext)();
  }
  ctx.resume(); playing = "on"; lr$("lrPlay").textContent = "Pause"; lrPaint("ach"); lrFollow(); lrPips();
  const got = bufs.get(u);
  let buf = got && got.buf;
  if (!buf) lrSay("Loading…");
  try { if (!buf) buf = await lrLoad(u); }
  catch (e) { if (id === run) { lrStop(); lrSay("The recording did not load. Press Start to try again."); } return; }
  if (id !== run) return;
  if (k === 0 || !got) lrWarm();
  if (!lrParts().length) { lrStop(); lrSay("No recording for this choice"); return; }
  const [s, len] = lrParts()[k], n = lrReps();
  if (!guide) { guide = ctx.createGain(); guide.gain.value = lrGain(); guide.connect(ctx.destination); }
  t0 = ctx.currentTime + .06;
  for (let i = 0; i <= n; i++) {                                    // 0 = Acharya, then the soft voice for each turn
    const x = ctx.createBufferSource(); x.buffer = buf; x.connect(i ? guide : ctx.destination);
    x.start(t0 + i * (len + PAUSE), s, len); srcs.push(x);
  }
  lrSay("Acharya", "ach"); let shown = 0;
  const bars = lr$("lrTurns").querySelectorAll("b");
  const tick = () => {
    if (id !== run) return;
    const x = (ctx.currentTime - t0) / (len + PAUSE), turn = Math.floor(x);     // 0 = Acharya, 1..n = student
    bars.forEach((b, i) => { b.style.width = Math.min(1, Math.max(0, (x - i) * (len + PAUSE) / len)) * 100 + "%"; });
    if (turn > n) { lrAdvance(); return; }
    if (turn !== shown && turn > 0) { shown = turn; lrPaint("you"); lrSay(`Your turn ${turn} of ${n}`, "you"); }
    setTimeout(tick, 40);
  };
  tick();
}
/* The soft voice in the student's turns: 0 = off, 50 = as first set (11 dB below the Acharya), 100 = as loud as the Acharya */
let soft = 50;
{ const v = parseInt(lrGet("learnSoft"), 10); if (v >= 0 && v <= 100) soft = v; }
const lrGain = () => soft ? 0.2818 * Math.pow(soft / 50, 1.827) : 0;
function lrSoft(v) {
  soft = v; lr$("lrSoft").value = v;
  const t = v ? v + "%" : "Off";
  lr$("lrSoftVal").textContent = t; lr$("lrSoft").setAttribute("aria-valuetext", t);
  lr$("lrSoft").style.setProperty("--v", v + "%");
  if (guide) guide.gain.setTargetAtTime(lrGain(), ctx.currentTime, .02);
  try { localStorage.setItem("learnSoft", v); } catch (e) {}
}
function lrAdvance() {
  if (k + 1 < lrParts().length) k++;
  else {
    const n = UNITS.findIndex((q, i) => i > u && q[mode].length);
    if (n < 0) { u = 0; k = 0; lrStop(); lrSay("Completed"); return; }
    u = n; k = 0;
  }
  lrStart();
}
function lrStop() { lrSilence(); playing = "idle"; lr$("lrPlay").textContent = "Start"; lrPaint(); lrAwake(false); }
function lrGo(a, b, play) {
  u = a; k = b;
  if (play) { lrAwake(true); lrStart(); }
  else { lrSilence(); playing = "idle"; lr$("lrPlay").textContent = "Start"; lrPaint("ach"); lrFollow(); lrPips(); lrSay("Press Start"); lrWarm(); }
}
function lrPlayPause() {
  if (playing === "on") { ctx.suspend(); playing = "paused"; lr$("lrPlay").textContent = "Continue"; lrAwake(false); }
  else if (playing === "paused") { ctx.resume(); playing = "on"; lr$("lrPlay").textContent = "Pause"; lrAwake(true); }
  else { lrAwake(true); lrStart(); }
}
function lrSetMode(e) {
  const m = e.target.dataset.m; if (!m || m === mode) return;
  const line = lrLineOf(UNITS[u], mode, k), was = playing;
  mode = m; k = m === "full" ? UNITS[u].fullOf[line] : UNITS[u].lines[line][0][1];
  lr$("lrMode").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.m === m));
  lrPips(); if (was !== "idle") lrGo(u, k, was === "on");
}
