// =============================================================
// ddVideos.js  →  js/render/divyadesam/ddVideos.js
// Divyadesam Vaibhavam videos (YouTube, Tamil discourse), one per desam.
// Shown under the desam name in the By Divyadesam view (every thousand
// and Full 4000), between the heading and Play All — Tamil script only.
// Key = our divyadesam_id, value = YouTube video id.
// Light embed: the picture loads first; the player loads only on tap.
// =============================================================

import { stopPlayback } from "../globalAudio.js";
import { isTamilScript } from "../../utils/contentStrings.js";

export const DD_VIDEOS = {
  1: "69zA_GEetNE", 2: "aYeHIKh2eYY", 3: "rz6mgZB204I", 4: "5EAtE1iqBXM",
  5: "tOpPGqkgDLM", 6: "-Bvjur3cZio", 7: "E-CJVt7u9Ak", 8: "TBgWAA0s_dg",
  9: "5VPMGiBPy40", 10: "rAb-HTxTjmg", 11: "Vds72VbJoAs", 12: "8UjK-Mgv9dA",
  13: "-vdp0NIsGYY", 14: "QmSy2purGLM", 15: "5sR2Q0OQ0lA", 16: "CxZa1-XlJw8",
  17: "rhKDGJUSHjA", 18: "EWXoqZDRCzc", 19: "qrV1VTKnIuM", 20: "zm8McaTo0YY",
  21: "A0b8vUkixBE", 22: "rdB_RveutWk", 23: "CkI7Ag_77Wk", 24: "YnTvi3bJ_CE",
  25: "CXx6ufvxTec", 26: "RMbQN9Qtif0", 27: "f4snGsqLe2Y", 28: "bPYxHqnM7qM",
  29: "xKAEOrSMLmc", 30: "FImBbh-ldmI", 31: "H5S3JW6Cf6Q", 32: "TWx2Nt2I74Y",
  33: "GSlzaxmDRYE", 34: "SogNoHKW8TU", 35: "eEawf9fI_8U", 36: "2wNxP1xFPZI",
  37: "7k_ookEDpLs", 38: "azFwI-K1QUs", 39: "YWlc5HNUCWw", 40: "P6YKv5JXl3I",
  41: "6lNFd_ISBZA", 42: "pX2DSEL4abo", 43: "PFm7ZJLA2kg", 44: "YALfR7okaKQ",
  45: "S-y9AbEAW68", 46: "6T0q_ioopDk", 47: "i1Yox1YoHd4", 48: "chLBvTJjpMA",
  49: "fT19KQrzi78", 50: "xZr93KSNbAM", 51: "J68OTwNuU0Q", 52: "37fGU-dDheA",
  53: "3V6X0ot82pw", 54: "HsMLBiTCdDQ", 55: "cl0KIgVIrJE", 56: "MLVd3HmQWmc",
  57: "zB2-5sIOC_8", 58: "lZcltDasTsk", 59: "Ls2hhJbx9cU", 60: "fxtlLpNLpWY",
  61: "WF152rNP5jc", 62: "3IfjU3vwnvg", 63: "1x9OoDnTXQs", 64: "ej57uaDKFmA",
  65: "ggCnvJ8J4M0", 66: "g4G-20_qIaU", 67: "FrVnx_R77Qs", 68: "5Q73dZXyAtM",
  69: "gPCk1-GoDP8", 70: "2wVJye64alM", 71: "HUOiY2FTW6Y", 72: "4c21jr693ls",
  73: "aJLdTu93Hws", 74: "K0IS8ZGKXyo", 75: "cMhxbbvLCGI", 76: "RiAurAj48Ws",
  77: "U_LVlRC6Hp4", 78: "x02PSTatTAc", 79: "xXzu2gfheAo", 80: "h3DEO3-eB5M",
  81: "Fe8FCtTK1Ag", 82: "W-IVf2QsL-g", 83: "MRIOSn4PoHU", 84: "IcRvXQMCnrQ",
  85: "cZANlNd8pag", 86: "2pmL53Wz5rI", 87: "IXh7YID7EaY", 88: "X_sSX5dZ6do",
  89: "beVTSF8bsE4", 90: "9z7tSGcbHSo", 91: "8NTdgxLxyaE", 92: "DYFwRegXHtY",
  93: "1X_6eJh3keU", 94: "WLdQnumOhgI", 95: "zcs5gUS3_0U", 96: "bFKBLSlIMe0",
  97: "T6uPr11w1rs", 98: "OYSXQOvaeb4", 99: "ae2JWMRfpVw", 100: "6ti_eFryAEE",
  101: "EHjpp0uwb1w", 102: "2R0Al3g1oHI", 103: "s1yYrQh_YrU", 104: "U6cShiC9HK8",
  105: "PTA1zRtmjBE", 106: "ZgfquORLAo8", 107: "osnI8c2bbPg", 108: "LRsPtuGnpvM",
};

const YT_EMBED = id =>
  `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`;

function ensureCss() {
  if (document.getElementById("ddv-css")) return;
  const s = document.createElement("style");
  s.id = "ddv-css";
  s.textContent = `
    .ddv-wrap { margin:8px 0 4px; }
    .ddv-label { text-align:center; font-size:14px; font-weight:700; color:#7a4a00; font-family:Georgia,'Times New Roman',serif; }
    .ddv-sub { text-align:center; font-size:11px; color:#8a6a30; margin-bottom:6px; }
    .ddv-box { position:relative; width:100%; aspect-ratio:16/9; border:1px solid #d4a843; border-radius:8px; overflow:hidden; background:#000; }
    .ddv-thumb { all:unset; position:absolute; inset:0; cursor:pointer; display:block; }
    .ddv-thumb img { width:100%; height:100%; object-fit:cover; display:block; }
    .ddv-play { position:absolute; left:50%; top:50%; width:64px; height:44px; margin:-22px 0 0 -32px;
                 background:#d81f1f; border-radius:12px; display:flex; align-items:center; justify-content:center; }
    .ddv-thumb:focus-visible { outline:3px solid #b38b2e; outline-offset:-3px; }
    .ddv-box iframe { position:absolute; inset:0; width:100%; height:100%; border:0; }`;
  document.head.appendChild(s);
}

function thumbHtml(vid) {
  return `<button type="button" class="ddv-thumb" onclick="window._ddvPlay && window._ddvPlay(this)"
            aria-label="Play Divyadesam Vaibhavam video">
      <img src="https://i.ytimg.com/vi/${vid}/hqdefault.jpg" alt="" loading="lazy">
      <span class="ddv-play"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4 L20 12 L7 20 Z" fill="#fff"/></svg></span>
    </button>`;
}

// HTML for the block, or "" when there is no video or the script is not Tamil
export function ddVideoBlock(desamId) {
  const vid = DD_VIDEOS[Number(desamId)];
  if (!vid || !isTamilScript()) return "";
  ensureCss();
  return `
    <div class="ddv-wrap">
      <div class="ddv-label">Divyadesam Vaibhavam</div>
      <div class="ddv-sub">திவ்யதேச வைபவம்</div>
      <div class="ddv-box" data-ddv="${vid}">${thumbHtml(vid)}</div>
    </div>`;
}

// Tap → stop pasuram audio, swap the picture for the player
window._ddvPlay = (btn) => {
  const box = btn && btn.closest(".ddv-box");
  if (!box) return;
  try { stopPlayback(); } catch (e) {}
  const vid = box.getAttribute("data-ddv");
  box.innerHTML = `<iframe src="${YT_EMBED(vid)}" title="Divyadesam Vaibhavam"
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`;
};

// Pasuram audio starts → close the player (back to the picture)
window.addEventListener("ga-now-playing", (e) => {
  if (!e.detail || !e.detail.url) return;          // stopAll also fires this with url null
  document.querySelectorAll(".ddv-box iframe").forEach(f => {
    const box = f.parentElement;
    box.innerHTML = thumbHtml(box.getAttribute("data-ddv"));
  });
});
