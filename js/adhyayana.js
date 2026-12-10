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

  let days = [], cur = 0, sect = siteSect(), J = null;
  const cache = {};
  const ST = {};                                        // per day + tradition: { off:Set, on:Set, sel:{aid:Set} }
  const st = () => { const k = cur + sect; return ST[k] || (ST[k] = { off: new Set(), on: new Set(), sel: {} }); };
  const isOn = k => !st().off.has(k);
  const satOn = (b, i) => isOn("s:" + i) && (!b.ref || isOn(b.ref));
  const sel = p => { const s = st().sel; if (!s[p.aid]) s[p.aid] = new Set([p.opts[0].id]); return s[p.aid]; };
  const vzOn = p => isOn("v:" + p.aid) && sel(p).size > 0;

  const label = d => d.phase === "IY" ? "Iyarpa Sattrumurai" : `${d.phase === "PP" ? "Pagal Pathu" : "Rapathu"} · Day ${d.phase === "PP" ? d.n : d.n - 10}`;
  const phaseName = p => p === "PP" ? "Pagal Pathu" : p === "RP" ? "Rapathu" : "Iyarpa";
  const dm = iso => { const [y, m, dd] = iso.split("-").map(Number); return { d: dd, mon: ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m - 1], y }; };
  const todayIso = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; };
  const TODAY = () => (days.find(d => d.p_date === todayIso()) || {}).day_no || 0;

  // ── data ──
  async function load(n) {
    const sc = script(), key = `${n}|${sect}|${sc}`;
    if (!cache[key]) cache[key] = fetch(`${API}?year=${YEAR}&day=${n}&sect=${sect}${sc ? "&script=" + sc : ""}`).then(r => r.json());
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
  const pl = p => `<div class="fl"><i>${p.n ?? ""}.</i> ${esc(words(p.lines[0], 7))} …<span class="ad-x2">${p.dual ? "×2" : "once"}</span></div>`;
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
      <div class="ad-tot"><div><b>${c.sv}</b><span>Seva kalam pasurams</span></div><div><b>${c.sat}</b><span>Sattrumurai verses</span></div><div><b>${c.vz}</b><span>Vazhi thirunamams</span></div></div>`;
    $("adCnt").textContent = `${c.sv + c.sat} pasurams · ${c.vz} vazhi`;
  }

  function body() {
    let h = "";
    // Seva kalam — pothu thaniyan once, then each prabandham's own thaniyan just before it
    const secs = J.seva.filter(x => x.kind === "sec");
    h += `<section class="ad-sec"><h3>Seva kalam<small>${secs.length} prabandham${secs.length > 1 ? "s" : ""}</small></h3>`;
    J.seva.forEach(x => {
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
    h += `</section>`;

    // Sattrumurai — as in the Ghoshti sattrumurai
    h += `<section class="ad-sec"><h3>Sattrumurai<small>As in the Ghoshti sattrumurai</small></h3>`;
    J.sat.forEach((b, i) => {
      const k = "s:" + i, gone = b.ref && !isOn(b.ref), on = satOn(b, i);
      let inner = `<div class="nm">${esc(b.label)}</div>${gone ? `<div class="mt">Left out in seva kalam</div>` : ""}`;
      let after = "";
      if (b.type === "lines") after = full("Show thaniyan", lines(b.lines));
      if (b.type === "madal") inner += b.records.map(r => `<div class="fl">${esc(words(r.lines[0], 7))} …${r.lines.length > 1 ? ` <i>(${r.lines.length} lines)</i>` : ""}${r.dual ? '<span class="ad-x2">×2</span>' : ""}</div>`).join(""),
                              after = full("Show full text", b.records.map(r => lines(r.lines)).join("<br><br>"));
      if (b.items) {
        let ps = "";
        b.items.forEach(p => {
          if (!p.optional) { ps += pl(p); return; }
          const ok = "o:" + p.g, yes = on && st().on.has(ok);
          ps += `<label class="ad-ol${yes ? "" : " no"}"><input type="checkbox" data-opt="${ok}" ${yes ? "checked" : ""} ${on ? "" : "disabled"} aria-label="Optional pasuram ${p.n}"><div><div class="mt">Optional — tick if recited</div>${pl(p)}</div></label>`;
        });
        after = `<div class="ad-ps">${ps}</div>` + full("Show full text", b.items.map(p => `<b>${p.n}.</b> ${lines(p.lines)}${p.dual ? " <i>(×2)</i>" : ""}`).join("<br><br>"));
      }
      h += `<div class="ad-row${on ? "" : " ad-off"}"><label>${gone ? `<input type="checkbox" disabled aria-label="${esc(b.label)}">` : cb(k, b.label)}<div class="bd">${inner}</div></label>${after}</div>`;
    });
    if (J.iyal) h += row("iy", J.iyal.heading, `<div class="nm">${esc(J.iyal.heading)}</div>`, "", full("Show full text", lines(J.iyal.lines)));
    h += row("pl", "Thiruppallandu", `<div class="nm">${esc(J.pallandu_name || "திருப்பல்லாண்டு")}</div>`, "",
             `<div class="ad-ps">${J.pallandu.map(pl).join("")}</div>` + full("Show full text", J.pallandu.map(p => `<b>${p.n}.</b> ${lines(p.lines)}`).join("<br><br>")));
    h += row("po", J.pothu.heading, `<div class="nm">${esc(J.pothu.heading)}</div>`, "", full("Show full text", lines(J.pothu.lines)));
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
  function draw() { strip(); head(); body(); sects(); $("adPrev").disabled = cur <= 1; $("adNext").disabled = cur >= days.length; $("adBar").hidden = false; }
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
    draw();
    const b = document.querySelector(`.ad-dc[data-d="${cur}"]`);
    if (b && scroll !== false) b.scrollIntoView({ inline: "center", block: "nearest" });
  }

  // ── events ──
  $("adDays").addEventListener("click", e => { const b = e.target.closest(".ad-dc"); if (b) show(+b.dataset.d); });
  $("adPrev").addEventListener("click", () => show(cur - 1));
  $("adNext").addEventListener("click", () => show(cur + 1));
  document.querySelector(".ad-sects").addEventListener("click", e => { const b = e.target.closest("[data-sect]"); if (b && b.dataset.sect !== sect) { sect = b.dataset.sect; show(cur, false); } });
  $("adBody").addEventListener("change", e => {
    const s = st(), t = e.target;
    if (t.dataset.opt) t.checked ? s.on.add(t.dataset.opt) : s.on.delete(t.dataset.opt);
    else if (t.dataset.vid) { const p = J.vazhi.find(x => String(x.aid) === t.dataset.aid); const set = sel(p), id = +t.dataset.vid; t.checked ? set.add(id) : set.delete(id); if (set.size) s.off.delete("v:" + p.aid); }
    else if (t.dataset.par) t.dataset.par.split("|").forEach(k => t.checked ? s.off.delete(k) : s.off.add(k));
    else if (t.dataset.k) t.checked ? s.off.delete(t.dataset.k) : s.off.add(t.dataset.k);
    redraw();
  });
  $("adReset").addEventListener("click", () => { delete ST[cur + sect]; redraw(); });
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
