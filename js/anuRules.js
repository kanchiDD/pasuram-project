// ═══════════════════════════════════════════════════════════
//  anuRules.js  —  what to recite on a Thirunatchathram day (one place for the rules).
//  Used by the home-page notice scroll and the anusandhanam page.
//  Input: the /api/notice-today reply. People are acharya_master rows (Azhwars included).
//  A suggestion in reverence to our Purvacharyas, not a ghoshti.
// ═══════════════════════════════════════════════════════════
(function () {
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
  const ID = { NAMMAZHWAR: 4, ANDAL: 11, THIRUMANGAI: 14, PERUMAL: 1, PIRATTI: 2, UDAYAVAR: 30, DESIKAN: 65, MAMUNIGAL: 67 };
  // their own works, by acharya_master id (Amudhanar found by name); monthly: the koil for the two big ones
  const WORKS = {5:[14], 6:[15], 7:[16], 8:[6,17], 15:[10], 10:[2], 11:[4], 9:[5], 12:[7], 13:[9], 4:[18,19,20,26],
                 14:[11,12,13,21,22,23], 67:[25,27], 65:DESIKA4, AMUDHANAR:[24]};
  const MONTHLY_KOIL = {4:"KTV", 14:"KTM"};
  const BIG = new Set([11, 26]);                  // the full Periya Thirumozhi / Thiruvaimozhi: offered, not ticked
  const NO_SATT = new Set([1, 3, 8, 19, 21]);    // no sattrumurai of their own
  const MP = new Set([1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,20,24,26]);   // munnadi pinnadi exists (the 4000 only)
  const NO_RETTAI = new Set([21, 22, 23]);
  const wkey = p => WORKS[p.acharya_id] ? p.acharya_id : (/அமுதனார்/.test(p.name || "") ? "AMUDHANAR" : null);
  // names: the list number "(14) " is dropped; a Tamil name gets ஸ்ரீ if missing (names in other scripts come with their own)
  const nm = s => { const t = String(s || "").replace(/^\(\s*[0-9]+\s*[^)]*\)\s*/, "").trim();
                    if (!/[\u0B80-\u0BFF]/.test(t)) return t;
                    return /^(ஸ்ரீ|ஶ்ரீ)/.test(t) ? t.replace(/^ஶ்ரீ/, "ஸ்ரீ") : "ஸ்ரீ " + t; };

  // the reader's script (the "Read in" choice); L() gives a Tamil label in that script (anuL10n.js)
  const L10N_SC = ["te", "kn", "ml", "deva", "iast", "gu", "bn"];
  function SC() { try { const s = (localStorage.getItem("script") || "ta").toLowerCase(); return L10N_SC.includes(s) ? s : ""; } catch (e) { return ""; } }
  function L(s) {
    const sc = SC();
    if (!sc || s == null) return s;
    const D = (window.ANU_L || {})[sc] || {};
    const t = String(s);
    if (D[t] != null) return D[t];
    return t.replace(/[\u0B80-\u0BFF]+(?:\s+[\u0B80-\u0BFF]+)*/g,
      run => D[run] != null ? D[run] : run.split(/(\s+)/).map(w => D[w] != null ? D[w] : w).join(""));
  }

  function leads(pp, seg) {
    return pp.filter(p => !p.lineage && wkey(p) != null
      && !(p.acharya_id === ID.DESIKAN && seg === "T") && !(p.acharya_id === ID.MAMUNIGAL && seg !== "T"));
  }

  // The day's suggestion. seva items: { k, kind: pothu|th4000|sec|koil|ath, sec, label, def, own }
  function plan(j, seg, morning) {
    const pp = j.people || [], yearlyDay = pp.some(p => p.varsha), L = leads(pp, seg);
    const others = pp.filter(p => !L.includes(p) && !(seg !== "T" && p.acharya_id === ID.DESIKAN));
    const seva = [{ k: "pothu", kind: "pothu", label: seg === "VM" ? "பொது தனியன் (கேஶவார்ய தனியன் + வடகலை)" : "பொது தனியன்கள்", fixed: 1, def: 1 }];
    const work = (s, def, own) => ({ k: "w" + s, kind: s === "KTM" || s === "KTV" ? "koil" : "sec", sec: s, label: SEC[s], def, own: own || "" });
    let secs = [];
    if (j.anadhyayana) {
      seva.push({ k: "th4000", kind: "th4000", label: "நாலாயிர திவ்யப்பிரபந்த தனியன்கள்", def: 1 });
      secs = seg === "T" ? [25, 27] : [...DESIKA4, ...(seg === "VM" ? [52, 53] : [])];
      secs.forEach(s => seva.push(work(s, 1)));
    } else {
      const lead = [1, ...(morning ? [8, 3] : [])];
      const set = new Map();                                   // sec → whose
      for (const x of L) {
        const k = wkey(x);
        if (k === ID.DESIKAN) { DESIKA4.forEach(s => set.set(s, x.name)); continue; }
        if (!(yearlyDay && x.varsha) && MONTHLY_KOIL[k]) { set.set(MONTHLY_KOIL[k], x.name); continue; }
        WORKS[k].forEach(s => set.set(s, x.name));
        if (yearlyDay && x.varsha && MONTHLY_KOIL[k]) set.set(MONTHLY_KOIL[k], x.name);
      }
      const noWork = set.size === 0;
      if (yearlyDay || noWork) { if (!set.has("KTM")) set.set("KTM", ""); if (!set.has("KTV")) set.set("KTV", ""); }
      lead.forEach(s => seva.push(work(s, 1)));
      [...set.keys()].filter(s => !lead.includes(s)).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)).forEach(s => {
        const own = set.get(s);
        const koilChoice = (s === "KTM" || s === "KTV") && !own;
        seva.push(work(s, koilChoice ? (yearlyDay ? 1 : 0) : (BIG.has(s) ? 0 : 1), own));
      });
    }
    if (others.length) seva.push({ k: "ath", kind: "ath", label: "இன்றைய ஆசார்யர்கள் தனியன்கள்", def: 1, people: others.map(p => p.acharya_id) });

    // vazhi: [{ acharya_id, name, first }] — first = only the first vazhi ticked (Desikan in Tenkalai)
    const vz = [];
    const add = (id, name, first) => { if (!vz.some(v => v.acharya_id === id)) vz.push({ acharya_id: id, name: name ? nm(name) : "", first: !!first }); };
    if (seg === "T") {
      if (j.anadhyayana) pp.forEach(p => add(p.acharya_id, p.name));               // chronological (the worker's order)
      else if (yearlyDay) {
        const pre = p => !p.lineage && p.order < ID.UDAYAVAR;
        add(ID.PERUMAL, "ஸ்ரீ பெரிய பெருமாள்"); add(ID.PIRATTI, "ஸ்ரீ பெரிய பிராட்டியார்"); add(ID.ANDAL, "ஸ்ரீ ஆண்டாள்");
        add(ID.NAMMAZHWAR, "ஸ்ரீ நம்மாழ்வார்");
        L.forEach(p => add(p.acharya_id, p.name));
        others.filter(pre).forEach(p => add(p.acharya_id, p.name));
        add(ID.UDAYAVAR, "ஸ்ரீ எம்பெருமானார்"); add(ID.MAMUNIGAL, "ஸ்ரீ மணவாள மாமுனிகள்");
        others.filter(p => !pre(p)).forEach(p => add(p.acharya_id, p.name, p.acharya_id === ID.DESIKAN));
      } else {
        (L.length ? L : others.slice(0, 1)).forEach(p => add(p.acharya_id, p.name));
        const d = others.find(p => p.acharya_id === ID.DESIKAN); if (d) add(d.acharya_id, d.name, true);
      }
    } else {
      add(ID.DESIKAN, "ஸ்ரீ வேதாந்த தேசிகன்", true);
      if (seg === "VM") vz.push({ adivan: 1, name: "ஸ்ரீ ஆதிவண் ஶடகோப யதீந்த்ர மஹாதேஶிகன்" });
    }
    const mang = seg === "VM" ? ["ஸ்ரீதேஶிக மங்களம்", "ஸ்ரீ ஆதிவண் ஶடகோப யதீந்த்ர மஹாதேஶிக மங்களம்"] : [];
    return { seva, vz, mang, yearlyDay, L, others };
  }

  // Margazhi, before 12 noon: Thiruppalliyezhuchi + Thiruppavai, own sattrumurai, Andal vazhi + naal pattu
  function marPlan(j, seg) {
    const seva = [{ k: "pothu", kind: "pothu", label: seg === "VM" ? "பொது தனியன் (கேஶவார்ய தனியன் + வடகலை)" : "பொது தனியன்கள்", fixed: 1, def: 1 },
                  { k: "w8", kind: "sec", sec: 8, label: SEC[8], def: 1 }, { k: "w3", kind: "sec", sec: 3, label: SEC[3], def: 1 }];
    const vz = [{ acharya_id: ID.ANDAL, name: "ஸ்ரீ ஆண்டாள்", np: 1 }];
    if (seg !== "T") vz.push({ acharya_id: ID.DESIKAN, name: "ஸ்ரீ வேதாந்த தேசிகன்", first: true });
    return { seva, vz, mang: [], mar: true };
  }

  // Sattrumurai for the works chosen (in recital order): [{ tok, label }] for /api/sattrumurai-plan?scope=anu
  function sattrumurai(chosen, seg, j, mar) {
    const secs = chosen.filter(it => it.kind === "sec" || it.kind === "koil").map(it => it.sec);
    const has = s => secs.includes(s), out = [];
    const own = secs.filter(s => typeof s === "number" && !NO_SATT.has(s));
    const tok = s => s === 10 ? "kan1" : s === 2 ? "2_5" : s === 11 ? "11_11" : s === 26 ? "tvm10" : (s === 22 || s === 23) ? "m" + s : String(s);
    const lbl = s => SEC[s] + " சாற்றுமுறை";
    if (has(3)) out.push({ tok: mar ? "tpvm" : "tpv", label: SEC[3] + " சாற்றுமுறை" + (mar && j.margazhi_day ? ` (மார்கழி ${j.margazhi_day})` : "") });
    own.filter(s => !DESIKA4.includes(s) && ![52, 53, 25, 27].includes(s))
       .forEach(s => out.push({ tok: tok(s), label: s === 26 ? lbl(26) + " + " + SEC[10] : lbl(s) }));
    if (has("KTM") && !has(11)) out.push({ tok: "11_11", label: lbl("KTM") });
    if (has("KTV") && !has(26)) out.push({ tok: "tvm10", label: lbl("KTV") + " + " + SEC[10] });
    if (seg === "VM") own.filter(s => DESIKA4.includes(s) || s === 52 || s === 53).forEach(s => out.push({ tok: String(s), label: lbl(s) }));
    if (!j.anadhyayana && !mar) out.push({ tok: "pl", label: SEC[1] });
    own.filter(s => s === 25 || s === 27).forEach(s => out.push({ tok: String(s), label: lbl(s) }));
    if (seg === "V") own.filter(s => DESIKA4.includes(s)).forEach(s => out.push({ tok: String(s), label: lbl(s) }));
    out.push({ tok: "pothu", label: seg === "T" ? "தென்கலை பொது சாற்றுமுறை" : "வடகலை பொது சாற்றுமுறை" });
    if (seg === "VM" && !mar) out.push({ tok: "fx7", label: "ஸ்ரீதேஶிக மங்களம்" }, { tok: "fx6", label: "ஸ்ரீ ஆதிவண் ஶடகோப யதீந்த்ர மஹாதேஶிக மங்களம்" });
    // de-duplicate (e.g. KTM and the full Periya Thirumozhi share one)
    return out.filter((x, i) => out.findIndex(y => y.tok === x.tok) === i);
  }

  window.ANU = { SEC, ORDER, ID, MP, NO_RETTAI, plan, marPlan, sattrumurai, nm, leads, L, SC };
})();
