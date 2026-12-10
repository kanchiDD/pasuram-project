// ═══════════════════════════════════════════════════════════
//  adhyayana.js  —  Thiru Adhyayana Utsavam, one day at a time.
//    adhyayana.html            opens on today (or day 1 before the utsavam)
//    adhyayana.html#day-N      opens day N
//  Data: GET /api/adhyayana (cdnaalayiram-api) — the day split from D1, every text in the
//  reader's script (localStorage "script"), the tradition from localStorage "sect"/"subsect"
//  (the Tradition buttons change it for this page only).
//  The reader ticks / unticks; nothing is saved. Interface words are English only.
// ═══════════════════════════════════════════════════════════
(function () {
  const API  = "https://cdnaalayiram-api.kanchitrust.workers.dev/api/adhyayana";
  const YEAR = 2026;
  const SCRIPTS = ["te", "kn", "ml", "deva", "iast", "gu", "bn"];
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/ஶ்ரீ/g, "ஸ்ரீ").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const words = (s, n) => String(s || "").replace(/‌/g, "").split(/\s+/).filter(Boolean).slice(0, n).join(" ");

  function script() { try { const s = (localStorage.getItem("script") || "ta").toLowerCase(); return SCRIPTS.includes(s) ? s : ""; } catch (e) { return ""; } }
  function siteSect() {
    let s = "T", sub = "";
    try { s = localStorage.getItem("sect") || "T"; sub = localStorage.getItem("subsect") || ""; } catch (e) {}
    return s === "V" ? (sub === "madam" ? "VM" : "V") : "T";
  }

  let days = [], cur = 0, sect = siteSect(), sc = script(), J = null;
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
  const ST = {};                                        // per day + tradition: { off:Set, on:Set, sel:{aid:Set} }
  const st = () => { const k = cur + sect; return ST[k] || (ST[k] = { off: new Set(), on: new Set(), sel: {} }); };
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
    try { const a = JSON.parse(localStorage.getItem(addKey()) || "null"); if (a && Array.isArray(a.seva)) return { seva: a.seva, sat: a.sat || [], once: a.once || [] }; } catch (e) {}
    return { seva: [], sat: [], once: [] };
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
  // [{ sec, name, pos, ps }] — added pasurams grouped by prabandham, in Naalayiram order
  function addGroups(list) {
    const out = [];
    list.map(pas).filter(Boolean).sort((a, b) => pos(a.g) - pos(b.g)).forEach(p => {
      const last = out[out.length - 1];
      if (last && last.sec === p.sec) last.ps.push(p); else out.push({ sec: p.sec, name: p.name, pos: pos(p.g), ps: [p] });
    });
    return out;
  }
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

  const label = d => d.phase === "IY" ? "Iyarpa Sattrumurai" : `${d.phase === "PP" ? "Pagal Pathu" : "Rapathu"} · Day ${d.phase === "PP" ? d.n : d.n - 10}`;
  const phaseName = p => p === "PP" ? "Pagal Pathu" : p === "RP" ? "Rapathu" : "Iyarpa";
  const dm = iso => { const [y, m, dd] = iso.split("-").map(Number); return { d: dd, mon: ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m - 1], y }; };
  const todayIso = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; };
  const TODAY = () => (days.find(d => d.p_date === todayIso()) || {}).day_no || 0;

  // ── data ──
  async function load(n, full) {
    const key = `${n}|${sect}|${sc}|${full ? 1 : 0}`;
    if (!cache[key]) cache[key] = fetch(`${API}?year=${YEAR}&day=${n}&sect=${sect}${sc ? "&script=" + sc : ""}${full ? "&full=1" : ""}`)
      .then(r => r.json()).then(j => { if (!j || !j.success) delete cache[key]; return j; }, e => { delete cache[key]; throw e; });
    return cache[key];
  }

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
  // ** before a pasuram = recited twice (as in the recital pages)
  const pl = p => `<div class="fl"><i>${p.n ?? ""}.</i> ${p.dual ? "** " : ""}${esc(words(p.lines[0], 7))} …</div>`;
  const full = (title, html) => `<details class="ad-more"><summary>${title}</summary><div class="txt">${html}</div></details>`;
  const lines = ls => (ls || []).map(esc).join("<br>");
  const groupsHtml = gs => gs.map(g => `${g.head ? `<div class="gh">${esc(g.head)}</div>` : ""}${g.by ? `<div class="by">${esc(g.by)}</div>` : ""}<div>${lines(g.lines)}</div>`).join("");
  const row = (k, lab, inner, cls = "", after = "") => `<div class="ad-row ${cls}${isOn(k) ? "" : " ad-off"}"><label>${cb(k, lab)}<div class="bd">${inner}</div></label>${after}</div>`;

  function counts() {
    let sv = 0;
    J.seva.filter(x => x.kind === "sec").forEach(p => {
      if (p.pathus) p.pathus.forEach(q => { if (isOn(`q:${p.sec}:${q.no}`)) sv += q.n; });
      else if (isOn(`p:${p.sec}`)) sv += p.n;
    });
    let sat = 0;
    J.sat.forEach((b, i) => { if (!satOn(b, i)) return; if (b.items) sat += b.items.filter(p => !p.optional || st().on.has("o:" + p.g)).length; if (b.records) sat += b.records.length; });
    if (isOn("pl")) sat += J.pallandu.length;
    const A = getAdd();
    addGroups(A.seva).forEach(g => { if (isOn("ag:seva:" + g.sec)) sv += g.ps.length; });
    addGroups(A.sat).forEach(g => { if (isOn("ag:sat:" + g.sec)) sat += g.ps.length; });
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

  function addedRow(g, kind, A) {
    const k = `ag:${kind}:${g.sec}`;
    const list = g.ps.map(p => {
      const dual = kind === "sat" ? !A.once.includes(p.g) : p.dual;
      return `<div class="ad-al">${kind === "sat" ? `<label class="ad-dl"><input type="checkbox" data-dual="${p.g}" ${dual ? "checked" : ""} aria-label="Recite twice">**</label>` : ""}` +
             `<div class="fl"><i>${p.n}.</i> ${dual ? "** " : ""}${esc(words(p.lines[0], 6))} … <span class="mt">(${p.g})</span></div>` +
             `<button type="button" class="ad-rm" data-rm="${kind}:${p.g}" aria-label="Remove ${p.g}">✕</button></div>`;
    }).join("");
    return `<div class="ad-row ad-added${isOn(k) ? "" : " ad-off"}"><label>${cb(k, g.name + " added")}<div class="bd"><div class="nm">${esc(g.name)}<span class="ad-tag">Added</span></div><div class="mt">${g.ps.length} pasuram${g.ps.length > 1 ? "s" : ""}</div></div></label>` +
           `<div class="ad-ps">${list}</div>${full("Show full text", g.ps.map(p => `<b>${p.n}.</b> ${(kind === "sat" ? !A.once.includes(p.g) : p.dual) ? "** " : ""}${lines(p.lines)}`).join("<br><br>"))}</div>`;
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
    // Seva kalam — pothu thaniyan once, then each prabandham's own thaniyan just before it
    const secs = J.seva.filter(x => x.kind === "sec");
    h += `<section class="ad-sec"><h3>Seva kalam<small>${secs.length} prabandham${secs.length > 1 ? "s" : ""}</small></h3>`;
    const A = getAdd(), addS = addGroups(A.seva), addT = addGroups(A.sat);
    let ai = 0;
    const flushS = P => { while (ai < addS.length && addS[ai].pos < P) h += addedRow(addS[ai++], "seva", A); };
    J.seva.forEach((x, xi) => {
      if (x.kind === "th") { const nx = J.seva[xi + 1]; if (nx && nx.g) flushS(pos(nx.g)); }
      if (x.kind === "sec" && x.g) flushS(pos(x.g));
      if (x.kind === "gth") {
        h += row("gth", "Pothu thaniyans", `<div class="nm">Pothu thaniyans</div><div class="mt">${esc(x.groups.map(g => g.head).filter(Boolean).join(" · "))}</div>`, "ad-th",
                 full("Show thaniyans", groupsHtml(x.groups)));
      } else if (x.kind === "th") {
        if (x.same) return;
        const g0 = x.groups[0] || { lines: [] };
        h += row("t:" + x.sec, x.name + " thaniyan", `<div class="nm">${esc(x.name)} — Thaniyan</div>${g0.by ? `<div class="mt">${esc(g0.by)}</div>` : ""}<div class="fl">${esc(words(g0.lines[0], 7))} …</div>`, "ad-th",
                 full("Show thaniyan", groupsHtml(x.groups)));
      } else {
        const prevTh = J.seva[J.seva.indexOf(x) - 1];
        const same = prevTh && prevTh.kind === "th" && prevTh.same ? `<div class="mt">Same thaniyan as above — not repeated</div>` : "";
        if (x.pathus) {
          const ks = x.pathus.map(q => `q:${x.sec}:${q.no}`), on = ks.filter(isOn).length;
          h += `<div class="ad-row${on ? "" : " ad-off"}"><label><input type="checkbox" data-par="${esc(ks.join("|"))}" ${on === ks.length ? "checked" : ""} ${on && on < ks.length ? 'data-mixed="1"' : ""} aria-label="${esc(x.name)}"><div class="bd"><div class="nm">${esc(x.name)}</div><div class="mt">${x.pathus.length} pathu${x.pathus.length > 1 ? "s" : ""} · ${x.n} pasurams</div>${same}</div></label></div>`;
          x.pathus.forEach(q => {
            const k = `q:${x.sec}:${q.no}`;
            h += row(k, q.name, `<div class="nm">${esc(q.name)}</div><div class="mt">${q.tms.length} thirumozhis · ${q.n} pasurams</div>`, "ad-kid",
                     full("Show thirumozhis", `<ol>${q.tms.map(t => `<li>${esc(t.head || t.name)} (${t.n})</li>`).join("")}</ol>`));
          });
        } else {
          h += row(`p:${x.sec}`, x.name, `<div class="nm">${esc(x.name)}</div><div class="mt">${x.n > 1 ? x.n + " pasurams" : "Whole"}</div>${same}`);
        }
      }
    });
    flushS(Infinity);
    h += addBox("seva", A.seva.length, `Type the pasuram numbers shown in the Naalayiram Tree, separated by commas; a dash gives a range. They are placed in Naalayiram order. Example: <b>917-926, 937</b> adds Thiruppalliyezhuchi and the first pasuram of Kanninun Siruthambu.`);
    h += `</section>`;

    // Sattrumurai — as in the Ghoshti sattrumurai
    h += `<section class="ad-sec"><h3>Sattrumurai<small>As in the Ghoshti sattrumurai</small></h3>`;
    let ti = 0, lastP = 0;
    const flushT = P => { while (ti < addT.length && addT[ti].pos < P) h += addedRow(addT[ti++], "sat", A); };
    J.sat.forEach((b, i) => {
      const P = b.items && b.items.length ? pos(b.items[0].g) : lastP; flushT(P); lastP = P;
      const k = "s:" + i, gone = b.ref && !isOn(b.ref), on = satOn(b, i);
      let inner = `<div class="nm">${esc(b.label)}</div>${gone ? `<div class="mt">Left out in seva kalam</div>` : ""}`;
      let after = "";
      if (b.type === "lines") after = full("Show thaniyan", lines(b.lines));
      if (b.type === "madal") inner += b.records.map(r => `<div class="fl">${r.dual ? "** " : ""}${esc(words(r.lines[0], 7))} …${r.lines.length > 1 ? ` <i>(${r.lines.length} lines)</i>` : ""}</div>`).join(""),
                              after = full("Show full text", b.records.map(r => lines(r.lines)).join("<br><br>"));
      if (b.items) {
        let ps = "";
        b.items.forEach(p => {
          if (!p.optional) { ps += pl(p); return; }
          const ok = "o:" + p.g, yes = on && st().on.has(ok);
          ps += `<label class="ad-ol${yes ? "" : " no"}"><input type="checkbox" data-opt="${ok}" ${yes ? "checked" : ""} ${on ? "" : "disabled"} aria-label="Optional pasuram ${p.n}"><div><div class="mt">Optional — tick if recited</div>${pl(p)}</div></label>`;
        });
        after = `<div class="ad-ps">${ps}</div>` + full("Show full text", b.items.map(p => `<b>${p.n}.</b> ${p.dual ? "** " : ""}${lines(p.lines)}`).join("<br><br>"));
      }
      h += `<div class="ad-row${on ? "" : " ad-off"}"><label>${gone ? `<input type="checkbox" disabled aria-label="${esc(b.label)}">` : cb(k, b.label)}<div class="bd">${inner}</div></label>${after}</div>`;
    });
    flushT(Infinity);
    if (J.iyal) h += row("iy", J.iyal.heading, `<div class="nm">${esc(J.iyal.heading)}</div>`, "", full("Show full text", lines(J.iyal.lines)));
    h += row("pl", "Thiruppallandu", `<div class="nm">${esc(J.pallandu_name || "திருப்பல்லாண்டு")}</div>`, "",
             `<div class="ad-ps">${J.pallandu.map(pl).join("")}</div>` + full("Show full text", J.pallandu.map(p => `<b>${p.n}.</b> ${p.dual ? "** " : ""}${lines(p.lines)}`).join("<br><br>")));
    h += row("po", J.pothu.heading, `<div class="nm">${esc(J.pothu.heading)}</div>`, "", full("Show full text", lines(J.pothu.lines)));
    h += addBox("sat", A.sat.length, `Type the pasuram numbers to add to the sattrumurai, separated by commas. They are placed in Naalayiram order and recited twice (**); untick ** for once. Example: <b>2029</b> adds அணியார் பொழில்சூழ் before the last two of Periya Thirumozhi.`);
    h += `</section>`;

    // Vazhi thirunamam — Ghoshti order; today's star and today's Azhwars take their own place
    h += `<section class="ad-sec"><h3>Vazhi Thirunamam<small>Star: ${esc(J.day.star)}</small></h3>`;
    J.vazhi.forEach(p => {
      const chosen = sel(p), many = p.opts.length > 1;
      let inner = `<div class="nm">${esc(p.name)}${p.star ? '<span class="ad-tag">Today&#39;s thirunakshatram</span>' : ""}${p.auth ? '<span class="ad-tag au">Today&#39;s prabandham</span>' : ""}</div>`;
      inner += many ? `<div class="mt">${p.opts.length} vazhis — tick the ones to recite</div>` : `<div class="fl">${esc(words(p.opts[0].lines[0], 7))} …</div>`;
      let after = "";
      if (many) after += `<div class="ad-seg" role="group" aria-label="${esc(p.name)} — vazhis">${p.opts.map((o, i) =>
        `<label><input type="checkbox" data-aid="${p.aid}" data-vid="${o.id}" ${chosen.has(o.id) ? "checked" : ""}><span>${esc(words(o.lines[0], 4))} …<small>${i === 0 ? "Main vazhi" : "Vazhi " + (i + 1)}${o.by ? " · " + esc(o.by) : ""}</small></span></label>`).join("")}</div>`;
      p.opts.filter(o => chosen.has(o.id)).forEach(o => {
        after += full(`${many ? esc(words(o.lines[0], 2)) + " — " : ""}Show full vazhi (${o.lines.length} lines)`, `${o.by ? `<div class="by">${esc(o.by)}</div>` : ""}${lines(o.lines)}`);
      });
      h += `<div class="ad-row${vzOn(p) ? "" : " ad-off"}"><label>${cb("v:" + p.aid, p.name)}<div class="bd">${inner}</div></label>${after}</div>`;
    });
    if (sect === "T" && !J.vazhi.some(p => p.star)) h += `<div class="ad-none">No Azhwar / major Acharya thirunakshatram today</div>`;
    h += `</section>`;

    if (J.mangalam && J.mangalam.length) {
      h += `<section class="ad-sec"><h3>Mangalam</h3>`;
      J.mangalam.forEach((m, i) => { h += row("mg:" + i, m.heading, `<div class="nm">${esc(m.heading)}</div><div class="mt">${m.lines.length} lines</div>`, "", full("Show full text", lines(m.lines))); });
      h += `</section>`;
    }
    $("adBody").innerHTML = h;
    document.querySelectorAll("#adBody [data-mixed]").forEach(x => x.indeterminate = true);
  }

  function sects() { document.querySelectorAll("[data-sect]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.sect === sect))); }
  function draw() { $("adSri").textContent = sri().join(" · "); strip(); head(); body(); sects(); $("adPrev").disabled = cur <= 1; $("adNext").disabled = cur >= days.length; $("adBar").hidden = false; }
  function redraw() { const y = window.scrollY, open = [...document.querySelectorAll("#adBody details[open]")].map(d => d.closest(".ad-row") && [...document.querySelectorAll("#adBody .ad-row")].indexOf(d.closest(".ad-row")));
    draw(); window.scrollTo(0, y);
    const rows = document.querySelectorAll("#adBody .ad-row"); open.forEach(i => { const d = rows[i] && rows[i].querySelector("details"); if (d) d.open = true; }); }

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


  // ── Show all: the full text of everything ticked, in recital order, with an index ──
  function docHtml(F) {
    const idx = [], out = [];
    let no = 0;
    const id = () => "ad-s" + (++no);
    const H2 = (t, sub) => { const i = id(); idx.push({ i, t, sub: [] }); out.push(`<h2 id="${i}">${esc(t)}</h2>`); return idx[idx.length - 1]; };
    const H3 = (top, t) => { const i = id(); top.sub.push({ i, t }); out.push(`<h3 id="${i}">${esc(t)}</h3>`); };
    const ps = (p, dual) => `<div class="ps"><span class="no">${p.n ?? ""}</span>${dual ? "** " : ""}${lines(p.lines)}</div>`;
    const blocks = bs => (bs || []).map(b => `${b.head || b.sub ? `<h4>${esc([b.sub, b.head].filter(Boolean).join(" — "))}</h4>` : ""}${b.ps.map(p => ps(p, p.dual)).join("")}`).join("");
    const A = getAdd(), addS = addGroups(A.seva), addT = addGroups(A.sat);
    let ai = 0, ti = 0, lastP = 0;
    const thHtml = gs => gs.map(g => `${g.head ? `<h4>${esc(g.head)}</h4>` : ""}${g.by ? `<div class="by">${esc(g.by)}</div>` : ""}<div class="ps">${lines(g.lines)}</div>`).join("");

    // Seva kalam
    const sv = H2("Seva kalam");
    const flushS = P => { while (ai < addS.length && addS[ai].pos < P) { const g = addS[ai++]; if (!isOn("ag:seva:" + g.sec)) continue; H3(sv, `${g.name} — Added`); out.push(g.ps.map(p => ps(p, p.dual)).join("")); } };
    F.seva.forEach((x, i) => {
      if (x.kind === "th") { const nx = F.seva[i + 1]; if (nx && nx.g) flushS(pos(nx.g)); }
      if (x.kind === "sec" && x.g) flushS(pos(x.g));
      if (x.kind === "gth" && isOn("gth")) { H3(sv, "Pothu thaniyans"); out.push(thHtml(x.groups)); }
      if (x.kind === "th" && !x.same && isOn("t:" + x.sec)) { H3(sv, `${x.name} — Thaniyan`); out.push(thHtml(x.groups)); }
      if (x.kind === "sec") {
        if (x.pathus) {
          const on = x.pathus.filter(q => isOn(`q:${x.sec}:${q.no}`));
          on.forEach(q => { H3(sv, `${x.name} — ${q.name}`); out.push(blocks(q.text)); });
        } else if (isOn(`p:${x.sec}`)) { H3(sv, x.name); out.push(blocks(x.text)); }
      }
    });
    flushS(Infinity);
    // Sattrumurai
    const sa = H2("Sattrumurai");
    const flushT = P => { while (ti < addT.length && addT[ti].pos < P) { const g = addT[ti++]; if (!isOn("ag:sat:" + g.sec)) continue; H3(sa, `${g.name} — Added`); out.push(g.ps.map(p => ps(p, !A.once.includes(p.g))).join("")); } };
    F.sat.forEach((b, i) => {
      const P = b.items && b.items.length ? pos(b.items[0].g) : lastP; flushT(P); lastP = P;
      if (!satOn(b, i)) return;
      H3(sa, b.label);
      if (b.items) out.push(b.items.filter(p => !p.optional || st().on.has("o:" + p.g)).map(p => ps(p, p.dual)).join(""));
      if (b.type === "lines") out.push(`<div class="ps">${lines(b.lines)}</div>`);
      if (b.records) out.push(b.records.map(r => `<div class="ps">${r.dual ? "** " : ""}${lines(r.lines)}</div>`).join(""));
    });
    flushT(Infinity);
    if (F.iyal && isOn("iy")) { H3(sa, F.iyal.heading); out.push(`<div class="ps">${lines(F.iyal.lines)}</div>`); }
    if (isOn("pl")) { H3(sa, F.pallandu_name || "திருப்பல்லாண்டு"); out.push(F.pallandu.map(p => ps(p, p.dual)).join("")); }
    if (isOn("po")) { H3(sa, F.pothu.heading); out.push(`<div class="ps">${lines(F.pothu.lines)}</div>`); }
    // Vazhi thirunamam
    const vzs = F.vazhi.filter(vzOn);
    if (vzs.length) {
      const vh = H2("Vazhi Thirunamam");
      vzs.forEach(p => {
        H3(vh, p.name);
        p.opts.filter(o => sel(p).has(o.id)).forEach(o => out.push(`${o.by ? `<div class="by">${esc(o.by)}</div>` : ""}<div class="ps">${lines(o.lines)}</div>`));
      });
    }
    // Mangalam
    const mg = (F.mangalam || []).filter((m, i) => isOn("mg:" + i));
    if (mg.length) { const mh = H2("Mangalam"); mg.forEach(m => { H3(mh, m.heading); out.push(`<div class="ps">${lines(m.lines)}</div>`); }); }

    const d = F.day, x = dm(d.date);
    const index = `<nav class="idx" aria-label="Index"><b>Index</b><ol>${idx.map(e => `<li><a href="#${e.i}">${esc(e.t)}</a>${e.sub.length ? `<ol>${e.sub.map(s => `<li><a href="#${s.i}">${esc(s.t)}</a></li>`).join("")}</ol>` : ""}</li>`).join("")}</ol></nav>`;
    return `<div class="sri">${sri().map(esc).join("<br>")}</div><h1>Thiru Adhyayana Utsavam ${YEAR}<br>${label(d)}</h1>
      <div class="dl">${esc(d.weekday)}, ${x.d} ${x.mon} ${x.y} · ${esc(d.tamil_date)} · Star: ${esc(d.star)} · ${SECT_NAME[sect]}${d.notes.length ? "<br>" + d.notes.map(esc).join(" · ") : ""}</div>
      ${index}${out.join("")}`;
  }
  async function showAll() {
    $("adAllView").hidden = false; document.body.style.overflow = "hidden";
    $("adDoc").innerHTML = `<div class="ad-loading">Preparing the full text…</div>`;
    $("adPdf").textContent = "Download PDF"; $("adPdf").disabled = false;
    const F = await load(cur, true).catch(() => null);
    if (!F || !F.success) { $("adDoc").innerHTML = `<div class="ad-loading">The full text could not be loaded. Please try again.</div>`; return; }
    $("adDoc").innerHTML = docHtml(F);
    $("adAllView").scrollTop = 0;
  }
  $("adDoc") && document.getElementById("adAllView").addEventListener("click", e => {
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
    if (t.dataset.dual) { const a = getAdd(), g = +t.dataset.dual; a.once = a.once.filter(x => x !== g); if (!t.checked) a.once.push(g); setAdd(a); }
    else if (t.id === "adAddSeva" || t.id === "adAddSat") return;
    else if (t.dataset.opt) t.checked ? s.on.add(t.dataset.opt) : s.on.delete(t.dataset.opt);
    else if (t.dataset.vid) { const p = J.vazhi.find(x => String(x.aid) === t.dataset.aid); const set = sel(p), id = +t.dataset.vid; t.checked ? set.add(id) : set.delete(id); if (set.size) s.off.delete("v:" + p.aid); }
    else if (t.dataset.par) t.dataset.par.split("|").forEach(k => t.checked ? s.off.delete(k) : s.off.add(k));
    else if (t.dataset.k) t.checked ? s.off.delete(t.dataset.k) : s.off.add(t.dataset.k);
    redraw();
  });
  $("adHead").addEventListener("change", e => { if (e.target.id === "adScript") { sc = e.target.value; show(cur, false); } });
  $("adReset").addEventListener("click", () => { delete ST[cur + sect]; redraw(); });
  $("adBody").addEventListener("click", e => {
    const add = e.target.closest("[data-add]"), rm = e.target.closest("[data-rm]"), clr = e.target.closest("[data-clear]");
    if (add) addNums(add.dataset.add);
    if (rm) { const [kind, g] = rm.dataset.rm.split(":"); const a = getAdd(); a[kind] = a[kind].filter(x => x !== +g); setAdd(a); MSG[kind] = ""; redraw(); }
    if (clr) { const a = getAdd(); a[clr.dataset.clear] = []; setAdd(a); MSG[clr.dataset.clear] = ""; redraw(); }
  });
  $("adBody").addEventListener("keydown", e => {
    if (e.key === "Enter" && (e.target.id === "adAddSeva" || e.target.id === "adAddSat")) { e.preventDefault(); addNums(e.target.id === "adAddSeva" ? "seva" : "sat"); }
  });
  $("adAll").addEventListener("click", showAll);
  $("adBack").addEventListener("click", () => { $("adAllView").hidden = true; document.body.style.overflow = ""; });
  $("adPdf").addEventListener("click", () => { $("adPdf").textContent = "PDF — next step"; $("adPdf").disabled = true; });
  window.addEventListener("hashchange", () => { const m = /^#day-(\d+)$/.exec(location.hash); if (m && +m[1] !== cur) show(+m[1]); });

  // ── start ──
  fetch(`${API}?year=${YEAR}`).then(r => r.json()).then(j => {
    days = (j && j.days) || [];
    if (!days.length) { $("adBody").innerHTML = `<div class="ad-loading">The utsavam days are not available yet.</div>`; return; }
    const m = /^#day-(\d+)$/.exec(location.hash);
    show(m ? +m[1] : (TODAY() || 1));
  }).catch(() => { $("adBody").innerHTML = `<div class="ad-loading">Please check your connection and try again.</div>`; });
})();
