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


// ── Script-aware fallback: batched text_script lookup for one column,
// falling back to the original Tamil for any row with no converted text
// yet. No-op (returns rows untouched) when no script is requested. ──
async function applyScript(env, script, srcTable, srcCol, rows, idOf, field) {
  if (!script) return rows;
  const ids = [...new Set(rows.map(idOf).filter(v => v != null).map(String))];
  if (!ids.length) return rows;
  const overrides = await _inQuery(env, ids,
    `SELECT src_key, text FROM text_script
     WHERE src_table='${srcTable}' AND src_col='${srcCol}' AND script=? AND src_key IN (__IN__)`,
    [script]
  );
  const map = {};
  for (const r of overrides) map[r.src_key] = r.text;
  return rows.map(r => ({ ...r, [field]: map[String(idOf(r))] ?? r[field] }));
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

    /* 🟢 UI CONTENT STRINGS — literals that live in the renderers rather than
       in content tables (முற்றிற்று, இதர பிரபந்தங்கள், the cover captions, the
       31 ceremonial section titles). Returns { ui_key: text }.
       With ?script= the converted text; without it the Tamil originals.
       This route exists only in the i18n worker, so the Tamil path never
       calls it — the renderers keep their own Tamil literals as the default. */
    if (url.pathname === "/api/ui-text") {
      try {
        const script = url.searchParams.get("script");
        const res = await env.db.prepare(
          `SELECT ui_key, text_tamil FROM ui_text_master`
        ).all();

        const rows = script
          ? await applyScript(env, script, 'ui_text_master', 'text_tamil',
              res.results || [], r => r.ui_key, 'text_tamil')
          : (res.results || []);

        const out = {};
        for (const r of rows) out[r.ui_key] = r.text_tamil;

        // Section short names, straight from section_master. The book index
        // must label sections that have no anchor_map section row (2, 4, 5,
        // 11, 26) and those names are already converted, so there is no point
        // duplicating them into ui_text_master.
        const secs = await env.db.prepare(
          `SELECT section_id, section_name FROM section_master`
        ).all();
        const secRows = script
          ? await applyScript(env, script, 'section_master', 'section_name',
              secs.results || [], r => r.section_id, 'section_name')
          : (secs.results || []);
        for (const r of secRows) {
          if (r.section_name) out["sec.name." + r.section_id] = r.section_name;
        }

        // Azhwar names and birth month/star, from author_master. The Azhwars
        // view carries these as Tamil literals keyed by the same ids, so
        // serving them converted avoids duplicating 39 strings into
        // ui_text_master.
        const auth = await env.db.prepare(
          `SELECT author_id, canonical_name, birth_month, birth_star FROM author_master`
        ).all();
        let aRows = auth.results || [];
        if (script) {
          for (const col of ["canonical_name", "birth_month", "birth_star"]) {
            if (!aRows.some(r => r[col])) continue;
            aRows = await applyScript(env, script, 'author_master', col,
              aRows, r => r.author_id, col);
          }
        }
        for (const r of aRows) {
          if (r.canonical_name) out["azh.name."  + r.author_id] = r.canonical_name;
          if (r.birth_month)    out["azh.month." + r.author_id] = r.birth_month;
          if (r.birth_star)     out["azh.star."  + r.author_id] = r.birth_star;
        }

        return new Response(JSON.stringify(out), {
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*"
          }
        });
      } catch (err) {
        // Never break a page over these: an empty map just means the
        // renderers fall back to their built-in Tamil literals.
        return new Response(JSON.stringify({}), {
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*"
          }
        });
      }
    }

    /* 🟢 BUILD MARKER — exists only in the i18n worker, never in production.
       Hit /api/i18n-build to confirm which build is actually deployed. */
    if (url.pathname === "/api/i18n-build") {
      return new Response(JSON.stringify({
        build: "2026-09-18-b",
        wired: ["thousand", "section", "pasuram", "thaniyan", "pasuram-display", "madal", "kootrirukkai", "anchor-map", "thousand+closing", "ui-text", "divyadesam", "munnadi-pinnadi", "sattrumurai", "nithyanusandhanam", "star-pasuram", "azhwar-recital"]
      }), {
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*"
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
  return handleThousand(request, env);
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

if (url.pathname.includes("/api/nithyanusandhanam")) {
  return handleNithyanusandhanam(request, env);
}

if (url.pathname.includes("/api/munnadi-pinnadi")) {
  return handleMunnadiPinnadi(request, env);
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
    return handleSattrumurai(id, env, satSect, url.searchParams.get("script"));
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

if (url.pathname.includes("/api/vedam")) {
  return handleVedam(request, env);
}

if (url.pathname.includes("/api/vazhi-thaniyan")) {
  return handleVazhiThaniyan(request, env);
}

if (url.pathname.includes("/api/munnadi-editor")) {
  return handleMunnadiEditor(request, env);
}

if (url.pathname.includes("/api/suggest")) {
  return handleSuggest(request, env);
}

if (url.pathname.includes("/api/puzzle/try")) {
  return handlePuzzleTry(request, env);
}

if (url.pathname.includes("/api/notation-lines")) {
  return handleNotationLines(request, env);
}
if (url.pathname.includes("/api/notation-refs")) {
  return handleNotationRefs(request, env);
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
async function handleThousand(request, env) {
  try {

    const script = new URL(request.url).searchParams.get("script");

    const result = await env.db.prepare(`
      SELECT thousand_id as id, canonical_name as name
      FROM thousands_master
      ORDER BY sequence_no
    `).all();

    // src_key is thousand_id — the SELECT aliases it to `id`, so that is
    // what keys the lookup. No-op when no ?script= is present.
    let rows = result.results;
    if (script) {
      rows = await applyScript(env, script, 'thousands_master', 'canonical_name',
        rows, r => r.id, 'name');

      // closing_text is attached ONLY on the script path, so the no-script
      // response stays byte-identical to production. The Full-4000 renderer
      // keeps its own Tamil fallbacks for that case.
      const closings = await env.db.prepare(`
        SELECT thousand_id, closing_text FROM thousands_master
      `).all();
      const cRows = await applyScript(env, script, 'thousands_master', 'closing_text',
        closings.results || [], r => r.thousand_id, 'closing_text');
      const cMap = {};
      for (const c of cRows) cMap[String(c.thousand_id)] = c.closing_text;
      rows = rows.map(r => ({ ...r, closing_text: cMap[String(r.id)] ?? null }));
    }

    return new Response(JSON.stringify(rows), {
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
    const script = url.searchParams.get("script");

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

    let rows = result.results;

    // Script-aware: this worker's whole purpose. Fall back to Tamil
    // per-row whenever no converted row exists yet for this script.
    if (script) {
      const ids = rows.map(r => String(r.id));
      const overrides = await _inQuery(env, ids,
        `SELECT src_key, text FROM text_script
         WHERE src_table='section_master' AND src_col='section_name'
           AND script=? AND src_key IN (__IN__)`,
        [script]
      );
      const map = {};
      for (const r of overrides) map[r.src_key] = r.text;
      rows = rows.map(r => ({ ...r, name: map[String(r.id)] ?? r.name }));
    }

    return new Response(JSON.stringify(rows), {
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
    const script = url.searchParams.get("script");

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

        l.id AS line_id,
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

    let rows = result.results;

    // Script-aware: each call is a no-op when `script` is absent, so the
    // Tamil (no-param) response path below never differs from today.
    if (script) {
      rows = await applyScript(env, script, 'section_master', 'section_name', rows, r => r.section_id, 'section_name');
      rows = await applyScript(env, script, 'pathu_master', 'pathu_name', rows, r => r.pathu_id, 'pathu_name');
      rows = await applyScript(env, script, 'pathu_master', 'pathu_subunit_name', rows, r => r.pathu_id, 'pathu_subunit_name');
      rows = await applyScript(env, script, 'pathu_master', 'thirumozhi_heading', rows, r => r.pathu_id, 'pathu_thirumozhi_heading');
      rows = await applyScript(env, script, 'thirumozhi_master', 'thirumozhi_name', rows, r => r.thirumozhi_id, 'thirumozhi_name');
      rows = await applyScript(env, script, 'thirumozhi_master', 'thirumozhi_heading', rows, r => r.thirumozhi_id, 'thirumozhi_heading');
      rows = await applyScript(env, script, 'pasuram_line_master', 'line_text', rows, r => r.line_id, 'line_text');
    }

    const grouped = {};

    for (const row of rows) {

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
    const script = url.searchParams.get("script");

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
        tl.line_id,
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

      // Both the title and the subhead read the same underlying label —
      // fixed_text_master.name for fixed_id=8 — already converted by the
      // offline sweep. The two verse lines come from fixed_text_line_master
      // (composite key fixed_id|line_no).
      let kesName = "பொது தனியன் அஹோபிலமடம்";
      let kesLines = kes.results || [];
      if (script) {
        const nameRows = await applyScript(env, script, 'fixed_text_master', 'name',
          [{ fixed_id: 8, name: kesName }], r => r.fixed_id, 'name');
        kesName = nameRows[0].name;

        kesLines = await applyScript(env, script, 'fixed_text_line_master', 'line_text',
          kesLines, r => `8|${r.line_no}`, 'line_text');
      }

      // Heading line + verse lines with real line_role — the renderer only
      // outputs rows whose line_role is title/subhead/line (a null role is skipped).
      const kesRows = [{
        thaniyan_id:    0,
        canonical_name: kesName,
        section_id:     null,
        line_no:        0,
        line_text:      kesName,
        line_role:      "subhead",
        line_group:     1,
        prosody_id:     null
      }, ...kesLines.map(r => ({
        thaniyan_id:    0,
        canonical_name: kesName,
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
        tl.line_id,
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

    let prosodyRows = prosodyRes.results;

    /* 🟢 SCRIPT-AWARE TEXT — global/section thaniyan names + lines, prosody names.
       No-op (rows pass through unchanged) when no ?script= param is present. */
    if (script) {
      globalRes.results  = await applyScript(env, script, 'thaniyan_master', 'canonical_name', globalRes.results,  r => r.thaniyan_id, 'canonical_name');
      globalRes.results  = await applyScript(env, script, 'thaniyan_line_master', 'line_text',  globalRes.results,  r => r.line_id,     'line_text');
      sectionRes.results = await applyScript(env, script, 'thaniyan_master', 'canonical_name', sectionRes.results, r => r.thaniyan_id, 'canonical_name');
      sectionRes.results = await applyScript(env, script, 'thaniyan_line_master', 'line_text',  sectionRes.results, r => r.line_id,     'line_text');
      prosodyRows        = await applyScript(env, script, 'prosody_master', 'canonical_name_tamil', prosodyRows,   r => r.prosody_id,  'canonical_name_tamil');
    }

    const prosodyMap = {};
    for (const row of prosodyRows) {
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
    const script = url.searchParams.get("script");

    /* 🟢 STEP 1 — FETCH DISPLAY DATA (CORRECT FILTERING) */
    const result = await env.db.prepare(`
      SELECT
        id,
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

    // entity_master's own PK is `id` (that is what the display rows are
    // keyed by in text_script). No-op when no ?script= is present.
    const displayRows = script
      ? await applyScript(env, script, 'entity_master', 'meta_value',
          result.results, r => r.id, 'meta_value')
      : result.results;

    // meta_key is attached ONLY on the script path, so the no-script response
    // stays byte-identical. The renderers need it because their adivaravu test
    // matches the Tamil word, which can never match converted text.
    const tag = row => (script ? { meta_key: row.meta_key } : {});

    for (const row of displayRows) {

      const text = row.meta_value;
      if (!text || text.trim() === "") continue;

      /* ================= SECTION ================= */
      if (row.entity_type === "section") {
        map.section.push({
          text,
          order: row.sequence_no,
          ...tag(row)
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
          order: row.sequence_no,
          ...tag(row)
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
          order: row.sequence_no,
          ...tag(row)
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
          order: row.sequence_no,
          ...tag(row)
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

    /* 🟢 SCRIPT-AWARE TEXT — prosody names and the section closing line.
       (prosody_scope_map carries no text, only ranges, so it is left alone.) */
    let prosodyMasterRows = prosodyMaster.results;
    let sectionClosingRows = sectionClosing.results || [];
    if (script) {
      prosodyMasterRows = await applyScript(env, script, 'prosody_master', 'canonical_name_tamil',
        prosodyMasterRows, r => r.prosody_id, 'canonical_name_tamil');
      sectionClosingRows = await applyScript(env, script, 'section_closing_master', 'closing_text',
        sectionClosingRows, r => r.section_id, 'closing_text');
    }

    /* 🟢 RESPONSE (WRAPPED — NO BREAKAGE) */
    return new Response(JSON.stringify({
      ...map,
      prosodyScope: prosodyScope.results,
      prosodyMaster: prosodyMasterRows,

      // ✅ NEW FIELD
      sectionClosing: sectionClosingRows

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
        id,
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

    /* 🟢 SCRIPT-AWARE TEXT — couplet lines, display lines, prosody, closing.
       madal_unit_master keys on `id` and holds the verse across line_1..line_8;
       most couplets use only the first two, so empty columns are skipped rather
       than queried. madal_recital_rule carries no Tamil text, so it is untouched. */
    const script = url.searchParams.get("script");
    let unitRows          = units.results || [];
    let displayRows       = displayRes.results || [];
    let prosodyMasterRows = prosodyMaster.results || [];
    let sectionClosingRows = sectionClosing.results || [];
    if (script) {
      for (const col of ["line_1","line_2","line_3","line_4","line_5","line_6","line_7","line_8"]) {
        if (!unitRows.some(r => r[col])) continue;
        unitRows = await applyScript(env, script, 'madal_unit_master', col,
          unitRows, r => r.id, col);
      }
      displayRows = await applyScript(env, script, 'entity_master', 'meta_value',
        displayRows, r => r.id, 'meta_value');
      prosodyMasterRows = await applyScript(env, script, 'prosody_master', 'canonical_name_tamil',
        prosodyMasterRows, r => r.prosody_id, 'canonical_name_tamil');
      sectionClosingRows = await applyScript(env, script, 'section_closing_master', 'closing_text',
        sectionClosingRows, r => r.section_id, 'closing_text');
    }

    /* 🔥 RESPONSE (EXTENDED — SAFE) */
    return new Response(JSON.stringify({
      type: "madal",
      madal_id: madal_id,
      has_audio: await env.db.prepare(
        `SELECT has_audio FROM madal_master WHERE madal_id = ?`
      ).bind(madal_id).first().then(r => r?.has_audio || 0),
      units: unitRows,
      rules: rules.results,

      /* ✅ NEW (same structure style) */
      section: displayRows,
      prosodyScope: prosodyScope.results || [],
      prosodyMaster: prosodyMasterRows,
      sectionClosing: sectionClosingRows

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
        id,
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

    /* 🟢 SCRIPT-AWARE TEXT — verse lines, display lines, prosody, closing. */
    const script = url.searchParams.get("script");
    let lineRows           = res.results || [];
    let displayRows        = displayRes.results || [];
    let prosodyMasterRows  = prosodyMaster.results || [];
    let sectionClosingRows = sectionClosing.results || [];
    if (script) {
      lineRows = await applyScript(env, script, 'thiruvezhukootrarikkai_master', 'line_text',
        lineRows, r => r.id, 'line_text');
      displayRows = await applyScript(env, script, 'entity_master', 'meta_value',
        displayRows, r => r.id, 'meta_value');
      prosodyMasterRows = await applyScript(env, script, 'prosody_master', 'canonical_name_tamil',
        prosodyMasterRows, r => r.prosody_id, 'canonical_name_tamil');
      sectionClosingRows = await applyScript(env, script, 'section_closing_master', 'closing_text',
        sectionClosingRows, r => r.section_id, 'closing_text');
    }

    return new Response(JSON.stringify({
      type: "kootrirukkai",
      has_audio: await env.db.prepare(
        `SELECT has_audio FROM thiruvezhukootrarikkai_master
         WHERE global_no = 2672 LIMIT 1`
      ).first().then(r => r?.has_audio || 0),
      lines: lineRows,

      /* ✅ NEW */
      section: displayRows,
      prosodyScope: prosodyScope.results || [],
      prosodyMaster: prosodyMasterRows,
      sectionClosing: sectionClosingRows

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

    const script = url.searchParams.get("script");

    const result = await env.db.prepare(`
      SELECT
        id,                      -- keys the text_script lookup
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

    // anchor_map is a real table keyed on its own `id`. All four text columns
    // feed the book index and the section headings. No-op without ?script=.
    let rows = result.results;
    if (script) {
      for (const col of ["canonical_text", "pathu_name", "subunit_name", "thirumozhi_heading"]) {
        if (!rows.some(r => r[col])) continue;
        rows = await applyScript(env, script, 'anchor_map', col, rows, r => r.id, col);
      }
    }

    return new Response(JSON.stringify(rows), {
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
    /* `star` is matched against entity_master.meta_value, which is stored in
       Tamil, so this parameter must ALWAYS arrive in Tamil — the renderer keeps
       the Tamil name as each <option>'s value and converts only its label. */
    const star   = url.searchParams.get("star");
    const script = url.searchParams.get("script");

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

    let pathus     = pathuRes.results   || [];
    let sections   = secRes.results     || [];
    let thirumozhi = thiruRes.results   || [];
    let pasurams   = pasuramRes.results || [];

    if (script) {
      const sec = (rows) => applyScript(env, script, 'section_master', 'section_name',
        rows, r => r.section_id, 'section_name');
      pathus     = await sec(pathus);
      sections   = await sec(sections);
      thirumozhi = await sec(thirumozhi);
      pasurams   = await sec(pasurams);

      pathus     = await applyScript(env, script, 'pathu_master', 'pathu_name',
        pathus, r => r.id, 'pathu_name');
      thirumozhi = await applyScript(env, script, 'thirumozhi_master', 'thirumozhi_name',
        thirumozhi, r => r.thirumozhi_id, 'thirumozhi_name');
      thirumozhi = await applyScript(env, script, 'thirumozhi_master', 'thirumozhi_heading',
        thirumozhi, r => r.thirumozhi_id, 'thirumozhi_heading');
    }

    return new Response(JSON.stringify({
      pathus, sections, thirumozhi, pasurams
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
    const script   = url.searchParams.get("script");
    const hdrs     = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" };

    if (!authorId) return new Response(JSON.stringify([]), { headers: hdrs });

    // ── MASTER ───────────────────────────────────────────────
    let master = await env.db.prepare(`
      SELECT recital_id, tamil_name, notes
      FROM   author_birth_recital_master
      WHERE  author_id = ?
    `).bind(authorId).first();

    if (!master) return new Response(JSON.stringify([]), { headers: hdrs });

    if (script) {
      master = (await applyScript(env, script, 'author_birth_recital_master', 'tamil_name',
        [master], r => r.recital_id, 'tamil_name'))[0];
    }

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
    let prosodyMasterRows = prosodyMasterRes.results || [];
    if (script) {
      prosodyMasterRows = await applyScript(env, script, 'prosody_master', 'canonical_name_tamil',
        prosodyMasterRows, r => r.prosody_id, 'canonical_name_tamil');
    }
    const prosodyMaster = {};
    for (const r of prosodyMasterRows)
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
        SELECT id, entity_type, entity_id, meta_key, meta_value, sequence_no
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

      // entity_master's own PK is `id` — that is what text_script keys these on.
      let dispAll = result.results || [];
      if (script) {
        dispAll = await applyScript(env, script, 'entity_master', 'meta_value',
          dispAll, r => r.id, 'meta_value');
      }

      const map = { section: [], pathu: {}, thirumozhi: {}, pasuram: {} };
      for (const row of dispAll) {
        const text = row.meta_value;
        if (!text || !text.trim()) continue;
        /* meta_key rides along ONLY on the script path, so the Tamil response
           stays byte-identical. The renderer needs it because its adivaravu
           test matches the Tamil word, which cannot match converted text. */
        const mk = script ? { meta_key: row.meta_key } : null;
        if (row.entity_type === "section") {
          map.section.push({ text, order: row.sequence_no, ...(mk || {}) });
        } else if (row.entity_type === "pathu") {
          const k = String(row.entity_id);
          if (!map.pathu[k]) map.pathu[k] = [];
          map.pathu[k].push({ text, order: row.sequence_no, ...(mk || {}) });
        } else if (row.entity_type === "thirumozhi") {
          const k = String(row.entity_id);
          if (!map.thirumozhi[k]) map.thirumozhi[k] = { items: [], pathu_id: t2p[k] || null };
          map.thirumozhi[k].items.push({ text, order: row.sequence_no, ...(mk || {}) });
        } else if (row.entity_type === "pasuram") {
          const k = String(row.entity_id);
          if (!map.pasuram[k]) map.pasuram[k] = [];
          map.pasuram[k].push({ text, order: row.sequence_no, ...(mk || {}) });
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

      let linesRows = await _inQuery(env, pasuramIds,
        `SELECT id AS line_id, global_no, line_no, line_text, recital_group
         FROM pasuram_line_master WHERE global_no IN (__IN__)
         ORDER BY global_no, line_no`);

      let dispRows = await _inQuery(env, pasuramIds,
        `SELECT id, entity_id, meta_key, meta_value, sequence_no
         FROM entity_master
         WHERE entity_type='pasuram' AND display_flag=1 AND entity_id IN (__IN__)
         ORDER BY entity_id, sequence_no`);

      if (script) {
        linesRows = await applyScript(env, script, 'pasuram_line_master', 'line_text',
          linesRows, r => r.line_id, 'line_text');
        dispRows  = await applyScript(env, script, 'entity_master', 'meta_value',
          dispRows, r => r.id, 'meta_value');
      }

      const uniqueSectionIds = [...new Set(pmRows.map(r => r.section_id))];
      const sectionEndRows   = await _inQuery(env, uniqueSectionIds,
        `SELECT section_id, global_no_end FROM section_master WHERE section_id IN (__IN__)`);
      const sectionEndMap = {};
      for (const r of sectionEndRows) sectionEndMap[r.section_id] = Number(r.global_no_end);

      let closingRows = await _inQuery(env, uniqueSectionIds,
        `SELECT section_id, closing_text FROM section_closing_master WHERE section_id IN (__IN__)`);
      if (script) {
        closingRows = await applyScript(env, script, 'section_closing_master', 'closing_text',
          closingRows, r => r.section_id, 'closing_text');
      }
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
      let tmRows = await _inQuery(env, thaniyanIds,
        `SELECT thaniyan_id, canonical_name, thaniyan_type, section_id
         FROM thaniyan_master WHERE thaniyan_id IN (__IN__)`);
      if (script) {
        tmRows = await applyScript(env, script, 'thaniyan_master', 'canonical_name',
          tmRows, r => r.thaniyan_id, 'canonical_name');
      }

      const REF_MAP = {};
      for (const t of tmRows)
        REF_MAP[t.thaniyan_id] = t.thaniyan_type === 'global'
          ? 'global'
          : `section_${t.section_id}`;

      const refs   = Object.values(REF_MAP);
      let tlRowsAll = await _inQuery(env, refs,
        `SELECT line_id, thaniyan_ref, line_no, line_text, line_role, line_group, prosody_id, sect
         FROM thaniyan_line_master WHERE thaniyan_ref IN (__IN__)
         ORDER BY thaniyan_ref, line_no`);
      if (script) {
        tlRowsAll = await applyScript(env, script, 'thaniyan_line_master', 'line_text',
          tlRowsAll, r => r.line_id, 'line_text');
      }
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
      let smRows = await _inQuery(env, sectionIds,
        `SELECT section_id, section_name, global_no_start, global_no_end
         FROM section_master WHERE section_id IN (__IN__)`);
      if (script) {
        smRows = await applyScript(env, script, 'section_master', 'section_name',
          smRows, r => r.section_id, 'section_name');
      }

      for (const sm of smRows) {
        const sid = sm.section_id;

        // ── Section 21: திருவெழுகூற்றிருக்கை ──
        if (sid === 21) {
          const lines  = await env.db.prepare(
            `SELECT id, line_no, line_text, dual_recital
             FROM thiruvezhukootrarikkai_master ORDER BY line_no`
          ).all();
          let kLines = lines.results || [];
          const dispMap = await buildDisplayMap(sid);
          const closing = await env.db.prepare(
            `SELECT section_id, closing_text FROM section_closing_master WHERE section_id=?`
          ).bind(sid).first();
          let closingText = closing?.closing_text || "";
          if (script) {
            kLines = await applyScript(env, script, 'thiruvezhukootrarikkai_master', 'line_text',
              kLines, r => r.id, 'line_text');
            if (closing) {
              closingText = (await applyScript(env, script, 'section_closing_master', 'closing_text',
                [closing], r => r.section_id, 'closing_text'))[0].closing_text || "";
            }
          }
          sectionMap[sid] = {
            section_id:   sid, display_name: sm.section_name,
            section_type: "kootrirukkai",
            display:      dispMap,
            closing_text: closingText,
            lines:        kLines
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
            `SELECT section_id, closing_text FROM section_closing_master WHERE section_id=?`
          ).bind(sid).first();
          let mUnits = units.results || [];
          let closingText = closing?.closing_text || "";
          if (script) {
            // madal_unit_master holds eight line columns on one row, keyed by id
            for (const col of ["line_1","line_2","line_3","line_4","line_5","line_6","line_7","line_8"]) {
              if (!mUnits.some(r => r[col])) continue;
              mUnits = await applyScript(env, script, 'madal_unit_master', col, mUnits, r => r.id, col);
            }
            if (closing) {
              closingText = (await applyScript(env, script, 'section_closing_master', 'closing_text',
                [closing], r => r.section_id, 'closing_text'))[0].closing_text || "";
            }
          }
          sectionMap[sid] = {
            section_id:   sid, display_name: sm.section_name,
            section_type: "madal", madal_id: madalId,
            display:      dispMap,
            closing_text: closingText,
            units:        mUnits,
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
                 pm.thirumozhi_heading AS pathu_thirumozhi_heading,
                 tm.thirumozhi_heading AS tm_thirumozhi_heading,
                 tm.thirumozhi_name
          FROM pasuram_master p
          LEFT JOIN pathu_master pm ON p.pathu_id = pm.pathu_id
          LEFT JOIN thirumozhi_master tm ON p.thirumozhi_id = tm.thirumozhi_id
          WHERE p.section_id=? ORDER BY p.global_no
        `).bind(sid).all();

        let secRows = pasuramsRes.results || [];
        const secPasuramIds = secRows.map(r => r.global_no);
        let pasurams = [];

        let secClosingText = closing?.closing_text || "";
        if (script && closing) {
          secClosingText = (await applyScript(env, script, 'section_closing_master', 'closing_text',
            [{ section_id: sid, closing_text: secClosingText }],
            r => r.section_id, 'closing_text'))[0].closing_text || "";
        }

        if (secPasuramIds.length) {
          let secLinesRows = await _inQuery(env, secPasuramIds,
            `SELECT id AS line_id, global_no, line_no, line_text, recital_group
             FROM pasuram_line_master WHERE global_no IN (__IN__)
             ORDER BY global_no, line_no`);

          if (script) {
            secLinesRows = await applyScript(env, script, 'pasuram_line_master', 'line_text',
              secLinesRows, r => r.line_id, 'line_text');
            secRows = await applyScript(env, script, 'pathu_master', 'pathu_name',
              secRows, r => r.pathu_id, 'pathu_name');
            secRows = await applyScript(env, script, 'pathu_master', 'pathu_subunit_name',
              secRows, r => r.pathu_id, 'pathu_subunit_name');
            secRows = await applyScript(env, script, 'pathu_master', 'thirumozhi_heading',
              secRows, r => r.pathu_id, 'pathu_thirumozhi_heading');
            secRows = await applyScript(env, script, 'thirumozhi_master', 'thirumozhi_heading',
              secRows, r => r.thirumozhi_id, 'tm_thirumozhi_heading');
            secRows = await applyScript(env, script, 'thirumozhi_master', 'thirumozhi_name',
              secRows, r => r.thirumozhi_id, 'thirumozhi_name');
          }

          const secLinesMap = {};
          for (const l of secLinesRows) {
            if (!secLinesMap[l.global_no]) secLinesMap[l.global_no] = [];
            secLinesMap[l.global_no].push({ text: l.line_text, group: l.recital_group });
          }

          pasurams = secRows.map(p => ({
            global_no:           p.global_no,
            local_no:            p.local_pasuram_no,
            section_id:          p.section_id,
            pathu_id:            p.pathu_id,
            thirumozhi_id:       p.thirumozhi_id,
            double_recital:      p.double_recital,
            pathu_name:          p.pathu_name          || "",
            pathu_subunit_name:  p.pathu_subunit_name  || "",
          /* COALESCE hides which table a heading came from, and the two are
             converted separately in text_script — so both are selected and the
             fallback is applied in JS instead. `??` reproduces COALESCE exactly
             (an empty string is a value, not a miss). */
          thirumozhi_heading:  (p.pathu_thirumozhi_heading ?? p.tm_thirumozhi_heading) || "",
            thirumozhi_name:     p.thirumozhi_name     || "",
            lines:               secLinesMap[p.global_no] || [],
            prosody:             getProsodyName(p.global_no),
            closing_text:        Number(p.global_no) === Number(sm.global_no_end)
                                   ? secClosingText : ""
          }));
        }

        sectionMap[sid] = {
          section_id:   sid,
          display_name: sm.section_name || "",
          section_type: "normal",
          closing_text: secClosingText,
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
      let sm = await env.db.prepare(
        `SELECT section_id, section_name FROM section_master WHERE section_id = ?`
      ).bind(sectionId).first();
      if (!sm) return null;
      if (script) {
        sm = (await applyScript(env, script, 'section_master', 'section_name',
          [sm], r => r.section_id, 'section_name'))[0];
      }

      const dispMap = await buildDisplayMap(sectionId);

      const pasuramsRes = await env.db.prepare(`
        SELECT p.global_no, p.local_pasuram_no, p.section_id,
               p.pathu_id, p.thirumozhi_id, p.double_recital, p.has_audio,
               pm.pathu_name, pm.pathu_subunit_name,
               pm.thirumozhi_heading AS pathu_thirumozhi_heading,
               tm.thirumozhi_heading AS tm_thirumozhi_heading,
               tm.thirumozhi_name
        FROM pasuram_master p
        LEFT JOIN pathu_master pm ON p.pathu_id = pm.pathu_id
        LEFT JOIN thirumozhi_master tm ON p.thirumozhi_id = tm.thirumozhi_id
        WHERE p.${whereCol} = ? ORDER BY p.global_no
      `).bind(unitId).all();

      let unitRows = pasuramsRes.results || [];
      const unitPasuramIds = unitRows.map(r => r.global_no);
      let pasurams = [];

      if (unitPasuramIds.length) {
        let unitLinesRows = await _inQuery(env, unitPasuramIds,
          `SELECT id AS line_id, global_no, line_no, line_text, recital_group
           FROM pasuram_line_master WHERE global_no IN (__IN__)
           ORDER BY global_no, line_no`);

        if (script) {
          unitLinesRows = await applyScript(env, script, 'pasuram_line_master', 'line_text',
            unitLinesRows, r => r.line_id, 'line_text');
          unitRows = await applyScript(env, script, 'pathu_master', 'pathu_name',
            unitRows, r => r.pathu_id, 'pathu_name');
          unitRows = await applyScript(env, script, 'pathu_master', 'pathu_subunit_name',
            unitRows, r => r.pathu_id, 'pathu_subunit_name');
          unitRows = await applyScript(env, script, 'pathu_master', 'thirumozhi_heading',
            unitRows, r => r.pathu_id, 'pathu_thirumozhi_heading');
          unitRows = await applyScript(env, script, 'thirumozhi_master', 'thirumozhi_heading',
            unitRows, r => r.thirumozhi_id, 'tm_thirumozhi_heading');
          unitRows = await applyScript(env, script, 'thirumozhi_master', 'thirumozhi_name',
            unitRows, r => r.thirumozhi_id, 'thirumozhi_name');
        }

        const unitLinesMap = {};
        for (const l of unitLinesRows) {
          if (!unitLinesMap[l.global_no]) unitLinesMap[l.global_no] = [];
          unitLinesMap[l.global_no].push({ text: l.line_text, group: l.recital_group });
        }

        pasurams = unitRows.map(p => ({
          global_no:           p.global_no,
          local_no:            p.local_pasuram_no,
          section_id:          p.section_id,
          pathu_id:            p.pathu_id,
          thirumozhi_id:       p.thirumozhi_id,
          double_recital:      p.double_recital,
          pathu_name:          p.pathu_name          || "",
          pathu_subunit_name:  p.pathu_subunit_name  || "",
          thirumozhi_heading:  (p.pathu_thirumozhi_heading ?? p.tm_thirumozhi_heading) || "",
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
      let pmRows = await _inQuery(env, pathuIds,
        `SELECT pathu_id, section_id, pathu_name, pathu_subunit_name
         FROM pathu_master WHERE pathu_id IN (__IN__)`);
      if (script) {
        pmRows = await applyScript(env, script, 'pathu_master', 'pathu_name',
          pmRows, r => r.pathu_id, 'pathu_name');
        pmRows = await applyScript(env, script, 'pathu_master', 'pathu_subunit_name',
          pmRows, r => r.pathu_id, 'pathu_subunit_name');
      }
      for (const pm of pmRows) {
        const unitName = [pm.pathu_name, pm.pathu_subunit_name].filter(Boolean).join(" — ");
        const content  = await _buildUnitContent("pathu_id", pm.pathu_id, pm.section_id, unitName);
        if (content) pathuMap[pm.pathu_id] = { pathu_id: pm.pathu_id, ...content };
      }
    }

    const thiruMap = {};
    if (thiruIds.length) {
      let tmRows = await _inQuery(env, thiruIds,
        `SELECT tm.thirumozhi_id, tm.section_id, tm.pathu_id,
                tm.thirumozhi_name, tm.thirumozhi_heading,
                pm.pathu_name, pm.pathu_subunit_name
         FROM thirumozhi_master tm
         LEFT JOIN pathu_master pm ON tm.pathu_id = pm.pathu_id
         WHERE tm.thirumozhi_id IN (__IN__)`);
      if (script) {
        tmRows = await applyScript(env, script, 'thirumozhi_master', 'thirumozhi_name',
          tmRows, r => r.thirumozhi_id, 'thirumozhi_name');
        tmRows = await applyScript(env, script, 'thirumozhi_master', 'thirumozhi_heading',
          tmRows, r => r.thirumozhi_id, 'thirumozhi_heading');
        tmRows = await applyScript(env, script, 'pathu_master', 'pathu_name',
          tmRows, r => r.pathu_id, 'pathu_name');
        tmRows = await applyScript(env, script, 'pathu_master', 'pathu_subunit_name',
          tmRows, r => r.pathu_id, 'pathu_subunit_name');
      }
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
      let fmRows = await _inQuery(env, fixedIds,
        `SELECT fixed_id, name FROM fixed_text_master WHERE fixed_id IN (__IN__)`);
      let flRowsAll = await _inQuery(env, fixedIds,
        `SELECT fixed_id, line_no, line_text, sect FROM fixed_text_line_master
         WHERE fixed_id IN (__IN__) ORDER BY fixed_id, line_no`);
      if (script) {
        fmRows = await applyScript(env, script, 'fixed_text_master', 'name',
          fmRows, r => r.fixed_id, 'name');
        // fixed_text_line_master is keyed on the pair fixed_id|line_no
        flRowsAll = await applyScript(env, script, 'fixed_text_line_master', 'line_text',
          flRowsAll, r => `${r.fixed_id}|${r.line_no}`, 'line_text');
      }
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
      let vmRows = await _inQuery(env, vazhiIds,
        `SELECT v.vazhi_id, v.entity_id, a.canonical_name
         FROM vazhi_thirunamam_master v
         LEFT JOIN author_master a ON a.author_id = v.entity_id
         WHERE v.vazhi_id IN (__IN__)`);
      let vlRows = await _inQuery(env, vazhiIds,
        `SELECT vazhi_id, vazhi_group, line_no, line_text
         FROM vazhi_thirunamam_line_master WHERE vazhi_id IN (__IN__)
         ORDER BY vazhi_id, vazhi_group, line_no`);

      /* The ஸ்ரீ test below has to run on the RAW Tamil name, so the raw name is
         kept here before conversion; a converted name would never match the
         test and would get a Tamil ஸ்ரீ glued to the front of it. */
      const vazhiRawName = {};
      for (const vm of vmRows) vazhiRawName[vm.vazhi_id] = vm.canonical_name || "";
      let sriWord = "ஸ்ரீ";
      if (script) {
        vmRows = await applyScript(env, script, 'author_master', 'canonical_name',
          vmRows, r => r.entity_id, 'canonical_name');
        // composite key: vazhi_id|vazhi_group|line_no
        vlRows = await applyScript(env, script, 'vazhi_thirunamam_line_master', 'line_text',
          vlRows, r => `${r.vazhi_id}|${r.vazhi_group}|${r.line_no}`, 'line_text');
        const sriRow = await env.db.prepare(
          `SELECT text FROM text_script
           WHERE src_table='ui_text_master' AND src_col='text_tamil'
             AND src_key='common.sri' AND script=?`
        ).bind(script).first();
        if (sriRow && sriRow.text) sriWord = sriRow.text;
      }
      const vazhiLinesMap = {};
      for (const l of vlRows) {
        if (!vazhiLinesMap[l.vazhi_id]) vazhiLinesMap[l.vazhi_id] = {};
        if (!vazhiLinesMap[l.vazhi_id][l.vazhi_group])
          vazhiLinesMap[l.vazhi_id][l.vazhi_group] = [];
        vazhiLinesMap[l.vazhi_id][l.vazhi_group].push(l.line_text);
      }
      for (const vm of vmRows) {
        const rawName   = vm.canonical_name || "";
        const hasSri    = (vazhiRawName[vm.vazhi_id] || "").startsWith("ஸ்ரீ");
        const vazhiName = hasSri ? rawName : sriWord + " " + rawName;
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
      let mmRows = await _inQuery(env, madalIds,
        `SELECT madal_sattrumurai_id, title
         FROM madal_sattrumurai_master WHERE madal_sattrumurai_id IN (__IN__)`);
      let mlRows = await _inQuery(env, madalIds,
        `SELECT madal_sattrumurai_id, line_no, line_text, is_dual_recital
         FROM madal_sattrumurai_line_master
         WHERE madal_sattrumurai_id IN (__IN__)
         ORDER BY madal_sattrumurai_id, line_no`);
      if (script) {
        mmRows = await applyScript(env, script, 'madal_sattrumurai_master', 'title',
          mmRows, r => r.madal_sattrumurai_id, 'title');
        mlRows = await applyScript(env, script, 'madal_sattrumurai_line_master', 'line_text',
          mlRows, r => `${r.madal_sattrumurai_id}|${r.line_no}`, 'line_text');
      }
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
      const allCustomRes = await env.db.prepare(
        `SELECT custom_id, custom_key, tamil_name FROM custom_recital_entity ORDER BY custom_id`
      ).all();
      let allCustomRows = allCustomRes.results || [];
      if (script) {
        allCustomRows = await applyScript(env, script, 'custom_recital_entity', 'tamil_name',
          allCustomRows, r => r.custom_id, 'tamil_name');
      }

      for (const ce of allCustomRows) {
        if (!customSeqRows.find(r => r.entity_id === ce.custom_id)) continue;
        const sectionId = KOIL_SECTION_MAP[ce.custom_key];
        if (!sectionId) {
          customMap[ce.custom_id] = {
            custom_id: ce.custom_id, custom_key: ce.custom_key, tamil_name: ce.tamil_name,
            pasurams: [], display: { section:[], pathu:{}, thirumozhi:{}, pasuram:{} }
          };
          continue;
        }

        let sm = await env.db.prepare(
          `SELECT section_id, section_name, global_no_start, global_no_end
           FROM section_master WHERE section_id = ?`
        ).bind(sectionId).first();
        if (!sm) continue;

        const dispMap    = await buildDisplayMap(sectionId);
        const koilClose  = await env.db.prepare(
          `SELECT section_id, closing_text FROM section_closing_master WHERE section_id=?`
        ).bind(sectionId).first();
        let koilCloseText = koilClose?.closing_text || "";
        if (script) {
          sm = (await applyScript(env, script, 'section_master', 'section_name',
            [sm], r => r.section_id, 'section_name'))[0];
          if (koilClose) {
            koilCloseText = (await applyScript(env, script, 'section_closing_master', 'closing_text',
              [koilClose], r => r.section_id, 'closing_text'))[0].closing_text || "";
          }
        }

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
            closing_text: koilCloseText,
            display: dispMap, pasurams: []
          };
          continue;
        }
        let koilRows = await _inQuery(env, koilPathuArr,
          `SELECT p.global_no, p.local_pasuram_no, p.section_id,
                  p.pathu_id, p.thirumozhi_id, p.double_recital, p.has_audio,
                  pm.pathu_name, pm.pathu_subunit_name,
                  pm.thirumozhi_heading AS pathu_thirumozhi_heading,
                  tm.thirumozhi_heading AS tm_thirumozhi_heading,
                  tm.thirumozhi_name
           FROM pasuram_master p
           LEFT JOIN pathu_master pm ON p.pathu_id = pm.pathu_id
           LEFT JOIN thirumozhi_master tm ON p.thirumozhi_id = tm.thirumozhi_id
           WHERE p.pathu_id IN (__IN__) ORDER BY p.global_no`);

        const secPasuramIds = koilRows.map(r => r.global_no);
        let secLinesRows  = await _inQuery(env, secPasuramIds,
          `SELECT id AS line_id, global_no, line_no, line_text, recital_group
           FROM pasuram_line_master WHERE global_no IN (__IN__)
           ORDER BY global_no, line_no`);

        if (script) {
          secLinesRows = await applyScript(env, script, 'pasuram_line_master', 'line_text',
            secLinesRows, r => r.line_id, 'line_text');
          koilRows = await applyScript(env, script, 'pathu_master', 'pathu_name',
            koilRows, r => r.pathu_id, 'pathu_name');
          koilRows = await applyScript(env, script, 'pathu_master', 'pathu_subunit_name',
            koilRows, r => r.pathu_id, 'pathu_subunit_name');
          koilRows = await applyScript(env, script, 'pathu_master', 'thirumozhi_heading',
            koilRows, r => r.pathu_id, 'pathu_thirumozhi_heading');
          koilRows = await applyScript(env, script, 'thirumozhi_master', 'thirumozhi_heading',
            koilRows, r => r.thirumozhi_id, 'tm_thirumozhi_heading');
          koilRows = await applyScript(env, script, 'thirumozhi_master', 'thirumozhi_name',
            koilRows, r => r.thirumozhi_id, 'thirumozhi_name');
        }

        const secLinesMap = {};
        for (const l of secLinesRows) {
          if (!secLinesMap[l.global_no]) secLinesMap[l.global_no] = [];
          secLinesMap[l.global_no].push({ text: l.line_text, group: l.recital_group });
        }

        customMap[ce.custom_id] = {
          custom_id:    ce.custom_id, custom_key: ce.custom_key, tamil_name: ce.tamil_name,
          display_name: sm.section_name,
          closing_text: koilCloseText,
          display:      dispMap,
          pasurams: koilRows.map(p => ({
            global_no:          p.global_no, local_no: p.local_pasuram_no,
            section_id:         p.section_id, pathu_id: p.pathu_id,
            thirumozhi_id:      p.thirumozhi_id, double_recital: p.double_recital,
            pathu_name:         p.pathu_name         || "",
            pathu_subunit_name: p.pathu_subunit_name || "",
            thirumozhi_heading: (p.pathu_thirumozhi_heading ?? p.tm_thirumozhi_heading) || "",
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
  const script     = url.searchParams.get("script");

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

  if (script) {
    results = await applyScript(env, script, 'sattrumurai_master', 'tamil_name',
      results, r => r.sattrumurai_id, 'tamil_name');
  }

  return json({ success: true, data: results });
}

// =============================================================
//  GET /api/sattrumurai/1  (or /2, /3 ...)
// =============================================================
export async function handleSattrumurai(id, env, sect = "T", script = null) {

  if (!id || isNaN(Number(id))) return err("Invalid sattrumurai_id");

  // ── 1. Master row ─────────────────────────────────────────
  let master = await env.db.prepare(`
    SELECT sattrumurai_id, name, tamil_name, thousand_id
    FROM   sattrumurai_master
    WHERE  sattrumurai_id = ?
  `).bind(id).first();

  if (!master) return err("Sattrumurai not found", 404);

  if (script) {
    master = (await applyScript(env, script, 'sattrumurai_master', 'tamil_name',
      [master], r => r.sattrumurai_id, 'tamil_name'))[0];
  }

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
      let { results: kLines } = await env.db.prepare(`
        SELECT id, line_no, line_text, dual_recital
        FROM   thiruvezhukootrarikkai_master
        WHERE  section_id = 21
        ORDER  BY line_no ASC
      `).all();

      if (script) {
        kLines = await applyScript(env, script, 'thiruvezhukootrarikkai_master', 'line_text',
          kLines, r => r.id, 'line_text');
      }

      pasuramMap[gno] = {
        global_no:  pm.global_no,
        section_id: pm.section_id,
        lines: kLines.map(l => ({ text: l.line_text, group: 1 })),
      };
      continue;
    }

    // Section 22: சிறியதிருமடல் (madal_id=1)
    if (pm.section_id === 22) {
      let { results: mLines } = await env.db.prepare(`
        SELECT id, couplet_no, line_1, line_2, line_3, line_4,
               line_5, line_6, line_7, line_8
        FROM   madal_unit_master
        WHERE  madal_id = 1
        ORDER  BY couplet_no ASC
      `).all();

      if (script) {
        for (const col of ["line_1","line_2","line_3","line_4","line_5","line_6","line_7","line_8"]) {
          if (!mLines.some(r => r[col])) continue;
          mLines = await applyScript(env, script, 'madal_unit_master', col, mLines, r => r.id, col);
        }
      }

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
      let { results: mLines } = await env.db.prepare(`
        SELECT id, couplet_no, line_1, line_2, line_3, line_4,
               line_5, line_6, line_7, line_8
        FROM   madal_unit_master
        WHERE  madal_id = 2
        ORDER  BY couplet_no ASC
      `).all();

      if (script) {
        for (const col of ["line_1","line_2","line_3","line_4","line_5","line_6","line_7","line_8"]) {
          if (!mLines.some(r => r[col])) continue;
          mLines = await applyScript(env, script, 'madal_unit_master', col, mLines, r => r.id, col);
        }
      }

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
    let { results: rows } = await env.db.prepare(`
      SELECT id AS line_id, line_no, line_text, recital_group
      FROM   pasuram_line_master
      WHERE  global_no = ?
      ORDER  BY line_no ASC
    `).bind(gno).all();

    if (script) {
      rows = await applyScript(env, script, 'pasuram_line_master', 'line_text',
        rows, r => r.line_id, 'line_text');
    }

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
    let fm = await env.db.prepare(`
      SELECT fixed_id, name
      FROM   fixed_text_master
      WHERE  fixed_id = ?
    `).bind(fid).first();

    if (!fm) continue;

    let { results: fLines } = await env.db.prepare(`
      SELECT line_no, line_text
      FROM   fixed_text_line_master
      WHERE  fixed_id = ?
      ORDER  BY line_no ASC
    `).bind(fid).all();

    if (script) {
      fm = (await applyScript(env, script, 'fixed_text_master', 'name',
        [fm], r => r.fixed_id, 'name'))[0];
      // fixed_text_line_master is keyed on the pair fixed_id|line_no
      fLines = await applyScript(env, script, 'fixed_text_line_master', 'line_text',
        fLines, r => `${fid}|${r.line_no}`, 'line_text');
    }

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

    const rawName = author?.canonical_name || "";

    /* The ஸ்ரீ test has to run on the RAW Tamil name. Testing the converted
       name would never match, and a Telugu name would get a Tamil ஸ்ரீ glued
       to the front of it. So: decide here, convert the name separately, and
       prefix with the converted ஸ்ரீ (ui_text_master key common.sri). */
    let displayName = rawName;
    let sriPrefix   = rawName.startsWith("ஸ்ரீ") ? "" : "ஸ்ரீ ";

    if (script) {
      displayName = (await applyScript(env, script, 'author_master', 'canonical_name',
        [{ author_id: vm.entity_id, canonical_name: rawName }],
        r => r.author_id, 'canonical_name'))[0].canonical_name;

      if (sriPrefix) {
        const sri = await env.db.prepare(
          `SELECT text FROM text_script
           WHERE src_table='ui_text_master' AND src_col='text_tamil'
             AND src_key='common.sri' AND script=?`
        ).bind(script).first();
        sriPrefix = ((sri && sri.text) ? sri.text : "ஸ்ரீ") + " ";
      }
    }

    const vazhiName = sriPrefix + displayName;

    let { results: vLines } = await env.db.prepare(`
      SELECT vazhi_group, line_no, line_text
      FROM   vazhi_thirunamam_line_master
      WHERE  vazhi_id = ?
      ORDER  BY vazhi_group ASC, line_no ASC
    `).bind(vid).all();

    if (!vLines.length) continue;

    if (script) {
      // composite key: vazhi_id|vazhi_group|line_no
      vLines = await applyScript(env, script, 'vazhi_thirunamam_line_master', 'line_text',
        vLines, r => `${vid}|${r.vazhi_group}|${r.line_no}`, 'line_text');
    }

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
  const script = url.searchParams.get("script");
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

    let seqRows = res.results || [];
    if (script) {
      seqRows = await applyScript(env, script, 'nithyanusandhanam_sequence', 'display_label',
        seqRows, r => r.id, 'display_label');
    }
    return new Response(JSON.stringify(seqRows), { headers });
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

    let fixedLines = lines.results || [];
    if (script) {
      // fixed_text_line_master is keyed on the pair fixed_id|line_no
      fixedLines = await applyScript(env, script, 'fixed_text_line_master', 'line_text',
        fixedLines, r => `${id}|${r.line_no}`, 'line_text');
    }
    return new Response(JSON.stringify({ lines: fixedLines }), { headers });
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

    let masterRows = masters.results || [];
    if (script) {
      // `name` is author_master.canonical_name, keyed by author_id (= entity_id)
      masterRows = await applyScript(env, script, 'author_master', 'canonical_name',
        masterRows, r => r.entity_id, 'name');
      // composite key: vazhi_id|vazhi_group|line_no
      for (const vid of Object.keys(lineMap)) {
        lineMap[vid] = await applyScript(env, script, 'vazhi_thirunamam_line_master', 'line_text',
          lineMap[vid], r => `${r.vazhi_id}|${r.vazhi_group}|${r.line_no}`, 'line_text');
      }
    }

    const result = masterRows.map(m => ({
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

/* Divyadesam name + deity name conversion. Shared by every sub-endpoint
   that returns desam rows. No-op without ?script=, so the Tamil response
   stays byte-identical. */
async function ddApplyDesamFields(env, script, rows) {
  if (!script || !rows || !rows.length) return rows;
  let out = await applyScript(env, script, 'divyadesam_master', 'canonical_name',
                              rows, r => r.divyadesam_id, 'canonical_name');
  out = await applyScript(env, script, 'divyadesam_deity_master', 'perumal_name',
                          out, r => r.divyadesam_id, 'perumal_name');
  out = await applyScript(env, script, 'divyadesam_deity_master', 'thayar_name',
                          out, r => r.divyadesam_id, 'thayar_name');
  return out;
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
  const script = url.searchParams.get("script");
  try {
    if (sub === "list")       return await ddList(env, script);
    if (sub === "debug-map")  {
      const did = url.searchParams.get("desam_id");
      const r = await env.db.prepare(
        `SELECT global_no FROM pasuram_divyadesam_map WHERE divyadesam_id = ? ORDER BY global_no`
      ).bind(did).all();
      const gnos = r.results.map(x => Number(x.global_no));
      return ddJson({ total: gnos.length, has2673: gnos.includes(2673), has2674: gnos.includes(2674), sample_last5: gnos.slice(-5) });
    }
    if (sub === "by-desam")   return await ddByDesam(url, env);
    if (sub === "by-desam-full") return await ddByDesamFull(url, env, script);
    if (sub === "by-azhwar-full") return await ddByAzhwarFull(url, env, script);
    if (sub === "by-azhwar")  return await ddByAzhwar(url, env);
    if (sub === "by-region")  return await ddByFilter("traditional_region", url.searchParams.get("region"), env, script);
    if (sub === "by-state")   return await ddByFilter("state", url.searchParams.get("state"), env, script);
    if (sub === "by-district") return await ddByFilter("district", url.searchParams.get("district"), env, script);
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
async function ddList(env, script) {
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
  const listOut = dm.results.map(d => {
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
  });
  return ddJson(await ddApplyDesamFields(env, script, listOut));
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
async function ddByFilter(field, value, env, script) {
  const res = await env.db.prepare(
    `SELECT dm.divyadesam_id, dm.canonical_name, dm.traditional_region,
            dm.state, dm.district, dd.perumal_name, dd.thayar_name
     FROM divyadesam_master dm
     LEFT JOIN divyadesam_deity_master dd USING(divyadesam_id)
     WHERE dm.${field} = ? ORDER BY dm.divyadesam_id`
  ).bind(value).all();
  return ddJson(await ddApplyDesamFields(env, script, res.results));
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
// Split in two so a ?script= pass can run over the FLAT rows once, for the
// whole desam, instead of once per 50-pasuram chunk.
async function ddFetchPasuramRows(env, globalNos) {
  if (!globalNos.length) return [];
  const ph = globalNos.map(() => "?").join(",");
  const res = await env.db.prepare(
    `SELECT p.global_no, p.local_pasuram_no, p.section_id, p.pathu_id,
            p.thirumozhi_id, p.double_recital, p.has_audio,
            s.section_name,
            pm.pathu_name, pm.pathu_subunit_name,
            pm.thirumozhi_heading AS pathu_thiru_heading,
            tm.thirumozhi_name, tm.thirumozhi_heading,
            l.id AS line_id, l.line_no, l.line_text, l.recital_group
     FROM pasuram_master p
     LEFT JOIN section_master s    ON p.section_id    = s.section_id
     LEFT JOIN pathu_master pm     ON p.pathu_id      = pm.pathu_id
     LEFT JOIN thirumozhi_master tm ON p.thirumozhi_id = tm.thirumozhi_id
     JOIN pasuram_line_master l    ON p.global_no     = l.global_no
     WHERE p.global_no IN (${ph})
     ORDER BY p.global_no, l.line_no`
  ).bind(...globalNos).all();
  return res.results || [];
}

function ddGroupPasuramRows(rows, globalNos) {
  const grouped = {};
  for (const row of rows) {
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

async function ddFetchPasurams(env, globalNos) {
  return ddGroupPasuramRows(await ddFetchPasuramRows(env, globalNos), globalNos);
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
async function ddFetchPasuramsBatched(env, globalNos, script) {
  if (!globalNos.length) return [];
  const CHUNK = 50;
  let rows = [];
  for (let i = 0; i < globalNos.length; i += CHUNK) {
    rows.push(...await ddFetchPasuramRows(env, globalNos.slice(i, i + CHUNK)));
  }
  if (script) {
    rows = await applyScript(env, script, 'pasuram_line_master', 'line_text',       rows, r => r.line_id,       'line_text');
    rows = await applyScript(env, script, 'section_master',      'section_name',    rows, r => r.section_id,    'section_name');
    rows = await applyScript(env, script, 'pathu_master',        'pathu_name',      rows, r => r.pathu_id,      'pathu_name');
    rows = await applyScript(env, script, 'pathu_master', 'pathu_subunit_name',     rows, r => r.pathu_id,      'pathu_subunit_name');
    rows = await applyScript(env, script, 'pathu_master', 'thirumozhi_heading',     rows, r => r.pathu_id,      'pathu_thiru_heading');
    rows = await applyScript(env, script, 'thirumozhi_master', 'thirumozhi_name',   rows, r => r.thirumozhi_id, 'thirumozhi_name');
    rows = await applyScript(env, script, 'thirumozhi_master', 'thirumozhi_heading', rows, r => r.thirumozhi_id, 'thirumozhi_heading');
  }
  const all = ddGroupPasuramRows(rows, globalNos);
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
async function ddByDesamFull(url, env, script) {
  const desam_id = url.searchParams.get("desam_id");

  // 1. Desam info
  let desam = await env.db.prepare(
    `SELECT dm.*, dd.perumal_name, dd.thayar_name
     FROM divyadesam_master dm
     LEFT JOIN divyadesam_deity_master dd USING(divyadesam_id)
     WHERE dm.divyadesam_id = ?`
  ).bind(desam_id).first();
  if (script && desam) desam = (await ddApplyDesamFields(env, script, [desam]))[0];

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

  const normalPasurams = await ddFetchPasuramsBatched(env, normalGnos, script);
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
      `SELECT tm.thaniyan_id, tm.canonical_name, tl.line_id, tl.line_no, tl.line_text,
              tl.line_role, tl.line_group, tl.prosody_id
       FROM thaniyan_master tm
       JOIN thaniyan_line_master tl ON tl.thaniyan_ref = ?
       WHERE tm.section_id = ? ORDER BY tm.thaniyan_id, tl.line_no`
    ).bind("section_" + sid, sid).all();
    const prosodyRes = await env.db.prepare(
      `SELECT prosody_id, canonical_name_tamil FROM prosody_master`
    ).all();
    let thnRows = globalRes.results || [];
    let prsRows = prosodyRes.results || [];
    if (script) {
      thnRows = await applyScript(env, script, 'thaniyan_master', 'canonical_name', thnRows, r => r.thaniyan_id, 'canonical_name');
      thnRows = await applyScript(env, script, 'thaniyan_line_master', 'line_text', thnRows, r => r.line_id, 'line_text');
      prsRows = await applyScript(env, script, 'prosody_master', 'canonical_name_tamil', prsRows, r => r.prosody_id, 'canonical_name_tamil');
    }
    const prosodyMap = {};
    for (const r of prsRows) prosodyMap[String(r.prosody_id)] = r.canonical_name_tamil;
    const grouped = {};
    for (const r of thnRows) {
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
      `SELECT id, entity_type, entity_id, meta_key, meta_value, sequence_no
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

    let dispRows    = dispRes.results || [];
    let prsMaster   = prosodyMaster.results || [];
    let closingRows = closing.results || [];
    if (script) {
      dispRows    = await applyScript(env, script, 'entity_master', 'meta_value', dispRows, r => r.id, 'meta_value');
      prsMaster   = await applyScript(env, script, 'prosody_master', 'canonical_name_tamil', prsMaster, r => r.prosody_id, 'canonical_name_tamil');
      // section_closing_master is keyed by section_id; the row itself does not
      // carry it here, so the section id in scope is the key.
      closingRows = await applyScript(env, script, 'section_closing_master', 'closing_text', closingRows, () => sid, 'closing_text');
    }

    const dm = { section:[], pathu:{}, thirumozhi:{}, pasuram:{},
                 prosodyScope: prosodyScope.results,
                 prosodyMaster: prsMaster,
                 sectionClosing: closingRows };

    const thiruRes = await env.db.prepare(
      `SELECT thirumozhi_id, pathu_id FROM thirumozhi_master WHERE section_id=?`
    ).bind(sid).all();
    const t2p = {};
    for (const r of thiruRes.results) if (r.pathu_id) t2p[String(r.thirumozhi_id)] = String(r.pathu_id);

    for (const row of dispRows) {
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
async function ddByAzhwarFull(url, env, script) {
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
      `SELECT tm.thaniyan_id, tm.canonical_name, tl.line_id, tl.line_no, tl.line_text,
              tl.line_role, tl.line_group, tl.prosody_id
       FROM thaniyan_master tm
       JOIN thaniyan_line_master tl ON tl.thaniyan_ref = ?
       WHERE tm.section_id = ? ORDER BY tm.thaniyan_id, tl.line_no`
    ).bind("section_" + sid, sid).all();
    const pm = await env.db.prepare(`SELECT prosody_id, canonical_name_tamil FROM prosody_master`).all();
    let thnRows = r.results || [];
    let prsRows = pm.results || [];
    if (script) {
      thnRows = await applyScript(env, script, 'thaniyan_master', 'canonical_name', thnRows, x => x.thaniyan_id, 'canonical_name');
      thnRows = await applyScript(env, script, 'thaniyan_line_master', 'line_text', thnRows, x => x.line_id, 'line_text');
      prsRows = await applyScript(env, script, 'prosody_master', 'canonical_name_tamil', prsRows, x => x.prosody_id, 'canonical_name_tamil');
    }
    const prosodyMap = {};
    for (const p of prsRows) prosodyMap[String(p.prosody_id)] = p.canonical_name_tamil;
    const grouped = {};
    for (const row of thnRows) {
      if (!grouped[row.thaniyan_id]) grouped[row.thaniyan_id] = { title: row.canonical_name, lines:[], type:"section" };
      grouped[row.thaniyan_id].lines.push({ line_no:row.line_no, line_text:row.line_text, line_role:row.line_role, line_group:row.line_group, prosody_id:row.prosody_id });
    }
    thaniyanMap[sid] = { thaniyan: Object.values(grouped), prosodyMap };
  }));

  // Fetch pasurams per desam
  const desams = [];
  for (const divyadesam_id of allDesamIds) {
    let desam = await env.db.prepare(
      `SELECT dm.*, dd.perumal_name, dd.thayar_name
       FROM divyadesam_master dm
       LEFT JOIN divyadesam_deity_master dd USING(divyadesam_id)
       WHERE dm.divyadesam_id = ?`
    ).bind(divyadesam_id).first();
    if (script && desam) desam = (await ddApplyDesamFields(env, script, [desam]))[0];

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
    const normalPas  = await ddFetchPasuramsBatched(env, normalGnos, script);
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
    const url    = new URL(request.url);
    const scope  = url.searchParams.get('scope') || 'full';
    const part   = parseInt(url.searchParams.get('part') || '0');
    const script = url.searchParams.get('script');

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

    /* The thousand name is a worker-side constant, so it has no content row of
       its own. On the script path take the converted name from the tables that
       do hold it: thousands_master for one thousand, ui_text_master's
       common.naalayiram for the whole 4000. */
    if (script) {
      if (scope === '1000' && THOUSANDS[part]) {
        const tn = await applyScript(env, script, 'thousands_master', 'canonical_name',
          [{ thousand_id: part, canonical_name: thousandName }],
          r => r.thousand_id, 'canonical_name');
        thousandName = tn[0].canonical_name;
      } else {
        const ut = await env.db.prepare(
          `SELECT text FROM text_script
           WHERE src_table='ui_text_master' AND src_col='text_tamil'
             AND src_key='common.naalayiram' AND script=?`
        ).bind(script).first();
        if (ut && ut.text) thousandName = ut.text;
      }
    }

    const sql = `
      SELECT
        m.id AS mp_id, m.global_no, m.line_1, m.line_2,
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

    let { results } = await env.db.prepare(sql).all();

    /* ── SCRIPT PASS ── run before the Pallandu merge, so the merged row
       copies already-converted text. No-op without ?script=. */
    if (script) {
      results = await applyScript(env, script, 'munnadi_pinnadi_master', 'line_1', results, r => r.mp_id,         'line_1');
      results = await applyScript(env, script, 'munnadi_pinnadi_master', 'line_2', results, r => r.mp_id,         'line_2');
      results = await applyScript(env, script, 'pathu_master', 'pathu_name',         results, r => r.pathu_id,      'pathu_name');
      results = await applyScript(env, script, 'pathu_master', 'pathu_subunit_name', results, r => r.pathu_id,      'pathu_subunit_name');
      results = await applyScript(env, script, 'pathu_master', 'thirumozhi_heading', results, r => r.pathu_id,      'thirumozhi_heading');
      results = await applyScript(env, script, 'thirumozhi_master', 'thirumozhi_name',    results, r => r.thirumozhi_id, 'thirumozhi_name');
      results = await applyScript(env, script, 'thirumozhi_master', 'thirumozhi_heading', results, r => r.thirumozhi_id, 'tm_heading');
    }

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
    const sectionNameById    = {};   // converted section names (script path only)
    const sectionClosingById = {};   // converted closing lines (script path only)
    if (sectionIds.length > 0) {
      const { results: smR } = await env.db.prepare(
        `SELECT section_id, section_name, thaniyan_display_mode FROM section_master WHERE section_id IN (${sectionIds.join(',')})`
      ).all();
      for (const s of smR) sectionDisplayMode[s.section_id] = s.thaniyan_display_mode;

      if (script) {
        const named = await applyScript(env, script, 'section_master', 'section_name',
          smR, r => r.section_id, 'section_name');
        for (const s of named) sectionNameById[s.section_id] = s.section_name;

        /* The renderer keeps its own Tamil closing lines. Sending the converted
           one lets it use that instead, without touching the Tamil path. */
        const { results: scR } = await env.db.prepare(
          `SELECT section_id, closing_text FROM section_closing_master WHERE section_id IN (${sectionIds.join(',')})`
        ).all();
        const closed = await applyScript(env, script, 'section_closing_master', 'closing_text',
          scR, r => r.section_id, 'closing_text');
        for (const s of closed) sectionClosingById[s.section_id] = s.closing_text;
      }
    }

    // ── Thaniyans — thaniyan_ref stores "section_1", "section_2" etc ──
const thaniyans = {};
if (sectionIds.length > 0) {
  const sectionRefs = sectionIds.map(id => `'section_${id}'`).join(',');
  let { results: tlR } = await env.db.prepare(
     `SELECT l.line_id, l.thaniyan_ref, l.line_no, l.line_text, l.line_role, l.line_group,
             t.thaniyan_id, t.canonical_name
     FROM thaniyan_line_master l
     JOIN thaniyan_master t ON t.section_id = CAST(REPLACE(l.thaniyan_ref,'section_','') AS INTEGER)
     WHERE l.thaniyan_ref IN (${sectionRefs})
     ORDER BY l.thaniyan_ref, l.line_no`
  ).all();

  if (script) {
    tlR = await applyScript(env, script, 'thaniyan_line_master', 'line_text', tlR, r => r.line_id,     'line_text');
    tlR = await applyScript(env, script, 'thaniyan_master', 'canonical_name', tlR, r => r.thaniyan_id, 'canonical_name');
  }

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
          section_name:          (script && sectionNameById[sid]) || SECTION_META[sid]?.name || '',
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
      // closing_text is added ONLY on the script path, so the Tamil response
      // stays byte-identical and the renderer keeps its own Tamil closings.
      const extra  = (script && sectionClosingById[sid])
        ? { closing_text: sectionClosingById[sid] } : {};
      sections.push({ ...sec, groups, ...extra });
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
    if (!["ta", "deva", "te", "kn", "ml", "bn", "gu", "iast"].includes(sc)) sc = "ta";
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
//  PASURAM NOTES  (pasuram_note) in the reader's script
//  GET /api/pasuram-notes?script=te  -> { notes: [ { g, n, k, t, raw? } ] }
//  t is the note in that script (text_script: src_table 'pasuram_note',
//  src_key "global_no|note_no", src_col 'note_text'). A note with no row yet,
//  or one edited since it was converted (src_hash differs from the hash of the
//  Tamil), is sent in Tamil with raw: 1, and js/pasuramNotes.js shows it
//  letter by letter in the reader's script until transliterate_db.py runs.
//  Read-only. Before the table exists it returns an empty list.
// =============================================================
async function handlePasuramNotes(request, env) {
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "public, max-age=300"
  };
  const url = new URL(request.url);
  let sc = (url.searchParams.get("script") || "").toLowerCase();
  if (sc === "hi") sc = "deva";
  try {
    const r = await env.db.prepare(`
      SELECT global_no AS g, note_no AS n, note_kind AS k, note_text AS t
      FROM pasuram_note
      ORDER BY global_no, note_no
    `).all();
    const notes = r.results || [];
    if (sc && sc !== "ta" && notes.length) {
      const ts = await env.db.prepare(`
        SELECT src_key, text, src_hash
        FROM text_script
        WHERE src_table = 'pasuram_note' AND src_col = 'note_text' AND script = ?
      `).bind(sc).all();
      const conv = new Map((ts.results || []).map(x => [x.src_key, x]));
      for (const x of notes) {
        const row = conv.get(x.g + "|" + x.n);
        if (row && row.src_hash === await nmHash(String(x.t ?? "").trim())) x.t = row.text;
        else x.raw = 1;
      }
    }
    return new Response(JSON.stringify({ notes }), { headers });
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

/* =====================================================================
   SUGGEST — predictive search for arulicheyal.org
   ---------------------------------------------------------------------
   PASTE THIS INTO  worker-i18n.js  (the i18n DUPLICATE worker only).
   NEVER add it to the production worker.

   Then add ONE line to the router, next to the other /api/ routes:

       if (path === "/api/suggest") return handleSuggest(request, env);

   Endpoint:
       GET /api/suggest?q=<what the user typed>&script=ta|te|kn|ml|deva|iast|gu|bn&limit=8

   Reads only:  search_sugg_names, search_sugg_lines,
                search_entity, pasuram_line_master, text_script
   Writes:      nothing
   ===================================================================== */

const SUGG_SCRIPTS = ["ta", "te", "kn", "ml", "deva", "iast", "gu", "bn"];
const SUGG_POOL    = 150;   // candidate rows pulled from FTS before ranking

/* ---------- small helpers ---------- */

function suggCorsHeaders() {
  return {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "public, max-age=60"
  };
}

function suggJson(data) {
  return new Response(JSON.stringify(data), { status: 200, headers: suggCorsHeaders() });
}

/* Remove every combining mark: Tamil/Telugu/Kannada/Malayalam/Devanagari
   vowel signs and viramas, and Latin diacritics after NFD decomposition.
   This mirrors exactly what the FTS5 unicode61 tokenizer does to the
   indexed text, so comparisons line up. */
function suggStripMarks(s) {
  try { return String(s == null ? "" : s).normalize("NFD").replace(/\p{M}/gu, ""); }
  catch (e) { return String(s == null ? "" : s); }
}

/* True when nothing Indic was typed — i.e. the reader is on a Latin
   keyboard. The range covers Devanagari through Malayalam, which is
   every script this site renders. */
function suggIsLatin(s) {
  return !/[\u0900-\u0DFF]/.test(String(s || ""));
}

/* Fold everyday Tamil romanisation into the shape the IAST rows hold
   after diacritics are stripped:
       thiruppavai -> tiruppavai
       nammazhwar  -> nammalvar
       divyadesam  -> tivyatecam
   Doubled consonants are deliberately NOT collapsed, because the IAST
   rows keep them (tiruppavai, not tirupavai). */
function suggRomanFold(s) {
  let t = suggStripMarks(s).toLowerCase();
  t = t.replace(/[^a-z0-9\s]+/g, " ");
  t = t.replace(/zh/g, "l");
  t = t.replace(/ch/g, "c").replace(/sh/g, "s");
  t = t.replace(/th/g, "t").replace(/dh/g, "t").replace(/ph/g, "p")
       .replace(/bh/g, "p").replace(/kh/g, "k").replace(/gh/g, "k");
  t = t.replace(/d/g, "t").replace(/g/g, "k").replace(/b/g, "p")
       .replace(/j/g, "c").replace(/w/g, "v").replace(/f/g, "p")
       .replace(/z/g, "c").replace(/q/g, "k").replace(/x/g, "k");
  t = t.replace(/ee/g, "i").replace(/oo/g, "u").replace(/aa/g, "a");
  return t.replace(/\s+/g, " ").trim();
}

/* Split into at most 6 words and strip characters FTS5 treats as syntax. */
function suggWords(q) {
  return String(q || "")
    .replace(/["'()*:^\-]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6);
}

/* Build the MATCH expression: script token AND each word, last one a prefix. */
function suggMatchExpr(scriptToken, words) {
  const parts = words.map(function (w, i) {
    return '"' + w + '"' + (i === words.length - 1 ? "*" : "");
  });
  return '"' + scriptToken + '" AND ' + parts.join(" AND ");
}

function suggEscapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/* Rank a candidate against what was actually typed.

   FTS5 strips the vowel signs, so it cannot tell a correctly spelled
   match from a near miss — that judgement happens here, against the
   real text with all its marks intact.

     starts with, exactly ...................... 100
     word inside starts with, exactly ...........  80
     appears anywhere, exactly ..................  55
     starts with, ignoring vowel signs ..........  40
     word inside starts with, ignoring signs ....  30
     appears anywhere, ignoring signs ...........  15

   Canonical names outrank aliases; shorter text edges out longer,
   so "திருப்பாவை" sits above a line that happens to contain it. */
function suggScore(rowText, cmp, kind) {
  const t = String(rowText || "");

  // The row has to be reduced the same way the query was, or the tiers
  // cannot tell good spelling from bad.
  //   Indic typing : exact keeps the vowel signs, loose drops them
  //   Roman typing : exact drops the IAST diacritics, loose also folds
  //                  th/dh/zh/g/b and friends
  const tExact = cmp.latin ? suggStripMarks(t).toLowerCase() : t.toLowerCase();
  const tLoose = cmp.latin ? suggRomanFold(t) : suggStripMarks(t).toLowerCase();

  const qe = cmp.exact;
  const ql = cmp.loose;

  let s = -1;
  if      (qe && tExact.startsWith(qe))                                 s = 100;
  else if (qe && new RegExp("(^|\\s)" + suggEscapeRe(qe)).test(tExact)) s = 80;
  else if (qe && tExact.indexOf(qe) !== -1)                             s = 55;
  else if (ql && tLoose.startsWith(ql))                                 s = 40;
  else if (ql && new RegExp("(^|\\s)" + suggEscapeRe(ql)).test(tLoose)) s = 30;
  else if (ql && tLoose.indexOf(ql) !== -1)                             s = 15;

  // A single typed word that appears nowhere in this row is FTS noise from
  // the stripped-mark index — drop it. Multi-word queries are left alone,
  // because FTS matches their words anywhere in the text while the check
  // above looks for the phrase, so a real hit can legitimately score zero.
  if (s < 0) return cmp.single ? -1 : 0;

  if      (kind === "name")  s += 12;
  else if (kind === "alias") s += 6;

  s -= Math.min(10, t.length * 0.05);
  return s;
}

/* ---------- main handler ---------- */

async function handleSuggest(request, env) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: suggCorsHeaders() });
  }

  const url  = new URL(request.url);
  const qRaw = (url.searchParams.get("q") || "").trim();

  let script = (url.searchParams.get("script") || "").trim().toLowerCase();
  if (SUGG_SCRIPTS.indexOf(script) === -1) script = "ta";

  let limit = parseInt(url.searchParams.get("limit") || "8", 10);
  if (!isFinite(limit) || limit < 1) limit = 8;
  if (limit > 20) limit = 20;

  const qBare = suggStripMarks(qRaw).toLowerCase().replace(/\s+/g, " ").trim();

  // Stripping the vowel signs collapses short queries onto a huge part of
  // the corpus, so nothing is returned below three base letters.
  if (qBare.replace(/\s/g, "").length < 3) {
    return suggJson({ script: script, q: qRaw, results: [] });
  }

  const latin     = suggIsLatin(qRaw);
  const searchTok = latin ? "zziast" : "zz" + script;
  const words     = latin ? suggWords(suggRomanFold(qRaw)) : suggWords(qRaw);

  if (!words.length) {
    return suggJson({ script: script, q: qRaw, results: [] });
  }

  const matchExpr = suggMatchExpr(searchTok, words);
  const cmp = {
    latin: latin,
    single: words.length === 1,
    exact: latin ? suggStripMarks(qRaw).toLowerCase() : qRaw.toLowerCase(),
    loose: latin ? suggRomanFold(qRaw) : qBare
  };

  let picked = [];

  /* --- names and aliases first: small table, and this is what people
         usually mean when they type two or three letters --- */
  try {
    const r = await env.db.prepare(
      "SELECT txt, etype, eid, kind FROM search_sugg_names " +
      "WHERE search_sugg_names MATCH ? LIMIT " + SUGG_POOL
    ).bind(matchExpr).all();

    const rows = (r && r.results) || [];
    const best = new Map();

    // One entity can carry several aliases; keep only its strongest hit.
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const key = row.etype + "|" + row.eid;
      const sc  = suggScore(row.txt, cmp, row.kind);
      if (sc < 0) continue;
      const prev = best.get(key);
      if (!prev || sc > prev.score) {
        best.set(key, {
          kind:  "entity",
          etype: row.etype,
          eid:   row.eid,
          txt:   row.txt,
          via:   row.kind,
          score: sc
        });
      }
    }

    picked = Array.from(best.values());
    picked.sort(function (a, b) { return b.score - a.score; });
    picked = picked.slice(0, limit);
  } catch (e) {
    picked = [];
  }

  /* --- top up from pasuram lines only if names left room --- */
  if (picked.length < limit) {
    try {
      const r2 = await env.db.prepare(
        "SELECT txt, gno, lno FROM search_sugg_lines " +
        "WHERE search_sugg_lines MATCH ? LIMIT " + SUGG_POOL
      ).bind(matchExpr).all();

      const rows2 = ((r2 && r2.results) || []).map(function (row) {
        return {
          kind:  "line",
          gno:   row.gno,
          lno:   row.lno,
          txt:   row.txt,
          score: suggScore(row.txt, cmp, "line")
        };
      });

      const kept = rows2.filter(function (r) { return r.score >= 0; });
      kept.sort(function (a, b) { return b.score - a.score; });

      const seenLine = new Set();
      for (let i = 0; i < kept.length && picked.length < limit; i++) {
        const key = String(kept[i].txt);
        if (seenLine.has(key)) continue;
        seenLine.add(key);
        picked.push(kept[i]);
      }
    } catch (e) { /* lines are a bonus; names alone are still a valid answer */ }
  }

  /* --- typed in Roman but reading in another script: swap the labels --- */
  if (latin && script !== "iast") {
    try { await suggLocalise(env, script, picked, "txt"); } catch (e) {}
  }

  /* --- every result also carries its Tamil name, which is what the page
         hands to the existing voiceSearch resolver when it needs to work
         out where a tap should land --- */
  /* That name is a lookup key, so it keeps the stored canonical name even
     where the label shown is a friendlier Tamil alias (a region reads
     சோழநாடு, but the resolver knows it as chola_nadu_divyadesam). */
  if (script === "ta") {
    try { await suggLocalise(env, "ta", picked, "ta", true); } catch (e) {}
    for (let i = 0; i < picked.length; i++) if (!picked[i].ta) picked[i].ta = picked[i].txt;
  } else {
    try { await suggLocalise(env, "ta", picked, "ta", true); } catch (e) {}
  }

  /* Source text carries stray whitespace here and there, and two different
     entities can share an identical label once localised — a dropdown
     showing the same words twice just looks broken. Keep the stronger. */
  const finalSeen = new Set();
  const results = [];
  for (let i = 0; i < picked.length; i++) {
    const it = picked[i];
    delete it._done;
    it.txt = String(it.txt || "").replace(/\s+/g, " ").trim();
    it.ta  = String(it.ta  || "").replace(/\s+/g, " ").trim() || it.txt;
    if (!it.txt || finalSeen.has(it.txt)) continue;
    finalSeen.add(it.txt);
    results.push(it);
  }

  /* Slokas: their own list, after the pasurams. A missing index (before
     build_sugg_slokas.py has run) simply returns none. */
  let slokas = [];
  try { slokas = await suggSlokas(env, script, matchExpr, cmp, limit); } catch (e) { slokas = []; }

  return suggJson({ script: script, q: qRaw, results: results, slokas: slokas });
}

/* ---------- slokas (Sthothram) ----------
   A second, separate list beside the pasuram results, from the FTS table
   search_sugg_slokas (filled by build_sugg_slokas.py): every stotra title
   and every sloka line, in all eight scripts. The pasuram results above are
   built exactly as before; the page shows these after them, keeping
   "pasuram first".

   The indexed text has the voicing subscripts (₁₂₃₄) removed so a reader
   who types without them still matches; what is SHOWN is always read back
   from stotra_master / stotra_line_master in the reader's own script. */
const SUGG_SLOKA_COL = { ta: "ta", te: "te", kn: "kn", ml: "ml", deva: "deva", iast: "iast", gu: "gu", bn: "bn" };

async function suggSlokas(env, script, matchExpr, cmp, limit) {
  const col = SUGG_SLOKA_COL[script] || "ta";
  const r = await env.db.prepare(
    "SELECT txt, kind, sid, part, blk, lno FROM search_sugg_slokas " +
    "WHERE search_sugg_slokas MATCH ? LIMIT " + SUGG_POOL
  ).bind(matchExpr).all();

  const titles = new Map(), lines = [];
  for (const row of ((r && r.results) || [])) {
    const kind = row.kind === "title" ? "name" : row.kind === "alias" ? "alias" : "line";
    const sc = suggScore(row.txt, cmp, kind);
    if (sc < 0) continue;
    if (kind === "line") {
      lines.push({ kind: "sloka", sid: row.sid, part: row.part, blk: row.blk, lno: row.lno, score: sc, key: row.txt });
    } else {
      const prev = titles.get(row.sid);
      if (!prev || sc > prev.score) titles.set(row.sid, { kind: "stotra", sid: row.sid, score: sc });
    }
  }

  // Titles first (they are what a reader usually means), then lines; one row
  // per distinct line text, so a refrain does not fill the list.
  const tl = Array.from(titles.values()).sort((a, b) => b.score - a.score);
  lines.sort((a, b) => b.score - a.score);
  const seen = new Set(), out = tl.slice(0, limit);
  for (const l of lines) {
    if (out.length >= limit) break;
    if (seen.has(l.key)) continue;
    seen.add(l.key); out.push(l);
  }
  if (!out.length) return [];

  // Display text in the reader's script
  const sids = [...new Set(out.map(o => o.sid))];
  const tr = await env.db.prepare(
    "SELECT stotra_id AS sid, by_part AS bp, COALESCE(title_" + col + ", title_ta) AS t " +
    "FROM stotra_master WHERE stotra_id IN (" + sids.map(() => "?").join(",") + ")"
  ).bind(...sids).all();
  const tmap = new Map();
  for (const x of ((tr && tr.results) || [])) tmap.set(x.sid, x);

  const ls = out.filter(o => o.kind === "sloka");
  const lmap = new Map(), nmap = new Map();
  if (ls.length) {
    const cond = ls.map(() => "(stotra_id = ? AND part_no = ? AND block_no = ?)").join(" OR ");
    const binds = [];
    for (const l of ls) binds.push(l.sid, l.part, l.blk);
    const lr = await env.db.prepare(
      "SELECT stotra_id AS sid, part_no AS p, block_no AS b, line_no AS n, sloka_no AS sn, " +
      "       COALESCE(text_" + col + ", text_ta) AS t " +
      "FROM stotra_line_master WHERE " + cond
    ).bind(...binds).all();
    for (const x of ((lr && lr.results) || [])) {
      lmap.set(x.sid + "|" + x.p + "|" + x.b + "|" + x.n, x.t);
      if (x.sn != null && x.sn > 0) nmap.set(x.sid + "|" + x.p + "|" + x.b, x.sn);
    }
  }

  const res = [];
  for (const o of out) {
    const t = tmap.get(o.sid);
    const title = t ? String(t.t || "").replace(/\s+/g, " ").trim() : "";
    if (o.kind === "stotra") {
      if (!title) continue;
      res.push({ kind: "stotra", sid: o.sid, txt: title });
    } else {
      const txt = String(lmap.get(o.sid + "|" + o.part + "|" + o.blk + "|" + o.lno) || "").replace(/\s+/g, " ").trim();
      if (!txt) continue;
      res.push({ kind: "sloka", sid: o.sid, part: o.part, blk: o.blk, bp: t ? t.bp : 0,
                 sn: nmap.get(o.sid + "|" + o.part + "|" + o.blk) || null, txt: txt, title: title });
    }
  }
  return res;
}

/* Replace the IAST display text with the reader's own script.
   Tamil comes straight from the source tables (text_script holds only
   the five converted scripts, never Tamil). */
async function suggLocalise(env, script, items, field, asKey) {
  const ents  = items.filter(function (i) { return i.kind === "entity"; });
  const lines = items.filter(function (i) { return i.kind === "line"; });

  if (ents.length) {
    const cond  = ents.map(function () { return "(se.entity_type = ? AND se.entity_id = ?)"; }).join(" OR ");
    const binds = [];
    for (let i = 0; i < ents.length; i++) { binds.push(ents[i].etype, ents[i].eid); }

    /* A canonical name with no Tamil in it is an internal key (the regions
       are chola_nadu_divyadesam ...), not something to show a reader. For a
       label those are left to the alias fallback below, which finds a Tamil
       alias; asKey (the name handed to the resolver) keeps the key itself. */
    const tamilOnly = asKey ? "" : " AND se.canonical_name GLOB '*[\u0b80-\u0bff]*'";
    const sql = (script === "ta")
      ? "SELECT se.entity_type AS et, se.entity_id AS ei, se.canonical_name AS txt " +
        "FROM search_entity se WHERE (" + cond + ")" + tamilOnly
      : "SELECT se.entity_type AS et, se.entity_id AS ei, ts.text AS txt " +
        "FROM search_entity se " +
        "JOIN text_script ts ON ts.src_table = 'search_entity' " +
        " AND ts.src_col = 'canonical_name' " +
        " AND ts.src_key = CAST(se.rowid AS TEXT) AND ts.script = ? " +
        "WHERE " + cond;

    const args = (script === "ta") ? binds : [script].concat(binds);
    const r = await env.db.prepare(sql).bind(...args).all();

    const map = new Map();
    const rows = (r && r.results) || [];
    for (let i = 0; i < rows.length; i++) map.set(rows[i].et + "|" + rows[i].ei, rows[i].txt);
    for (let i = 0; i < ents.length; i++) {
      const t = map.get(ents[i].etype + "|" + ents[i].eid);
      if (t) { ents[i][field] = t; ents[i]._done = true; }
    }

    /* Some entity types (pasuram, for one) live only in search_alias and
       have no canonical row in search_entity, so nothing was found above.
       Fall back to that entity's first alias in the reader's script. */
    const left = ents.filter(function (e) { return !e._done; });
    for (let i = 0; i < ents.length; i++) delete ents[i]._done;
    if (left.length) {
      const cond2  = left.map(function () { return "(sa.entity_type = ? AND sa.entity_id = ?)"; }).join(" OR ");
      const binds2 = [];
      for (let i = 0; i < left.length; i++) { binds2.push(left[i].etype, left[i].eid); }

      const sql2 = (script === "ta")
        ? "SELECT sa.entity_type AS et, sa.entity_id AS ei, sa.alias AS txt, MIN(sa.rowid) AS r " +
          "FROM search_alias sa WHERE (" + cond2 + ")" +
          (asKey ? " " : " AND sa.alias GLOB '*[\u0b80-\u0bff]*' ") +
          "GROUP BY sa.entity_type, sa.entity_id"
        : "SELECT sa.entity_type AS et, sa.entity_id AS ei, ts.text AS txt, MIN(sa.rowid) AS r " +
          "FROM search_alias sa " +
          "JOIN text_script ts ON ts.src_table = 'search_alias' " +
          " AND ts.src_col = 'alias' " +
          " AND ts.src_key = CAST(sa.rowid AS TEXT) AND ts.script = ? " +
          "WHERE " + cond2 + " GROUP BY sa.entity_type, sa.entity_id";

      const args2 = (script === "ta") ? binds2 : [script].concat(binds2);
      const r2 = await env.db.prepare(sql2).bind(...args2).all();

      const map2 = new Map();
      const rows2 = (r2 && r2.results) || [];
      for (let i = 0; i < rows2.length; i++) map2.set(rows2[i].et + "|" + rows2[i].ei, rows2[i].txt);
      for (let i = 0; i < left.length; i++) {
        const t = map2.get(left[i].etype + "|" + left[i].eid);
        if (t) left[i][field] = t;
      }
    }
  }

  if (lines.length) {
    const cond  = lines.map(function () { return "(pl.global_no = ? AND pl.line_no = ?)"; }).join(" OR ");
    const binds = [];
    for (let i = 0; i < lines.length; i++) { binds.push(lines[i].gno, lines[i].lno); }

    const sql = (script === "ta")
      ? "SELECT pl.global_no AS g, pl.line_no AS l, pl.line_text AS txt " +
        "FROM pasuram_line_master pl WHERE " + cond
      : "SELECT pl.global_no AS g, pl.line_no AS l, ts.text AS txt " +
        "FROM pasuram_line_master pl " +
        "JOIN text_script ts ON ts.src_table = 'pasuram_line_master' " +
        " AND ts.src_col = 'line_text' " +
        " AND ts.src_key = CAST(pl.id AS TEXT) AND ts.script = ? " +
        "WHERE " + cond;

    const args = (script === "ta") ? binds : [script].concat(binds);
    const r = await env.db.prepare(sql).bind(...args).all();

    const map = new Map();
    const rows = (r && r.results) || [];
    for (let i = 0; i < rows.length; i++) map.set(rows[i].g + "|" + rows[i].l, rows[i].txt);
    for (let i = 0; i < lines.length; i++) {
      const t = map.get(lines[i].gno + "|" + lines[i].lno);
      if (t) lines[i][field] = t;
    }
  }
}

/* =====================================================================
   puzzleValidator.js — proves a mix puzzle has exactly one solution
   ---------------------------------------------------------------------
   The rule is NOT "each tile may belong to only one group". That is far
   stricter than the game needs, and it throws away the tempting tiles
   that make the puzzle worth playing — a verse that appeals to several
   divyadesams, a sthalam that is also a desam.

   The rule is: the sixteen tiles must admit exactly ONE way of splitting
   into four groups of four, where a group is any four tiles sharing at
   least one fact.

   Facts are strings like "author:6", "section:14", "desam:1",
   "region:chola_nadu", "prosody:12", "star:22", "pasuram:300".
   A tile carries every fact that is true of it.
   ===================================================================== */

/* Every 4-tile subset whose members share at least one fact.
   C(16,4) = 1820, so this is exhaustive and instant. */
function candidateGroups(tiles) {
  const n = tiles.length, out = [];
  for (let a = 0; a < n - 3; a++)
    for (let b = a + 1; b < n - 2; b++)
      for (let c = b + 1; c < n - 1; c++)
        for (let d = c + 1; d < n; d++) {
          const shared = intersect4(tiles[a].facts, tiles[b].facts, tiles[c].facts, tiles[d].facts);
          if (shared.length) out.push({ idx: [a, b, c, d], shared: shared });
        }
  return out;
}

function intersect4(A, B, C, D) {
  const sb = new Set(B), sc = new Set(C), sd = new Set(D);
  return A.filter(f => sb.has(f) && sc.has(f) && sd.has(f));
}

/* Exact cover: every way to tile all 16 with four candidate groups.
   Always extends from the lowest uncovered tile, so each partition is
   generated once and the search stays small. */
function allPartitions(tiles, cands, limit) {
  const n = tiles.length;
  const byLowest = new Map();
  for (const g of cands) {
    const k = g.idx[0];
    if (!byLowest.has(k)) byLowest.set(k, []);
    byLowest.get(k).push(g);
  }

  const found = [];
  const used = new Array(n).fill(false);
  const stack = [];

  function firstFree() { for (let i = 0; i < n; i++) if (!used[i]) return i; return -1; }

  function walk() {
    if (found.length >= (limit || 50)) return;
    const f = firstFree();
    if (f === -1) { found.push(stack.map(g => ({ idx: g.idx.slice(), shared: g.shared.slice() }))); return; }
    const opts = byLowest.get(f) || [];
    for (const g of opts) {
      if (g.idx.some(i => used[i])) continue;
      g.idx.forEach(i => { used[i] = true; });
      stack.push(g);
      walk();
      stack.pop();
      g.idx.forEach(i => { used[i] = false; });
      if (found.length >= (limit || 50)) return;
    }
  }

  walk();
  return found;
}

/* The verdict. sound === true means exactly one solution exists. */
function validate(tiles) {
  const cands = candidateGroups(tiles);
  const parts = allPartitions(tiles, cands, 20);
  return {
    tiles: tiles.length,
    candidateGroups: cands.length,
    solutions: parts.length,
    sound: parts.length === 1,
    partitions: parts.map(p => p.map(g => ({
      by: g.shared[0],
      also: g.shared.slice(1),
      members: g.idx.map(i => tiles[i].text)
    })))
  };
}

/* =====================================================================
   puzzleGenerator.js — builds a candidate "mix" board and proves it
   ---------------------------------------------------------------------
   PASTE INTO worker-i18n.js (the i18n duplicate only), BELOW the
   validator block. Drop any module.exports line.

   Route:
       if (url.pathname.includes("/api/puzzle/try")) {
         return handlePuzzleTry(request, env);
       }

       GET /api/puzzle/try?seed=2026-09-22&tries=40

   Generates candidate boards until one proves unique, and returns it
   with the rejected attempts and the reason each was thrown out.
   Reads only. Writes nothing. Stores nothing yet.

   Tiles are returned as ids plus their Tamil text. Rendering into the
   reader's script happens later, at serve time, from text_script — the
   stored puzzle will never hold text.
   ===================================================================== */

/* Which bodies of work a verse may be drawn from. B is the four thousand
   itself; T the works that follow it; V the Desika prabandham, within
   which sections 52 and 53 are the VM pair. A section is picked first and
   a verse inside it second, so every work gets its turn rather than
   Thiruvaimozhi's eleven hundred verses swamping the shorter ones. To
   weight by size instead, pick gno across the whole range at once. */
const PZ_SECTS = ["B", "T", "V"];
const PZ_MIN_INTEREST = 8;   // fewest near-miss groupings a board may have
const PZ_REGIONS  = ["chola_nadu_divyadesam", "thondai_nadu_divyadesam",
                     "pandiya_nadu_divyadesam", "malai_nadu_divyadesam",
                     "vada_nadu_divyadesam"];   // the five with 4+ desams

/* Deterministic PRNG, so a given date always yields the same puzzle
   and a regenerated day is identical rather than merely similar. */
function pzRand(seed) {
  let h = 2166136261 >>> 0;
  const s = String(seed);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  let x = h || 123456789;
  return function () {
    x ^= x << 13; x >>>= 0;
    x ^= x >> 17;
    x ^= x << 5;  x >>>= 0;
    return x / 4294967296;
  };
}
function pzPick(rnd, arr)  { return arr[Math.floor(rnd() * arr.length)]; }
function pzSome(rnd, arr, n) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; }
  return a.slice(0, n);
}
function pzRows(r) { return (r && r.results) || []; }

/* ── ithara prabandhams ───────────────────────────────────────────────
   Option A, agreed with Seechu (14 Nov 2026): one board for everyone, and
   on an ithara day exactly one of the four groups comes from the works
   that follow the four thousand. T (the Thenkalai works) and V (the Desika
   prabandham) take turns evenly, whatever their size, so neither
   sampradayam's works crowd out the other's. On every other day the board
   is drawn from the four thousand alone.

   The day's plan comes from the date, not from the attempt, so every
   retry on a day looks for a sound board of the same kind. Two forms:
     verse — four lines of one ithara verse (the pasuram group)
     work  — four lines from four verses of one ithara work (in place of
             the thaniyan group)
   ──────────────────────────────────────────────────────────────────── */
const PZ_ITHARA_SHARE = 0.5;          // share of days that carry one ithara group
const PZ_ITHARA_SECTS = ["T", "V"];
/* Boards before this date stay exactly as they were first served, so a
   reader's saved progress and the archive ticks still match their board. */
const PZ_ITHARA_FROM  = "2026-11-15";

function pzDayPlan(seed) {
  if (String(seed) < PZ_ITHARA_FROM) return { ithara: false, legacy: true };
  const r = pzRand(seed + "#plan");
  const ithara = r() < PZ_ITHARA_SHARE;
  const sect = pzPick(r, PZ_ITHARA_SECTS);
  const form = r() < 0.5 ? "verse" : "work";
  const base = ithara ? { ithara: true, sect: sect, form: form } : { ithara: false };
  if (String(seed) >= PZ_V2_FROM) base.v2 = pzV2Plan(seed, base);
  return base;
}

/* ── v2 boards (from PZ_V2_FROM) ─────────────────────────────────────
   Agreed with Seechu (30 Nov 2026): the region group came round every
   day and only five regions hold four desams, so the same names kept
   returning. From this date each of three slots draws its kind from the
   date, which multiplies the boards a reader can meet:
     verse  — four lines of one pasuram (any), or of a pasuram sung on a
              divyadesam (the reveal then names the desam too)
     place  — four desams of a region, four lines from four works on one
              divyadesam (the reveal gives each line's work and number),
              or four desams sung by one azhwar
     person — the azhwar group, or four acharyas who share a birth star
              (drawn from the Thaniyan & Vazhi cards, all lineages)
   The fourth slot (thaniyan / ithara work) is unchanged. Boards dated
   before PZ_V2_FROM are built exactly as before.
   ──────────────────────────────────────────────────────────────────── */
const PZ_V2_FROM = "2026-12-01";
function pzV2Plan(seed, base) {
  const r = pzRand(seed + "#plan2");
  const a = r(), b = r(), c = r();          // always three draws, so the plan is stable
  return {
    verse:  (base.ithara && base.form === "verse") ? "any" : (a < 0.5 ? "desam" : "any"),
    place:  b < 0.4 ? "desam_lines" : (b < 0.75 ? "sang" : "region"),
    person: c < 0.6 ? "azhwar" : "acharya"
  };
}

/* ── facts ────────────────────────────────────────────────────────────
   Every fact the database knows about a verse. One query, left joins
   only: D1 caps the number of terms in a compound SELECT well below
   standard SQLite, so unions are avoided throughout.
   ──────────────────────────────────────────────────────────────────── */
async function pzVerseFacts(env, gnos) {
  const facts = new Map();
  if (!gnos.length) return facts;
  const marks = gnos.map(() => "?").join(",");

  const r = await env.db.prepare(
    "SELECT pl.global_no AS g, s.section_id AS sec, s.thousand_id AS th, " +
    "       pa.author_id AS au, m.divyadesam_id AS dd, d.traditional_region AS rg, " +
    "       p.prosody_id AS pr " +
    "FROM (SELECT DISTINCT global_no FROM pasuram_line_master WHERE global_no IN (" + marks + ")) pl " +
    "LEFT JOIN section_master        s  ON pl.global_no BETWEEN s.global_no_start AND s.global_no_end " +
    "LEFT JOIN pasuram_author_map    pa ON pa.global_no = pl.global_no " +
    "LEFT JOIN pasuram_divyadesam_map m ON m.global_no = pl.global_no " +
    "LEFT JOIN divyadesam_master     d  ON d.divyadesam_id = m.divyadesam_id " +
    "LEFT JOIN prosody_scope_map     p  ON pl.global_no BETWEEN p.start_global_no AND p.end_global_no"
  ).bind(...gnos).all();

  const authors = new Map();          // to catch a verse claimed by two authors
  for (const row of pzRows(r)) {
    if (!facts.has(row.g)) facts.set(row.g, new Set(["pasuram:" + row.g]));
    const f = facts.get(row.g);
    if (row.sec != null) f.add("section:"  + row.sec);
    if (row.th  != null) f.add("thousand:" + row.th);
    if (row.au  != null) {
      f.add("author:" + row.au);
      if (!authors.has(row.g)) authors.set(row.g, new Set());
      authors.get(row.g).add(row.au);
    }
    if (row.dd != null) f.add("desam:"   + row.dd);
    if (row.rg != null) f.add("region:"  + row.rg);
    if (row.pr != null) f.add("prosody:" + row.pr);
  }

  // A pasuram cannot have two authors. If the data says otherwise, the
  // verse is unusable — we refuse to publish a claim we cannot trust.
  for (const [g, set] of authors) if (set.size > 1) facts.delete(g);

  return facts;
}

/* A line may only be a tile if its text appears exactly once in the
   corpus. Refrains such as ஏலோர் எம்பாவாய் close thirty verses and
   belong to no single pasuram. */
async function pzUniqueLines(env, texts) {
  const keep = new Set();
  if (!texts.length) return keep;
  const marks = texts.map(() => "?").join(",");
  const r = await env.db.prepare(
    "SELECT line_text AS t, COUNT(*) AS n FROM pasuram_line_master " +
    "WHERE line_text IN (" + marks + ") GROUP BY line_text"
  ).bind(...texts).all();
  for (const row of pzRows(r)) if (row.n === 1) keep.add(row.t);
  return keep;
}

/* A thaniyan almost always names the work it introduces, which hands the
   solver that group for free — "\u0ba4\u0bbf\u0bb0\u0bc1\u0bb5\u0bbf\u0bb0\u0bc1\u0ba4\u0bcd\u0ba4\u0ba4\u0bcd\u0ba4\u0bc1 \u0b93\u0bb0\u0b9f\u0bbf\u0b95\u0bb1\u0bcd\u0bb1\u0bbf\u0bb0\u0bc0\u0bb0\u0bcd" under a group
   answering to \u0ba4\u0bbf\u0bb0\u0bc1\u0bb5\u0bbf\u0bb0\u0bc1\u0ba4\u0bcd\u0ba4\u0bae\u0bcd. Comparison is on base letters with the vowel
   signs stripped, so inflected forms are caught too. */
function pzBase(t) {
  try { return String(t || "").normalize("NFD").replace(/\p{M}/gu, ""); }
  catch (e) { return String(t || ""); }
}
function pzNamesItsWork(lineText, sectionName) {
  const ln = pzBase(lineText).replace(/\s+/g, "");
  const sn = pzBase(sectionName).replace(/\s+/g, "");
  if (sn.length < 5) return false;
  for (let i = 0; i + 5 <= sn.length; i++)
    if (ln.indexOf(sn.substr(i, 5)) !== -1) return true;
  return false;
}

/* ── group templates ─────────────────────────────────────────────── */

/* Four lines of one verse, from anywhere in PZ_SECTS. A Periyazhwar
   Thirumozhi pasuram runs to eight lines, so four are shown and four stay
   hidden; a venba has exactly four and all of them appear. */
async function pzGroupOnePasuram(env, rnd, sects) {
  sects = sects && sects.length ? sects : PZ_SECTS;
  const pr = await env.db.prepare(
    "SELECT section_id AS sid, global_no_start AS a, global_no_end AS b " +
    "FROM section_master " +
    "WHERE sect IN (" + sects.map(() => "?").join(",") + ") " +
    "  AND global_no_end >= global_no_start"
  ).bind(...sects).all();
  const pool = pzRows(pr);
  if (!pool.length) return null;

  /* More attempts than before: a section's numbering can be sparse, so a
     pick inside its range may land on no verse at all. A miss is cheap. */
  for (let attempt = 0; attempt < 20; attempt++) {
    const sec = pzPick(rnd, pool);
    const gno = sec.a + Math.floor(rnd() * (sec.b - sec.a + 1));
    const r = await env.db.prepare(
      "SELECT line_no, line_text FROM pasuram_line_master WHERE global_no = ? ORDER BY line_no"
    ).bind(gno).all();
    const lines = pzRows(r);
    if (lines.length < 4) continue;

    const chosen = pzSome(rnd, lines, 4);
    const uniq = await pzUniqueLines(env, chosen.map(l => l.line_text));
    if (chosen.some(l => !uniq.has(l.line_text))) continue;

    /* Where the verse sits, for the reveal. During play a tile says
       nothing about its origin — that would hand the group over. Once the
       group is solved the opposite is true: "Lines of one pasuram" leaves
       the reader with four lines and no way to go and find them.

       pasuram_master carries thirumozhi_id and pathu_id outright, so this
       is a join rather than a hunt through ranges. Everything found is
       passed to the page, which decides what to show for which section —
       wording can then change without redeploying the worker. */
    const cr = await env.db.prepare(
      "SELECT p.section_id AS sid, p.local_pasuram_no AS lno, " +
      "       IFNULL(p.is_annex,0) AS annex, " +
      "       s.section_name AS sname, " +
      "       th.thirumozhi_no AS tno, th.thirumozhi_name AS tname, " +
      "       th.thirumozhi_heading AS thead, " +
      "       pa.pathu_no AS pno, pa.pathu_name AS pname, " +
      "       pa.sub_unit_no AS suno, pa.pathu_subunit_name AS suname " +
      "FROM pasuram_master p " +
      "LEFT JOIN section_master s    ON s.section_id = p.section_id " +
      "LEFT JOIN thirumozhi_master th ON th.thirumozhi_id = p.thirumozhi_id " +
      "LEFT JOIN pathu_master pa     ON pa.pathu_id = p.pathu_id " +
      "WHERE p.global_no = ?"
    ).bind(gno).all();
    const c = pzRows(cr)[0] || {};
    if (c.annex) continue;        /* an appendix, not a verse to send anyone to */

    return {
      axis: "pasuram:" + gno,
      label: {
        kind: "pasuram",
        gno: gno,
        sid: c.sid != null ? c.sid : null,
        sname: c.sname || null,
        lno: c.lno != null ? c.lno : null,
        pathu: c.pname ? { no: c.pno, name: c.pname,
                           suno: c.suno, suname: c.suname } : null,
        thiru: (c.thead || c.tname) ? { no: c.tno, name: c.tname,
                                        heading: c.thead } : null
      },
      tiles: chosen.map(l => ({ kind: "line", gno: gno, line_no: l.line_no, text: l.line_text }))
    };
  }
  return null;
}

/* Four divyadesams of one traditional region. */
async function pzGroupRegion(env, rnd, avoidRegions) {
  const pool = PZ_REGIONS.filter(r => !avoidRegions.has(r));
  if (!pool.length) return null;
  const region = pzPick(rnd, pool);
  const r = await env.db.prepare(
    "SELECT divyadesam_id AS id, canonical_name AS name FROM divyadesam_master " +
    "WHERE traditional_region = ? ORDER BY divyadesam_id"
  ).bind(region).all();
  const all = pzRows(r);
  if (all.length < 4) return null;
  const four = pzSome(rnd, all, 4);
  return {
    axis: "region:" + region,
    label: { kind: "region", region: region },
    tiles: four.map(d => ({ kind: "desam", id: d.id, text: d.name, region: region }))
  };
}

/* One azhwar, four kinds of evidence: birth star, avatara sthalam,
   one of their works, one of their verses. */
async function pzGroupAzhwar(env, rnd, avoidAuthors) {
  const ar = await env.db.prepare(
    "SELECT author_id AS id, canonical_name AS name, birth_star_no AS star, notes AS sthalam " +
    "FROM author_master WHERE author_type = 'azhwar' AND birth_star_no IS NOT NULL " +
    "AND notes IS NOT NULL AND notes <> ''"
  ).all();
  const azhwars = pzRows(ar).filter(x => !avoidAuthors.has(x.id));
  if (!azhwars.length) return null;

  for (let attempt = 0; attempt < 8; attempt++) {
    const a = pzPick(rnd, azhwars);

    const wr = await env.db.prepare(
      "SELECT DISTINCT s.section_id AS sid, s.section_name AS name, s.thousand_id AS th " +
      "FROM section_master s JOIN pasuram_author_map pa " +
      "  ON pa.global_no BETWEEN s.global_no_start AND s.global_no_end " +
      "WHERE pa.author_id = ? AND s.sect = 'B'"
    ).bind(a.id).all();
    const works = pzRows(wr);
    if (!works.length) continue;
    const work = pzPick(rnd, works);

    // A window rather than the whole of an azhwar's output: Nammazhwar
    // alone would return over a thousand rows. The offset moves with the
    // seed, so the window is different each day rather than always the
    // opening verses.
    const off = Math.floor(rnd() * 900);
    const vr = await env.db.prepare(
      "SELECT l.global_no AS g, l.line_text AS t FROM pasuram_line_master l " +
      "JOIN pasuram_author_map pa ON pa.global_no = l.global_no " +
      "WHERE pa.author_id = ? AND l.line_no = 1 " +
      "ORDER BY l.global_no LIMIT 60 OFFSET ?"
    ).bind(a.id, off).all();
    let verses = pzRows(vr);
    if (!verses.length) {
      const vr2 = await env.db.prepare(
        "SELECT l.global_no AS g, l.line_text AS t FROM pasuram_line_master l " +
        "JOIN pasuram_author_map pa ON pa.global_no = l.global_no " +
        "WHERE pa.author_id = ? AND l.line_no = 1 ORDER BY l.global_no LIMIT 60"
      ).bind(a.id).all();
      verses = pzRows(vr2);
    }
    if (!verses.length) continue;
    const verse = pzPick(rnd, verses);

    const uniq = await pzUniqueLines(env, [verse.t]);
    if (!uniq.has(verse.t)) continue;

    // The sthalam is often a divyadesam too; if so the tile carries that
    // fact as well, which is how ஶ்ரீவில்லிபுத்தூர் gets caught when both
    // Periyazhwar and Andal are in play.
    const dr = await env.db.prepare(
      "SELECT divyadesam_id AS id, traditional_region AS rg FROM divyadesam_master " +
      "WHERE REPLACE(canonical_name, ' ', '') = REPLACE(?, ' ', '')"
    ).bind(a.sthalam).all();
    const asDesam = pzRows(dr)[0] || null;

    const sr = await env.db.prepare(
      "SELECT author_id AS id FROM author_master WHERE birth_star_no = ?"
    ).bind(a.star).all();
    const starAuthors = pzRows(sr).map(x => x.id);

    // The star tile needs its own name to be displayable. Tamil comes from
    // ui_text_master; the other scripts come from star.name.<script>.<no>
    // at serve time, so the star reads natively rather than transliterated.
    const nr = await env.db.prepare(
      "SELECT text_tamil AS t FROM ui_text_master WHERE ui_key = ?"
    ).bind("star.name." + a.star).all();
    const starName = (pzRows(nr)[0] || {}).t;
    if (!starName) continue;

    const hr = await env.db.prepare(
      "SELECT author_id AS id FROM author_master " +
      "WHERE REPLACE(notes, ' ', '') = REPLACE(?, ' ', '')"
    ).bind(a.sthalam).all();
    const sthalamAuthors = pzRows(hr).map(x => x.id);

    return {
      axis: "author:" + a.id,
      label: { kind: "author", id: a.id, name: a.name },
      tiles: [
        { kind: "star",    star_no: a.star,   authors: starAuthors, text: starName },
        { kind: "sthalam", text: a.sthalam,   authors: sthalamAuthors, desam: asDesam },
        { kind: "work",    sid: work.sid, text: work.name, author: a.id, thousand: work.th },
        { kind: "line",    gno: verse.g, line_no: 1, text: verse.t }
      ]
    };
  }
  return null;
}

/* Two lines of a work's thaniyan and two lines from the work itself. */
async function pzGroupThaniyan(env, rnd, avoidSections, avoidAuthors) {
  const sr = await env.db.prepare(
    "SELECT s.section_id AS sid, s.section_name AS name, " +
    "       s.global_no_start AS a, s.global_no_end AS b, " +
    "       (SELECT pa.author_id FROM pasuram_author_map pa " +
    "         WHERE pa.global_no = s.global_no_start) AS au " +
    "FROM section_master s WHERE s.sect = 'B' AND s.global_no_end > s.global_no_start"
  ).all();
  const sections = pzRows(sr).filter(x =>
    !avoidSections.has(x.sid) && !(x.au != null && avoidAuthors.has(x.au)));
  if (!sections.length) return null;

  for (let attempt = 0; attempt < 10; attempt++) {
    const s = pzPick(rnd, sections);

    const tr = await env.db.prepare(
      "SELECT line_text AS t FROM thaniyan_line_master " +
      "WHERE thaniyan_ref = ? AND line_role = 'line' ORDER BY line_no"
    ).bind("section_" + s.sid).all();
    const tl = pzRows(tr).filter(x => !pzNamesItsWork(x.t, s.name));
    if (tl.length < 2) continue;
    const twoT = pzSome(rnd, tl, 2);

    const gno = s.a + Math.floor(rnd() * (s.b - s.a + 1));
    const vr = await env.db.prepare(
      "SELECT line_no, line_text FROM pasuram_line_master WHERE global_no = ? ORDER BY line_no"
    ).bind(gno).all();
    const vl = pzRows(vr);
    if (vl.length < 2) continue;
    const twoV = pzSome(rnd, vl, 2);

    const uniq = await pzUniqueLines(env, twoV.map(l => l.line_text));
    if (twoV.some(l => !uniq.has(l.line_text))) continue;

    return {
      axis: "section:" + s.sid,
      label: { kind: "section", sid: s.sid, name: s.name },
      tiles: [
        { kind: "thaniyan", sid: s.sid, text: twoT[0].t },
        { kind: "thaniyan", sid: s.sid, text: twoT[1].t },
        { kind: "line", gno: gno, line_no: twoV[0].line_no, text: twoV[0].line_text },
        { kind: "line", gno: gno, line_no: twoV[1].line_no, text: twoV[1].line_text }
      ]
    };
  }
  return null;
}

/* Four lines of one ithara work, each from a different verse: the solver
   has to know the work, not the verse. Lines that name the work are left
   out, as in the thaniyan group, and so are appendix verses. */
async function pzGroupItharaWork(env, rnd, sect) {
  const sr = await env.db.prepare(
    "SELECT section_id AS sid, section_name AS name, " +
    "       global_no_start AS a, global_no_end AS b " +
    "FROM section_master WHERE sect = ? AND global_no_end - global_no_start >= 3"
  ).bind(sect).all();
  const pool = pzRows(sr);
  if (!pool.length) return null;

  for (let attempt = 0; attempt < 12; attempt++) {
    const s = pzPick(rnd, pool);

    /* A handful of verses rather than the whole work, so a long work costs
       no more than a short one. Numbering can be sparse, hence eight. */
    const span = s.b - s.a + 1;
    const want = Math.min(8, span);
    const picked = new Set();
    for (let k = 0; picked.size < want && k < want * 6; k++)
      picked.add(s.a + Math.floor(rnd() * span));
    const gnos = [...picked];
    const marks = gnos.map(() => "?").join(",");

    const lr = await env.db.prepare(
      "SELECT l.global_no AS g, l.line_no AS no, l.line_text AS t " +
      "FROM pasuram_line_master l " +
      "LEFT JOIN pasuram_master p ON p.global_no = l.global_no " +
      "WHERE l.global_no IN (" + marks + ") AND IFNULL(p.is_annex,0) = 0 " +
      "ORDER BY l.global_no, l.line_no"
    ).bind(...gnos).all();

    const byVerse = new Map();
    for (const row of pzRows(lr)) {
      if (pzNamesItsWork(row.t, s.name)) continue;
      if (!byVerse.has(row.g)) byVerse.set(row.g, []);
      byVerse.get(row.g).push(row);
    }
    const verses = [...byVerse.keys()];
    if (verses.length < 4) continue;

    const four = pzSome(rnd, verses, 4).map(g => pzPick(rnd, byVerse.get(g)));
    const uniq = await pzUniqueLines(env, four.map(l => l.t));
    if (four.some(l => !uniq.has(l.t))) continue;

    return {
      axis: "section:" + s.sid,
      label: { kind: "section", sid: s.sid, name: s.name },
      tiles: four.map(l => ({ kind: "line", gno: l.g, line_no: l.no, text: l.t }))
    };
  }
  return null;
}

/* ── v2 group templates ──────────────────────────────────────────────
   Used only by pzBuildBoardV2, so older boards are untouched.
   ──────────────────────────────────────────────────────────────────── */

/* Divyadesams with verses in the four thousand: how many verses, and in
   how many different works. One query, reused by both desam templates. */
async function pzDesamPool(env) {
  const r = await env.db.prepare(
    "SELECT m.divyadesam_id AS id, d.canonical_name AS name, d.traditional_region AS rg, " +
    "       COUNT(*) AS nv, COUNT(DISTINCT s.section_id) AS ns " +
    "FROM pasuram_divyadesam_map m " +
    "JOIN divyadesam_master d ON d.divyadesam_id = m.divyadesam_id " +
    "JOIN section_master s ON m.global_no BETWEEN s.global_no_start AND s.global_no_end " +
    "WHERE s.sect = 'B' GROUP BY m.divyadesam_id, d.canonical_name, d.traditional_region"
  ).all();
  return pzRows(r);
}

/* The verse part of pzGroupOnePasuram, for a verse already chosen. */
async function pzPasuramGroupAt(env, rnd, gno) {
  const r = await env.db.prepare(
    "SELECT line_no, line_text FROM pasuram_line_master WHERE global_no = ? ORDER BY line_no"
  ).bind(gno).all();
  const lines = pzRows(r);
  if (lines.length < 4) return null;

  const chosen = pzSome(rnd, lines, 4);
  const uniq = await pzUniqueLines(env, chosen.map(l => l.line_text));
  if (chosen.some(l => !uniq.has(l.line_text))) return null;

  const cr = await env.db.prepare(
    "SELECT p.section_id AS sid, p.local_pasuram_no AS lno, " +
    "       IFNULL(p.is_annex,0) AS annex, " +
    "       s.section_name AS sname, " +
    "       th.thirumozhi_no AS tno, th.thirumozhi_name AS tname, " +
    "       th.thirumozhi_heading AS thead, " +
    "       pa.pathu_no AS pno, pa.pathu_name AS pname, " +
    "       pa.sub_unit_no AS suno, pa.pathu_subunit_name AS suname " +
    "FROM pasuram_master p " +
    "LEFT JOIN section_master s    ON s.section_id = p.section_id " +
    "LEFT JOIN thirumozhi_master th ON th.thirumozhi_id = p.thirumozhi_id " +
    "LEFT JOIN pathu_master pa     ON pa.pathu_id = p.pathu_id " +
    "WHERE p.global_no = ?"
  ).bind(gno).all();
  const c = pzRows(cr)[0] || {};
  if (c.annex) return null;

  return {
    axis: "pasuram:" + gno,
    label: {
      kind: "pasuram",
      gno: gno,
      sid: c.sid != null ? c.sid : null,
      sname: c.sname || null,
      lno: c.lno != null ? c.lno : null,
      pathu: c.pname ? { no: c.pno, name: c.pname, suno: c.suno, suname: c.suname } : null,
      thiru: (c.thead || c.tname) ? { no: c.tno, name: c.tname, heading: c.thead } : null
    },
    tiles: chosen.map(l => ({ kind: "line", gno: gno, line_no: l.line_no, text: l.line_text }))
  };
}

/* Four lines of one pasuram sung on a divyadesam. The reveal names the
   desam as well as the verse. */
async function pzGroupDesamPasuram(env, rnd) {
  const pool = await pzDesamPool(env);
  if (!pool.length) return null;
  for (let attempt = 0; attempt < 12; attempt++) {
    const d = pzPick(rnd, pool);
    const gr = await env.db.prepare(
      "SELECT m.global_no AS g FROM pasuram_divyadesam_map m " +
      "JOIN section_master s ON m.global_no BETWEEN s.global_no_start AND s.global_no_end " +
      "WHERE s.sect = 'B' AND m.divyadesam_id = ? ORDER BY m.global_no"
    ).bind(d.id).all();
    const gnos = pzRows(gr).map(x => x.g);
    if (!gnos.length) continue;
    const g = await pzPasuramGroupAt(env, rnd, pzPick(rnd, gnos));
    if (!g) continue;
    g.label.desam = { id: d.id, name: d.name };
    return g;
  }
  return null;
}

/* Four lines, each from a pasuram of a DIFFERENT work, all sung on one
   divyadesam. The reader has to know the desam, not one verse. At most one
   line may name the desam outright, or the group gives itself away. */
async function pzGroupDesamLines(env, rnd, avoidAuthors, avoidSections, avoidDesams) {
  const pool = (await pzDesamPool(env)).filter(d => d.ns >= 4 && !avoidDesams.has(d.id));
  if (!pool.length) return null;

  for (let attempt = 0; attempt < 12; attempt++) {
    const d = pzPick(rnd, pool);
    const vr = await env.db.prepare(
      "SELECT m.global_no AS g, s.section_id AS sid, s.section_name AS sname, " +
      "       p.local_pasuram_no AS lno, IFNULL(p.is_annex,0) AS annex, am.author_id AS au, " +
      "       th.thirumozhi_name AS tname, th.thirumozhi_heading AS thead, " +
      "       pt.pathu_name AS pname, pt.pathu_subunit_name AS suname " +
      "FROM pasuram_divyadesam_map m " +
      "JOIN section_master s ON m.global_no BETWEEN s.global_no_start AND s.global_no_end " +
      "LEFT JOIN pasuram_master p ON p.global_no = m.global_no " +
      "LEFT JOIN pasuram_author_map am ON am.global_no = m.global_no " +
      "LEFT JOIN thirumozhi_master th ON th.thirumozhi_id = p.thirumozhi_id " +
      "LEFT JOIN pathu_master pt ON pt.pathu_id = p.pathu_id " +
      "WHERE s.sect = 'B' AND m.divyadesam_id = ? ORDER BY m.global_no"
    ).bind(d.id).all();

    const bySec = new Map();
    for (const row of pzRows(vr)) {
      if (row.annex) continue;
      if (row.au != null && avoidAuthors.has(row.au)) continue;
      if (avoidSections.has(row.sid)) continue;
      if (!bySec.has(row.sid)) bySec.set(row.sid, []);
      bySec.get(row.sid).push(row);
    }
    const secs = [...bySec.keys()];
    if (secs.length < 4) continue;

    /* Four different works; where the desam allows it, four different
       azhwars too (Periyazhwar's two works would otherwise make a pair). */
    const authorsAvail = new Set([].concat(...secs.map(k => bySec.get(k).map(x => x.au))));
    let four = null;
    for (let k = 0; k < 6 && !four; k++) {
      const pick = pzSome(rnd, secs, 4);
      const aus = new Set(pick.map(sid => bySec.get(sid)[0].au));
      if (authorsAvail.size >= 4 && aus.size < 4) continue;
      four = pick;
    }
    if (!four) continue;

    const tiles = [];
    let named = 0, bad = false;
    for (const sid of four) {
      const v = pzPick(rnd, bySec.get(sid));
      const lr = await env.db.prepare(
        "SELECT line_no, line_text FROM pasuram_line_master WHERE global_no = ? ORDER BY line_no"
      ).bind(v.g).all();
      const lines = pzRows(lr);
      if (!lines.length) { bad = true; break; }
      const l = pzPick(rnd, lines);
      if (pzNamesItsWork(l.line_text, d.name)) named++;
      tiles.push({ kind: "line", gno: v.g, line_no: l.line_no, text: l.line_text,
                   src: { sid: sid, sname: v.sname, lno: v.lno, gno: v.g,
                          pathu: v.pname || null, sub: v.suname || null,
                          thiru: v.thead || v.tname || null } });
    }
    if (bad || named > 1) continue;

    const uniq = await pzUniqueLines(env, tiles.map(t => t.text));
    if (tiles.some(t => !uniq.has(t.text))) continue;

    return {
      axis: "desam:" + d.id,
      label: { kind: "desam_lines", desam: { id: d.id, name: d.name } },
      tiles: tiles
    };
  }
  return null;
}

/* Four divyadesams sung by one azhwar. */
async function pzGroupSang(env, rnd, avoidAuthors, avoidDesams) {
  const ar = await env.db.prepare(
    "SELECT author_id AS id, canonical_name AS name FROM author_master WHERE author_type = 'azhwar'"
  ).all();
  const azhwars = pzRows(ar).filter(a => !avoidAuthors.has(a.id));
  if (!azhwars.length) return null;

  for (let attempt = 0; attempt < 10; attempt++) {
    const a = pzPick(rnd, azhwars);
    const dr = await env.db.prepare(
      "SELECT DISTINCT m.divyadesam_id AS id, d.canonical_name AS name, d.traditional_region AS rg " +
      "FROM pasuram_divyadesam_map m " +
      "JOIN pasuram_author_map pa ON pa.global_no = m.global_no " +
      "JOIN divyadesam_master d ON d.divyadesam_id = m.divyadesam_id " +
      "WHERE pa.author_id = ? ORDER BY m.divyadesam_id"
    ).bind(a.id).all();
    const desams = pzRows(dr).filter(x => !avoidDesams.has(x.id));
    if (desams.length < 5) continue;            // a choice of at least five, so it is a puzzle
    const four = pzSome(rnd, desams, 4);
    return {
      axis: "sang:" + a.id,
      label: { kind: "sang", id: a.id, name: a.name },
      tiles: four.map(x => ({ kind: "desam", id: x.id, text: x.name, region: x.rg }))
    };
  }
  return null;
}

/* Four acharyas who share a birth star, from every lineage on the
   Thaniyan & Vazhi page. Left out: Perumal, Thayar and the azhwars (ids
   1, 2, 4-15), whose names would pair with their own verse tiles; and any
   acharya whose star or month differs between the two sampradayams — one
   board is served to everyone, so a tile must be true for every reader. */
const PZ_ACH_SKIP = new Set([1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
const PZ_STAR_FOLD = { "ஸ்வாதி": "சுவாதி",       // ஸ்வாதி → சுவாதி
                       "அஸ்வினி": "அசுவினி" }; // அஸ்வினி → அசுவினி
function pzStarKey(s) { s = String(s || "").trim(); return PZ_STAR_FOLD[s] || s; }
/* Two cards can hold one acharya (the general list and a thirumaligai list,
   numbered "(9) ..." there, sometimes with ஸ்வாமி or a second name in
   brackets), so the comparison drops all of that. */
function pzNameKey(s) {
  return String(s || "")
    .replace(/\([^)]*\)/g, "")
    .replace(/ஸ்ரீ/g, "")
    .replace(/ஸ்வாமி/g, "")
    .replace(/ையா/g, "ைஆ")              // கந்தாடையாண்டான் = கந்தாடை ஆண்டான்
    .replace(/[\s\-.]+/g, "");
}
/* The tile shows the name without the thirumaligai list's "(9) " number. */
function pzTileName(s) { return String(s || "").replace(/^\s*\([^)]*\)\s*/, "").trim(); }

async function pzGroupAcharyaStar(env, rnd) {
  const r = await env.db.prepare(
    "SELECT a.acharya_id AS id, a.canonical_name AS name, " +
    "       a.tamil_month AS m, a.star AS st, a.tamil_month_v AS mv, a.star_v AS sv " +
    "FROM acharya_master a " +
    "WHERE (IFNULL(a.star,'') <> '' OR IFNULL(a.star_v,'') <> '') " +
    "  AND (EXISTS (SELECT 1 FROM acharya_thaniyan_master t WHERE t.acharya_id = a.acharya_id) " +
    "    OR EXISTS (SELECT 1 FROM acharya_vazhi_thirunamam_master v WHERE v.acharya_id = a.acharya_id) " +
    "    OR EXISTS (SELECT 1 FROM acharya_naalpattu_master n WHERE n.acharya_id = a.acharya_id))"
  ).all();

  const byName = new Map();
  for (const row of pzRows(r)) {
    if (PZ_ACH_SKIP.has(row.id)) continue;
    if (row.st && row.sv && pzStarKey(row.st) !== pzStarKey(row.sv)) continue;
    if (row.m && row.mv && String(row.m).trim() !== String(row.mv).trim()) continue;
    const star = row.st || row.sv, month = row.m || row.mv;
    if (!star || !month) continue;
    const k = pzNameKey(row.name);
    const prev = byName.get(k);
    if (prev) { if (prev.starKey !== pzStarKey(star)) prev.clash = true; continue; }
    byName.set(k, { id: row.id, name: pzTileName(row.name), star: String(star).trim(),
                    starKey: pzStarKey(star), month: String(month).trim() });
  }

  const byStar = new Map();
  for (const a of byName.values()) {
    if (a.clash) continue;
    if (!byStar.has(a.starKey)) byStar.set(a.starKey, []);
    byStar.get(a.starKey).push(a);
  }
  const stars = [...byStar.keys()].filter(k => byStar.get(k).length >= 4).sort();
  if (!stars.length) return null;

  const key = pzPick(rnd, stars);
  const four = pzSome(rnd, byStar.get(key), 4);
  return {
    axis: "astar:" + key,
    label: { kind: "acharya_star", star: key },
    tiles: four.map(a => ({ kind: "acharya", id: a.id, text: a.name, starKey: a.starKey, month: a.month }))
  };
}

/* The v2 board: same four slots and the same proof, with each slot's kind
   taken from the day's plan. */
async function pzBuildBoardV2(env, rnd, plan) {
  const v = plan.v2;

  /* verse slot */
  let g1;
  if (plan.ithara && plan.form === "verse") g1 = await pzGroupOnePasuram(env, rnd, [plan.sect]);
  else if (v.verse === "desam")             g1 = await pzGroupDesamPasuram(env, rnd);
  else                                      g1 = await pzGroupOnePasuram(env, rnd, ["B"]);
  if (!g1) return { ok: false, why: "no pasuram group" };

  const f1 = await pzVerseFacts(env, [g1.tiles[0].gno]);
  const s1 = f1.get(g1.tiles[0].gno);
  if (!s1) return { ok: false, why: "pasuram had no usable facts" };

  const badAuthors = new Set(), badSections = new Set(), badRegions = new Set(), badDesams = new Set();
  function absorb(set) {
    for (const f of set) {
      if (f.startsWith("author:"))  badAuthors.add(Number(f.slice(7)));
      if (f.startsWith("section:")) badSections.add(Number(f.slice(8)));
      if (f.startsWith("region:"))  badRegions.add(f.slice(7));
      if (f.startsWith("desam:"))   badDesams.add(Number(f.slice(6)));
    }
  }
  absorb(s1);

  /* person slot */
  let g3;
  if (v.person === "acharya") {
    g3 = await pzGroupAcharyaStar(env, rnd);
    if (!g3) return { ok: false, why: "no acharya group" };
  } else {
    g3 = await pzGroupAzhwar(env, rnd, badAuthors);
    if (!g3) return { ok: false, why: "no azhwar group" };
    badAuthors.add(Number(g3.axis.slice(7)));
    for (const t of g3.tiles) if (t.kind === "work") badSections.add(t.sid);
    const sth = g3.tiles.find(t => t.kind === "sthalam");
    if (sth && sth.desam) { badRegions.add(sth.desam.rg); badDesams.add(sth.desam.id); }
    const l3 = g3.tiles.filter(t => t.kind === "line").map(t => t.gno);
    const f3 = await pzVerseFacts(env, [...new Set(l3)]);
    for (const set of f3.values()) absorb(set);
  }

  /* work slot */
  let g4;
  if (plan.ithara && plan.form === "work") {
    g4 = await pzGroupItharaWork(env, rnd, plan.sect);
    if (!g4) return { ok: false, why: "no ithara work group" };
  } else {
    g4 = await pzGroupThaniyan(env, rnd, badSections, badAuthors);
    if (!g4) return { ok: false, why: "no thaniyan group" };
  }
  if (g4.axis.startsWith("section:")) badSections.add(Number(g4.axis.slice(8)));
  const l4 = g4.tiles.filter(t => t.kind === "line").map(t => t.gno);
  const f4 = await pzVerseFacts(env, [...new Set(l4)]);
  for (const set of f4.values()) absorb(set);

  /* place slot */
  let g2;
  if (v.place === "desam_lines") {
    g2 = await pzGroupDesamLines(env, rnd, badAuthors, badSections, badDesams);
    if (!g2) return { ok: false, why: "no desam lines group" };
  } else if (v.place === "sang") {
    g2 = await pzGroupSang(env, rnd, badAuthors, badDesams);
    if (!g2) return { ok: false, why: "no sang group" };
  } else {
    g2 = await pzGroupRegion(env, rnd, badRegions);
    if (!g2) return { ok: false, why: "no region group" };
  }

  const groups = [g1, g2, g3, g4];
  const tiles = [];
  groups.forEach((g, gi) => g.tiles.forEach(t => { t.group = gi; tiles.push(t); }));
  if (tiles.length !== 16) return { ok: false, why: "not sixteen tiles" };

  const withFacts = await pzAttachFacts(env, tiles, plan);
  if (!withFacts) return { ok: false, why: "a verse had no usable facts" };

  const seen = new Set();
  for (const t of tiles) {
    const k = String(t.text || "");
    if (!k || seen.has(k)) return { ok: false, why: "two tiles read the same" };
    seen.add(k);
  }

  const verdict = validate(tiles.map(t => ({ text: t.text, facts: t.facts })));
  if (!verdict.sound) {
    return { ok: false, why: verdict.solutions + " solutions", groups: groups, verdict: verdict };
  }
  return {
    ok: true,
    dull: verdict.candidateGroups < PZ_MIN_INTEREST,
    why: null, groups: groups, tiles: tiles, verdict: verdict
  };
}

/* ── facts for every tile kind ───────────────────────────────────── */
async function pzAttachFacts(env, tiles, plan) {
  const gnos = [...new Set(tiles.filter(t => t.kind === "line").map(t => t.gno))];
  const vf = await pzVerseFacts(env, gnos);

  /* v2 only: a desam tile also carries every azhwar who sang it, so the
     "desams sung by one azhwar" group is proved unique against the others.
     Older boards never had this fact and must not change. */
  const sang = new Map();
  if (plan && plan.v2) {
    const ids = [];
    for (const t of tiles) {
      if (t.kind === "desam") ids.push(t.id);
      if (t.kind === "sthalam" && t.desam) ids.push(t.desam.id);
    }
    const uniq = [...new Set(ids)];
    if (uniq.length) {
      const sr = await env.db.prepare(
        "SELECT DISTINCT m.divyadesam_id AS d, pa.author_id AS a " +
        "FROM pasuram_divyadesam_map m JOIN pasuram_author_map pa ON pa.global_no = m.global_no " +
        "WHERE m.divyadesam_id IN (" + uniq.map(() => "?").join(",") + ")"
      ).bind(...uniq).all();
      for (const row of pzRows(sr)) {
        if (!sang.has(row.d)) sang.set(row.d, []);
        sang.get(row.d).push(row.a);
      }
    }
  }

  for (const t of tiles) {
    const f = new Set();
    if (t.kind === "line") {
      const got = vf.get(t.gno);
      if (!got) return null;                    // unusable verse — abandon the board
      for (const x of got) f.add(x);
    } else if (t.kind === "desam") {
      f.add("desam:" + t.id);
      f.add("region:" + t.region);
      for (const a of (sang.get(t.id) || [])) f.add("sang:" + a);
    } else if (t.kind === "acharya") {
      f.add("astar:" + t.starKey);
      f.add("acharya:" + t.id);
    } else if (t.kind === "star") {
      f.add("star:" + t.star_no);
      for (const a of t.authors) f.add("author:" + a);
    } else if (t.kind === "sthalam") {
      for (const a of t.authors) f.add("author:" + a);
      if (t.desam) {
        f.add("desam:" + t.desam.id); f.add("region:" + t.desam.rg);
        for (const a of (sang.get(t.desam.id) || [])) f.add("sang:" + a);
      }
    } else if (t.kind === "work") {
      f.add("section:" + t.sid);
      f.add("author:" + t.author);
      f.add("thousand:" + t.thousand);
    } else if (t.kind === "thaniyan") {
      f.add("section:" + t.sid);
    }
    t.facts = [...f];
  }
  return tiles;
}

/* ── build and prove ─────────────────────────────────────────────── */
async function pzBuildBoard(env, rnd, plan) {
  plan = plan || { ithara: false };
  if (plan.v2) return pzBuildBoardV2(env, rnd, plan);
  /* Groups are drawn in an order that lets each one exclude what the
     earlier ones already used. Two groups sharing a spare axis — the
     same author, the same section — is what makes tiles swappable and
     a board ambiguous, so it is cheaper to prevent than to retry. */

  /* At most one ithara group: the verse form takes the pasuram group, the
     work form the thaniyan group, and the other stays in the four thousand. */
  const g1sects = plan.legacy ? PZ_SECTS
                : plan.ithara && plan.form === "verse" ? [plan.sect] : ["B"];
  const g1 = await pzGroupOnePasuram(env, rnd, g1sects);
  if (!g1) return { ok: false, why: "no pasuram group" };

  const f1 = await pzVerseFacts(env, [g1.tiles[0].gno]);
  const s1 = f1.get(g1.tiles[0].gno);
  if (!s1) return { ok: false, why: "pasuram had no usable facts" };

  const badAuthors  = new Set();
  const badSections = new Set();
  const badRegions  = new Set();
  for (const f of s1) {
    if (f.startsWith("author:"))  badAuthors.add(Number(f.slice(7)));
    if (f.startsWith("section:")) badSections.add(Number(f.slice(8)));
    if (f.startsWith("region:"))  badRegions.add(f.slice(7));
  }

  const g3 = await pzGroupAzhwar(env, rnd, badAuthors);
  if (!g3) return { ok: false, why: "no azhwar group" };
  const azhwarId = Number(g3.axis.slice(7));
  badAuthors.add(azhwarId);

  /* Block every section the azhwar group reaches into — the work it names
     and the section its verse sits in. Excluding his author id is not
     enough: his verse belongs to one of his works, and if that work is
     also the thaniyan group, the two verse tiles trade places. */
  for (const t of g3.tiles) if (t.kind === "work") badSections.add(t.sid);
  const g3lines = g3.tiles.filter(t => t.kind === "line").map(t => t.gno);
  const f3 = await pzVerseFacts(env, [...new Set(g3lines)]);
  for (const set of f3.values())
    for (const f of set) if (f.startsWith("section:")) badSections.add(Number(f.slice(8)));

  let g4;
  if (plan.ithara && plan.form === "work") {
    g4 = await pzGroupItharaWork(env, rnd, plan.sect);
    if (!g4) return { ok: false, why: "no ithara work group" };
  } else {
    g4 = await pzGroupThaniyan(env, rnd, badSections, badAuthors);
    if (!g4) return { ok: false, why: "no thaniyan group" };
  }

  // The region group avoids anywhere the other three already point:
  // the azhwar's sthalam, and any desam their verses are sung at.
  const sth = g3.tiles.find(t => t.kind === "sthalam");
  if (sth && sth.desam) badRegions.add(sth.desam.rg);
  const others = [];
  for (const g of [g3, g4]) for (const t of g.tiles) if (t.kind === "line") others.push(t.gno);
  const fo = await pzVerseFacts(env, [...new Set(others)]);
  for (const set of fo.values()) for (const f of set) if (f.startsWith("region:")) badRegions.add(f.slice(7));

  const g2 = await pzGroupRegion(env, rnd, badRegions);
  if (!g2) return { ok: false, why: "no region group" };

  const groups = [g1, g2, g3, g4];
  const tiles = [];
  groups.forEach((g, gi) => g.tiles.forEach(t => { t.group = gi; tiles.push(t); }));
  if (tiles.length !== 16) return { ok: false, why: "not sixteen tiles" };

  const withFacts = await pzAttachFacts(env, tiles);
  if (!withFacts) return { ok: false, why: "a verse had no usable facts" };

  const seen = new Set();
  for (const t of tiles) {
    const k = String(t.text || "");
    if (!k || seen.has(k)) return { ok: false, why: "two tiles read the same" };
    seen.add(k);
  }

  const verdict = validate(tiles.map(t => ({ text: t.text, facts: t.facts })));
  if (!verdict.sound) {
    return { ok: false, why: verdict.solutions + " solutions", groups: groups, verdict: verdict };
  }
  /* Sound, but is it interesting? A board with no near-misses has nothing
     to tempt the solver, and temptation is the game. This is a preference,
     not a requirement — see the fallback in the handler. */
  return {
    ok: true,
    dull: verdict.candidateGroups < PZ_MIN_INTEREST,
    why: null, groups: groups, tiles: tiles, verdict: verdict
  };
}

async function handlePuzzleTry(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: suggCorsHeaders() });

  const url   = new URL(request.url);
  const seed  = url.searchParams.get("seed") || new Date().toISOString().slice(0, 10);
  let tries   = parseInt(url.searchParams.get("tries") || "40", 10);
  if (!isFinite(tries) || tries < 1) tries = 40;
  if (tries > 120) tries = 120;

  const rejected = [];
  const plan = pzDayPlan(seed);

  let got = await pzRunPlan(env, seed, tries, plan, rejected);
  if (got) return got;

  /* A v2 day that turned up no sound board falls back to the earlier kinds
     (same ithara plan), numbered after its own attempts. */
  if (plan.v2) {
    const p1 = Object.assign({}, plan); delete p1.v2;
    got = await pzRunPlan(env, seed, tries, p1, rejected, tries);
    if (got) return got;
  }

  /* An ithara day that turned up no sound board at all falls back to a
     board from the four thousand, so the day still has a puzzle. Its
     attempts are numbered after the ithara ones, so the seed stays fixed. */
  if (plan.ithara) {
    const plain = await pzRunPlan(env, seed, tries, { ithara: false }, rejected, plan.v2 ? tries * 2 : tries);
    if (plain) return plain;
  }

  return suggJson({ seed: seed, found: false, plan: plan, rejected: rejected });
}

async function pzRunPlan(env, seed, tries, plan, rejected, from) {
  from = from || 0;
  let fallback = null;
  for (let i = from; i < from + tries; i++) {
    const rnd = pzRand(seed + "#" + i);
    let board;
    try { board = await pzBuildBoard(env, rnd, plan); }
    catch (e) { rejected.push({ attempt: i, why: "error: " + (e && e.message) }); continue; }

    if (board.ok && !board.dull) return pzReply(seed, i, rejected, board, false, plan);
    if (board.ok && board.dull) {
      if (!fallback) fallback = { board: board, attempt: i };
      rejected.push({ attempt: i, why: "sound but flat \u2014 only " +
                      board.verdict.candidateGroups + " possible groupings" });
      continue;
    }

    rejected.push({
      attempt: i,
      why: board.why,
      // When a board fails on ambiguity, show the rival reading. This is
      // the log worth watching: it says what the data let a solver do.
      alternatives: board.verdict
        ? board.verdict.partitions.slice(1, 3).map(p => p.map(g => ({ by: g.by, members: g.members })))
        : undefined
    });
  }

  // Nothing lively turned up, so publish the best sound board rather than
  // nothing at all. A flat puzzle is a weak day; no puzzle is a broken one.
  if (fallback) return pzReply(seed, fallback.attempt, rejected, fallback.board, true, plan);
  return null;
}

function pzReply(seed, attempt, rejected, board, flat, plan) {
  return suggJson({
    seed: seed, attempt: attempt, flat: flat, plan: plan || { ithara: false }, rejected: rejected,
    candidateGroups: board.verdict.candidateGroups,
    groups: board.groups.map(g => ({
      axis: g.axis, label: g.label,
      tiles: g.tiles.map(t => {
        const o = { kind: t.kind, text: t.text, facts: t.facts };
        if (t.src)   o.src = t.src;        // work + pasuram number of a line (v2 reveal)
        if (t.month) o.month = t.month;    // an acharya's birth month (v2 reveal)
        return o;
      })
    }))
  });
}

/* =====================================================================
   thaniyanLinesHandler.js — read-only listing for the notation editor
   ---------------------------------------------------------------------
   PASTE INTO worker-i18n.js (the i18n duplicate only).

   Route — the names avoid "thaniyan" on purpose. The router matches with
   .includes(), so /api/thaniyan-lines would be caught by the existing
   /api/thaniyan route and never reach here.

       if (url.pathname.includes("/api/notation-lines")) {
         return handleNotationLines(request, env);
       }
       if (url.pathname.includes("/api/notation-refs")) {
         return handleNotationRefs(request, env);
       }

       GET /api/notation-lines
             ?ref=section_16      one thaniyan, or 'global', or omit for all
             &q=<text>            lines containing this Tamil
             &sanskrit=1          only lines carrying grantha letters
             &limit=200

   Returns each line with its Tamil and whatever conversions exist, so the
   editor can show what is currently wrong beside what it came from.

   READS ONLY. It cannot write, and the editor it serves produces SQL for
   you to run rather than saving anything itself.
   ===================================================================== */

async function handleNotationLines(request, env) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: suggCorsHeaders() });
  }

  const url = new URL(request.url);
  const ref = (url.searchParams.get("ref") || "").trim();
  const q   = (url.searchParams.get("q") || "").trim();
  const onlySanskrit = url.searchParams.get("sanskrit") === "1";

  let limit = parseInt(url.searchParams.get("limit") || "200", 10);
  if (!isFinite(limit) || limit < 1) limit = 200;
  if (limit > 600) limit = 600;

  // Applied inside the subquery, where the source table is aliased m.
  const where = ["m.line_role = 'line'"];
  const binds = [];

  if (ref) { where.push("m.thaniyan_ref = ?"); binds.push(ref); }
  if (q)   { where.push("m.line_text LIKE ?"); binds.push("%" + q + "%"); }

  // Sanskrit written in Tamil script usually carries the grantha letters,
  // which is the only signal available without reading the words. But being
  // Sanskrit is a property of the THANIYAN, not of each line: the fourth
  // line of the Thiruppalliyezhuchchi thaniyan, \u0baa\u0b95\u0bcd\u0ba4\u0bbe\u0b99\u0bcd\u0b95\u0bcd\u0bb0\u0bbf\u0bb0\u0bc7\u0ba3\u0bc1\u0bae\u0bcd
  // \u0baa\u0b95\u0bb5\u0ba8\u0bcd\u0ba4\u0bae\u0bc0\u0b9f\u0bc7, holds no grantha letter at all. Testing line by line dropped
  // it silently and left a four-line verse looking three lines long \u2014 the
  // worst kind of filter, one that hides work rather than refusing it. So
  // ask whether ANY line of the same thaniyan carries one, and return the
  // whole verse or none of it.
  if (onlySanskrit) {
    where.push(
      "EXISTS (SELECT 1 FROM thaniyan_line_master g " +
      "         WHERE g.thaniyan_ref = m.thaniyan_ref " +
      "           AND g.line_role = 'line' " +
      "           AND (g.line_text LIKE '%\u0b9c%' OR g.line_text LIKE '%\u0bb6%' " +
      "             OR g.line_text LIKE '%\u0bb7%' OR g.line_text LIKE '%\u0bb8%' " +
      "             OR g.line_text LIKE '%\u0bb9%'))");
  }

  const sql =
    "SELECT t.line_id AS id, t.thaniyan_ref AS ref, t.line_no AS no, " +
    "       t.line_text AS ta, ts.script AS sc, ts.text AS conv " +
    "FROM (SELECT m.line_id, m.thaniyan_ref, m.line_no, m.line_text " +
    "      FROM thaniyan_line_master m " +
    "      WHERE " + where.join(" AND ") +
    "      ORDER BY m.line_id LIMIT " + limit + ") t " +
    "LEFT JOIN text_script ts " +
    "  ON ts.src_table = 'thaniyan_line_master' " +
    " AND ts.src_col   = 'line_text' " +
    " AND ts.src_key   = CAST(t.line_id AS TEXT) " +
    "ORDER BY t.line_id, ts.script";

  let rows;
  try {
    const r = binds.length
      ? await env.db.prepare(sql).bind(...binds).all()
      : await env.db.prepare(sql).all();
    rows = (r && r.results) || [];
  } catch (e) {
    return suggJson({ error: String(e && e.message || e), lines: [] });
  }

  // One entry per line, with its conversions gathered underneath.
  const byId = new Map();
  for (const row of rows) {
    if (!byId.has(row.id)) {
      byId.set(row.id, { id: row.id, ref: row.ref, no: row.no, ta: row.ta, conv: {} });
    }
    if (row.sc) byId.get(row.id).conv[row.sc] = row.conv;
  }

  return suggJson({ count: byId.size, lines: [...byId.values()] });
}

/* The list of thaniyans, so the editor can offer a chooser rather than
   asking anyone to remember that it is spelled 'section_16'. */
async function handleNotationRefs(request, env) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: suggCorsHeaders() });
  }
  try {
    const r = await env.db.prepare(
      "SELECT tl.thaniyan_ref AS ref, COUNT(*) AS n, " +
      "       (SELECT s.section_name FROM section_master s " +
      "         WHERE 'section_' || s.section_id = tl.thaniyan_ref) AS name " +
      "FROM thaniyan_line_master tl WHERE tl.line_role = 'line' " +
      "GROUP BY tl.thaniyan_ref ORDER BY tl.thaniyan_ref"
    ).all();
    return suggJson({ refs: (r && r.results) || [] });
  } catch (e) {
    return suggJson({ error: String(e && e.message || e), refs: [] });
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
