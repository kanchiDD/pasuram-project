// ═══════════════════════════════════════════════════════════
//  noticeScroll.js  —  today's notice on the home page, as a rolled scroll.
//  Tap to unroll, tap again to roll back (not remembered: every visit opens rolled).
//  Data: GET /api/notice-today (cdnaalayiram-api) — the date, star, Margazhi day,
//  Anadhyayana and the people whose thirunakshatram is today, for the reader's sect.
//  One notice a day: varsha and monthly together. In Margazhi, before 12 noon on the
//  reader's clock, the Thiruppavai block comes first.
//  A suggestion in reverence to our Purvacharyas, not a ghoshti.
//  Margazhi day N: when the video of Thiruppavai pasuram N (site no. 473 + N) has been
//  uploaded (films/pasuram_films.js on R2), a 🎬 button in the Margazhi box plays it.
// ═══════════════════════════════════════════════════════════
(function () {
  const NS_API = "https://cdnaalayiram-api.kanchitrust.workers.dev/api/notice-today";
  // Thiru Adhyayana Utsavam: on its days a second button opens adhyayana.html at today's day
  const NS_ADH = "https://cdnaalayiram-api.kanchitrust.workers.dev/api/adhyayana";
  let nsAdhDay = 0;
  const box = document.getElementById("noticeScroll");
  if (!box) return;

  // Works they composed: their names are shown first and larger (acharya_master ids)
  const NS_WORKS_IDS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 65, 67];   // 12 Azhwars, Desikan, Mamunigal
  const NS_DESIKAN = 65, NS_MAMUNIGAL = 67;
  const NS_LINEAGE = { MT: "முதலியாண்டான் திருமாளிகை", VMM: "வானமாமலை மடம்",
                       AA: "ஆண்டவன் ஆஶ்ரமம்", PM: "பரகால மடம்", AM: "அஹோபில மடம்" };

  // today's suggested anusandhanam: the rules live in anuRules.js (window.ANU), shared with the anusandhanam page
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
#noticeScroll .ns-names li{font-size:15px;margin:4px 0;color:#3d0f05;line-height:1.5;overflow-wrap:break-word}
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
#noticeScroll .ns-btn{display:inline-flex;flex-direction:column;align-items:center;margin:10px 0 4px;border-radius:14px;background:#9b2a1e;
  color:#fff6e3 !important;text-decoration:none !important;font:700 14px Arial,sans-serif;padding:7px 20px;line-height:1.35}
#noticeScroll .ns-btn small{font:400 11.5px "Noto Sans Tamil","Latha",serif;opacity:.92}
#noticeScroll .ns-adh{margin:12px 0 2px;padding-top:10px;border-top:1px dashed #b07a00}
#noticeScroll .ns-btn.adh{background:#a86b00;margin-top:4px}
#noticeScroll .ns-btn.vid{background:#8a3b12;margin-top:2px}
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
    const L = window.ANU ? ANU.L : (x => x);
    const head = seg === "T" ? L("ஸ்ரீமதே ராமாநுஜாய நம:") + "<br>" + L("ஸ்ரீமத் வரவரமுநயே நம:")
                             : L("ஸ்ரீமதே ராமாநுஜாய நம:") + "<br>" + L("ஸ்ரீமதே நிகமாந்த மஹாதேஶிகாய நம:");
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
           <a class="ns-btn" href="/anusandhanam.html?mode=mar">Click to See →<small>திருப்பாவை அனுஸந்தானம்</small></a>
           <div class="ns-note">shown until 12 noon</div></div>`
      : `<div class="ns-mar"><div class="big">இன்று மார்கழி ${esc(j.margazhi_day)}</div>
           <div class="ns-note">The morning Thiruppavai anusandhanam closed at 12 noon.</div></div>`;
    if (pp.length) {
      h += `<div class="ns-orn">❖ ❖ ❖</div><div class="ns-h">Today's Thirunatchathram</div>`;
      if (varsha.length) h += `<div class="ns-also">Varsha Thirunatchathram of</div><ul class="ns-names">${ord(varsha).map(li).join("")}</ul>`;
      if (monthly.length) h += `<div class="ns-also">${varsha.length ? "and the monthly Thirunatchathram of" : "Monthly Thirunatchathram of"}</div>
        <ul class="ns-names">${ord(monthly).map(li).join("")}</ul>`;
      if (window.ANU) {
        const P = ANU.plan(j, seg, morning), on = P.seva.filter(it => it.def);
        const sat = ANU.sattrumurai(on, seg, j, false).map(x => x.label);
        const ol = a => `<ol>${a.map(x => `<li>${esc(x)}</li>`).join("")}</ol>`;
        h += `<div class="ns-plan"><div class="ns-ph">இன்றைய அனுஸந்தானம்</div>
            <div class="ns-sub">ஸேவாகாலம்</div>${ol(on.map(it => it.label))}
            <div class="ns-sub">சாற்றுமுறை</div>${ol(sat)}
            ${P.vz.length ? `<div class="ns-sub">வாழி திருநாமம்</div>${ol(P.vz.map(v => v.name))}` : ""}</div>
          <a class="ns-btn" href="/anusandhanam.html">Click to See →<small>திருநட்சத்திர அனுஸந்தானம்</small></a>`;
      }
      h += `<div class="ns-note">A humble suggestion, in reverence to our Purvacharyas — recite as you are able.</div>`;
    }
    if (nsAdhDay) h += `<div class="ns-adh"><a class="ns-btn adh" href="/adhyayana.html#day-${nsAdhDay}">Adhyayana Utsavam Ghoshti →<small>Today's recital in the temples</small></a></div>`;
    h += `<div class="ns-orn">❖</div>
      <details class="ns-disc" onclick="event.stopPropagation()"><summary>Disclaimer</summary>
        <p>The Thirunatchathram details are collected from various online resources. Please refer to your Madam, Ashramam or Thirumaligai for accuracy.</p>
        <p>The Thirunatchathrams are calculated as per the Panchangam available on arulicheyal.org. Please verify with your Madam, Ashramam or Thirumaligai.</p>
      </details>`;
    return h;
  }

  function draw(j, seg) {
    if (!j || !j.panchangam || (!(j.people || []).length && !j.margazhi && !nsAdhDay)) { box.innerHTML = ""; return; }
    const tubeLine = j.margazhi && j.margazhi_day ? `மார்கழி ${esc(j.margazhi_day)} · ${esc(j.star)}`
                                                  : `${esc(j.tamil_month)} ${esc(j.month_day)} · ${esc(j.star)}`;
    const html = `<div class="ns-scroll" role="button" tabindex="0" aria-expanded="false">
        <div class="ns-rod"><div class="ns-grip"></div></div>
        <div class="ns-tube"><b>இன்றைய அறிவிப்பு</b><small>${tubeLine}</small><small>Today's notice · tap to open</small></div>
        <div class="ns-paper"><div class="ns-in">${noticeHTML(j, seg)}</div></div>
        <div class="ns-rod"><div class="ns-grip"></div></div>
      </div>`;
    box.innerHTML = window.ANU ? ANU.L(html) : html;     // Tamil labels → the reader's script ("Read in")
    const sc = box.querySelector(".ns-scroll");
    const toggle = () => {
      const open = !sc.classList.contains("open");
      sc.classList.toggle("open", open);
      sc.setAttribute("aria-expanded", String(open));
      sc.classList.remove("rolling"); void sc.offsetWidth; sc.classList.add("rolling");
    };
    sc.addEventListener("click", e => { if (e.target.closest("a, details")) return; toggle(); });
    nsFit();
    nsFilm(j);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(nsFit);   // Tamil web font may arrive later
    sc.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
  }

  // Margazhi: today's Thiruppavai video (pasuram 473 + day), only once it has been uploaded.
  // Plays in the floating player; if that cannot load, the link opens the pasuram page.
  function nsFilm(j) {
    const day = parseInt(j && j.margazhi && j.margazhi_day, 10);
    if (!(day >= 1 && day <= 30)) return;
    const no = 473 + day;
    import("/js/render/pasuramFilm.js").then(m => m.filmsReady()).then(films => {
      const f = films && films[String(no)];
      const mar = box.querySelector(".ns-mar");
      if (!f || !f.src || !mar || mar.querySelector(".ns-btn.vid")) return;
      const h = `<div><a class="ns-btn vid" href="/tree.html?p=${no}"
          onclick="if (window._pfOpen) { event.preventDefault(); window._pfOpen(${no}); }">🎬 ${esc(f.label || "Video")}<small>திருப்பாவை ${day}</small></a></div>`;
      const after = mar.querySelector(".ns-btn");               // morning: just under the anusandhanam button
      if (after) after.insertAdjacentHTML("afterend", window.ANU ? ANU.L(h) : h);
      else mar.insertAdjacentHTML("beforeend", window.ANU ? ANU.L(h) : h);
      nsFit();
    }).catch(() => {});
  }

  // Every name and heading stays inside the scroll, however long: a line that is wider than the
  // scroll (one long word such as ஸ்ரீ தொண்டரடிப்பொடியாழ்வார்) gets a smaller font, step by step,
  // down to 11px at the least. Runs after each draw, when the web font arrives and on resize.
  function nsFit() {
    box.querySelectorAll(".ns-in li, .ns-in .ns-h, .ns-in .ns-ph, .ns-in .ns-mar .big, .ns-in .ns-also").forEach(el => {
      el.style.fontSize = "";
      let fs = parseFloat(getComputedStyle(el).fontSize);
      while (el.scrollWidth > el.clientWidth + 1 && fs > 11) {
        fs -= 0.5;
        el.style.fontSize = fs + "px";
      }
    });
  }
  let nsFitT;
  window.addEventListener("resize", () => { clearTimeout(nsFitT); nsFitT = setTimeout(nsFit, 150); });

  // (re)load: the home page's language letters call window.nsRefresh() after a new "Read in" choice
  function nsLoad() {
    const seg = nsSeg();
    const nsSc = window.ANU ? ANU.SC() : "";
    // is today a Thiru Adhyayana Utsavam day? (this year's list; in January also last year's)
    const t = new Date(), iso = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
    const years = t.getMonth() === 0 ? [t.getFullYear(), t.getFullYear() - 1] : [t.getFullYear()];
    const adh = Promise.all(years.map(y => fetch(NS_ADH + "?year=" + y).then(r => r.ok ? r.json() : null).catch(() => null)))
      .then(list => { nsAdhDay = 0; list.forEach(j => ((j && j.days) || []).forEach(d => { if (d.p_date === iso) nsAdhDay = d.day_no; })); });
    Promise.all([fetch(NS_API + "?sect=" + seg + (nsSc ? "&script=" + nsSc : "")).then(r => r.ok ? r.json() : null), adh])
      .then(([j]) => draw(j, seg))
      .catch(e => { console.error("[notice]", e); box.innerHTML = ""; });
  }
  window.nsRefresh = nsLoad;
  nsLoad();
})();
