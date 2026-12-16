// ── Chunk helper: splits any IN() query into safe batches of 99 ──
async function _inQuery(env, ids, sql, extraBinds = []) {
  if (!ids.length) return [];
  const CHUNK = 99;
  const all = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const ph    = chunk.map(() => "?").join(",");
    const res   = await env.db.prepare(sql.replace("__IN__", ph))
                    .bind(...extraBinds, ...chunk).all();
    all.push(...(res.results || []));
  }
  return all;
}


// =============================================================
//  NOTE MARKS & SCRIPT CARRY-OVER  (used by the pasuram line editor)
//
//  A pasuram line may carry note marks ¹ ² ³ … (see pasuram_note). The
//  marks are not part of the verse: the other scripts (text_script) hold
//  the same line with the same marks at the same word.
//
//  When the editor saves, the other scripts are carried across here, so a
//  save never leaves a line showing Tamil in another script:
//    * marks added / moved / removed, wording unchanged
//        -> the converted line is kept and its marks are placed again.
//    * wording changed (or a line split / joined), but every word is already
//      in this pasuram's converted lines, after the same kind of word
//      -> the line is built from them.
//    * otherwise the old converted line is kept (marks placed again) and
//      flagged needs_review = 1, and the editor names the line, so
//      transliterate_db.py can convert it afresh.
//  A mark at the start of a word goes before that word; a mark between two
//  letters ("உன்³சேவடி") stands where a new word begins.
//  The same rules are in transliterate_db.py (notemarks.py), so both sides
//  always agree.
// =============================================================
const NM_MARK_AT = /^[⁰¹²³⁴⁵⁶⁷⁸⁹]+/;
const NM_HAS = /[⁰¹²³⁴⁵⁶⁷⁸⁹]/;

// a word = non-space run holding more than zero-width joiners
// (a lone joiner between spaces is dropped by the converter)
function nmIsWord(t) {
  return !!t && !/^\s+$/.test(t) && t.replace(/[‌‍]/g, "") !== "";
}

function nmWords(s) {
  return String(s ?? "").split(/\s+/).filter(nmIsWord);
}

// Tamil line -> { plain: text without marks, plan: [[wordNo, mark, joined]] }
function nmSplit(text) {
  text = String(text ?? "");
  if (!NM_HAS.test(text)) return { plain: text, plan: [] };
  let out = "";
  const plan = [];
  let i = 0;
  while (i < text.length) {
    const m = text.slice(i).match(NM_MARK_AT);
    if (m) {
      const after = text.charAt(i + m[0].length);
      const joined = out.length > 0 && !/\s/.test(out.slice(-1)) && after !== "" && !/\s/.test(after);
      if (joined) out += " ";
      const wordsBefore = out.split(/(\s+)/).filter(nmIsWord).length;
      plan.push([wordsBefore, m[0], joined]);
      i += m[0].length;
      continue;
    }
    out += text[i];
    i++;
  }
  return { plain: out, plan };
}

// put the marks of a plan into a converted line (that has no marks)
function nmPlace(conv, plan) {
  conv = String(conv ?? "");
  if (!plan || !plan.length) return conv;
  const parts = conv.split(/(\s+)/);
  const words = [];
  parts.forEach((p, k) => { if (nmIsWord(p)) words.push(k); });
  const order = plan.map((p, i) => [p, i]).sort((a, b) => (b[0][0] - a[0][0]) || (a[1] - b[1])).map(x => x[0]);
  for (const [wn, mark, joined] of order) {
    if (wn >= words.length) { parts.push(mark); continue; }
    const k = words[wn];
    parts[k] = mark + parts[k];
    if (joined && k > 0 && /^\s+$/.test(parts[k - 1])) parts[k - 1] = parts[k - 1].slice(0, -1);
  }
  return parts.join("");
}

// any line (Tamil or converted) without its marks; a mark between two
// letters becomes the space it stands for
function nmStrip(text) {
  text = String(text ?? "");
  if (!NM_HAS.test(text)) return text;
  return text.replace(/(?<=\S)[⁰¹²³⁴⁵⁶⁷⁸⁹]+(?=\S)/g, " ").replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, "");
}

// learn converted words from one line (both without marks). Each word is
// learnt twice: after the exact word before it, and after the kind of word
// before it (ends in a consonant ், or not — a line start counts as not) — the
// converter's sound rules look only at how the word before ends.
// A key seen converted two different ways is marked unsafe (null).
function nmKind(prev) {
  if (prev == null) return "V";          // a line start reads like after a vowel
  return /\u0bcd[\u200c\u200d]*$/.test(prev) ? "C" : "V";
}

function nmPut(map, key, v) {
  if (!map.has(key)) map.set(key, v);
  else if (map.get(key) !== v) map.set(key, null);
}

function nmLearn(map, ta, conv) {
  const tw = nmWords(ta), cw = nmWords(conv);
  if (!tw.length || tw.length !== cw.length) return;
  tw.forEach((w, k) => {
    const prev = k ? tw[k - 1] : null;
    nmPut(map, (prev ?? "^") + "\u0001" + w, cw[k]);
    nmPut(map, nmKind(prev) + "\u0003" + w, cw[k]);
  });
}

// build a converted line from learnt words, or null if any word is unknown
function nmBuild(map, ta) {
  const tw = nmWords(ta);
  if (!tw.length || !map) return null;
  const out = [];
  for (let k = 0; k < tw.length; k++) {
    const prev = k ? tw[k - 1] : null;
    let v = map.get((prev ?? "^") + "\u0001" + tw[k]);
    if (v == null) v = map.get(nmKind(prev) + "\u0003" + tw[k]);
    if (v == null) return null;
    out.push(v);
  }
  return out.join(" ");
}

// sha256(text)[:16] — the same hash transliterate_db.py keeps in src_hash
async function nmHash(text) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text ?? "")));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

// Statements that carry text_script across a save.
//   table, col   : text_script src_table / src_col
//   oldLines     : [{ key, text }]          every line of this pasuram before the save
//   newLines     : [{ key | keySql, text, old }]   lines after the save; old = the
//                  matched old line ({key,text}) or null; keySql = [sql, binds] giving
//                  the key of a row inserted earlier in the same batch
//   oldTs        : text_script rows of oldLines: { src_key, src_col, script, text, is_locked }
// Returns { stmts, review: [index into newLines] }
function nmCarry(env, table, oldLines, newLines, oldTs) {
  const tsOf = new Map();                         // key|col -> script -> row
  for (const t of oldTs) {
    const k = t.src_key + "\u0002" + t.src_col;
    if (!tsOf.has(k)) tsOf.set(k, new Map());
    tsOf.get(k).set(t.script, t);
  }
  const scripts = [...new Set(oldTs.map(t => t.script))];

  // pairs learnt from every old line of this pasuram, per script
  const maps = new Map(scripts.map(sc => [sc, new Map()]));
  for (const l of oldLines) {
    const ts = tsOf.get(l.key + "\u0002" + l.col);
    if (!ts) continue;
    const ta = nmStrip(l.text);
    for (const [sc, t] of ts) nmLearn(maps.get(sc), ta, nmStrip(t.text));
  }

  const stmts = [], review = [];
  newLines.forEach((nl, idx) => {
    const { plan } = nmSplit(nl.text);
    const plain = nmStrip(nl.text);
    const prevRows = nl.old ? (tsOf.get(nl.old.key + "\u0002" + nl.old.col) || new Map()) : new Map();
    const wordingSame = !!nl.old && nmStrip(nl.old.text) === plain;
    let flagged = false;

    for (const sc of scripts) {
      const prev = prevRows.get(sc);
      let conv = null, needsReview = 0;

      if (prev && (wordingSame || prev.is_locked)) {
        conv = nmPlace(nmStrip(prev.text), plan);          // same words: keep, marks placed again
        if (!wordingSame) needsReview = 1;                  // hand-corrected row, wording changed
      } else {
        const built = nmBuild(maps.get(sc), plain);
        if (built != null) conv = nmPlace(built, plan);
        else if (prev) { conv = nmPlace(nmStrip(prev.text), plan); needsReview = 1; }
      }

      if (conv == null) { flagged = true; continue; }     // nothing to carry for this script
      if (needsReview) flagged = true;
      if (prev && prev.text === conv && !needsReview && nl.old && nl.key === nl.old.key) continue;

      const keyPart = nl.keySql ? `(${nl.keySql[0]})` : "?";
      const binds = nl.keySql ? [...nl.keySql[1]] : [String(nl.key)];
      stmts.push(env.db.prepare(`
        INSERT INTO text_script (src_table, src_key, src_col, script, text, src_hash, needs_review, updated_at)
        VALUES (?, ${keyPart}, ?, ?, ?, '', ?, datetime('now'))
        ON CONFLICT(src_table, src_key, src_col, script) DO UPDATE SET
          text = excluded.text,
          needs_review = MAX(text_script.needs_review, excluded.needs_review),
          updated_at = excluded.updated_at
      `).bind(table, ...binds, nl.col, sc, conv, needsReview));
    }
    if (flagged) review.push(idx);
  });
  return { stmts, review };
}


export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin":  "*",
          "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type"
        }
      });
    }

    if (url.pathname.startsWith("/voice/")) {
  return handleVoice(request, env);
}

if (url.pathname === "/voice/entity-tags") {
  return handleVoiceEntityTags(request, env);
}

    if (url.searchParams.get("view") === "4000") {
  return handleFullAPI(url, env);
}

    if (url.pathname.includes("/api/anchor-map")) {
  return handleAnchorMap(request, env);
}

    if (url.pathname.includes("/api/koil-pathus")) {
  return handleKoilPathus(request, env);
}

    if (url.pathname.includes("/api/entity-search")) {
  return handleEntitySearch(request, env);
}


    if (url.pathname.includes("/api/index")) {
  return handleIndex(request, env);
}

if (url.pathname.includes("/api/thousand")) {
  return handleThousand(env);
}
if (url.pathname.includes("/api/section")) {
  return handleSection(request, env);
}
if (url.pathname.includes("/api/pasuram-edit-log")) {
  return handlePasuramEditLog(request, env);
}
if (url.pathname.includes("/api/pasuram-notes")) {
  return handlePasuramNotes(request, env);
}
if (url.pathname.includes("/api/pasuram-display")) {
  return handlePasuramDisplay(request, env);
}

if (url.pathname.includes("/api/pasuram-line-editor")) {
  return handlePasuramLineEditor(request, env);
}

if (url.pathname.includes("/api/pasuram")) {
  return handlePasuram(request, env);
}
if (url.pathname.includes("/api/thaniyan")) {
  return handleThaniyan(request, env);
}
if (url.pathname.includes("/api/madal")) {
  return handleMadal(request, env);
}
if (url.pathname.includes("/api/kootrirukkai")) {
  return handleKootrirukkai(request, env);
}
if (url.pathname === "/api/full") {
  return handleFullAPI(url, env);
}

if (url.pathname.includes("/api/divyadesam")) {
  return handleDivyadesam(request, env);
}

if (url.pathname.includes("/api/archanai")) {
  return handleArchanai(request, env);
}

if (url.pathname.includes("/api/stotra")) {
  return handleStotra(request, env);
}

if (url.pathname.includes("/api/nithyanusandhanam")) {
  return handleNithyanusandhanam(request, env);
}

if (url.pathname.includes("/api/munnadi-pinnadi")) {
  return handleMunnadiPinnadi(request, env);
}

if (url.pathname.includes("/api/adhyayana-pdf")) {
    return handleAdhyayanaPdf(request, env);
  }

  if (url.pathname.includes("/api/adhyayana")) {
    return handleAdhyayana(request, env);
  }

if (url.pathname.includes("/api/sattrumurai-plan")) {
    return handleSattrumuraiPlan(request, env);
  }

if (url.pathname.includes("/api/notice-today")) {
    return handleNoticeToday(request, env);
  }

if (url.pathname.includes("/api/sattrumurai/list")) {
    return handleSattrumuraiList(request, env);
  }
 
  if (url.pathname.includes("/api/sattrumurai/")) {
    const id = url.pathname.split("/api/sattrumurai/")[1];
    const satSect = url.searchParams.get("sect") || "T";
    return handleSattrumurai(id, env, satSect);
  }

  if (url.pathname.includes("/api/star-pasuram")) {
  return handleStarPasuram(request, env);
}
  if (url.pathname.includes("/api/azhwar-recital")) {
  return handleAzhwarRecital(request, env);
}
  if (url.pathname.includes("/api/custom-recital-entities")) {
  try {
    return handleCustomRecitalEntities(env);
  } catch(err) {
    return new Response(JSON.stringify({ error: err.message, stack: err.stack }), {
      status: 500,
      headers: { "Content-Type":"application/json", "Access-Control-Allow-Origin":"*" }
    });
  }
}
   if (url.pathname.includes("/auth/register")) {
  return handleAuthRegister(request, env);
}

if (url.pathname.includes("/api/lifestory")) {
  return handleLifeStory(request, env);
}

if (url.pathname.includes("/api/blogs")) {
  return handleBlogs(request, env);
}

if (url.pathname.includes("/api/vedam")) {
  return handleVedam(request, env);
}

if (url.pathname.includes("/api/vazhi-thaniyan")) {
  return handleVazhiThaniyan(request, env);
}

if (url.pathname.includes("/api/munnadi-editor")) {
  return handleMunnadiEditor(request, env);
}


    return new Response("Not Found", { status: 404 });
  }
};

async function handleIndex(request, env) {
  const url = new URL(request.url);

  // DEFAULT LANGUAGE (IMPORTANT)
  const lang = url.searchParams.get("lang") || "ta";

  try {

    const result = await env.db.prepare(`
      SELECT section, content_order, content_text
      FROM page_content_master
      WHERE page_name = 'index' AND lang = ?
      ORDER BY 
        CASE section
          WHEN 'intro' THEN 1
          WHEN 'signature' THEN 2
          WHEN 'credits_heading' THEN 3
          WHEN 'credits' THEN 4
        END,
        content_order
    `).bind(lang).all();

    // STRUCTURED RESPONSE
    const data = {
      intro: [],
      signature: [],
      credits_heading: [],
      credits: []
    };

    result.results.forEach(row => {
      if (!data[row.section]) {
        data[row.section] = [];
      }
      data[row.section].push(row.content_text);
    });

    return new Response(JSON.stringify(data), {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });

  } catch (err) {

    return new Response(JSON.stringify({
      error: "DB error",
      details: err.message
    }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });

  }
}
async function handleThousand(env) {
  try {

    const result = await env.db.prepare(`
      SELECT thousand_id as id, canonical_name as name
      FROM thousands_master
      ORDER BY sequence_no
    `).all();

    return new Response(JSON.stringify(result.results), {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });

  } catch (err) {

    return new Response(JSON.stringify({
      error: "DB error",
      details: err.message
    }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });

  }
}
async function handleSection(request, env) {
  try {

    const url = new URL(request.url);
    const thousand_id = url.searchParams.get("thousand_id");
    const sect = url.searchParams.get("sect") || "T";

    const result = await env.db.prepare(`
  SELECT 
    section_id as id, 
    section_name as name,
    thaniyan_display_mode
    FROM section_master
    WHERE thousand_id = ?
    AND (sect = ? OR sect = 'B')
    ORDER BY section_id
`).bind(thousand_id, sect).all();

    return new Response(JSON.stringify(result.results), {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });

  } catch (err) {

    return new Response(JSON.stringify({
      error: "DB error",
      details: err.message
    }), {
      status: 500,
      headers: {
        "Content-Type": "application/json"
      }
    });

  }
}
async function handlePasuram(request, env) {
  try {

    const url = new URL(request.url);
    const section_id = url.searchParams.get("section_id");

    const result = await env.db.prepare(`
      SELECT 
        p.global_no,
        p.local_pasuram_no,
        p.section_id,
        p.pathu_id,
        p.thirumozhi_id,
        p.double_recital,   -- ✅ ADD THIS LINE
        p.has_audio,
        /* ✅ NAMES */
        s.section_name,

        pm.pathu_name,
        pm.pathu_subunit_name,
        pm.thirumozhi_heading AS pathu_thirumozhi_heading,  -- 🔥 KEY FIX

        tm.thirumozhi_name,
        tm.thirumozhi_heading,

        l.line_no,
        l.line_text,
        l.recital_group

      FROM pasuram_master p

      LEFT JOIN section_master s
        ON p.section_id = s.section_id

      LEFT JOIN pathu_master pm
        ON p.pathu_id = pm.pathu_id

      LEFT JOIN thirumozhi_master tm
        ON p.thirumozhi_id = tm.thirumozhi_id

      JOIN pasuram_line_master l
        ON p.global_no = l.global_no

      WHERE p.section_id = ?

      ORDER BY p.global_no ASC, l.line_no ASC
    `).bind(section_id).all();

    const grouped = {};

    for (const row of result.results) {

      if (!grouped[row.global_no]) {

        grouped[row.global_no] = {
          global_no: row.global_no,
          local_no: row.local_pasuram_no,

          /* ✅ IDs */
          section_id: row.section_id,
          pathu_id: row.pathu_id,
          thirumozhi_id: row.thirumozhi_id,

          /* ✅ NAMES */
          section_name: row.section_name,
          pathu_name: row.pathu_name,
          pathu_subunit_name: row.pathu_subunit_name,
          thirumozhi_name: row.thirumozhi_name,

          double_recital: row.double_recital,   // ✅ ADDED
          has_audio: row.has_audio || 0,

          /* 🔥 FINAL FIX (SMART FALLBACK) */
          thirumozhi_heading:
            row.pathu_thirumozhi_heading || row.thirumozhi_heading || "",

          lines: []
        };
      }

      grouped[row.global_no].lines.push({
        text: row.line_text,
        group: row.recital_group
      });
    }

    return new Response(JSON.stringify(Object.values(grouped)), {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });

  } catch (err) {

    return new Response(JSON.stringify({
      error: "DB error",
      details: err.message
    }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });

  }
}

async function handleThaniyan(request, env) {
  try {

    const url = new URL(request.url);
    const section_id = url.searchParams.get("section_id");
    const sect = url.searchParams.get("sect") || "T";
    const subsect = url.searchParams.get("subsect") || "";

    /* 🟢 SECT SOURCE — thaniyan follows the SECTION, not the caller.
       section_master.sect is B / T / V. For a T or V section the thaniyan
       must use the SECTION's sect (this is what makes a cross-sect voice
       fetch — a T user pulling a V section — return the V global + V section
       thaniyan instead of the caller's T). A 'B' section (the shared 4000)
       has no cross-sect case, so it keeps the caller's sect — unchanged
       behaviour for the list/recital path.
       Sections 52 & 53 (Ahobila Madam works) always take the Kesavarya
       pothu when resolved to V — the Kesavarya thaniyan lives ONLY in
       fixed_text_line_master (fixed_id 8); that path below is untouched. */
    let effectiveSect = sect;
    let effSubsect    = subsect;
    try {
      const secRow = await env.db
        .prepare(`SELECT sect FROM section_master WHERE section_id = ?`)
        .bind(section_id).first();
      if (secRow && (secRow.sect === "T" || secRow.sect === "V")) effectiveSect = secRow.sect;
    } catch (e) { /* fall back to caller sect */ }
    if (effectiveSect === "V" && (String(section_id) === "52" || String(section_id) === "53")) {
      effSubsect = "madam";
    }

    /* 🟢 GLOBAL THANIYAN */
    const globalRes = await env.db.prepare(`
      SELECT 
        tm.thaniyan_id,
        tm.canonical_name,
        tm.section_id,
        tl.line_no,
        tl.line_text,
        tl.line_role,
        tl.line_group,
        tl.prosody_id
      FROM thaniyan_master tm
      JOIN thaniyan_line_master tl
        ON tl.thaniyan_ref = 'global'
        AND (tl.sect = ? OR tl.sect = 'B')
      WHERE tm.thaniyan_type = 'global'
        AND (tm.thaniyan_id = 1 OR tm.thaniyan_id = 33)
        AND (
          (? = 'T' AND tm.thaniyan_id = 1)
          OR
          (? = 'V' AND tm.thaniyan_id = 33)
        )
      ORDER BY tm.thaniyan_id, tl.line_no
    `).bind(effectiveSect, effectiveSect, effectiveSect).all();

    /* 🟢 MADAM (Ahobila) — Kesavarya pothu thaniyan FIRST, then
       Ramanuja Dayapatram (id 33). Synthetic thaniyan_id 0 so the
       group() object (ascending integer keys) keeps it before 33. */
    if (effectiveSect === "V" && effSubsect === "madam") {
      const kes = await env.db.prepare(
        `SELECT line_no, line_text FROM fixed_text_line_master
         WHERE fixed_id = 8 ORDER BY line_no`
      ).all();
      // Heading line + verse lines with real line_role — the renderer only
      // outputs rows whose line_role is title/subhead/line (a null role is skipped).
      const kesRows = [{
        thaniyan_id:    0,
        canonical_name: "பொது தனியன் அஹோபிலமடம்",
        section_id:     null,
        line_no:        0,
        line_text:      "பொது தனியன் — அஹோபிலமடம் (கேஶவார்ய)",
        line_role:      "subhead",
        line_group:     1,
        prosody_id:     null
      }, ...(kes.results || []).map(r => ({
        thaniyan_id:    0,
        canonical_name: "பொது தனியன் அஹோபிலமடம்",
        section_id:     null,
        line_no:        r.line_no,
        line_text:      r.line_text,
        line_role:      "line",
        line_group:     1,
        prosody_id:     null
      }))];
      globalRes.results = [...kesRows, ...(globalRes.results || [])];
    }

    /* 🟢 SECTION THANIYAN */
    const sectionRes = await env.db.prepare(`
      SELECT 
        tm.thaniyan_id,
        tm.canonical_name,
        tm.section_id,
        tl.line_no,
        tl.line_text,
        tl.line_role,
        tl.line_group,
        tl.prosody_id
      FROM thaniyan_master tm
      JOIN thaniyan_line_master tl
        ON tl.thaniyan_ref = ?
        AND (tl.sect = ? OR tl.sect = 'B')
      WHERE tm.section_id = ?
      ORDER BY tm.thaniyan_id, tl.line_no
    `).bind("section_" + section_id, effectiveSect, section_id).all();

    /* 🟢 PROSODY */
    const prosodyRes = await env.db.prepare(`
      SELECT prosody_id, canonical_name_tamil
      FROM prosody_master
    `).all();

    const prosodyMap = {};
    for (const row of prosodyRes.results) {
      prosodyMap[String(row.prosody_id)] = row.canonical_name_tamil;
    }

    /* 🟢 GROUP WITH TYPE */
    function group(rows, type) {
      const grouped = {};
      for (const row of rows) {
        const key = row.thaniyan_id;
        if (!grouped[key]) {
          grouped[key] = {
            thaniyan_id: row.thaniyan_id,
            section_id:  row.section_id,
            title: row.canonical_name,
            lines: [],
            type: type
          };
        }
        grouped[key].lines.push({
          line_no:   row.line_no,
          line_text: row.line_text,
          line_role: row.line_role,
          line_group: row.line_group,
          prosody_id: row.prosody_id
        });
      }
      return Object.values(grouped);
    }

    const finalData = [
      ...group(globalRes.results, "global"),
      ...group(sectionRes.results, "section")
    ];

    // Section-thaniyan audio is one file per section (thaniyan_{section_id}.mp3),
    // shared across all sects. Audio availability is a pure section fact —
    // flag every section-type group when the section has audio, sect-blind.
    // (Global thaniyans stay 0 for now; they'll flag by thaniyan_id when their
    //  own recordings are added later.)
    const audioFlags = await env.db.prepare(
      `SELECT has_audio FROM thaniyan_master WHERE section_id = ?`
    ).bind(section_id).all();
    const sectionHasAudio = (audioFlags.results || []).some(r => r.has_audio);
    for (const t of finalData) {
      t.has_audio = (t.type === "section" && sectionHasAudio) ? 1 : 0;
    }

    return new Response(JSON.stringify({
      thaniyan:   finalData,
      prosodyMap: prosodyMap
    }), {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });

  } catch (err) {
    return new Response(JSON.stringify({
      error:   "DB error",
      details: err.message,
      stack:   err.stack
    }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });
  }
}

async function handlePasuramDisplay(request, env) {
  try {
    const url = new URL(request.url);
    const section_id = url.searchParams.get("section_id");

    /* 🟢 STEP 1 — FETCH DISPLAY DATA (CORRECT FILTERING) */
    const result = await env.db.prepare(`
      SELECT 
        entity_type,
        entity_id,
        meta_key,          -- tag: adivaravu / thalam_pun / song_reference ...
        meta_value,
        sequence_no
      FROM entity_master
      WHERE display_flag = 1
      AND (

        -- 🟢 PASURAM (global range)
        (entity_type = 'pasuram' AND entity_id BETWEEN 
          (SELECT global_no_start FROM section_master WHERE section_id = ?)
          AND
          (SELECT global_no_end FROM section_master WHERE section_id = ?)
        )

        OR

        -- 🟢 PATHU
        (entity_type = 'pathu' AND entity_id IN (
          SELECT pathu_id FROM pathu_master WHERE section_id = ?
        ))

        OR

        -- 🟢 THIRUMOZHI
        (entity_type = 'thirumozhi' AND entity_id IN (
          SELECT thirumozhi_id FROM thirumozhi_master WHERE section_id = ?
        ))

        OR

        -- 🟢 SECTION
        (entity_type = 'section' AND entity_id = ?)

      )
      ORDER BY entity_type, entity_id, sequence_no
    `).bind(
      section_id,
      section_id,
      section_id,
      section_id,
      section_id
    ).all();

    /* 🟢 STEP 2 — THIRUMOZHI → PATHU MAP */
    const thiruRes = await env.db.prepare(`
      SELECT thirumozhi_id, pathu_id
      FROM thirumozhi_master
      WHERE section_id = ?
    `).bind(section_id).all();

    const thirumozhiToPathuMap = {};

    for (const row of thiruRes.results) {
      if (row.pathu_id) {
        thirumozhiToPathuMap[String(row.thirumozhi_id)] = String(row.pathu_id);
      }
    }

    /* 🟢 STEP 3 — FINAL STRUCTURE */
    const map = {
      section: [],
      pathu: {},
      thirumozhi: {},
      pasuram: {}
    };

    for (const row of result.results) {

      const text = row.meta_value;
      if (!text || text.trim() === "") continue;

      /* ================= SECTION ================= */
      if (row.entity_type === "section") {
        map.section.push({
          text,
          order: row.sequence_no
        });
      }

      /* ================= PATHU ================= */
      else if (row.entity_type === "pathu") {
        const pathuId = String(row.entity_id);

        if (!map.pathu[pathuId]) {
          map.pathu[pathuId] = [];
        }

        map.pathu[pathuId].push({
          text,
          order: row.sequence_no
        });
      }

      /* ================= THIRUMOZHI ================= */
      else if (row.entity_type === "thirumozhi") {

        const thiruId = String(row.entity_id);
        const pathuId = thirumozhiToPathuMap[thiruId] || null;

        if (!map.thirumozhi[thiruId]) {
          map.thirumozhi[thiruId] = {
            items: [],
            pathu_id: pathuId
          };
        }

        map.thirumozhi[thiruId].items.push({
          text,
          order: row.sequence_no
        });
      }

      /* ================= PASURAM ================= */
      else if (row.entity_type === "pasuram") {
        const key = String(row.entity_id);

        if (!map.pasuram[key]) {
          map.pasuram[key] = [];
        }

        map.pasuram[key].push({
          text,
          order: row.sequence_no
        });
      }
    }

    /* 🟢 STEP 4 — PROSODY (SAFE ADDITION ONLY) */
    const prosodyScope = await env.db.prepare(`
      SELECT prosody_id, start_global_no, end_global_no
      FROM prosody_scope_map
    `).all();

    const prosodyMaster = await env.db.prepare(`
      SELECT prosody_id, canonical_name_tamil
      FROM prosody_master
    `).all();

    /* 🟢 STEP 5 — ✅ SECTION CLOSING (NEW — SAFE ADD) */
    const sectionClosing = await env.db.prepare(`
      SELECT section_id, closing_text
      FROM section_closing_master
      WHERE section_id = ?
    `).bind(section_id).all();

    /* 🟢 RESPONSE (WRAPPED — NO BREAKAGE) */
    return new Response(JSON.stringify({
      ...map,
      prosodyScope: prosodyScope.results,
      prosodyMaster: prosodyMaster.results,

      // ✅ NEW FIELD
      sectionClosing: sectionClosing.results || []

    }), {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });

  } catch (err) {
    return new Response(JSON.stringify({
      error: "DB error",
      details: err.message,
      stack: err.stack
    }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });
  }
}
async function handleMadal(request, env) {

  try {

    const url = new URL(request.url);
    const section_id = parseInt(url.searchParams.get("section_id"));

    /* 🔥 MAP SECTION → MADAL */
    let madal_id;

    if (section_id == 22 || section_id == 2673) {
      madal_id = 1; // சிறிய திருமடல்
    } 
    else if (section_id == 23 || section_id == 2674) {
      madal_id = 2; // பெரிய திருமடல்
    } 
    else {
      return new Response(JSON.stringify({
        error: "Invalid madal section"
      }), {
        status: 400,
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*"
        }
      });
    }

    /* 🔥 FETCH MADAL UNITS */
    const units = await env.db.prepare(`
      SELECT *
      FROM madal_unit_master
      WHERE madal_id = ?
      ORDER BY couplet_no
    `).bind(madal_id).all();

    /* 🔥 FETCH RECITAL RULES */
    const rules = await env.db.prepare(`
      SELECT *
      FROM madal_recital_rule
      WHERE madal_id = ?
    `).bind(madal_id).all();

    /* 🔥 ✅ ADD THIS BLOCK (DISPLAY + PROSODY + CLOSING) */
    const displayRes = await env.db.prepare(`
      SELECT 
        entity_type,
        entity_id,
        meta_key,          -- tag: adivaravu / thalam_pun / song_reference ...
        meta_value,
        sequence_no
      FROM entity_master
      WHERE display_flag = 1
      AND entity_type = 'section'
      AND entity_id = ?
      ORDER BY sequence_no
    `).bind(section_id).all();

    const prosodyScope = await env.db.prepare(`
      SELECT prosody_id, start_global_no, end_global_no
      FROM prosody_scope_map
    `).all();

    const prosodyMaster = await env.db.prepare(`
      SELECT prosody_id, canonical_name_tamil
      FROM prosody_master
    `).all();

    const sectionClosing = await env.db.prepare(`
      SELECT section_id, closing_text
      FROM section_closing_master
      WHERE section_id = ?
    `).bind(section_id).all();

    /* 🔥 RESPONSE (EXTENDED — SAFE) */
    return new Response(JSON.stringify({
      type: "madal",
      madal_id: madal_id,
      has_audio: await env.db.prepare(
        `SELECT has_audio FROM madal_master WHERE madal_id = ?`
      ).bind(madal_id).first().then(r => r?.has_audio || 0),
      units: units.results,
      rules: rules.results,

      /* ✅ NEW (same structure style) */
      section: displayRes.results || [],
      prosodyScope: prosodyScope.results || [],
      prosodyMaster: prosodyMaster.results || [],
      sectionClosing: sectionClosing.results || []

    }), {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });

  } catch (err) {

    return new Response(JSON.stringify({
      error: "MADAL API ERROR",
      details: err.message
    }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });

  }
}
async function handleKootrirukkai(request, env) {

  try {

    const url = new URL(request.url);
    const section_id = parseInt(url.searchParams.get("section_id"));

    if (section_id != 21 && section_id != 2672) {
      return new Response(JSON.stringify({
        error: "Invalid section"
      }), {
        status: 400,
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*"
        }
      });
    }

    /* 🔥 FETCH LINES */
    const res = await env.db.prepare(`
      SELECT *
      FROM thiruvezhukootrarikkai_master
      ORDER BY line_no
    `).all();

    /* 🔥 ✅ SAME ADDITIONS */
    const displayRes = await env.db.prepare(`
      SELECT 
        entity_type,
        entity_id,
        meta_key,          -- tag: adivaravu / thalam_pun / song_reference ...
        meta_value,
        sequence_no
      FROM entity_master
      WHERE display_flag = 1
      AND entity_type = 'section'
      AND entity_id = ?
      ORDER BY sequence_no
    `).bind(section_id).all();

    const prosodyScope = await env.db.prepare(`
      SELECT prosody_id, start_global_no, end_global_no
      FROM prosody_scope_map
    `).all();

    const prosodyMaster = await env.db.prepare(`
      SELECT prosody_id, canonical_name_tamil
      FROM prosody_master
    `).all();

    const sectionClosing = await env.db.prepare(`
      SELECT section_id, closing_text
      FROM section_closing_master
      WHERE section_id = ?
    `).bind(section_id).all();

    return new Response(JSON.stringify({
      type: "kootrirukkai",
      has_audio: await env.db.prepare(
        `SELECT has_audio FROM thiruvezhukootrarikkai_master
         WHERE global_no = 2672 LIMIT 1`
      ).first().then(r => r?.has_audio || 0),
      lines: res.results,

      /* ✅ NEW */
      section: displayRes.results || [],
      prosodyScope: prosodyScope.results || [],
      prosodyMaster: prosodyMaster.results || [],
      sectionClosing: sectionClosing.results || []

    }), {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });

  } catch (err) {

    return new Response(JSON.stringify({
      error: "KOOTRIRUKKAI API ERROR",
      details: err.message
    }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });

  }
}
async function handleFullAPI(url, env) {
  try {

    const view = url.searchParams.get("view");
    const thousandParam = url.searchParams.get("thousand");
    const treeSect = url.searchParams.get("sect") || "T"; // must be declared early — used in multiple queries

    const thRes = await env.db.prepare(`
      SELECT 
        thousand_id AS id,
        canonical_name AS name,
        sequence_no,
        closing_text
      FROM thousands_master
      ORDER BY sequence_no
    `).all();

     // 🔥 STEP 1: GET PROSODY MASTER
const prosodyMasterRes = await env.db.prepare(`
  SELECT prosody_id, canonical_name_tamil
  FROM prosody_master
`).all();

// 🔥 PROSODY SCOPE (ADD HERE)
const prosodyScopeRes = await env.db.prepare(`
  SELECT prosody_id, start_global_no, end_global_no
  FROM prosody_scope_map
`).all();



      // 🟢 GLOBAL THANIYAN (SAFE — DOES NOT AFFECT ANYTHING)
const globalThaniyanRes = await env.db.prepare(`
  SELECT 
    tm.thaniyan_id,
    tm.canonical_name,
    tl.line_no,
    tl.line_text,
    tl.line_role,
    tl.line_group,
    tl.prosody_id
  FROM thaniyan_master tm
  JOIN thaniyan_line_master tl
    ON tl.thaniyan_ref = 'global'
    AND (tl.sect = ? OR tl.sect = 'B')
  WHERE tm.thaniyan_type = 'global'
    AND (
      (? = 'T' AND tm.thaniyan_id = 1)
      OR
      (? = 'V' AND tm.thaniyan_id = 33)
    )
  ORDER BY tm.thaniyan_id, tl.line_no
`).bind(treeSect, treeSect, treeSect).all();

    // 🟢 STEP 2 (PUT THIS RIGHT HERE)
const globalThaniyan = groupThaniyan(globalThaniyanRes.results);

    const secRes = await env.db.prepare(`
      SELECT 
        section_id AS id,
        section_name AS name,
        thousand_id,
        thaniyan_display_mode
      FROM section_master
      WHERE (sect = ? OR sect = 'B')
      ORDER BY thousand_id, section_id
    `).bind(treeSect).all();

    const thousands = thRes.results || [];
    const sections = secRes.results || [];

    const result = {
  global_thaniyan: globalThaniyan,
  thousands: [],
  prosodyMaster: prosodyMasterRes.results,
  prosodyScope: prosodyScopeRes.results   // 🔥 ADD THIS LINE
};

    for (const th of thousands) {

      if (view !== "4000" && thousandParam && th.id != thousandParam) continue;

      const thObj = {
        id: th.id,
        name: th.name,
        sections: []
      };

      const thSections = sections.filter(s => s.thousand_id === th.id);

      for (const sec of thSections) {

       // 🟢 SECTION THAN IYAN (ADD THIS EXACTLY HERE)
const sectionThaniyanRes = await env.db.prepare(`
  SELECT 
    tm.thaniyan_id,
    tm.canonical_name,
    tl.line_no,
    tl.line_text,
    tl.line_role,
    tl.line_group,
    tl.prosody_id
  FROM thaniyan_master tm
  JOIN thaniyan_line_master tl
    ON tl.thaniyan_ref = ?
  WHERE tm.section_id = ?
  ORDER BY tm.thaniyan_id, tl.line_no
`).bind("section_" + sec.id, sec.id).all();

   // ✅ ADD THIS LINE
  const sectionThaniyan = groupThaniyan(sectionThaniyanRes.results);


        const pasuramRes = await env.db.prepare(`
  SELECT 
  p.global_no,
  p.local_pasuram_no,
  p.section_id,
  p.pathu_id,
  p.thirumozhi_id,
  p.double_recital,
  p.has_audio,

  -- ✅ PATHU (PRIMARY)
  pm.pathu_name,
  pm.pathu_subunit_name,
  pm.thirumozhi_heading AS pathu_thirumozhi_heading,
  pm.sub_unit_no,

  -- ✅ STANDALONE (SAFE FALLBACK)
  tm.thirumozhi_name,
  tm.thirumozhi_heading AS standalone_heading,
  0 AS standalone_subunit_no,

  -- ✅ LINES
  l.line_no,
  l.line_text,
  l.recital_group

FROM pasuram_master p

LEFT JOIN pathu_master pm
  ON p.pathu_id = pm.pathu_id

LEFT JOIN thirumozhi_master tm
  ON p.thirumozhi_id = tm.thirumozhi_id

JOIN pasuram_line_master l
  ON p.global_no = l.global_no

WHERE p.global_no BETWEEN
  (SELECT global_no_start FROM section_master WHERE section_id = ?)
  AND
  (SELECT global_no_end FROM section_master WHERE section_id = ?)

ORDER BY 
  p.global_no,
  l.line_no
`).bind(sec.id, sec.id).all();

 // 🔥 ADD THIS BLOCK HERE (IMPORTANT)
const pasurams = (pasuramRes.results || []).map(row => {

  const heading =
    row.pathu_thirumozhi_heading ||
    row.standalone_heading ||
    row.pathu_subunit_name ||
    "";

  const subUnit =
    row.sub_unit_no ||
    row.standalone_subunit_no ||
    0;

  return {
    ...row,

    // ✅ STANDARDIZED FIELDS (RENDERER DEPENDS ON THIS)
    thirumozhi_heading: heading,
    sub_unit_no: subUnit
  };
});

console.log("PASURAM SAMPLE:", pasurams[0]);
// 🟢 DISPLAY (reuse your working logic)
const displayRes = await env.db.prepare(`
  SELECT 
    entity_type,
    entity_id,
    meta_key,          -- tag: adivaravu / thalam_pun / song_reference ...
    meta_value,
    sequence_no
  FROM entity_master
  WHERE display_flag = 1
AND (
  entity_type = 'pasuram'
  OR
  (entity_type = 'pathu' AND entity_id IN (
    SELECT pathu_id FROM pathu_master WHERE section_id = ?
  ))
  OR
  (entity_type = 'thirumozhi' AND entity_id IN (
    SELECT thirumozhi_id FROM thirumozhi_master WHERE section_id = ?
  ))
  OR
  (entity_type = 'section' AND entity_id = ?)
)
`).bind(
  sec.id,
  sec.id,
  sec.id
).all();

     const displayMap = {};

displayRes.results.forEach(item => {
  const key = `${item.entity_type}_${item.entity_id}`;
  if (!displayMap[key]) displayMap[key] = [];
  displayMap[key].push(item);
});

function getDisplay(entityType, entityId) {
  return displayMap[`${entityType}_${entityId}`] || [];
}


// 🟢 PROSODY
const prosodyScope = await env.db.prepare(`
  SELECT prosody_id, start_global_no, end_global_no
  FROM prosody_scope_map
`).all();

const prosodyMaster = await env.db.prepare(`
  SELECT prosody_id, canonical_name_tamil
  FROM prosody_master
`).all();


// 🟢 SECTION CLOSING
const sectionClosing = await env.db.prepare(`
  SELECT section_id, closing_text
  FROM section_closing_master
  WHERE section_id = ?
`).bind(sec.id).all();

        const secObj = {
  id: sec.id,
  name: sec.name,
  thaniyan_mode: sec.thaniyan_display_mode || 0,

  thaniyan: sectionThaniyan,   // ✅ ADD THIS LINE

  pasuram: pasurams,

  display: displayRes.results || [],
  prosodyScope: prosodyScope.results || [],
  prosodyMaster: prosodyMaster.results || [],
  sectionClosing: sectionClosing.results || []
};

        thObj.sections.push(secObj);
      }

      result.thousands.push(thObj);
    }
    
     // 🟢 GROUP THAN IYAN FUNCTION (ADD HERE)
function groupThaniyan(rows) {

  const grouped = {};

  for (const row of rows) {

    const key = row.thaniyan_id;

    if (!grouped[key]) {
      grouped[key] = {
        thaniyan_id: row.thaniyan_id,
        section_id:  row.section_id,
        title: row.canonical_name,
        has_audio: row.has_audio || 0,
        lines: []
      };
    }

    grouped[key].lines.push({
      line_no: row.line_no,
      line_text: row.line_text,
      line_role: row.line_role,
      line_group: row.line_group,
      prosody_id: row.prosody_id
    });
  }

  return Object.values(grouped);
}

    // 🔥 MADAL
const madal = await env.db.prepare(`
  SELECT * FROM madal_unit_master
  ORDER BY madal_id, couplet_no
`).all();

// 🔥 KOOTRIRUKKAI
const kootrirukkai = await env.db.prepare(`
  SELECT * FROM thiruvezhukootrarikkai_master
  ORDER BY line_no
`).all();

// ✅ ADD THESE 2 LINES RIGHT HERE
result.madal = madal.results || [];
result.kootrirukkai = kootrirukkai.results || [];


    return new Response(JSON.stringify(result), {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });

  } catch (err) {
    return new Response(JSON.stringify({
      error: err.message
    }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });
  }
}

async function handleAnchorMap(request, env) {
  try {

    const url = new URL(request.url);
    const thousand_id = url.searchParams.get("thousand_id") || 1;

    const result = await env.db.prepare(`
      SELECT 
        section_id,              -- 🔥 REQUIRED
        type,
        ref_id,
        canonical_text,
        pathu_name,
        subunit_name,
        thirumozhi_heading,
        thousand_id,             -- 🔥 useful for future
        thousand_anchor_no,
        global_anchor_no
      FROM anchor_map
      WHERE thousand_id = ?
      ORDER BY global_anchor_no   -- 🔥 IMPORTANT FIX
    `)
    .bind(thousand_id)
    .all();

    return new Response(JSON.stringify(result.results), {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });

  } catch (err) {

    return new Response(JSON.stringify({
      error: "ANCHOR MAP ERROR",
      details: err.message
    }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });

  }
}
// ── Koil pathu list — single source of truth for all surfaces ──────
// Same flag-free tag query recitalworker and azhwar-recital use.
// Deliberately NOT via handleEntitySearch: the வடகலை koil tags carry
// search_flag=0 / meta_category='koil' so they never pollute voice
// search, and entity-search would therefore never return them.
// sect: T (base tag) | V (வடகலை tag) | ALL (union — combined koil).
async function handleKoilPathus(request, env) {
  const hdrs = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" };
  try {
    const url  = new URL(request.url);
    const sub  = (url.searchParams.get("sub") || "THIRUMOZHI").toUpperCase();
    const sect = (url.searchParams.get("sect") || "T").toUpperCase();

    const base = sub === "THIRUVAIMOZHI" ? "கோயில் திருவாய்மொழி" : "கோயில் திருமொழி";
    const groupsWanted =
      sect === "ALL" ? ["T", "V"] : (sect === "V" ? ["V"] : ["T"]);

    // Per-sect groups with names + canonical position — feeds the
    // setup checkbox modals directly (no extra lookup needed there).
    const groups = {};
    for (const g of groupsWanted) {
      const tag = g === "V" ? "வடகலை " + base : base;
      const res = await env.db.prepare(
        `SELECT em.entity_id AS pathu_id,
                pm.pathu_name, pm.pathu_subunit_name, pm.thirumozhi_heading,
                pm.section_id,
                MIN(pm.global_no_start) AS global_no_start,
                MAX(pm.global_no_end)   AS global_no_end,
                (SELECT MIN(p2.pathu_id) FROM pathu_master p2
                 WHERE p2.section_id = pm.section_id
                   AND p2.pathu_no   = pm.pathu_no) AS parent_pathu_id
         FROM entity_master em
         JOIN pathu_master pm ON pm.pathu_id = em.entity_id
         WHERE em.entity_type='pathu' AND em.meta_key='tag' AND em.meta_value=?
         GROUP BY em.entity_id
         ORDER BY MIN(pm.global_no_start)`
      ).bind(tag).all();
      groups[g] = (res.results || []).map(r => {
        // People know koil thirumozhis by their heading (first-line name),
        // so it leads; canonical numbering follows (mandatory reference).
        const num = [r.pathu_name, r.pathu_subunit_name].filter(Boolean).join(" — ");
        return {
          pathu_id:        Number(r.pathu_id),
          // Parent pathu group id (MIN pathu_id of the pathu_no group) —
          // same key full-pathu selections use, so parent/child conflict
          // rules in the setup UIs can see koil children.
          parent_pathu_id: Number(r.parent_pathu_id),
          label:           r.thirumozhi_heading ? `${r.thirumozhi_heading} — ${num}` : num,
          section_id:      r.section_id,
          global_no_start: r.global_no_start,
          global_no_end:   r.global_no_end
        };
      });
    }

    const idSet = new Set();
    for (const g of groupsWanted)
      for (const p of groups[g]) idSet.add(p.pathu_id);

    return new Response(JSON.stringify({
      sub, sect,
      section_id: sub === "THIRUVAIMOZHI" ? 26 : 11,
      pathu_ids:  [...idSet].sort((a, b) => a - b),
      groups
    }), { headers: hdrs });

  } catch (err) {
    return new Response(JSON.stringify({ error: "DB error", details: err.message }),
      { status: 500, headers: hdrs });
  }
}

async function handleEntitySearch(request, env) {
  try {
    const url  = new URL(request.url);
    const tag  = url.searchParams.get("tag");
    const type = url.searchParams.get("type");

    // ── Star pasuram lookup: ?tag=அஸ்வினி நட்சத்திர பாசுரங்கள்&type=pathu ──
    if (tag && type) {
      const res = await env.db.prepare(`
        SELECT em.entity_id,
               pm.section_id,
               pm.pathu_name,
               pm.pathu_subunit_name,
               s.section_name
        FROM   entity_master em
        JOIN   pathu_master pm   ON em.entity_id   = pm.pathu_id
        JOIN   section_master s  ON pm.section_id  = s.section_id
        WHERE  em.entity_type = ?
          AND  em.meta_value  = ?
          AND  em.meta_key    = 'tag'
          AND  (em.search_flag = 1 OR em.meta_category = 'search')
        ORDER  BY pm.section_id, pm.pathu_id
      `).bind(type, tag).all();

      return new Response(JSON.stringify(res.results || []), {
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*"
        }
      });
    }

    // ── Original behaviour: return all search tags ──
    const result = await env.db.prepare(`
      SELECT entity_type, entity_id, meta_key, meta_value
      FROM   entity_master
      WHERE  meta_category = 'search'
        AND  search_flag   = 1
        AND  meta_key      = 'tag'
    `).all();

    return new Response(JSON.stringify(result.results || []), {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });

  } catch (err) {
    return new Response(JSON.stringify({
      error: "DB error", details: err.message
    }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });
  }
}


// ── Star Pasuram: returns ALL entity types for a star ────────
async function handleStarPasuram(request, env) {
  try {
    const url  = new URL(request.url);
    const star = url.searchParams.get("star");

    if (!star) {
      const res = await env.db.prepare(`
        SELECT DISTINCT meta_value AS star
        FROM   entity_master
        WHERE  entity_type  = 'pathu'
          AND  meta_key     = 'tag'
          AND  meta_category = 'search'
        ORDER  BY meta_value
      `).all();
      return new Response(JSON.stringify(res.results || []), {
        headers: { "Content-Type":"application/json","Access-Control-Allow-Origin":"*" }
      });
    }

    const tag = star + " நட்சத்திர பாசுரங்கள்";

    // ── pathu level ──────────────────────────────────────────
    const pathuRes = await env.db.prepare(`
      SELECT em.entity_id AS id,
             pm.section_id, pm.pathu_name, s.section_name
      FROM   entity_master em
      JOIN   pathu_master pm  ON em.entity_id  = pm.pathu_id
      JOIN   section_master s ON pm.section_id = s.section_id
      WHERE  em.entity_type = 'pathu'
        AND  em.meta_key    = 'tag'
        AND  em.meta_value  = ?
        AND  em.meta_category = 'search'
      ORDER  BY pm.section_id, pm.pathu_id
    `).bind(tag).all();

    // ── section level (full section) ─────────────────────────
    const secRes = await env.db.prepare(`
      SELECT em.entity_id AS section_id, s.section_name
      FROM   entity_master em
      JOIN   section_master s ON em.entity_id = s.section_id
      WHERE  em.entity_type = 'section'
        AND  em.meta_key    = 'tag'
        AND  em.meta_value  = ?
        AND  em.meta_category = 'search'
      ORDER  BY em.entity_id
    `).bind(tag).all();

    // ── thirumozhi level ─────────────────────────────────────
    const thiruRes = await env.db.prepare(`
      SELECT em.entity_id AS thirumozhi_id,
             tm.section_id, tm.thirumozhi_name,
             tm.thirumozhi_heading, s.section_name
      FROM   entity_master em
      JOIN   thirumozhi_master tm ON em.entity_id  = tm.thirumozhi_id
      JOIN   section_master s     ON tm.section_id = s.section_id
      WHERE  em.entity_type = 'thirumozhi'
        AND  em.meta_key    = 'tag'
        AND  em.meta_value  = ?
        AND  em.meta_category = 'search'
      ORDER  BY tm.section_id, tm.thirumozhi_id
    `).bind(tag).all();

    // ── individual pasuram level ─────────────────────────────
    const pasuramRes = await env.db.prepare(`
      SELECT em.entity_id AS global_no,
             pm.section_id, s.section_name
      FROM   entity_master em
      JOIN   pasuram_master pm ON em.entity_id  = pm.global_no
      JOIN   section_master s  ON pm.section_id = s.section_id
      WHERE  em.entity_type = 'pasuram'
        AND  em.meta_key    = 'tag'
        AND  em.meta_value  = ?
        AND  em.meta_category = 'search'
      ORDER  BY pm.section_id, pm.global_no
    `).bind(tag).all();

    return new Response(JSON.stringify({
      pathus:     pathuRes.results   || [],
      sections:   secRes.results     || [],
      thirumozhi: thiruRes.results   || [],
      pasurams:   pasuramRes.results || []
    }), {
      headers: { "Content-Type":"application/json","Access-Control-Allow-Origin":"*" }
    });

  } catch (err) {
    return new Response(JSON.stringify({ error:"DB error", details:err.message }), {
      status: 500,
      headers: { "Content-Type":"application/json","Access-Control-Allow-Origin":"*" }
    });
  }
}

// ====================================================================

const KOIL_SECTION_MAP = {
  "koil_thirumozhi":    11,
  "koil_thiruvaimozhi": 26
};

// =============================================================
// COMPLETE handleAzhwarRecital — replace existing in worker.js
// Display structure matches handlePasuramDisplay exactly:
//   s.display = { section:[], pathu:{}, thirumozhi:{}, pasuram:{} }
// Sections 21/22/23 handled as madal/kootrirukkai
// Pasuram display_items = pasuram level only (NOT merged)
// =============================================================

// =============================================================
// COMPLETE handleAzhwarRecital — replace existing in worker.js
// Display structure matches handlePasuramDisplay exactly:
//   s.display = { section:[], pathu:{}, thirumozhi:{}, pasuram:{} }
// Sections 21/22/23 handled as madal/kootrirukkai
// Pasuram display_items = pasuram level only (NOT merged)
// =============================================================

async function handleAzhwarRecital(request, env) {
  try {
    const url      = new URL(request.url);
    const authorId = url.searchParams.get("author_id");
    const sect     = url.searchParams.get("sect") || "T";
    const hdrs     = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" };

    if (!authorId) return new Response(JSON.stringify([]), { headers: hdrs });

    // ── MASTER ───────────────────────────────────────────────
    const master = await env.db.prepare(`
      SELECT recital_id, tamil_name, notes
      FROM   author_birth_recital_master
      WHERE  author_id = ?
    `).bind(authorId).first();

    if (!master) return new Response(JSON.stringify([]), { headers: hdrs });

    // ── SEQUENCE ─────────────────────────────────────────────
    const seqRes = await env.db.prepare(`
      SELECT sequence_no, entity_type, entity_id, is_dual_recital, is_optional, sect, phase, recurrence
      FROM   author_birth_recital_sequence
      WHERE  recital_id = ?
      ORDER  BY sequence_no
    `).bind(master.recital_id).all();

    const seqRowsAll = seqRes.results || [];

    // Filter by sect FIRST — this is the actual gate on which sequence
    // rows apply to this user at all. 'ALL' rows always pass through
    // regardless of the requested sect.
    const seqRows = seqRowsAll.filter(r => r.sect === sect || r.sect === "ALL");

    const pasuramIds  = [...new Set(seqRows.filter(r => r.entity_type === "pasuram")           .map(r => r.entity_id))];
    const thaniyanIds = [...new Set(seqRows.filter(r => r.entity_type === "thaniyan")          .map(r => r.entity_id))];
    const sectionIds  = [...new Set(seqRows.filter(r => r.entity_type === "section")           .map(r => r.entity_id))];
    const fixedIds    = [...new Set(seqRows.filter(r => r.entity_type === "fixed_text")        .map(r => r.entity_id))];
    // Madam viewers: Kesavarya (fixed_id 8) is injected before every
    // Vadagalai pothu thaniyan (thaniyan_id 33) — ensure 8 is hydrated.
    const subsectParam = url.searchParams.get("subsect") || "";
    if (subsectParam === "madam" && !fixedIds.includes(8)) fixedIds.push(8);
    const vazhiIds    = [...new Set(seqRows.filter(r => r.entity_type === "vazhi_thirunamam")  .map(r => r.entity_id))];
    const madalIds    = [...new Set(seqRows.filter(r => r.entity_type === "madal_sattrumurai") .map(r => r.entity_id))];
    const pathuIds    = [...new Set(seqRows.filter(r => r.entity_type === "pathu")             .map(r => r.entity_id))];
    const thiruIds    = [...new Set(seqRows.filter(r => r.entity_type === "thirumozhi")        .map(r => r.entity_id))];

    // ── PROSODY MASTER + SCOPE ───────────────────────────────
    const prosodyMasterRes = await env.db.prepare(
      `SELECT prosody_id, canonical_name_tamil FROM prosody_master`
    ).all();
    const prosodyMaster = {};
    for (const r of prosodyMasterRes.results || [])
      prosodyMaster[r.prosody_id] = r.canonical_name_tamil;

    const prosodyScopes = (await env.db.prepare(
      `SELECT prosody_id, start_global_no, end_global_no FROM prosody_scope_map`
    ).all()).results || [];

    function getProsodyName(globalNo) {
      const n = Number(globalNo);
      const s = prosodyScopes.find(s =>
        n >= Number(s.start_global_no) && n <= Number(s.end_global_no)
      );
      return s ? (prosodyMaster[s.prosody_id] || "") : "";
    }

    // ── HELPER: buildDisplayMap — identical to handlePasuramDisplay ──
    // Returns { section:[], pathu:{}, thirumozhi:{}, pasuram:{} }
    async function buildDisplayMap(sid) {
      const result = await env.db.prepare(`
        SELECT entity_type, entity_id, meta_key, meta_value, sequence_no
        FROM entity_master
        WHERE display_flag = 1 AND (
          (entity_type = 'pasuram' AND entity_id BETWEEN
            (SELECT global_no_start FROM section_master WHERE section_id = ?)
            AND (SELECT global_no_end FROM section_master WHERE section_id = ?))
          OR (entity_type = 'pathu' AND entity_id IN (
            SELECT pathu_id FROM pathu_master WHERE section_id = ?))
          OR (entity_type = 'thirumozhi' AND entity_id IN (
            SELECT thirumozhi_id FROM thirumozhi_master WHERE section_id = ?))
          OR (entity_type = 'section' AND entity_id = ?)
        )
        ORDER BY entity_type, entity_id, sequence_no
      `).bind(sid, sid, sid, sid, sid).all();

      const thiruRes = await env.db.prepare(
        `SELECT thirumozhi_id, pathu_id FROM thirumozhi_master WHERE section_id = ?`
      ).bind(sid).all();
      const t2p = {};
      for (const r of thiruRes.results || [])
        if (r.pathu_id) t2p[String(r.thirumozhi_id)] = String(r.pathu_id);

      const map = { section: [], pathu: {}, thirumozhi: {}, pasuram: {} };
      for (const row of result.results || []) {
        const text = row.meta_value;
        if (!text || !text.trim()) continue;
        if (row.entity_type === "section") {
          map.section.push({ text, order: row.sequence_no });
        } else if (row.entity_type === "pathu") {
          const k = String(row.entity_id);
          if (!map.pathu[k]) map.pathu[k] = [];
          map.pathu[k].push({ text, order: row.sequence_no });
        } else if (row.entity_type === "thirumozhi") {
          const k = String(row.entity_id);
          if (!map.thirumozhi[k]) map.thirumozhi[k] = { items: [], pathu_id: t2p[k] || null };
          map.thirumozhi[k].items.push({ text, order: row.sequence_no });
        } else if (row.entity_type === "pasuram") {
          const k = String(row.entity_id);
          if (!map.pasuram[k]) map.pasuram[k] = [];
          map.pasuram[k].push({ text, order: row.sequence_no });
        }
      }
      return map;
    }

    // ── PASURAM MAP (standalone pasurams in sequence) ────────
    const pasuramMap = {};

    if (pasuramIds.length) {
      const pmRows = await _inQuery(env, pasuramIds,
        `SELECT global_no, local_pasuram_no, section_id,
                pathu_id, thirumozhi_id, double_recital
         FROM pasuram_master WHERE global_no IN (__IN__)`);

      const linesRows = await _inQuery(env, pasuramIds,
        `SELECT global_no, line_no, line_text, recital_group
         FROM pasuram_line_master WHERE global_no IN (__IN__)
         ORDER BY global_no, line_no`);

      const dispRows = await _inQuery(env, pasuramIds,
        `SELECT entity_id, meta_key, meta_value, sequence_no
         FROM entity_master
         WHERE entity_type='pasuram' AND display_flag=1 AND entity_id IN (__IN__)
         ORDER BY entity_id, sequence_no`);

      const uniqueSectionIds = [...new Set(pmRows.map(r => r.section_id))];
      const sectionEndRows   = await _inQuery(env, uniqueSectionIds,
        `SELECT section_id, global_no_end FROM section_master WHERE section_id IN (__IN__)`);
      const sectionEndMap = {};
      for (const r of sectionEndRows) sectionEndMap[r.section_id] = Number(r.global_no_end);

      const closingRows = await _inQuery(env, uniqueSectionIds,
        `SELECT section_id, closing_text FROM section_closing_master WHERE section_id IN (__IN__)`);
      const closingMap = {};
      for (const r of closingRows) closingMap[r.section_id] = r.closing_text || "";

      const linesMap = {};
      for (const l of linesRows) {
        if (!linesMap[l.global_no]) linesMap[l.global_no] = [];
        linesMap[l.global_no].push({ text: l.line_text, group: l.recital_group });
      }
      const dispMap = {};
      for (const d of dispRows) {
        if (!dispMap[d.entity_id]) dispMap[d.entity_id] = [];
        dispMap[d.entity_id].push({ key: d.meta_key, text: d.meta_value });
      }

      for (const pm of pmRows) {
        const isLast = Number(pm.global_no) === sectionEndMap[pm.section_id];
        pasuramMap[pm.global_no] = {
          global_no:      pm.global_no,
          local_no:       pm.local_pasuram_no,
          section_id:     pm.section_id,
          pathu_id:       pm.pathu_id,
          thirumozhi_id:  pm.thirumozhi_id,
          double_recital: pm.double_recital,
          lines:          linesMap[pm.global_no] || [],
          display_items:  dispMap[pm.global_no]  || [],  // pasuram level only
          prosody:        getProsodyName(pm.global_no),
          closing_text:   isLast ? (closingMap[pm.section_id] || "") : ""
        };
      }
    }

    // ── THANIYAN MAP ─────────────────────────────────────────
    const thaniyanMap = {};

    if (thaniyanIds.length) {
      // Fixed: derive thaniyan_ref from thaniyan_master.thaniyan_type/section_id directly,
      // not via arithmetic (thaniyan_id - 1) which broke once Vadagalai thaniyan_ids
      // (33 = global, 34-53 = Desika sections) were added — they don't follow the old
      // sequential 1:1 mapping with section_id.
      const tmRows = await _inQuery(env, thaniyanIds,
        `SELECT thaniyan_id, canonical_name, thaniyan_type, section_id
         FROM thaniyan_master WHERE thaniyan_id IN (__IN__)`);

      const REF_MAP = {};
      for (const t of tmRows)
        REF_MAP[t.thaniyan_id] = t.thaniyan_type === 'global'
          ? 'global'
          : `section_${t.section_id}`;

      const refs   = Object.values(REF_MAP);
      const tlRowsAll = await _inQuery(env, refs,
        `SELECT thaniyan_ref, line_no, line_text, line_role, line_group, prosody_id, sect
         FROM thaniyan_line_master WHERE thaniyan_ref IN (__IN__)
         ORDER BY thaniyan_ref, line_no`);
      const tlRows = tlRowsAll.filter(r => r.sect === sect || r.sect === 'B');

      const linesByRef = {};
      for (const l of tlRows) {
        if (!linesByRef[l.thaniyan_ref]) linesByRef[l.thaniyan_ref] = [];
        linesByRef[l.thaniyan_ref].push(l);
      }
      for (const tm of tmRows) {
        const ref = REF_MAP[tm.thaniyan_id];
        thaniyanMap[tm.thaniyan_id] = {
          thaniyan_id: tm.thaniyan_id,
          title:       tm.canonical_name || "",
          ref,
          lines: (linesByRef[ref] || []).map(l => ({
            ...l,
            prosody_name: l.prosody_id ? (prosodyMaster[l.prosody_id] || "") : ""
          }))
        };
      }
    }

    // ── SECTION MAP ──────────────────────────────────────────
    const sectionMap = {};

    if (sectionIds.length) {
      const smRows = await _inQuery(env, sectionIds,
        `SELECT section_id, section_name, global_no_start, global_no_end
         FROM section_master WHERE section_id IN (__IN__)`);

      for (const sm of smRows) {
        const sid = sm.section_id;

        // ── Section 21: திருவெழுகூற்றிருக்கை ──
        if (sid === 21) {
          const lines  = await env.db.prepare(
            `SELECT line_no, line_text, dual_recital
             FROM thiruvezhukootrarikkai_master ORDER BY line_no`
          ).all();
          const dispMap = await buildDisplayMap(sid);
          const closing = await env.db.prepare(
            `SELECT closing_text FROM section_closing_master WHERE section_id=?`
          ).bind(sid).first();
          sectionMap[sid] = {
            section_id:   sid, display_name: sm.section_name,
            section_type: "kootrirukkai",
            display:      dispMap,
            closing_text: closing?.closing_text || "",
            lines:        lines.results || []
          };
          continue;
        }

        // ── Sections 22/23: சிறிய/பெரிய திருமடல் ──
        if (sid === 22 || sid === 23) {
          const madalId = sid === 22 ? 1 : 2;
          const units   = await env.db.prepare(
            `SELECT * FROM madal_unit_master WHERE madal_id=? ORDER BY couplet_no`
          ).bind(madalId).all();
          const rules   = await env.db.prepare(
            `SELECT * FROM madal_recital_rule WHERE madal_id=?`
          ).bind(madalId).all();
          const dispMap = await buildDisplayMap(sid);
          const closing = await env.db.prepare(
            `SELECT closing_text FROM section_closing_master WHERE section_id=?`
          ).bind(sid).first();
          sectionMap[sid] = {
            section_id:   sid, display_name: sm.section_name,
            section_type: "madal", madal_id: madalId,
            display:      dispMap,
            closing_text: closing?.closing_text || "",
            units:        units.results || [],
            rules:        rules.results || []
          };
          continue;
        }

        // ── Normal sections ──
        const dispMap = await buildDisplayMap(sid);
        const closing = await env.db.prepare(
          `SELECT closing_text FROM section_closing_master WHERE section_id=?`
        ).bind(sid).first();

        const pasuramsRes = await env.db.prepare(`
          SELECT p.global_no, p.local_pasuram_no, p.section_id,
                 p.pathu_id, p.thirumozhi_id, p.double_recital, p.has_audio,
                 pm.pathu_name, pm.pathu_subunit_name,
                 COALESCE(pm.thirumozhi_heading, tm.thirumozhi_heading) AS thirumozhi_heading,
                 tm.thirumozhi_name
          FROM pasuram_master p
          LEFT JOIN pathu_master pm ON p.pathu_id = pm.pathu_id
          LEFT JOIN thirumozhi_master tm ON p.thirumozhi_id = tm.thirumozhi_id
          WHERE p.section_id=? ORDER BY p.global_no
        `).bind(sid).all();

        const secPasuramIds = (pasuramsRes.results || []).map(r => r.global_no);
        let pasurams = [];

        if (secPasuramIds.length) {
          const secLinesRows = await _inQuery(env, secPasuramIds,
            `SELECT global_no, line_no, line_text, recital_group
             FROM pasuram_line_master WHERE global_no IN (__IN__)
             ORDER BY global_no, line_no`);

          const secLinesMap = {};
          for (const l of secLinesRows) {
            if (!secLinesMap[l.global_no]) secLinesMap[l.global_no] = [];
            secLinesMap[l.global_no].push({ text: l.line_text, group: l.recital_group });
          }

          pasurams = (pasuramsRes.results || []).map(p => ({
            global_no:           p.global_no,
            local_no:            p.local_pasuram_no,
            section_id:          p.section_id,
            pathu_id:            p.pathu_id,
            thirumozhi_id:       p.thirumozhi_id,
            double_recital:      p.double_recital,
            pathu_name:          p.pathu_name          || "",
            pathu_subunit_name:  p.pathu_subunit_name  || "",
            thirumozhi_heading:  p.thirumozhi_heading  || "",
            thirumozhi_name:     p.thirumozhi_name     || "",
            lines:               secLinesMap[p.global_no] || [],
            prosody:             getProsodyName(p.global_no),
            closing_text:        Number(p.global_no) === Number(sm.global_no_end)
                                   ? (closing?.closing_text || "") : ""
          }));
        }

        sectionMap[sid] = {
          section_id:   sid,
          display_name: sm.section_name || "",
          section_type: "normal",
          closing_text: closing?.closing_text || "",
          display:      dispMap,  // { section:[], pathu:{}, thirumozhi:{}, pasuram:{} }
          pasurams
        };
      }
    }

    // ── PATHU + THIRUMOZHI MAPS ──────────────────────────────
    // First-class pathu/thirumozhi sequence items (admin data entry:
    // one row per pathu/thirumozhi instead of individual global numbers).
    // Content shape is IDENTICAL to a normal section so the frontend
    // renders it through the existing section branch unchanged.
    // Ruling: subset recitals show adivaravu only — closing_text is
    // always "" (no "முற்றிற்று" for a pathu/thirumozhi subset).
    async function _buildUnitContent(whereCol, unitId, sectionId, unitName) {
      const sm = await env.db.prepare(
        `SELECT section_id, section_name FROM section_master WHERE section_id = ?`
      ).bind(sectionId).first();
      if (!sm) return null;

      const dispMap = await buildDisplayMap(sectionId);

      const pasuramsRes = await env.db.prepare(`
        SELECT p.global_no, p.local_pasuram_no, p.section_id,
               p.pathu_id, p.thirumozhi_id, p.double_recital, p.has_audio,
               pm.pathu_name, pm.pathu_subunit_name,
               COALESCE(pm.thirumozhi_heading, tm.thirumozhi_heading) AS thirumozhi_heading,
               tm.thirumozhi_name
        FROM pasuram_master p
        LEFT JOIN pathu_master pm ON p.pathu_id = pm.pathu_id
        LEFT JOIN thirumozhi_master tm ON p.thirumozhi_id = tm.thirumozhi_id
        WHERE p.${whereCol} = ? ORDER BY p.global_no
      `).bind(unitId).all();

      const unitPasuramIds = (pasuramsRes.results || []).map(r => r.global_no);
      let pasurams = [];

      if (unitPasuramIds.length) {
        const unitLinesRows = await _inQuery(env, unitPasuramIds,
          `SELECT global_no, line_no, line_text, recital_group
           FROM pasuram_line_master WHERE global_no IN (__IN__)
           ORDER BY global_no, line_no`);

        const unitLinesMap = {};
        for (const l of unitLinesRows) {
          if (!unitLinesMap[l.global_no]) unitLinesMap[l.global_no] = [];
          unitLinesMap[l.global_no].push({ text: l.line_text, group: l.recital_group });
        }

        pasurams = (pasuramsRes.results || []).map(p => ({
          global_no:           p.global_no,
          local_no:            p.local_pasuram_no,
          section_id:          p.section_id,
          pathu_id:            p.pathu_id,
          thirumozhi_id:       p.thirumozhi_id,
          double_recital:      p.double_recital,
          pathu_name:          p.pathu_name          || "",
          pathu_subunit_name:  p.pathu_subunit_name  || "",
          thirumozhi_heading:  p.thirumozhi_heading  || "",
          thirumozhi_name:     p.thirumozhi_name     || "",
          lines:               unitLinesMap[p.global_no] || [],
          prosody:             getProsodyName(p.global_no),
          closing_text:        ""
        }));
      }

      return {
        section_id:   sm.section_id,
        display_name: sm.section_name || "",
        unit_name:    unitName || "",
        section_type: "normal",
        closing_text: "",
        display:      dispMap,
        pasurams
      };
    }

    const pathuMap = {};
    if (pathuIds.length) {
      const pmRows = await _inQuery(env, pathuIds,
        `SELECT pathu_id, section_id, pathu_name, pathu_subunit_name
         FROM pathu_master WHERE pathu_id IN (__IN__)`);
      for (const pm of pmRows) {
        const unitName = [pm.pathu_name, pm.pathu_subunit_name].filter(Boolean).join(" — ");
        const content  = await _buildUnitContent("pathu_id", pm.pathu_id, pm.section_id, unitName);
        if (content) pathuMap[pm.pathu_id] = { pathu_id: pm.pathu_id, ...content };
      }
    }

    const thiruMap = {};
    if (thiruIds.length) {
      const tmRows = await _inQuery(env, thiruIds,
        `SELECT tm.thirumozhi_id, tm.section_id, tm.pathu_id,
                tm.thirumozhi_name, tm.thirumozhi_heading,
                pm.pathu_name, pm.pathu_subunit_name
         FROM thirumozhi_master tm
         LEFT JOIN pathu_master pm ON tm.pathu_id = pm.pathu_id
         WHERE tm.thirumozhi_id IN (__IN__)`);
      for (const tm of tmRows) {
        const unitName = [
          [tm.pathu_name, tm.pathu_subunit_name].filter(Boolean).join(" — "),
          tm.thirumozhi_name || tm.thirumozhi_heading || ""
        ].filter(Boolean).join(" — ");
        const content = await _buildUnitContent("thirumozhi_id", tm.thirumozhi_id, tm.section_id, unitName);
        if (content) thiruMap[tm.thirumozhi_id] = { thirumozhi_id: tm.thirumozhi_id, ...content };
      }
    }

    // ── FIXED TEXT MAP ───────────────────────────────────────
    const fixedMap = {};

    if (fixedIds.length) {
      const fmRows = await _inQuery(env, fixedIds,
        `SELECT fixed_id, name FROM fixed_text_master WHERE fixed_id IN (__IN__)`);
      const flRowsAll = await _inQuery(env, fixedIds,
        `SELECT fixed_id, line_text, sect FROM fixed_text_line_master
         WHERE fixed_id IN (__IN__) ORDER BY fixed_id, line_no`);
      const flRows = flRowsAll.filter(r => r.sect === sect || r.sect === 'B');
      const fixedLinesMap = {};
      for (const l of flRows) {
        if (!fixedLinesMap[l.fixed_id]) fixedLinesMap[l.fixed_id] = [];
        fixedLinesMap[l.fixed_id].push(l.line_text);
      }
      for (const fm of fmRows) {
        fixedMap[fm.fixed_id] = {
          fixed_id: fm.fixed_id, name: fm.name,
          lines:    fixedLinesMap[fm.fixed_id] || []
        };
      }
    }

    // ── VAZHI MAP ────────────────────────────────────────────
    const vazhiMap = {};

    if (vazhiIds.length) {
      const vmRows = await _inQuery(env, vazhiIds,
        `SELECT v.vazhi_id, v.entity_id, a.canonical_name
         FROM vazhi_thirunamam_master v
         LEFT JOIN author_master a ON a.author_id = v.entity_id
         WHERE v.vazhi_id IN (__IN__)`);
      const vlRows = await _inQuery(env, vazhiIds,
        `SELECT vazhi_id, vazhi_group, line_text
         FROM vazhi_thirunamam_line_master WHERE vazhi_id IN (__IN__)
         ORDER BY vazhi_id, vazhi_group, line_no`);
      const vazhiLinesMap = {};
      for (const l of vlRows) {
        if (!vazhiLinesMap[l.vazhi_id]) vazhiLinesMap[l.vazhi_id] = {};
        if (!vazhiLinesMap[l.vazhi_id][l.vazhi_group])
          vazhiLinesMap[l.vazhi_id][l.vazhi_group] = [];
        vazhiLinesMap[l.vazhi_id][l.vazhi_group].push(l.line_text);
      }
      for (const vm of vmRows) {
        const rawName   = vm.canonical_name || "";
        const vazhiName = rawName.startsWith("ஸ்ரீ") ? rawName : "ஸ்ரீ " + rawName;
        vazhiMap[vm.vazhi_id] = {
          vazhi_id: vm.vazhi_id, vazhi_name: vazhiName,
          groups: Object.entries(vazhiLinesMap[vm.vazhi_id] || {}).map(([g, lines]) => ({
            group_no: Number(g), lines
          }))
        };
      }
    }

    // ── MADAL SATTRUMURAI MAP ────────────────────────────────
    const madalSattrumuraiMap = {};

    if (madalIds.length) {
      const mmRows = await _inQuery(env, madalIds,
        `SELECT madal_sattrumurai_id, title
         FROM madal_sattrumurai_master WHERE madal_sattrumurai_id IN (__IN__)`);
      const mlRows = await _inQuery(env, madalIds,
        `SELECT madal_sattrumurai_id, line_no, line_text, is_dual_recital
         FROM madal_sattrumurai_line_master
         WHERE madal_sattrumurai_id IN (__IN__)
         ORDER BY madal_sattrumurai_id, line_no`);
      const madalLinesMap = {};
      for (const l of mlRows) {
        if (!madalLinesMap[l.madal_sattrumurai_id]) madalLinesMap[l.madal_sattrumurai_id] = [];
        madalLinesMap[l.madal_sattrumurai_id].push({
          line_no: l.line_no, text: l.line_text, is_dual_recital: l.is_dual_recital
        });
      }
      for (const mm of mmRows) {
        madalSattrumuraiMap[mm.madal_sattrumurai_id] = {
          madal_sattrumurai_id: mm.madal_sattrumurai_id,
          title: mm.title,
          lines: madalLinesMap[mm.madal_sattrumurai_id] || []
        };
      }
    }

    // ── CUSTOM MAP ───────────────────────────────────────────
    const customMap = {};
    const customSeqRows = seqRows.filter(r => r.entity_type === "custom");

    if (customSeqRows.length) {
      const allCustom = await env.db.prepare(
        `SELECT custom_id, custom_key, tamil_name FROM custom_recital_entity ORDER BY custom_id`
      ).all();

      for (const ce of allCustom.results || []) {
        if (!customSeqRows.find(r => r.entity_id === ce.custom_id)) continue;
        const sectionId = KOIL_SECTION_MAP[ce.custom_key];
        if (!sectionId) {
          customMap[ce.custom_id] = {
            custom_id: ce.custom_id, custom_key: ce.custom_key, tamil_name: ce.tamil_name,
            pasurams: [], display: { section:[], pathu:{}, thirumozhi:{}, pasuram:{} }
          };
          continue;
        }

        const sm = await env.db.prepare(
          `SELECT section_id, section_name, global_no_start, global_no_end
           FROM section_master WHERE section_id = ?`
        ).bind(sectionId).first();
        if (!sm) continue;

        const dispMap    = await buildDisplayMap(sectionId);
        const koilClose  = await env.db.prepare(
          `SELECT closing_text FROM section_closing_master WHERE section_id=?`
        ).bind(sectionId).first();

        // ── Koil pathu_ids — fetched from entity_master by sect-aware tag ──
        // Ghoshti (this worker): fetch combined T+V tags for both sects
        // Recital (recitalworker): fetches sect-specific tag separately
        const koilBaseTitle = ce.custom_key === "koil_thirumozhi"
          ? "கோயில் திருமொழி" : "கோயில் திருவாய்மொழி";
        const koilVadagalaiTitle = "வடகலை " + koilBaseTitle;

        // Fetch both T and V tags — union for ghoshti combined display
        const [koilTRows, koilVRows] = await Promise.all([
          env.db.prepare(`SELECT entity_id FROM entity_master WHERE entity_type='pathu' AND meta_key='tag' AND meta_value=?`).bind(koilBaseTitle).all(),
          env.db.prepare(`SELECT entity_id FROM entity_master WHERE entity_type='pathu' AND meta_key='tag' AND meta_value=?`).bind(koilVadagalaiTitle).all()
        ]);
        const koilPathuSet = new Set([
          ...(koilTRows.results||[]).map(r=>Number(r.entity_id)),
          ...(koilVRows.results||[]).map(r=>Number(r.entity_id))
        ]);
        const koilPathuArr = [...koilPathuSet].sort((a,b)=>a-b);

        if (koilPathuArr.length === 0) {
          customMap[ce.custom_id] = {
            custom_id: ce.custom_id, custom_key: ce.custom_key,
            tamil_name: ce.tamil_name, display_name: sm.section_name,
            closing_text: koilClose?.closing_text || "",
            display: dispMap, pasurams: []
          };
          continue;
        }
        const pasuramsRes = { results: await _inQuery(env, koilPathuArr,
          `SELECT p.global_no, p.local_pasuram_no, p.section_id,
                  p.pathu_id, p.thirumozhi_id, p.double_recital, p.has_audio,
                  pm.pathu_name, pm.pathu_subunit_name,
                  COALESCE(pm.thirumozhi_heading, tm.thirumozhi_heading) AS thirumozhi_heading,
                  tm.thirumozhi_name
           FROM pasuram_master p
           LEFT JOIN pathu_master pm ON p.pathu_id = pm.pathu_id
           LEFT JOIN thirumozhi_master tm ON p.thirumozhi_id = tm.thirumozhi_id
           WHERE p.pathu_id IN (__IN__) ORDER BY p.global_no`) };

        const secPasuramIds = (pasuramsRes.results || []).map(r => r.global_no);
        const secLinesRows  = await _inQuery(env, secPasuramIds,
          `SELECT global_no, line_no, line_text, recital_group
           FROM pasuram_line_master WHERE global_no IN (__IN__)
           ORDER BY global_no, line_no`);
        const secLinesMap = {};
        for (const l of secLinesRows) {
          if (!secLinesMap[l.global_no]) secLinesMap[l.global_no] = [];
          secLinesMap[l.global_no].push({ text: l.line_text, group: l.recital_group });
        }

        customMap[ce.custom_id] = {
          custom_id:    ce.custom_id, custom_key: ce.custom_key, tamil_name: ce.tamil_name,
          display_name: sm.section_name,
          closing_text: koilClose?.closing_text || "",
          display:      dispMap,
          pasurams: (pasuramsRes.results || []).map(p => ({
            global_no:          p.global_no, local_no: p.local_pasuram_no,
            section_id:         p.section_id, pathu_id: p.pathu_id,
            thirumozhi_id:      p.thirumozhi_id, double_recital: p.double_recital,
            pathu_name:         p.pathu_name         || "",
            pathu_subunit_name: p.pathu_subunit_name || "",
            thirumozhi_heading: p.thirumozhi_heading || "",
            thirumozhi_name:    p.thirumozhi_name    || "",
            lines:              secLinesMap[p.global_no] || [],
            prosody:            getProsodyName(p.global_no),
            closing_text:       ""
          }))
        };
      }
    }

    // ── FINAL SEQUENCE ────────────────────────────────────────
    const sequence = seqRows.map(row => {
      let content = null;
      if      (row.entity_type === "pasuram")           content = pasuramMap[row.entity_id]           || null;
      else if (row.entity_type === "thaniyan")          content = thaniyanMap[row.entity_id]          || null;
      else if (row.entity_type === "section")           content = sectionMap[row.entity_id]           || null;
      else if (row.entity_type === "fixed_text")        content = fixedMap[row.entity_id]             || null;
      else if (row.entity_type === "vazhi_thirunamam")  content = vazhiMap[row.entity_id]             || null;
      else if (row.entity_type === "madal_sattrumurai") content = madalSattrumuraiMap[row.entity_id]  || null;
      else if (row.entity_type === "custom")            content = customMap[row.entity_id]            || null;
      else if (row.entity_type === "pathu")             content = pathuMap[row.entity_id]             || null;
      else if (row.entity_type === "thirumozhi")        content = thiruMap[row.entity_id]             || null;
      return {
        sequence_no: row.sequence_no, entity_type: row.entity_type,
        entity_id: row.entity_id, is_dual_recital: row.is_dual_recital,
        is_optional: row.is_optional, sect: row.sect, phase: row.phase,
        recurrence: row.recurrence, content
      };
    });

    // ── MADAM (Ahobila) injection ─────────────────────────────
    // For Madam viewers, Kesavarya (fixed_id 8) precedes EVERY
    // occurrence of the Vadagalai pothu thaniyan (thaniyan_id 33),
    // inheriting that occurrence's phase/recurrence/sect so the
    // monthly/yearly and recital/sattrumurai filters keep them
    // together. No sequence data entry needed per recital.
    let finalSequence = sequence;
    if (subsectParam === "madam" && fixedMap[8]) {
      finalSequence = [];
      for (const item of sequence) {
        if (item.entity_type === "thaniyan" && Number(item.entity_id) === 33) {
          finalSequence.push({
            sequence_no: item.sequence_no, entity_type: "fixed_text",
            entity_id: 8, is_dual_recital: 0, is_optional: 0,
            sect: item.sect, phase: item.phase,
            recurrence: item.recurrence, content: fixedMap[8]
          });
        }
        finalSequence.push(item);
      }
    }

    return new Response(JSON.stringify({ recital: master, sequence: finalSequence }), { headers: hdrs });

  } catch (err) {
    return new Response(JSON.stringify({ error: "DB error", details: err.message, stack: err.stack }), {
      status: 500, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
    });
  }
}





// =============================================================
// 📜 Rule-based sattrumurai  —  GET /api/sattrumurai-plan
//   ?list=1&thousand=1|2|3|4|all       → the choices for that page
//   ?scope=<id>&seg=T|V|VM              → one sattrumurai, ready to show
//   scope ids: full1..full4, f4000, s<section>, s<section>_<pathu>, s3_m (Margazhi)
//   optional:  &date=YYYY-MM-DD (default: today in India), &mar=N, &ana=0|1 (testing)
//   Margazhi and Anadhyayana come from the panchangam table.
//   No table is filled by hand: the rules below decide everything.
// =============================================================

// [global_no, dual 1/0, optional 1/0]
const SATP_RULES = {
  tpv: [[502,1],[503,1]], pl: [[1,0],[2,0]],
  "2_1": [[116,1],[117,1]], "2_2": [[221,1],[222,1]], "2_3": [[326,1],[327,1]], "2_4": [[431,1],[432,1]], "2_5": [[472,1],[473,1]],
  "4": [[645,1],[646,1]], "5": [[750,1],[751,1]], "6": [[870,1],[871,1]], "7": [[915,1],[916,1]], "9": [[935,1],[936,1]],
  kan1:   [[946,1],[947,1],[937,0]],              // கண்ணிநுண்சிறுத்தாம்பு / full first thousand
  kanTvm: [[937,1],[946,1],[947,1],[937,0]],      // கண்ணிநுண்சிறுத்தாம்பு after திருவாய்மொழி
  "12": [[2050,1],[2051,1]], "13": [[2080,1],[2081,1]],
  "11_11": [[2029,1,1],[2030,1],[2031,1]],
  "14": [[2180,1],[2181,1],[2082,0]], "15": [[2280,1],[2281,1],[2182,0]], "16": [[2380,1],[2381,1],[2282,0]],
  "17": [[2476,1],[2477,1],[2382,0]], "18": [[2576,1],[2577,1],[2478,0]], "20": [[2670,1],[2671,1],[2585,0]],
  "24": [[24106,1],[24107,1],[24108,1],[24001,0]], "25": [[25072,1],[25073,1],[25074,0]], "27": [[27099,1],[27100,1],[27001,0]],
  "38": [[38010,1],[38011,1]], "33": [[33055,1],[33056,1]], "49": [[49017,1],[49018,1]], "51": [[51019,1],[51020,1],[51001,0]],
  "52": [[52010,1],[52011,1],[52001,0]], "53": [[53010,1],[53011,1]],
  "26_10": [[3775,1],[3776,1],[2675,0]],
};
[1046,1146,1246,1346,1446,1546,1646,1746,1846,1950].forEach((g,i) => SATP_RULES["11_"+(i+1)] = [[g,1],[g+1,1]]);
[2783,2895,3005,3115,3225,3335,3445,3555,3665].forEach((g,i) => SATP_RULES["26_"+(i+1)] = [[g,1],[g+1,1]]);
const SATP_MADAL = { 22: [1,2], 23: [3,4,5,6,7] };
// Fixed words of the headings, in every script (converted with transliterate_db.py's own rules)
const SATP_W = {
  ta: {"sat": "சாற்றுமுறை", "full": "முழு", "th1": "முதலாயிரம்", "th2": "இரண்டாமாயிரம்", "th3": "மூன்றாமாயிரம்", "th4": "நான்காமாயிரம்", "naal": "நாலாயிர திவ்யப்பிரபந்தம்", "mar": "மார்கழி", "thaniyan": "தனியன்", "none": "இதற்குத் தனிச் சாற்றுமுறை இல்லை", "andalnp": "ஸ்ரீ ஆண்டாள் நாள்பாட்டு", "vazhi": "வாழி திருநாமம்", "sri": "ஸ்ரீ", "kan": ["வேறொன்றும் நானறியேன் வேதம் தமிழ்செய்த", "மாறன்சடகோபன் வண்குருகூர் ஏறு", "எங்கள்வாழ்வாம் என்றேத்தும் மதுரகவியார்", "எம்மையாள்வார் அவரேயரண்"]},
  te: {"sat": "చాఱ్ఱుముఱై", "full": "ముఴు", "th1": "ముతలాయిరం", "th2": "ఇరంటామాయిరం", "th3": "మూన్ఱామాయిరం", "th4": "నాన్కామాయిరం", "naal": "నాలాయిర తివ్యప్పిరపంతం", "mar": "మార్కఴి", "thaniyan": "తనియన్", "none": "ఇతఱ్కుత్ తనిచ్ చాఱ్ఱుముఱై ఇల్లై", "andalnp": "శ్రీ ఆంటాళ్ నాళ్పాట్టు", "vazhi": "వాఴి తిరునామం", "sri": "శ్రీ", "kan": ["వేఱొన్ఱుం నానఱియేన్ వేతం తమిఴ్చెయ్త", "మాఱన్చటకోపన్ వణ్కురుకూర్ ఏఱు", "ఎంకళ్వాఴ్వాం ఎన్ఱేత్తుం మతురకవియార్", "ఎమ్మైయాళ్వార్ అవరేయరణ్"]},
  kn: {"sat": "ಚಾಱ್ಱುಮುಱೈ", "full": "ಮುೞು", "th1": "ಮುತಲಾಯಿರಂ", "th2": "ಇರಂಟಾಮಾಯಿರಂ", "th3": "ಮೂನ಼್ಱಾಮಾಯಿರಂ", "th4": "ನಾನ಼್ಕಾಮಾಯಿರಂ", "naal": "ನಾಲಾಯಿರ ತಿವ್ಯಪ್ಪಿರಪಂತಂ", "mar": "ಮಾರ್ಕೞಿ", "thaniyan": "ತನ಼ಿಯನ಼್", "none": "ಇತಱ್ಕುತ್ ತನ಼ಿಚ್ ಚಾಱ್ಱುಮುಱೈ ಇಲ್ಲೈ", "andalnp": "ಶ್ರೀ ಆಂಟಾಳ್ ನಾಳ್ಪಾಟ್ಟು", "vazhi": "ವಾೞಿ ತಿರುನಾಮಂ", "sri": "ಶ್ರೀ", "kan": ["ವೇಱೊನ಼್ಱುಂ ನಾನ಼ಱಿಯೇನ಼್ ವೇತಂ ತಮಿೞ್ಚೆಯ್ತ", "ಮಾಱನ಼್ಚಟಕೋಪನ಼್ ವಣ್ಕುರುಕೂರ್ ಏಱು", "ಎಂಕಳ್ವಾೞ್ವಾಂ ಎನ಼್ಱೇತ್ತುಂ ಮತುರಕವಿಯಾರ್", "ಎಮ್ಮೈಯಾಳ್ವಾರ್ ಅವರೇಯರಣ್"]},
  ml: {"sat": "ചാറ്റുമുറൈ", "full": "മുഴു", "th1": "മുതലായിരം", "th2": "ഇരണ്ടാമായിരം", "th3": "മൂന്റാമായിരം", "th4": "നാൻകാമായിരം", "naal": "നാലായിര തിവ്യപ്പിരപന്തം", "mar": "മാർകഴി", "thaniyan": "തനിയൻ", "none": "ഇതറ്കുത് തനിച് ചാറ്റുമുറൈ ഇല്ലൈ", "andalnp": "ശ്രീ ആണ്ടാൾ നാൾപാട്ടു", "vazhi": "വാഴി തിരുനാമം", "sri": "ശ്രീ", "kan": ["വേറൊന്റും നാനറിയേൻ വേതം തമിഴ്ചെയ്ത", "മാറൻചടകോപൻ വൺകുരുകൂർ ഏറു", "എങ്കൾവാഴ്വാം എന്റേത്തും മതുരകവിയാർ", "എമ്മൈയാൾവാർ അവരേയരൺ"]},
  deva: {"sat": "चाऱ्‌ऱुमुऱै", "full": "मुऴु", "th1": "मुतलायिरम्", "th2": "इरण्टामायिरम्", "th3": "मूऩ्ऱामायिरम्", "th4": "नाऩ्कामायिरम्", "naal": "नालायिर तिव्यप्पिरपन्तम्", "mar": "मार्कऴि", "thaniyan": "तऩियऩ्", "none": "इतऱ्‌कुत् तऩिच् चाऱ्‌ऱुमुऱै इल्लै", "andalnp": "श्री आण्टाळ् नाळ्पाट्टु", "vazhi": "वाऴि तिरुनामम्", "sri": "श्री", "kan": ["वेऱॊऩ्ऱुम् नाऩऱियेऩ् वेतम् तमिऴ्चॆय्त", "माऱऩ्चटकोपऩ् वण्कुरुकूर् एऱु", "ऎङ्कळ्वाऴ्वाम् ऎऩ्ऱेत्तुम् मतुरकवियार्", "ऎम्मैयाळ्वार् अवरेयरण्"]},
  iast: {"sat": "cāṟṟumuṟai", "full": "muḻu", "th1": "mutalāyiram", "th2": "iraṇṭāmāyiram", "th3": "mūṉṟāmāyiram", "th4": "nāṉkāmāyiram", "naal": "nālāyira tivyappirapantam", "mar": "mārkaḻi", "thaniyan": "taṉiyaṉ", "none": "itaṟkut taṉic cāṟṟumuṟai illai", "andalnp": "śrī āṇṭāl̤ nāl̤pāṭṭu", "vazhi": "vāḻi tirunāmam", "sri": "śrī", "kan": ["veṟŏṉṟum nāṉaṟiyeṉ vetam tamiḻcĕyta", "māṟaṉcaṭakopaṉ vaṇkurukūr eṟu", "ĕṅkal̤vāḻvām ĕṉṟettum maturakaviyār", "ĕmmaiyāl̤vār avareyaraṇ"]},
  gu: {"sat": "ચાર઼્ર઼ુમુર઼ૈ", "full": "મુળ઼ુ", "th1": "મુતલાયિરમ્", "th2": "ઇરણ્ટામાયિરમ્", "th3": "મૂન઼્ર઼ામાયિરમ્", "th4": "નાન઼્કામાયિરમ્", "naal": "નાલાયિર તિવ્યપ્પિરપન્તમ્", "mar": "માર્કળ઼િ", "thaniyan": "તન઼િયન઼્", "none": "ઇતર઼્કુત્ તન઼િચ્ ચાર઼્ર઼ુમુર઼ૈ ઇલ્લૈ", "andalnp": "શ્રી આણ્ટાળ્ નાળ્પાટ્ટુ", "vazhi": "વાળ઼િ તિરુનામમ્", "sri": "શ્રી", "kan": ["વેર઼ોન઼્ર઼ુમ્ નાન઼ર઼િયેન઼્ વેતમ્ તમિળ઼્ચેય્ત", "માર઼ન઼્ચટકોપન઼્ વણ્કુરુકૂર્ એર઼ુ", "એઙ્કળ્વાળ઼્વામ્ એન઼્ર઼ેત્તુમ્ મતુરકવિયાર્", "એમ્મૈયાળ્વાર્ અવરેયરણ્"]},
  bn: {"sat": "চার়্র়ুমুর়ৈ", "full": "মুষ়ু", "th1": "মুতলায়িরম্", "th2": "ইরণ্টামায়িরম্", "th3": "মূন়্র়ামায়িরম্", "th4": "নান়্কামায়িরম্", "naal": "নালায়ির তিব্যপ্পিরপন্তম্", "mar": "মার্কষ়ি", "thaniyan": "তন়িয়ন়্", "none": "ইতর়্কুৎ তন়িচ্ চার়্র়ুমুর়ৈ ইল্লৈ", "andalnp": "শ্রী আণ্টাল়্ নাল়্পাট্টু", "vazhi": "বাষ়ি তিরুনামম্", "sri": "শ্রী", "kan": ["বের়োন়্র়ুম্ নান়র়িয়েন়্ বেতম্ তমিষ়্চেয়্ত", "মার়ন়্চটকোপন়্ বণ্কুরুকূর্ এর়ু", "এঙ্কল়্বাষ়্বাম্ এন়্র়েত্তুম্ মতুরকবিয়ার্", "এম্মৈয়াল়্বার্ অবরেয়রণ্"]}
};
const SATP_THS   = { 1:[1,2,3,4,5,6,7,8,9,10], 2:[11,12,13], 3:[14,15,16,17,18,19,20,21,22,23,24], 4:[26] };
const SATP_PATHUS = { 2:5, 11:11, 26:10 };
// author of each section → old vazhi table (vazhi_thirunamam_master) id
const SATP_AUTH = { 1:"periyazhwar",2:"periyazhwar",3:"andal",4:"andal",5:"kulasekara",6:"thirumazhisai",7:"thondaradippodi",
  8:"thondaradippodi",9:"thiruppan",10:"madhurakavi",11:"thirumangai",12:"thirumangai",13:"thirumangai",14:"poigai",15:"bhootham",
  16:"pey",17:"thirumazhisai",18:"nammazhwar",19:"nammazhwar",20:"nammazhwar",21:"thirumangai",22:"thirumangai",23:"thirumangai",
  24:"amudhanar",26:"nammazhwar" };
const SATP_HIER = ["nammazhwar","poigai","bhootham","pey","thirumazhisai","madhurakavi","periyazhwar","kulasekara",
                   "thondaradippodi","thiruppan","thirumangai"];
// person → list of verses; each verse = [old vazhi_id, vazhi_group]
const SATP_V = {
  pp:[[1,1]], ppr:[[2,1]], andal:[[26,1]], nammazhwar:[[4,1]], poigai:[[28,1]], bhootham:[[29,1]], pey:[[30,1]],
  thirumazhisai:[[31,1]], madhurakavi:[[32,1]], periyazhwar:[[33,1]], kulasekara:[[34,1]], thondaradippodi:[[35,1]],
  thiruppan:[[36,1]], thirumangai:[[37,1]], amudhanar:[[15,1]],
  ramanuja:[[11,3],[11,4]], mamunigal:[[24,1]],                                   // சீராரும், அறுசமய / இப்புவியில்
  ramanuja4000:[[11,3],[11,4],[12,1]], mamunigal4000:[[24,1],[25,1]],              // + சங்கரபாற்கர / + செந்தமிழ்
  nammazhwar4000:[[4,3],[4,1]],                                                    // திருக்குருகை, மேதினியில்
};
const SATP_DESIKAN_VAZHI = 105; // acharya_vazhi_thirunamam_master — Desikan's first vazhi (வஞ்சப் பலசமயம்)
const SATP_ADIVAN_VAZHI = 289; // acharya_vazhi_thirunamam_master
const SATP_ANDAL_NAALPATTU = 50; // acharya_naalpattu_master — கோதை பிறந்தவூர்

function satpJson(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: {
    "Access-Control-Allow-Origin": "*", "Content-Type": "application/json;charset=UTF-8" } });
}
// converted text from text_script, falling back to Tamil row by row (same as applyScript)
async function satpScript(env, script, table, col, rows, idOf, field) {
  if (!script || !rows.length) return rows;
  const ids = [...new Set(rows.map(idOf).filter(v => v != null).map(String))];
  const got = await satpIn(env, `SELECT src_key, text FROM text_script WHERE src_table = '${table}' AND src_col = '${col}'
                                 AND script = '${script.replace(/[^a-z]/g, "")}' AND src_key IN (__IN__)`, ids);
  const map = {}; got.forEach(r => map[r.src_key] = r.text);
  return rows.map(r => ({ ...r, [field]: map[String(idOf(r))] ?? r[field] }));
}
async function satpIn(env, sql, ids) {
  if (!ids.length) return [];
  const ph = ids.map(() => "?").join(",");
  const r = await env.db.prepare(sql.replace("__IN__", ph)).bind(...ids).all();
  return r.results || [];
}

export async function handleSattrumuraiPlan(request, env) {
  try {
    const url  = new URL(request.url);
    const sc   = url.searchParams.get("script");
    const script = sc && sc !== "ta" && SATP_W[sc] ? sc : null;
    const W    = SATP_W[script || "ta"];
    const seg  = (url.searchParams.get("seg") || "T").toUpperCase();
    const date = url.searchParams.get("date") || new Date(Date.now() + 19800000).toISOString().slice(0, 10);

    // ── Margazhi / Anadhyayana from the panchangam ──
    const pc = await env.db.prepare(`SELECT is_margazhi, is_anadhyayana FROM panchangam WHERE p_date = ?`).bind(date).first();
    let isMar = pc?.is_margazhi === 1, isAna = pc?.is_anadhyayana === 1, marDay = 0;
    if (isMar) {
      const r = await env.db.prepare(
        `SELECT COUNT(*) AS c FROM panchangam WHERE is_margazhi = 1 AND p_date <= ?1 AND p_date >= date(?1, '-35 day')`
      ).bind(date).first();
      marDay = r?.c || 1;
    }
    if (url.searchParams.has("mar")) { marDay = Number(url.searchParams.get("mar")) || 0; isMar = marDay > 0; if (isMar) isAna = true; }
    if (url.searchParams.has("ana")) isAna = url.searchParams.get("ana") === "1";
    marDay = Math.min(Math.max(marDay, 0), 30);

    // ── names ──
    let { results: secRows } = await env.db.prepare(`SELECT section_id, section_name FROM section_master WHERE section_id <= 53`).all();
    secRows = await satpScript(env, script, "section_master", "section_name", secRows, r => r.section_id, "section_name");
    const SN = {}; secRows.forEach(r => SN[r.section_id] = r.section_name);
    const pathuName = async (sec, pno) => {
      const r = await env.db.prepare(`SELECT pathu_id, pathu_name FROM pathu_master WHERE section_id = ? AND pathu_no = ? ORDER BY pathu_id LIMIT 1`).bind(sec, pno).first();
      if (!r) return "";
      return (await satpScript(env, script, "pathu_master", "pathu_name", [r], x => x.pathu_id, "pathu_name"))[0].pathu_name;
    };
    const SAT = W.sat;
    const THN = { 1: W.th1, 2: W.th2, 3: W.th3, 4: W.th4 };

    // ── the list of choices for a page ──
    if (url.searchParams.get("list")) {
      const th = url.searchParams.get("thousand") || "all";
      const items = [];
      const tpv = () => { items.push({ scope: "s3", label: `3. ${SN[3]}` });
                          if (isMar) items.push({ scope: "s3_m", label: `3. ${SN[3]} — ${W.mar} ${marDay}` }); };
      if (isAna) tpv();                                   // Anadhyayana kalam: only Thiruppavai
      else if (th === "all") items.push({ scope: "f4000", label: `${W.naal} — ${W.full} ${SAT}`, full: true });
      else {
        const t = Number(th);
        items.push({ scope: "full" + t, label: `${THN[t]} — ${W.full} ${SAT}`, full: true });
        for (const s of SATP_THS[t] || []) {
          if (s === 1) continue;                          // Pallandu has no sattrumurai of its own
          if (s === 3) { tpv(); continue; }
          items.push({ scope: "s" + s, label: `${s}. ${SN[s]}` });
          if (SATP_PATHUS[s]) for (let p = 1; p <= SATP_PATHUS[s]; p++)
            items.push({ scope: `s${s}_${p}`, label: await pathuName(s, p), sub: true });
        }
      }
      const preferred = isMar ? "s3_m" : (items[0] && items[0].scope);
      return satpJson({ success: true, date, margazhi: isMar, margazhi_day: marDay, anadhyayana: isAna, preferred, items });
    }

    // ── one sattrumurai ──
    const scope = url.searchParams.get("scope") || "full1";
    const blocks = [];
    const P = (key, heading, optional = false) => blocks.push({ type: "pasurams", key, heading, rule: SATP_RULES[key], ...(optional ? { optional: true } : {}) });
    const TPV = () => P("tpv", `${SN[3]} ${SAT}`);   // every full thousand and the full 4000 open with Thiruppavai's last two
    let title = "", full = false, f4000 = false, tpvScope = false, margazhiScope = false, authors = [], none = null, anu = false;
    const people = [];

    const tvm10 = async () => {
      P("26_10", `${SN[26]} — ${await pathuName(26, 10)} ${SAT}`);
      blocks.push({ type: "lines", key: "kan_thaniyan", heading: `${SN[10]} ${W.thaniyan}`, lines: W.kan });
      P("kanTvm", SN[10]);
    };
    const m = scope.match(/^s(\d+)(?:_(\w+))?$/);
    if (scope === "anu") {
      // The Thirunatchathra anusandhanam page: the sattrumurai of the works it chose, in the order it sends.
      //   &items=tpv,tpvm,kan1,11_11,tvm10,m22,m23,<section>,pl,fx2,pothu,fx7,fx6   (no vazhi: the page sends those)
      anu = true; title = SAT;
      for (const tk of (url.searchParams.get("items") || "").split(",").map(x => x.trim()).filter(Boolean)) {
        if (tk === "tpv") P("tpv", `${SN[3]} ${SAT}`);
        else if (tk === "tpvm") { const rule = SATP_RULES.tpv.slice(); if (marDay) rule.push([473 + marDay, 0]);
          blocks.push({ type: "pasurams", key: "tpv", heading: `${SN[3]} ${SAT}${marDay ? ` (${W.mar} ${marDay})` : ""}`, rule }); }
        else if (tk === "kan1") P("kan1", `${SN[10]} ${SAT}`);
        else if (tk === "11_11") P("11_11", `${SN[11]} — ${await pathuName(11, 11)} ${SAT}`);
        else if (tk === "tvm10") await tvm10();
        else if (tk === "m22" || tk === "m23") blocks.push({ type: "madal", key: tk, heading: `${SN[tk.slice(1)]} ${SAT}`, ids: SATP_MADAL[tk.slice(1)] });
        else if (tk === "pl") P("pl", SN[1]);
        else if (tk === "fx2") blocks.push({ type: "fixed", key: "fx2", fixed_id: 2 });
        else if (tk === "pothu") blocks.push({ type: "fixed", key: seg === "T" ? "fx1" : "fx5", fixed_id: seg === "T" ? 1 : 5 });
        else if (tk === "fx7" || tk === "fx6") blocks.push({ type: "mangalam", key: tk, fixed_id: Number(tk.slice(2)) });
        else if (SATP_RULES[tk] && tk !== "tpv") P(tk, `${SN[tk.split("_")[0]]} ${SAT}`);
      }
    } else if (scope === "f4000") {
      title = `${W.naal} ${SAT}`; full = f4000 = true;
      if (!isAna) TPV();
      P("11_11", `${SN[11]} — ${await pathuName(11, 11)} ${SAT}`); P("13", `${SN[13]} ${SAT}`);
      blocks.push({ type: "madal", key: "m23", heading: `${SN[23]} ${SAT}`, ids: SATP_MADAL[23] });
      await tvm10();
    } else if (/^full[1-4]$/.test(scope)) {
      const t = Number(scope.slice(4)); title = `${THN[t]} ${SAT}`; full = true;
      if (!isAna) TPV();
      if (t === 1) {
        if (seg !== "T") P("9", `${SN[9]} ${SAT}`);    // Vadakalai / Madam: அமலனாதிபிரான் last 2 as well
        P("kan1", `${SN[10]} ${SAT}`);
      }
      if (t === 2) { P("11_11", `${SN[11]} — ${await pathuName(11, 11)} ${SAT}`); P("13", `${SN[13]} ${SAT}`); }
      if (t === 3) {                                   // திருவிருத்தம், பெரிய திருவந்தாதி: optional; then பெரிய திருமடல்
        P("18", `${SN[18]} ${SAT}`, true);
        P("20", `${SN[20]} ${SAT}`, true);
        blocks.push({ type: "madal", key: "m23", heading: `${SN[23]} ${SAT}`, ids: SATP_MADAL[23] });
      }
      if (t === 4) await tvm10();
      authors = [...new Set(SATP_THS[t].map(s => SATP_AUTH[s]))]; if (t === 4) authors.push("madhurakavi");
    } else if (m) {
      const sec = Number(m[1]), pno = (m[2] && m[2] !== "m") ? Number(m[2]) : 0;
      const pn = pno ? await pathuName(sec, pno) : "";
      title = `${pno ? SN[sec] + " — " + pn : SN[sec]} ${SAT}`;
      authors = [SATP_AUTH[sec]];
      if (sec === 8 || sec === 19 || sec === 21 || sec === 1) none = W.none;
      else if (sec === 3) { tpvScope = true; margazhiScope = m[2] === "m";
        if (margazhiScope) title = `${SN[3]} ${SAT} — ${W.mar} ${marDay}`;
        const rule = SATP_RULES.tpv.slice(); if (margazhiScope && marDay) rule.push([473 + marDay, 0]);
        blocks.push({ type: "pasurams", key: "tpv", heading: margazhiScope ? `${SN[3]} ${SAT} (${W.mar} ${marDay})` : `${SN[3]} ${SAT}`, rule }); }
      else if (sec === 10) P("kan1", `${SN[10]} ${SAT}`);
      else if (sec === 2)  P("2_" + (pno || 5), `${pno ? SN[2] + " — " + pn : SN[2]} ${SAT}`);
      else if (sec === 11) P("11_" + (pno || 11), `${SN[11]} — ${pno ? pn : await pathuName(11, 11)} ${SAT}`);
      else if (sec === 22 || sec === 23) blocks.push({ type: "madal", key: "m" + sec, heading: `${SN[sec]} ${SAT}`, ids: SATP_MADAL[sec] });
      else if (sec === 26) { if (pno && pno < 10) P("26_" + pno, `${SN[26]} — ${pn} ${SAT}`); else { await tvm10(); authors.push("madhurakavi"); } }
      else if (SATP_RULES[String(sec)]) P(String(sec), `${SN[sec]} ${SAT}`);
      else none = W.none;
    } else return satpJson({ success: false, error: "Unknown scope" }, 400);

    if (none) return satpJson({ success: true, title, none, blocks: [] });

    if (!anu) {
    const anaNow = isAna || margazhiScope;   // Margazhi is always in Anadhyayana kalam; at home Pallandu is left out then
    // before Pallandu
    if (f4000) {
      P("24", `${SN[24]} ${SAT}`);
      if (seg === "T") blocks.push({ type: "fixed", key: "fx2", fixed_id: 2 });        // இயல் சாத்து
    }
    if (seg === "VM" && !tpvScope) {
      if (f4000) ["38","33","49","51"].forEach(s => P(s, `${SN[s]} ${SAT}`));
      ["52","53"].forEach(s => P(s, `${SN[s]} ${SAT}`));
    }
    if (!anaNow) P("pl", SN[1]);
    // after Pallandu
    if (f4000 && seg === "T") P("25", `${SN[25]} ${SAT}`);
    if (f4000 && seg === "V") ["38","33","49","51"].forEach(s => P(s, `${SN[s]} ${SAT}`));
    // pothu sattrumurai (both kalais)
    blocks.push({ type: "fixed", key: seg === "T" ? "fx1" : "fx5", fixed_id: seg === "T" ? 1 : 5 });

    // vazhi
    const A = new Set(authors);
    const andal = () => { people.push({ key: "andal" }); if (margazhiScope) people.push({ key: "andal_np", np: SATP_ANDAL_NAALPATTU }); };
    if (seg === "T") {
      if (tpvScope) andal();
      else if (f4000) { people.push({ key: "pp" }, { key: "ppr" }); andal();
        people.push({ key: "nammazhwar4000" }, { key: "thirumangai" }, { key: "ramanuja4000" }, { key: "mamunigal4000" }); }
      else if (!full) {
        if (A.has("amudhanar")) people.push({ key: "ramanuja" }, { key: "amudhanar" }, { key: "mamunigal" });
        else authors.forEach(k => people.push({ key: k }));
      } else {
        people.push({ key: "pp" }, { key: "ppr" }); andal();
        SATP_HIER.filter(k => A.has(k)).forEach(k => people.push({ key: k }));
        people.push({ key: "ramanuja" }); if (A.has("amudhanar")) people.push({ key: "amudhanar" }); people.push({ key: "mamunigal" });
      }
    } else {
      if (tpvScope) andal();
      people.push({ key: "desikan", vazhi: SATP_DESIKAN_VAZHI });
      if (seg === "VM" && !margazhiScope) people.push({ key: "adivan", vazhi: SATP_ADIVAN_VAZHI });
    }
    blocks.push({ type: "vazhi", key: "vazhi", heading: W.vazhi, people });
    if (seg === "VM" && !margazhiScope) {
      blocks.push({ type: "mangalam", key: "fx7", fixed_id: 7 });
      blocks.push({ type: "mangalam", key: "fx6", fixed_id: 6 });
    }
    }   // !anu

    // ── fetch every text in a few queries ──
    const gnos = [...new Set(blocks.filter(b => b.type === "pasurams").flatMap(b => b.rule.map(r => r[0])))];
    const pRows = await satpIn(env,
      `SELECT p.global_no, p.local_pasuram_no, l.id AS line_id, l.line_no, l.line_text, l.recital_group
       FROM pasuram_master p JOIN pasuram_line_master l ON l.global_no = p.global_no
       WHERE p.global_no IN (__IN__) ORDER BY p.global_no, l.line_no`, gnos)
      .then(rows => satpScript(env, script, "pasuram_line_master", "line_text", rows, r => r.line_id, "line_text"));
    const PT = {};
    for (const r of pRows) {
      if (!PT[r.global_no]) PT[r.global_no] = { local_no: r.local_pasuram_no, lines: [] };
      if (r.line_text && r.line_text.trim()) PT[r.global_no].lines.push({ text: r.line_text, group: r.recital_group });
    }
    const madalIds = blocks.filter(b => b.type === "madal").flatMap(b => b.ids);
    const mRows = await satpIn(env,
      `SELECT madal_sattrumurai_id AS id, line_no, line_text, is_dual_recital FROM madal_sattrumurai_line_master
       WHERE madal_sattrumurai_id IN (__IN__) ORDER BY madal_sattrumurai_id, line_no`, madalIds)
      .then(rows => satpScript(env, script, "madal_sattrumurai_line_master", "line_text", rows, r => `${r.id}|${r.line_no}`, "line_text"));
    const fixedIds = blocks.filter(b => b.fixed_id).map(b => b.fixed_id);
    const fNames = await satpIn(env, `SELECT fixed_id, name FROM fixed_text_master WHERE fixed_id IN (__IN__)`, fixedIds)
      .then(rows => satpScript(env, script, "fixed_text_master", "name", rows, r => r.fixed_id, "name"));
    const fRows  = await satpIn(env, `SELECT fixed_id, line_no, line_text FROM fixed_text_line_master WHERE fixed_id IN (__IN__) ORDER BY fixed_id, line_no`, fixedIds)
      .then(rows => satpScript(env, script, "fixed_text_line_master", "line_text", rows, r => `${r.fixed_id}|${r.line_no}`, "line_text"));

    const oldIds = [...new Set(people.flatMap(p => (SATP_V[p.key] || []).map(v => v[0])))];
    const vRows  = await satpIn(env, `SELECT vazhi_id, vazhi_group, line_no, line_text FROM vazhi_thirunamam_line_master
                                      WHERE vazhi_id IN (__IN__) ORDER BY vazhi_id, vazhi_group, line_no`, oldIds)
      .then(rows => satpScript(env, script, "vazhi_thirunamam_line_master", "line_text", rows, r => `${r.vazhi_id}|${r.vazhi_group}|${r.line_no}`, "line_text"));
    let vNames = await satpIn(env, `SELECT v.vazhi_id, a.author_id, a.canonical_name FROM vazhi_thirunamam_master v
                                      JOIN author_master a ON a.author_id = v.entity_id WHERE v.vazhi_id IN (__IN__)`, oldIds);
    // ஸ்ரீ is decided on the Tamil name, then the converted name gets the converted ஸ்ரீ
    vNames = vNames.map(r => ({ ...r, raw: (r.canonical_name || "").trim() }));
    vNames = await satpScript(env, script, "author_master", "canonical_name", vNames, r => r.author_id, "canonical_name");
    const VN = {}; vNames.forEach(r => VN[r.vazhi_id] = { raw: r.raw, name: (r.canonical_name || "").trim() });
    const sri = (raw, name) => raw.startsWith("ஸ்ரீ") ? name : W.sri + " " + name;

    for (const b of blocks) {
      if (b.type === "pasurams") {
        b.items = b.rule.map(([g, d, o]) => ({ global_no: g, local_no: PT[g]?.local_no ?? null, dual: !!d, optional: !!o, lines: PT[g]?.lines || [] }));
        delete b.rule;
      } else if (b.type === "madal") {
        b.records = b.ids.map(id => mRows.filter(r => r.id === id).map(r => ({ text: r.line_text, dual: r.is_dual_recital === 1 })));
        delete b.ids;
      } else if (b.fixed_id) {
        b.heading = fNames.find(r => r.fixed_id === b.fixed_id)?.name || "";
        b.lines = fRows.filter(r => r.fixed_id === b.fixed_id).map(r => r.line_text);
      } else if (b.type === "vazhi") {
        for (const p of b.people) {
          if (p.np) {                                     // ஆண்டாள் நாள்பாட்டு (new table)
            let { results } = await env.db.prepare(`SELECT naalpattu_id, line_no, line_text FROM acharya_naalpattu_line_master WHERE naalpattu_id = ? ORDER BY line_no`).bind(p.np).all();
            results = await satpScript(env, script, "acharya_naalpattu_line_master", "line_text", results, r => `${r.naalpattu_id}|${r.line_no}`, "line_text");
            p.name = W.andalnp; p.verses = [results.map(r => r.line_text)];
          } else if (p.vazhi) {                           // Desikan / Adivan (new tables)
            const v = await env.db.prepare(`SELECT v.vazhi_id, a.acharya_id, a.canonical_name FROM acharya_vazhi_thirunamam_master v
                                            JOIN acharya_master a ON a.acharya_id = v.acharya_id WHERE v.vazhi_id = ?`).bind(p.vazhi).first();
            let { results } = v ? await env.db.prepare(`SELECT vazhi_id, line_no, line_text FROM acharya_vazhi_thirunamam_line_master WHERE vazhi_id = ? ORDER BY line_no`).bind(v.vazhi_id).all() : { results: [] };
            results = await satpScript(env, script, "acharya_vazhi_thirunamam_line_master", "line_text", results, r => `${r.vazhi_id}|${r.line_no}`, "line_text");
            let nm = v ? v.canonical_name : "";
            if (v) nm = (await satpScript(env, script, "acharya_master", "canonical_name", [v], r => r.acharya_id, "canonical_name"))[0].canonical_name;
            p.name = v ? sri(v.canonical_name, nm) : ""; p.verses = [results.map(r => r.line_text)];
          } else {                                        // old vazhi table, chosen groups
            const verses = SATP_V[p.key] || [];
            const vn = verses.length ? VN[verses[0][0]] : null;
            p.name = vn ? sri(vn.raw, vn.name) : "";
            p.verses = verses.map(([vid, grp]) => vRows.filter(r => r.vazhi_id === vid && r.vazhi_group === grp)
                                                        .map(r => r.line_text).filter(t => !/^\s*-/.test(t)));
          }
          delete p.np; delete p.vazhi;
        }
      }
    }
    return satpJson({ success: true, title, seg, script: script || "ta", date, margazhi: isMar, margazhi_day: marDay, anadhyayana: isAna, blocks });
  } catch (e) {
    return satpJson({ success: false, error: e.message }, 500);
  }
}



// =============================================================
// 📜 Thiru Adhyayana Utsavam  —  GET /api/adhyayana
//   ?year=2026                                   → the list of days (for the day strip)
//   ?year=2026&day=N&sect=T|V|VM&script=xx       → one day, every text ready to show
//   The day split lives in D1 (adhyayana_day, adhyayana_item: adh_01_tables.sql).
//   Sattrumurai pasurams follow the Ghoshti sattrumurai rules above (SATP_RULES, SATP_MADAL).
//   Vazhi — Thenkalai: Periya Perumal, Periya Piraatti, Andal, Nammazhwar, Emperumanar, Mamunigal,
//   + the Azhwars whose prabandham is recited that day (Madhurakavi too on the Kanninun days)
//   + the day's thirunakshatram people (adhyayana_day.star_ids), all in the Ghoshti order.
//   Vadakalai: Desikan only. Vadakalai Madam: Desikan and Adivan Sadagopan, then the two mangalams.
// =============================================================
const ADH_FIXED = [1, 2, 11, 4, 30, 67];
const ADH_HIER  = [1, 2, 11, 4, 5, 6, 7, 8, 15, 10, 9, 12, 13, 14, 22, 24, 30, 31, 42, 48, 51, 53, 57, 67];
const ADH_AUTH  = { 1:10, 2:10, 3:11, 4:11, 5:9, 6:8, 7:12, 8:12, 9:13, 10:15, 11:14, 12:14, 13:14, 14:5, 15:6, 16:7,
                    17:8, 18:4, 19:4, 20:4, 21:14, 22:14, 23:14, 24:42, 26:4 };
const ADH_NO_SAT = new Set([1, 8, 19, 21]);   // no sattrumurai of their own
const ADH_ONE_VZ = new Set([11]);             // Andal: only திருவாடிப் பூரத்தில்
const ADH_SC = ["deva", "te", "kn", "ml", "bn", "gu", "iast"];

export async function handleAdhyayana(request, env) {
  try {
    const url  = new URL(request.url);
    const year = Number(url.searchParams.get("year")) || 2026;
    let sc = (url.searchParams.get("script") || "").toLowerCase(); if (sc === "hi") sc = "deva";
    const script = ADH_SC.includes(sc) ? sc : null;
    const W = SATP_W[script || "ta"];
    const sg  = (url.searchParams.get("sect") || "T").toUpperCase();
    const seg = ["T", "V", "VM"].includes(sg) ? sg : "T";
    // text_script lookup in chunks (D1 allows at most 100 bound values in one query)
    const FULL = url.searchParams.get("full") === "1";   // Show all / PDF: every pasuram of the seva kalam too
    const conv = async (table, col, rows, keyOf, field) => {
      if (!script || !rows.length) return rows;
      const ids = [...new Set(rows.map(keyOf).filter(v => v != null).map(String))], map = {};
      for (let i = 0; i < ids.length; i += 90) {
        const got = await satpIn(env, `SELECT src_key, text FROM text_script WHERE src_table = '${table}' AND src_col = '${col}'
                                       AND script = '${script}' AND src_key IN (__IN__)`, ids.slice(i, i + 90));
        got.forEach(r => map[r.src_key] = r.text);
      }
      return rows.map(r => ({ ...r, [field]: map[String(keyOf(r))] ?? r[field] }));
    };

    const days = (await env.db.prepare(
      `SELECT day_no, p_date, weekday, tamil_date, star, phase FROM adhyayana_day WHERE year = ? ORDER BY day_no`
    ).bind(year).all()).results || [];
    // ?pas=474,502-503 → those pasurams (the reader's additions), in the reader's script
    if (url.searchParams.get("pas")) return satpJson({ success: true, items: await adhPasurams(env, script, url.searchParams.get("pas")) });
    const dayNo = Number(url.searchParams.get("day")) || 0;
    if (!dayNo) return satpJson({ success: true, year, days });

    const d = await env.db.prepare(`SELECT * FROM adhyayana_day WHERE year = ? AND day_no = ?`).bind(year, dayNo).first();
    if (!d) return satpJson({ success: false, error: "No such day" }, 404);
    const items = (await env.db.prepare(
      `SELECT seq, section_id, pathu_no FROM adhyayana_item WHERE year = ? AND day_no = ? ORDER BY seq`
    ).bind(year, dayNo).all()).results || [];

    // ── names ──
    const secIds = [...new Set([1, ...items.map(i => i.section_id)])];   // Thiruppallandu is recited in full every day
    let secRows = await satpIn(env, `SELECT section_id, section_name FROM section_master WHERE section_id IN (__IN__)`, [...new Set([...secIds, 1, 10])]);
    secRows = await conv("section_master", "section_name", secRows, r => r.section_id, "section_name");
    const SN = {}; secRows.forEach(r => SN[r.section_id] = (r.section_name || "").replace(/‌/g, ""));
    let pRows = await satpIn(env,
      `SELECT pathu_id, section_id, pathu_no, pathu_name, sub_unit_no, pathu_subunit_name, thirumozhi_heading, global_no_start, global_no_end
       FROM pathu_master WHERE section_id IN (__IN__) ORDER BY section_id, pathu_no, sub_unit_no`, secIds);
    pRows = await conv("pathu_master", "pathu_name", pRows, r => r.pathu_id, "pathu_name");
    pRows = await conv("pathu_master", "pathu_subunit_name", pRows, r => r.pathu_id, "pathu_subunit_name");
    pRows = await conv("pathu_master", "thirumozhi_heading", pRows, r => r.pathu_id, "thirumozhi_heading");
    let secSpan = await satpIn(env, `SELECT section_id, global_no_start, global_no_end FROM section_master WHERE section_id IN (__IN__)`, secIds);
    const SPAN = {}, SG = {}; secSpan.forEach(r => { SPAN[r.section_id] = r.global_no_end - r.global_no_start + 1; SG[r.section_id] = [r.global_no_start, r.global_no_end]; });

    // ── thaniyans: pothu once, then each section's own just before it ──
    const thSect = seg === "T" ? "T" : "V";
    const thRows = async (ref, sid) => (await env.db.prepare(
      `SELECT tl.line_id, tl.line_no, tl.line_text, tl.line_role, tl.line_group FROM thaniyan_master tm
       JOIN thaniyan_line_master tl ON tl.thaniyan_ref = ? AND (tl.sect = ? OR tl.sect = 'B')
       WHERE ${sid ? "tm.section_id = ?" : "tm.thaniyan_type = 'global' AND tm.thaniyan_id = ?"}
       ORDER BY tm.thaniyan_id, tl.line_no`).bind(ref, thSect, sid || (thSect === "T" ? 1 : 33)).all()).results || [];
    // groups: { head, by, lines (flat), gl (line_group of each line — a new verse where it changes) }
    const groupTh = rows => {
      const g = []; let cur = null;
      const neu = head => { cur = { head, by: "", lines: [], gl: [] }; g.push(cur); };
      for (const r of rows) {
        const t = (r.line_text || "").trim(); if (!t || r.line_role === "title") continue;
        if (r.line_role === "subhead") {
          if (/^\(.*\)$/.test(t)) { if (!cur || cur.lines.length) neu(cur && !cur.lines.length ? cur.head : ""); cur.by = t.slice(1, -1).trim(); }
          else neu(t);
        } else { if (!cur) neu(""); cur.lines.push(t); cur.gl.push(r.line_group ?? 1); }
      }
      return g;
    };
    let gRows = await thRows("global", 0);
    gRows = await conv("thaniyan_line_master", "line_text", gRows, r => r.line_id, "line_text");
    let gth = groupTh(gRows);
    if (seg === "VM") {                                      // Madam: Kesavarya first, then the Vadakalai pothu thaniyan
      let kes = (await env.db.prepare(`SELECT fixed_id, line_no, line_text FROM fixed_text_line_master WHERE fixed_id = 8 ORDER BY line_no`).all()).results || [];
      kes = await conv("fixed_text_line_master", "line_text", kes, r => `${r.fixed_id}|${r.line_no}`, "line_text");
      gth = [{ head: W === SATP_W.ta ? "பொது தனியன் — அஹோபிலமடம் (கேஶவார்ய)" : "", by: "", lines: kes.map(r => r.line_text).filter(Boolean) }, ...gth];
    }
    const seva = [{ kind: "gth", groups: gth }];
    let lastTh = null;
    const sevaSecs = [];
    for (const it of items) {
      if (sevaSecs.length && sevaSecs[sevaSecs.length - 1].sec === it.section_id) { sevaSecs[sevaSecs.length - 1].pnos.push(it.pathu_no); continue; }
      sevaSecs.push({ sec: it.section_id, pnos: [it.pathu_no] });
    }
    // Every day: after the pothu thaniyan, Thiruppallandu in full (with its thaniyan), then the day's prabandhams
    const daySecs = sevaSecs.map(s => s.sec);
    if (!sevaSecs.length || sevaSecs[0].sec !== 1) sevaSecs.unshift({ sec: 1, pnos: [null] });
    for (const s of sevaSecs) {
      let tr = await thRows("section_" + s.sec, s.sec);
      tr = await conv("thaniyan_line_master", "line_text", tr, r => r.line_id, "line_text");
      const groups = groupTh(tr), sig = JSON.stringify(groups.map(g => g.lines[0] || ""));
      seva.push({ kind: "th", sec: s.sec, name: SN[s.sec], groups, same: sig === lastTh });
      lastTh = sig;
      const entry = { kind: "sec", sec: s.sec, name: SN[s.sec], n: SPAN[s.sec], g: (SG[s.sec] || [])[0], e: (SG[s.sec] || [])[1] };
      if (s.pnos[0] != null) {
        entry.pathus = s.pnos.map(no => {
          const rs = pRows.filter(r => r.section_id === s.sec && r.pathu_no === no);
          return { no, name: rs[0] ? rs[0].pathu_name : "", n: rs.length ? rs[rs.length - 1].global_no_end - rs[0].global_no_start + 1 : 0,
                   g: rs[0] ? rs[0].global_no_start : null, e: rs.length ? rs[rs.length - 1].global_no_end : null,
                   tms: rs.map(r => ({ id: "p" + r.pathu_id, name: r.pathu_subunit_name, head: r.thirumozhi_heading, n: r.global_no_end - r.global_no_start + 1 })) };
        });
        entry.n = entry.pathus.reduce((a, p) => a + p.n, 0);
        entry.g = entry.pathus[0].g;
      } else if (![1, 21, 22, 23].includes(s.sec)) {
        // a whole prabandham made of thirumozhis (e.g. Nachiyar Thirumozhi): its thirumozhis, so the reader can reorder them
        let tms = (await env.db.prepare(
          `SELECT p.thirumozhi_id, COUNT(*) AS n, MIN(p.global_no) AS g0, t.thirumozhi_name, t.thirumozhi_heading
           FROM pasuram_master p LEFT JOIN thirumozhi_master t ON t.thirumozhi_id = p.thirumozhi_id
           WHERE p.section_id = ? AND p.thirumozhi_id IS NOT NULL GROUP BY p.thirumozhi_id ORDER BY g0`).bind(s.sec).all()).results || [];
        if (tms.length > 1) {
          tms = await conv("thirumozhi_master", "thirumozhi_heading", tms, r => r.thirumozhi_id, "thirumozhi_heading");
          entry.tms = tms.map(r => ({ id: "t" + r.thirumozhi_id, name: r.thirumozhi_name || "", head: r.thirumozhi_heading || "", n: r.n }));
        }
      }
      if (FULL) await adhFullText(env, script, s.sec, entry, pRows);
      seva.push(entry);
    }

    // ── sattrumurai, as in the Ghoshti sattrumurai ──
    const sat = [];
    const P = (key, ref, label) => sat.push({ type: "pasurams", key, ref, label, rule: SATP_RULES[key] });
    for (const s of sevaSecs) {
      if (ADH_NO_SAT.has(s.sec)) continue;
      if (s.pnos[0] != null) {
        for (const no of s.pnos) {
          const ref = `q:${s.sec}:${no}`, pn = (pRows.find(r => r.section_id === s.sec && r.pathu_no === no) || {}).pathu_name || "";
          P(`${s.sec}_${no}`, ref, `${SN[s.sec]} — ${pn}`);
          if (s.sec === 26 && no === 10) {                  // then the Kanninun thaniyan and Kanninun
            sat.push({ type: "lines", key: "kan_thaniyan", ref, label: `${SN[10] || "கண்ணிநுண்சிறுத்தாம்பு"} — Thaniyan`, lines: W.kan });
            P("kanTvm", ref, SN[10] || "கண்ணிநுண்சிறுத்தாம்பு");
          }
        }
      } else if (SATP_MADAL[s.sec]) sat.push({ type: "madal", key: "m" + s.sec, ref: `p:${s.sec}`, label: SN[s.sec], ids: SATP_MADAL[s.sec] });
      else P(s.sec === 10 ? "kan1" : s.sec === 3 ? "tpv" : String(s.sec), `p:${s.sec}`, SN[s.sec]);
    }
    // Kanninun names section 10 even when the day does not recite it
    if (sat.some(b => b.key === "kanTvm") && !SN[10]) {
      let r = await satpIn(env, `SELECT section_id, section_name FROM section_master WHERE section_id IN (__IN__)`, [10]);
      r = await conv("section_master", "section_name", r, x => x.section_id, "section_name");
      const nm = (r[0] && r[0].section_name || "").replace(/‌/g, "");
      sat.forEach(b => { if (b.key === "kan_thaniyan") b.label = nm + " — Thaniyan"; if (b.key === "kanTvm") b.label = nm; });
    }
    const pallandu = { type: "pasurams", key: "pl", rule: SATP_RULES.pl };
    const fixedIds = [seg === "T" ? 1 : 5];
    if (dayNo === 21 && seg === "T") fixedIds.push(2);       // இயல் சாத்து on the Iyarpa day
    if (seg === "VM") fixedIds.push(7, 6);

    // ── texts in a few queries ──
    const gnos = [...new Set([...sat, pallandu].filter(b => b.type === "pasurams").flatMap(b => b.rule.map(r => r[0])))];
    const pl = await satpIn(env,
      `SELECT p.global_no, p.local_pasuram_no, l.id AS line_id, l.line_no, l.line_text, l.recital_group FROM pasuram_master p
       JOIN pasuram_line_master l ON l.global_no = p.global_no WHERE p.global_no IN (__IN__) ORDER BY p.global_no, l.line_no`, gnos)
      .then(rows => conv("pasuram_line_master", "line_text", rows, r => r.line_id, "line_text"));
    const PT = {};
    for (const r of pl) { (PT[r.global_no] = PT[r.global_no] || { n: r.local_pasuram_no, lines: [], gl: [] }); if (r.line_text && r.line_text.trim()) { PT[r.global_no].lines.push(r.line_text.trim()); PT[r.global_no].gl.push(r.recital_group || 1); } }
    const fill = b => { b.items = b.rule.map(([g, dd, o]) => ({ g, n: PT[g] ? PT[g].n : null, dual: !!dd, optional: !!o, lines: PT[g] ? PT[g].lines : [], gl: PT[g] ? PT[g].gl : [] })); delete b.rule; };
    sat.filter(b => b.type === "pasurams").forEach(fill); fill(pallandu);
    const mIds = sat.filter(b => b.type === "madal").flatMap(b => b.ids);
    const mRows = await satpIn(env, `SELECT madal_sattrumurai_id AS id, line_no, line_text, is_dual_recital FROM madal_sattrumurai_line_master
                                     WHERE madal_sattrumurai_id IN (__IN__) ORDER BY madal_sattrumurai_id, line_no`, mIds)
      .then(rows => conv("madal_sattrumurai_line_master", "line_text", rows, r => `${r.id}|${r.line_no}`, "line_text"));
    sat.filter(b => b.type === "madal").forEach(b => { b.records = b.ids.map(id => { const rs = mRows.filter(r => r.id === id); return { dual: rs.some(r => r.is_dual_recital === 1), lines: rs.map(r => r.line_text) }; }); delete b.ids; });
    const fNames = await satpIn(env, `SELECT fixed_id, name FROM fixed_text_master WHERE fixed_id IN (__IN__)`, fixedIds)
      .then(rows => conv("fixed_text_master", "name", rows, r => r.fixed_id, "name"));
    const fRows = await satpIn(env, `SELECT fixed_id, line_no, line_text FROM fixed_text_line_master WHERE fixed_id IN (__IN__) ORDER BY fixed_id, line_no`, fixedIds)
      .then(rows => conv("fixed_text_line_master", "line_text", rows, r => `${r.fixed_id}|${r.line_no}`, "line_text"));
    const FX = id => ({ id, heading: (fNames.find(r => r.fixed_id === id) || {}).name || "", lines: fRows.filter(r => r.fixed_id === id).map(r => r.line_text).filter(t => t && t.trim()) });

    // ── vazhi ──
    let people;
    if (seg === "T") {
      const star = String(d.star_ids || "").split(",").map(Number).filter(Boolean);
      const auth = new Set(daySecs.map(s => ADH_AUTH[s]).filter(Boolean));   // the daily Pallandu does not add Periyazhwar
      if (sat.some(b => b.key === "kanTvm")) auth.add(15);
      const ids = [...new Set([...ADH_FIXED, ...star, ...auth])].sort((a, b) => (ADH_HIER.indexOf(a) + 1 || 999) - (ADH_HIER.indexOf(b) + 1 || 999));
      const vz = await satpIn(env,
        `SELECT m.vazhi_id, m.acharya_id, l.line_no, l.line_text FROM acharya_vazhi_thirunamam_master m
         JOIN acharya_vazhi_thirunamam_line_master l ON l.vazhi_id = m.vazhi_id
         WHERE m.acharya_id IN (__IN__) AND (m.sect IS NULL OR m.sect = 'T') AND COALESCE(m.recital_skip, 0) = 0
         ORDER BY m.acharya_id, m.vazhi_id, l.line_no`, ids)
        .then(rows => conv("acharya_vazhi_thirunamam_line_master", "line_text", rows, r => `${r.vazhi_id}|${r.line_no}`, "line_text"));
      let names = await satpIn(env, `SELECT acharya_id, canonical_name FROM acharya_master WHERE acharya_id IN (__IN__)`, ids);
      names = await conv("acharya_master", "canonical_name", names, r => r.acharya_id, "canonical_name");
      people = ids.map(aid => {
        const vids = [...new Set(vz.filter(r => r.acharya_id === aid).map(r => r.vazhi_id))].slice(0, ADH_ONE_VZ.has(aid) ? 1 : 99);
        return { aid, name: ((names.find(r => r.acharya_id === aid) || {}).canonical_name || "").replace(/ஶ்ரீ/g, "ஸ்ரீ"),
                 star: star.includes(aid), auth: auth.has(aid), opts: vids.map(id => adhOpt(id, vz.filter(r => r.vazhi_id === id).map(r => r.line_text))) };
      }).filter(p => p.opts.length);
    } else {
      const vids = seg === "VM" ? [SATP_DESIKAN_VAZHI, SATP_ADIVAN_VAZHI] : [SATP_DESIKAN_VAZHI];
      const vz = await satpIn(env,
        `SELECT m.vazhi_id, m.acharya_id, l.line_no, l.line_text FROM acharya_vazhi_thirunamam_master m
         JOIN acharya_vazhi_thirunamam_line_master l ON l.vazhi_id = m.vazhi_id WHERE m.vazhi_id IN (__IN__) ORDER BY m.vazhi_id, l.line_no`, vids)
        .then(rows => conv("acharya_vazhi_thirunamam_line_master", "line_text", rows, r => `${r.vazhi_id}|${r.line_no}`, "line_text"));
      const aids = [...new Set(vz.map(r => r.acharya_id))];
      let names = await satpIn(env, `SELECT acharya_id, canonical_name FROM acharya_master WHERE acharya_id IN (__IN__)`, aids);
      names = await conv("acharya_master", "canonical_name", names, r => r.acharya_id, "canonical_name");
      people = vids.map(id => { const rs = vz.filter(r => r.vazhi_id === id); const aid = rs[0] ? rs[0].acharya_id : 0;
        return { aid, name: (names.find(r => r.acharya_id === aid) || {}).canonical_name || "", star: false, auth: false, opts: [adhOpt(id, rs.map(r => r.line_text))] }; })
        .filter(p => p.opts[0].lines.length);
    }

    return satpJson({
      success: true, year, sect: seg, script: script || "ta", days,
      day: { n: d.day_no, date: d.p_date, weekday: d.weekday, tamil_date: d.tamil_date, star: d.star, phase: d.phase,
             notes: String(d.notes || "").split("|").map(s => s.trim()).filter(Boolean) },
      seva, sat, pallandu: pallandu.items, pallandu_name: SN[1] || "",
      iyal: fixedIds.includes(2) ? FX(2) : null,
      pothu: FX(seg === "T" ? 1 : 5),
      vazhi: people,
      mangalam: seg === "VM" ? [FX(7), FX(6)] : [],
    });
  } catch (e) {
    return satpJson({ success: false, error: e.message }, 500);
  }
}
// Full text of one seva section for Show all / PDF, in the reader's script (one query per range).
async function adhFullText(env, script, sec, entry, pRows) {
  // the converted text where text_script has it, else the Tamil column (expr = the column as written in the query)
  const tx = (table, col, key, expr = col) => script
    ? `COALESCE((SELECT ts.text FROM text_script ts WHERE ts.src_table = '${table}' AND ts.src_col = '${col}' AND ts.script = '${script}' AND ts.src_key = CAST(${key} AS TEXT)), ${expr})`
    : expr;
  if (sec === 21) {
    const r = (await env.db.prepare(`SELECT line_no, ${tx("thiruvezhukootrarikkai_master", "line_text", "id")} AS t FROM thiruvezhukootrarikkai_master WHERE section_id = 21 ORDER BY line_no`).all()).results || [];
    entry.text = [{ head: "", ps: [{ n: 1, lines: r.map(x => x.t).filter(Boolean) }] }];
    return;
  }
  if (sec === 22 || sec === 23) {
    const cols = [1, 2, 3, 4, 5, 6, 7, 8].map(i => `${tx("madal_unit_master", "line_" + i, "id")} AS l${i}`).join(", ");
    const r = (await env.db.prepare(`SELECT couplet_no, ${cols} FROM madal_unit_master WHERE madal_id = ? ORDER BY couplet_no`).bind(sec === 22 ? 1 : 2).all()).results || [];
    entry.text = [{ head: "", ps: r.map(x => ({ n: x.couplet_no, lines: [1, 2, 3, 4, 5, 6, 7, 8].map(i => x["l" + i]).filter(v => v && String(v).trim()) })) }];
    return;
  }
  const range = async (a, b) => {
    const rows = (await env.db.prepare(
      `SELECT p.global_no, p.local_pasuram_no AS n, p.double_recital AS dual, p.pathu_id, p.thirumozhi_id, l.recital_group AS rg, ${tx("pasuram_line_master", "line_text", "l.id", "l.line_text")} AS t
       FROM pasuram_master p JOIN pasuram_line_master l ON l.global_no = p.global_no
       WHERE p.global_no BETWEEN ? AND ? ORDER BY p.global_no, l.line_no`).bind(a, b).all()).results || [];
    const tmIds = [...new Set(rows.map(r => r.thirumozhi_id).filter(Boolean))];
    let tms = tmIds.length ? await satpIn(env, `SELECT thirumozhi_id, thirumozhi_heading FROM thirumozhi_master WHERE thirumozhi_id IN (__IN__)`, tmIds) : [];
    if (script) tms = await satpScript(env, script, "thirumozhi_master", "thirumozhi_heading", tms, r => r.thirumozhi_id, "thirumozhi_heading");
    const blocks = []; let key = null, blk = null, last = null;
    for (const r of rows) {
      const k = r.pathu_id ? "p" + r.pathu_id : r.thirumozhi_id ? "t" + r.thirumozhi_id : "s";
      if (k !== key) {
        key = k;
        const head = r.pathu_id ? ((pRows.find(x => x.pathu_id === r.pathu_id) || {}).thirumozhi_heading || "")
                   : r.thirumozhi_id ? ((tms.find(x => x.thirumozhi_id === r.thirumozhi_id) || {}).thirumozhi_heading || "") : "";
        const sub = r.pathu_id ? ((pRows.find(x => x.pathu_id === r.pathu_id) || {}).pathu_subunit_name || "") : "";
        blk = { id: k, head, sub, ps: [] }; blocks.push(blk); last = null;
      }
      if (!last || last.g !== r.global_no) { last = { g: r.global_no, n: r.n, dual: r.dual === 1, lines: [], gl: [] }; blk.ps.push(last); }
      if (r.t && String(r.t).trim()) { last.lines.push(String(r.t).trim()); last.gl.push(r.rg || 1); }
    }
    return blocks;
  };
  if (entry.pathus) {
    for (const q of entry.pathus) {
      const rs = pRows.filter(r => r.section_id === sec && r.pathu_no === q.no);
      if (rs.length) q.text = await range(rs[0].global_no_start, rs[rs.length - 1].global_no_end);
    }
  } else {
    const span = await env.db.prepare(`SELECT global_no_start, global_no_end FROM section_master WHERE section_id = ?`).bind(sec).first();
    if (span) entry.text = await range(span.global_no_start, span.global_no_end);
  }
}
// The reader's added pasurams: "474, 502-503" → [{ g, sec, name, n, dual, lines }] (at most 200)
async function adhPasurams(env, script, spec) {
  const want = [];
  for (const part of String(spec).split(",")) {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/); if (!m) continue;
    let a = Number(m[1]), b = Number(m[2] || m[1]); if (b < a) [a, b] = [b, a];
    for (let g = a; g <= b && want.length < 200; g++) want.push(g);
  }
  const gs = [...new Set(want)];
  if (!gs.length) return [];
  const tx = script
    ? `COALESCE((SELECT ts.text FROM text_script ts WHERE ts.src_table = 'pasuram_line_master' AND ts.src_col = 'line_text' AND ts.script = '${script}' AND ts.src_key = CAST(l.id AS TEXT)), l.line_text)`
    : "l.line_text";
  const rows = [];
  for (let i = 0; i < gs.length; i += 90) {
    rows.push(...await satpIn(env, `SELECT p.global_no, p.section_id, p.local_pasuram_no AS n, p.double_recital AS dual, p.pathu_id, p.thirumozhi_id, l.recital_group AS rg, ${tx} AS t
       FROM pasuram_master p JOIN pasuram_line_master l ON l.global_no = p.global_no
       WHERE p.global_no IN (__IN__) ORDER BY p.global_no, l.line_no`, gs.slice(i, i + 90)));
  }
  const secs = [...new Set(rows.map(r => r.section_id))];
  let names = secs.length ? await satpIn(env, `SELECT section_id, section_name FROM section_master WHERE section_id IN (__IN__)`, secs) : [];
  if (script) names = await satpScript(env, script, "section_master", "section_name", names, r => r.section_id, "section_name");
  // the headings shown everywhere else: pathu name, thirumozhi number (sub-unit) and thirumozhi heading
  const pIds = [...new Set(rows.map(r => r.pathu_id).filter(Boolean))];
  let pRows = pIds.length ? await satpIn(env, `SELECT pathu_id, pathu_no, pathu_name, pathu_subunit_name, thirumozhi_heading FROM pathu_master WHERE pathu_id IN (__IN__)`, pIds) : [];
  if (script) {
    pRows = await satpScript(env, script, "pathu_master", "pathu_name", pRows, r => r.pathu_id, "pathu_name");
    pRows = await satpScript(env, script, "pathu_master", "pathu_subunit_name", pRows, r => r.pathu_id, "pathu_subunit_name");
    pRows = await satpScript(env, script, "pathu_master", "thirumozhi_heading", pRows, r => r.pathu_id, "thirumozhi_heading");
  }
  const tIds = [...new Set(rows.filter(r => !r.pathu_id).map(r => r.thirumozhi_id).filter(Boolean))];
  let tRows = tIds.length ? await satpIn(env, `SELECT thirumozhi_id, thirumozhi_name, thirumozhi_heading FROM thirumozhi_master WHERE thirumozhi_id IN (__IN__)`, tIds) : [];
  if (script) tRows = await satpScript(env, script, "thirumozhi_master", "thirumozhi_heading", tRows, r => r.thirumozhi_id, "thirumozhi_heading");
  // the Ghoshti sattrumurai unit each pasuram belongs to (a pathu, or a whole prabandham): when the reader adds the whole
  // unit to the seva kalam, the page adds its sattrumurai too. uk = rule key, ur = [first, last] of the unit, rule = SATP_RULES[uk]
  const pathuSecs = secs.filter(x => SATP_PATHUS[x]);
  const pSpan = pathuSecs.length ? await satpIn(env, `SELECT section_id, pathu_no, MIN(global_no_start) AS a, MAX(global_no_end) AS b FROM pathu_master WHERE section_id IN (__IN__) GROUP BY section_id, pathu_no`, pathuSecs) : [];
  const sSpan = secs.length ? await satpIn(env, `SELECT section_id, global_no_start AS a, global_no_end AS b FROM section_master WHERE section_id IN (__IN__)`, secs) : [];
  const unitOf = (sec, pno) => {
    if (ADH_NO_SAT.has(sec) || SATP_MADAL[sec]) return null;
    if (SATP_PATHUS[sec]) {
      const sp = pSpan.find(x => x.section_id === sec && x.pathu_no === pno), uk = `${sec}_${pno}`;
      return sp && SATP_RULES[uk] ? { uk, ur: [sp.a, sp.b], rule: SATP_RULES[uk] } : null;
    }
    const uk = sec === 10 ? "kan1" : sec === 3 ? "tpv" : String(sec), sp = sSpan.find(x => x.section_id === sec);
    return sp && SATP_RULES[uk] ? { uk, ur: [sp.a, sp.b], rule: SATP_RULES[uk] } : null;
  };
  // Ghoshti sattrumurai: a pasuram the rules recite once (the closing first pasuram) stays once; every other added verse is ** twice
  const onceG = new Set(), twiceG = new Set();
  Object.values(SATP_RULES).forEach(list => list.forEach(([g, d]) => (d ? twiceG : onceG).add(g)));
  const clean = v => String(v || "").replace(/‌/g, "").trim();
  const out = {};
  for (const r of rows) {
    let o = out[r.global_no];
    if (!o) {
      const pr = r.pathu_id ? pRows.find(x => x.pathu_id === r.pathu_id) : null;
      const tr = !pr && r.thirumozhi_id ? tRows.find(x => x.thirumozhi_id === r.thirumozhi_id) : null;
      o = out[r.global_no] = { g: r.global_no, sec: r.section_id, n: r.n, dual: r.dual === 1, lines: [], gl: [],
        name: clean((names.find(x => x.section_id === r.section_id) || {}).section_name),
        pk: pr ? "p" + r.pathu_id : tr ? "t" + r.thirumozhi_id : "",            // one key per thirumozhi
        pno: pr ? pr.pathu_no : null, pathu: pr ? clean(pr.pathu_name) : "",
        sub: pr ? clean(pr.pathu_subunit_name) : "", head: pr ? clean(pr.thirumozhi_heading) : tr ? clean(tr.thirumozhi_heading || tr.thirumozhi_name) : "",
        sd: !(onceG.has(r.global_no) && !twiceG.has(r.global_no)), ...(unitOf(r.section_id, pr ? pr.pathu_no : null) || {}) };
    }
    if (r.t && String(r.t).trim()) { o.lines.push(String(r.t).trim()); o.gl.push(r.rg || 1); }
  }
  return Object.values(out).filter(o => o.lines.length);
}
// =============================================================
// 📄 POST /api/adhyayana-pdf — the Show all page as a PDF (Cloudflare Browser Run)
//   body: { html, fs, script, title, file }  ← html is the Show all text built in the page
//   Needs two settings on this worker (Settings → Variables and Secrets):
//     CF_ACCOUNT_ID  — the Cloudflare account id
//     CF_PDF_TOKEN   — an API token with "Browser Run — Edit" (secret)
//   Only arulicheyal.org may call it; at most 20 PDFs per 10 minutes per reader (adh_pdf_log).
//   The html is cleaned (no scripts, styles, frames, pictures or outside links) and the browser
//   may load nothing but Google Fonts. Every page: a very faint arulicheyal.org watermark and a footer.
// =============================================================
const ADH_PDF_FONT = { "": "Noto Sans Tamil", ta: "Noto Sans Tamil", deva: "Noto Sans Devanagari", te: "Noto Sans Telugu", kn: "Noto Sans Kannada",
                       ml: "Noto Sans Malayalam", gu: "Noto Sans Gujarati", bn: "Noto Sans Bengali", iast: "Noto Sans" };
function adhClean(h) {
  return String(h)
    .replace(/<(script|style|iframe|object|embed|svg|math|template|noscript|textarea|select)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<\/?(script|style|iframe|object|embed|link|meta|img|svg|input|button|form|base|video|audio|source|picture|canvas|frame|frameset)\b[^>]*>/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(style|src|srcset|action|formaction|xlink:href|background|poster|data)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\shref\s*=\s*("(?!#)[^"]*"|'(?!#)[^']*'|(?!["'#])[^\s>]+)/gi, "");
}
export async function handleAdhyayanaPdf(request, env) {
  const fail = (error, status) => satpJson({ success: false, error }, status);
  if (request.method !== "POST") return fail("Use POST", 405);
  const origin = request.headers.get("Origin") || "";
  if (!/^https:\/\/(www\.)?arulicheyal\.org$/.test(origin)) return fail("Not allowed", 403);
  if (!env.CF_ACCOUNT_ID || !env.CF_PDF_TOKEN) return fail("The PDF is not set up yet", 503);
  // the two settings, without stray spaces, quotes or a pasted URL around them
  const acct = (String(env.CF_ACCOUNT_ID).match(/[0-9a-f]{32}/i) || [""])[0];
  const token = String(env.CF_PDF_TOKEN).trim().replace(/^Bearer\s+/i, "").replace(/^["']|["']$/g, "");
  if (!acct) return fail("CF_ACCOUNT_ID does not look right — it should be the 32-character code from the dashboard address", 503);
  let b; try { b = await request.json(); } catch (e) { return fail("Bad request", 400); }
  const raw = String((b && b.html) || "");
  if (!raw || raw.length > 4000000) return fail("Nothing to print, or too large", 413);

  // at most 20 PDFs per 10 minutes for one reader
  const ip = request.headers.get("CF-Connecting-IP") || "?", now = Math.floor(Date.now() / 1000);
  try {
    const c = await env.db.prepare(`SELECT COUNT(*) AS n FROM adh_pdf_log WHERE ip = ? AND ts > ?`).bind(ip, now - 600).first();
    if (c && c.n >= 20) return fail("Too many PDFs just now — please try again in a few minutes", 429);
    await env.db.prepare(`INSERT INTO adh_pdf_log (ip, ts) VALUES (?, ?)`).bind(ip, now).run();
    if (Math.random() < 0.05) await env.db.prepare(`DELETE FROM adh_pdf_log WHERE ts < ?`).bind(now - 86400).run();
  } catch (e) { /* the log table is missing: no limit */ }

  const font = ADH_PDF_FONT[String(b.script || "").toLowerCase()] || ADH_PDF_FONT[""];
  const fs = Math.min(20, Math.max(12, Number(b.fs) || 15));
  const title = String(b.title || "Thiru Adhyayana Utsavam").replace(/[<>&"']/g, "").slice(0, 120);
  const file = (String(b.file || "Adhyayana-Utsavam.pdf").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "Adhyayana-Utsavam") .replace(/(\.pdf)?$/i, ".pdf");
  const css = `
    @page { size: A4; }
    body { margin: 0; }
    .wm { position: fixed; top: 46%; left: -10%; right: -10%; text-align: center; transform: rotate(-32deg); z-index: 0; pointer-events: none;
          font: 700 76px Arial, sans-serif; letter-spacing: 6px; color: rgba(150, 100, 20, .055); }
    .doc { position: relative; z-index: 1; font-family: "${font}", "Noto Sans", sans-serif; font-size: ${fs}px; line-height: 1.75; color: #2b120a; }
    .sri { text-align: center; color: #8e1b0e; font-size: .9em; }
    h1 { text-align: center; color: #8e1b0e; font-size: 1.55em; margin: 6px 0 0; line-height: 1.3; }
    .dl { text-align: center; color: #6a4a2a; font-size: .88em; border-bottom: 2px solid #8e1b0e; padding-bottom: 8px; margin-bottom: 12px; }
    .idx { border: 1px solid #ecdcc4; border-radius: 10px; padding: 8px 14px; margin: 0 0 10px; break-after: page; }
    .idx b { color: #8e1b0e; } .idx ol { margin: 4px 0 0; padding-left: 22px; } .idx li { margin: 1px 0; }
    .idx a { color: #2b120a; text-decoration: none; }
    h2 { color: #8e1b0e; font-size: 1.25em; margin: 18px 0 6px; border-bottom: 1px solid #ecdcc4; padding-bottom: 3px; break-after: avoid; }
    h3 { color: #8e1b0e; font-size: 1.07em; margin: 14px 0 4px; break-after: avoid; }
    h4 { color: #b07a10; font-size: .95em; margin: 10px 0 2px; break-after: avoid; }
    h2 .up, h3 .up { float: right; font: 400 10px Arial, sans-serif; color: #9a7a40; text-decoration: none; margin-top: 4px; }
    .pc, .tc { border: 1px solid #efe4d2; border-radius: 7px; padding: 5px 10px 7px; margin: 5px 0; break-inside: avoid; page-break-inside: avoid; }
    .pc .pg { font: 700 11px Arial, sans-serif; color: #9a7a40; margin-bottom: 1px; }
    .pc .lno { float: right; font: 700 11px Arial, sans-serif; color: #9a7a40; margin-left: 10px; line-height: 2; }
    .dm { color: #8e1b0e; font-weight: 700; }
    .gap { display: block; height: .65em; }
    .c { text-align: center; } .th { color: #b07a10; font-weight: 600; } .by { color: #7a5a3a; font-size: .82em; }`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${encodeURIComponent(font).replace(/%20/g, "+")}:wght@400;600;700&family=Noto+Sans:wght@400;700&display=block">
    <style>${css}</style></head><body><div class="wm">arulicheyal.org</div><div class="doc">${adhClean(raw)}</div></body></html>`;
  const footer = `<div style="width:100%;font:8px Arial,sans-serif;color:#9a7a40;text-align:center;">arulicheyal.org · ${title} · Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>`;
  const job = JSON.stringify({
    html,
    pdfOptions: { format: "a4", printBackground: true, displayHeaderFooter: true, headerTemplate: "<div></div>", footerTemplate: footer,
                  margin: { top: "14mm", bottom: "16mm", left: "13mm", right: "13mm" }, timeout: 55000 },
    gotoOptions: { waitUntil: "networkidle0", timeout: 30000 },
    rejectRequestPattern: ["^(?!https://fonts\\.(googleapis|gstatic)\\.com/).*"],
  });
  const call = path => fetch(`https://api.cloudflare.com/client/v4/accounts/${acct}/${path}/pdf`,
    { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: job });
  let r = await call("browser-rendering");                 // the documented path; the newer name only if that is refused
  if (r.status === 404 || r.status === 405) r = await call("browser-run");
  if (!r.ok || !(r.headers.get("Content-Type") || "").includes("pdf")) {
    const t = await r.text().catch(() => "");
    // help find the cause without showing the token: is the token itself valid?
    let check = "";
    try {
      const v = await fetch("https://api.cloudflare.com/client/v4/user/tokens/verify", { headers: { Authorization: `Bearer ${token}` } }).then(x => x.json());
      check = v && v.success ? `token ${v.result && v.result.status}` : `token not accepted (${((v && v.errors) || []).map(e => e.code).join(",")})`;
    } catch (e) { check = "token check failed"; }
    return satpJson({ success: false, error: `The PDF could not be made (${r.status})`, detail: t.slice(0, 300), check,
                      account_len: String(env.CF_ACCOUNT_ID).length, token_len: token.length }, 502);
  }
  return new Response(r.body, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${file}"`,
                                            "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" } });
}
function adhOpt(id, lines) {
  const ls = lines.map(t => String(t || "").trim()).filter(Boolean);
  const by = ls.length && /^\(.*\)$/.test(ls[0]) ? ls[0].slice(1, -1).trim() : "";
  return { id, by, lines: by ? ls.slice(1) : ls };
}


// =============================================================
// 📜 sattrumurai.js  — Cloudflare Worker route handler
// =============================================================

const CORS = {
  "Access-Control-Allow-Origin":  "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type":                 "application/json;charset=UTF-8",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS });
}
function err(msg, status = 400) {
  return json({ success: false, error: msg }, status);
}

// =============================================================
//  GET /api/sattrumurai/list?thousand_id=1
//  Returns sattrumurais filtered by thousand_id
//  If no thousand_id param, returns all
// =============================================================
export async function handleSattrumuraiList(request, env) {
  const url = new URL(request.url);
  const thousandId = url.searchParams.get("thousand_id");

  let results;

  if (thousandId) {
    const res = await env.db.prepare(`
      SELECT sattrumurai_id, name, tamil_name, thousand_id
      FROM   sattrumurai_master
      WHERE  thousand_id = ?
      ORDER  BY sattrumurai_id
    `).bind(thousandId).all();
    results = res.results;
  } else {
    const res = await env.db.prepare(`
      SELECT sattrumurai_id, name, tamil_name, thousand_id
      FROM   sattrumurai_master
      ORDER  BY sattrumurai_id
    `).all();
    results = res.results;
  }

  return json({ success: true, data: results });
}

// =============================================================
//  GET /api/sattrumurai/1  (or /2, /3 ...)
// =============================================================
export async function handleSattrumurai(id, env, sect = "T") {

  if (!id || isNaN(Number(id))) return err("Invalid sattrumurai_id");

  // ── 1. Master row ─────────────────────────────────────────
  const master = await env.db.prepare(`
    SELECT sattrumurai_id, name, tamil_name, thousand_id
    FROM   sattrumurai_master
    WHERE  sattrumurai_id = ?
  `).bind(id).first();

  if (!master) return err("Sattrumurai not found", 404);

  // ── 2. Sequence rows ──────────────────────────────────────
  const { results: seqRows } = await env.db.prepare(`
    SELECT sequence_no, entity_type, entity_id, is_dual_recital
    FROM   sattrumurai_sequence
    WHERE  sattrumurai_id = ?
    ORDER  BY sequence_no
  `).bind(id).all();

  if (!seqRows.length) {
    return json({ success: true, sattrumurai: master, sequence: [] });
  }

  // ── 3. Split by type ──────────────────────────────────────
  const pasuramIds = seqRows.filter(r => r.entity_type === "pasuram").map(r => r.entity_id);
  const fixedIds   = seqRows.filter(r => r.entity_type === "fixed_text").map(r => r.entity_id);
  const vazhiIds   = seqRows.filter(r => r.entity_type === "vazhi").map(r => r.entity_id);

  // ── 4. Fetch pasurams ─────────────────────────────────────
  const pasuramMap = {};

  for (const gno of pasuramIds) {

    const pm = await env.db.prepare(`
      SELECT global_no, section_id, double_recital
      FROM   pasuram_master
      WHERE  global_no = ?
    `).bind(gno).first();

    if (!pm) continue;

    // Section 21: திருவெழுகூற்றிருக்கை
    if (pm.section_id === 21) {
      const { results: kLines } = await env.db.prepare(`
        SELECT line_no, line_text, dual_recital
        FROM   thiruvezhukootrarikkai_master
        WHERE  section_id = 21
        ORDER  BY line_no ASC
      `).all();

      pasuramMap[gno] = {
        global_no:  pm.global_no,
        section_id: pm.section_id,
        lines: kLines.map(l => ({ text: l.line_text, group: 1 })),
      };
      continue;
    }

    // Section 22: சிறியதிருமடல் (madal_id=1)
    if (pm.section_id === 22) {
      const { results: mLines } = await env.db.prepare(`
        SELECT couplet_no, line_1, line_2, line_3, line_4,
               line_5, line_6, line_7, line_8
        FROM   madal_unit_master
        WHERE  madal_id = 1
        ORDER  BY couplet_no ASC
      `).all();

      const lines = [];
      for (const row of mLines) {
        for (let i = 1; i <= 8; i++) {
          const t = row[`line_${i}`];
          if (t) lines.push({ text: t, group: 1 });
        }
      }
      pasuramMap[gno] = { global_no: pm.global_no, section_id: pm.section_id, lines };
      continue;
    }

    // Section 23: பெரியதிருமடல் (madal_id=2)
    if (pm.section_id === 23) {
      const { results: mLines } = await env.db.prepare(`
        SELECT couplet_no, line_1, line_2, line_3, line_4,
               line_5, line_6, line_7, line_8
        FROM   madal_unit_master
        WHERE  madal_id = 2
        ORDER  BY couplet_no ASC
      `).all();

      const lines = [];
      for (const row of mLines) {
        for (let i = 1; i <= 8; i++) {
          const t = row[`line_${i}`];
          if (t) lines.push({ text: t, group: 1 });
        }
      }
      pasuramMap[gno] = { global_no: pm.global_no, section_id: pm.section_id, lines };
      continue;
    }

    // Normal pasuram — join pasuram_line_master
    const { results: rows } = await env.db.prepare(`
      SELECT line_no, line_text, recital_group
      FROM   pasuram_line_master
      WHERE  global_no = ?
      ORDER  BY line_no ASC
    `).bind(gno).all();

    pasuramMap[gno] = {
      global_no:      pm.global_no,
      section_id:     pm.section_id,
      double_recital: pm.double_recital,
      lines: rows.map(l => ({ text: l.line_text, group: l.recital_group })),
    };
  }

  // ── 5. Fetch fixed_text ───────────────────────────────────
  const fixedMap = {};

  for (const fid of fixedIds) {
    const fm = await env.db.prepare(`
      SELECT fixed_id, name
      FROM   fixed_text_master
      WHERE  fixed_id = ?
    `).bind(fid).first();

    if (!fm) continue;

    const { results: fLines } = await env.db.prepare(`
      SELECT line_text
      FROM   fixed_text_line_master
      WHERE  fixed_id = ?
      ORDER  BY line_no ASC
    `).bind(fid).all();

    fixedMap[fid] = {
      fixed_id: fm.fixed_id,
      name:     fm.name,
      lines:    fLines.map(r => r.line_text),
    };
  }

  // ── 6. Fetch vazhi_thirunamam ─────────────────────────────
  // entity_id in vazhi_thirunamam_master = author_id in author_master
  const vazhiMap = {};

  for (const vid of vazhiIds) {
    const vm = await env.db.prepare(`
      SELECT vazhi_id, entity_id
      FROM   vazhi_thirunamam_master
      WHERE  vazhi_id = ?
    `).bind(vid).first();

    if (!vm) continue;

    const author = await env.db.prepare(`
      SELECT canonical_name
      FROM   author_master
      WHERE  author_id = ?
    `).bind(vm.entity_id).first();

    const rawName  = author?.canonical_name || "";
    const vazhiName = rawName.startsWith("ஸ்ரீ") ? rawName : "ஸ்ரீ " + rawName;

    const { results: vLines } = await env.db.prepare(`
      SELECT vazhi_group, line_text
      FROM   vazhi_thirunamam_line_master
      WHERE  vazhi_id = ?
      ORDER  BY vazhi_group ASC, line_no ASC
    `).bind(vid).all();

    if (!vLines.length) continue;

    const groupsObj = {};
    for (const l of vLines) {
      if (!groupsObj[l.vazhi_group]) groupsObj[l.vazhi_group] = [];
      groupsObj[l.vazhi_group].push(l.line_text);
    }

    vazhiMap[vid] = {
      vazhi_id:   vid,
      vazhi_name: vazhiName,
      groups: Object.entries(groupsObj)
                    .sort(([a], [b]) => Number(a) - Number(b))
                    .map(([group_no, lines]) => ({ group_no: Number(group_no), lines })),
    };
  }

  // ── 7. Assemble sequence ──────────────────────────────────
  const sequence = seqRows.map(row => {
    let content = null;
    if (row.entity_type === "pasuram")    content = pasuramMap[row.entity_id] || null;
    if (row.entity_type === "fixed_text") content = fixedMap[row.entity_id]   || null;
    if (row.entity_type === "vazhi")      content = vazhiMap[row.entity_id]   || null;

    return {
      sequence_no:     row.sequence_no,
      entity_type:     row.entity_type,
      entity_id:       row.entity_id,
      is_dual_recital: row.is_dual_recital,
      content,
    };
  });

  return json({ success: true, sattrumurai: master, sequence });
}


// =============================================================
// handleNithyanusandhanam — paste into index.js
// Add route: if (url.pathname.includes("/api/nithyanusandhanam")) {
//              return handleNithyanusandhanam(request, env);
//            }
// =============================================================

async function handleNithyanusandhanam(request, env) {
  const url = new URL(request.url);
  const sub = url.searchParams.get("sub") || "sequence";
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*"
  };

  // ── Sequence table ──────────────────────────────────────────
  if (sub === "sequence") {
    const sect    = url.searchParams.get("sect") || "T";
    const subsect = url.searchParams.get("subsect") || "";
    const isMadam = sect === "V" && subsect === "madam";
    // 'B' = shared. 'M' rows are Madam-only (Ahobila Madam extras such as
    // the adaikkalappathu sections) — included ONLY for V + subsect=madam,
    // and excluded for plain Vadagalai. Rows tagged 'T'/'V' behave as before.
    const res = await env.db.prepare(
      `SELECT id, seq_no, item_type, display_label, ref_type, ref_value,
              group_key, show_in_index, is_active, notes
       FROM nithyanusandhanam_sequence
       WHERE (sect = ? OR sect = 'B' OR (? = 1 AND sect = 'M'))
       ORDER BY seq_no`
    ).bind(sect, isMadam ? 1 : 0).all();
    return new Response(JSON.stringify(res.results), { headers });
  }

  // ── Fixed text (eyal saathu / sattrumuran) ──────────────────
  if (sub === "fixed") {
    const id = url.searchParams.get("id");
    const sect = url.searchParams.get("sect") || "T";
    const lines = await env.db.prepare(
      `SELECT line_no, line_text FROM fixed_text_line_master
       WHERE fixed_id = ?
       AND (sect = ? OR sect = 'B')
       ORDER BY line_no`
    ).bind(id, sect).all();
    return new Response(JSON.stringify({ lines: lines.results }), { headers });
  }

  // =============================================================
// ALSO FIX the vazhi sub — replace the existing loop with single JOIN:
// =============================================================

  // ── Vazhi thirunamam (FAST — single JOIN query) ─────────────────────────────
  if (sub === "vazhi") {
    const sect = url.searchParams.get("sect") || "T";
    // Thenkalai: include 24,25 (Manavala Mamunigal), exclude 38 (Desikan)
    // Vadagalai: include 38 (Desikan naalpattu), exclude 24,25
    // Use explicit conditions instead of dynamic SQL (D1 safe)
    const vazhiWhereClause = sect === 'V'
      ? "v.vazhi_id NOT IN (24, 25)"
      : "v.vazhi_id NOT IN (38)";

    const mastersSql = `SELECT v.vazhi_id, v.entity_id,
              COALESCE(a.canonical_name, 'வாழி திருநாமம்') as name
       FROM vazhi_thirunamam_master v
       LEFT JOIN author_master a ON v.entity_id = a.author_id
       WHERE ${vazhiWhereClause}
       ORDER BY v.vazhi_id`;
    const masters = await env.db.prepare(mastersSql).all();

    const linesSql = `SELECT vazhi_id, line_no, line_text, vazhi_group
       FROM vazhi_thirunamam_line_master
       WHERE ${vazhiWhereClause.replace('v.vazhi_id', 'vazhi_id')}
       ORDER BY vazhi_id, vazhi_group, line_no`;
    const allLines = await env.db.prepare(linesSql).all();

    // Group lines by vazhi_id
    const lineMap = {};
    for (const l of allLines.results) {
      if (!lineMap[l.vazhi_id]) lineMap[l.vazhi_id] = [];
      lineMap[l.vazhi_id].push(l);
    }

    const result = masters.results.map(m => ({
      vazhi_id:  m.vazhi_id,
      entity_id: m.entity_id,
      name:      m.name,
      lines:     lineMap[m.vazhi_id] || []
    }));

    return new Response(JSON.stringify(result), { headers });
  }


    // =============================================================
// ADD THIS TO handleNithyanusandhanam in index.js
// New sub = "prefetch" — returns ALL data needed for NNC in ONE call
// This eliminates ~100 individual API calls during rendering
//
// Add this block BEFORE the final "Unknown sub" return:
// =============================================================

  // ── Prefetch: all pasurams + display data for all NNC sections ──────────────
  if (sub === "prefetch") {

    // All section_ids used in NNC sequence
    const NNC_SECTIONS = [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 18, 22, 23, 24, 25, 26];

    // Fetch ALL pasurams for all sections in parallel
    const pasuramPromises = NNC_SECTIONS.map(secId =>
      env.db.prepare(`
        SELECT
          p.global_no, p.local_pasuram_no AS local_no,
          p.section_id, p.pathu_id, p.thirumozhi_id,
          p.double_recital, p.has_audio,
          s.section_name,
          pm.pathu_name, pm.pathu_subunit_name,
          pm.thirumozhi_heading AS pathu_thirumozhi_heading,
          tm.thirumozhi_name, tm.thirumozhi_heading,
          l.line_no, l.line_text, l.recital_group
        FROM pasuram_master p
        LEFT JOIN section_master s ON p.section_id = s.section_id
        LEFT JOIN pathu_master pm ON p.pathu_id = pm.pathu_id
        LEFT JOIN thirumozhi_master tm ON p.thirumozhi_id = tm.thirumozhi_id
        JOIN pasuram_line_master l ON p.global_no = l.global_no
        WHERE p.section_id = ?
        ORDER BY p.global_no ASC, l.line_no ASC
      `).bind(secId).all()
    );

    // Fetch ALL display data for all sections in parallel
    const displayPromises = NNC_SECTIONS.map(secId =>
      env.db.prepare(`
        SELECT entity_type, entity_id, meta_key, meta_value, sequence_no
        FROM entity_master
        WHERE display_flag = 1
        AND (
          (entity_type = 'pasuram' AND entity_id BETWEEN
            (SELECT global_no_start FROM section_master WHERE section_id = ?)
            AND
            (SELECT global_no_end FROM section_master WHERE section_id = ?))
          OR (entity_type = 'pathu' AND entity_id IN
            (SELECT pathu_id FROM pathu_master WHERE section_id = ?))
          OR (entity_type = 'thirumozhi' AND entity_id IN
            (SELECT thirumozhi_id FROM thirumozhi_master WHERE section_id = ?))
          OR (entity_type = 'section' AND entity_id = ?)
        )
        ORDER BY entity_type, entity_id, sequence_no
      `).bind(secId, secId, secId, secId, secId).all()
    );

    // Fetch thaniyan data for all sections
    const thaniyanPromises = NNC_SECTIONS.map(secId =>
      env.db.prepare(`
        SELECT
          tm.thaniyan_id, tm.canonical_name, tm.section_id, tm.thaniyan_type,
          tl.line_no, tl.line_text, tl.line_role, tl.line_group, tl.prosody_id
        FROM thaniyan_master tm
        JOIN thaniyan_line_master tl
          ON (tl.thaniyan_ref = 'section_' || ? OR tl.thaniyan_ref = 'global')
        WHERE tm.section_id = ? OR tm.thaniyan_type = 'global'
        ORDER BY tm.thaniyan_id, tl.line_no
      `).bind(secId, secId).all()
    );

    // Prosody data (same for all)
    const prosodyScope = await env.db.prepare(
      `SELECT prosody_id, start_global_no, end_global_no FROM prosody_scope_map`
    ).all();

    const prosodyMaster = await env.db.prepare(
      `SELECT prosody_id, canonical_name_tamil FROM prosody_master`
    ).all();

    // Section closing for all sections
    const sectionClosing = await env.db.prepare(
      `SELECT section_id, closing_text FROM section_closing_master
       WHERE section_id IN (${NNC_SECTIONS.join(",")})`
    ).all();

    // Vazhi thirunamam — single query with JOIN (replaces N sequential queries)
    const vazhiMasters = await env.db.prepare(
      `SELECT v.vazhi_id, v.entity_id,
              COALESCE(a.canonical_name, 'வாழி திருநாமம்') as name
       FROM vazhi_thirunamam_master v
       LEFT JOIN author_master a ON v.entity_id = a.author_id
       ORDER BY v.vazhi_id`
    ).all();

    const vazhiLines = await env.db.prepare(
      `SELECT vazhi_id, line_no, line_text, vazhi_group
       FROM vazhi_thirunamam_line_master
       ORDER BY vazhi_id, vazhi_group, line_no`
    ).all();

    // Wait for all parallel fetches
    const [pasuramResults, displayResults, thaniyanResults] = await Promise.all([
      Promise.all(pasuramPromises),
      Promise.all(displayPromises),
      Promise.all(thaniyanPromises)
    ]);

    // Group pasurams by section_id and process lines
    const pasuramsBySection = {};
    for (let i = 0; i < NNC_SECTIONS.length; i++) {
      const secId = NNC_SECTIONS[i];
      const rows = pasuramResults[i].results || [];
      const grouped = {};
      for (const row of rows) {
        if (!grouped[row.global_no]) {
          grouped[row.global_no] = {
            global_no: row.global_no,
            local_no: row.local_no,
            section_id: row.section_id,
            pathu_id: row.pathu_id,
            thirumozhi_id: row.thirumozhi_id,
            section_name: row.section_name,
            pathu_name: row.pathu_name,
            pathu_subunit_name: row.pathu_subunit_name,
            thirumozhi_name: row.thirumozhi_name,
            double_recital: row.double_recital,
            thirumozhi_heading: row.pathu_thirumozhi_heading || row.thirumozhi_heading || "",
            lines: []
          };
        }
        grouped[row.global_no].lines.push({
          text: row.line_text,
          group: row.recital_group
        });
      }
      pasuramsBySection[secId] = Object.values(grouped);
    }

    // Group display data by section_id
    const displayBySection = {};
    for (let i = 0; i < NNC_SECTIONS.length; i++) {
      const secId = NNC_SECTIONS[i];
      displayBySection[secId] = displayResults[i].results || [];
    }

    // Group thaniyan by section_id
    const thaniyanBySection = {};
    for (let i = 0; i < NNC_SECTIONS.length; i++) {
      const secId = NNC_SECTIONS[i];
      thaniyanBySection[secId] = thaniyanResults[i].results || [];
    }

    // Group vazhi lines by vazhi_id
    const vazhiLineMap = {};
    for (const l of vazhiLines.results) {
      if (!vazhiLineMap[l.vazhi_id]) vazhiLineMap[l.vazhi_id] = [];
      vazhiLineMap[l.vazhi_id].push(l);
    }
    const vazhi = vazhiMasters.results.map(m => ({
      vazhi_id: m.vazhi_id,
      entity_id: m.entity_id,
      name: m.name,
      lines: vazhiLineMap[m.vazhi_id] || []
    }));

    return new Response(JSON.stringify({
      pasurams:       pasuramsBySection,
      display:        displayBySection,
      thaniyan:       thaniyanBySection,
      prosodyScope:   prosodyScope.results,
      prosodyMaster:  prosodyMaster.results,
      sectionClosing: sectionClosing.results,
      vazhi
    }), { headers });
  }


  return new Response(
    JSON.stringify({ error: "Unknown sub" }),
    { status: 400, headers }
  );
}




// =============================================================
// STEP 1: Add this line to your worker router (before the 404):
//
//   if (url.pathname.includes("/api/divyadesam")) {
//     return handleDivyadesam(request, env);
//   }
//
// STEP 2: Paste everything below this comment at the bottom
//         of your existing worker index.js
// =============================================================

// section_id → author chronological id (matches fullAzhwars.js)
const SECTION_AUTHOR = {
  1:7,2:7,3:8,4:8,5:9,6:4,7:10,8:10,9:11,10:5,
  11:12,12:12,13:12,14:1,15:2,16:3,17:4,
  18:6,19:6,20:6,21:12,22:12,23:12,24:13,26:6
};

function ddJson(data) {
  return new Response(JSON.stringify(data), {
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
  });
}

async function ddMadalLineMap(url, env) {
  const section_id = url.searchParams.get("section_id");
  const desam_id   = url.searchParams.get("desam_id");
  const res = await env.db.prepare(
    `SELECT couplet_no, line_no 
     FROM madal_divyadesam_line_map
     WHERE section_id = ? AND divyadesam_id = ?`
  ).bind(section_id, desam_id).all();
  return ddJson(res.results);
}


async function handleDivyadesam(request, env) {
  const url = new URL(request.url);
  const sub = url.searchParams.get("sub") || "list";
  try {
    if (sub === "list")       return await ddList(env);
    if (sub === "debug-map")  {
      const did = url.searchParams.get("desam_id");
      const r = await env.db.prepare(
        `SELECT global_no FROM pasuram_divyadesam_map WHERE divyadesam_id = ? ORDER BY global_no`
      ).bind(did).all();
      const gnos = r.results.map(x => Number(x.global_no));
      return ddJson({ total: gnos.length, has2673: gnos.includes(2673), has2674: gnos.includes(2674), sample_last5: gnos.slice(-5) });
    }
    if (sub === "by-desam")   return await ddByDesam(url, env);
    if (sub === "by-desam-full") return await ddByDesamFull(url, env);
    if (sub === "by-azhwar-full") return await ddByAzhwarFull(url, env);
    if (sub === "by-azhwar")  return await ddByAzhwar(url, env);
    if (sub === "by-region")  return await ddByFilter("traditional_region", url.searchParams.get("region"), env);
    if (sub === "by-state")   return await ddByFilter("state", url.searchParams.get("state"), env);
    if (sub === "by-district") return await ddByFilter("district", url.searchParams.get("district"), env);
    if (sub === "special")    return await ddSpecial(url, env);
    if (sub === "filters")    return await ddFilters(env);
    if (sub === "madal-line-map") return await ddMadalLineMap(url, env);

    // ── ADD THIS BLOCK ──────────────────────────────────────────
    if (sub === "aliases") {
      const rows = await env.db.prepare(
        `SELECT entity_id, alias_text 
         FROM search_alias 
         WHERE entity_type = 'divyadesam'
         ORDER BY entity_id`
      ).all();
      return ddJson(rows.results);
    }
    // ────────────────────────────────────────────────────────────
    if (sub === "archanai") {
  const res = await env.db.prepare(`
    SELECT dm.divyadesam_id,
           dm.canonical_name,
           dm.canonical_name_hi, dm.canonical_name_te, dm.canonical_name_kn, dm.canonical_name_ml,
           dd.perumal_name,
           dd.perumal_name_hi, dd.perumal_name_te, dd.perumal_name_kn, dd.perumal_name_ml,
           dd.thayar_name,
           dd.thayar_name_hi, dd.thayar_name_te, dd.thayar_name_kn, dd.thayar_name_ml,
           dd.archana_namavalli,
           dd.archana_namavalli_hi, dd.archana_namavalli_te, dd.archana_namavalli_kn, dd.archana_namavalli_ml
    FROM   divyadesam_master dm
    LEFT JOIN divyadesam_deity_master dd USING(divyadesam_id)
    ORDER  BY dm.divyadesam_id
  `).all();
  return ddJson(res.results);
}

if (sub === "aliases") {
  const rows = await env.db.prepare(
    `SELECT entity_id, alias FROM search_alias
     WHERE entity_type = 'divyadesam'
     ORDER BY entity_id`
  ).all();
  return ddJson(rows.results);
}



    return ddJson({ error: "Unknown sub" });
  } catch (err) {
    return ddJson({ error: err.message });
  }
}

// ── 1. Full list of all divyadesams ──────────────────────────────────────────
async function ddList(env) {
  const dm = await env.db.prepare(
    `SELECT divyadesam_id, canonical_name, traditional_region, state, district
     FROM divyadesam_master ORDER BY divyadesam_id`
  ).all();

  const deity = await env.db.prepare(
    `SELECT divyadesam_id, perumal_name, thayar_name FROM divyadesam_deity_master`
  ).all();

  const deityMap = {};
  for (const d of deity.results) deityMap[d.divyadesam_id] = d;

  // Derive azhwar ownership from pasuram_divyadesam_map + pasuram_master section_id
  // (author_divyadesam_map may be empty; this is always accurate)
  const secAzhwarMap = {
    1:7,2:7,3:8,4:8,5:9,6:4,7:10,8:10,9:11,10:5,
    11:12,12:12,13:12,14:1,15:2,16:3,17:4,
    18:6,19:6,20:6,21:12,22:12,23:12,24:13,26:6
  };
  const secThousandMap = {
    1:1,2:1,3:1,4:1,5:1,6:1,7:1,8:1,9:1,10:1,
    11:2,12:2,13:2,
    14:3,15:3,16:3,17:3,18:3,19:3,20:3,21:3,22:3,23:3,24:3,
    26:4
  };

  // get section_id per desam from pasuram_divyadesam_map + pasuram_master
  const secRes = await env.db.prepare(
    `SELECT pdm.divyadesam_id, pm.section_id, COUNT(*) as cnt
     FROM pasuram_divyadesam_map pdm
     JOIN pasuram_master pm ON pdm.global_no = pm.global_no
     GROUP BY pdm.divyadesam_id, pm.section_id`
  ).all();

  const azhwarIds = {};        // divyadesam_id -> [author_ids]
  const azhwarCnts = {};       // divyadesam_id -> { author_id: count }
  const thousandSets = {};     // divyadesam_id -> Set of thousand_ids
  for (const r of secRes.results) {
    const aid = secAzhwarMap[r.section_id];
    const tid = secThousandMap[r.section_id];
    if (!aid) continue;
    if (!azhwarIds[r.divyadesam_id]) { azhwarIds[r.divyadesam_id] = []; }
    if (!azhwarIds[r.divyadesam_id].includes(aid)) azhwarIds[r.divyadesam_id].push(aid);
    if (!azhwarCnts[r.divyadesam_id]) azhwarCnts[r.divyadesam_id] = {};
    azhwarCnts[r.divyadesam_id][aid] = (azhwarCnts[r.divyadesam_id][aid] || 0) + r.cnt;
    if (!thousandSets[r.divyadesam_id]) thousandSets[r.divyadesam_id] = new Set();
    if (tid) thousandSets[r.divyadesam_id].add(tid);
  }

  // thousand_ids and azhwar_ids derived from pasuram data above
  return ddJson(dm.results.map(d => {
    const aids = azhwarIds[d.divyadesam_id] || [];
    const tids = thousandSets[d.divyadesam_id] ? [...thousandSets[d.divyadesam_id]].sort() : [];
    const azhwarCounts = azhwarCnts[d.divyadesam_id] || {};
    const totalPasurams = Object.values(azhwarCounts).reduce((s,v) => s+v, 0);
    return {
      ...d,
      perumal_name:   deityMap[d.divyadesam_id]?.perumal_name || "",
      thayar_name:    deityMap[d.divyadesam_id]?.thayar_name  || "",
      azhwar_ids:     aids,
      thousand_ids:   tids,
      total_pasurams: totalPasurams,
      azhwar_counts:  azhwarCounts  // { "7": 5, "12": 10 } azhwar_id -> count
    };
  }));
}

// ── 2. All pasurams for ONE desam, grouped by azhwar ─────────────────────────
async function ddByDesam(url, env) {
  const desam_id = url.searchParams.get("desam_id");

  const desam = await env.db.prepare(
    `SELECT dm.*, dd.perumal_name, dd.thayar_name
     FROM divyadesam_master dm
     LEFT JOIN divyadesam_deity_master dd USING(divyadesam_id)
     WHERE dm.divyadesam_id = ?`
  ).bind(desam_id).first();

  const mapRes = await env.db.prepare(
    `SELECT global_no, notes, annotation FROM pasuram_divyadesam_map
     WHERE divyadesam_id = ? ORDER BY global_no`
  ).bind(desam_id).all();

  if (!mapRes.results.length) return ddJson({ desam, azhwars: [] });

  const globalNos = mapRes.results.map(r => Number(r.global_no));
  const notesMap = {};
  for (const r of mapRes.results) notesMap[Number(r.global_no)] = r;

  // batch to avoid D1 "too many SQL variables" — max 50 at a time
  // Handle special global_nos 2672/2673/2674 (sections 21/22/23)
  // Their lines are not in pasuram_line_master — fetch metadata only
  const SPECIAL_GNO = [2672, 2673, 2674];
  const specialGnos = globalNos.filter(n => SPECIAL_GNO.includes(n));
  const normalGnos  = globalNos.filter(n => !SPECIAL_GNO.includes(n));

  const normalPasurams = await ddFetchPasuramsBatched(env, normalGnos);
  // Special gnos are NOT in pasuram_master — build synthetic objects
  const SPECIAL_META = {
    2672: { section_id:21, section_name:"திருவெழுகூற்றிருக்கை" },
    2673: { section_id:22, section_name:"சிறியதிருமடல்" },
    2674: { section_id:23, section_name:"பெரியதிருமடல்" }
  };
  const specialPasurams = specialGnos.map(gno => ({
    global_no: gno, local_no: 1,
    section_id: SPECIAL_META[gno].section_id,
    section_name: SPECIAL_META[gno].section_name,
    pathu_id: null, thirumozhi_id: null,
    double_recital: 0, pathu_name: null,
    pathu_subunit_name: null, thirumozhi_name: null,
    thirumozhi_heading: "", lines: []
  }));

  const pasurams = [...normalPasurams, ...specialPasurams]
    .sort((a, b) => a.global_no - b.global_no);

  const displayMap = await ddFetchDisplayBatched(env, globalNos);

  // group by azhwar chronological order
  const groups = {};
  for (const p of pasurams) {
    const aid = SECTION_AUTHOR[p.section_id] || 0;
    if (!groups[aid]) groups[aid] = [];
    groups[aid].push({
      ...p,
      display:    displayMap[p.global_no]   || [],
      notes:      notesMap[p.global_no]?.notes      || "",
      annotation: notesMap[p.global_no]?.annotation || ""
    });
  }

  const azhwars = Object.entries(groups)
    .sort(([a],[b]) => Number(a) - Number(b))
    .map(([aid, pas]) => ({ author_id: Number(aid), pasurams: pas }));

  return ddJson({ desam, azhwars });
}

// ── 3. All desams + pasurams for ONE azhwar ───────────────────────────────────
// Uses pasuram_divyadesam_map + section_id (author_divyadesam_map may be empty)
async function ddByAzhwar(url, env) {
  const author_id = Number(url.searchParams.get("author_id"));

  // sections belonging to this azhwar (static map)
  const authorSections = Object.entries(SECTION_AUTHOR)
    .filter(([,aid]) => Number(aid) === author_id)
    .map(([sid]) => Number(sid));
  if (!authorSections.length) return ddJson({ author_id, desams: [] });

  // get all divyadesam_ids where this azhwar has pasurams
  // by joining pasuram_divyadesam_map with pasuram_master on section_id
  const ph = authorSections.map(() => "?").join(",");
  // Special global_nos not in pasuram_master — add them via UNION
  // section 21→2672, 22→2673, 23→2674
  const SPECIAL_SECTION_GNO = { 21:2672, 22:2673, 23:2674 };
  const specialGnosForAzhwar = authorSections
    .filter(s => SPECIAL_SECTION_GNO[s])
    .map(s => SPECIAL_SECTION_GNO[s]);

  // Normal desams via pasuram_master join
  const desamRes = await env.db.prepare(
    `SELECT DISTINCT pdm.divyadesam_id
     FROM pasuram_divyadesam_map pdm
     JOIN pasuram_master pm ON pdm.global_no = pm.global_no
     WHERE pm.section_id IN (${ph})
     ORDER BY pdm.divyadesam_id`
  ).bind(...authorSections).all();

  // Special desams via direct global_no lookup (bypass pasuram_master)
  let specialDesamIds = [];
  if (specialGnosForAzhwar.length) {
    const sph = specialGnosForAzhwar.map(() => "?").join(",");
    const sRes = await env.db.prepare(
      `SELECT DISTINCT divyadesam_id FROM pasuram_divyadesam_map
       WHERE global_no IN (${sph}) ORDER BY divyadesam_id`
    ).bind(...specialGnosForAzhwar).all();
    specialDesamIds = sRes.results.map(r => r.divyadesam_id);
  }

  // Merge and deduplicate desam ids
  const allDesamIds = [...new Set([
    ...desamRes.results.map(r => r.divyadesam_id),
    ...specialDesamIds
  ])].sort((a,b) => a-b);

  // Replace desamRes.results with merged list for the loop below
  const mergedDesamResults = allDesamIds.map(id => ({ divyadesam_id: id }));

  const desams = [];
  for (const { divyadesam_id } of mergedDesamResults) {
    const desam = await env.db.prepare(
      `SELECT dm.*, dd.perumal_name, dd.thayar_name
       FROM divyadesam_master dm
       LEFT JOIN divyadesam_deity_master dd USING(divyadesam_id)
       WHERE dm.divyadesam_id = ?`
    ).bind(divyadesam_id).first();

    // get only this azhwar's pasurams for this desam
    // Normal pasurams via pasuram_master join
    const mapRes = await env.db.prepare(
      `SELECT pdm.global_no, pdm.notes, pdm.annotation
       FROM pasuram_divyadesam_map pdm
       JOIN pasuram_master pm ON pdm.global_no = pm.global_no
       WHERE pdm.divyadesam_id = ? AND pm.section_id IN (${ph})
       ORDER BY pdm.global_no`
    ).bind(divyadesam_id, ...authorSections).all();

    // Special pasurams not in pasuram_master — fetch directly
    let specialMapRes = { results: [] };
    if (specialGnosForAzhwar.length) {
      const sph2 = specialGnosForAzhwar.map(() => "?").join(",");
      specialMapRes = await env.db.prepare(
        `SELECT global_no, notes, annotation FROM pasuram_divyadesam_map
         WHERE divyadesam_id = ? AND global_no IN (${sph2})
         ORDER BY global_no`
      ).bind(divyadesam_id, ...specialGnosForAzhwar).all();
    }

    // Merge both result sets
    const allMapResults = [
      ...mapRes.results,
      ...specialMapRes.results
    ].sort((a,b) => Number(a.global_no) - Number(b.global_no));

    if (!mapRes.results.length) continue;

    const gnos = allMapResults.map(r => Number(r.global_no));
    const notesMap = {};
    for (const r of allMapResults) notesMap[Number(r.global_no)] = r;

    // Special global_nos NOT in pasuram_master — build synthetic objects
    const SPECIAL_GNO = [2672, 2673, 2674];
    const specialGnos = gnos.filter(n => SPECIAL_GNO.includes(n));
    const normalGnos  = gnos.filter(n => !SPECIAL_GNO.includes(n));

    const normalPasurams = await ddFetchPasuramsBatched(env, normalGnos);

    const SPECIAL_META2 = {
      2672: { section_id:21, section_name:"திருவெழுகூற்றிருக்கை" },
      2673: { section_id:22, section_name:"சிறியதிருமடல்" },
      2674: { section_id:23, section_name:"பெரியதிருமடல்" }
    };
    const specialPasurams = specialGnos.map(gno => ({
      global_no: gno, local_no: 1,
      section_id: SPECIAL_META2[gno].section_id,
      section_name: SPECIAL_META2[gno].section_name,
      pathu_id: null, thirumozhi_id: null,
      double_recital: 0, pathu_name: null,
      pathu_subunit_name: null, thirumozhi_name: null,
      thirumozhi_heading: "", lines: []
    }));

    const pasurams = [...normalPasurams, ...specialPasurams]
      .sort((a, b) => a.global_no - b.global_no);

    const displayMap = await ddFetchDisplayBatched(env, gnos);

    if (!pasurams.length) continue;

    desams.push({
      ...desam,
      pasurams: pasurams.map(p => ({
        ...p,
        display:    displayMap[p.global_no] || [],
        notes:      notesMap[p.global_no]?.notes || "",
        annotation: notesMap[p.global_no]?.annotation || ""
      }))
    });
  }

  return ddJson({ author_id, desams });
}

// ── 4/5/6. By region / state / district ──────────────────────────────────────
async function ddByFilter(field, value, env) {
  const res = await env.db.prepare(
    `SELECT dm.divyadesam_id, dm.canonical_name, dm.traditional_region,
            dm.state, dm.district, dd.perumal_name, dd.thayar_name
     FROM divyadesam_master dm
     LEFT JOIN divyadesam_deity_master dd USING(divyadesam_id)
     WHERE dm.${field} = ? ORDER BY dm.divyadesam_id`
  ).bind(value).all();
  return ddJson(res.results);
}

// ── 7. Special groups (Thirunangur / Navathiruppathi / Irattai) ───────────────
async function ddSpecial(url, env) {
  const group = url.searchParams.get("group");
  if (!group) return ddJson({ error: "group required" });

  // Try multiple search strategies in order:
  // 1. entity_master with entity_type='divyadesam' and meta_category='group'
  // 2. divyadesam_alias_master alias columns
  // 3. traditional_region field
  // 4. canonical_name partial match

  // Terms matched to actual entity_master tag values:
  // Thirunangur: pathu tags contain "திருநாங்கூர்த்திருப்பதி 1..11"
  // Irattai: pathu 68-70 tagged "திருவாலி -திருநகரி" (note the space)
  // Navathiruppathi: no single tag — fallback to traditional_region/canonical_name
  const groupMeta = {
    thirunangur:     ["திருநாங்கூர்த்திருப்பதி", "திருநாங்கூர்"],
    navathiruppathi: ["நவதிருப்பதி", "navathiruppathi"],
    irattai:         ["திருவாலி -திருநகரி", "திருவாலி-திருநகரி", "இரட்டை"]
  };
  const terms = groupMeta[group];
  if (!terms) return ddJson({ error: "Unknown group" });

  let desamIds = [];

  // Strategy 1: entity_master pathu tags (e.g. "திருநாங்கூர்த்திருப்பதி 1")
  // pathu_ids -> global_nos -> divyadesam_ids via pasuram_divyadesam_map
  for (const term of terms) {
    const pathuRes = await env.db.prepare(
      `SELECT DISTINCT entity_id FROM entity_master
       WHERE entity_type='pathu' AND meta_value LIKE ? LIMIT 50`
    ).bind("%" + term + "%").all();
    if (pathuRes.results.length) {
      const pathuIds = pathuRes.results.map(x => x.entity_id);
      const ph = pathuIds.map(() => "?").join(",");
      const ddRes = await env.db.prepare(
        `SELECT DISTINCT pdm.divyadesam_id
         FROM pasuram_divyadesam_map pdm
         JOIN pasuram_master pm ON pdm.global_no = pm.global_no
         WHERE pm.pathu_id IN (${ph})`
      ).bind(...pathuIds).all();
      if (ddRes.results.length) { desamIds = ddRes.results.map(x => x.divyadesam_id); break; }
    }
  }

  // Strategy 2: divyadesam_alias_master (confirmed for Nava/Irattai)
  if (!desamIds.length) {
    for (const term of terms) {
      const r = await env.db.prepare(
        `SELECT DISTINCT divyadesam_id FROM divyadesam_alias_master
         WHERE alias_1 LIKE ? OR alias_2 LIKE ? OR alias_3 LIKE ?
            OR alias_4 LIKE ? OR alias_5 LIKE ? OR alias_6 LIKE ?
            OR alias_7 LIKE ? OR alias_8 LIKE ? OR alias_9 LIKE ?
            OR alias_10 LIKE ? LIMIT 20`
      ).bind(...Array(10).fill("%" + term + "%")).all();
      if (r.results.length) { desamIds = r.results.map(x => x.divyadesam_id); break; }
    }
  }

  // Strategy 3: entity_master with entity_type='divyadesam'
  if (!desamIds.length) {
    for (const term of terms) {
      const r = await env.db.prepare(
        `SELECT DISTINCT entity_id FROM entity_master
         WHERE entity_type='divyadesam' AND meta_value LIKE ? LIMIT 20`
      ).bind("%" + term + "%").all();
      if (r.results.length) { desamIds = r.results.map(x => x.entity_id); break; }
    }
  }

  // Strategy 4: traditional_region or canonical_name
  if (!desamIds.length) {
    for (const term of terms) {
      const r = await env.db.prepare(
        `SELECT divyadesam_id FROM divyadesam_master
         WHERE traditional_region LIKE ? OR canonical_name LIKE ?
         ORDER BY divyadesam_id LIMIT 20`
      ).bind("%" + term + "%", "%" + term + "%").all();
      if (r.results.length) { desamIds = r.results.map(x => x.divyadesam_id); break; }
    }
  }

  const desams = [];
  for (const did of desamIds) {
    const d = await env.db.prepare(
      `SELECT dm.*, dd.perumal_name, dd.thayar_name
       FROM divyadesam_master dm
       LEFT JOIN divyadesam_deity_master dd USING(divyadesam_id)
       WHERE dm.divyadesam_id = ?`
    ).bind(did).first();
    if (d) desams.push(d);
  }

  // Hardcoded fallback based on verified desam_ids from canonical name mapping
  if (!desamIds.length) {
    const FALLBACK = {
      thirunangur:     [30,31,32,33,34,35,36,37,38,39,40],
      navathiruppathi: [57,58,67,68,69,70,71,72,73],
      irattai:         [18]
    };
    desamIds = FALLBACK[group] || [];
  }

  if (!desamIds.length) {
    return ddJson({ group, desams: [], note: "No data found for this group." });
  }

  return ddJson({ group, desams });
}

// ── 8. Distinct filter values ─────────────────────────────────────────────────
async function ddFilters(env) {
  const [r, s, d] = await Promise.all([
    env.db.prepare(`SELECT DISTINCT traditional_region v FROM divyadesam_master WHERE traditional_region != '' ORDER BY traditional_region`).all(),
    env.db.prepare(`SELECT DISTINCT state v FROM divyadesam_master WHERE state != '' ORDER BY state`).all(),
    env.db.prepare(`SELECT DISTINCT district v FROM divyadesam_master WHERE district IS NOT NULL AND district != '' ORDER BY district`).all()
  ]);
  return ddJson({
    regions:   r.results.map(x => x.v),
    states:    s.results.map(x => x.v),
    districts: d.results.map(x => x.v)
  });
}

// ── Shared: fetch pasurams by global_nos list ─────────────────────────────────
async function ddFetchPasurams(env, globalNos) {
  if (!globalNos.length) return [];
  const ph = globalNos.map(() => "?").join(",");
  const res = await env.db.prepare(
    `SELECT p.global_no, p.local_pasuram_no, p.section_id, p.pathu_id,
            p.thirumozhi_id, p.double_recital, p.has_audio,
            s.section_name,
            pm.pathu_name, pm.pathu_subunit_name,
            pm.thirumozhi_heading AS pathu_thiru_heading,
            tm.thirumozhi_name, tm.thirumozhi_heading,
            l.line_no, l.line_text, l.recital_group
     FROM pasuram_master p
     LEFT JOIN section_master s    ON p.section_id    = s.section_id
     LEFT JOIN pathu_master pm     ON p.pathu_id      = pm.pathu_id
     LEFT JOIN thirumozhi_master tm ON p.thirumozhi_id = tm.thirumozhi_id
     JOIN pasuram_line_master l    ON p.global_no     = l.global_no
     WHERE p.global_no IN (${ph})
     ORDER BY p.global_no, l.line_no`
  ).bind(...globalNos).all();

  const grouped = {};
  for (const row of res.results) {
    if (!grouped[row.global_no]) {
      grouped[row.global_no] = {
        global_no:          row.global_no,
        local_no:           row.local_pasuram_no,
        section_id:         row.section_id,
        pathu_id:           row.pathu_id,
        thirumozhi_id:      row.thirumozhi_id,
        double_recital:     row.double_recital,
        section_name:       row.section_name,
        pathu_name:         row.pathu_name,
        pathu_subunit_name: row.pathu_subunit_name,
        thirumozhi_name:    row.thirumozhi_name,
        thirumozhi_heading: row.pathu_thiru_heading || row.thirumozhi_heading || "",
        lines: []
      };
    }
    grouped[row.global_no].lines.push({ text: row.line_text, group: row.recital_group });
  }
  return globalNos.map(n => grouped[n]).filter(Boolean);
}

// ── Shared: fetch per-pasuram display items ───────────────────────────────────
async function ddFetchDisplay(env, globalNos) {
  if (!globalNos.length) return {};
  const ph = globalNos.map(() => "?").join(",");
  const res = await env.db.prepare(
    `SELECT entity_id, meta_key, meta_value, sequence_no FROM entity_master
     WHERE display_flag=1 AND entity_type='pasuram' AND entity_id IN (${ph})
     ORDER BY entity_id, sequence_no`
  ).bind(...globalNos).all();
  const map = {};
  for (const row of res.results) {
    if (!map[row.entity_id]) map[row.entity_id] = [];
    map[row.entity_id].push({ text: row.meta_value, order: row.sequence_no });
  }
  return map;
}

// ── Batched wrappers (avoid D1 "too many SQL variables" limit of ~100) ────────
async function ddFetchPasuramsBatched(env, globalNos) {
  if (!globalNos.length) return [];
  const CHUNK = 50;
  const all = [];
  for (let i = 0; i < globalNos.length; i += CHUNK) {
    const res = await ddFetchPasurams(env, globalNos.slice(i, i + CHUNK));
    all.push(...res);
  }
  const map = {};
  for (const p of all) map[p.global_no] = p;
  return globalNos.map(n => map[n]).filter(Boolean);
}

async function ddFetchDisplayBatched(env, globalNos) {
  if (!globalNos.length) return {};
  const CHUNK = 50;
  const combined = {};
  for (let i = 0; i < globalNos.length; i += CHUNK) {
    Object.assign(combined, await ddFetchDisplay(env, globalNos.slice(i, i + CHUNK)));
  }
  return combined;
}

// =============================================================
// HANDLER: by-desam-full — everything in ONE response
// Returns desam + azhwars + pasurams + thaniyan + display + prosody + closing
// Frontend renders directly — zero extra fetches needed
// =============================================================
async function ddByDesamFull(url, env) {
  const desam_id = url.searchParams.get("desam_id");

  // 1. Desam info
  const desam = await env.db.prepare(
    `SELECT dm.*, dd.perumal_name, dd.thayar_name
     FROM divyadesam_master dm
     LEFT JOIN divyadesam_deity_master dd USING(divyadesam_id)
     WHERE dm.divyadesam_id = ?`
  ).bind(desam_id).first();

  // 2. All global_nos for this desam
  const mapRes = await env.db.prepare(
    `SELECT global_no, notes, annotation FROM pasuram_divyadesam_map
     WHERE divyadesam_id = ? ORDER BY global_no`
  ).bind(desam_id).all();

  if (!mapRes.results.length) return ddJson({ desam, azhwars: [] });

  const globalNos = mapRes.results.map(r => Number(r.global_no));
  const notesMap = {};
  for (const r of mapRes.results) notesMap[Number(r.global_no)] = r;

  // 3. Special gnos (not in pasuram_master)
  const SPECIAL_GNO = [2672, 2673, 2674];
  const specialGnos = globalNos.filter(n => SPECIAL_GNO.includes(n));
  const normalGnos  = globalNos.filter(n => !SPECIAL_GNO.includes(n));

  const normalPasurams = await ddFetchPasuramsBatched(env, normalGnos);
  const SPECIAL_META = {
    2672: { section_id:21, section_name:"திருவெழுகூற்றிருக்கை" },
    2673: { section_id:22, section_name:"சிறியதிருமடல்" },
    2674: { section_id:23, section_name:"பெரியதிருமடல்" }
  };
  const specialPasurams = specialGnos.map(gno => ({
    global_no: gno, local_no: 1,
    section_id: SPECIAL_META[gno].section_id,
    section_name: SPECIAL_META[gno].section_name,
    pathu_id: null, thirumozhi_id: null,
    double_recital: 0, lines: []
  }));

  const allPasurams = [...normalPasurams, ...specialPasurams]
    .sort((a, b) => a.global_no - b.global_no);

  // 4. Get unique section_ids
  const sectionIds = [...new Set(allPasurams.map(p => p.section_id))];

  // 5. Fetch thaniyan for all sections in parallel
  const thaniyanMap = {};
  const SKIP_THANIYAN = [2, 12, 13];
  await Promise.all(sectionIds.map(async (sid) => {
    if (SKIP_THANIYAN.includes(sid)) { thaniyanMap[sid] = { thaniyan: [], prosodyMap: {} }; return; }
    const globalRes = await env.db.prepare(
      `SELECT tm.thaniyan_id, tm.canonical_name, tl.line_no, tl.line_text,
              tl.line_role, tl.line_group, tl.prosody_id
       FROM thaniyan_master tm
       JOIN thaniyan_line_master tl ON tl.thaniyan_ref = ?
       WHERE tm.section_id = ? ORDER BY tm.thaniyan_id, tl.line_no`
    ).bind("section_" + sid, sid).all();
    const prosodyRes = await env.db.prepare(
      `SELECT prosody_id, canonical_name_tamil FROM prosody_master`
    ).all();
    const prosodyMap = {};
    for (const r of prosodyRes.results) prosodyMap[String(r.prosody_id)] = r.canonical_name_tamil;
    const grouped = {};
    for (const r of globalRes.results) {
      if (!grouped[r.thaniyan_id]) grouped[r.thaniyan_id] = { title: r.canonical_name, lines: [], type: "section" };
      grouped[r.thaniyan_id].lines.push({ line_no: r.line_no, line_text: r.line_text, line_role: r.line_role, line_group: r.line_group, prosody_id: r.prosody_id });
    }
    thaniyanMap[sid] = { thaniyan: Object.values(grouped), prosodyMap };
  }));

  // 6. Fetch display data for all sections in parallel
  const displayMap = {};
  await Promise.all(sectionIds.map(async (sid) => {
    const secMaster = await env.db.prepare(
      `SELECT global_no_start, global_no_end FROM section_master WHERE section_id = ?`
    ).bind(sid).first();
    if (!secMaster) return;

    const dispRes = await env.db.prepare(
      `SELECT entity_type, entity_id, meta_key, meta_value, sequence_no
       FROM entity_master WHERE display_flag = 1 AND (
         (entity_type='pasuram' AND entity_id BETWEEN ? AND ?) OR
         (entity_type='pathu' AND entity_id IN (SELECT pathu_id FROM pathu_master WHERE section_id=?)) OR
         (entity_type='thirumozhi' AND entity_id IN (SELECT thirumozhi_id FROM thirumozhi_master WHERE section_id=?)) OR
         (entity_type='section' AND entity_id=?)
       ) ORDER BY entity_type, entity_id, sequence_no`
    ).bind(secMaster.global_no_start, secMaster.global_no_end, sid, sid, sid).all();

    const prosodyScope = await env.db.prepare(
      `SELECT prosody_id, start_global_no, end_global_no FROM prosody_scope_map`
    ).all();
    const prosodyMaster = await env.db.prepare(
      `SELECT prosody_id, canonical_name_tamil FROM prosody_master`
    ).all();
    const closing = await env.db.prepare(
      `SELECT closing_text FROM section_closing_master WHERE section_id = ?`
    ).bind(sid).all();

    const dm = { section:[], pathu:{}, thirumozhi:{}, pasuram:{},
                 prosodyScope: prosodyScope.results,
                 prosodyMaster: prosodyMaster.results,
                 sectionClosing: closing.results };

    const thiruRes = await env.db.prepare(
      `SELECT thirumozhi_id, pathu_id FROM thirumozhi_master WHERE section_id=?`
    ).bind(sid).all();
    const t2p = {};
    for (const r of thiruRes.results) if (r.pathu_id) t2p[String(r.thirumozhi_id)] = String(r.pathu_id);

    for (const row of dispRes.results) {
      const text = row.meta_value;
      if (!text?.trim()) continue;
      if (row.entity_type === "section") { dm.section.push({ text, key: row.meta_key, order: row.sequence_no }); }
      else if (row.entity_type === "pathu") {
        const k = String(row.entity_id);
        if (!dm.pathu[k]) dm.pathu[k] = [];
        dm.pathu[k].push({ text, key: row.meta_key, order: row.sequence_no });
      } else if (row.entity_type === "thirumozhi") {
        const k = String(row.entity_id);
        if (!dm.thirumozhi[k]) dm.thirumozhi[k] = { items:[], pathu_id: t2p[k]||null };
        dm.thirumozhi[k].items.push({ text, key: row.meta_key, order: row.sequence_no });
      } else if (row.entity_type === "pasuram") {
        const k = String(row.entity_id);
        if (!dm.pasuram[k]) dm.pasuram[k] = [];
        dm.pasuram[k].push({ text, key: row.meta_key, order: row.sequence_no });
      }
    }
    displayMap[sid] = dm;
  }));

  // 7. Group pasurams by azhwar
  const groups = {};
  for (const p of allPasurams) {
    const aid = SECTION_AUTHOR[p.section_id] || 0;
    if (!groups[aid]) groups[aid] = [];
    groups[aid].push({
      ...p,
      display: displayMap[p.global_no] || [],
      notes: notesMap[p.global_no]?.notes || "",
      annotation: notesMap[p.global_no]?.annotation || ""
    });
  }

  const azhwars = Object.entries(groups)
    .sort(([a],[b]) => Number(a)-Number(b))
    .map(([aid, pas]) => ({ author_id: Number(aid), pasurams: pas }));

  return ddJson({ desam, azhwars, thaniyanMap, displayMap });
}

// =============================================================
// HANDLER: by-azhwar-full — all desams for one azhwar, pre-fetched
// =============================================================
async function ddByAzhwarFull(url, env) {
  const author_id = Number(url.searchParams.get("author_id"));

  const authorSections = Object.entries(SECTION_AUTHOR)
    .filter(([,aid]) => Number(aid) === author_id)
    .map(([sid]) => Number(sid));
  if (!authorSections.length) return ddJson({ author_id, desams: [] });

  const SPECIAL_SECTION_GNO = { 21:2672, 22:2673, 23:2674 };
  const specialGnosForAzhwar = authorSections
    .filter(s => SPECIAL_SECTION_GNO[s])
    .map(s => SPECIAL_SECTION_GNO[s]);

  // Get desam ids for this azhwar
  const ph = authorSections.map(() => "?").join(",");
  const desamRes = await env.db.prepare(
    `SELECT DISTINCT pdm.divyadesam_id
     FROM pasuram_divyadesam_map pdm
     JOIN pasuram_master pm ON pdm.global_no = pm.global_no
     WHERE pm.section_id IN (${ph}) ORDER BY pdm.divyadesam_id`
  ).bind(...authorSections).all();

  let specialDesamIds = [];
  if (specialGnosForAzhwar.length) {
    const sph = specialGnosForAzhwar.map(() => "?").join(",");
    const sRes = await env.db.prepare(
      `SELECT DISTINCT divyadesam_id FROM pasuram_divyadesam_map
       WHERE global_no IN (${sph})`
    ).bind(...specialGnosForAzhwar).all();
    specialDesamIds = sRes.results.map(r => r.divyadesam_id);
  }

  const allDesamIds = [...new Set([
    ...desamRes.results.map(r => r.divyadesam_id),
    ...specialDesamIds
  ])].sort((a,b)=>a-b);

  // Fetch thaniyan per section (once, shared across desams)
  const sectionIds = authorSections;
  const thaniyanMap = {};
  const SKIP_THANIYAN = [2,12,13];
  await Promise.all(sectionIds.map(async (sid) => {
    if (SKIP_THANIYAN.includes(sid)) { thaniyanMap[sid] = { thaniyan:[], prosodyMap:{} }; return; }
    const r = await env.db.prepare(
      `SELECT tm.thaniyan_id, tm.canonical_name, tl.line_no, tl.line_text,
              tl.line_role, tl.line_group, tl.prosody_id
       FROM thaniyan_master tm
       JOIN thaniyan_line_master tl ON tl.thaniyan_ref = ?
       WHERE tm.section_id = ? ORDER BY tm.thaniyan_id, tl.line_no`
    ).bind("section_" + sid, sid).all();
    const pm = await env.db.prepare(`SELECT prosody_id, canonical_name_tamil FROM prosody_master`).all();
    const prosodyMap = {};
    for (const p of pm.results) prosodyMap[String(p.prosody_id)] = p.canonical_name_tamil;
    const grouped = {};
    for (const row of r.results) {
      if (!grouped[row.thaniyan_id]) grouped[row.thaniyan_id] = { title: row.canonical_name, lines:[], type:"section" };
      grouped[row.thaniyan_id].lines.push({ line_no:row.line_no, line_text:row.line_text, line_role:row.line_role, line_group:row.line_group, prosody_id:row.prosody_id });
    }
    thaniyanMap[sid] = { thaniyan: Object.values(grouped), prosodyMap };
  }));

  // Fetch pasurams per desam
  const desams = [];
  for (const divyadesam_id of allDesamIds) {
    const desam = await env.db.prepare(
      `SELECT dm.*, dd.perumal_name, dd.thayar_name
       FROM divyadesam_master dm
       LEFT JOIN divyadesam_deity_master dd USING(divyadesam_id)
       WHERE dm.divyadesam_id = ?`
    ).bind(divyadesam_id).first();

    const mapRes = await env.db.prepare(
      `SELECT pdm.global_no, pdm.notes, pdm.annotation
       FROM pasuram_divyadesam_map pdm
       JOIN pasuram_master pm ON pdm.global_no = pm.global_no
       WHERE pdm.divyadesam_id = ? AND pm.section_id IN (${ph})
       ORDER BY pdm.global_no`
    ).bind(divyadesam_id, ...authorSections).all();

    let specialMapRes = { results: [] };
    if (specialGnosForAzhwar.length) {
      const sph2 = specialGnosForAzhwar.map(()=>"?").join(",");
      specialMapRes = await env.db.prepare(
        `SELECT global_no, notes, annotation FROM pasuram_divyadesam_map
         WHERE divyadesam_id = ? AND global_no IN (${sph2})`
      ).bind(divyadesam_id, ...specialGnosForAzhwar).all();
    }

    const allMap = [...mapRes.results, ...specialMapRes.results]
      .sort((a,b) => Number(a.global_no)-Number(b.global_no));
    if (!allMap.length) continue;

    const gnos = allMap.map(r => Number(r.global_no));
    const notesMap = {};
    for (const r of allMap) notesMap[Number(r.global_no)] = r;

    const SPECIAL_GNO = [2672,2673,2674];
    const SPECIAL_META = {
      2672:{section_id:21,section_name:"திருவெழுகூற்றிருக்கை"},
      2673:{section_id:22,section_name:"சிறியதிருமடல்"},
      2674:{section_id:23,section_name:"பெரியதிருமடல்"}
    };
    const normalGnos = gnos.filter(n=>!SPECIAL_GNO.includes(n));
    const specGnos   = gnos.filter(n=>SPECIAL_GNO.includes(n));
    const normalPas  = await ddFetchPasuramsBatched(env, normalGnos);
    const specPas    = specGnos.map(gno=>({ global_no:gno, local_no:1,
      section_id:SPECIAL_META[gno].section_id,
      section_name:SPECIAL_META[gno].section_name,
      pathu_id:null, thirumozhi_id:null, lines:[] }));
    const pasurams = [...normalPas,...specPas]
      .sort((a,b)=>a.global_no-b.global_no)
      .map(p=>({ ...p, notes:notesMap[p.global_no]?.notes||"", annotation:notesMap[p.global_no]?.annotation||"" }));

    if (!pasurams.length) continue;
    desams.push({ ...desam, pasurams });
  }

  return ddJson({ author_id, desams, thaniyanMap });
}

// ─── Munnadi Pinnadi Handler ───────────────────────────────────────────────

const EXCLUDED_SECTIONS = [19, 21, 22, 23];

const THOUSANDS = {
  1: { name: 'முதலாயிரம்',     sections: [1,2,3,4,5,6,7,8,9,10] },
  2: { name: 'இரண்டாமாயிரம்', sections: [11,12,13] },
  3: { name: 'மூன்றாமாயிரம்', sections: [14,15,16,17,18,20,24] },
  4: { name: 'நான்காமாயிரம்', sections: [26] },
};

const SECTION_ORDER_FULL = [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,20,24,26];

const SECTION_META = {
  1:  { name: 'திருப்பல்லாண்டு',          type: 'simple'     },
  2:  { name: 'பெரியாழ்வார் திருமொழி',    type: 'pathu'      },
  3:  { name: 'திருப்பாவை',               type: 'simple'     },
  4:  { name: 'நாச்சியார் திருமொழி',      type: 'thirumozhi' },
  5:  { name: 'பெருமாள் திருமொழி',        type: 'thirumozhi' },
  6:  { name: 'திருச்சந்தவிருத்தம்',      type: 'simple'     },
  7:  { name: 'திருமாலை',                 type: 'simple'     },
  8:  { name: 'திருப்பள்ளியெழுச்சி',     type: 'simple'     },
  9:  { name: 'அமலனாதிபிரான்',           type: 'simple'     },
  10: { name: 'கண்ணிநுண்சிறுத்தாம்பு',  type: 'simple'     },
  11: { name: 'பெரிய திருமொழி',           type: 'pathu'      },
  12: { name: 'திருகுறுந்தாண்டகம்',      type: 'simple'     },
  13: { name: 'திருநெடுந்தாண்டகம்',      type: 'simple'     },
  14: { name: 'முதல் திருவந்தாதி',       type: 'simple'     },
  15: { name: 'இரண்டாம் திருவந்தாதி',   type: 'simple'     },
  16: { name: 'மூன்றாம் திருவந்தாதி',   type: 'simple'     },
  17: { name: 'நான்முகன்திருவந்தாதி',   type: 'simple'     },
  18: { name: 'திருவிருத்தம்',           type: 'simple'     },
  20: { name: 'பெரியதிருவந்தாதி',       type: 'simple'     },
  24: { name: 'இராமாநுச நூற்றந்தாதி',   type: 'simple'     },
  26: { name: 'திருவாய்மொழி',            type: 'pathu'      },
};

const CORS_HEADERS = {
  'Content-Type':                 'application/json',
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control':                'public, max-age=300',
};

export async function handleMunnadiPinnadi(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: CORS_HEADERS });
  }

  // ── TEMP DEBUG — remove after fixing ──
  const url = new URL(request.url);
  if (url.pathname === '/api/debug-th') {
    const { results: tm } = await env.db.prepare(
      `SELECT thaniyan_id, section_id, canonical_name FROM thaniyan_master LIMIT 10`
    ).all();
    const { results: tl } = await env.db.prepare(
      `SELECT thaniyan_ref, line_no, line_text FROM thaniyan_line_master LIMIT 10`
    ).all();
    return new Response(JSON.stringify({tm, tl}), { headers: CORS_HEADERS });
  }

  try {
    const url   = new URL(request.url);
    const scope = url.searchParams.get('scope') || 'full';
    const part  = parseInt(url.searchParams.get('part') || '0');

    let sectionFilter = '';
    let sectionOrder  = SECTION_ORDER_FULL;
    let thousandName  = 'நாலாயிர திவ்யப்பிரபந்தம்';

    if (scope === '1000' && THOUSANDS[part]) {
      const { sections, name } = THOUSANDS[part];
      sectionFilter = `AND p.section_id IN (${sections.join(',')})`;
      sectionOrder  = sections;
      thousandName  = name;
    } else {
      sectionFilter = `AND p.section_id NOT IN (${EXCLUDED_SECTIONS.join(',')})`;
    }

    const sql = `
      SELECT
        m.global_no, m.line_1, m.line_2,
        p.section_id, p.double_recital, p.has_audio,
        pt.pathu_id, pt.pathu_name, pt.pathu_subunit_name, pt.thirumozhi_heading,
        tm.thirumozhi_id, tm.thirumozhi_name, tm.thirumozhi_heading AS tm_heading
      FROM munnadi_pinnadi_master m
      JOIN pasuram_master p ON p.global_no = m.global_no
      LEFT JOIN pathu_master pt
        ON pt.section_id = p.section_id
        AND m.global_no BETWEEN pt.global_no_start AND pt.global_no_end
      LEFT JOIN thirumozhi_master tm
        ON tm.section_id = p.section_id
        AND m.global_no BETWEEN tm.global_no_start AND tm.global_no_end
      WHERE 1=1 ${sectionFilter}
      ORDER BY m.global_no ASC
    `;

    const { results } = await env.db.prepare(sql).all();

    // ── Pallandu merge ──
    // global_no 1: munnadi of verse 1 → displayed in line_1 of merged row
    // global_no 2: munnadi of verse 2 → used as pinnadi (line_2) of merged row
    // pallandu2 is marked _skip so it is excluded from the pasuram loop entirely.
    // IMPORTANT: even though pallandu2 is skipped from output, we still need to
    // count it in localSeq so that subsequent pasurams get the correct local_no.
    // We handle this by NOT skipping the localSeq increment — see loop below.
    const pallandu1 = results.find(r => r.global_no === 1);
    const pallandu2 = results.find(r => r.global_no === 2);
    if (pallandu1 && pallandu2) {
      pallandu1.line_2  = pallandu2.line_1;  // verse 2 munnadi = pinnadi of merged row
      pallandu1._merged = true;
      pallandu2._skip   = true;
    }

    // ── Section display mode ──
    const sectionIds = [...new Set(results.map(r => r.section_id))];
    const sectionDisplayMode = {};
    if (sectionIds.length > 0) {
      const { results: smR } = await env.db.prepare(
        `SELECT section_id, thaniyan_display_mode FROM section_master WHERE section_id IN (${sectionIds.join(',')})`
      ).all();
      for (const s of smR) sectionDisplayMode[s.section_id] = s.thaniyan_display_mode;
    }

    // ── Thaniyans — thaniyan_ref stores "section_1", "section_2" etc ──
const thaniyans = {};
if (sectionIds.length > 0) {
  const sectionRefs = sectionIds.map(id => `'section_${id}'`).join(',');
  const { results: tlR } = await env.db.prepare(
     `SELECT l.thaniyan_ref, l.line_no, l.line_text, l.line_role, l.line_group, t.canonical_name
     FROM thaniyan_line_master l
     JOIN thaniyan_master t ON t.section_id = CAST(REPLACE(l.thaniyan_ref,'section_','') AS INTEGER)
     WHERE l.thaniyan_ref IN (${sectionRefs})
     ORDER BY l.thaniyan_ref, l.line_no`
  ).all();

  for (const row of tlR) {
    const sid = parseInt(row.thaniyan_ref.replace('section_', ''));
    if (!thaniyans[sid]) thaniyans[sid] = [{ name: row.canonical_name || '', lines: [] }];
   thaniyans[sid][0].lines.push({ text: row.line_text, role: row.line_role, group: row.line_group });
  }
}

    // ── Group pasurams into sections ──
    const sectionsMap = new Map();
    const localSeq    = {};

    for (const row of results) {
      const sid = row.section_id;

      // Initialise section on first encounter (before any skip check,
      // so section_id=1 is created even if pallandu1 comes first)
      if (!sectionsMap.has(sid)) {
        localSeq[sid] = 0;
        sectionsMap.set(sid, {
          section_id:            sid,
          section_name:          SECTION_META[sid]?.name || '',
          section_type:          SECTION_META[sid]?.type || 'simple',
          thaniyan_display_mode: sectionDisplayMode[sid] ?? 1,
          thaniyans:             thaniyans[sid] || [],
          groups:                new Map(),
          pasurams:              [],
        });
      }

      // Always increment localSeq — even for _skip rows (pallandu2).
      // This keeps local_no correct for every subsequent pasuram.
      // e.g. pallandu1→local_no=1(merged), pallandu2→counted but skipped,
      // next pasuram→local_no=3 which matches its actual position.
      localSeq[sid]++;

      // Now skip output for _skip rows
      if (row._skip) continue;

      const sec  = sectionsMap.get(sid);
      const meta = SECTION_META[sid];

      const pasuram = {
        global_no:      row.global_no,
        local_no:       localSeq[sid],
        line_1:         row.line_1 || '',
        line_2:         row.line_2 || '',
        double_recital: row.double_recital === 1,
        merged:         row._merged || false,
      };

      if (meta?.type === 'pathu' && row.pathu_id) {
        const key = row.pathu_id;
        if (!sec.groups.has(key)) {
          sec.groups.set(key, {
            pathu_id: row.pathu_id, pathu_name: row.pathu_name,
            subunit_name: row.pathu_subunit_name, thirumozhi_heading: row.thirumozhi_heading,
            pasurams: [],
          });
        }
        sec.groups.get(key).pasurams.push(pasuram);
      } else if (meta?.type === 'thirumozhi' && row.thirumozhi_id) {
        const key = row.thirumozhi_id;
        if (!sec.groups.has(key)) {
          sec.groups.set(key, {
            thirumozhi_id: row.thirumozhi_id, thirumozhi_name: row.thirumozhi_name,
            thirumozhi_heading: row.tm_heading, pasurams: [],
          });
        }
        sec.groups.get(key).pasurams.push(pasuram);
      } else {
        sec.pasurams.push(pasuram);
      }
    }

    // ── Serialise sections in defined order ──
    const sections = [];
    for (const sid of sectionOrder) {
      if (!sectionsMap.has(sid)) continue;
      const sec    = sectionsMap.get(sid);
      const groups = [...sec.groups.values()];
      sections.push({ ...sec, groups });
    }

    // ── Build index ──
    const index = sections.map(sec => {
      const entry = {
        section_id:   sec.section_id,
        section_name: sec.section_name,
        section_type: sec.section_type,
        groups:       [],
      };
      if (sec.section_type === 'pathu') {
        const pathuMap = new Map();
        for (const g of sec.groups) {
          const pname = g.pathu_name;
          if (!pathuMap.has(pname)) {
            pathuMap.set(pname, { id: g.pathu_id, pathu_name: pname, children: [] });
          }
          pathuMap.get(pname).children.push({
            id: g.pathu_id,
            label: [g.subunit_name, g.thirumozhi_heading].filter(Boolean).join(' — '),
          });
        }
        for (const [, p] of pathuMap) {
          entry.groups.push({ type: 'pathu', id: p.id, label: p.pathu_name, children: p.children });
        }
      } else if (sec.section_type === 'thirumozhi') {
        for (const g of sec.groups) {
          entry.groups.push({
            type:  'thirumozhi',
            id:    g.thirumozhi_id,
            label: g.thirumozhi_name,
            sub:   g.thirumozhi_heading || '',
          });
        }
      }
      return entry;
    });

    return new Response(JSON.stringify({
      scope:         scope === '1000' ? `1000-${part}` : 'full',
      thousand_name: thousandName,
      total:         results.length,
      index,
      sections,
    }), { headers: CORS_HEADERS });

  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500, headers: CORS_HEADERS,
    });
  }
}

// =============================================================
// VOICE ROUTES — paste this block into your existing worker.js
//
// STEP 1: Add this route check in the main fetch handler,
//         BEFORE the existing routes (after the opening lines):
//
//   if (url.pathname.startsWith("/voice/")) {
//     return handleVoice(request, env);
//   }
//
// STEP 2: Paste the entire block below at the bottom of worker.js
//
// Zero changes to any existing handler.
// All queries are read-only SELECTs on the same `db` binding.
// =============================================================

async function handleVoice(request, env) {
  const url  = new URL(request.url);
  const path = url.pathname; // e.g. "/voice/desam-aliases"

  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Cache-Control": "public, max-age=3600"  // 1hr cache — this data rarely changes
  };

  function ok(data) {
    return new Response(JSON.stringify(data), { headers });
  }
  function fail(msg, status = 400) {
    return new Response(JSON.stringify({ error: msg }), { status, headers });
  }

  try {

    // ── OPTIONS preflight ──────────────────────────────────────
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    // ==========================================================
    // GET /voice/desam-aliases
    // Returns all 108 divyadesams with canonical_name,
    // perumal_name, thayar_name + all aliases from search_alias
    // Shape: [ { id, name, perumal, thayar, aliases: [str] } ]
    // ==========================================================
    if (path === "/voice/desam-aliases") {

      const [desamRes, aliasRes] = await Promise.all([
        env.db.prepare(`
          SELECT dm.divyadesam_id AS id,
                 dm.canonical_name AS name,
                 dd.perumal_name   AS perumal,
                 dd.thayar_name    AS thayar
          FROM   divyadesam_master dm
          LEFT JOIN divyadesam_deity_master dd USING(divyadesam_id)
          ORDER  BY dm.divyadesam_id
        `).all(),

        env.db.prepare(`
          SELECT entity_id AS id, alias AS alias_text
          FROM   search_alias
          WHERE  entity_type = 'divyadesam'
          ORDER  BY entity_id
        `).all()
      ]);

      // Build alias map: id → [alias, alias, ...]
      const aliasMap = {};
      for (const row of aliasRes.results) {
        if (!aliasMap[row.id]) aliasMap[row.id] = [];
        aliasMap[row.id].push(row.alias_text);
      }

      const result = desamRes.results.map(d => ({
        id:      d.id,
        name:    d.name    || "",
        perumal: d.perumal || "",
        thayar:  d.thayar  || "",
        aliases: aliasMap[d.id] || []
      }));

      return ok(result);
    }

    // ==========================================================
    // GET /voice/anchor-map
    // Returns all anchor_map rows across ALL thousands
    // Used for thirumozhi heading search (வாடினேன், ஆராவமுதே etc.)
    // Shape: [ { section_id, type, canonical_text,
    //            pathu_name, subunit_name, thirumozhi_heading,
    //            thousand_id, thousand_anchor_no, global_anchor_no } ]
    // ==========================================================
    if (path === "/voice/anchor-map") {

      const res = await env.db.prepare(`
        SELECT section_id,
               type,
               canonical_text,
               pathu_name,
               subunit_name,
               thirumozhi_heading,
               thousand_id,
               thousand_anchor_no,
               global_anchor_no
        FROM   anchor_map
        ORDER  BY thousand_id, global_anchor_no
      `).all();

      return ok(res.results);
    }

    // ==========================================================
    // GET /voice/by-global?no=1234
    // Returns section_id for a given global pasuram number
    // Shape: { global_no, section_id, section_name }
    // ==========================================================
    if (path === "/voice/by-global") {

      const no = url.searchParams.get("no");
      if (!no || isNaN(Number(no))) return fail("no= param required");

      const row = await env.db.prepare(`
        SELECT p.global_no,
               p.section_id,
               s.section_name
        FROM   pasuram_master p
        LEFT JOIN section_master s ON p.section_id = s.section_id
        WHERE  p.global_no = ?
        LIMIT  1
      `).bind(Number(no)).first();

      if (!row) return fail("Pasuram not found", 404);
      return ok(row);
    }

    // ==========================================================
    // GET /voice/entity-tags
    // Returns all search tags from entity_master
    // Used for star-wise / thirunatchathra / special group search
    // Shape: [ { entity_type, entity_id, meta_value } ]
    // ==========================================================
    if (path === "/voice/entity-tags") {

      const res = await env.db.prepare(`
        SELECT entity_type,
               entity_id,
               meta_key,
               meta_value
        FROM   entity_master
        WHERE  meta_category = 'search'
          AND  search_flag   = 1
        ORDER  BY entity_type, entity_id
      `).all();

      return ok(res.results);
    }

    // ==========================================================
    // GET /voice/first-lines
    // Returns first line (munnadi) of ALL 4000 pasurams
    // Source: munnadi_pinnadi_master.line_1 — already exists
    // Used for spoken pasuram first-line search
    // Shape: [ { global_no, section_id, line_1 } ]
    // ==========================================================
    if (path === "/voice/first-lines") {

      const res = await env.db.prepare(`
        SELECT m.global_no,
               p.section_id,
               m.line_1
        FROM   munnadi_pinnadi_master m
        JOIN   pasuram_master p ON p.global_no = m.global_no
        WHERE  m.line_1 IS NOT NULL AND m.line_1 != ''
        ORDER  BY m.global_no
      `).all();

      return ok(res.results);
    }

    // ==========================================================
    // GET /voice/special-groups
    // Returns the 3 special divyadesam group keys + labels
    // Shape: [ { key, label_ta, desam_ids: [int] } ]
    // ==========================================================
    if (path === "/voice/special-groups") {

      // Fetch desam_ids for each group from divyadesam_alias_master
      // which has group membership data, falling back to known IDs
      return ok([
        {
          key:      "thirunangur",
          label_ta: "திருநாங்கூர் திவ்யதேசங்கள்",
          label_en: "Thirunangur Divya Desams (11)",
          sub:      "ஸ்ரீ திருமங்கை ஆழ்வார்"
        },
        {
          key:      "navathiruppathi",
          label_ta: "நவ திருப்பதிகள்",
          label_en: "Nava Thiruppathi (9)",
          sub:      "9 திருப்பதிகள்"
        },
        {
          key:      "irattai",
          label_ta: "இரட்டை திருப்பதிகள்",
          label_en: "Irattai Thiruppathi (2)",
          sub:      "2 இரட்டை திருப்பதிகள்"
        }
      ]);
    }

    return fail("Unknown voice route", 404);

  } catch (err) {
    return new Response(
      JSON.stringify({ error: err.message }),
      { status: 500, headers }
    );
  }
}

// ── Fix 1: handleCustomRecitalEntities ───────────────────────
// Replace your existing handleCustomRecitalEntities with this:

async function handleCustomRecitalEntities(env) {
  try {
    const res = await env.db.prepare(
      `SELECT custom_id, custom_key, tamil_name
       FROM custom_recital_entity ORDER BY custom_id`
    ).all();
    return new Response(JSON.stringify(res.results || []), {
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
    });
  }
}

async function handleAuthRegister(request, env) {
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
    });
  }

  try {
    const body = await request.json();
    const { name, mobile, prefix, sect, sub_sect, googleEmail, googleId, googleName } = body;

    if (!mobile || !name) {
      return new Response(JSON.stringify({ error: "mobile and name required" }), {
        status: 400,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
      });
    }

    // ── Duplicate-mobile guard ─────────────────────────────────
    // Same mobile may re-register (acts as sign-in / details update)
    // ONLY under the same sampradayam. Registering the same mobile
    // under a different sect or sub-sect is rejected.
    const existing = await env.db.prepare(
      `SELECT sect, sub_sect FROM user_master WHERE mobile = ?`
    ).bind(mobile).first();

    if (existing && existing.sect) {
      const sameSampradayam =
        (existing.sect || null) === (sect || null) &&
        (existing.sub_sect || null) === (sub_sect || null);
      if (!sameSampradayam) {
        return new Response(JSON.stringify({
          success: false,
          error: "This mobile number is already registered under a different sampradayam. Please sign in with your original selection."
        }), {
          status: 409,
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
        });
      }
    }

    await env.db.prepare(`
      INSERT INTO user_master (mobile, name, prefix, sect, sub_sect, google_email, google_id, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(mobile) DO UPDATE SET
        name         = excluded.name,
        prefix       = excluded.prefix,
        sect         = excluded.sect,
        sub_sect     = excluded.sub_sect,
        google_email = excluded.google_email,
        google_id    = excluded.google_id,
        updated_at   = datetime('now')
    `).bind(
      mobile,
      name,
      prefix       || null,
      sect         || null,
      sub_sect     || null,
      googleEmail  || null,
      googleId     || null
    ).run();

    return new Response(JSON.stringify({ success: true }), {
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
    });

  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
    });
  }
}

// ── Life stories (vaibhavam) ──────────────────────────────────────
// /api/lifestory?id=periyazhwar        -> whole story (names + parts in ta/en, film on its part, prev/next story)
// /api/lifestory?section_id=14         -> cards for one section, in link order
// /api/lifestory?sections=18,19,20     -> cards for several sections (page shows each story once)
async function handleLifeStory(request, env) {
  const headers = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" };
  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id");

    if (id) {
      const story = await env.db.prepare(
        `SELECT story_id, name_ta, name_en, part_count, sort_order FROM story_master WHERE story_id = ?`
      ).bind(id).first();
      if (!story) {
        return new Response(JSON.stringify({ error: "Story not found" }), { status: 404, headers });
      }
      const { results } = await env.db.prepare(`
        SELECT part_no, lang, heading, body, film_path, film_label
        FROM story_part
        WHERE story_id = ?
        ORDER BY part_no, CASE lang WHEN 'ta' THEN 0 ELSE 1 END
      `).bind(id).all();

      const parts = [];
      const byNo = {};
      for (const r of results) {
        let p = byNo[r.part_no];
        if (!p) {
          p = byNo[r.part_no] = { part_no: r.part_no, film_path: null, film_label: null };
          parts.push(p);
        }
        p[r.lang] = { heading: r.heading, body: r.body };
        if (r.film_path && !p.film_path) {
          p.film_path = r.film_path;
          p.film_label = r.film_label;
        }
      }
      // Ring: the first story's previous is the last one, the last story's next is the first.
      const prev = (await env.db.prepare(
        `SELECT story_id, name_ta, name_en FROM story_master WHERE sort_order < ? ORDER BY sort_order DESC LIMIT 1`
      ).bind(story.sort_order).first()) || (await env.db.prepare(
        `SELECT story_id, name_ta, name_en FROM story_master ORDER BY sort_order DESC LIMIT 1`
      ).first());
      const next = (await env.db.prepare(
        `SELECT story_id, name_ta, name_en FROM story_master WHERE sort_order > ? ORDER BY sort_order ASC LIMIT 1`
      ).bind(story.sort_order).first()) || (await env.db.prepare(
        `SELECT story_id, name_ta, name_en FROM story_master ORDER BY sort_order ASC LIMIT 1`
      ).first());

      return new Response(JSON.stringify({ ...story, parts, prev: prev || null, next: next || null }), { headers });
    }

    const one  = url.searchParams.get("section_id");
    const many = url.searchParams.get("sections");
    const ids = (one ? [one] : (many ? many.split(",") : []))
      .map(s => parseInt(s, 10))
      .filter(n => Number.isInteger(n) && n > 0);
    const uniq = [...new Set(ids)].slice(0, 200);

    if (!uniq.length) {
      return new Response(JSON.stringify({ error: "Give id, section_id or sections" }), { status: 400, headers });
    }

    const rows = await _inQuery(env, uniq, `
      SELECT m.section_id, m.story_id, m.link_order, s.name_ta, s.name_en
      FROM story_section_map m
      JOIN story_master s ON s.story_id = m.story_id
      WHERE m.section_id IN (__IN__)
      ORDER BY m.section_id, m.link_order
    `);
    return new Response(JSON.stringify(rows), { headers });

  } catch (err) {
    return new Response(JSON.stringify({ error: "DB error", details: err.message }), { status: 500, headers });
  }
}

// ── Blogs (Varadan's Blog and any later collection) ───────────────
// /api/blogs?list=1&src=varadan&lang=ta  -> collection name, topics, every live post (titles only)
// /api/blogs?id=1234&lang=ta             -> one live post with its text
// /api/blogs?about=1&src=varadan&lang=ta -> the collection's About page
// A language not translated yet falls back to English; "lang" in the reply says which one was sent.
const BLOG_LANGS = ["en", "ta", "hi", "te", "kn", "ml", "bn", "gu"];
async function handleBlogs(request, env) {
  const headers = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" };
  const out = (o, status = 200) => new Response(JSON.stringify(o), { status, headers });
  try {
    const url  = new URL(request.url);
    const q    = url.searchParams;
    const lang = BLOG_LANGS.includes(q.get("lang")) ? q.get("lang") : "en";
    const src  = (q.get("src") || "varadan").replace(/[^a-z0-9_]/g, "");

    if (q.get("list")) {
      const source = await env.db.prepare(
        `SELECT source_id, name, author, orig_url FROM blog_source WHERE source_id = ?`
      ).bind(src).first();
      if (!source) return out({ error: "Blog not found" }, 404);

      const posts = (await env.db.prepare(`
        SELECT p.post_id AS id, p.grp AS g, p.view_rank AS r, p.post_date AS d,
               COALESCE(l.short_title, e.short_title) AS s,
               COALESCE(l.full_title,  e.full_title)  AS f,
               CASE WHEN l.post_id IS NULL THEN 'en' ELSE ? END AS lang
        FROM blog_post p
        JOIN blog_text e ON e.post_id = p.post_id AND e.lang = 'en'
        LEFT JOIN blog_text l ON l.post_id = p.post_id AND l.lang = ? AND ? <> 'en'
        WHERE p.source_id = ? AND p.status = 'live'
      `).bind(lang, lang, lang, src).all()).results || [];

      const pt = (await env.db.prepare(`
        SELECT pt.post_id, pt.tag_id FROM blog_post_tag pt
        JOIN blog_post p ON p.post_id = pt.post_id
        WHERE p.source_id = ? AND p.status = 'live'
      `).bind(src).all()).results || [];
      const byPost = {};
      for (const r of pt) (byPost[r.post_id] = byPost[r.post_id] || []).push(r.tag_id);
      for (const p of posts) p.t = byPost[p.id] || [];

      const tags = (await env.db.prepare(`
        SELECT t.tag_id AS id, t.grp AS g, COALESCE(l.name, e.name) AS name
        FROM blog_tag t
        JOIN blog_tag_name e ON e.tag_id = t.tag_id AND e.lang = 'en'
        LEFT JOIN blog_tag_name l ON l.tag_id = t.tag_id AND l.lang = ?
        WHERE t.tag_id IN (SELECT DISTINCT pt.tag_id FROM blog_post_tag pt
                           JOIN blog_post p ON p.post_id = pt.post_id
                           WHERE p.source_id = ? AND p.status = 'live')
        ORDER BY t.grp, t.sort
      `).bind(lang, src).all()).results || [];

      return out({ source, lang, tags, posts });
    }

    if (q.get("about")) {
      const row = await env.db.prepare(`
        SELECT t.lang, t.short_title, t.full_title, t.body FROM blog_post p
        JOIN blog_text t ON t.post_id = p.post_id
        WHERE p.source_id = ? AND p.status = 'about' AND t.lang IN (?, 'en')
        ORDER BY CASE t.lang WHEN 'en' THEN 1 ELSE 0 END LIMIT 1
      `).bind(src, lang).first();
      if (!row) return out({ error: "About page not found" }, 404);
      const source = await env.db.prepare(
        `SELECT source_id, name, author, orig_url FROM blog_source WHERE source_id = ?`
      ).bind(src).first();
      return out({ source, ...row });
    }

    const id = parseInt(q.get("id"), 10);
    if (Number.isInteger(id) && id > 0) {
      const post = await env.db.prepare(`
        SELECT p.post_id AS id, p.source_id, p.grp, p.post_date, p.view_rank, p.orig_url,
               s.name AS source_name, s.author
        FROM blog_post p JOIN blog_source s ON s.source_id = p.source_id
        WHERE p.post_id = ? AND p.status = 'live'
      `).bind(id).first();
      if (!post) return out({ error: "This post is not available" }, 404);
      const text = await env.db.prepare(`
        SELECT lang, short_title, full_title, body FROM blog_text
        WHERE post_id = ? AND lang IN (?, 'en')
        ORDER BY CASE lang WHEN 'en' THEN 1 ELSE 0 END LIMIT 1
      `).bind(id, lang).first();
      const tags = (await env.db.prepare(`
        SELECT t.tag_id AS id, t.grp AS g, COALESCE(l.name, e.name) AS name
        FROM blog_post_tag pt
        JOIN blog_tag t ON t.tag_id = pt.tag_id
        JOIN blog_tag_name e ON e.tag_id = t.tag_id AND e.lang = 'en'
        LEFT JOIN blog_tag_name l ON l.tag_id = t.tag_id AND l.lang = ?
        WHERE pt.post_id = ? ORDER BY t.grp, t.sort
      `).bind(lang, id).all()).results || [];
      return out({ ...post, ...(text || {}), tags });
    }

    return out({ error: "Give list, about or id" }, 400);
  } catch (err) {
    return out({ error: "DB error", details: err.message }, 500);
  }
}

async function handleVedam(request, env) {

  try {

    const { results } = await env.db.prepare(`
      SELECT
  vm.veda_id,
  vm.veda_name,
  va.audio_id,
  va.title,
  va.audio_url,
  va.duration_minutes,
  va.display_order
  FROM veda_master vm
  LEFT JOIN veda_audio_master va
  ON vm.veda_id = va.veda_id
   ORDER BY vm.veda_id,
         va.display_order
    `).all();

    return new Response(
      JSON.stringify(results),
      {
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*"
        }
      }
    );

  } catch (err) {

    return new Response(
      JSON.stringify({
        error: err.message
      }),
      {
        status: 500,
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*"
        }
      }
    );

  }
}

async function handleVazhiThaniyan(request, env) {

  try {

    // Sect (T = Tenkalai, V = Vadakalai) — appended to every worker call by layout.js
    const url  = new URL(request.url);
    const sect = url.searchParams.get("sect") === "V" ? "V" : "T";

    // Lineage tab: no param = main guru parampara; otherwise one tab, in pattam_no order:
    //   VMM = Vanamamalai mutt, MT = Mudaliyandan Thirumaligai (Tenkalai);
    //   AA = Andavan Ashramam, PM = Parakala Madam (Vadakalai); AM = Ahobila Madam (Vadakalai Madam).
    // The page decides which tabs a reader sees.
    const lp = url.searchParams.get("lineage");
    const lineage = ["VMM", "MT", "AA", "PM", "AM"].includes(lp) ? lp : "";
    const extra   = "#none";   // no group appended after the main list any more: each lineage is its own tab

    // recital=1 (Nithyanusandhanam): only what is recited on its own — no thongal, and no vazhi /
    // naal pattu marked recital_skip (the Upadesa Rathinamalai verses, recited as part of that work).
    const forRecital = url.searchParams.get("recital") === "1";
    const skipSql    = forRecital ? "AND COALESCE(m.recital_skip, 0) = 0" : "";

    // Script (?script=te|kn|ml|deva|iast|gu|bn) — text from text_script, made offline by
    // transliterate_db.py. Lines are keyed "parent id|line_no", acharya_master by acharya_id.
    // Tamil (no param) reads nothing extra; a line with no conversion stays Tamil.
    let sc = (url.searchParams.get("script") || "ta").toLowerCase();
    if (sc === "hi") sc = "deva";
    if (!ARCHANAI_SCRIPTS.includes(sc)) sc = "ta";
    async function scriptLines(rows, table, idKey) {
      if (sc === "ta" || !rows.length) return rows;
      // One query per table: all its converted lines in this script (a few thousand rows at most)
      const got = await env.db.prepare(
        `SELECT src_key, text FROM text_script
         WHERE src_table = ?1 AND src_col = 'line_text' AND script = ?2`
      ).bind(table, sc).all();
      const map = {};
      for (const g of (got.results || [])) map[g.src_key] = g.text;
      return rows.map(r => ({ ...r, line_text: map[r[idKey] + "|" + r.line_no] ?? r.line_text }));
    }

    // Tenkalai: acharya_id order, or sort_t where set (to slot a later row in, e.g. 2.1 = after id 2).
    // Vadakalai: sort_v order (prapatti), rows without sort_v after them.
    const acharyas = await env.db.prepare(`
      SELECT
        acharya_id,
        canonical_name,
        tamil_month,
        star,
        tamil_month_v,
        star_v,
        sort_v,
        pattam_no,
        alias_name,
        see_lineage,
        COALESCE(lineage, '') AS lineage
      FROM acharya_master
      WHERE COALESCE(lineage, '') IN (?2, ?3)
      ORDER BY
        CASE WHEN COALESCE(lineage, '') = ?2 THEN 0 ELSE 1 END,
        CASE WHEN COALESCE(lineage, '') <> ?2 THEN COALESCE(pattam_no, 0)
             WHEN ?2 <> '' THEN COALESCE(pattam_no, 0)
             WHEN ?1 = 'V' THEN COALESCE(sort_v, 1000000 + acharya_id)
             ELSE COALESCE(sort_t, acharya_id) END
    `).bind(sect, lineage, extra).all();

    const thaniyan = await env.db.prepare(`
      SELECT
        m.acharya_id,
        m.thaniyan_id,
        m.title,
        l.line_no,
        l.line_text
      FROM acharya_thaniyan_master m
      JOIN acharya_thaniyan_line_master l
        ON m.thaniyan_id = l.thaniyan_id
      WHERE m.sect IS NULL OR m.sect = ?1
      ORDER BY
        m.acharya_id,
        m.thaniyan_id,
        l.line_no
    `).bind(sect).all();

    const vazhi = await env.db.prepare(`
      SELECT
        m.acharya_id,
        m.vazhi_id,
        m.title,
        l.line_no,
        l.line_text
      FROM acharya_vazhi_thirunamam_master m
      JOIN acharya_vazhi_thirunamam_line_master l
        ON m.vazhi_id = l.vazhi_id
      WHERE (m.sect IS NULL OR m.sect = ?1) ${skipSql}
      ORDER BY
        m.acharya_id,
        m.vazhi_id,
        l.line_no
    `).bind(sect).all();

    const naalpattu = await env.db.prepare(`
      SELECT
        m.acharya_id,
        m.naalpattu_id,
        m.title,
        l.line_no,
        l.line_text
      FROM acharya_naalpattu_master m
      JOIN acharya_naalpattu_line_master l
        ON m.naalpattu_id = l.naalpattu_id
      WHERE (m.sect IS NULL OR m.sect = ?1) ${skipSql}
      ORDER BY
        m.acharya_id,
        m.naalpattu_id,
        l.line_no
    `).bind(sect).all();

    const thongal = forRecital ? { results: [] } : await env.db.prepare(`
      SELECT
        m.acharya_id,
        m.thongal_id,
        m.title,
        l.line_no,
        l.line_text
      FROM acharya_thongal_master m
      JOIN acharya_thongal_line_master l
        ON m.thongal_id = l.thongal_id
      WHERE m.sect IS NULL OR m.sect = ?1
      ORDER BY
        m.acharya_id,
        m.thongal_id,
        l.line_no
    `).bind(sect).all();

    // Group flat rows into nested { acharya_id: { id: { id, title, lines[] } } }
    function groupById(rows, idKey) {
      const map = {};
      rows.forEach(r => {
        if (!map[r.acharya_id]) map[r.acharya_id] = {};
        if (!map[r.acharya_id][r[idKey]])
          map[r.acharya_id][r[idKey]] = { id: r[idKey], title: r.title, lines: [] };
        map[r.acharya_id][r[idKey]].lines.push(r.line_text);
      });
      return map;
    }

    const thanMap    = groupById(await scriptLines(thaniyan.results  || [], "acharya_thaniyan_line_master",         "thaniyan_id"),  "thaniyan_id");
    const vazhiMap   = groupById(await scriptLines(vazhi.results     || [], "acharya_vazhi_thirunamam_line_master", "vazhi_id"),     "vazhi_id");
    const naalMap    = groupById(await scriptLines(naalpattu.results || [], "acharya_naalpattu_line_master",        "naalpattu_id"), "naalpattu_id");
    const thongalMap = groupById(await scriptLines(thongal.results   || [], "acharya_thongal_line_master",          "thongal_id"),   "thongal_id");

    // Names, months and stars in the chosen script
    const nameMap = {};
    if (sc !== "ta") {
      const got = await env.db.prepare(
        `SELECT src_key, src_col, text FROM text_script
         WHERE src_table = 'acharya_master' AND script = ?1`
      ).bind(sc).all();
      for (const g of (got.results || [])) nameMap[g.src_key + "|" + g.src_col] = g.text;
    }
    const nm = (a, col) => nameMap[a.acharya_id + "|" + col] ?? a[col];

    const result = (acharyas.results || []).map(a => {
      // Vadakalai thirunakshatram where it differs (tamil_month_v / star_v), else the common one
      const useV = sect === "V" && a.tamil_month_v;
      return {
        acharya_id:     a.acharya_id,
        canonical_name: nm(a, "canonical_name"),
        tamil_month:    useV ? nm(a, "tamil_month_v") : nm(a, "tamil_month"),
        star:           useV ? nm(a, "star_v")        : nm(a, "star"),
        pattam_no:      a.pattam_no,
        alias_name:     a.alias_name ? nm(a, "alias_name") : null,
        see_lineage:    a.see_lineage,
        lineage:        a.lineage,
        thaniyans:      Object.values(thanMap[a.acharya_id]    || {}),
        vazhis:         Object.values(vazhiMap[a.acharya_id]   || {}),
        naalpattu:      Object.values(naalMap[a.acharya_id]    || {}),
        thongal:        Object.values(thongalMap[a.acharya_id] || {}),
      };
    })
    // An acharya with nothing for this sect is left out, so the page numbering stays continuous
    .filter(a => a.thaniyans.length || a.vazhis.length || a.naalpattu.length || a.thongal.length);

    return new Response(
      JSON.stringify(result),
      {
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=900"
        }
      }
    );

  } catch (err) {

    return new Response(
      JSON.stringify({
        error: err.message,
        stack: err.stack
      }),
      {
        status: 500,
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*"
        }
      }
    );

  }
}



// ── /voice/entity-tags — NEW ADDITION ──────────────────
// Called by voiceSearch.js to fetch all searchable entity tags
async function handleVoiceEntityTags(request, env) {
  try {
    const rows = await env.db.prepare(`
      SELECT entity_type, entity_id, meta_value as tag
      FROM entity_master
      WHERE search_flag = 1
      AND meta_category = 'search'
      ORDER BY entity_type, entity_id
    `).all();

    return new Response(JSON.stringify(rows.results || []), {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=3600"
      }
    });
  } catch(err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
    });
  }
}

async function handleMunnadiEditor(request, env) {

  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  };

  try {

    // ==========================
    // LOAD
    // GET /api/munnadi-editor?global_no=2675
    // ==========================
    if (request.method === "GET") {

      const url = new URL(request.url);
      const global_no = parseInt(url.searchParams.get("global_no"));

      if (!global_no) {
        return new Response(
          JSON.stringify({ error: "global_no required" }),
          { status: 400, headers }
        );
      }

      const row = await env.db.prepare(`
        SELECT
          global_no,
          line_1,
          line_2
        FROM munnadi_pinnadi_master
        WHERE global_no = ?
      `)
      .bind(global_no)
      .first();

      return new Response(
        JSON.stringify(row || {}),
        { headers }
      );
    }

    // ==========================
    // SAVE
    // POST /api/munnadi-editor
    // ==========================
    if (request.method === "POST") {

      const body = await request.json();

      const global_no = parseInt(body.global_no);

      await env.db.prepare(`
        UPDATE munnadi_pinnadi_master
        SET
          line_1 = ?,
          line_2 = ?
        WHERE global_no = ?
      `)
      .bind(
        body.line_1 || "",
        body.line_2 || "",
        global_no
      )
      .run();

      return new Response(
        JSON.stringify({
          success: true,
          global_no: global_no
        }),
        { headers }
      );
    }

    return new Response(
      JSON.stringify({ error: "Method not allowed" }),
      { status: 405, headers }
    );

  }
  catch(err) {

    return new Response(
      JSON.stringify({
        error: err.message
      }),
      {
        status: 500,
        headers
      }
    );

  }

}

// =============================================================
//  PASURAM NOTES  (pasuram_note)
//  GET /api/pasuram-notes  -> every note, compact:
//      { notes: [ { g: global_no, n: note_no, k: 'பா' | null, t: note_text } ] }
//  Read by js/pasuramNotes.js, which shows the notes under each pasuram.
//  Read-only. Before the table exists it returns an empty list.
// =============================================================
async function handlePasuramNotes(request, env) {
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "public, max-age=300"
  };
  try {
    const r = await env.db.prepare(`
      SELECT global_no AS g, note_no AS n, note_kind AS k, note_text AS t
      FROM pasuram_note
      ORDER BY global_no, note_no
    `).all();
    return new Response(JSON.stringify({ notes: r.results || [] }), { headers });
  } catch (e) {
    return new Response(JSON.stringify({ notes: [] }), { headers });
  }
}

// =============================================================
//  PASURAM EDIT RECORD  (pasuram_edit_log, written by the line editor)
//  GET /api/pasuram-edit-log               -> edits not yet covered by a converter run
//  GET /api/pasuram-edit-log?all=1         -> every edit
//  GET /api/pasuram-edit-log?global_no=520 -> one pasuram
//  Read-only. Before the table exists it returns an empty list.
// =============================================================
async function handlePasuramEditLog(request, env) {
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store"
  };
  const url = new URL(request.url);
  const where = [], binds = [];
  if (url.searchParams.get("all") !== "1") where.push("converted_at IS NULL");
  const g = parseInt(url.searchParams.get("global_no"));
  if (g) { where.push("global_no = ?"); binds.push(g); }
  try {
    const r = await env.db.prepare(`
      SELECT log_id, edited_at, save_id, global_no, kind, ref,
             old_text, new_text, status, converted_at
      FROM pasuram_edit_log
      ${where.length ? "WHERE " + where.join(" AND ") : ""}
      ORDER BY log_id
      LIMIT 5000
    `).bind(...binds).all();
    return new Response(JSON.stringify({ edits: r.results || [] }), { headers });
  } catch (e) {
    return new Response(JSON.stringify({ edits: [], error: "pasuram_edit_log not created yet" }), { headers });
  }
}

async function handlePasuramLineEditor(request, env) {

  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  };

  const reply = (obj, status = 200) =>
    new Response(JSON.stringify(obj), { status, headers });

  // -------------------------------------------------------------
  // Special sections that are NOT in pasuram_line_master:
  //   2672 Thiruvezhukootrirukkai -> thiruvezhukootrarikkai_master (one row per line)
  //   2673 / 2674 Thirumadal      -> madal_unit_master (one row per couplet,
  //                                  lines in line_1 .. line_8), found through
  //                                  madal_master.canonical_position
  // These are TEXT-ONLY: lines are updated in place by their own row id,
  // never deleted or inserted (recital rules and the madal divyadesam map
  // point at couplet / line positions, and text_script keys on the row id).
  // -------------------------------------------------------------
  const MADAL_COLS = ["line_1", "line_2", "line_3", "line_4",
                      "line_5", "line_6", "line_7", "line_8"];

  async function findSpecial(global_no) {

    const k = await env.db.prepare(`
      SELECT id, line_no, line_text
      FROM thiruvezhukootrarikkai_master
      WHERE global_no = ?
      ORDER BY line_no
    `).bind(global_no).all();

    if ((k.results || []).length) {
      return {
        kind: "kootrirukkai",
        title: "திருவெழுகூற்றிருக்கை",
        lines: k.results.map(r => ({
          ref_id: r.id,
          col: "line_text",
          label: `Line ${r.line_no}`,
          line_text: r.line_text ?? ""
        }))
      };
    }

    const m = await env.db.prepare(`
      SELECT madal_id, canonical_name
      FROM madal_master
      WHERE canonical_position = ?
    `).bind(global_no).first();

    if (m) {

      const u = await env.db.prepare(`
        SELECT id, couplet_no, unit_type,
               line_1, line_2, line_3, line_4, line_5, line_6, line_7, line_8
        FROM madal_unit_master
        WHERE madal_id = ?
        ORDER BY couplet_no, id
      `).bind(m.madal_id).all();

      const lines = [];

      for (const r of (u.results || [])) {
        MADAL_COLS.forEach((col, i) => {
          const t = r[col];
          if (t === null || t === undefined || String(t).trim() === "") return;
          lines.push({
            ref_id: r.id,
            col,
            label: `Couplet ${r.couplet_no}` +
                   (r.unit_type === "pasuram" ? " (pasuram)" : "") +
                   ` · line ${i + 1}`,
            line_text: t
          });
        });
      }

      return {
        kind: "madal",
        madal_id: m.madal_id,
        title: m.canonical_name,
        lines
      };
    }

    return null;
  }

  // -------------------------------------------------------------
  // Pasuram notes (pasuram_note): the ¹ ² ³ marks in the text and what each means.
  // note_kind 'பா' = recital note (பாடாந்தரம்); NULL = information note.
  // Saved together with the lines in one batch, so both land or neither does.
  // An old editor that sends no "notes" leaves the notes untouched.
  // -------------------------------------------------------------
  async function loadNotes(global_no) {
    try {
      const r = await env.db.prepare(`
        SELECT note_no, note_kind, note_text
        FROM pasuram_note
        WHERE global_no = ?
        ORDER BY note_no
      `).bind(global_no).all();
      return r.results || [];
    } catch (e) {
      return [];                     // table not created yet
    }
  }

  function noteStatements(global_no, notes) {
    if (!Array.isArray(notes)) return { stmts: [] };
    const seen = new Set();
    const stmts = [env.db.prepare(`DELETE FROM pasuram_note WHERE global_no = ?`).bind(global_no)];
    for (const n of notes) {
      const no = parseInt(n.note_no);
      const text = String(n.note_text ?? "").trim();
      const kind = n.note_kind === "பா" ? "பா" : null;
      if (!(no >= 1)) return { error: "Bad note number" };
      if (seen.has(no)) return { error: `Note ${no} is given twice` };
      if (!text) return { error: `Note ${no} has no text` };
      seen.add(no);
      stmts.push(env.db.prepare(`
        INSERT INTO pasuram_note (global_no, note_no, note_kind, note_text)
        VALUES (?, ?, ?, ?)
      `).bind(global_no, no, kind, text));
    }
    return { stmts };
  }

  // -------------------------------------------------------------
  // Notes in the other scripts: text_script rows with src_table 'pasuram_note',
  // src_key "global_no|note_no", src_col 'note_text'.
  //   * a note given a new number with the same text keeps its converted text
  //   * rows of notes that are gone are removed
  //   * a new or reworded note keeps no stale row in use: the reading worker
  //     compares src_hash with the note text and, until transliterate_db.py
  //     converts it, the page shows it letter by letter in the reader's script.
  // -------------------------------------------------------------
  async function noteScriptStatements(global_no, notes) {
    if (!Array.isArray(notes)) return [];
    let oldNotes = [], oldTs = [];
    try {
      oldNotes = (await env.db.prepare(`
        SELECT note_no, note_text FROM pasuram_note WHERE global_no = ?
      `).bind(global_no).all()).results || [];
      oldTs = (await env.db.prepare(`
        SELECT src_key, script, text, src_hash, is_locked
        FROM text_script
        WHERE src_table = 'pasuram_note' AND src_col = 'note_text' AND src_key LIKE ?
      `).bind(global_no + "|%").all()).results || [];
    } catch (e) {
      return [];
    }
    const textOf = new Map(oldNotes.map(n => [global_no + "|" + n.note_no, String(n.note_text ?? "").trim()]));
    const rowsOf = new Map();
    for (const t of oldTs) {
      if (String(t.src_key).split("|")[0] !== String(global_no)) continue;
      if (!rowsOf.has(t.src_key)) rowsOf.set(t.src_key, []);
      rowsOf.get(t.src_key).push(t);
    }
    const stmts = [];
    const keep = new Set();
    for (const n of notes) {
      const key = global_no + "|" + parseInt(n.note_no);
      const text = String(n.note_text ?? "").trim();
      keep.add(key);
      if (textOf.get(key) === text) continue;            // unchanged
      const from = [...textOf.entries()].find(([k, t]) => t === text && rowsOf.has(k));
      if (!from) continue;                               // new / reworded
      for (const r of rowsOf.get(from[0])) {
        stmts.push(env.db.prepare(`
          INSERT INTO text_script (src_table, src_key, src_col, script, text, src_hash, is_locked, needs_review, updated_at)
          VALUES ('pasuram_note', ?, 'note_text', ?, ?, ?, ?, 0, datetime('now'))
          ON CONFLICT(src_table, src_key, src_col, script) DO UPDATE SET
            text = excluded.text, src_hash = excluded.src_hash, is_locked = excluded.is_locked,
            needs_review = 0, updated_at = excluded.updated_at
        `).bind(key, r.script, r.text, r.src_hash, r.is_locked || 0));
      }
    }
    for (const k of rowsOf.keys()) {
      if (keep.has(k)) continue;
      stmts.push(env.db.prepare(`
        DELETE FROM text_script
        WHERE src_table = 'pasuram_note' AND src_col = 'note_text' AND src_key = ?
      `).bind(k));
    }
    return stmts;
  }

  // -------------------------------------------------------------
  // Edit record (pasuram_edit_log): every Save adds one row for each line or
  // note that actually changed - Tamil before and after, and how the other
  // scripts came out: green (carried across), orange (earlier conversion kept,
  // needs the converter), letters (a note shown letter by letter until the
  // converter runs). Written in the same batch as the edit itself. Before the
  // table exists nothing is logged and saving works as before.
  // -------------------------------------------------------------
  async function editLogStatements(global_no, rows, notes) {
    try {
      await env.db.prepare(`SELECT 1 FROM pasuram_edit_log LIMIT 1`).first();
    } catch (e) {
      return [];
    }
    const all = [...rows];
    if (Array.isArray(notes)) {
      const old = await loadNotes(global_no);
      const oldBy = new Map(old.map(n => [Number(n.note_no), n]));
      // texts that already have converted copies (so the note is green, not letters)
      let convKeys = new Set();
      try {
        const k = await env.db.prepare(`
          SELECT DISTINCT src_key FROM text_script
          WHERE src_table = 'pasuram_note' AND src_col = 'note_text' AND src_key LIKE ?
        `).bind(global_no + "|%").all();
        convKeys = new Set((k.results || []).map(x => String(x.src_key)));
      } catch (e) {}
      const oldTexts = new Set(old.filter(n => convKeys.has(global_no + "|" + n.note_no))
                                  .map(n => String(n.note_text ?? "").trim()));
      const label = (k, t) => (k === "பா" ? "(பா) " : "") + t;
      const seen = new Set();
      for (const n of notes) {
        const no = parseInt(n.note_no);
        const text = String(n.note_text ?? "").trim();
        const kind = n.note_kind === "பா" ? "பா" : null;
        seen.add(no);
        const o = oldBy.get(no);
        const oText = o ? String(o.note_text ?? "").trim() : null;
        const oKind = o ? (o.note_kind || null) : null;
        if (o && oText === text && oKind === kind) continue;
        all.push({
          kind: "note", ref: String(no),
          old_text: o ? label(oKind, oText) : null,
          new_text: label(kind, text),
          status: oldTexts.has(text) ? "green" : "letters"
        });
      }
      for (const o of old) {
        if (seen.has(Number(o.note_no))) continue;
        all.push({
          kind: "note", ref: `${o.note_no} (removed)`,
          old_text: label(o.note_kind || null, String(o.note_text ?? "").trim()),
          new_text: null, status: "green"
        });
      }
    }
    if (!all.length) return [];
    const save = crypto.randomUUID();
    return all.map(r => env.db.prepare(`
      INSERT INTO pasuram_edit_log (save_id, global_no, kind, ref, old_text, new_text, status)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(save, global_no, r.kind, r.ref, r.old_text, r.new_text, r.status));
  }

  try {

    // =====================================
    // LOAD
    // GET /api/pasuram-line-editor?global_no=756
    // =====================================
    if (request.method === "GET") {

      const url = new URL(request.url);
      const global_no = parseInt(url.searchParams.get("global_no"));

      if (!global_no) {
        return reply({ error: "global_no required" }, 400);
      }

      const result = await env.db.prepare(`
        SELECT
          line_no,
          line_text,
          recital_group
        FROM pasuram_line_master
        WHERE global_no = ?
        ORDER BY line_no
      `)
      .bind(global_no)
      .all();

      const rows = result.results || [];

      if (!rows.length) {
        const special = await findSpecial(global_no);
        if (special) {
          return reply({ global_no, ...special, notes: await loadNotes(global_no) });
        }
      }

      return reply({
        global_no,
        kind: "pasuram",
        lines: rows,
        notes: await loadNotes(global_no)
      });

    }

    // =====================================
    // SAVE
    // POST /api/pasuram-line-editor
    // =====================================
    if (request.method === "POST") {

      const body = await request.json();

      const global_no = parseInt(body.global_no);

      if (!global_no) {
        return reply({ error: "global_no required" }, 400);
      }

      const noteJob = noteStatements(global_no, body.notes);
      if (noteJob.error) {
        return reply({ error: noteJob.error }, 400);
      }

      // ---------- special sections: text-only, update in place ----------
      if (body.kind === "kootrirukkai" || body.kind === "madal") {

        const special = await findSpecial(global_no);

        if (!special || special.kind !== body.kind) {
          return reply({ error: "Not a special section: " + global_no }, 400);
        }

        // only rows/columns that belong to this section may be changed
        const allowed = new Set(special.lines.map(l => l.ref_id + "|" + l.col));
        const stmts = [];

        for (const row of body.lines || []) {

          const ref_id = parseInt(row.ref_id);
          const col = String(row.col || "");
          const text = String(row.line_text ?? "").trim();

          if (!allowed.has(ref_id + "|" + col)) {
            return reply({ error: `Line ${ref_id}/${col} is not part of ${global_no}` }, 400);
          }
          if (!text) {
            return reply({ error: "A line cannot be left empty here (text edits only)." }, 400);
          }

          if (special.kind === "kootrirukkai") {
            stmts.push(env.db.prepare(`
              UPDATE thiruvezhukootrarikkai_master
              SET line_text = ?
              WHERE id = ? AND global_no = ?
            `).bind(text, ref_id, global_no));
          } else {
            if (!MADAL_COLS.includes(col)) {
              return reply({ error: "Bad column " + col }, 400);
            }
            stmts.push(env.db.prepare(`
              UPDATE madal_unit_master
              SET ${col} = ?
              WHERE id = ? AND madal_id = ?
            `).bind(text, ref_id, special.madal_id));
          }
        }

        const lineCount = stmts.length;

        // Other scripts (text_script keys on the row id, which stays): carry them
        // across, marks included - see nmCarry.
        const tsTable = special.kind === "kootrirukkai" ? "thiruvezhukootrarikkai_master" : "madal_unit_master";
        const oldLines = special.lines.map(l => ({ key: String(l.ref_id), col: l.col, text: l.line_text ?? "", label: l.label }));
        const oldTs = await _inQuery(env, [...new Set(oldLines.map(l => l.key))], `
          SELECT src_key, src_col, script, text, src_hash, is_locked
          FROM text_script
          WHERE src_table = ? AND src_key IN (__IN__)
        `, [tsTable]);
        const changed = (body.lines || []).map(row => {
          const key = String(parseInt(row.ref_id));
          const col = String(row.col || "");
          return {
            key, col,
            text: String(row.line_text ?? "").trim(),
            old: oldLines.find(l => l.key === key && l.col === col) || null
          };
        });
        const carry = nmCarry(env, tsTable, oldLines, changed, oldTs);
        stmts.push(...carry.stmts);

        const logRows = [];
        changed.forEach((c, i) => {
          if (c.old && c.old.text === c.text) return;
          logRows.push({
            kind: "line", ref: (c.old && c.old.label) || c.col,
            old_text: c.old ? c.old.text : null, new_text: c.text,
            status: carry.review.includes(i) ? "orange" : "green"
          });
        });
        stmts.push(...(await editLogStatements(global_no, logRows, body.notes)));

        stmts.push(...noteJob.stmts, ...(await noteScriptStatements(global_no, body.notes)));

        if (stmts.length) {
          await env.db.batch(stmts);
        }

        return reply({
          success: true, global_no, updated: lineCount,
          notes: Math.max(0, noteJob.stmts.length - 1),
          review: carry.review.map(i => (changed[i].old && changed[i].old.label) || changed[i].col)
        });
      }

      // ---------- normal pasurams ----------
      // Safety: an old copy of the editor must never write 2672 / 2673 / 2674
      // into pasuram_line_master.
      const existing = await env.db.prepare(`
        SELECT COUNT(*) AS n FROM pasuram_line_master WHERE global_no = ?
      `).bind(global_no).first();

      if (!existing || !existing.n) {
        const special = await findSpecial(global_no);
        if (special) {
          return reply({ error: "This is a special section - reload the editor page (Ctrl+F5) and try again." }, 400);
        }
      }

      // Lines, their other scripts and the notes are written in ONE batch, so they
      // are saved together or not at all.
      //
      // Each new line keeps the id of the old line it continues - the same words
      // (marks aside), else the same line number - because text_script (the other
      // scripts) is keyed on that id. Deleting and re-inserting with fresh ids is
      // what once left every edited pasuram showing Tamil in the other scripts.
      const oldRows = (await env.db.prepare(`
        SELECT id, line_no, line_text
        FROM pasuram_line_master
        WHERE global_no = ?
        ORDER BY line_no
      `).bind(global_no).all()).results || [];

      const oldLines = oldRows.map(r => ({
        key: String(r.id), col: "line_text", text: r.line_text ?? "", line_no: r.line_no
      }));

      const oldTs = await _inQuery(env, oldLines.map(l => l.key), `
        SELECT src_key, src_col, script, text, src_hash, is_locked
        FROM text_script
        WHERE src_table = 'pasuram_line_master' AND src_col = 'line_text' AND src_key IN (__IN__)
      `);

      const newLines = (body.lines || []).map(row => ({
        line_no: parseInt(row.line_no),
        text: row.line_text || "",
        group: parseInt(row.recital_group) || 1,
        col: "line_text",
        old: null
      }));

      const used = new Set();
      // 1) same words (marks aside); the same line number first
      for (const nl of newLines) {
        const plain = nmStrip(nl.text);
        const same = oldLines.filter(o => !used.has(o.key) && nmStrip(o.text) === plain);
        const pick = same.find(o => o.line_no === nl.line_no) || same[0];
        if (pick) { nl.old = pick; used.add(pick.key); }
      }
      // 2) the same line number (the wording was changed)
      for (const nl of newLines) {
        if (nl.old) continue;
        const pick = oldLines.find(o => !used.has(o.key) && o.line_no === nl.line_no);
        if (pick) { nl.old = pick; used.add(pick.key); }
      }
      for (const nl of newLines) {
        if (nl.old) nl.key = nl.old.key;
        else nl.keySql = ["SELECT CAST(id AS TEXT) FROM pasuram_line_master WHERE global_no = ? AND line_no = ?",
                          [global_no, nl.line_no]];
      }

      const stmts = [
        env.db.prepare(`
            DELETE FROM pasuram_line_master
            WHERE global_no = ?
        `).bind(global_no)
      ];

      for (const nl of newLines) {
        if (nl.old) {
          stmts.push(env.db.prepare(`
              INSERT INTO pasuram_line_master
              (id, global_no, line_no, line_text, recital_group)
              VALUES (?, ?, ?, ?, ?)
          `).bind(parseInt(nl.old.key), global_no, nl.line_no, nl.text, nl.group));
        } else {
          stmts.push(env.db.prepare(`
              INSERT INTO pasuram_line_master
              (global_no, line_no, line_text, recital_group)
              VALUES (?, ?, ?, ?)
          `).bind(global_no, nl.line_no, nl.text, nl.group));
        }
      }

      // other-script rows of old lines that no new line continues
      for (const o of oldLines) {
        if (used.has(o.key)) continue;
        stmts.push(env.db.prepare(`
            DELETE FROM text_script
            WHERE src_table = 'pasuram_line_master' AND src_col = 'line_text' AND src_key = ?
        `).bind(o.key));
      }

      const carry = nmCarry(env, "pasuram_line_master", oldLines, newLines, oldTs);
      stmts.push(...carry.stmts);

      // edit record: lines whose text changed, lines added, lines removed
      const logRows = [];
      newLines.forEach((nl, i) => {
        if (nl.old && nl.old.text === nl.text) return;
        logRows.push({
          kind: "line",
          ref: String(nl.line_no) + (nl.old && nl.old.line_no !== nl.line_no ? ` (was ${nl.old.line_no})` : ""),
          old_text: nl.old ? nl.old.text : null, new_text: nl.text,
          status: carry.review.includes(i) ? "orange" : "green"
        });
      });
      for (const o of oldLines) {
        if (used.has(o.key)) continue;
        logRows.push({ kind: "line", ref: `${o.line_no} (removed)`, old_text: o.text, new_text: null, status: "green" });
      }
      stmts.push(...(await editLogStatements(global_no, logRows, body.notes)));

      stmts.push(...noteJob.stmts, ...(await noteScriptStatements(global_no, body.notes)));

      await env.db.batch(stmts);

      return reply({
        success: true, global_no,
        notes: Math.max(0, noteJob.stmts.length - 1),
        review: carry.review.map(i => newLines[i].line_no)
      });

    }

    return reply({ error: "Method not allowed" }, 405);

  }
  catch (err) {

    return reply({ error: err.message }, 500);

  }

}


// =============================================================
//  ARCHANAI  (archanai_master + archanai_nama_master)
//
//  GET /api/archanai?script=ta          -> index of all archanais
//  GET /api/archanai?id=3&script=te     -> one archanai, its names in that script
//
//  script: ta | deva | te | kn | ml | bn | gu | iast   (default ta; "hi" = deva)
//  Only the requested script is sent, so a 1008-name list stays small.
//  A missing script value falls back to the Tamil text for that row.
//  Read-only. Touches no other table.
// =============================================================
const ARCHANAI_SCRIPTS = ["ta", "deva", "te", "kn", "ml", "bn", "gu", "iast"];

async function handleArchanai(request, env) {
  const headers = {
    "Content-Type": "application/json;charset=UTF-8",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "public, max-age=300",
  };
  const reply = (obj, status = 200) =>
    new Response(JSON.stringify(obj), { status, headers });

  try {
    const url = new URL(request.url);
    let sc = (url.searchParams.get("script") || "ta").toLowerCase();
    if (sc === "hi") sc = "deva";
    if (!ARCHANAI_SCRIPTS.includes(sc)) sc = "ta";     // whitelisted before it is used as a column name

    const id = parseInt(url.searchParams.get("id"), 10);

    // ── Index ────────────────────────────────────────────────
    if (!id) {
      const res = await env.db.prepare(`
        SELECT a.archanai_id, a.group_id, g.group_name,
               g.display_order AS group_order,
               a.name_en,
               COALESCE(a.title_${sc}, a.title_ta) AS title,
               a.nama_count, a.default_speed_sec, a.display_order
        FROM   archanai_master a
        LEFT JOIN stotra_group_master g ON g.group_id = a.group_id
        ORDER  BY a.display_order
      `).all();
      return reply({ script: sc, archanai: res.results || [] });
    }

    // ── One archanai ─────────────────────────────────────────
    const master = await env.db.prepare(`
      SELECT a.archanai_id, a.group_id, g.group_name, a.name_en,
             COALESCE(a.title_${sc}, a.title_ta) AS title,
             a.nama_count, a.default_speed_sec
      FROM   archanai_master a
      LEFT JOIN stotra_group_master g ON g.group_id = a.group_id
      WHERE  a.archanai_id = ?
    `).bind(id).first();

    if (!master) return reply({ error: "Unknown archanai id " + id }, 404);

    const names = await env.db.prepare(`
      SELECT nama_no,
             COALESCE(caption_${sc}, caption_ta) AS caption,
             COALESCE(text_${sc}, text_ta)       AS text
      FROM   archanai_nama_master
      WHERE  archanai_id = ?
      ORDER  BY nama_no
    `).bind(id).all();

    return reply({ script: sc, ...master, names: names.results || [] });

  } catch (err) {
    return reply({ error: err.message }, 500);
  }
}


// =============================================================
//  STHOTHRAM  (stotra_master + stotra_line_master)
//
//  GET /api/stotra?script=ta          -> index of all stotras (with group)
//  GET /api/stotra?id=12&script=te    -> one stotra, every line in that script
//
//  script: ta | deva | te | kn | ml | bn | gu | iast   (default ta; "hi" = deva)
//  Lines come in reading order: part_no, block_no, line_no. A block is one
//  box on screen; sloka_no is the number shown in that box (NULL = none).
//  Read-only. Touches no other table.
// =============================================================
async function handleStotra(request, env) {
  const headers = {
    "Content-Type": "application/json;charset=UTF-8",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "public, max-age=300",
  };
  const reply = (obj, status = 200) =>
    new Response(JSON.stringify(obj), { status, headers });

  try {
    const url = new URL(request.url);
    let sc = (url.searchParams.get("script") || "ta").toLowerCase();
    if (sc === "hi") sc = "deva";
    if (!ARCHANAI_SCRIPTS.includes(sc)) sc = "ta";     // same whitelist as archanai

    const id = parseInt(url.searchParams.get("id"), 10);

    // ── Index ────────────────────────────────────────────────
    if (!id) {
      const res = await env.db.prepare(`
        SELECT s.stotra_id,
               COALESCE(pg.group_id, g.group_id)           AS group_id,
               COALESCE(pg.group_name, g.group_name)       AS group_name,
               COALESCE(pg.display_order, g.display_order) AS group_order,
               CASE WHEN pg.group_id IS NULL THEN NULL ELSE g.group_id      END AS sub_group_id,
               CASE WHEN pg.group_id IS NULL THEN NULL ELSE g.group_name    END AS sub_group_name,
               CASE WHEN pg.group_id IS NULL THEN 0    ELSE g.display_order END AS sub_group_order,
               s.name_en,
               COALESCE(s.title_${sc}, s.title_ta) AS title,
               s.part_count, s.item_count, s.has_audio, s.source, s.display_order, s.by_part
        FROM   stotra_master s
        LEFT JOIN stotra_group_master g  ON g.group_id  = s.group_id
        LEFT JOIN stotra_group_master pg ON pg.group_id = g.parent_group_id
        ORDER  BY group_order, sub_group_order, s.display_order
      `).all();
      return reply({ script: sc, stotras: res.results || [] });
    }

    // ── One stotra ───────────────────────────────────────────
    const master = await env.db.prepare(`
      SELECT s.stotra_id, s.group_id, g.group_name, s.name_en,
             COALESCE(s.title_${sc}, s.title_ta) AS title,
             s.part_count, s.item_count, s.has_audio, s.source, s.by_part
      FROM   stotra_master s
      LEFT JOIN stotra_group_master g ON g.group_id = s.group_id
      WHERE  s.stotra_id = ?
    `).bind(id).first();

    if (!master) return reply({ error: "Unknown stotra id " + id }, 404);

    // ── A long work read one part at a time (a kanda's sargas, Narayaneeyam's dasakams) ──
    //   ?id=N           → the list of parts: part_no, title, and a section heading where one starts
    //   ?id=N&part=K    → the lines of part K only
    if (master.by_part) {
      const total = Math.max(1, Number(master.part_count) || 1);
      const part  = parseInt(url.searchParams.get("part"), 10);

      if (!part) {
        // block 0 of each part holds its title (and a section heading). Naming the part
        // numbers lets the index seek each one instead of walking the whole work.
        const nos = Array.from({ length: total }, (_, i) => i + 1).join(",");
        const heads = await env.db.prepare(`
          SELECT part_no, line_type, COALESCE(text_${sc}, text_ta) AS text
          FROM   stotra_line_master
          WHERE  stotra_id = ? AND part_no IN (${nos}) AND block_no = 0
          ORDER  BY part_no, line_no
        `).bind(id).all();
        const byNo = {};
        for (const r of (heads.results || [])) {
          const p = byNo[r.part_no] || (byNo[r.part_no] = { part_no: r.part_no, title: "", section: null });
          if (r.line_type === "part_title") p.title = r.text;
          else if (r.line_type === "heading") p.section = r.text;
        }
        const parts = Object.values(byNo).sort((a, b) => a.part_no - b.part_no);
        return reply({ script: sc, ...master, parts });
      }

      if (part < 1 || part > total) return reply({ error: "Unknown part " + part }, 404);
      const plines = await env.db.prepare(`
        SELECT part_no, block_no, line_no, line_type, sloka_no,
               COALESCE(text_${sc}, text_ta) AS text
        FROM   stotra_line_master
        WHERE  stotra_id = ? AND part_no = ?
        ORDER  BY block_no, line_no
      `).bind(id, part).all();
      return reply({ script: sc, ...master, part_no: part, lines: plines.results || [] });
    }

    const lines = await env.db.prepare(`
      SELECT part_no, block_no, line_no, line_type, sloka_no,
             COALESCE(text_${sc}, text_ta) AS text
      FROM   stotra_line_master
      WHERE  stotra_id = ?
      ORDER  BY part_no, block_no, line_no
    `).bind(id).all();

    return reply({ script: sc, ...master, lines: lines.results || [] });

  } catch (err) {
    return reply({ error: err.message }, 500);
  }
}

// =============================================================
// 📜 Daily notice board  —  GET /api/notice-today
//   ?sect=T|V|VM          Tenkalai, Vadakalai, Vadakalai Madam (default T)
//   optional: &date=YYYY-MM-DD (default: today in India), &script=te|kn|ml|deva|iast|gu|bn
//             &check=1  also lists star / month spellings in acharya_master that are
//                       not in the panchangam (so a mismatch can be corrected)
//   Facts only: today's panchangam and the people whose thirunakshatram star is today's.
//   The scroll and the anusandhanam page decide what to suggest.
//   People come from acharya_master (Azhwars are rows there too):
//     T  = main list + MT (Mudaliyandan Thirumaligai) + VMM (Vanamamalai)
//     V  = main list + AA (Andavan Ashramam) + PM (Parakala Madam)
//     VM = main list + AM (Ahobila Madam)
//   An acharya counts for a sect when he has a thaniyan / vazhi / naal pattu / thongal
//   for it (the same rule as the Thaniyan & Vazhi page). Vadakalai uses tamil_month_v /
//   star_v where set. varsha = the month matches too.
// =============================================================
const NTC_STAR_ALIAS = { "அசுவினி": "அஸ்வினி", "மிருகசீரிஷம்": "மிருகசீர்ஷம்", "ஸ்வாதி": "சுவாதி",
                         "ஓணம்": "திருவோணம்", "புனர் பூசம்": "புனர்பூசம்", "அஸ்தம்": "ஹஸ்தம்" };
const NTC_LINEAGES = { T: ["MT", "VMM"], V: ["AA", "PM"], VM: ["AM"] };
const ntcStar = s => { const t = String(s || "").trim(); return NTC_STAR_ALIAS[t] || t; };
function ntcJson(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: {
    "Access-Control-Allow-Origin": "*", "Content-Type": "application/json;charset=UTF-8",
    "Cache-Control": "public, max-age=600" } });
}

export async function handleNoticeToday(request, env) {
  try {
    const url  = new URL(request.url);
    const sp   = url.searchParams;
    const seg  = ["T", "V", "VM"].includes(sp.get("sect")) ? sp.get("sect") : "T";
    const sect = seg === "T" ? "T" : "V";
    const qd   = sp.get("date");
    const date = /^\d{4}-\d{2}-\d{2}$/.test(qd || "") ? qd
               : new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);   // India date
    let sc = (sp.get("script") || "ta").toLowerCase();
    if (sc === "hi") sc = "deva";
    if (!["deva", "te", "kn", "ml", "bn", "gu", "iast"].includes(sc)) sc = "ta";

    const pc = await env.db.prepare(
      `SELECT p_date, tamil_month_no, tamil_month, star_no, star_name, is_margazhi, is_anadhyayana
       FROM panchangam WHERE p_date = ?`).bind(date).first();
    if (!pc) return ntcJson({ date, sect: seg, panchangam: false, people: [] });

    // day of the Tamil month: days of this month from its first day up to today
    const md = await env.db.prepare(
      `SELECT COUNT(*) AS c FROM panchangam WHERE tamil_month_no = ?1 AND p_date <= ?2 AND p_date >= date(?2, '-32 day')`
    ).bind(pc.tamil_month_no, date).first();
    let marDay = null;
    if (pc.is_margazhi) {
      const m = await env.db.prepare(
        `SELECT COUNT(*) AS c FROM panchangam WHERE is_margazhi = 1 AND p_date <= ?1 AND p_date >= date(?1, '-35 day')`
      ).bind(date).first();
      marDay = m ? m.c : null;
    }

    // everyone of this sect's lists, then keep today's star
    const lins = ["", ...NTC_LINEAGES[seg]];
    const ph   = lins.map((_, i) => "?" + (i + 2)).join(",");
    const rows = (await env.db.prepare(`
      SELECT a.acharya_id, a.canonical_name, a.tamil_month, a.star, a.tamil_month_v, a.star_v,
             a.sort_t, a.sort_v, a.pattam_no, COALESCE(a.lineage, '') AS lineage
      FROM acharya_master a
      WHERE COALESCE(a.lineage, '') IN (${ph})
        AND (  EXISTS (SELECT 1 FROM acharya_thaniyan_master m         WHERE m.acharya_id = a.acharya_id AND (m.sect IS NULL OR m.sect = ?1))
            OR EXISTS (SELECT 1 FROM acharya_vazhi_thirunamam_master m WHERE m.acharya_id = a.acharya_id AND (m.sect IS NULL OR m.sect = ?1))
            OR EXISTS (SELECT 1 FROM acharya_naalpattu_master m        WHERE m.acharya_id = a.acharya_id AND (m.sect IS NULL OR m.sect = ?1))
            OR EXISTS (SELECT 1 FROM acharya_thongal_master m          WHERE m.acharya_id = a.acharya_id AND (m.sect IS NULL OR m.sect = ?1)))
    `).bind(sect, ...lins).all()).results || [];

    const today = ntcStar(pc.star_name);
    let people = rows.map(a => {
      const useV  = sect === "V" && a.tamil_month_v;
      const star  = useV ? a.star_v : a.star;
      const month = useV ? a.tamil_month_v : a.tamil_month;
      return { a, star: ntcStar(star), month: String(month || "").trim() };
    }).filter(x => x.star && x.star === today)
      .map(({ a, month }) => ({
        acharya_id: a.acharya_id,
        name:       a.canonical_name,
        lineage:    a.lineage,
        tamil_month: month,
        varsha:     month === String(pc.tamil_month || "").trim(),
        // place in its own list (main list: the sect's order; a lineage: pattam)
        order:      a.lineage ? (a.pattam_no ?? 0)
                  : sect === "V" ? (a.sort_v ?? 1000000 + a.acharya_id) : (a.sort_t ?? a.acharya_id),
      }))
      .sort((x, y) => (x.lineage === "" ? 0 : 1) - (y.lineage === "" ? 0 : 1)
                    || lins.indexOf(x.lineage) - lins.indexOf(y.lineage) || x.order - y.order);

    if (sc !== "ta" && people.length) {
      const ids = people.map(p => String(p.acharya_id));
      const got = (await env.db.prepare(
        `SELECT src_key, text FROM text_script WHERE src_table = 'acharya_master' AND src_col = 'canonical_name'
         AND script = ?1 AND src_key IN (${ids.map((_, i) => "?" + (i + 2)).join(",")})`
      ).bind(sc, ...ids).all()).results || [];
      const map = {}; got.forEach(g => map[g.src_key] = g.text);
      people = people.map(p => ({ ...p, name: map[String(p.acharya_id)] ?? p.name }));
    }

    const out = {
      date, sect: seg, panchangam: true,
      tamil_month: pc.tamil_month, tamil_month_no: pc.tamil_month_no, month_day: md ? md.c : null,
      star: pc.star_name, star_no: pc.star_no,
      margazhi: !!pc.is_margazhi, margazhi_day: marDay, anadhyayana: !!pc.is_anadhyayana,
      varsha_day: people.some(p => p.varsha),
      people,
    };

    if (sp.get("check") === "1") {
      const stars  = new Set(((await env.db.prepare(`SELECT DISTINCT star_name AS s FROM panchangam`).all()).results || []).map(r => r.s));
      const months = new Set(((await env.db.prepare(`SELECT DISTINCT tamil_month AS s FROM panchangam`).all()).results || []).map(r => r.s));
      const all = (await env.db.prepare(
        `SELECT acharya_id, star, star_v, tamil_month, tamil_month_v FROM acharya_master`).all()).results || [];
      const odd = {};
      const note = (kind, v, id) => { if (!v) return; const k = kind + ": " + v; (odd[k] = odd[k] || []).push(id); };
      all.forEach(a => {
        if (a.star   && !stars.has(String(a.star).trim()))     note("star", a.star, a.acharya_id);
        if (a.star_v && !stars.has(String(a.star_v).trim()))   note("star_v", a.star_v, a.acharya_id);
        if (a.tamil_month   && !months.has(String(a.tamil_month).trim()))   note("tamil_month", a.tamil_month, a.acharya_id);
        if (a.tamil_month_v && !months.has(String(a.tamil_month_v).trim())) note("tamil_month_v", a.tamil_month_v, a.acharya_id);
      });
      out.check = odd;
    }
    return ntcJson(out);
  } catch (err) {
    return ntcJson({ error: err.message }, 500);
  }
}
