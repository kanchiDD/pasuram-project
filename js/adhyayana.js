// ═══════════════════════════════════════════════════════════
//  adhyayana.js  —  Thiru Adhyayana Utsavam, one day at a time.
//    adhyayana.html            opens on today (or day 1 before the utsavam)
//    adhyayana.html#day-N      opens day N
//  Data: GET /api/adhyayana (cdnaalayiram-api) — the day split from D1, every text in the
//  reader's script ("Read in" on this page; it starts from the site's own choice), the tradition
//  from localStorage "sect"/"subsect" (the Tradition buttons change it for this page only).
//  The reader ticks / unticks, reorders with ▲ ▼, adds pasurams by site number, then
//  Show all gives the full text with an index (the PDF is made from it).
//  Interface words are English only. ** before a pasuram = recited twice.
// ═══════════════════════════════════════════════════════════
(function () {
  const API  = "https://cdnaalayiram-api.kanchitrust.workers.dev/api/adhyayana";
  const YEAR = 2026;
  const SCRIPTS = ["te", "kn", "ml", "deva", "iast", "gu", "bn"];
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/ஶ்ரீ/g, "ஸ்ரீ").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const words = (s, n) => String(s || "").replace(/‌/g, "").split(/\s+/).filter(Boolean).slice(0, n).join(" ");

  function siteScript() { try { const s = (localStorage.getItem("script") || "ta").toLowerCase(); return SCRIPTS.includes(s) ? s : ""; } catch (e) { return ""; } }
  function siteSect() {
    let s = "T", sub = "";
    try { s = localStorage.getItem("sect") || "T"; sub = localStorage.getItem("subsect") || ""; } catch (e) {}
    return s === "V" ? (sub === "madam" ? "VM" : "V") : "T";
  }

  let days = [], cur = 0, sect = siteSect(), sc = siteScript(), J = null;
  const SCRIPT_NAMES = [["", "Tamil"], ["deva", "Devanagari"], ["te", "Telugu"], ["kn", "Kannada"], ["ml", "Malayalam"], ["gu", "Gujarati"], ["bn", "Bengali"], ["iast", "English letters (IAST)"]];
  // the opening lines, by tradition, in the reader's script
  const SRI = {
    "":   ["ஸ்ரீமதே ராமாநுஜாய நம:", "ஸ்ரீமத் வரவரமுநயே நம:", "ஸ்ரீமதே நிகமாந்த மஹாதேஶிகாய நம:"],
    te:   ["శ్రీమతే రామానుజాయ నమః", "శ్రీమద్వరవరమునయే నమః", "శ్రీమతే నిగమాంత మహాదేశికాయ నమః"],
    kn:   ["ಶ್ರೀಮತೇ ರಾಮಾನುಜಾಯ ನಮಃ", "ಶ್ರೀಮದ್ವರವರಮುನಯೇ ನಮಃ", "ಶ್ರೀಮತೇ ನಿಗಮಾಂತ ಮಹಾದೇಶಿಕಾಯ ನಮಃ"],
    ml:   ["ശ്രീമതേ രാമാനുജായ നമഃ", "ശ്രീമദ്വരവരമുനയേ നമഃ", "ശ്രീമതേ നിഗമാന്ത മഹാദേശികായ നമഃ"],
    deva: ["श्रीमते रामानुजाय नमः", "श्रीमद्वरवरमुनये नमः", "श्रीमते निगमान्त महादेशिकाय नमः"],
    iast: ["śrīmate rāmānujāya namaḥ", "śrīmadvaravaramunaye namaḥ", "śrīmate nigamānta mahādeśikāya namaḥ"],
    gu:   ["શ્રીમતે રામાનુજાય નમઃ", "શ્રીમદ્વરવરમુનયે નમઃ", "શ્રીમતે નિગમાન્ત મહાદેશિકાય નમઃ"],
    bn:   ["শ্রীমতে রামানুজায় নমঃ", "শ্রীমদ্বরবরমুনয়ে নমঃ", "শ্রীমতে নিগমান্ত মহাদেশিকায় নমঃ"],
  };
  const sri = () => { const s = SRI[sc] || SRI[""]; return [s[0], sect === "T" ? s[1] : s[2]]; };
  const SECT_NAME = { T: "Thenkalai", V: "Vadakalai", VM: "Vadakalai Madam" };

  const cache = {};
  const ST = {};                // per day + tradition: { off, on, sel:{aid:Set}, ord:{seva, sat, vz} }
  const st = () => { const k = cur + sect; return ST[k] || (ST[k] = { off: new Set(), on: new Set(), sel: {}, ord: {} }); };
  const isOn = k => !st().off.has(k);
  const satOn = (b, i) => isOn("s:" + i) && (!b.ref || isOn(b.ref));
  const sel = p => { const s = st().sel; if (!s[p.aid]) s[p.aid] = new Set([p.opts[0].id]); return s[p.aid]; };
  const vzOn = p => isOn("v:" + p.aid) && sel(p).size > 0;

  // ── the reader's added pasurams: site numbers, placed in Naalayiram order; remembered on this device per day + tradition ──
  const ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 26];
  const SEC_R = [[1,1,12],[2,13,473],[3,474,503],[4,504,646],[5,647,751],[6,752,871],[7,872,916],[8,917,926],[9,927,936],[10,937,947],
                 [11,948,2031],[12,2032,2051],[13,2052,2081],[14,2082,2181],[15,2182,2281],[16,2282,2381],[17,2382,2477],[18,2478,2577],
                 [19,2578,2584],[20,2585,2671],[21,2672,2672],[22,2673,2673],[23,2674,2674],[26,2675,3776],[24,24001,24108]];
  const secOf = g => (SEC_R.find(r => g >= r[1] && g <= r[2]) || [0])[0];
  const pos = g => (ORDER.indexOf(secOf(g)) + 1) * 100000 + g;
  const PAS = {};                                        // "script|g" → pasuram (null = no such pasuram)
  const addKey = () => `adh-add-${YEAR}-${cur}-${sect}`;
  function getAdd() {
    try { const a = JSON.parse(localStorage.getItem(addKey()) || "null"); if (a && Array.isArray(a.seva)) return { seva: a.seva, sat: a.sat || [], once: a.once || [], twice: a.twice || [] }; } catch (e) {}
    return { seva: [], sat: [], once: [], twice: [] };
  }
  const setAdd = a => { try { localStorage.setItem(addKey(), JSON.stringify(a)); } catch (e) {} };
  const MSG = { seva: "", sat: "" };
  function parseNums(t) {
    const gs = [], bad = [];
    String(t || "").replace(/[–—]/g, "-").replace(/\s*-\s*/g, "-").split(/[,\s]+/).filter(Boolean).forEach(part => {
      const m = part.match(/^(\d+)-(\d+)$/) || part.match(/^(\d+)$/);
      if (!m) { bad.push(part); return; }
      let a = +m[1], b = +(m[2] || m[1]); if (b < a) [a, b] = [b, a];
      for (let g = a; g <= b && gs.length < 200; g++) gs.push(g);
    });
    return { gs: [...new Set(gs)], bad };
  }
  async function fetchPas(gs) {
    const need = gs.filter(g => !((sc + "|" + g) in PAS));
    for (let i = 0; i < need.length; i += 100) {
      const part = need.slice(i, i + 100);
      const j = await fetch(`${API}?year=${YEAR}&pas=${part.join(",")}${sc ? "&script=" + sc : ""}`).then(r => r.json()).catch(() => null);
      if (!j || !j.success) continue;
      (j.items || []).forEach(p => PAS[sc + "|" + p.g] = p);
      part.forEach(g => { if (!((sc + "|" + g) in PAS)) PAS[sc + "|" + g] = null; });
    }
    return gs.map(g => PAS[sc + "|" + g]).filter(Boolean);
  }
  const pas = g => PAS[sc + "|" + g];
  const inSeva = g => J.seva.some(x => x.kind === "sec" && (x.pathus ? x.pathus.some(q => g >= q.g && g <= q.e) : g >= x.g && g <= x.e));
  const inSat = g => J.sat.some(b => (b.items || []).some(p => p.g === g));
  function addGroups(list) {                            // [{ sec, name, pos, ps }] by prabandham, in Naalayiram order
    const out = [];
    list.map(pas).filter(Boolean).sort((a, b) => pos(a.g) - pos(b.g)).forEach(p => {
      const last = out[out.length - 1];
      if (last && last.sec === p.sec) last.ps.push(p); else out.push({ sec: p.sec, name: p.name, pos: pos(p.g), ps: [p] });
    });
    return out;
  }
  // sattrumurai additions: ** twice as in the Ghoshti sattrumurai (sd from the server), unless the reader changed it
  const satDual = (p, A) => A.twice.includes(p.g) ? true : A.once.includes(p.g) ? false : p.sd !== false;
  // added pasurams split as everywhere else: by pathu, then by thirumozhi (pk) — [{ pathu, pno, tms: [{ pk, sub, head, ps }] }]
  function addParts(ps) {
    const parts = [];
    ps.forEach(p => {
      let a = parts[parts.length - 1];
      if (!a || a.pno !== (p.pno ?? null)) { a = { pathu: p.pathu || "", pno: p.pno ?? null, tms: [] }; parts.push(a); }
      let t = a.tms[a.tms.length - 1];
      if (!t || t.pk !== (p.pk || "")) { t = { pk: p.pk || "", sub: p.sub || "", head: p.head || "", ps: [] }; a.tms.push(t); }
      t.ps.push(p);
    });
    return parts;
  }
  const tmHead = t => [t.sub, t.head].filter(Boolean).join(" — ");
  async function addNums(kind) {
    const inp = $(kind === "seva" ? "adAddSeva" : "adAddSat");
    MSG.seva = MSG.sat = "";
    const { gs, bad } = parseNums(inp.value);
    if (!gs.length) { MSG[kind] = bad.length ? `Not understood: ${bad.join(", ")}` : "Type the pasuram numbers first."; redraw(); return; }
    const got = await fetchPas(gs), ok = new Set(got.map(p => p.g));
    const a = getAdd(), list = a[kind], skipped = [], missing = gs.filter(g => !ok.has(g));
    got.forEach(p => {
      if (kind === "seva" ? inSeva(p.g) : inSat(p.g)) { skipped.push(p.g); return; }
      if (!list.includes(p.g)) list.push(p.g);
    });
    list.sort((x, y) => pos(x) - pos(y));
    setAdd(a);
    const added = got.length - skipped.length;
    MSG[kind] = [added ? `Added ${added} pasuram${added > 1 ? "s" : ""}.` : "",
                 skipped.length ? `Already in today's ${kind === "seva" ? "recital" : "sattrumurai"}: ${skipped.join(", ")}.` : "",
                 missing.length ? `No such pasuram: ${missing.join(", ")}.` : "", bad.length ? `Not understood: ${bad.join(", ")}.` : ""].filter(Boolean).join(" ");
    inp.value = "";
    redraw();
  }

  // ── order: the reader's own order (▲ ▼) over the default; new items keep their default place ──
  function applyOrder(def, saved) {
    if (!saved) return def.slice();
    const res = saved.filter(k => def.includes(k));
    def.forEach((k, i) => {
      if (res.includes(k)) return;
      let j = i - 1; while (j >= 0 && !res.includes(def[j])) j--;
      res.splice(j < 0 ? 0 : res.indexOf(def[j]) + 1, 0, k);
    });
    return res;
  }
  // Seva kalam units after the pothu thaniyan: { key, thOf, th } (a prabandham's thaniyan), { key, th, sec } or { key, add }.
  // A thaniyan comes before everything of its prabandham, the reader's additions to that prabandham included.
  function sevaUnits(src) {
    const A = getAdd(), units = [], adds = addGroups(A.seva);
    let th = null;
    src.seva.forEach(x => {
      if (x.kind === "th") th = x;
      if (x.kind === "sec") {
        const p0 = Math.min(pos(x.g), ...adds.filter(g => g.sec === x.sec).map(g => g.pos));
        if (th) units.push({ key: "th:" + x.sec, thOf: x, th, pos: p0 - 0.5 });
        units.push({ key: "sec:" + x.sec, th, sec: x, pos: pos(x.g) }); th = null;
      }
    });
    adds.forEach(g => units.push({ key: "as:" + g.sec, add: g, pos: g.pos }));
    return units.sort((a, b) => a.pos - b.pos);         // prabandhams and pathus keep the Naalayiram order
  }
  const daySecs = src => new Set(src.seva.filter(x => x.kind === "sec").map(x => x.sec));
  // thirumozhis within one pathu (or one prabandham) can be interchanged: the reader's order of their ids
  const tmKey = (sec, no) => `tm:${sec}:${no ?? 0}`;
  const tmOrder = (sec, no, tms) => applyOrder(tms.map(t => t.id), st().ord[tmKey(sec, no)]).map(id => tms.find(t => t.id === id));
  const tmBlocks = (sec, no, blocks) => {                // full-text blocks in the reader's thirumozhi order
    const ids = (blocks || []).map(b => b.id), order = applyOrder(ids, st().ord[tmKey(sec, no)]);
    return order.map(id => blocks.find(b => b.id === id));
  };
  const tmList = (sec, no, tms) => {
    const list = tmOrder(sec, no, tms), key = tmKey(sec, no);
    return `<ol class="ad-tms">${list.map((t, i) => `<li><span>${esc(t.head || t.name)} (${t.n})</span>${mv(key, t.id, i, list.length)}</li>`).join("")}</ol>`;
  };
  // A whole pathu (or a whole prabandham) added to the seva kalam brings its own sattrumurai, by the Ghoshti rules:
  // a block like the day's own, with select / deselect, left out when the addition is unticked
  function autoSat(A) {
    const have = new Set(A.seva), out = [], seen = new Set();
    A.seva.map(pas).filter(Boolean).forEach(p => {
      if (!p.uk || seen.has(p.uk)) return; seen.add(p.uk);
      for (let g = p.ur[0]; g <= p.ur[1]; g++) if (!have.has(g)) return;      // only when the whole unit is added
      const items = p.rule.filter(([g]) => !A.sat.includes(g)).map(([g, d, o]) => { const q = pas(g); return q ? { ...q, dual: !!d, optional: !!o } : null; }).filter(Boolean);
      if (!items.length) return;
      out.push({ key: "s:au:" + p.uk, i: "au:" + p.uk, pos: pos(items[0].g),
                 b: { type: "pasurams", auto: true, ref: "ag:seva:" + p.sec, label: [p.name, p.pathu].filter(Boolean).join(" — "), items } });
    });
    return out;
  }
  // Sattrumurai units before Pallandu: { key, b, i } or { key, add }
  function satUnits(src) {
    const A = getAdd(), extra = [...addGroups(A.sat).map(g => ({ key: "at:" + g.sec, add: g, pos: g.pos })), ...autoSat(A)].sort((a, b) => a.pos - b.pos), def = [];
    let gi = 0, lastP = 0;
    src.sat.forEach((b, i) => {
      const P = b.items && b.items.length ? pos(b.items[0].g) : lastP; lastP = P;
      while (gi < extra.length && extra[gi].pos < P) def.push(extra[gi++]);
      def.push({ key: "s:" + i, b, i });
    });
    while (gi < extra.length) def.push(extra[gi++]);
    const order = applyOrder(def.map(u => u.key), st().ord.sat);
    return order.map(k => def.find(u => u.key === k));
  }
  function vzUnits(src) {
    const def = src.vazhi.map(p => "v:" + p.aid);
    return applyOrder(def, st().ord.vz).map(k => src.vazhi.find(p => "v:" + p.aid === k));
  }
  const thSig = th => th ? JSON.stringify(th.groups.map(g => g.lines[0] || "")) : "";

  const label = d => d.phase === "IY" ? "Iyarpa Sattrumurai" : `${d.phase === "PP" ? "Pagal Pathu" : "Rapathu"} · Day ${d.phase === "PP" ? d.n : d.n - 10}`;
  const phaseName = p => p === "PP" ? "Pagal Pathu" : p === "RP" ? "Rapathu" : "Iyarpa";
  const dm = iso => { const [y, m, dd] = iso.split("-").map(Number); return { d: dd, mon: ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m - 1], y }; };
  const todayIso = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; };
  const TODAY = () => (days.find(d => d.p_date === todayIso()) || {}).day_no || 0;

  async function load(n, full) {
    const key = `${n}|${sect}|${sc}|${full ? 1 : 0}`;
    if (!cache[key]) cache[key] = fetch(`${API}?year=${YEAR}&day=${n}&sect=${sect}${sc ? "&script=" + sc : ""}${full ? "&full=1" : ""}`)
      .then(r => r.json()).then(j => { if (!j || !j.success) delete cache[key]; return j; }, e => { delete cache[key]; throw e; });
    return cache[key];
  }

  // ── text pieces (shared by the page and Show all) ──
  // lines with a gap where the recital group / verse changes
  function linesG(ls, gl, endNo) {
    let h = "";
    (ls || []).forEach((l, i) => {
      if (i && gl && gl[i] !== gl[i - 1]) h += `<span class="gap"></span>`;
      else if (i) h += "<br>";
      h += esc(l);
      if (endNo != null && i === ls.length - 1) h += `<span class="lno">${esc(endNo)}</span>`;
    });
    return h;
  }
  // fixed texts: "()" is a break, a line wholly in brackets is who composed it
  const fixedHtml = ls => (ls || []).map(l => l.trim() === "()" ? `<span class="gap"></span>` : /^\(.*\)$/.test(l.trim()) ? `<div class="by c">${esc(l.trim().slice(1, -1))}</div>` : `${esc(l)}<br>`).join("");
  // one pasuram in its light box: site number on top, its own number at the end of the last line
  const pcard = (p, dual) => `<div class="pc"><div class="pg">${esc(p.g ?? "")}</div>${dual ? '<span class="dm">**</span> ' : ""}${linesG(p.lines, p.gl, p.n)}</div>`;
  // thaniyans: heading and who composed it centred, each thaniyan in its own light box
  const thHtml = gs => gs.map(g => `<div class="tc">${g.head ? `<div class="th c">${esc(g.head)}</div>` : ""}${g.by ? `<div class="by c">${esc(g.by)}</div>` : ""}<div>${linesG(g.lines, g.gl)}</div></div>`).join("");
  const plainBox = html => `<div class="tc">${html}</div>`;

  // ── drawing ──
  function strip() {
    const t = TODAY();
    let h = "";
    days.forEach(d => {
      if (d.day_no === 11 || d.day_no === 21) h += '<span class="sep" aria-hidden="true"></span>';
      const i = d.phase === "PP" ? "☀ " + d.day_no : d.phase === "RP" ? "☾ " + (d.day_no - 10) : "Iyarpa";
      const x = dm(d.p_date);
      h += `<button type="button" class="ad-dc${d.day_no === t ? " today" : ""}" data-d="${d.day_no}" aria-current="${d.day_no === cur}" aria-label="Day ${d.day_no}, ${x.d} ${x.mon}">
        <div class="i">${i}</div><div class="n">${x.d}</div><div class="dt">${x.mon}</div></button>`;
    });
    $("adDays").innerHTML = h;
    if (days.length) { const a = dm(days[0].p_date), b = dm(days[days.length - 1].p_date); $("adSub").textContent = `Arulicheyal kramam ${YEAR} · ${days.length} days · ${a.d} ${a.mon} – ${b.d} ${b.mon}`; }
  }

  const cb = (k, lab) => `<input type="checkbox" data-k="${esc(k)}" ${isOn(k) ? "checked" : ""} aria-label="${esc(lab)}">`;
  const pl = p => `<div class="fl"><i>${p.n ?? ""}.</i> ${p.dual ? "** " : ""}${esc(words(p.lines[0], 7))} …</div>`;
  const full = (title, html) => `<details class="ad-more"><summary>${title}</summary><div class="txt">${html}</div></details>`;
  const mv = (list, key, i, n) => `<span class="ad-mv"><button type="button" data-mv="${list}|${esc(key)}|-1" ${i === 0 ? "disabled" : ""} aria-label="Move up">▲</button><button type="button" data-mv="${list}|${esc(key)}|1" ${i === n - 1 ? "disabled" : ""} aria-label="Move down">▼</button></span>`;
  const row = (k, lab, inner, cls = "", after = "", mvh = "") => `<div class="ad-row ${cls}${isOn(k) ? "" : " ad-off"}"><label>${cb(k, lab)}<div class="bd">${inner}</div></label>${mvh}${after}</div>`;

  function counts() {
    let sv = 0;
    sevaUnits(J).forEach(u => {
      if (u.thOf) return;
      if (u.add) { if (isOn("ag:seva:" + u.add.sec)) sv += u.add.ps.length; return; }
      const x = u.sec;
      if (x.pathus) x.pathus.forEach(q => { if (isOn(`q:${x.sec}:${q.no}`)) sv += q.n; });
      else if (isOn(`p:${x.sec}`)) sv += x.n;
    });
    let sat = 0;
    satUnits(J).forEach(u => {
      if (u.add) { if (isOn("ag:sat:" + u.add.sec)) sat += u.add.ps.length; return; }
      const b = u.b; if (!satOn(b, u.i)) return;
      if (b.items) sat += b.items.filter(p => !p.optional || st().on.has("o:" + p.g)).length;
      if (b.records) sat += b.records.length;
    });
    if (isOn("pl")) sat += J.pallandu.length;
    const vz = J.vazhi.filter(vzOn).reduce((a, p) => a + sel(p).size, 0);
    return { sv, sat, vz };
  }

  function head() {
    const d = J.day, c = counts(), x = dm(d.date);
    $("adHead").innerHTML = `
      <div class="ad-ph">${phaseName(d.phase)}${d.n === TODAY() ? " · Today" : ""}</div>
      <h2>${label(d)}</h2>
      <div class="ad-meta"><span><b>${esc(d.weekday)}, ${x.d} ${x.mon} ${x.y}</b></span><span>${esc(d.tamil_date)}</span><span>Star: <b>${esc(d.star)}</b></span></div>
      ${d.notes.length ? `<div class="ad-pills">${d.notes.map(n => `<span class="ad-pill">${esc(n)}</span>`).join("")}</div>` : ""}
      <div class="ad-tot"><div><b>${c.sv}</b><span>Seva kalam pasurams</span></div><div><b>${c.sat}</b><span>Sattrumurai verses</span></div><div><b>${c.vz}</b><span>Vazhi thirunamams</span></div></div>
      <label class="ad-read">Read in <select id="adScript" aria-label="Script">${SCRIPT_NAMES.map(([v, n]) => `<option value="${v}"${v === sc ? " selected" : ""}>${n}</option>`).join("")}</select></label>`;
    $("adCnt").textContent = `${c.sv + c.sat} pasurams · ${c.vz} vazhi`;
  }

  function addedRow(g, kind, A, mvh) {
    const k = `ag:${kind}:${g.sec}`;
    const dualOf = p => kind === "sat" ? satDual(p, A) : p.dual;
    const parts = addParts(g.ps), nTm = parts.reduce((a, q) => a + q.tms.filter(t => t.pk).length, 0), nP = parts.filter(q => q.pathu).length;
    const line = p => `<div class="ad-al">${kind === "sat" ? `<label class="ad-dl"><input type="checkbox" data-dual="${p.g}" ${dualOf(p) ? "checked" : ""} aria-label="Recite twice">**</label>` : ""}` +
      `<div class="fl"><i>${p.n}.</i> ${dualOf(p) ? "** " : ""}${esc(words(p.lines[0], 6))} … <span class="mt">(${p.g})</span></div>` +
      `<button type="button" class="ad-rm" data-rm="${kind}:${p.g}" aria-label="Remove ${p.g}">✕</button></div>`;
    const list = parts.map(q => (q.pathu ? `<div class="ad-ah">${esc(q.pathu)}</div>` : "") +
      q.tms.map(t => (tmHead(t) ? `<div class="ad-ah2">${esc(tmHead(t))}</div>` : "") + t.ps.map(line).join("")).join("")).join("");
    const meta = [`${g.ps.length} pasuram${g.ps.length > 1 ? "s" : ""}`, nP ? `${nP} pathu${nP > 1 ? "s" : ""}` : "", nTm ? `${nTm} thirumozhi${nTm > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ");
    const fullTxt = parts.map(q => (q.pathu ? `<div class="ad-ah">${esc(q.pathu)}</div>` : "") +
      q.tms.map(t => (tmHead(t) ? `<div class="ad-ah2">${esc(tmHead(t))}</div>` : "") + t.ps.map(p => pcard(p, dualOf(p))).join("")).join("")).join("");
    return `<div class="ad-row ad-added${isOn(k) ? "" : " ad-off"}"><label>${cb(k, g.name + " added")}<div class="bd"><div class="nm">${esc(g.name)}<span class="ad-tag">Added</span></div><div class="mt">${meta}</div></div></label>${mvh}` +
           `<div class="ad-ps">${list}</div>${full("Show full text", fullTxt)}</div>`;
  }
  function addBox(kind, n, help) {
    const id = kind === "seva" ? "adAddSeva" : "adAddSat";
    return `<div class="ad-addbox"><label for="${id}"><b>${kind === "seva" ? "Add pasurams to the recital" : "Add pasurams to the sattrumurai"}</b></label>
      <div class="ad-addrow"><input id="${id}" type="text" inputmode="numeric" autocomplete="off" placeholder="e.g. 474, 502-503"><button type="button" class="ad-go" data-add="${kind}">Add</button></div>
      <div class="mt">${help}</div>${MSG[kind] ? `<div class="ad-msg">${esc(MSG[kind])}</div>` : ""}
      ${n ? `<button type="button" class="ad-clear" data-clear="${kind}">Clear all added (${n})</button>` : ""}</div>`;
  }

  function body() {
    let h = "";
    const A = getAdd();
    // Seva kalam — pothu thaniyan, then each unit (its thaniyan just before it), in the reader's order
    const units = sevaUnits(J);
    h += `<section class="ad-sec"><h3>Seva kalam<small>Thirumozhis can be reordered within their pathu</small></h3>`;
    const g0 = J.seva[0];
    h += row("gth", "Pothu thaniyans", `<div class="nm">Pothu thaniyans</div><div class="mt">${esc(g0.groups.map(g => g.head).filter(Boolean).join(" · "))}</div>`, "ad-th",
             full("Show thaniyans", thHtml(g0.groups)));
    let lastSig = "";
    const ds = daySecs(J), sameOf = {};
    units.forEach((u, ui) => {
      if (u.thOf) {                                     // a prabandham's thaniyan — not repeated when it is the same as the one just before
        const x = u.thOf, sig = thSig(u.th), same = sig && sig === lastSig;
        sameOf[x.sec] = same;
        if (!same) {
          const t0 = u.th.groups[0] || { lines: [] };
          h += row("t:" + x.sec, x.name + " thaniyan", `<div class="nm">${esc(x.name)} — Thaniyan</div>${t0.by ? `<div class="mt">${esc(t0.by)}</div>` : ""}<div class="fl">${esc(words(t0.lines[0], 7))} …</div>`, "ad-th",
                   full("Show thaniyan", thHtml(u.th.groups)));
        }
        lastSig = sig; return;
      }
      if (u.add) { h += addedRow(u.add, "seva", A, ""); if (!ds.has(u.add.sec)) lastSig = ""; return; }
      const x = u.sec, same = !!sameOf[x.sec];
      if (!u.th) lastSig = "";
      const sameNote = same ? `<div class="mt">Same thaniyan as above — not repeated</div>` : "";
      if (x.pathus) {
        const ks = x.pathus.map(q => `q:${x.sec}:${q.no}`), on = ks.filter(isOn).length;
        h += `<div class="ad-row${on ? "" : " ad-off"}"><label><input type="checkbox" data-par="${esc(ks.join("|"))}" ${on === ks.length ? "checked" : ""} ${on && on < ks.length ? 'data-mixed="1"' : ""} aria-label="${esc(x.name)}"><div class="bd"><div class="nm">${esc(x.name)}</div><div class="mt">${x.pathus.length} pathu${x.pathus.length > 1 ? "s" : ""} · ${x.n} pasurams</div>${sameNote}</div></label></div>`;
        x.pathus.forEach(q => {
          const k = `q:${x.sec}:${q.no}`;
          h += row(k, q.name, `<div class="nm">${esc(q.name)}</div><div class="mt">${q.tms.length} thirumozhis · ${q.n} pasurams</div>`, "ad-kid",
                   full("Thirumozhis — ▲ ▼ to change their order", tmList(x.sec, q.no, q.tms)));
        });
      } else {
        h += row(`p:${x.sec}`, x.name, `<div class="nm">${esc(x.name)}</div><div class="mt">${x.n > 1 ? x.n + " pasurams" : "Whole"}</div>${sameNote}`, "",
                 x.tms ? full("Thirumozhis — ▲ ▼ to change their order", tmList(x.sec, null, x.tms)) : "");
      }
    });
    h += addBox("seva", A.seva.length, `Type the pasuram numbers shown in the Naalayiram Tree, separated by commas; a dash gives a range. They are placed in Naalayiram order. Example: <b>917-926, 937</b> adds Thiruppalliyezhuchi and the first pasuram of Kanninun Siruthambu.`);
    h += `</section>`;

    // Sattrumurai — as in the Ghoshti sattrumurai, in the reader's order; Pallandu and the pothu sattrumurai close it
    const su = satUnits(J);
    h += `<section class="ad-sec"><h3>Sattrumurai<small>As in the Ghoshti sattrumurai · ▲ ▼ to reorder</small></h3>`;
    su.forEach((u, ui) => {
      const m = mv("sat", u.key, ui, su.length);
      if (u.add) { h += addedRow(u.add, "sat", A, m); return; }
      const b = u.b, i = u.i, k = "s:" + i, gone = b.ref && !isOn(b.ref), on = satOn(b, i);
      let inner = `<div class="nm">${esc(b.label)}${b.auto ? '<span class="ad-tag">Added</span>' : ""}</div>${gone ? `<div class="mt">Left out in seva kalam</div>` : ""}`;
      let after = "";
      if (b.type === "lines") after = full("Show thaniyan", plainBox(linesG(b.lines)));
      if (b.type === "madal") { inner += b.records.map(r => `<div class="fl">${r.dual ? "** " : ""}${esc(words(r.lines[0], 7))} …${r.lines.length > 1 ? ` <i>(${r.lines.length} lines)</i>` : ""}</div>`).join("");
                                after = full("Show full text", b.records.map(r => plainBox(`${r.dual ? '<span class="dm">**</span> ' : ""}${linesG(r.lines)}`)).join("")); }
      if (b.items) {
        let ps = "";
        b.items.forEach(p => {
          if (!p.optional) { ps += pl(p); return; }
          const ok = "o:" + p.g, yes = on && st().on.has(ok);
          ps += `<label class="ad-ol${yes ? "" : " no"}"><input type="checkbox" data-opt="${ok}" ${yes ? "checked" : ""} ${on ? "" : "disabled"} aria-label="Optional pasuram ${p.n}"><div><div class="mt">Optional — tick if recited</div>${pl(p)}</div></label>`;
        });
        after = `<div class="ad-ps">${ps}</div>` + full("Show full text", b.items.map(p => pcard(p, p.dual)).join(""));
      }
      h += `<div class="ad-row${on ? "" : " ad-off"}"><label>${gone ? `<input type="checkbox" disabled aria-label="${esc(b.label)}">` : cb(k, b.label)}<div class="bd">${inner}</div></label>${m}${after}</div>`;
    });
    if (J.iyal) h += row("iy", J.iyal.heading, `<div class="nm">${esc(J.iyal.heading)}</div>`, "", full("Show full text", plainBox(fixedHtml(J.iyal.lines))));
    h += row("pl", "Thiruppallandu", `<div class="nm">${esc(J.pallandu_name || "திருப்பல்லாண்டு")}</div>`, "",
             `<div class="ad-ps">${J.pallandu.map(pl).join("")}</div>` + full("Show full text", J.pallandu.map(p => pcard(p, p.dual)).join("")));
    h += row("po", J.pothu.heading, `<div class="nm">${esc(J.pothu.heading)}</div>`, "", full("Show full text", plainBox(fixedHtml(J.pothu.lines))));
    h += addBox("sat", A.sat.length, `Type the pasuram numbers to add to the sattrumurai, separated by commas. They are placed in Naalayiram order and recited twice (**); untick ** for once. Example: <b>2029</b> adds அணியார் பொழில்சூழ் before the last two of Periya Thirumozhi.`);
    h += `</section>`;

    // Vazhi thirunamam — Ghoshti order; today's star and today's Azhwars take their own place; ▲ ▼ and ⇅ for the reader's order
    const vu = vzUnits(J);
    h += `<section class="ad-sec"><h3>Vazhi Thirunamam${vu.length > 1 ? `<button type="button" class="ad-flip" data-flip="1">⇅ Change order</button>` : ""}<small>Star: ${esc(J.day.star)}</small></h3>`;
    vu.forEach((p, pi) => {
      const chosen = sel(p), many = p.opts.length > 1;
      let inner = `<div class="nm">${esc(p.name)}${p.star ? '<span class="ad-tag">Today&#39;s thirunakshatram</span>' : ""}${p.auth ? '<span class="ad-tag au">Today&#39;s prabandham</span>' : ""}</div>`;
      inner += many ? `<div class="mt">${p.opts.length} vazhis — tick the ones to recite</div>` : `<div class="fl">${esc(words(p.opts[0].lines[0], 7))} …</div>`;
      let after = "";
      if (many) after += `<div class="ad-seg" role="group" aria-label="${esc(p.name)} — vazhis">${p.opts.map((o, i) =>
        `<label><input type="checkbox" data-aid="${p.aid}" data-vid="${o.id}" ${chosen.has(o.id) ? "checked" : ""}><span>${esc(words(o.lines[0], 4))} …<small>${i === 0 ? "Main vazhi" : "Vazhi " + (i + 1)}${o.by ? " · " + esc(o.by) : ""}</small></span></label>`).join("")}</div>`;
      p.opts.filter(o => chosen.has(o.id)).forEach(o => {
        after += full(`${many ? esc(words(o.lines[0], 2)) + " — " : ""}Show full vazhi (${o.lines.length} lines)`, plainBox(`${o.by ? `<div class="by c">${esc(o.by)}</div>` : ""}${linesG(o.lines)}`));
      });
      h += `<div class="ad-row${vzOn(p) ? "" : " ad-off"}"><label>${cb("v:" + p.aid, p.name)}<div class="bd">${inner}</div></label>${mv("vz", "v:" + p.aid, pi, vu.length)}${after}</div>`;
    });
    if (sect === "T" && !J.vazhi.some(p => p.star)) h += `<div class="ad-none">No Azhwar / major Acharya thirunakshatram today</div>`;
    h += `</section>`;

    if (J.mangalam && J.mangalam.length) {
      h += `<section class="ad-sec"><h3>Mangalam</h3>`;
      J.mangalam.forEach((m, i) => { h += row("mg:" + i, m.heading, `<div class="nm">${esc(m.heading)}</div><div class="mt">${m.lines.length} lines</div>`, "", full("Show full text", plainBox(fixedHtml(m.lines)))); });
      h += `</section>`;
    }
    $("adBody").innerHTML = h;
    document.querySelectorAll("#adBody [data-mixed]").forEach(x => x.indeterminate = true);
  }

  function sects() { document.querySelectorAll("[data-sect]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.sect === sect))); }
  function draw() { $("adSri").textContent = sri().join(" · "); strip(); head(); body(); sects(); $("adPrev").disabled = cur <= 1; $("adNext").disabled = cur >= days.length; $("adBar").hidden = false; }
  function redraw() {
    const y = window.scrollY, rows = [...document.querySelectorAll("#adBody .ad-row")];
    const open = rows.map((r, i) => r.querySelector("details[open]") ? i : -1).filter(i => i >= 0);
    draw(); window.scrollTo(0, y);
    const now = document.querySelectorAll("#adBody .ad-row"); open.forEach(i => { const d = now[i] && now[i].querySelector("details"); if (d) d.open = true; });
  }

  async function show(n, scroll) {
    cur = Math.min(days.length, Math.max(1, n));
    try { history.replaceState(null, "", "#day-" + cur); } catch (e) {}
    strip(); sects();
    $("adBody").innerHTML = `<div class="ad-loading">Loading…</div>`;
    const j = await load(cur).catch(() => null);
    if (!j || !j.success) { $("adBody").innerHTML = `<div class="ad-loading">This day could not be loaded. Please try again.</div>`; return; }
    J = j;
    const A = getAdd(); if (A.seva.length || A.sat.length) await fetchPas([...A.seva, ...A.sat]);
    MSG.seva = MSG.sat = "";
    draw();
    const b = document.querySelector(`.ad-dc[data-d="${cur}"]`);
    if (b && scroll !== false) b.scrollIntoView({ inline: "center", block: "nearest" });
  }

  // ── Show all: the full text of everything ticked, in the reader's order, with an index ──
  function docHtml(F, pdf) {
    const idx = [], out = [];
    let no = 0;
    const id = () => "ad-s" + (++no);
    const up = pdf ? `<a class="up" href="#ad-idx">↑ Index</a>` : "";      // in the PDF every heading leads back to the index
    const H2 = t => { const i = id(); idx.push({ i, t, sub: [] }); out.push(`<h2 id="${i}">${up}${esc(t)}</h2>`); return idx[idx.length - 1]; };
    const H3 = (top, t) => { const i = id(); top.sub.push({ i, t }); out.push(`<h3 id="${i}">${up}${esc(t)}</h3>`); };
    const blocks = bs => (bs || []).map(b => `${b.head || b.sub ? `<h4>${esc([b.sub, b.head].filter(Boolean).join(" — "))}</h4>` : ""}${b.ps.map(p => pcard(p, p.dual)).join("")}`).join("");
    const A = getAdd();
    // an added group in the same shape as the day's own recital: one heading per pathu, thirumozhi sub-headings, the pasuram boxes
    const addDoc = (top, g, dualOf) => addParts(g.ps).forEach(q => {
      H3(top, [g.name, q.pathu, "Added"].filter(Boolean).join(" — "));
      out.push(blocks(q.tms.map(t => ({ head: t.head, sub: t.sub, ps: t.ps.map(p => ({ ...p, dual: dualOf(p) })) }))));
    });

    // Seva kalam
    const sv = H2("Seva kalam");
    if (isOn("gth")) { H3(sv, "Pothu thaniyans"); out.push(thHtml(F.seva[0].groups)); }
    let lastSig = "";
    const ds = daySecs(F), recd = x => x.pathus ? x.pathus.some(q => isOn(`q:${x.sec}:${q.no}`)) : isOn(`p:${x.sec}`);
    sevaUnits(F).forEach(u => {
      if (u.thOf) {                                     // before the prabandham and the reader's additions to it
        const x = u.thOf, sig = thSig(u.th), same = sig && sig === lastSig;
        const recited = recd(x) || (A.seva.some(g => secOf(g) === x.sec) && isOn("ag:seva:" + x.sec));
        if (!same && isOn("t:" + x.sec) && recited) { H3(sv, `${x.name} — Thaniyan`); out.push(thHtml(u.th.groups)); }
        if (recited) lastSig = sig;
        return;
      }
      if (u.add) { if (!ds.has(u.add.sec)) lastSig = ""; if (isOn("ag:seva:" + u.add.sec)) addDoc(sv, u.add, p => p.dual); return; }
      const x = u.sec, recited = recd(x);
      if (!u.th && recited) lastSig = "";
      if (x.pathus) x.pathus.filter(q => isOn(`q:${x.sec}:${q.no}`)).forEach(q => { H3(sv, `${x.name} — ${q.name}`); out.push(blocks(tmBlocks(x.sec, q.no, q.text))); });
      else if (isOn(`p:${x.sec}`)) { H3(sv, x.name); out.push(blocks(tmBlocks(x.sec, null, x.text))); }
    });
    // Sattrumurai
    const sa = H2("Sattrumurai");
    satUnits(F).forEach(u => {
      if (u.add) { if (isOn("ag:sat:" + u.add.sec)) addDoc(sa, u.add, p => satDual(p, A)); return; }
      const b = u.b; if (!satOn(b, u.i)) return;
      H3(sa, b.label);
      if (b.items) out.push(b.items.filter(p => !p.optional || st().on.has("o:" + p.g)).map(p => pcard(p, p.dual)).join(""));
      if (b.type === "lines") out.push(plainBox(linesG(b.lines)));
      if (b.records) out.push(b.records.map(r => plainBox(`${r.dual ? '<span class="dm">**</span> ' : ""}${linesG(r.lines)}`)).join(""));
    });
    if (F.iyal && isOn("iy")) { H3(sa, F.iyal.heading); out.push(plainBox(fixedHtml(F.iyal.lines))); }
    if (isOn("pl")) { H3(sa, F.pallandu_name || "திருப்பல்லாண்டு"); out.push(F.pallandu.map(p => pcard(p, p.dual)).join("")); }
    if (isOn("po")) { H3(sa, F.pothu.heading); out.push(plainBox(fixedHtml(F.pothu.lines))); }
    // Vazhi thirunamam
    const vzs = vzUnits(F).filter(vzOn);
    if (vzs.length) {
      const vh = H2("Vazhi Thirunamam");
      vzs.forEach(p => { H3(vh, p.name); p.opts.filter(o => sel(p).has(o.id)).forEach(o => out.push(plainBox(`${o.by ? `<div class="by c">${esc(o.by)}</div>` : ""}${linesG(o.lines)}`))); });
    }
    // Mangalam
    const mg = (F.mangalam || []).filter((m, i) => isOn("mg:" + i));
    if (mg.length) { const mh = H2("Mangalam"); mg.forEach(m => { H3(mh, m.heading); out.push(plainBox(fixedHtml(m.lines))); }); }

    const d = F.day, x = dm(d.date);
    const index = `<nav class="idx" id="ad-idx" aria-label="Index"><b>Index</b><ol>${idx.map(e => `<li><a href="#${e.i}">${esc(e.t)}</a>${e.sub.length ? `<ol>${e.sub.map(s => `<li><a href="#${s.i}">${esc(s.t)}</a></li>`).join("")}</ol>` : ""}</li>`).join("")}</ol></nav>`;
    return `<div class="sri">${sri().map(esc).join("<br>")}</div><h1>Thiru Adhyayana Utsavam ${YEAR}<br>${label(d)}</h1>
      <div class="dl">${esc(d.weekday)}, ${x.d} ${x.mon} ${x.y} · ${esc(d.tamil_date)} · Star: ${esc(d.star)} · ${SECT_NAME[sect]}${d.notes.length ? "<br>" + d.notes.map(esc).join(" · ") : ""}</div>
      ${index}${out.join("")}`;
  }
  let FS = 15;                                          // text size of Show all (A+ / A−), used for the PDF too
  try { FS = Math.min(20, Math.max(12, Number(localStorage.getItem("adh-fs")) || 15)); } catch (e) {}
  const setFS = n => { FS = Math.min(20, Math.max(12, n)); $("adDoc").style.setProperty("--af", FS + "px"); try { localStorage.setItem("adh-fs", FS); } catch (e) {} };
  let ALL = null;                                       // the full-text data of the open Show all
  async function showAll() {
    $("adAllView").hidden = false; document.body.style.overflow = "hidden";
    setFS(FS);
    $("adDoc").innerHTML = `<div class="ad-loading">Preparing the full text…</div>`;
    $("adPdf").textContent = "Download PDF"; $("adPdf").disabled = true; $("adPdfMsg").textContent = "";
    const F = await load(cur, true).catch(() => null);
    if (!F || !F.success) { $("adDoc").innerHTML = `<div class="ad-loading">The full text could not be loaded. Please try again.</div>`; return; }
    ALL = F;
    $("adDoc").innerHTML = docHtml(F);
    $("adAllView").scrollTop = 0;
    $("adPdf").disabled = false;
  }
  // PDF: the same text, made into a PDF by the worker (Cloudflare), with the watermark and page footer
  async function makePdf() {
    if (!ALL) return;
    const d = ALL.day, btn = $("adPdf"), msg = $("adPdfMsg");
    btn.disabled = true; btn.textContent = "Preparing PDF…"; msg.textContent = "This can take up to a minute for a long day.";
    const file = `Adhyayana-${YEAR}-${label(d).replace(/[^A-Za-z0-9]+/g, "-")}-${SECT_NAME[sect].replace(/\s+/g, "-")}.pdf`;
    try {
      const r = await fetch(API + "-pdf", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ html: docHtml(ALL, true), fs: FS, script: sc, title: `${label(d)} · ${dm(d.date).d} ${dm(d.date).mon} ${YEAR}`, file }) });
      if (!r.ok || !(r.headers.get("Content-Type") || "").includes("pdf")) {
        const j = await r.json().catch(() => ({})); throw new Error(j.error || "The PDF could not be made.");
      }
      const blob = await r.blob(), u = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = u; a.download = file; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 60000);
      msg.textContent = "PDF ready — check your downloads.";
    } catch (e) { msg.textContent = e.message || "The PDF could not be made. Please try again."; }
    btn.disabled = false; btn.textContent = "Download PDF";
  }
  document.getElementById("adAllView").addEventListener("click", e => {
    const a = e.target.closest(".idx a"); if (!a) return;
    e.preventDefault(); const t = document.getElementById(a.getAttribute("href").slice(1)); if (t) t.scrollIntoView({ block: "start" });
  });

  // ── events ──
  $("adDays").addEventListener("click", e => { const b = e.target.closest(".ad-dc"); if (b) show(+b.dataset.d); });
  $("adPrev").addEventListener("click", () => show(cur - 1));
  $("adNext").addEventListener("click", () => show(cur + 1));
  document.querySelector(".ad-sects").addEventListener("click", e => { const b = e.target.closest("[data-sect]"); if (b && b.dataset.sect !== sect) { sect = b.dataset.sect; show(cur, false); } });
  $("adBody").addEventListener("change", e => {
    const s = st(), t = e.target;
    if (t.id === "adAddSeva" || t.id === "adAddSat") return;
    if (t.dataset.dual) {
      const a = getAdd(), g = +t.dataset.dual, p = pas(g), def = p ? p.sd !== false : true;
      a.once = a.once.filter(x => x !== g); a.twice = a.twice.filter(x => x !== g);
      if (t.checked !== def) (t.checked ? a.twice : a.once).push(g);
      setAdd(a);
    }
    else if (t.dataset.opt) t.checked ? s.on.add(t.dataset.opt) : s.on.delete(t.dataset.opt);
    else if (t.dataset.vid) { const p = J.vazhi.find(x => String(x.aid) === t.dataset.aid); const set = sel(p), id = +t.dataset.vid; t.checked ? set.add(id) : set.delete(id); if (set.size) s.off.delete("v:" + p.aid); }
    else if (t.dataset.par) t.dataset.par.split("|").forEach(k => t.checked ? s.off.delete(k) : s.off.add(k));
    else if (t.dataset.k) t.checked ? s.off.delete(t.dataset.k) : s.off.add(t.dataset.k);
    redraw();
  });
  $("adBody").addEventListener("click", e => {
    const add = e.target.closest("[data-add]"), rm = e.target.closest("[data-rm]"), clr = e.target.closest("[data-clear]");
    const m = e.target.closest("[data-mv]"), flip = e.target.closest("[data-flip]");
    if (add) addNums(add.dataset.add);
    if (rm) { const [kind, g] = rm.dataset.rm.split(":"); const a = getAdd(); a[kind] = a[kind].filter(x => x !== +g); setAdd(a); MSG[kind] = ""; redraw(); }
    if (clr) { const a = getAdd(); a[clr.dataset.clear] = []; setAdd(a); MSG[clr.dataset.clear] = ""; redraw(); }
    if (m) {
      const [list, key, dir] = m.dataset.mv.split("|");
      let keys;
      if (list.startsWith("tm:")) {                     // a thirumozhi within its pathu / prabandham
        const [, sec, no] = list.split(":"), x = J.seva.find(y => y.kind === "sec" && String(y.sec) === sec);
        const tms = no === "0" ? (x && x.tms) || [] : ((x && x.pathus || []).find(q => String(q.no) === no) || {}).tms || [];
        keys = tmOrder(+sec, no === "0" ? null : +no, tms).map(t => t.id);
      } else keys = list === "sat" ? satUnits(J).map(u => u.key) : vzUnits(J).map(p => "v:" + p.aid);
      const i = keys.indexOf(key), j = i + Number(dir);
      if (i >= 0 && j >= 0 && j < keys.length) { [keys[i], keys[j]] = [keys[j], keys[i]]; st().ord[list] = keys; redraw(); }
    }
    if (flip) { st().ord.vz = vzUnits(J).map(p => "v:" + p.aid).reverse(); redraw(); }
  });
  $("adBody").addEventListener("keydown", e => {
    if (e.key === "Enter" && (e.target.id === "adAddSeva" || e.target.id === "adAddSat")) { e.preventDefault(); addNums(e.target.id === "adAddSeva" ? "seva" : "sat"); }
  });
  $("adHead").addEventListener("change", e => { if (e.target.id === "adScript") { sc = e.target.value; show(cur, false); } });
  $("adReset").addEventListener("click", () => { delete ST[cur + sect]; redraw(); });
  $("adAll").addEventListener("click", showAll);
  $("adBack").addEventListener("click", () => { $("adAllView").hidden = true; document.body.style.overflow = ""; });
  $("adPdf").addEventListener("click", makePdf);
  // floating buttons — Show all: index, top, a screen up / down, text size; the selection page: top
  const AV = () => $("adAllView");
  $("adFloat").addEventListener("click", e => {
    const b = e.target.closest("[data-f]"); if (!b) return;
    const v = AV(), f = b.dataset.f;
    if (f === "idx") { const t = document.getElementById("ad-idx"); if (t) t.scrollIntoView({ behavior: "smooth", block: "start" }); }
    if (f === "top") v.scrollTo({ top: 0, behavior: "smooth" });
    if (f === "up") v.scrollBy({ top: -v.clientHeight * 0.8, behavior: "smooth" });
    if (f === "dn") v.scrollBy({ top: v.clientHeight * 0.8, behavior: "smooth" });
    if (f === "a+") setFS(FS + 1);
    if (f === "a-") setFS(FS - 1);
  });
  $("adTop").addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
  window.addEventListener("scroll", () => { $("adTop").hidden = window.scrollY < 600; }, { passive: true });
  window.addEventListener("hashchange", () => { const m = /^#day-(\d+)$/.exec(location.hash); if (m && +m[1] !== cur) show(+m[1]); });

  // ── start ──
  fetch(`${API}?year=${YEAR}`).then(r => r.json()).then(j => {
    days = (j && j.days) || [];
    if (!days.length) { $("adBody").innerHTML = `<div class="ad-loading">The utsavam days are not available yet.</div>`; return; }
    const m = /^#day-(\d+)$/.exec(location.hash);
    show(m ? +m[1] : (TODAY() || 1));
  }).catch(() => { $("adBody").innerHTML = `<div class="ad-loading">Please check your connection and try again.</div>`; });
})();
