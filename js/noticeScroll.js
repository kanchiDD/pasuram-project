// ═══════════════════════════════════════════════════════════
//  noticeScroll.js  —  today's notice on the home page, as a rolled scroll.
//  Tap to unroll, tap again to roll back (not remembered: every visit opens rolled).
//  Data: GET /api/notice-today (cdnaalayiram-api) — the date, star, Margazhi day,
//  Anadhyayana and the people whose thirunakshatram is today, for the reader's sect.
//  One notice a day: varsha and monthly together. In Margazhi, before 12 noon on the
//  reader's clock, the Thiruppavai block comes first.
//  A suggestion in reverence to our Purvacharyas, not a ghoshti.
// ═══════════════════════════════════════════════════════════
(function () {
  const NS_API = "https://cdnaalayiram-api.kanchitrust.workers.dev/api/notice-today";
  const box = document.getElementById("noticeScroll");
  if (!box) return;

  // Works they composed: their names are shown first and larger (acharya_master ids)
  const NS_WORKS_IDS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 65, 67];   // 12 Azhwars, Desikan, Mamunigal
  const NS_DESIKAN = 65, NS_MAMUNIGAL = 67;
  const NS_LINEAGE = { MT: "முதலியாண்டான் திருமாளிகை", VMM: "வானமாமலை மடம்",
                       AA: "ஆண்டவன் ஆஶ்ரமம்", PM: "பரகால மடம்", AM: "அஹோபில மடம்" };

  // ── today's suggested anusandhanam (the rules of the Thirunatchathram prototype) ──
  const SEC = {1:"திருப்பல்லாண்டு",2:"பெரியாழ்வார் திருமொழி",3:"திருப்பாவை",4:"நாச்சியார் திருமொழி",5:"பெருமாள் திருமொழி",
    6:"திருச்சந்தவிருத்தம்",7:"திருமாலை",8:"திருப்பள்ளியெழுச்சி",9:"அமலனாதிபிரான்",10:"கண்ணிநுண்சிறுத்தாம்பு",11:"பெரிய திருமொழி",
    12:"திருக்குறுந்தாண்டகம்",13:"திருநெடுந்தாண்டகம்",14:"முதல் திருவந்தாதி",15:"இரண்டாம் திருவந்தாதி",16:"மூன்றாம் திருவந்தாதி",
    17:"நான்முகன் திருவந்தாதி",18:"திருவிருத்தம்",19:"திருவாசிரியம்",20:"பெரிய திருவந்தாதி",21:"திருவெழுகூற்றிருக்கை",22:"சிறிய திருமடல்",
    23:"பெரிய திருமடல்",24:"இராமாநுச நூற்றந்தாதி",25:"உபதேசரத்தினமாலை",26:"திருவாய்மொழி",27:"திருவாய்மொழி நூற்றந்தாதி",
    33:"அதிகாரசங்கிரகம்",38:"அடைக்கலப்பத்து",49:"ப்ரபந்தசாரம்",51:"பிள்ளையந்தாதி",
    52:"ஸ்ரீ ஆதிவண் ஶடகோப யதீந்த்ர மஹாதேஶிகன் அடைக்கலப்பத்து",53:"ஸ்ரீ லக்ஷ்மீந்ருஸிம்ஹன் அடைக்கலப்பத்து",
    KTM:"கோயில் திருமொழி",KTV:"கோயில் திருவாய்மொழி"};
  const ORDER = [1,2,3,4,5,6,7,8,9,10,11,"KTM",12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,"KTV",27,38,33,49,51,52,53];
  const DESIKA4 = [38, 33, 49, 51];
  // their own works, by acharya_master id (Amudhanar found by name); monthly: the koil for the two big ones
  const WORKS = {5:[14], 6:[15], 7:[16], 8:[6,17], 15:[10], 10:[2], 11:[4], 9:[5], 12:[7], 13:[9], 4:[18,19,20,26],
                 14:[11,12,13,21,22,23], 67:[25,27], 65:DESIKA4, AMUDHANAR:[24]};
  const MONTHLY_KOIL = {4:"KTV", 14:"KTM"};
  const BIG = new Set([11, 26]);                 // the full Periya Thirumozhi / Thiruvaimozhi: not suggested by default
  const NO_SATT = new Set([1, 3, 8, 19, 21]);   // no sattrumurai of their own
  const wkey = p => WORKS[p.acharya_id] ? p.acharya_id : (/அமுதனார்/.test(p.name || "") ? "AMUDHANAR" : null);

  function plan(j, seg, morning) {
    const pp = j.people || [], yearlyDay = pp.some(p => p.varsha);
    const L = pp.filter(p => !p.lineage && wkey(p) != null
      && !(p.acharya_id === NS_DESIKAN && seg === "T") && !(p.acharya_id === NS_MAMUNIGAL && seg !== "T"));
    const others = pp.filter(p => !L.includes(p) && !(seg !== "T" && p.acharya_id === NS_DESIKAN));
    const seva = [seg === "VM" ? "பொது தனியன் (கேஶவார்ய தனியன் + வடகலை)" : "பொது தனியன்கள்"];
    const secs = [];
    if (j.anadhyayana) {
      seva.push("நாலாயிர திவ்யப்பிரபந்த தனியன்கள்");
      if (seg === "T") secs.push(25, 27); else secs.push(...DESIKA4, ...(seg === "VM" ? [52, 53] : []));
    } else {
      secs.push(1); if (morning) secs.push(8, 3);
      const set = new Set();
      for (const x of L) {
        const k = wkey(x);
        if (k === NS_DESIKAN) { DESIKA4.forEach(s => set.add(s)); continue; }
        if (!(yearlyDay && x.varsha) && MONTHLY_KOIL[k]) { set.add(MONTHLY_KOIL[k]); continue; }
        WORKS[k].forEach(s => set.add(s));
        if (yearlyDay && x.varsha && MONTHLY_KOIL[k]) set.add(MONTHLY_KOIL[k]);
      }
      if (yearlyDay || !set.size) { set.add("KTM"); set.add("KTV"); }
      [...set].filter(s => ![1, 3, 8].includes(s) && !BIG.has(s)).forEach(s => secs.push(s));
    }
    // Pallandu, Thiruppalliyezhuchi, Thiruppavai stay first in that order; the works follow in 4000 order
    const lead = [1, 8, 3].filter(s => secs.includes(s));
    const rest = secs.filter(s => !lead.includes(s)).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
    secs.splice(0, secs.length, ...lead, ...rest);
    secs.forEach(s => seva.push(SEC[s]));
    if (others.length) seva.push("இன்றைய ஆசார்யர்கள் தனியன்கள்");

    // sattrumurai
    const sat = [];
    const own = secs.filter(s => typeof s === "number" && !NO_SATT.has(s));
    const desika = own.filter(s => DESIKA4.includes(s)), madam = own.filter(s => s === 52 || s === 53);
    if (secs.includes(3)) sat.push("திருப்பாவை சாற்றுமுறை");
    own.filter(s => !DESIKA4.includes(s) && ![52, 53, 25, 27].includes(s)).forEach(s => sat.push(SEC[s] + " சாற்றுமுறை"));
    if (secs.includes("KTM")) sat.push(SEC.KTM + " சாற்றுமுறை");
    if (secs.includes("KTV")) sat.push(SEC.KTV + " சாற்றுமுறை");
    if (seg === "VM") [...desika, ...madam].forEach(s => sat.push(SEC[s] + " சாற்றுமுறை"));
    if (!j.anadhyayana) sat.push("திருப்பல்லாண்டு");
    own.filter(s => s === 25 || s === 27).forEach(s => sat.push(SEC[s] + " சாற்றுமுறை"));
    if (seg === "V") desika.forEach(s => sat.push(SEC[s] + " சாற்றுமுறை"));
    sat.push(seg === "T" ? "தென்கலை பொது சாற்றுமுறை" : "வடகலை பொது சாற்றுமுறை");

    // vazhi thirunamam
    let vz = [];
    if (seg === "T") {
      if (j.anadhyayana) vz = pp.map(p => nm(p.name));                       // chronological (the worker's order)
      else if (yearlyDay) {
        const pre = p => !p.lineage && p.order < 30;                          // before Udayavar (id 30) in the list
        vz.push("ஸ்ரீ பெரிய பெருமாள்", "ஸ்ரீ பெரிய பிராட்டியார்", "ஸ்ரீ ஆண்டாள்",
                L.some(p => p.acharya_id === 4) ? "ஸ்ரீ நம்மாழ்வார் (திருக்குருகை + மேதினியில்)" : "ஸ்ரீ நம்மாழ்வார்");
        L.filter(p => p.acharya_id !== 4).forEach(p => vz.push(nm(p.name)));
        others.filter(pre).forEach(p => vz.push(nm(p.name)));
        vz.push("ஸ்ரீ எம்பெருமானார்", "ஸ்ரீ மணவாள மாமுனிகள்");
        others.filter(p => !pre(p)).forEach(p => vz.push(nm(p.name)));
      } else {
        (L.length ? L : others.slice(0, 1)).forEach(p => vz.push(nm(p.name)));
        if (others.some(p => p.acharya_id === NS_DESIKAN)) vz.push("ஸ்ரீ வேதாந்த தேசிகன்");
      }
    } else {
      vz.push("ஸ்ரீ வேதாந்த தேசிகன்");
      if (seg === "VM") vz.push("ஸ்ரீ ஆதிவண் ஶடகோப யதீந்த்ர மஹாதேஶிகன்");
    }
    vz = [...new Set(vz)];
    const mang = seg === "VM" ? ["ஸ்ரீதேஶிக மங்களம்", "ஸ்ரீ ஆதிவண் ஶடகோப யதீந்த்ர மஹாதேஶிக மங்களம்"] : [];
    return { seva, sat, vz, mang };
  }

  function nsSeg() {
    let s = "T", sub = "";
    try { s = localStorage.getItem("sect") || "T"; sub = localStorage.getItem("subsect") || ""; } catch (e) {}
    return s === "V" ? (sub === "madam" ? "VM" : "V") : "T";
  }
  const esc = s => String(s ?? "").replace(/ஶ்ரீ/g, "ஸ்ரீ")
    .replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  // names arrive with ஸ்ரீ already; a lineage name may start "(14) " — the list number is dropped here
  const nm = s => { const t = String(s || "").replace(/^\(\s*[0-9]+\s*[^)]*\)\s*/, "").trim();
                    return /^(ஸ்ரீ|ஶ்ரீ)/.test(t) ? t : "ஸ்ரீ " + t; };

  (function css() {
    if (document.getElementById("ns-css")) return;
    const st = document.createElement("style");
    st.id = "ns-css";
    st.textContent = `
#noticeScroll{padding:14px 16px 6px}
#noticeScroll,#noticeScroll *{box-sizing:border-box}
#noticeScroll .ns-scroll{position:relative;margin:0 auto;width:100%;max-width:440px;padding:0 24px;cursor:pointer;
  -webkit-tap-highlight-color:transparent;font-family:"Noto Sans Tamil","Latha",serif}
#noticeScroll .ns-rod{position:relative;height:24px;margin:0 -12px;border-radius:12px;z-index:2;
  background:linear-gradient(180deg,#f3d27a 0%,#fff3c4 22%,#b8862b 55%,#7a5410 100%);
  box-shadow:0 3px 6px rgba(0,0,0,.25),inset 0 -2px 3px rgba(0,0,0,.25)}
#noticeScroll .ns-rod::before,#noticeScroll .ns-rod::after{content:"";position:absolute;top:-6px;width:20px;height:36px;
  border-radius:50% 50% 40% 40%;background:radial-gradient(circle at 35% 30%,#fff3c4 0%,#f3d27a 30%,#b8862b 65%,#7a5410 100%);
  box-shadow:0 2px 5px rgba(0,0,0,.3)}
#noticeScroll .ns-rod::before{left:-11px}#noticeScroll .ns-rod::after{right:-11px}
#noticeScroll .ns-grip{position:absolute;inset:0;border-radius:12px;opacity:.35;
  background:repeating-linear-gradient(90deg,transparent 0 10px,rgba(0,0,0,.25) 10px 11px)}
#noticeScroll .ns-scroll.rolling .ns-grip{animation:ns-spin .9s linear}
@keyframes ns-spin{from{background-position:0 0}to{background-position:-88px 0}}
#noticeScroll .ns-tube{min-height:50px;margin:0 2px;border-radius:6px;background:linear-gradient(180deg,#7d1a16,#a8302a 45%,#6b1410);
  box-shadow:inset 0 2px 4px rgba(255,255,255,.2);display:flex;flex-direction:column;align-items:center;justify-content:center;
  color:#f3d27a;padding:6px;text-align:center}
#noticeScroll .ns-tube b{font-size:15px;line-height:1.5}
#noticeScroll .ns-tube small{font-size:11px;color:#f6e2a8;font-family:Arial,sans-serif;line-height:1.4}
#noticeScroll .ns-scroll.open .ns-tube{display:none}
#noticeScroll .ns-paper{overflow:hidden;max-height:0;margin:0 4px;transition:max-height .9s cubic-bezier(.45,.05,.3,1);
  background:linear-gradient(90deg,rgba(0,0,0,.10),transparent 6%,transparent 94%,rgba(0,0,0,.10)),
             radial-gradient(ellipse at 50% 0%,#fff6d6 0%,#fbe7a8 45%,#f6d88a 100%)}
#noticeScroll .ns-scroll.open .ns-paper{max-height:2400px}
#noticeScroll .ns-in{margin:14px 12px 16px;padding:14px 12px 12px;border:2px solid #9b2a1e;outline:1px solid #9b2a1e;outline-offset:3px;
  color:#4a1206;text-align:center;line-height:1.6}
#noticeScroll .ns-top{font-size:12.5px;line-height:1.7;color:#9b2a1e;margin:0 0 6px}
#noticeScroll .ns-date{font-family:Georgia,serif;font-style:italic;font-size:16px;color:#5a1a0a;margin:2px 0}
#noticeScroll .ns-tam{font-size:14px;color:#5a1a0a;margin:0 0 6px}
#noticeScroll .ns-ana{display:inline-block;font-size:11px;font-weight:700;color:#9b2a1e;border:1px solid #9b2a1e;border-radius:999px;
  padding:0 10px;margin:2px 0 6px;font-family:Arial,sans-serif}
#noticeScroll .ns-orn{color:#9b2a1e;letter-spacing:.4em;font-size:12px;margin:6px 0}
#noticeScroll .ns-h{font-family:Georgia,serif;font-size:18px;font-weight:600;color:#9b2a1e;margin:4px 0 2px}
#noticeScroll .ns-also{font-size:12px;color:#6a2a12;margin:6px 0 2px;font-family:Arial,sans-serif}
#noticeScroll .ns-names{list-style:none;padding:0;margin:2px 0 6px}
#noticeScroll .ns-names li{font-size:15px;margin:4px 0;color:#3d0f05;line-height:1.5}
#noticeScroll .ns-names li.major{font-size:17px;font-weight:700}
#noticeScroll .ns-names li small{display:block;font-size:11.5px;color:#7a3a1a;font-weight:400}
#noticeScroll .ns-mar{border:1px dashed #9b2a1e;border-radius:10px;padding:8px 10px;margin:4px 0 8px;background:rgba(255,255,255,.25)}
#noticeScroll .ns-mar .big{font-size:19px;font-weight:700;color:#9b2a1e}
#noticeScroll .ns-note{font-size:12px;color:#6a2a12;margin:4px 0 0;font-family:Arial,sans-serif;line-height:1.5}
#noticeScroll .ns-plan{text-align:left;margin:8px 0 4px;padding:8px 10px;border-top:1px dashed #9b2a1e;border-bottom:1px dashed #9b2a1e}
#noticeScroll .ns-plan .ns-ph{text-align:center;font-size:16px;font-weight:700;color:#9b2a1e;margin:0 0 4px}
#noticeScroll .ns-plan .ns-sub{text-align:center;font-size:12.5px;font-weight:700;color:#7a2a12;margin:8px 0 2px}
#noticeScroll .ns-plan ol{margin:0;padding-left:26px}
#noticeScroll .ns-plan li{font-size:14px;margin:2px 0;color:#3d0f05;line-height:1.55}
#noticeScroll .ns-disc{margin:6px 0 0;font-family:Arial,sans-serif;font-size:11.5px;color:#6a2a12;text-align:left}
#noticeScroll .ns-disc summary{cursor:pointer;text-align:center;text-decoration:underline;list-style:none;font-weight:600}
#noticeScroll .ns-disc summary::-webkit-details-marker{display:none}
#noticeScroll .ns-disc p{margin:6px 0 0;line-height:1.5}
@media (prefers-reduced-motion: reduce){#noticeScroll .ns-paper{transition:none}#noticeScroll .ns-scroll.rolling .ns-grip{animation:none}}
@media (min-width: 769px){#noticeScroll{padding-top:18px}}`;
    document.head.appendChild(st);
  })();

  function longDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  }

  function noticeHTML(j, seg) {
    const morning = new Date().getHours() < 12;
    const head = seg === "T" ? "ஸ்ரீமதே ராமாநுஜாய நம:<br>ஸ்ரீமத் வரவரமுநயே நம:"
                             : "ஸ்ரீமதே ராமாநுஜாய நம:<br>ஸ்ரீமதே நிகமாந்த மஹாதேஶிகாய நம:";
    const pp = j.people || [];
    const isMajor = p => NS_WORKS_IDS.includes(p.acharya_id) && !p.lineage
      && !(p.acharya_id === NS_DESIKAN && seg === "T") && !(p.acharya_id === NS_MAMUNIGAL && seg !== "T");
    const ord = a => [...a.filter(isMajor), ...a.filter(p => !isMajor(p))];
    const li = p => `<li class="${isMajor(p) ? "major" : ""}">${esc(nm(p.name))}` +
      (p.lineage && NS_LINEAGE[p.lineage] ? `<small>${esc(NS_LINEAGE[p.lineage])}</small>` : "") + `</li>`;
    const varsha = pp.filter(p => p.varsha), monthly = pp.filter(p => !p.varsha);

    let h = `<div class="ns-top">${head}</div>
      <div class="ns-date">${esc(longDate(j.date))}</div>
      <div class="ns-tam">${esc(j.tamil_month)} ${esc(j.month_day)} · ${esc(j.star)}</div>`;
    if (j.anadhyayana) h += `<div class="ns-ana">Anadhyayana kalam</div>`;
    if (j.margazhi && j.margazhi_day) h += morning
      ? `<div class="ns-mar"><div class="big">இன்று மார்கழி ${esc(j.margazhi_day)}</div>
           <div style="font-size:14px">திருப்பள்ளியெழுச்சி, திருப்பாவை முப்பதும், சாற்றுமுறையுடன்</div>
           <div class="ns-note">shown until 12 noon</div></div>`
      : `<div class="ns-mar"><div class="big">இன்று மார்கழி ${esc(j.margazhi_day)}</div>
           <div class="ns-note">The morning Thiruppavai anusandhanam closed at 12 noon.</div></div>`;
    if (pp.length) {
      h += `<div class="ns-orn">❖ ❖ ❖</div><div class="ns-h">Today's Thirunatchathram</div>`;
      if (varsha.length) h += `<div class="ns-also">Varsha Thirunatchathram of</div><ul class="ns-names">${ord(varsha).map(li).join("")}</ul>`;
      if (monthly.length) h += `<div class="ns-also">${varsha.length ? "and the monthly Thirunatchathram of" : "Monthly Thirunatchathram of"}</div>
        <ul class="ns-names">${ord(monthly).map(li).join("")}</ul>`;
      const P = plan(j, seg, morning);
      const ol = a => `<ol>${a.map(x => `<li>${esc(x)}</li>`).join("")}</ol>`;
      h += `<div class="ns-plan"><div class="ns-ph">இன்றைய அனுஸந்தானம்</div>
          <div class="ns-sub">ஸேவாகாலம்</div>${ol(P.seva)}
          <div class="ns-sub">சாற்றுமுறை</div>${ol(P.sat)}
          <div class="ns-sub">வாழி திருநாமம்</div>${ol(P.vz)}
          ${P.mang.length ? `<div class="ns-sub">மங்களம்</div>${ol(P.mang)}` : ""}</div>`;
      h += `<div class="ns-note">A humble suggestion, in reverence to our Purvacharyas — recite as you are able.</div>`;
    }
    h += `<div class="ns-orn">❖</div>
      <details class="ns-disc" onclick="event.stopPropagation()"><summary>Disclaimer</summary>
        <p>The Thirunatchathram details are collected from various online resources. Please refer to your Madam, Ashramam or Thirumaligai for accuracy.</p>
        <p>The Thirunatchathrams are calculated as per the Panchangam available on arulicheyal.org. Please verify with your Madam, Ashramam or Thirumaligai.</p>
      </details>`;
    return h;
  }

  function draw(j, seg) {
    if (!j || !j.panchangam || (!(j.people || []).length && !j.margazhi)) { box.innerHTML = ""; return; }
    const tubeLine = j.margazhi && j.margazhi_day ? `மார்கழி ${esc(j.margazhi_day)} · ${esc(j.star)}`
                                                  : `${esc(j.tamil_month)} ${esc(j.month_day)} · ${esc(j.star)}`;
    box.innerHTML = `<div class="ns-scroll" role="button" tabindex="0" aria-expanded="false">
        <div class="ns-rod"><div class="ns-grip"></div></div>
        <div class="ns-tube"><b>இன்றைய அறிவிப்பு</b><small>${tubeLine}</small><small>Today's notice · tap to open</small></div>
        <div class="ns-paper"><div class="ns-in">${noticeHTML(j, seg)}</div></div>
        <div class="ns-rod"><div class="ns-grip"></div></div>
      </div>`;
    const sc = box.querySelector(".ns-scroll");
    const toggle = () => {
      const open = !sc.classList.contains("open");
      sc.classList.toggle("open", open);
      sc.setAttribute("aria-expanded", String(open));
      sc.classList.remove("rolling"); void sc.offsetWidth; sc.classList.add("rolling");
    };
    sc.addEventListener("click", e => { if (e.target.closest("a, details")) return; toggle(); });
    sc.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
  }

  const seg = nsSeg();
  fetch(NS_API + "?sect=" + seg)
    .then(r => r.ok ? r.json() : null)
    .then(j => draw(j, seg))
    .catch(e => { console.error("[notice]", e); box.innerHTML = ""; });
})();
