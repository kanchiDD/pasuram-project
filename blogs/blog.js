// blogs/blog.js — Varadan's Blog: index (/blogs/), post (/blogs/post.html?id=N), about (/blogs/about.html).
// Titles sort in natural number order (Journey into Light 1, 2 … 10), not 1, 10, 11, 2.
// One language per page, chosen from the language bar (all blog languages); the first visit uses the reader's script.
// Roman / IAST readers get English. Text not yet translated comes back in English, with a note.

const BLOG_API = "https://cdnaalayiram-api.kanchitrust.workers.dev/api/blogs";
const BLOG_SRC = "varadan";
const BL_NAMES = { ta: "தமிழ்", hi: "हिन्दी", te: "తెలుగు", kn: "ಕನ್ನಡ", ml: "മലയാളം", bn: "বাংলা", gu: "ગુજરાતી" };
const BL_GROUPS = { A: "Azhwars & Acharyas", D: "Divya Desams & Kshetrams", S: "Sampradayam", O: "Other stories" };
const BL_SUBN = { A: "Azhwar / Acharya", D: "Divya Desam / place", S: "Topic", O: "Topic" };
const BL_MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const BL_SORT = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
const BL_TAGLINE = "Divyadesam · Divyacharithram · Divyaanubhoothi";
const BL_DISC = `<details class="bl-disc"><summary>About this reproduction</summary><div>
<p>All writings, photographs, videos and audio in Varadan Blogs belong solely to Sri Kazhiyur Varadan, who holds every right in them.</p>
<p>arulicheyal.org reproduces them with his kind permission, as a kainkaryam, and claims no ownership of them.</p>
<p>The translations into Tamil and other languages are made by arulicheyal.org. Any error in a translation is ours, not his.</p>
<p>Some photographs and videos were gathered by him from public sources, so that devotees may have a feel of the holy places. If you own one and wish it removed, please write to arulicheyal.org and it will be removed.</p>
<p>The original blog: kazhiyurvaradansblog.co.in</p></div></details>`;

function blEsc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
function blNative() {
  let s = "";
  try { s = (localStorage.getItem("script") || "").toLowerCase(); } catch (e) {}
  if (s === "" || s === "ta") return "ta";
  if (s === "deva" || s === "hi") return "hi";
  return BL_NAMES[s] ? s : "en";
}
// The language bar: every blog language, one tap to switch, remembered as blog_lang.
const BL_LANGS = [["ta", "தமிழ்"], ["en", "English"], ["hi", "हिन्दी"], ["te", "తెలుగు"],
                  ["kn", "ಕನ್ನಡ"], ["ml", "മലയാളം"], ["bn", "বাংলা"], ["gu", "ગુજરાતી"]];
function blLang() {
  let v = "";
  try { v = localStorage.getItem("blog_lang") || ""; } catch (e) {}
  if (BL_LANGS.some(x => x[0] === v)) return v;
  return blNative();                 // first visit (or the older "native" setting): the reader's own script
}
function blSetLang(l) {
  try { localStorage.setItem("blog_lang", l); } catch (e) {}
  location.reload();
}
function blSwitch() {
  const l = blLang();
  return `<div class="bl-langs" role="group" aria-label="Language">` +
    BL_LANGS.map(([c, n]) => `<button type="button" class="${c === l ? "on" : ""}" lang="${c}" onclick="blSetLang('${c}')">${n}</button>`).join("") +
    `</div>`;
}
function blNotYet(asked, got, what) {
  return asked !== "en" && got === "en"
    ? `<div class="bl-note">${what} not yet available in ${BL_NAMES[asked]} — shown in English.</div>` : "";
}
function blMonth(d) { return d ? `${BL_MON[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : ""; }
async function blGet(params) {
  const res = await fetch(`${BLOG_API}?${params}&src=${BLOG_SRC}&lang=${blLang()}`);
  if (!res.ok) { const e = new Error("API " + res.status); e.status = res.status; throw e; }
  return res.json();
}
function blShell(root) {
  root.insertAdjacentHTML("beforebegin", `<div class="bl-tag">${BL_TAGLINE}</div>`);
}
function blFirst(s) {          // first letter for the A–Z strip (whole grapheme for Indian scripts)
  s = String(s || "").trim();
  if (window.Intl && Intl.Segmenter) {
    for (const g of new Intl.Segmenter().segment(s)) return g.segment.toUpperCase();
  }
  return s.charAt(0).toUpperCase();
}

/* ───────── Index ───────── */
let BL_LIST = null;
async function blIndex() {
  const root = document.getElementById("blRoot");
  blShell(root);
  try { BL_LIST = await blGet("list=1"); }
  catch (e) { root.innerHTML = `<div class="bl-msg">Unable to load the blog index</div>`; return; }
  const L = BL_LIST, asked = blLang();
  document.title = L.source.name;
  const notYet = asked !== "en" && L.posts.some(p => p.lang === "en");
  root.classList.toggle("bl-en", asked === "en" || notYet);
  root.innerHTML = `
    ${blSwitch()}
    <h1 class="bl-h1">${blEsc(L.source.name)}</h1>
    <div class="bl-by">by ${blEsc(L.source.author)}</div>
    ${notYet ? `<div class="bl-note">Posts not yet translated into ${BL_NAMES[asked]} are shown in English.</div>` : ""}
    <a class="bl-aboutcard" href="/blogs/about.html"><span><b>About ${blEsc(L.source.author)}</b>
      <small>His Acharya’s command, and this collection</small></span><span aria-hidden="true">›</span></a>
    <div class="bl-f">
      <label>Group<select id="fg"></select></label>
      <label><span id="fsl">Choose a group first</span><select id="fs" disabled></select></label>
    </div>
    <label class="bl-q">Search<input id="fq" type="search" placeholder="Search titles" autocomplete="off"></label>
    <nav class="bl-az" id="az" aria-label="Jump to letter"></nav>
    <div class="bl-cnt" id="cnt"></div>
    <div id="list"></div>
    ${BL_DISC}`;

  const fg = document.getElementById("fg"), fs = document.getElementById("fs"), fq = document.getElementById("fq");
  const tagName = {}, tagGrp = {};
  L.tags.forEach(t => { tagName[t.id] = t.name; tagGrp[t.id] = t.g; });
  fg.innerHTML = `<option value="">All groups</option>` +
    Object.keys(BL_GROUPS).map(k => `<option value="${k}">${blEsc(BL_GROUPS[k])}</option>`).join("");
  L.posts.forEach(p => { p.k = (p.s || p.f || "").trim(); });
  L.posts.sort((a, b) => BL_SORT(a.k, b.k));

  const subs = () => {
    const g = fg.value;
    fs.disabled = !g;
    document.getElementById("fsl").textContent = g ? BL_SUBN[g] : "Choose a group first";
    const list = g ? L.tags.filter(t => t.g === g).sort((a, b) => a.name.localeCompare(b.name)) : [];
    fs.innerHTML = `<option value="">${g ? "All in this group" : "—"}</option>` +
      list.map(t => `<option value="${t.id}">${blEsc(t.name)}</option>`).join("");
  };
  const draw = () => {
    const grp = fg.value, sub = fs.value, q = fq.value.trim().toLowerCase();
    const rows = L.posts.filter(p =>
      (!grp || sub || p.g === grp || p.t.some(x => tagGrp[x] === grp)) &&
      (!sub || p.t.includes(sub)) &&
      (!q || (p.s + " " + p.f).toLowerCase().includes(q)));
    const by = {}, order = [];
    rows.forEach(p => { const l = blFirst(p.k); if (!by[l]) { by[l] = []; order.push(l); } by[l].push(p); });
    document.getElementById("az").innerHTML =
      order.map((l, i) => `<button type="button" data-i="${i}">${blEsc(l)}</button>`).join("");
    document.getElementById("cnt").textContent =
      rows.length + (grp || q ? " matching" : "") + " of " + L.posts.length + " posts";
    document.getElementById("list").innerHTML = order.length
      ? order.map((l, i) => `<div class="bl-L" id="bl-L${i}">${blEsc(l)}</div>` + by[l].map(p => {
          const t = p.t.filter(x => tagName[x]).map(x => tagName[x]).join(", ");
          return `<a class="bl-it" href="/blogs/post.html?id=${p.id}" title="${blEsc(p.f)}">
            <span class="s">${blEsc(p.k)}</span>
            <span class="m">${blMonth(p.d)} · ${blEsc(BL_GROUPS[p.g] || "")}${t ? " · " + blEsc(t) : ""}</span></a>`;
        }).join("")).join("")
      : `<div class="bl-msg">No posts match. Try another group or word.</div>`;
    const u = new URL(location.href);
    ["g", "t", "q"].forEach(k => u.searchParams.delete(k));
    if (grp) u.searchParams.set("g", grp);
    if (sub) u.searchParams.set("t", sub);
    if (q) u.searchParams.set("q", q);
    history.replaceState(null, "", u.pathname + u.search);
  };

  // filters from the address (?g=A&t=ramanujar&q=...), e.g. from a post's topic chips
  const sp = new URLSearchParams(location.search);
  let g0 = sp.get("g") || "", t0 = sp.get("t") || "";
  if (t0 && tagGrp[t0]) g0 = tagGrp[t0];
  if (BL_GROUPS[g0]) fg.value = g0;
  subs();
  if (t0 && tagGrp[t0]) fs.value = t0;
  fq.value = sp.get("q") || "";

  fg.addEventListener("change", () => { subs(); draw(); });
  fs.addEventListener("change", draw);
  fq.addEventListener("input", draw);
  document.getElementById("az").addEventListener("click", e => {
    const b = e.target.closest("[data-i]");
    if (b) document.getElementById("bl-L" + b.dataset.i).scrollIntoView({ behavior: "smooth" });
  });
  draw();
}

/* ───────── Post ───────── */
async function blPost() {
  const root = document.getElementById("blRoot");
  blShell(root);
  blApplyFont();
  const id = parseInt(new URLSearchParams(location.search).get("id"), 10);
  const back = `<a class="bl-back" href="/blogs/">‹ Varadan Blogs</a>`;
  if (!(id > 0)) { root.innerHTML = `<div class="bl-top">${back}</div><div class="bl-msg">Post not found</div>`; return; }
  let P;
  try { P = await blGet("id=" + id); }
  catch (e) {
    root.innerHTML = `<div class="bl-top">${back}</div><div class="bl-msg">${e.status === 404 ? "This post is not available" : "Unable to load the post"}</div>${BL_DISC}`;
    return;
  }
  const asked = blLang(), got = P.lang || "en";
  document.title = (P.short_title || P.full_title || "Post") + " — " + P.source_name;
  const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9ऀ-෿]+/g, "");
  const showFull = P.full_title && norm(P.full_title) !== norm(P.short_title);
  root.classList.toggle("bl-en", got === "en");
  root.innerHTML = `
    <div class="bl-top">${back}</div>
    ${blSwitch()}
    ${blNotYet(asked, got, "This post is")}
    <div class="bl-ttl">
      <h1>${blEsc(P.short_title || P.full_title)}</h1>
      ${showFull ? `<div class="full">${blEsc(P.full_title)}</div>` : ""}
      <div class="meta">${blMonth(P.post_date)} · ${blEsc(P.author)}</div>
    </div>
    <div class="bl-chips">
      ${P.grp && BL_GROUPS[P.grp] ? `<a href="/blogs/?g=${P.grp}">${blEsc(BL_GROUPS[P.grp])}</a>` : ""}
      ${(P.tags || []).map(t => `<a href="/blogs/?t=${encodeURIComponent(t.id)}">${blEsc(t.name)}</a>`).join("")}
    </div>
    <div class="bl-body ${got}" id="blBody"></div>
    <nav class="bl-nav" id="blNav" aria-label="More posts"></nav>
    <div class="bl-credit">Written by ${blEsc(P.author)}. Reproduced on arulicheyal.org with his permission.</div>
    ${BL_DISC}`;
  blRenderBody(document.getElementById("blBody"), P.body || "");
  blPrevNext(id);
}

function blRenderBody(el, html) {
  el.innerHTML = html;
  // Videos: fetch nothing until near the screen, then just enough for the first frame.
  const vids = [...el.querySelectorAll("video")];
  vids.forEach(v => { v.preload = "none"; v.removeAttribute("autoplay"); });
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting) { e.target.preload = "metadata"; io.unobserve(e.target); }
    }), { rootMargin: "300px" });
    vids.forEach(v => io.observe(v));
  }
  // YouTube: a picture until tapped, then the player.
  el.querySelectorAll(".yt[data-yt]").forEach(d => {
    const y = d.dataset.yt;
    if (!/^[\w-]{6,20}$/.test(y)) { d.remove(); return; }
    d.innerHTML = `<button type="button" class="bl-yt" aria-label="Play video"><img src="https://i.ytimg.com/vi/${y}/hqdefault.jpg" alt="" loading="lazy"><span></span></button>`;
    d.firstChild.addEventListener("click", () => {
      d.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${y}?autoplay=1" title="YouTube video" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`;
    });
  });
}

// Previous / next in index (alphabetical) order. Same address as the index, so the browser usually has it already.
async function blPrevNext(id) {
  const nav = document.getElementById("blNav");
  try {
    const L = await blGet("list=1");
    const ps = L.posts.map(p => ({ id: p.id, k: (p.s || p.f || "").trim() })).sort((a, b) => BL_SORT(a.k, b.k));
    const i = ps.findIndex(p => p.id === id);
    if (i < 0) throw 0;
    const pv = ps[(i - 1 + ps.length) % ps.length], nx = ps[(i + 1) % ps.length];
    nav.innerHTML = `<a href="/blogs/post.html?id=${pv.id}">‹ Previous<br>${blEsc(pv.k)}</a>
      <a class="ix" href="/blogs/">Index</a>
      <a href="/blogs/post.html?id=${nx.id}">Next ›<br>${blEsc(nx.k)}</a>`;
  } catch (e) {
    nav.innerHTML = `<a class="ix" href="/blogs/">Index</a>`;
  }
}

function blApplyFont() {
  let v = 16;
  try { v = parseFloat(localStorage.getItem("blog_font")) || 16; } catch (e) {}
  document.documentElement.style.setProperty("--bf", v + "px");
}
function blFont(d) {
  const cur = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bf")) || 16;
  const nv = Math.min(24, Math.max(13, cur + d));
  document.documentElement.style.setProperty("--bf", nv + "px");
  try { localStorage.setItem("blog_font", String(nv)); } catch (e) {}
}

/* ───────── About ───────── */
async function blAbout() {
  const root = document.getElementById("blRoot");
  blShell(root);
  let A;
  try { A = await blGet("about=1"); }
  catch (e) { root.innerHTML = `<div class="bl-msg">Unable to load the page</div>`; return; }
  const asked = blLang(), got = A.lang || "en";
  document.title = "About " + (A.full_title || "");
  root.innerHTML = `
    <div class="bl-top"><a class="bl-back" href="/blogs/">‹ ${blEsc(A.source ? A.source.name : "Varadan Blogs")}</a></div>
    ${blSwitch()}
    ${blNotYet(asked, got, "This page is")}
    <div class="ab${got === "ta" ? " ab-tam" : ""}">${A.body || ""}
      <a class="ab-go" href="/blogs/">Read the blogs ›</a>
    </div>
    ${BL_DISC}`;
}
