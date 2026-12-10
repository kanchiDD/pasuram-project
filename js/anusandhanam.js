// ═══════════════════════════════════════════════════════════
//  anusandhanam.js  —  the Thirunatchathra / Margazhi anusandhanam page.
//  Opened from today's notice on the home page:
//     anusandhanam.html            Thirunatchathra anusandhanam
//     anusandhanam.html?mode=mar   Margazhi: Thiruppalliyezhuchi + Thiruppavai (before 12 noon)
//  The reader ticks / unticks, picks முழு / இரட்டை பாசுரம் / முன்னடி பின்னடி, reorders with ▲ ▼ (⇅ flips the
//  vazhi list), then Click to Recite ▶ opens the full text on recital.html?anu=1 — built by the recital
//  worker from this list, nothing saved. Rules: anuRules.js (shared with the notice scroll).
//  Test: &date=YYYY-MM-DD shows that day.
// ═══════════════════════════════════════════════════════════
(function () {
  const NOTICE_API = "https://cdnaalayiram-api.kanchitrust.workers.dev/api/notice-today";
  const SC         = ANU.SC();                       // the reader's script ("Read in"); "" = Tamil
  const RW         = SC ? "https://recitalworkeri18n.kanchitrust.workers.dev" : "https://recitalworker.kanchitrust.workers.dev";
  const SCQ        = SC ? "&script=" + SC : "";
  const L          = ANU.L;
  const LEN = [["full", "முழு", "Full"], ["rettai", "இரட்டை பாசுரம்", "Shorter"], ["mp", "முன்னடி பின்னடி", "Shortest"]];
  const SEG_LIN = { T: ["MT", "VMM"], V: ["AA", "PM"], VM: ["AM"] };
  const SECTS_4000 = [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,26];
  // Vadakalai / Vadakalai Madam: after the 2nd thousand comes Thiruvaimozhi (4th thousand), then the 3rd thousand
  const SECTS_4000_V = [1,2,3,4,5,6,7,8,9,10,11,12,13,26,14,15,16,17,18,19,20,21,22,23,24];
  const app = document.getElementById("anApp");
  const qs  = new URLSearchParams(location.search);
  const MAR = qs.get("mode") === "mar";
  const S = { seg: "T", j: null, seva: [], vz: [], th: {} };

  const esc = s => String(s ?? "").replace(/ஶ்ரீ/g, "ஸ்ரீ").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function seg() {
    let s = "T", sub = "";
    try { s = localStorage.getItem("sect") || "T"; sub = localStorage.getItem("subsect") || ""; } catch (e) {}
    return s === "V" ? (sub === "madam" ? "VM" : "V") : "T";
  }
  const morning = () => new Date().getHours() < 12;
  // A vazhi / naalpattu often opens with "(… அருளிச் செய்தது)". That line is shown as who composed it,
  // and the first verse line is shown below, so the reader knows which vazhi it is.
  const lineTx = l => String(l && l.line_text != null ? l.line_text : (l || "")).trim();
  const isBy = s => /^\(.*\)$/.test(s);
  const firstLine = it => (it.lines || []).map(lineTx).filter(Boolean).find(s => !isBy(s)) || "";
  const byLine = it => { const s = lineTx((it.lines || [])[0]); return isBy(s) ? s.slice(1, -1).trim() : ""; };

  async function avTab(lin) {
    const sect = S.seg === "T" ? "T" : "V";
    const r = await fetch(`${RW}/recital/acharya-vazhi?sect=${sect}${lin ? "&lineage=" + lin : ""}&full=1${SCQ}`).then(x => x.json());
    return Array.isArray(r.acharyas) ? r.acharyas : [];
  }

  async function load() {
    S.seg = seg();
    const d = qs.get("date");
    try {
      S.j = await fetch(NOTICE_API + "?sect=" + S.seg + (d ? "&date=" + encodeURIComponent(d) : "") + SCQ).then(r => r.json());
    } catch (e) { S.j = null; }
    const j = S.j;
    if (!j || !j.panchangam) { app.innerHTML = `<div class="an-loading">Today's details are not available. Please try again later.</div>`; return; }
    const P = MAR ? ANU.marPlan(j, S.seg) : ANU.plan(j, S.seg, morning());
    S.P = P;

    // thaniyans / vazhis of everyone this page may need: main list + the sect's lineage tabs
    const lins = ["", ...SEG_LIN[S.seg].filter(l => (j.people || []).some(p => p.lineage === l))];
    const tabs = await Promise.all(lins.map(avTab).map(p => p.catch(() => [])));
    const byId = {};
    tabs.flat().forEach(a => { byId[a.acharya_id] = byId[a.acharya_id] || a; });
    let adivan = null;
    if (P.vz.some(v => v.adivan)) { try { adivan = (await fetch(`${RW}/recital/acharya-vazhi?adivan=1${SCQ}`).then(r => r.json())).item; } catch (e) {} }

    // seva rows
    S.seva = P.seva.map(it => ({ ...it, on: !!it.def, len: "full" }));
    const ath = S.seva.find(it => it.kind === "ath");
    if (ath) {
      ath.th = [];
      ath.people.forEach(id => (byId[id]?.items || []).filter(x => x.kind === "th").forEach(x => ath.th.push(x.id)));
      ath.names = ath.people.map(id => (j.people || []).find(p => p.acharya_id === id)).filter(Boolean).map(p => ANU.nm(p.name));
      if (!ath.th.length) S.seva = S.seva.filter(it => it !== ath);
    }

    // vazhi rows: one per verse, in the suggested order
    S.vz = [];
    for (const v of P.vz) {
      if (v.adivan) {
        if (adivan) S.vz.push({ kind: "vz", id: adivan.id, name: v.name, label: "வாழித்திருநாமம்", first: firstLine(adivan), by: byLine(adivan), on: true });
        continue;
      }
      const a = byId[v.acharya_id];
      if (!a) continue;
      const name = v.name || ANU.nm(a.name);
      const vzs = (a.items || []).filter(x => x.kind === "vz");
      vzs.forEach((x, i) => S.vz.push({ kind: "vz", id: x.id, name, label: "வாழித்திருநாமம்" + (vzs.length > 1 ? " " + (i + 1) : ""),
                                        first: firstLine(x), by: byLine(x), on: v.first ? i === 0 : true }));
      if (v.np) {
        const nps = (a.items || []).filter(x => x.kind === "np");
        nps.forEach((x, i) => S.vz.push({ kind: "np", id: x.id, name, label: "நாள்பாட்டு" + (nps.length > 1 ? " " + (i + 1) : ""),
                                          first: firstLine(x), by: byLine(x), on: true }));
      }
    }
    draw();
  }

  // ── drawing ──
  function lenSeg(it, i) {
    if (it.kind !== "sec") return "";
    const opts = LEN.filter(([v]) => (v !== "mp" || ANU.MP.has(it.sec)) && (v !== "rettai" || !ANU.NO_RETTAI.has(it.sec)));
    if (opts.length < 2) return "";
    return `<div class="an-seg">${opts.map(([v, t, e]) =>
      `<button type="button" class="${it.len === v ? "on" : ""}" data-len="${i}" data-v="${v}">${t}<small>${e}</small></button>`).join("")}</div>`;
  }
  function mv(list, i, kind) {
    const fixedTop = kind === "seva" && list[0] && list[0].fixed ? 1 : 0;
    return `<span class="an-mv"><span class="${i <= fixedTop ? "off" : ""}" data-mv="${kind}" data-i="${i}" data-d="-1">▲</span>` +
           `<span class="${i === list.length - 1 ? "off" : ""}" data-mv="${kind}" data-i="${i}" data-d="1">▼</span></span>`;
  }
  function draw() {
    const j = S.j, P = S.P;
    const head = S.seg === "T" ? L("ஸ்ரீமதே ராமாநுஜாய நம:") + "<br>" + L("ஸ்ரீமத் வரவரமுநயே நம:")
                               : L("ஸ்ரீமதே ராமாநுஜாய நம:") + "<br>" + L("ஸ்ரீமதே நிகமாந்த மஹாதேஶிகாய நம:");
    const title = MAR ? "திருப்பாவை அனுஸந்தானம்" : "திருநட்சத்திர அனுஸந்தானம்";
    const datel = `${j.tamil_month} ${j.month_day} · ${j.star}` + (MAR && j.margazhi_day ? ` · மார்கழி ${j.margazhi_day}` : "");
    const pp = j.people || [], lead = ANU.leads(pp, S.seg);
    const names = MAR ? "" : `<div class="an-names">${pp.map(p => {
        const n = esc(ANU.nm(p.name)) + (p.varsha ? ' <small style="font:700 10px Arial;color:#8e2a1a">VARSHA</small>' : "");
        return lead.includes(p) ? `<b>${n}</b>` : n; }).join("<br>")}</div>`;
    let h = `<div class="an-head"><div class="an-top">${head}</div><div class="an-title">${title}</div>
      <div class="an-date">${esc(datel)}</div>${j.anadhyayana && !MAR ? '<div class="an-ana">Anadhyayana kalam</div>' : ""}${names}</div>
      <div class="an-note">A humble suggestion, in reverence to our Purvacharyas. Tick what you will recite and set the order; the sattrumurai follows.</div>`;

    // ஸேவாகாலம்
    h += `<div class="an-card"><div class="an-card-h">ஸேவாகாலம் <small>▲ ▼ to change the order</small></div>`;
    S.seva.forEach((it, i) => {
      const meta = it.kind === "ath" ? esc(it.names.join(", "))
                 : it.kind === "th4000" ? "every prabandham's thaniyan, in order"
                 : it.own ? esc(ANU.nm(it.own)) : (it.kind === "koil" && !it.def ? "if you wish" : "");
      h += `<div class="an-row${it.fixed ? " fixed" : ""}${it.on ? "" : " off"}">
          <input type="checkbox" ${it.on ? "checked" : ""} ${it.fixed ? "disabled" : ""} data-tick="seva" data-i="${i}" aria-label="${esc(it.label)}">
          <div class="bd"><div class="nm">${esc(it.label)}</div>${meta ? `<div class="mt">${meta}</div>` : ""}${it.on ? lenSeg(it, i) : ""}</div>
          ${it.fixed ? "" : mv(S.seva, i, "seva")}</div>`;
    });
    h += `</div>`;

    // சாற்றுமுறை (follows the ticks)
    const sat = ANU.sattrumurai(S.seva.filter(it => it.on), S.seg, j, MAR);
    h += `<div class="an-card"><div class="an-card-h">சாற்றுமுறை <small>follows what is ticked</small></div>
      <ol class="an-sat">${sat.map(s => `<li>${esc(s.label)}</li>`).join("")}</ol></div>`;

    // வாழி திருநாமம்
    if (S.vz.length) {
      h += `<div class="an-card"><div class="an-card-h">வாழி திருநாமம் ${S.vz.length > 1 ? `<button type="button" class="an-flip" data-flip="1">⇅ Change order</button>` : ""}</div>`;
      S.vz.forEach((it, i) => {
        h += `<div class="an-row${it.on ? "" : " off"}"><input type="checkbox" ${it.on ? "checked" : ""} data-tick="vz" data-i="${i}" aria-label="${esc(it.name)}">
          <div class="bd"><div class="nm">${esc(it.name)}</div><div class="mt">${esc(it.label)}${it.by ? " · " + esc(it.by) : ""}</div>${it.first ? `<div class="fl">${esc(it.first)} …</div>` : ""}</div>
          ${mv(S.vz, i, "vz")}</div>`;
      });
      h += `</div>`;
    }
    h += `<details class="an-disc"><summary>Disclaimer</summary>
      <p>The Thirunatchathram details are collected from various online resources. Please refer to your Madam, Ashramam or Thirumaligai for accuracy.</p>
      <p>The Thirunatchathrams are calculated as per the Panchangam available on arulicheyal.org. Please verify with your Madam, Ashramam or Thirumaligai.</p></details>`;
    app.innerHTML = L(h);                                  // Tamil labels → the reader's script
    const n = S.seva.filter(it => it.on).length + S.vz.filter(it => it.on).length;
    document.getElementById("anCnt").textContent = `${n} chosen`;
    document.getElementById("anBar").hidden = false;
  }

  // ── events ──
  app.addEventListener("click", e => {
    const t = e.target.closest("[data-mv],[data-len],[data-flip]");
    if (!t) return;
    if (t.dataset.flip) {
      S.vz.reverse();
    } else if (t.dataset.len) {
      S.seva[Number(t.dataset.len)].len = t.dataset.v;
    } else {
      const list = t.dataset.mv === "seva" ? S.seva : S.vz, i = Number(t.dataset.i), k = i + Number(t.dataset.d);
      if (k < 0 || k >= list.length || list[k].fixed) return;
      [list[i], list[k]] = [list[k], list[i]];
    }
    draw();
  });
  app.addEventListener("change", e => {
    const t = e.target.closest("[data-tick]");
    if (!t) return;
    const list = t.dataset.tick === "seva" ? S.seva : S.vz;
    list[Number(t.dataset.i)].on = t.checked;
    draw();
  });

  document.getElementById("anGo").addEventListener("click", () => {
    const j = S.j, items = [];
    for (const it of S.seva) {
      if (!it.on || it.kind === "pothu") continue;
      if (it.kind === "th4000") (S.seg === "T" ? SECTS_4000 : SECTS_4000_V).forEach(s => items.push({ entity_type: "section_thaniyan", entity_id: s }));
      else if (it.kind === "sec") items.push({ entity_type: "section", entity_id: it.sec, is_rettai: it.len === "rettai" ? 1 : 0, item_opt: it.len === "mp" ? "mp" : null });
      else if (it.kind === "koil") items.push({ entity_type: "koil", entity_id: it.sec === "KTM" ? 1 : 2 });
      else if (it.kind === "ath") it.th.forEach(id => items.push({ entity_type: "acharya_thaniyan", entity_id: id }));
    }
    S.vz.filter(v => v.on).forEach(v => items.push({ entity_type: v.kind === "np" ? "acharya_naal" : "acharya_vazhi", entity_id: v.id }));
    const sat = ANU.sattrumurai(S.seva.filter(it => it.on), S.seg, j, MAR).map(s => s.tok).join(",");
    const list = {
      title: L(MAR ? "திருப்பாவை அனுஸந்தானம்" : "திருநட்சத்திர அனுஸந்தானம்"),
      subtitle: L(`${j.tamil_month} ${j.month_day} · ${j.star}` + (MAR && j.margazhi_day ? ` · மார்கழி ${j.margazhi_day}` : "")),
      seg: S.seg, date: j.date, items, sat
    };
    try { sessionStorage.setItem("anu_list", JSON.stringify(list)); } catch (e) {}
    location.href = "recital.html?anu=1";
  });

  { const sm = document.querySelector("#anGo small"); if (sm) sm.textContent = L(sm.textContent); }
  load().catch(e => { console.error("[anu]", e); app.innerHTML = `<div class="an-loading">Could not load. Please try again.</div>`; });
})();
