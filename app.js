"use strict";
const APP_VERSION = "3.52.41"; // SINGLE source of truth for running version
const API = "https://api.quran.com/api/v4";
const $ = (id) => document.getElementById(id);
const bnNum = (n) => String(n).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[d]);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const stripTags = (s) => String(s ?? "").replace(/<sup[^>]*>.*?<\/sup>/g, "").replace(/<[^>]+>/g, "").trim();

let surahs = [];
let currentSurah = null;
let renderedSurah = null; // surah whose ayahs are currently in the DOM
let currentView = "homeView";
let modalOpen = false;
let reopeningModal = false; // true while restoring a modal from history (no new entry)
let openSeq = 0; // guards against a stale async surah load after navigation
let lastPlayerScrollKey = null;
let currentData = {}; // ayah number -> copy/shan fields
let fonts = (() => { try { const f = JSON.parse(localStorage.getItem("aq-fonts") || "{}");
  return { ar: Math.min(52, Math.max(12, Number(f.ar) || 32)),
           bn: Math.min(52, Math.max(12, Number(f.bn) || 17)) }; }
  catch (e) { return { ar: 32, bn: 17 }; } })();
let lastRead = JSON.parse(localStorage.getItem("aq-last") || "null");
/* Home scroll position (v3.30.0): remembered continuously while on home
   and anchored to the surah card he tapped, so phone back from a surah
   (e.g. Ar-Rahman) returns home exactly there — never jumps to Fatiha. */
let homeScrollY = 0;
let homeAnchorSurah = null;
/* Search-result return (v3.35.0): last opened search hit + query + scroll,
   so back from the ayah lands on that same result card, still animating. */
let searchReturn = null;
let activeHitKey = null;
let currentPanel = null; // option panel currently open (for place restore)
let readingAyah = null; // ayah being read now (cute highlight, v3.38.0)
let touchedAyah = null; // last finger-touched / hovered ayah, keeps glowing (v3.38.4)
let readingCards = []; // rendered ayah cards, cached for scroll tracking

function applyFonts() {
  if (typeof invalidateReadingTops === "function") invalidateReadingTops();
  document.documentElement.style.setProperty("--ar-size", fonts.ar + "px");
  document.documentElement.style.setProperty("--bn-size", fonts.bn + "px");
  try { localStorage.setItem("aq-fonts", JSON.stringify(fonts)); } catch (e) {}
}
applyFonts(); // restore saved font sizes immediately on load
/* অজু ছাড়া পড়া (v3.41.0): hide every Arabic text, read pronunciation +
   translation only. Persisted; html.no-arabic set early in index.html so
   even the loading screen shows no Arabic when the mode is on. */
let noArabic = (() => { try { return localStorage.getItem("aq-no-arabic") === "1"; } catch (e) { return false; } })();
function applyNoArabic() {
  document.documentElement.classList.toggle("no-arabic", noArabic);
  document.querySelectorAll(".no-arabic-btn").forEach((b) => {
    b.classList.toggle("on", noArabic);
    b.setAttribute("aria-pressed", noArabic ? "true" : "false");
    const s = b.querySelector(".no-arabic-state");
    if (s) s.textContent = noArabic ? "চালু ✓" : "বন্ধ";
  });
  // Picker placeholder must not show Arabic in wudu mode (v3.52.3).
  const pi = document.getElementById("pickerSurahInput");
  if (pi) pi.placeholder = noArabic
    ? "সূরার নাম লেখো — যেমন বাকারা, Baqarah, ২"
    : "সূরার নাম লেখো — যেমন বাকারা, Baqarah, البقرة, ২";
  if (typeof invalidateReadingTops === "function") invalidateReadingTops();
}
function toggleNoArabic() {
  noArabic = !noArabic;
  try { localStorage.setItem("aq-no-arabic", noArabic ? "1" : "0"); } catch (e) {}
  applyNoArabic();
}
document.addEventListener("DOMContentLoaded", () => {
  applyNoArabic();
  ["noArabicBtn", "noArabicBtnReader"].forEach((id) => {
    const b = $(id); if (b) b.addEventListener("click", toggleNoArabic);
  });
});
/* থিম (v3.42.12): হালকা / ডার্ক (true AMOLED black). Persisted;
   html.dark set early in index.html so loading screen matches. */
let darkTheme = (() => { try { return localStorage.getItem("aq-theme") === "dark"; } catch (e) { return false; } })();
function applyTheme() {
  document.documentElement.classList.toggle("dark", darkTheme);
  const b = $("themeBtn");
  if (b) {
    b.classList.toggle("on", darkTheme);
    b.setAttribute("aria-pressed", darkTheme ? "true" : "false");
    const st = b.querySelector(".theme-state");
    if (st) st.textContent = darkTheme ? "ডার্ক" : "হালকা";
    const ic = b.querySelector(".opt-icon");
    if (ic) ic.textContent = darkTheme ? "☾" : "☀";
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", darkTheme ? "#000000" : "#07271d");
}
function toggleTheme() {
  darkTheme = !darkTheme;
  try { localStorage.setItem("aq-theme", darkTheme ? "dark" : "light"); } catch (e) {}
  applyTheme();
}
document.addEventListener("DOMContentLoaded", () => {
  applyTheme();
  const b = $("themeBtn"); if (b) b.addEventListener("click", toggleTheme);
});

function literalBadge(n) {
  if (window.LITERAL_COMPLETE.includes(n)) return '<span class="badge full">আক্ষরিক অনুবাদ আছে</span>';
  if (window.LITERAL_AYAHS[String(n)]) return '<span class="badge partial">কিছু আয়াতে আক্ষরিক অনুবাদ আছে</span>';
  return '<span class="badge words">শব্দে শব্দে অর্থ</span>';
}

/* ---------- পার্থক্য আছে (literal vs standard translation) ---------- */
const DIFF_CATS = {
  tense: "কাল বদল", word: "শব্দ বদল", added: "শব্দ যোগ",
  omitted: "শব্দ বাদ", voice: "বাচ্য বদল", meaning: "অর্থের দিক বদল",
  direction: "দিক বদল", passive: "কর্মবাচ্য বদল",
  number: "বচন বদল", person: "পুরুষ বদল",
};
const diffOf = (key) => (window.DIFF || {})[key] || null;
const diffCount = () => Object.keys(window.DIFF || {}).length;
const diffCatLabels = (d) => (d.cats || []).map((c) => DIFF_CATS[c] || c);
// Word-level difference highlighting (v2.2.1). The stored quotes in
// difference*.js name the phrases where the standard translation departs
// from the literal one, but those phrases include unchanged context words
// (e.g. 97:1 "…নাযিল করেছি" is identical on both sides). Highlighting the
// whole phrase marked identical words yellow, which is wrong. So: within
// the quoted phrases, highlight only words that actually differ between
// the literal and standard text (word-level LCS diff). A word that appears
// identically in the other text is never highlighted, except words inside
// brackets/parentheses, which are explicit additions by the translator.
function diffNormWord(w) {
  let s = String(w).normalize("NFC")
    .replace(/\u09af\u09bc/g, "\u09df").replace(/\u09a1\u09bc/g, "\u09dc").replace(/\u09a2\u09bc/g, "\u09dd")
    .replace(/[\u200c\u200d]/g, "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[’‘]/g, "'");
  s = s.replace(/^[^a-z0-9\u0980-\u09ff']+|[^a-z0-9\u0980-\u09ff']+$/g, "");
  return s;
}
const diffTokens = (t) => String(t || "").split(/\s+/).filter(Boolean)
  .map((raw) => ({ raw, norm: diffNormWord(raw) }));
function diffLcs(a, b) {
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    dp[i][j] = (a[i].norm && a[i].norm === b[j].norm)
      ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ma = new Set(), mb = new Set(), pairs = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i].norm && a[i].norm === b[j].norm) { ma.add(i); mb.add(j); pairs.push([i, j]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
  }
  return [ma, mb, pairs];
}
const diffWordEq = (a, b) => a === b ||
  (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));
function diffQuoteRanges(toks, quote) {
  const ranges = [];
  const segs = String(quote || "").split(/…|\.\.\.|\//)
    .map((x) => x.trim()).filter((x) => x.length >= 3);
  const wordIdx = toks.map((t, i) => (t.norm ? i : -1)).filter((i) => i >= 0);
  for (const seg of segs) {
    const st = diffTokens(seg.replace(/^[“"']|[”"']$/g, "")).filter((t) => t.norm);
    if (!st.length) continue;
    let done = false;
    outer: for (let i = 0; i + st.length <= wordIdx.length; i++) {
      for (let k = 0; k < st.length; k++)
        if (!diffWordEq(toks[wordIdx[i + k]].norm, st[k].norm)) continue outer;
      ranges.push([wordIdx[i], wordIdx[i + st.length - 1] + 1]);
      done = true; break;
    }
    if (!done) {
      // Quote may differ slightly from the printed text (extra suffix, a
      // skipped word, joined punctuation). Align segment words in order
      // and use the span they cover, if most of them match.
      const wt = wordIdx.map((i) => toks[i]);
      const n = st.length, m = wt.length;
      const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
        dp[i][j] = diffWordEq(st[i].norm, wt[j].norm)
          ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      const pairs = []; let i = 0, j = 0;
      while (i < n && j < m) {
        if (diffWordEq(st[i].norm, wt[j].norm)) { pairs.push(j); i++; j++; }
        else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
      }
      const need = st.length <= 2 ? st.length : Math.ceil(st.length / 2);
      if (pairs.length >= need && pairs.length) {
        const span = pairs[pairs.length - 1] - pairs[0] + 1;
        if (span <= st.length * 2 + 3)
          ranges.push([wordIdx[pairs[0]], wordIdx[pairs[pairs.length - 1]] + 1]);
      }
    }
  }
  return ranges;
}
// Returns [literalHtml, standardHtml] with <mark> only on differing words.
function diffHighlight(litText, stdText, litQuote, stdQuote) {
  const A = diffTokens(litText), B = diffTokens(stdText);
  const [ma, mb, pairs] = diffLcs(A, B);
  const qa = diffQuoteRanges(A, litQuote), qb = diffQuoteRanges(B, stdQuote);
  const inR = (ranges, i) => ranges.some(([s, e]) => i >= s && i < e);
  const normsA = new Set(A.map((t) => t.norm).filter(Boolean));
  const normsB = new Set(B.map((t) => t.norm).filter(Boolean));
  const bracketed = (toks) => {
    let depth = 0;
    return toks.map((t) => {
      const open = (t.raw.match(/[[(]/g) || []).length;
      const close = (t.raw.match(/[\])]/g) || []).length;
      const inside = depth > 0 || open > 0;
      depth = Math.max(0, depth + open - close);
      return inside;
    });
  };
  const brA = bracketed(A), brB = bracketed(B);
  // v3.52.3: an unmatched (LCS) occurrence inside the quote IS a
  // difference even when the same word also occurs elsewhere in the
  // other text (direction/passive/number/person changes repeat words);
  // the old norms-set check suppressed exactly those highlights.
  let litHi = A.map((t, i) => i).filter((i) =>
    A[i].norm && inR(qa, i) && !ma.has(i));
  let stdHi = B.map((t, i) => i).filter((i) =>
    B[i].norm && inR(qb, i) && !mb.has(i));
  // If only one side got highlights (quote given for one side/language
  // only), highlight the other side's counterpart words: those between
  // the same matched anchors that surround the highlighted run.
  const counterpart = (hi, fromSide) => {
    const out = new Set(), runs = [];
    for (const i of hi) {
      if (runs.length && i === runs[runs.length - 1][1]) runs[runs.length - 1][1] = i + 1;
      else runs.push([i, i + 1]);
    }
    for (const [s0, e0] of runs) {
      let lo = -1, hiB = Infinity;
      for (const [ai, bi] of pairs) {
        const f = fromSide === "A" ? ai : bi, t = fromSide === "A" ? bi : ai;
        if (f < s0) lo = Math.max(lo, t);
        if (f >= e0) hiB = Math.min(hiB, t);
      }
      const start = lo + 1;
      const end = hiB === Infinity ? (fromSide === "A" ? B.length : A.length) : hiB;
      for (let i = start; i < end; i++) out.add(i);
    }
    return out;
  };
  if (!litHi.length && stdHi.length) {
    const cp = counterpart(stdHi, "B");
    litHi = A.map((t, i) => i).filter((i) =>
      cp.has(i) && A[i].norm && !ma.has(i));
  }
  if (!stdHi.length && litHi.length) {
    const cp = counterpart(litHi, "A");
    stdHi = B.map((t, i) => i).filter((i) =>
      cp.has(i) && B[i].norm && !mb.has(i));
  }
  const render = (toks, hi) => {
    const set = new Set(hi);
    let html = "", open = false;
    toks.forEach((t, i) => {
      if (i) html += " ";
      if (set.has(i) && !open) { html += "<mark>"; open = true; }
      if (!set.has(i) && open) { html = html.slice(0, -1) + "</mark> "; open = false; }
      html += esc(t.raw);
    });
    if (open) html += "</mark>";
    return html;
  };
  return [render(A, litHi), render(B, stdHi)];
}
function renderDiffHome() {
  const btn = $("diffListBtn"), box = $("diffList");
  if (!btn || !box) return;
  const keys = Object.keys(window.DIFF || {})
    .sort((a, b) => { const [as, aa] = a.split(":").map(Number), [bs, ba] = b.split(":").map(Number);
      return as - bs || aa - ba; });
  if (!keys.length) { btn.classList.add("hidden"); return; }
  btn.classList.remove("hidden");
  btn.innerHTML = `<span class="opt-icon" aria-hidden="true">⚠</span><span class="opt-main">পার্থক্যের আয়াত</span><span class="opt-sub">শুধু পার্থক্য চিহ্নিত ${bnNum(keys.length)}টি আয়াত</span>`;
  // Lazy + paginated (QA bug 16): building 6095 buttons at boot slowed
  // weak phones. List builds only when the panel opens, 120 at a time.
  let diffShown = 0;
  const drawDiff = () => {
    diffShown = Math.min(keys.length, diffShown + 120);
    box.innerHTML = `<p class="search-count">যেসব আয়াতে সাধারণ অনুবাদ আক্ষরিক নয়, সেগুলো। চাপ দিলে ওই আয়াতে যাবে। পুরো কোরআন যাচাই করে এই তালিকা করা হয়েছে। প্রথম ${bnNum(diffShown)}টি / মোট ${bnNum(keys.length)}টি:</p>` +
      keys.slice(0, diffShown).map((key) => {
        const [sn, an] = key.split(":").map(Number);
        const s = surahs.find((x) => x.n === sn);
        const d = window.DIFF[key];
        return `<button class="search-hit diff-hit" data-diff-hit="${key}">
          <span class="ayah-ref">সূরা ${s ? esc(s.bn) : ""} ${bnNum(sn)}:${bnNum(an)}</span>
          <span class="diff-cats">${diffCatLabels(d).map((c) => `<span class="diff-cat">${esc(c)}</span>`).join("")}</span>
          <span class="hit-snippet">${esc(d.why || "")}</span>
        </button>`;
      }).join("") +
      (diffShown < keys.length
        ? `<button class="search-more" id="diffMoreBtn" type="button">আরো দেখাও (বাকি ${bnNum(keys.length - diffShown)}টি)</button>` : "");
    box.querySelectorAll("[data-diff-hit]").forEach((b) =>
      b.addEventListener("click", () => {
        setActiveHit(b);
        const [sn, an] = b.dataset.diffHit.split(":").map(Number);
        closeSidebarForNav();
        openSurah(sn, an);
      }));
    const more = $("diffMoreBtn");
    if (more) more.addEventListener("click", drawDiff);
    applyActiveHit(box);
  };
  window.__drawDiffList = () => { if (!diffShown) drawDiff(); };
  btn.onclick = () => openPanel("diff");
}
function openDiffPopup(ayahN) {
  const d = currentData[ayahN];
  if (!d || !d.diff) return;
  const diff = d.diff;
  const cmp = (label, litText, stdText, lang) => {
    const [litHtml, stdHtml] = diffHighlight(litText, stdText, diff.lit, diff.std);
    return `
    <div class="label">${label}</div>
    <div class="cmp-grid">
      <div class="cmp-box cmp-lit"><div class="cmp-head">আক্ষরিক</div>
        <p${lang ? ` lang="${lang}"` : ""}>${litHtml}</p></div>
      <div class="cmp-box cmp-std"><div class="cmp-head">সাধারণ অনুবাদ</div>
        <p${lang ? ` lang="${lang}"` : ""}>${stdHtml}</p></div>
    </div>`;
  };
  openModal(`
    <h3>⚠ পার্থক্য আছে</h3>
    <p class="modal-sub">সূরা ${esc(d.surah.bn)} · আয়াত ${bnNum(ayahN)} — সাধারণ অনুবাদে আক্ষরিক থেকে পার্থক্য</p>
    <div class="diff-cats big">${diffCatLabels(diff).map((c) => `<span class="diff-cat">${esc(c)}</span>`).join("")}</div>
    <p class="shan-text">${wrapArabicText(esc(diff.why || ""))}</p>
    ${cmp("বাংলা — আক্ষরিক বনাম তাইসিরুল কুরআন", d.litBn || d.fields.bn, d.bnGeneral || "", "")}
    ${cmp("English — literal vs Saheeh International", d.litEn || d.fields.en, d.enGeneral || "", "en")}
    <p class="credit">হলুদ দাগে শুধু পার্থক্যের শব্দগুলো দেখানো হয়েছে — দুই অনুবাদে একই শব্দে দাগ নেই। আক্ষরিক অনুবাদে আরবির কাল, বাচ্য ও শব্দ ঠিক যেমন আছে তেমনই রাখা হয়েছে।</p>
    <div class="modal-actions"><button id="diffCloseBtn" class="primary-btn">বন্ধ করো</button></div>`,
    { kind: "diff", ayah: ayahN });
  $("diffCloseBtn").onclick = closeModal;
}

function renderProgress() {
  const total = 6236;
  const done = Object.keys(window.LITERAL).length;
  const pct = (done / total * 100).toFixed(1);
  const completeNames = window.LITERAL_COMPLETE
    .map((n) => { const s = surahs.find((x) => x.n === n); return s ? `${bnNum(n)}. ${s.bn}` : bnNum(n); })
    .join(" · ");
  const ringC = 2 * Math.PI * 30;
  const ringOff = ringC * (1 - done / total);
  const html = `<div class="progress-top">
      <div class="progress-ring" aria-hidden="true">
        <svg viewBox="0 0 72 72"><circle class="ring-bg" cx="36" cy="36" r="30"></circle><circle class="ring-fg" cx="36" cy="36" r="30" stroke-dasharray="${ringC.toFixed(1)}" stroke-dashoffset="${ringOff.toFixed(1)}"></circle></svg>
        <span class="progress-pct">${bnNum(pct)}%</span>
      </div>
      <div class="progress-main">
        <div class="progress-head"><span>বাংলা অনুবাদের অগ্রগতি</span><strong>${bnNum(done)} / ${bnNum(total)} আয়াত</strong></div>
        <div class="progress-bar"><div class="progress-fill" style="width:${Math.max(pct, 1)}%"></div></div>
      </div>
    </div>
    <p class="progress-sub">আলহামদুলিল্লাহ — পুরো কোরআনের সকল সূরার সকল আয়াতের বাংলা অনুবাদ সম্পূর্ণ।</p>
    <p class="progress-sub">⚠ সাধারণ অনুবাদে আক্ষরিক থেকে পার্থক্য পাওয়া গেছে এমন আয়াত: <strong>${bnNum(diffCount())}টি</strong> (পুরো কোরআনের ${bnNum(done)} আয়াত যাচাই করে)।</p>`;
  const box = $("progressBox"); if (box) box.innerHTML = html;
  const about = $("aboutProgress");
  if (about) about.innerHTML = `<strong>বাংলা অনুবাদ সম্পূর্ণ: ${bnNum(done)} / ${bnNum(total)} আয়াত (${bnNum(pct)}%)।</strong> মূল বাংলা অনুবাদ আক্ষরিকভাবে আরবির অর্থ, টেন্স ও সর্বনাম অনুযায়ী। সাধারণ অনুবাদে পার্থক্য চিহ্নিত আয়াত: ${bnNum(diffCount())}টি।`;
}

/* Header title (v3.40.1): inside a surah the top bar shows the surah
   name (e.g. সূরা আলাক) instead of আক্ষরিক কোরআন, so while scrolling
   deep into ayahs he always knows which surah he is reading. Home (and
   panels/about) show আক্ষরিক কোরআন again. Title/logo click still goes
   home from anywhere (goHomeFromTitle). */
function updateHeaderTitle(view) {
  const t = $("appTitle");
  if (!t) return;
  if (view === "readerView" && currentSurah) {
    const s = surahs.find((x) => x.n === currentSurah);
    t.textContent = s ? `সূরা ${s.bn}` : "আক্ষরিক কোরআন";
  } else {
    t.textContent = "আক্ষরিক কোরআন";
  }
}
function show(view, scrollY = 0) {
  ["homeView", "readerView", "aboutView", "panelView"].forEach((v) => $(v).classList.toggle("hidden", v !== view));
  updateHeaderTitle(view);
  $("backBtn").classList.toggle("hidden", view === "homeView");
  document.body.classList.toggle("not-home", view !== "homeView");
  currentView = view;
  if (scrollY !== null) window.scrollTo(0, scrollY);
  updateStickyOffset();
}

/* ---------- Sidebar drawer ----------
   Options live in a left drawer so home opens straight onto search +
   surah list. Opening pushes a history entry, so the phone back button
   closes the drawer first (same pattern as modals). */
let sidebarOpen = false;
function setSidebarUi(open) {
  sidebarOpen = open;
  const bar = $("sidebar"), bd = $("sidebarBackdrop"), btn = $("menuBtn");
  if (bar) { bar.classList.toggle("open", open); bar.setAttribute("aria-hidden", String(!open)); }
  if (bd) bd.classList.toggle("open", open);
  if (btn) btn.setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("sidebar-open", open);
}
function openSidebar() {
  if (sidebarOpen) return;
  const base = (history.state && history.state.app) ? history.state
    : { app: true, view: "home", scrollY: window.scrollY };
  history.pushState({ ...base, sidebar: true, scrollY: window.scrollY }, "", navUrl(base));
  setSidebarUi(true);
  const close = $("sidebarCloseBtn"); if (close) close.focus({ preventScroll: true });
}
function closeSidebar() {
  if (!sidebarOpen) return;
  if (history.state && history.state.sidebar && !history.state.modal) history.back();
  else setSidebarUi(false);
}
/* Navigating to a surah from inside the drawer: drop the sidebar flag
   from the current entry first, so phone back from the reader returns
   home instead of reopening the drawer. */
function closeSidebarForNav() {
  if (!sidebarOpen) return;
  setSidebarUi(false);
  const st = history.state;
  if (st && st.sidebar) {
    const { sidebar, ...rest } = st;
    try { history.replaceState(rest, "", navUrl(rest)); } catch (e) {}
  }
}

/* ---------- Option panels (outside the sidebar) ----------
   Sidebar always shows options only. Picker / bookmarks / difference
   list / data open as their own main view, so phone back returns to
   wherever he was (home or the open surah). */
const PANEL_TITLES = {
  picker: "সূরা ও আয়াত বেছে যাও",
  bookmarks: "আমার বুকমার্ক",
  diff: "পার্থক্যের আয়াত",
  data: "ডাটা এক্সপোর্ট / ইমপোর্ট",
  offline: "অফলাইন ডাউনলোড",
};
const PANEL_KINDS = ["picker", "bookmarks", "diff", "data", "offline"];
function validPanel(kind) { return PANEL_KINDS.includes(kind) ? kind : null; }
function showPanelUi(kind, scrollY = 0) {
  kind = validPanel(kind);
  if (!kind) { goHome(0); return; }
  currentPanel = kind;
  if (kind === "picker" && typeof syncPickerToCurrent === "function") syncPickerToCurrent();
  $("panelTitle").textContent = PANEL_TITLES[kind] || "";
  $("pickerPanel").classList.toggle("hidden", kind !== "picker");
  document.querySelector(".bookmark-panel").classList.toggle("hidden", kind !== "bookmarks");
  if (kind === "bookmarks") {
    $("bookmarkTools").classList.remove("hidden");
    $("bookmarkFolders").classList.remove("hidden");
    $("bookmarkList").classList.remove("hidden");
    renderBookmarksHome();
  }
  $("diffList").classList.toggle("hidden", kind !== "diff");
  if (kind === "diff" && window.__drawDiffList) window.__drawDiffList();
  $("dataPanel").classList.toggle("hidden", kind !== "data");
  $("offlinePanel").classList.toggle("hidden", kind !== "offline");
  if (kind === "offline") renderOfflinePanel();
  show("panelView", scrollY);
}
function openPanel(kind) {
  kind = validPanel(kind);
  if (!kind) return;
  closeSidebarForNav();
  if (currentView === "panelView" && history.state && history.state.panel === kind) return;
  pushNav({ view: "panel", panel: kind });
  showPanelUi(kind, 0);
  savePlace("panel");
}

/* ---------- Sticky-bar-aware scrolling ----------
   The topbar and the reader font bar are sticky; scrolling an ayah to the
   very top of the viewport hides its Arabic under them. Measure both bars
   at runtime (heights vary with screen width / font settings) and land the
   ayah card fully below them with a small gap. */
let cachedSticky = 140;
function stickyOffset() { return cachedSticky; }
function measureSticky() {
  const topbar = document.querySelector(".topbar");
  const toolbar = document.querySelector(".reader-toolbar");
  let h = topbar ? topbar.offsetHeight : 0;
  if (currentView === "readerView" && toolbar) h += toolbar.offsetHeight;
  cachedSticky = h + 14;
  return cachedSticky;
}
function updateStickyOffset() {
  const topbar = document.querySelector(".topbar");
  if (topbar) document.documentElement.style.setProperty("--topbar-h", topbar.offsetHeight + "px");
  const toolbar = document.querySelector(".reader-toolbar");
  if (toolbar) document.documentElement.style.setProperty("--fontbar-h", toolbar.offsetHeight + "px");
  document.documentElement.style.setProperty("--sticky-offset", measureSticky() + "px");
}
let landingUntil = 0; // programmatic jump in progress: read-tracking waits
window.__aqLandingUntil = () => landingUntil;
let landingToken = 0;
function scheduleLanding(ayahN, flash, seq) {
  // Land EXACTLY on the ayah, then re-land as fonts/layout settle.
  // (v3.37.0: content-visibility estimated card heights made deep links
  // in long surahs land several ayahs early — 2:255 showed 2:249 — and
  // the wrong ayah was then saved as last-read. Card heights are real
  // now and landing repeats until layout is stable; a manual scroll
  // cancels the repeats so the page never yanks away from the reader.)
  const token = ++landingToken;
  landingUntil = Date.now() + 1600;
  const land = () => {
    if (token !== landingToken) return;
    if (seq != null && seq !== openSeq) return;
    if (currentView !== "readerView") return;
    scrollToAyah(ayahN, "auto", flash);
    const sel = $("readerAyahSelect");
    if (sel) sel.value = String(ayahN);
  };
  const cancel = () => { if (token === landingToken) landingToken++; cleanup(); };
  const cleanup = () => {
    window.removeEventListener("touchstart", cancel);
    window.removeEventListener("wheel", cancel);
    window.removeEventListener("keydown", cancel);
  };
  window.addEventListener("touchstart", cancel, { passive: true });
  window.addEventListener("wheel", cancel, { passive: true });
  window.addEventListener("keydown", cancel);
  requestAnimationFrame(land);
  [120, 350, 700, 1200].forEach((ms) => setTimeout(land, ms));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(land);
  setTimeout(cleanup, 1800);
}
function scrollToAyah(ayahN, behavior = "smooth", flash = false) {
  const el = $("ayah-" + ayahN);
  if (!el) return false;
  updateStickyOffset();
  const rect = el.getBoundingClientRect();
  let y = rect.top + window.scrollY - stickyOffset();
  // While the floating player is open, keep the whole card above it when
  // it fits between the sticky bars and the player (laptop screenshot:
  // the player covered the translation). Taller cards still start below
  // the sticky bars so reading begins at the top.
  if (document.body.classList.contains("player-active")) {
    const panel = document.querySelector(".player-panel");
    const playerH = panel ? panel.offsetHeight + 20 : 150;
    const visibleH = window.innerHeight - stickyOffset() - playerH;
    if (rect.height <= visibleH)
      y = rect.bottom + window.scrollY - (window.innerHeight - playerH - 10);
  }
  window.scrollTo({ top: Math.max(0, y), behavior });
  if (flash) {
    el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 2200);
  }
  return true;
}

/* ---------- History (phone back button) ----------
   Every in-app screen is a history entry, so the Android back button and
   the in-app back arrow behave the same: modal -> reader -> home.
   Home itself gets no dummy entry, so back from home exits normally. */
function navUrl(state) {
  if (!state) return location.pathname;
  if (state.view === "reader")
    return `#surah-${state.surah}${state.ayah ? "-" + state.ayah : ""}`;
  if (state.view === "about") return "#about";
  if (state.view === "panel" && validPanel(state.panel)) return "#panel-" + state.panel;
  return location.pathname;
}
function saveScroll() {
  const st = history.state;
  if (st && st.app) {
    try { history.replaceState({ ...st, scrollY: window.scrollY }, "", navUrl(st)); } catch (e) {}
  }
}
function pushNav(state) {
  if (currentView === "homeView") homeScrollY = window.scrollY;
  saveScroll();
  history.pushState({ app: true, scrollY: 0, ...state }, "", navUrl(state));
}
function replaceNav(state) {
  history.replaceState({ app: true, scrollY: window.scrollY, ...state }, "", navUrl(state));
}
function goHome(scrollY = 0, glow = false, forceTop = false) {
  closeModalUi();
  // Home URL must not keep #surah-… or reload reopens the surah (QA 7).
  try {
    const st = history.state;
    if (location.hash) history.replaceState(
      st && st.app ? { ...st, view: "home" } : { app: true, view: "home", scrollY: scrollY || 0 },
      "", location.pathname);
  } catch (e) {}
  const q = $("searchInput") ? $("searchInput").value : "";
  renderList(q); // refresh per-surah reading % after reading
  const fromSearch = !!(glow && searchReturn && q.trim() === searchReturn.q);
  const target = forceTop ? 0 : fromSearch ? searchReturn.scrollY
    : (scrollY != null && scrollY > 0 ? scrollY : (homeScrollY || 0));
  show("homeView", target);
  if (fromSearch) restoreSearchReturn();
  else if (glow && homeAnchorSurah) glowLastSurah();
  renderContinue();
  renderBookmarksHome();
  setTimeout(() => savePlace("home"), 400);
  if (target > 0 || (glow && homeAnchorSurah)) {
    // Re-apply after layout/fonts settle; if still far from the tapped
    // surah card, land on that card instead of the top of the list.
    // Runs even when target is 0 (deep-link/restore back, QA bug 7).
    const restore = () => {
      if (currentView !== "homeView") return;
      window.scrollTo(0, target);
      if (homeAnchorSurah && !q.trim() && !fromSearch) {
        const card = document.querySelector(`[data-surah="${homeAnchorSurah}"]`);
        if (card) {
          const r = card.getBoundingClientRect();
          if (r.bottom < 0 || r.top > window.innerHeight)
            window.scrollTo(0, Math.max(0, r.top + window.scrollY - stickyOffset()));
        }
      }
    };
    requestAnimationFrame(restore);
    setTimeout(restore, 80);
    setTimeout(restore, 300);
  }
}
/* Header title/logo + ⌂ হোম button (v3.32.1): go straight home from
   anywhere — open surah, option panel, about, or with the sidebar
   open (sidebar title does the same). Home scroll position and the
   last-selected surah glow are preserved exactly like phone back. */
function goHomeFromTitle() {
  if (currentView === "homeView" && !sidebarOpen && !modalOpen) {
    const inp = $("searchInput");
    const box = $("searchResults");
    const searching = (inp && inp.value.trim()) ||
      (box && !box.classList.contains("hidden") && box.innerHTML.trim());
    if (!searching) { homeScrollY = 0; window.scrollTo({ top: 0, behavior: "smooth" }); return; } // হোম বাটন: একদম উপরে
    // Search results are showing on the home view: হোম must clear the
    // search and land on the plain home list at the top (v3.36.0 fix).
    searchSeq++; clearTimeout(searchTimer); searchReturn = null;
    if (inp) inp.value = "";
    if (box) { box.innerHTML = ""; box.classList.add("hidden"); }
    syncSearchClear();
    homeScrollY = 0;
    replaceNav({ view: "home", scrollY: 0 });
    renderList("");
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  const fromReader = currentView === "readerView";
  openSeq++; // cancel any pending async surah load
  setSidebarUi(false);
  closeModalUi();
  homeScrollY = 0;
  replaceNav({ view: "home", scrollY: 0 });
  goHome(0, false, true); // হোম বাটন/শিরোনাম: উপরে; ব্রাউজার ব্যাক আলাদা (onPopState)
}
function openAbout() {
  if (currentView === "aboutView") return;
  pushNav({ view: "about" });
  show("aboutView", 0);
}
function reopenModalFromState(st) {
  if (!st.modalKind || !st.modalAyah) return;
  reopeningModal = true;
  try {
    if (st.modalKind === "copy") openCopyPopup(st.modalAyah);
    else if (st.modalKind === "shan") openShanPopup(st.modalAyah);
    else if (st.modalKind === "tafsir") openTafsirPopup(st.modalAyah);
    else if (st.modalKind === "diff") openDiffPopup(st.modalAyah);
    else if (st.modalKind === "share") openSharePopup(st.modalAyah);
    else if (st.modalKind === "image") openImagePopup(st.modalAyah);
  } finally { reopeningModal = false; }
}
function onPopState(e) {
  const st = e.state;
  if (!st || !st.app) { // entry from before the app: show home, never trap
    setSidebarUi(false);
    openSeq++;
    goHome(0);
    return;
  }
  if (st.sidebar && !st.modal) {
    // Back from a modal opened inside the drawer, or forward into the
    // drawer entry: drawer stays/opens, underlying view unchanged.
    if (modalOpen) closeModalUi();
    setSidebarUi(true);
    return;
  }
  if (sidebarOpen && !st.modal) {
    // Phone back closed the drawer; stay on the same view/scroll.
    setSidebarUi(false);
    if ((st.view === "home" && currentView === "homeView") ||
        (st.view === "reader" && currentView === "readerView" && renderedSurah === st.surah) ||
        (st.view === "about" && currentView === "aboutView") ||
        (st.view === "panel" && currentView === "panelView")) return;
  }
  if (st.modal) { // forward button back into a popup
    if (st.view === "reader" && renderedSurah !== st.surah) {
      openSurah(st.surah, st.ayah || undefined, { push: false, scrollY: st.scrollY })
        .then(() => reopenModalFromState(st));
    } else {
      show(st.view === "about" ? "aboutView" : st.view === "reader" ? "readerView" : "homeView",
        st.scrollY || 0);
      if (!modalOpen) reopenModalFromState(st);
    }
    return;
  }
  if (modalOpen) closeModalUi();
  if (st.view === "panel") {
    openSeq++;
    if (validPanel(st.panel)) showPanelUi(st.panel, st.scrollY || 0);
    else goHome(0);
  } else if (st.view === "home") {
    openSeq++;
    goHome(st.scrollY != null && st.scrollY > 0 ? st.scrollY : (homeScrollY || 0), currentView === "readerView");
  } else if (st.view === "about") {
    openSeq++;
    show("aboutView", st.scrollY || 0);
  } else if (st.view === "reader") {
    if (renderedSurah === st.surah) {
      show("readerView", st.scrollY || 0);
    } else {
      openSurah(st.surah, st.ayah || undefined, { push: false, scrollY: st.scrollY });
    }
  }
}

/* ---------- Surah row cute glow animation (v3.32.0) ----------
   The LAST touched / hovered / opened surah row keeps animating
   (gold shimmer sweep, pulsing glow, gentle breathing, sparkles)
   even after the finger lifts or the mouse moves away — until
   another row is touched/hovered. Mouse hover moves the glow to
   the row under the cursor. Remembered across list re-renders and
   app reopen (localStorage). rAF-throttled, class toggles only,
   only one row animates at a time (no scroll lag). */
let activeSurahRow = (() => {
  try { const n = Number(localStorage.getItem("aq-active-surah")); return n >= 1 && n <= 114 ? n : null; }
  catch (e) { return null; }
})();
let touchRaf = 0;
function setActiveSurah(card, x, y) {
  if (!card) return;
  const n = Number(card.dataset.surah);
  if (activeSurahRow === n && card.classList.contains("surah-active")) return;
  if (x != null && y != null) {
    const r = card.getBoundingClientRect();
    card.style.setProperty("--tx", ((x - r.left) / r.width * 100).toFixed(1) + "%");
    card.style.setProperty("--ty", ((y - r.top) / r.height * 100).toFixed(1) + "%");
  }
  document.querySelectorAll(".surah-card.surah-active").forEach((c) => {
    if (c !== card) c.classList.remove("surah-active");
  });
  activeSurahRow = n;
  try { localStorage.setItem("aq-active-surah", String(n)); } catch (e) {}
  card.classList.add("surah-active");
}
function applyActiveSurahRow() {
  if (!activeSurahRow) return;
  const card = document.querySelector(`#surahList [data-surah="${activeSurahRow}"]`);
  if (card) card.classList.add("surah-active");
}
function initSurahTouch() {
  const list = $("surahList");
  if (!list) return;
  const at = (x, y) => {
    const el = document.elementFromPoint(x, y);
    return el && el.closest ? el.closest(".surah-card") : null;
  };
  const queue = (x, y) => {
    if (touchRaf) return;
    touchRaf = requestAnimationFrame(() => { touchRaf = 0; setActiveSurah(at(x, y), x, y); });
  };
  list.addEventListener("touchstart", (e) => {
    const t = e.touches[0]; if (t) setActiveSurah(at(t.clientX, t.clientY), t.clientX, t.clientY);
  }, { passive: true });
  /* v3.40.2: no touchmove glow tracking — it churned classes and
     elementFromPoint on every frame while scrolling (jump/lag).
     Touchstart sets the glow; scroll tracking moves reading glow. */
  /* Finger lifted: glow STAYS on the last touched row (no clear). */
  list.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return; // mouse/pen hover
    queue(e.clientX, e.clientY);
  }, { passive: true });
  list.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") return;
    setActiveSurah(at(e.clientX, e.clientY), e.clientX, e.clientY);
  });
  /* Mouse leaving the list: last hovered row keeps animating. */
}
function glowLastSurah() {
  // Back from a surah: last-opened row becomes the glowing row and
  // keeps animating until another row is touched/hovered.
  if (homeAnchorSurah) activeSurahRow = homeAnchorSurah;
  const run = () => { if (currentView === "homeView") applyActiveSurahRow(); };
  requestAnimationFrame(run);
  setTimeout(run, 350); // again after scroll-restore settles
}

/* ---------- Search-hit cute glow animation (v3.35.0) ----------
   Same gold animation as the surah list, for আয়াত খোঁজো results,
   in-surah search results, difference list and bookmarks: the last
   touched / hovered / opened card keeps animating until another card
   is touched. Back from an opened search ayah returns to the same
   results position with that card animating. */
function hitKeyOf(card) {
  if (!card) return null;
  if (card.dataset.hit) return "hit:" + card.dataset.hit;
  if (card.dataset.surahHit) return "surah-hit:" + currentSurah + ":" + card.dataset.surahHit;
  if (card.dataset.diffHit) return "diff:" + card.dataset.diffHit;
  if (card.dataset.bmGo) return "bm:" + card.dataset.bmGo;
  return null;
}
function setActiveHit(card, x, y) {
  if (!card) return;
  if (card.classList.contains("hit-active")) return;
  if (x != null && y != null) {
    const r = card.getBoundingClientRect();
    if (r.width && r.height) {
      card.style.setProperty("--tx", ((x - r.left) / r.width * 100).toFixed(1) + "%");
      card.style.setProperty("--ty", ((y - r.top) / r.height * 100).toFixed(1) + "%");
    }
  }
  document.querySelectorAll(".search-hit.hit-active").forEach((c) => {
    if (c !== card) c.classList.remove("hit-active");
  });
  activeHitKey = hitKeyOf(card);
  card.classList.add("hit-active");
}
function applyActiveHit(box) {
  if (!activeHitKey || !box) return;
  box.querySelectorAll(".search-hit").forEach((c) => {
    if (hitKeyOf(c) === activeHitKey) c.classList.add("hit-active");
  });
}
function initHitTouch() {
  const boxes = ["searchResults", "surahSearchResults", "diffList", "bookmarkList"]
    .map((id) => $(id)).filter(Boolean);
  let raf = 0;
  const at = (x, y) => {
    const el = document.elementFromPoint(x, y);
    const card = el && el.closest ? el.closest(".search-hit") : null;
    return card && boxes.some((b) => b.contains(card)) ? card : null;
  };
  const queue = (x, y) => {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; setActiveHit(at(x, y), x, y); });
  };
  boxes.forEach((box) => {
    box.addEventListener("touchstart", (e) => {
      const t = e.touches[0]; if (t) setActiveHit(at(t.clientX, t.clientY), t.clientX, t.clientY);
    }, { passive: true });
  /* v3.40.2: no touchmove glow tracking — it churned classes and
     elementFromPoint on every frame while scrolling (jump/lag).
     Touchstart sets the glow; scroll tracking moves reading glow. */
    /* Finger lifted / mouse left: glow STAYS on the last touched card. */
    box.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch") return; // mouse/pen hover
      queue(e.clientX, e.clientY);
    }, { passive: true });
    box.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "touch") return;
      setActiveHit(at(e.clientX, e.clientY), e.clientX, e.clientY);
    });
  });
}
function restoreSearchReturn() {
  if (!searchReturn) return;
  const box = $("searchResults");
  const run = () => {
    if (currentView !== "homeView" || !searchReturn) return;
    const card = box ? box.querySelector(`[data-hit="${searchReturn.key}"]`) : null;
    if (!card) return;
    setActiveHit(card);
    window.scrollTo(0, searchReturn.scrollY);
    const r = card.getBoundingClientRect();
    if (r.bottom < stickyOffset() || r.top > window.innerHeight)
      window.scrollTo(0, Math.max(0, r.top + window.scrollY - stickyOffset()));
  };
  if (box && !box.querySelector(`[data-hit="${searchReturn.key}"]`)) {
    // Results were cleared meanwhile: re-run the same search, then land
    // back on the same card. Query + results are preserved for the user.
    liveSearch(searchReturn.q).then(() => { run(); setTimeout(run, 120); });
    return;
  }
  requestAnimationFrame(run);
  setTimeout(run, 80);
  setTimeout(run, 300);
}

/* ---------- Current-ayah cute highlight (v3.38.0) ----------
   Inside a surah, the ayah being read glows like the surah list:
   gold shimmer, pulsing glow, sparkles, gentle breathing, pulsing
   ayah-number pill. It moves to the next ayah as he scrolls; touch /
   mouse hover moves it too and the last touched ayah keeps glowing.
   Playback (.playing, emerald) and search-word highlights (<mark>)
   stay visually separate and keep working on the same card. */
function setReadingAyah(ayahN) {
  // Keep hash ayah in sync while scrolling, so reload/deep-link lands
  // on the ayah actually being read, not the opening ayah (QA bug 2).
  try {
    const st = history.state;
    if (ayahN && st && st.app && st.view === "reader" && !st.modal &&
        st.surah === currentSurah && st.ayah !== ayahN)
      history.replaceState({ ...st, ayah: ayahN, scrollY: window.scrollY },
        "", navUrl({ ...st, ayah: ayahN }));
  } catch (e) {}
  if (!ayahN || readingAyah === ayahN) {
    if (ayahN) { const c = $("ayah-" + ayahN); if (c) c.classList.add("reading-active"); }
    if (ayahN && renderedSurah && typeof trackReadingAyah === "function")
      trackReadingAyah(renderedSurah, ayahN);
    if (typeof refreshTopActionBar === "function") refreshTopActionBar();
    return;
  }
  document.querySelectorAll("#ayahList .ayah.reading-active")
    .forEach((el) => el.classList.remove("reading-active"));
  readingAyah = ayahN;
  const card = $("ayah-" + ayahN);
  if (card) card.classList.add("reading-active");
  const sel = $("readerAyahSelect");
  if (sel && document.activeElement !== sel) sel.value = String(ayahN);
  if (renderedSurah && typeof trackReadingAyah === "function")
    trackReadingAyah(renderedSurah, ayahN);
  if (typeof refreshTopActionBar === "function") refreshTopActionBar();
}
let readingRaf = 0;
let readingTops = null; // cached document tops of ayah cards
function invalidateReadingTops() { try { readingTops = null; } catch (e) {} }
function updateReadingFromScroll() {
  if (currentView !== "readerView" || !readingCards.length) return;
  if (Date.now() < landingUntil) return; // programmatic jump settling
  if (!readingTops || readingTops.length !== readingCards.length) {
    const y = window.scrollY;
    readingTops = readingCards.map((el) => el.getBoundingClientRect().top + y);
  }
  // Reading line: a little below the sticky bars, where his eyes are.
  const line = window.scrollY + stickyOffset() + Math.min(170, window.innerHeight * 0.26);
  let lo = 0, hi = readingTops.length - 1, idx = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (readingTops[mid] <= line) { idx = mid; lo = mid + 1; } else hi = mid - 1;
  }
  const candidate = readingCards[idx];
  if (candidate) setReadingAyah(Number(candidate.id.replace("ayah-", "")));
}
function queueReadingUpdate() {
  if (readingRaf) return;
  readingRaf = requestAnimationFrame(() => { readingRaf = 0; updateReadingFromScroll(); });
}
function initAyahTouch() {
  const list = $("ayahList");
  if (!list) return;
  const at = (x, y) => {
    const el = document.elementFromPoint(x, y);
    const card = el && el.closest ? el.closest("#ayahList .ayah") : null;
    if (card) {
      const n = Number(card.id.replace("ayah-", ""));
      if (touchedAyah !== n) {
        const r = card.getBoundingClientRect();
        if (r.width && r.height) {
          card.style.setProperty("--tx", ((x - r.left) / r.width * 100).toFixed(1) + "%");
          card.style.setProperty("--ty", ((y - r.top) / r.height * 100).toFixed(1) + "%");
        }
      }
      // Touched/hovered card glows on its own class so scroll tracking
      // never steals the glow from the card under his finger/cursor.
      if (touchedAyah !== n) {
        document.querySelectorAll("#ayahList .ayah.ayah-touched")
          .forEach((el) => el.classList.remove("ayah-touched"));
        touchedAyah = n;
      }
      card.classList.add("ayah-touched");
      setReadingAyah(n);
    }
  };
  let raf = 0;
  const queue = (x, y) => {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; at(x, y); });
  };
  list.addEventListener("touchstart", (e) => {
    const t = e.touches[0]; if (t) at(t.clientX, t.clientY);
  }, { passive: true });
  /* v3.40.2: no touchmove tracking while scrolling (see above). */
  /* Finger lifted / mouse left: last touched ayah keeps glowing. */
  list.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return; // mouse/pen hover
    queue(e.clientX, e.clientY);
  }, { passive: true });
  list.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") return;
    at(e.clientX, e.clientY);
  });
}

function renderList(filter = "") {
  // Same fuzzy surah-name matching as the picker: partial or close
  // spellings (রহমা, Rahman, الرحم) still find the surah.
  const clear = filter.trim() ? pickerMatches(filter, true) : [];
  const items = clear.length ? clear : surahs;
  $("surahList").innerHTML = items.map((s) => `
    <li><button class="surah-card" data-surah="${s.n}">
      <span class="surah-num" data-n="${bnNum(s.n)}">${bnNum(s.n)}</span>
      <span class="surah-main">
        <span class="surah-name">সূরা ${s.bn}${s.meaning ? ` <span class="surah-meaning">— ${esc(s.meaning)}</span>` : ""}</span>
        <span class="surah-sub">${bnNum(s.ayahs)} আয়াত <span class="rev-pill">${s.revelation || ""}</span></span>
        <span class="badge-row">${literalBadge(s.n)}</span>
        ${readProgressHtml(s.n)}
      </span>
      <span class="surah-ar" lang="ar">${s.ar}</span>
      <span class="surah-chevron" aria-hidden="true">›</span>
    </button></li>`).join("");
  $("noResult").classList.toggle("hidden", items.length > 0);
  applyActiveSurahRow(); // last touched/opened row keeps its glow
  document.querySelectorAll("[data-surah]").forEach((b) =>
    b.addEventListener("click", () => {
      homeScrollY = window.scrollY;
      homeAnchorSurah = Number(b.dataset.surah);
      setActiveSurah(b);
      openSurah(homeAnchorSurah);
    }));
}

function renderContinue() {
  const btn = $("continueBtn");
  if (!lastRead) { btn.classList.add("hidden"); return; }
  const s = surahs.find((x) => x.n === lastRead.surah);
  if (!s) { btn.classList.add("hidden"); return; }
  const pct = readPct(lastRead.surah);
  btn.innerHTML = `<span class="opt-icon" aria-hidden="true">▶</span>` +
    `<span class="opt-main">সর্বশেষ পড়া</span>` +
    `<span class="opt-sub">সূরা ${esc(s.bn)} · আয়াত ${bnNum(lastRead.ayah)} · এই সূরার ${bnNum(pct)}% পড়া হয়েছে</span>`;
  btn.classList.remove("hidden");
  btn.onclick = () => { closeSidebarForNav(); openSurah(lastRead.surah, lastRead.ayah, { flash: true }); };
}


/* ---------- Home surah + ayah picker ---------- */
let pickerSurah = 1;
const toEnDigits = (s) => String(s ?? "")
  .replace(/[০-৯]/g, (d) => "০১২৩৪৫৬৭৮৯".indexOf(d))
  .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
const SURAH_ALIASES = {
  2: ["বাকরা", "bakara", "baqara"], 9: ["বারাআত", "baraat"],
  17: ["বনি ইসরাইল", "বনী ইসরাঈল", "bani israil"],
  18: ["কাহাফ", "kahaf"], 36: ["ইয়াছিন", "ইয়াসীন", "yasin", "yaseen", "yaasin"],
  55: ["রহমান", "রহমা", "rahman", "rahmaan", "ar rahman"],
  67: ["মুল্ক", "mulk"], 112: ["এখলাস", "ইখলাছ", "ikhlas", "ekhlas"],
};
function foldName(s) {
  let t = normalizeSearch(toEnDigits(s))
    .replace(/['’`\-_।,]/g, " ")
    .replace(/\b(surah|sura|soora)\b/g, " ")
    .replace(/সুরা/g, " ")
    .replace(/\s+/g, " ").trim();
  // Bengali spelling variants people commonly type.
  t = t.replace(/য়/g, "\uE000").replace(/য/g, "জ").replace(/\uE000/g, "য়")
    .replace(/[শষ]/g, "স").replace(/ছ/g, "স").replace(/ণ/g, "ন")
    .replace(/ঈ/g, "ই").replace(/ঊ/g, "উ").replace(/ঐ/g, "এ").replace(/ঔ/g, "ও")
    .replace(/ট/g, "ত").replace(/ঠ/g, "থ").replace(/ড/g, "দ").replace(/ঢ/g, "ধ")
    .replace(/ৎ/g, "ত").replace(/ং/g, "ন").replace(/[ঁঃ়]/g, "");
  // Latin transliteration variants.
  t = t.replace(/q/g, "k").replace(/ph/g, "f")
    .replace(/aa+/g, "a").replace(/ee+/g, "i").replace(/oo+/g, "u")
    .replace(/([a-z])\1+/g, "$1");
  return t.replace(/\s+/g, " ").trim();
}
function bareName(t) {
  return t.replace(/^(আল|আন|আর|আস|আশ|আত|আয|আদ|al|an|ar|as|ash|at|az|ad|ال) ?/, "");
}
function nameSkeleton(t) {
  // Consonant skeleton: রহমা -> রহম, রাহমান -> রহমন, so a partial or
  // vowel-variant spelling still prefix-matches the real name.
  return t.replace(/\s+/g, "")
    .replace(/[অআইঈউঊঋএঐওঔ]/g, "")
    .replace(/[\u09BE-\u09C4\u09C7\u09C8\u09CB\u09CC\u09CD]/g, "")
    .replace(/[aeiouh]/g, "");
}
function editDistance(a, b) {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 2) return 99;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
function isSubsequence(q, t) {
  let i = 0;
  for (const ch of t) if (ch === q[i]) i++;
  return i === q.length;
}
function surahNameVariants(s) {
  const raw = [s.bn, s.meaning || "", s.en, s.ar, ...(SURAH_ALIASES[s.n] || [])];
  const folded = new Set(), skeletons = new Set();
  for (const name of raw) {
    const f = foldName(name);
    for (const v of [f, bareName(f)]) {
      if (!v) continue;
      folded.add(v); folded.add(v.replace(/\s+/g, ""));
      const sk = nameSkeleton(v);
      if (sk) skeletons.add(sk);
    }
  }
  return { folded: [...folded], skeletons: [...skeletons] };
}
function pickerMatches(q, clearOnly) {
  const query = foldName(q);
  if (!query) return surahs.slice();
  const qCompact = query.replace(/\s+/g, "");
  const qBare = bareName(query), qBareCompact = qBare.replace(/\s+/g, "");
  const qSkel = nameSkeleton(qBareCompact);
  const scored = [];
  for (const s of surahs) {
    if (qCompact === String(s.n)) { scored.push({ s, score: 0, dist: 0 }); continue; }
    const { folded, skeletons } = surahNameVariants(s);
    let score = -1, dist = 99;
    const queries = [...new Set([query, qCompact, qBare, qBareCompact])].filter(Boolean);
    for (const name of folded) {
      for (const qq of queries) {
        if (name === qq) score = Math.min(score < 0 ? 1 : score, 1);
        else if (qq.length >= 2 && name.startsWith(qq)) score = Math.min(score < 0 ? 2 : score, 2);
        else if (qq.length >= 2 && name.includes(qq)) score = Math.min(score < 0 ? 3 : score, 3);
        if (qq.length >= 3) {
          const d = Math.min(editDistance(qq, name),
            editDistance(qq, name.slice(0, qq.length)),
            editDistance(qq, name.slice(0, qq.length + 1)));
          dist = Math.min(dist, d);
        }
      }
    }
    if (qSkel.length >= 2) {
      for (const sk of skeletons) {
        if (sk === qSkel) score = Math.min(score < 0 ? 2 : score, 2);
        else if (sk.startsWith(qSkel)) score = Math.min(score < 0 ? 4 : score, 4);
        else if (sk.includes(qSkel)) score = Math.min(score < 0 ? 5 : score, 5);
        else if (qSkel.length >= 3 && isSubsequence(qSkel, sk))
          score = Math.min(score < 0 ? 6 : score, 6);
        if (qSkel.length >= 3)
          dist = Math.min(dist, editDistance(qSkel, sk),
            editDistance(qSkel, sk.slice(0, qSkel.length)));
      }
    }
    // Fuzzy fallback: near-misspellings still surface, ranked by closeness.
    if (score < 0 && qCompact.length >= 3) {
      const limit = qCompact.length >= 6 ? 2 : 1;
      if (dist <= limit) score = 7;
    }
    if (score >= 0) scored.push({ s, score, dist });
  }
  scored.sort((a, b) => a.score - b.score || a.dist - b.dist || a.s.n - b.s.n);
  // When a clear match exists, don't pad the list with fuzzy noise.
  const clear = scored.filter((x) => x.score <= 5);
  // Home list (clearOnly): an ayah-word search must not shrink the
  // surah list to fuzzy noise (v3.52.20); only a clear surah-name
  // match filters it, exact name first (বাকারা -> সূরা বাকারা first).
  if (clearOnly) return clear.slice(0, 24).map((x) => x.s);
  return (clear.length ? clear : scored).slice(0, 24).map((x) => x.s);
}
function pickerLabel(s) { return `${bnNum(s.n)}. সূরা ${s.bn}${s.meaning ? ` — ${s.meaning}` : ""}`; }
function setPickerMsg(msg) { const el = $("pickerMsg"); if (el) el.textContent = msg || ""; }
function updatePickerRange() {
  const s = surahs.find((x) => x.n === pickerSurah);
  const range = $("pickerAyahRange"), input = $("pickerAyahInput");
  if (!s || !range || !input) return;
  range.textContent = `সূরা ${s.bn} — মোট ${bnNum(s.ayahs)}টি আয়াত (১–${bnNum(s.ayahs)})`;
  input.setAttribute("aria-label", `আয়াত নম্বর, ১ থেকে ${bnNum(s.ayahs)}`);
}
function selectPickerSurah(n, opts = {}) {
  const s = surahs.find((x) => x.n === n);
  if (!s) return;
  pickerSurah = n;
  $("pickerSurahInput").value = pickerLabel(s);
  const ayahInput = $("pickerAyahInput");
  const current = parseInt(toEnDigits(ayahInput.value).replace(/\D/g, ""), 10);
  if (!current || current < 1) ayahInput.value = bnNum(1);
  else if (current > s.ayahs) ayahInput.value = bnNum(s.ayahs);
  updatePickerRange();
  setPickerMsg("");
  closePickerList();
  if (opts.focusAyah) { ayahInput.focus(); ayahInput.select(); }
}
function renderPickerList(filter = "") {
  const list = $("pickerSurahList");
  if (!list) return;
  const items = pickerMatches(filter);
  list.innerHTML = items.length ? items.map((s) => `
    <button type="button" class="picker-option${s.n === pickerSurah ? " active" : ""}"
      role="option" aria-selected="${s.n === pickerSurah}" data-picker-surah="${s.n}">
      <span class="picker-opt-num">${bnNum(s.n)}</span>
      <span class="picker-opt-main">
        <span class="picker-opt-name">সূরা ${esc(s.bn)}${s.meaning ? ` <span class="surah-meaning">— ${esc(s.meaning)}</span>` : ""}</span>
        <span class="picker-opt-sub">${esc(s.en)} · ${bnNum(s.ayahs)} আয়াত · ${esc(s.revelation || "")}</span>
      </span>
      <span class="picker-opt-ar" lang="ar">${esc(s.ar)}</span>
    </button>`).join("")
    : '<p class="picker-empty">কোনো সূরা পাওয়া যায়নি। অন্য নাম লিখে খোঁজো।</p>';
  list.querySelectorAll("[data-picker-surah]").forEach((b) =>
    b.addEventListener("click", () => selectPickerSurah(Number(b.dataset.pickerSurah), { focusAyah: true })));
}
function openPickerList(filter) {
  renderPickerList(filter ?? "");
  $("pickerSurahList").classList.remove("hidden");
  $("pickerSurahInput").setAttribute("aria-expanded", "true");
}
function closePickerList() {
  const list = $("pickerSurahList");
  if (list) list.classList.add("hidden");
  const input = $("pickerSurahInput");
  if (input) input.setAttribute("aria-expanded", "false");
}
function parsePickerRef(text) {
  const m = toEnDigits(text).trim().match(/^(\d{1,3})\s*[:：.\-]\s*(\d{1,3})$/);
  return m ? { surah: Number(m[1]), ayah: Number(m[2]) } : null;
}
function pickerGo() {
  const surahText = $("pickerSurahInput").value;
  const ref = parsePickerRef(surahText);
  let surahN = pickerSurah, ayahN;
  if (ref) {
    surahN = ref.surah; ayahN = ref.ayah;
  } else {
    // If he typed a name but did not tap a result, take the best match.
    const typed = surahText.trim();
    const selected = surahs.find((x) => x.n === pickerSurah);
    if (typed && (!selected || typed !== pickerLabel(selected))) {
      const best = pickerMatches(typed)[0];
      if (!best) {
        setPickerMsg("এই নামে কোনো সূরা পাওয়া যায়নি। তালিকা থেকে সূরা বেছে নাও।");
        openPickerList(typed);
        return;
      }
      surahN = best.n;
    }
    ayahN = parseInt(toEnDigits($("pickerAyahInput").value).replace(/\D/g, ""), 10);
  }
  const s = surahs.find((x) => x.n === surahN);
  if (!s) {
    setPickerMsg("সূরার নম্বর ১ থেকে ১১৪-এর মধ্যে হতে হবে।");
    return;
  }
  if (!ayahN || ayahN < 1 || ayahN > s.ayahs) {
    pickerSurah = surahN;
    $("pickerSurahInput").value = pickerLabel(s);
    updatePickerRange();
    setPickerMsg(`সূরা ${s.bn}-তে মোট ${bnNum(s.ayahs)}টি আয়াত আছে। ১ থেকে ${bnNum(s.ayahs)}-এর মধ্যে আয়াত নম্বর দাও।`);
    $("pickerAyahInput").focus();
    $("pickerAyahInput").select();
    return;
  }
  pickerSurah = surahN;
  $("pickerSurahInput").value = pickerLabel(s);
  $("pickerAyahInput").value = bnNum(ayahN);
  updatePickerRange();
  setPickerMsg("");
  closePickerList();
  closeSidebarForNav();
  openSurah(surahN, ayahN, { flash: true });
}
function syncPickerToCurrent() {
  // Picker must not show a stale surah (QA bug 13): sync to the open
  // surah / last-read every time the panel opens.
  const input = $("pickerSurahInput"), ayahInput = $("pickerAyahInput");
  if (!input || !ayahInput || !surahs.length) return;
  const n = currentSurah || (lastRead && lastRead.surah) || pickerSurah || 1;
  const s = surahs.find((x) => x.n === n);
  if (!s) return;
  pickerSurah = s.n;
  input.value = pickerLabel(s);
  ayahInput.value = bnNum(
    (currentSurah === s.n && readingAyah) ||
    (lastRead && lastRead.surah === s.n ? lastRead.ayah : 1));
  updatePickerRange();
  setPickerMsg("");
}
function initPicker() {
  const input = $("pickerSurahInput"), ayahInput = $("pickerAyahInput");
  if (!input || !ayahInput) return;
  const start = (lastRead && surahs.find((x) => x.n === lastRead.surah)) || surahs[0];
  if (start) {
    pickerSurah = start.n;
    input.value = pickerLabel(start);
    ayahInput.value = bnNum(lastRead && lastRead.surah === start.n ? lastRead.ayah : 1);
  }
  updatePickerRange();
  input.addEventListener("focus", () => { input.select(); openPickerList(""); });
  input.addEventListener("input", () => {
    const ref = parsePickerRef(input.value);
    if (ref) {
      const s = surahs.find((x) => x.n === ref.surah);
      if (!s) setPickerMsg("সূরার নম্বর ১ থেকে ১১৪-এর মধ্যে হতে হবে।");
      if (s) {
        pickerSurah = s.n;
        ayahInput.value = bnNum(ref.ayah);
        updatePickerRange();
        setPickerMsg(ref.ayah >= 1 && ref.ayah <= s.ayahs ? ""
          : `সূরা ${s.bn}-তে মোট ${bnNum(s.ayahs)}টি আয়াত আছে। ১ থেকে ${bnNum(s.ayahs)}-এর মধ্যে আয়াত নম্বর দাও।`);
      }
      closePickerList();
      return;
    }
    setPickerMsg("");
    openPickerList(input.value);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (parsePickerRef(input.value)) pickerGo();
      else {
        const best = pickerMatches(input.value)[0];
        if (best) selectPickerSurah(best.n, { focusAyah: true });
        else setPickerMsg("এই নামে কোনো সূরা পাওয়া যায়নি। তালিকা থেকে সূরা বেছে নাও।");
      }
    } else if (e.key === "Escape") {
      closePickerList();
      const s = surahs.find((x) => x.n === pickerSurah);
      if (s) input.value = pickerLabel(s);
    }
  });
  $("pickerSurahToggle").addEventListener("click", () => {
    if ($("pickerSurahList").classList.contains("hidden")) { openPickerList(""); input.focus(); }
    else closePickerList();
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".picker-surah-wrap")) closePickerList();
  });
  ayahInput.addEventListener("input", () => {
    const s = surahs.find((x) => x.n === pickerSurah);
    const v = parseInt(toEnDigits(ayahInput.value).replace(/\D/g, ""), 10);
    if (s && v && (v < 1 || v > s.ayahs))
      setPickerMsg(`সূরা ${s.bn}-তে মোট ${bnNum(s.ayahs)}টি আয়াত আছে। ১ থেকে ${bnNum(s.ayahs)}-এর মধ্যে আয়াত নম্বর দাও।`);
    else setPickerMsg("");
  });
  ayahInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); pickerGo(); }
  });
  $("pickerGoBtn").addEventListener("click", pickerGo);
}

function syncSearchClear() {
  const btn = $("searchClearBtn"), inp = $("searchInput");
  if (btn && inp) btn.classList.toggle("hidden", !inp.value);
}
/* ---------- Live search: Bengali / English / Arabic ---------- */
let searchTimer = null, searchSeq = 0;
function detectLang(q) {
  if (/[\u0600-\u06FF]/.test(q)) return "bn"; // Arabic query: API searches Arabic text; bn keeps Bengali snippets
  if (/[\u0980-\u09FF]/.test(q)) return "bn";
  return "en";
}
/* Full-Quran search index (v3.33.0): built once from the saved surah
   data (Cache Storage offline), covering literal + standard Bengali and
   English, pronunciation, word-by-word and Arabic for all 6236 ayahs.
   No search API needed, so search works with no network. */
let fullIndex = null, fullIndexPromise = null;
function ensureFullIndex() {
  if (fullIndex) return Promise.resolve(fullIndex);
  if (!fullIndexPromise) {
    fullIndexPromise = (async () => {
      const entries = [];
      let next = 1;
      async function worker() {
        while (next <= 114) {
          const n = next++;
          try {
            const res = await fetch(`data/surah-${n}.json`);
            if (!res.ok) continue;
            const data = await res.json();
            for (const [num, indopak, uthmani, bnGen, enGen, words] of data.v || []) {
              const key = `${n}:${num}`;
              const lit = (window.LITERAL || {})[key];
              const fields = [
                lit ? lit.literal : "", (window.LITERAL_EN || {})[key] || "",
                lit ? lit.pron : "",
                lit ? lit.words.map((w) => w[1]).join(" ")
                    : (words || []).map((w) => w[2]).join(" "),
                uthmani || indopak || "", bnGen || "", enGen || "",
                (words || []).map((w) => w[3]).join(" "),
              ];
              entries.push({ key, sn: n, an: num, lit: lit || null, arabic: uthmani || indopak || "",
                // Word cards [arabic, bengali, english] for cross-language
                // search highlight (chest -> সিন্দুক -> التابوت).
                words: (words || []).map((w) => [w[1] || w[0] || "", w[2] || "", w[3] || ""]),
                fields, norm: fields.map(normalizeSearch),
                normExact: fields.map(normalizeExact) });
            }
          } catch (e) { /* missing surah file: search covers the rest */ }
        }
      }
      await Promise.all(Array.from({ length: 8 }, worker));
      entries.sort((a, b) => {
        const [as, aa] = a.key.split(":").map(Number);
        const [bs, ba] = b.key.split(":").map(Number);
        return as - bs || aa - ba;
      });
      fullIndex = entries.length ? entries : null;
      if (!fullIndex) fullIndexPromise = null;
      return fullIndex;
    })();
  }
  return fullIndexPromise;
}
/* Arabic all-forms (lemma) search (v3.42.14): searching any form of a
   word — الصلاة, صلاتي, صلاتهم or সালাত — returns every form of that
   word in the whole Quran, with the true total count (সালাত = ৮৩ বার,
   ৭৮ আয়াতে). Data: Quranic Arabic Corpus morphology, bundled in
   lemma-data.js (window.LEMMA_DATA). Only a single exact word form
   resolves to a lemma; phrases and partial words keep the old search. */
const BN_LEMMA_TERMS = {
  "সালাত": ["الصلاة"], "সলাত": ["الصلاة"], "সালাহ": ["الصلاة"],
  "নামাজ": ["الصلاة"], "নামায": ["الصلاة"],
  "যাকাত": ["الزكاة"], "জাকাত": ["الزكاة"],
  "রোজা": ["الصيام", "الصوم"], "সিয়াম": ["الصيام", "الصوم"], "সওম": ["الصيام", "الصوم"],
  "হজ": ["الحج"], "হজ্জ": ["الحج"], "হাজ্জ": ["الحج"],
  "জান্নাত": ["الجنة"], "জাহান্নাম": ["جهنم"],
  "কোরআন": ["القرآن"], "কুরআন": ["القرآن"],
  "ঈমান": ["الإيمان"], "ইমান": ["الإيمان"], "রহমত": ["الرحمة"],
  "কিতাব": ["الكتاب"],
  "ark": ["التابوت"], // the Ark/chest occurs exactly twice: 2:248, 20:39
  // Concept words resolve to their Arabic lemma (v3.52.20): synonym
  // expansion merged distinct concepts — নফস pulled রূহ ayahs via আত্মা
  // and "মনে করা" via মন, সিরাত = পথ (350 ayahs), সওয়াব found 0,
  // তারা missed তারকা/প্রদীপ ayahs, কিয়ামত missed يوم القيامة ayahs
  // translated দণ্ডায়মান, রূহ missed 2:87 (পবিত্র আত্মা), chest pulled
  // the Ark (20:39). Lemma search returns every form, nothing else.
  "নফস": ["النفس"], "soul": ["النفس"],
  "রূহ": ["الروح"], "রুহ": ["الروح"], "spirit": ["الروح"],
  "সিরাত": ["الصراط"],
  "সওয়াব": ["الثواب"], "ছওয়াব": ["الثواب"], "সোয়াব": ["الثواب"],
  "তারা": ["النجم", "الكوكب", "المصباح"],
  "নক্ষত্র": ["النجم", "الكوكب", "المصباح"],
  "তারকা": ["النجم", "الكوكب", "المصباح"],
  "star": ["النجم", "الكوكب", "المصباح"],
  "কিয়ামত": ["القيامة"], "কেয়ামত": ["القيامة"], "qiyamat": ["القيامة"],
  "chest": ["الصدر"], "বুক": ["الصدر"], "বক্ষ": ["الصدر"],
};
function lemmaQueryVariants(q) {
  const out = new Set();
  const add = (s) => {
    for (const t of [s, s.replace(/ٰ/g, "ا")]) {
      const n = normalizeExact(t);
      if (n.length >= 2) { out.add(n); out.add(n.replace(/ء/g, "")); }
    }
  };
  add(q);
  if (q.endsWith("ة")) add(q.slice(0, -1) + "ت"); // صلاة -> صلات (صلاتهم-এর মূল)
  return [...out].filter((v) => v.length >= 2);
}
function resolveLemmaIds(q) {
  const data = window.LEMMA_DATA;
  if (!data) return null;
  const query = String(q || "").trim();
  // Inflected Bengali (জান্নাতে, কিতাবের, সালাতে, নামাজের…) resolves to
  // the same lemma as the base word, so counts are identical (v3.52.3).
  const bnBase = (() => {
    const nq = normalizeSearch(query);
    for (const k of Object.keys(BN_LEMMA_TERMS)) {
      const nk = normalizeSearch(k);
      if (nq === nk) return k;
      if (nq.startsWith(nk) && ["ে", "তে", "েতে", "এর", "ের", "কে", "র", "য়",
          "গুলো", "গুলোতে", "গুলোর", "সমূহ", "সমূহে", "সমূহের", "দের",
          "টি", "টা", "ই", "ও"].includes(nq.slice(nk.length))) return k;
    }
    return "";
  })();
  const bn = BN_LEMMA_TERMS[query] || BN_LEMMA_TERMS[bnBase];
  const arabicQueries = bn || (/^[\u0600-\u06FF]+$/.test(query) ? [query] : null);
  if (!arabicQueries) return null;
  const ids = new Set();
  for (const aq of arabicQueries) {
    const hits = lemmaQueryVariants(aq)
      .map((v) => data.f[v]).filter(Boolean);
    if (!hits.length) return null;
    const best = Math.min(...hits.map((h) => h[1]));
    hits.filter((h) => h[1] === best).forEach((h) => ids.add(h[0]));
  }
  return ids.size ? [...ids] : null;
}
const lemmaOccCache = new Map();
function lemmaOccurrences(ids) {
  const data = window.LEMMA_DATA;
  const occ = [];
  for (const id of ids) {
    if (!lemmaOccCache.has(id)) {
      const [, forms, rows] = data.l[id];
      const parsed = rows.split(",").map((r) => {
        const [g, fi] = r.split(":").map(Number);
        let rest = g, sn = 1;
        while (sn <= 114 && rest > (surahs[sn - 1] ? surahs[sn - 1].ayahs : 0)) {
          rest -= surahs[sn - 1].ayahs; sn++;
        }
        return { sn, an: rest, form: forms[fi] };
      });
      lemmaOccCache.set(id, parsed);
    }
    occ.push(...lemmaOccCache.get(id));
  }
  return occ.sort((a, b) => a.sn - b.sn || a.an - b.an);
}
function resolveLemmaSearch(q) {
  const ids = resolveLemmaIds(q);
  if (!ids) return null;
  const occ = lemmaOccurrences(ids);
  const byAyah = new Map();
  const numsByAyah = new Map();
  occ.forEach((o, i) => {
    const key = `${o.sn}:${o.an}`;
    if (!byAyah.has(key)) { byAyah.set(key, []); numsByAyah.set(key, []); }
    byAyah.get(key).push(o.form);
    numsByAyah.get(key).push(i + 1); // occurrence number, 1..total (v3.42.15)
  });
  return { ids, occ, byAyah, numsByAyah, totalOcc: occ.length,
    lemmas: ids.map((id) => window.LEMMA_DATA.l[id][0]) };
}
/* Search mode (v3.52.7): "normal" expands synonyms (বেহেশত -> জান্নাত);
   "exact" (হুবহু) searches only the typed text — no synonym, spelling
   variant, transliteration or language swap. Inflection of the same
   word still counts (জান্নাত -> জান্নাতে/জান্নাতের). Mode is remembered
   and shared by home + in-surah search. */
let searchMode = (() => { try {
  return localStorage.getItem("aq-search-mode") === "exact" ? "exact" : "normal";
} catch (e) { return "normal"; } })();
function isExactSearch() { return searchMode === "exact"; }
function syncSearchModeButtons() {
  document.querySelectorAll("[data-search-mode]").forEach((b) => {
    const on = b.dataset.searchMode === searchMode;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  });
}
function setSearchMode(mode) {
  searchMode = mode === "exact" ? "exact" : "normal";
  try { localStorage.setItem("aq-search-mode", searchMode); } catch (e) {}
  syncSearchModeButtons();
  const home = $("searchInput"), inSurah = $("surahSearchInput");
  if (home && home.value.trim().length >= 2) liveSearch(home.value);
  if (inSurah && inSurah.value.trim().length >= 2 &&
      !$("readerView").classList.contains("hidden")) inSurahSearch(inSurah.value);
}
function initSearchMode() {
  syncSearchModeButtons();
  document.querySelectorAll("[data-search-mode]").forEach((b) =>
    b.addEventListener("click", () => setSearchMode(b.dataset.searchMode)));
}
function exactModeButtonHtml() {
  return isExactSearch()
    ? ' <button type="button" class="search-mode-switch" data-switch-mode="normal">সাধারণ খোঁজায় দেখো</button>'
    : ' <button type="button" class="search-mode-switch" data-switch-mode="exact">হুবহু খুঁজো</button>';
}
function wireModeSwitch(box) {
  const b = box.querySelector("[data-switch-mode]");
  if (b) b.addEventListener("click", () => setSearchMode(b.dataset.switchMode));
}
const EXACT_BN_REST = ["ের","ে","কে","তে","েতে","\u09DF","\u09DFের","গুলো","গুলোর","গুলোতে","গুলোকে","সমূহ","সমূহের","সমূহে","সমূহকে","টি","টা","টির","টার","টিকে","রা","দের","দেরকে","ই","ও","র","ি","খানা"];
function exactWordMatch(w, term, last) {
  if (!w || !term) return false;
  if (w === term) return true;
  if (!last || !w.startsWith(term)) return false;
  const rest = w.slice(term.length);
  const script = hlScript(term);
  if (script === "ar") {
    const strip = (x) => x.startsWith("ال") && x.length > 3 ? x.slice(2) : x;
    return strip(w) === strip(term) || rest.length <= 2;
  }
  if (script === "bn") return EXACT_BN_REST.includes(rest);
  return ["s","es","ed","ing"].includes(rest);
}
function exactTextMatch(text, fi, q) {
  const terms = normalizeExact(String(q || "").trim()).split(/[\s-]+/).filter(Boolean);
  if (!terms.length || !text) return false;
  const toks = (fi === 2 ? pronTokens(String(text)) : hlTokens(String(text)))
    .map((t) => t.exactNorm !== undefined ? t.exactNorm : normalizeExact(t.text));
  for (let i = 0; i + terms.length <= toks.length; i++)
    if (terms.every((p, k) => exactWordMatch(toks[i + k], p, k === terms.length - 1)))
      return true;
  return false;
}
/* Multi-word search (v3.52.25): typing several words finds ayahs that
   contain ALL of them, anywhere in the ayah, in any order — মাথা দাড়ি
   finds 20:94 although the words are not side by side (the old search
   treated the whole query as one consecutive phrase, so it found
   nothing). General mode: each word may match approximately — synonym,
   spelling variant, inflection, or its Arabic lemma's every form.
   Exact mode: every typed word must stand in the text exactly
   (inflection of that same word still counts, as before). Ayahs where
   the words stand side by side as a phrase rank first. */
function queryWords(q) {
  return String(q || "").trim().split(/\s+/)
    .map((w) => w.replace(/^[,.;:!?()\[\]{}"“”']+|[,.;:!?()\[\]{}"“”']+$/g, ""))
    .filter((w) => normalizeSearch(w).length >= 1);
}
function multiWordPlan(q) {
  const words = queryWords(q);
  if (words.length < 2) return null;
  if (isExactSearch())
    return { words, exactMode: true, terms: words,
      parts: words.map((word) => ({ word, terms: [word], lemma: null })),
      note: "হুবহু খোঁজা হচ্ছে — সবগুলো শব্দ হুবহু আছে এমন আয়াত" };
  const parts = words.map((word) => ({
    word, terms: expandQuery(word).terms, lemma: resolveLemmaSearch(word),
  }));
  const synNotes = parts.filter((pt) => !pt.lemma && pt.terms.length > 1)
    .map((pt) => `${pt.word} → ${pt.terms[1]}`);
  return { words, exactMode: false, parts,
    terms: [...new Set(parts.flatMap((pt) => pt.terms))],
    note: `সবগুলো শব্দ (${words.join(" + ")}) আছে এমন আয়াত খোঁজা হচ্ছে` +
      (synNotes.length ? ` — সমার্থকসহ: ${synNotes.join(", ")}` : "") };
}
function multiPartMatches(pt, key, fields, getToks, exactMode) {
  if (exactMode)
    return fields.some((f, fi) =>
      fi !== 3 && fi !== 5 && fi !== 6 && fi !== 7 &&
      exactTextMatch(f, fi, pt.word));
  if (pt.lemma) return pt.lemma.byAyah.has(key);
  const seqs = termSeqsOf(pt.terms);
  return fields.some((f, fi) => {
    if (fi === 5 || fi === 6) return false;
    if (fi === 2 && scriptOf(pt.word) === "bn" && pt.terms.length > 1)
      return false;
    return tokensMatchSeqs(getToks(fi), seqs);
  });
}
async function liveSearch(q) {
  const box = $("searchResults");
  const seq = ++searchSeq;
  if (q.trim().length < 2) { box.innerHTML = ""; box.classList.add("hidden"); return; }
  box.classList.remove("hidden");
  const exactMode = isExactSearch();
  const plan = multiWordPlan(q.trim());
  const { terms, note } = plan ? plan : exactMode
    ? { terms: [q.trim()], note: "হুবহু খোঁজা হচ্ছে — সমার্থক ছাড়া" }
    : expandQuery(q.trim());
  const lemma = (exactMode || plan) ? null : resolveLemmaSearch(q.trim());
  if (lemma) {
    // All-forms results need the full index for Arabic + translation of
    // every ayah, so the count is the true whole-Quran count.
    if (!fullIndex) {
      box.innerHTML = searchSkeletonHtml();
      if (typeof ensureOfflineData === "function") ensureOfflineData();
      await ensureFullIndex();
      if (seq !== searchSeq) return;
    }
    if (fullIndex) {
      const byKey = new Map(fullIndex.map((e) => [e.key, e]));
      const hits = [...lemma.byAyah.entries()]
        .map(([key, forms]) => {
          const e = byKey.get(key);
          if (e) e._lemmaForms = forms;
          return e;
        }).filter(Boolean);
      const lemmaNote = `“${q.trim()}” (${lemma.lemmas.join("، ")}) শব্দের সব রূপ খোঁজা হয়েছে`;
      renderSearchHits(box, q, terms, lemmaNote, hits, false, lemma);
      return;
    }
  }
  if (!fullIndex) {
    // Fast path (v3.36.0): show literal-index results instantly instead
    // of waiting for the whole offline-data save + full index build,
    // then re-render with complete results when the index is ready.
    const quick = localSearch(q, terms);
    if (quick.length) renderSearchHits(box, q, terms, note, quick, true);
    else box.innerHTML = searchSkeletonHtml();
    if (typeof ensureOfflineData === "function") ensureOfflineData();
    await ensureFullIndex();
    if (seq !== searchSeq) return;
  }
  const local = localSearch(q, terms);
  if (!local.length) {
    box.innerHTML = exactMode
      ? `<p class="center">হুবহু ‘${esc(q.trim())}’ শব্দটা টেক্সটে পাওয়া যায়নি।</p>` +
        `<p class="center">${exactModeButtonHtml()}</p>`
      : (note ? `<p class="search-count">${esc(note)}</p>` : "") +
        '<p class="center">কোনো আয়াত পাওয়া যায়নি। অন্য শব্দ দিয়ে খোঁজো।</p>';
    wireModeSwitch(box);
    return;
  }
  renderSearchHits(box, q, terms, note, local, false);
}
function searchSkeletonHtml() {
  return '<div class="search-skeleton" aria-label="খোঁজা হচ্ছে">' +
    '<span></span><span></span><span></span></div>';
}
/* Search occurrence numbering (v3.42.15): every found occurrence gets a
   sequential number badge (১ নং, ২ নং…); an ayah containing the word
   more than once shows all its numbers (৫, ৬ নং). Works for Bengali,
   English and Arabic search, home and in-surah. Lemma search numbers
   come from the morphology occurrence list (সালাত ১..৮৩); other search
   counts occurrences of the query terms (incl. synonyms in the query's
   script) in the matching-language field of each ayah. */
function scriptOf(s) {
  return /[\u0980-\u09FF]/.test(s) ? "bn" : /[\u0600-\u06FF]/.test(s) ? "ar" : "en";
}
function occCountIn(text, nterms, pron) {
  // Whole-word counting only (v3.51.2): substring counting counted বুক
  // inside রব্বুকা/বুকমুন/অন্তর্ভুক্ত, inflating বুক to ৪০৫ বার. A term
  // counts only when it IS a word in the text (inflection allowed,
  // exactly as search matching and highlighting decide).
  if (!text || !nterms.length) return 0;
  const seqs = nterms.map((t) => t.split(/[\s-]+/).filter(Boolean))
    .filter((s) => s.length);
  const toks = (pron ? pronTokens(String(text)) : hlTokens(String(text))).map((t) => t.norm);
  let count = 0;
  for (let i = 0; i < toks.length;) {
    const seq = seqs.find((s) => i + s.length <= toks.length &&
      s.every((p, k) => searchTermMatch(toks[i + k], p)));
    if (seq) { count++; i += seq.length; } else i++;
  }
  return count;
}
function hitOccCount(q, terms, textsByScript) {
  const qs = scriptOf(q);
  const nterms = [...new Set((terms || [q])
    .filter((t) => scriptOf(t) === qs)
    .map(normalizeSearch).filter((t) => t.length >= 2))]
    .sort((a, b) => b.length - a.length);
  const texts = textsByScript[qs] || [];
  const primary = occCountIn(texts[0], nterms);
  if (primary) return primary;
  // Matched via pronunciation / word meanings / another field: count
  // there instead so the ayah still gets its number(s), at least ১টি.
  return Math.max(1, ...texts.slice(1).map((t, i) =>
    occCountIn(t, nterms, qs === "bn" && i === 0)));
}
function numBadge(nums) {
  return nums && nums.length
    ? `<span class="hit-num-badge">${nums.map(bnNum).join(", ")} নং</span>` : "";
}
function renderSearchHits(box, q, terms, note, local, partial, lemma) {
  // Assign occurrence numbers across ALL hits first, so numbering
  // continues correctly when more than the first 60 are loaded.
  let totalOcc = 0;
  if (lemma) {
    totalOcc = lemma.totalOcc;
    local.forEach((e) => { e._nums = lemma.numsByAyah.get(e.key) || []; });
  } else {
    let next = 1;
    local.forEach((e) => {
      const f = e.fields || [];
      const texts = { bn: [f[0], f[2], f[3]], en: [f[1], f[7]],
        ar: [e.arabic, f[4]] };
      const plan = multiWordPlan(q);
      const c = plan ? plan.parts.reduce((sum, pt) => sum +
          (pt.lemma ? (pt.lemma.byAyah.get(e.key) || []).length
            : hitOccCount(pt.word, pt.terms, texts)), 0)
        : hitOccCount(q, terms, texts);
      e._nums = Array.from({ length: c }, () => next++);
    });
    totalOcc = next - 1;
  }
  const spellNote = !note && !lemma && !local.some((e) => e.exact)
    ? `<p class="search-count">শব্দটির কাছাকাছি বানান ও রূপ মিলিয়ে খোঁজা হয়েছে</p>` : "";
  let shown = 60;
  const draw = () => {
    const shownLocal = local.slice(0, shown);
    const totalNote =
      `শব্দটি মোট ${bnNum(totalOcc)} বার, ${bnNum(local.length)}টি আয়াতে পাওয়া গেছে` +
      (local.length > shownLocal.length ? ` — প্রথম ${bnNum(shownLocal.length)}টি:` : ":") +
      (partial ? " আরও খোঁজা হচ্ছে…" : "");
    const localHtml = shownLocal.map((e) => {
      const [sn, an] = e.key.split(":").map(Number);
      const sur = surahs.find((x) => x.n === sn);
      // Full ayah always (v3.42.12): full Arabic + full Bengali translation,
      // never a truncated snippet, whichever field matched.
      const snippet = e.lit ? e.lit.literal : (e.fields[5] || e.fields[0] || "");
      const arabic = e.arabic || (e.lit ? e.lit.words.map((w) => w[0]).join(" ") : "");
      const hlTerms = crossHighlight(q,
        [...terms, ...(e._lemmaForms || [])], e.words || [],
        { ar: arabic,
          bn: [snippet, (e.fields || [])[5] || ""],
          en: [(e.fields || [])[1] || (e.fields || [])[6] || "",
               (e.fields || [])[6] || ""],
          all: [arabic, snippet, ...(e.fields || [])].join(" ") }).terms;
      return `<button class="search-hit" data-hit="${sn}:${an}">${numBadge(e._nums)}
        <span class="ayah-ref">সূরা ${sur ? esc(sur.bn) : ""} ${bnNum(sn)}:${bnNum(an)}</span>
        <span class="hit-ar" lang="ar" dir="rtl">${highlightText(arabic, hlTerms)}</span>
        <span class="hit-snippet">${highlightText(snippet, hlTerms)}</span>
      </button>`;
    }).join("");
    const moreHtml = local.length > shownLocal.length
      ? `<button class="search-more" type="button">আরো দেখাও (বাকি ${bnNum(local.length - shownLocal.length)}টি আয়াত)</button>` : "";
    box.innerHTML = (note ? `<p class="search-count">${esc(note)}${exactModeButtonHtml()}</p>` : "") + spellNote +
      `<p class="search-count">${totalNote}</p>` + localHtml + moreHtml;
    wireModeSwitch(box);
    applyActiveHit(box);
    box.querySelectorAll("[data-hit]").forEach((b) =>
      b.addEventListener("click", () => {
        const [sn, an] = b.dataset.hit.split(":").map(Number);
        setActiveHit(b);
        searchReturn = { q: q.trim(), key: b.dataset.hit, scrollY: window.scrollY };
        homeScrollY = window.scrollY;
        openSurah(sn, an, { searchQ: q, flash: true });
      }));
    const more = box.querySelector(".search-more");
    if (more) more.addEventListener("click", () => { shown += 60; draw(); });
  };
  draw();
}

/* ---------- Reader ---------- */
/* Saved surah data (v3.33.0): on first open every surah is fetched once
   and saved to Cache Storage as data/surah-N.json, so every surah reads
   fully offline afterwards. Compact rows expand back to verse shape. */
function expandBundledSurah(data) {
  if (Array.isArray(data)) return data; // older offline-download format
  return (data.v || []).map(([num, indopak, uthmani, bn, en, words]) => ({
    verse_number: num,
    text_indopak_nastaleeq: indopak,
    text_uthmani: uthmani,
    translations: [
      { resource_id: 161, text: bn },
      { resource_id: 20, text: en },
    ],
    words: (words || []).map(([wi, wu, wbn]) => ({
      char_type_name: "word", text_indopak: wi, text_uthmani: wu,
      translation: { text: wbn },
    })),
    enWords: (words || []).map((w) => w[3] || ""),
  }));
}
async function fetchSurah(n) {
  const cacheKey = "aq-surah2-" + n;
  // 1) Bundled data: service worker serves it cache-first (offline-safe).
  try {
    const res = await fetch(`data/surah-${n}.json`);
    if (res.ok) return expandBundledSurah(await res.json());
  } catch (e) { /* fall through */ }
  // 2) Surah downloaded earlier via the offline-download panel.
  try {
    if ("caches" in window) {
      const hit = await caches.match(offlineDataUrl(n));
      if (hit) return expandBundledSurah(await hit.json());
    }
  } catch (e) {}
  // 3) Quran.com API (online fallback), then localStorage copy.
  try {
    const base = `${API}/verses/by_chapter/${n}?words=true&per_page=300&translations=161,20` +
      `&fields=text_indopak_nastaleeq,text_uthmani&word_fields=text_indopak,text_uthmani`;
    const [bnRes, enRes] = await Promise.all([
      fetch(base + "&language=bn"),
      fetch(base + "&language=en").catch(() => null),
    ]);
    if (!bnRes.ok) throw new Error("HTTP " + bnRes.status);
    const bn = (await bnRes.json()).verses;
    let enWords = {};
    if (enRes && enRes.ok) {
      const en = (await enRes.json()).verses;
      en.forEach((v) => {
        enWords[v.verse_number] = (v.words || [])
          .filter((w) => w.char_type_name === "word")
          .map((w) => (w.translation && w.translation.text) || "");
      });
    }
    const verses = bn.map((v) => ({ ...v, enWords: enWords[v.verse_number] || [] }));
    try { localStorage.setItem(cacheKey, JSON.stringify(verses)); } catch (e) { /* quota */ }
    return verses;
  } catch (e) {
    const cached = localStorage.getItem(cacheKey) || localStorage.getItem("aq-surah-" + n);
    if (cached) return JSON.parse(cached);
    throw e;
  }
}

function wordsHtml(words, surahN, ayahN) {
  return `<div class="label">শব্দে শব্দে অর্থ (বাংলা · English) — শব্দে চাপ দিলে আরবি উচ্চারণ শুনবে</div><div class="words">` +
    words.map(([ar, bn, en, pos]) => `<span class="word" role="button" tabindex="0" title="আরবি উচ্চারণ শুনতে চাপ দাও" data-word-audio="${surahN}:${ayahN}:${pos}"><span class="w-ar" lang="ar">${esc(ar)}</span><span class="w-bn">${esc(bn)}</span>${en ? `<span class="w-en">${esc(en)}</span>` : ""}</span>`).join("") +
    `</div>`;
}
/* Tap a word card -> that word's Arabic audio (Quran.com wbw files,
   same source as ayah recitation). */
let wordAudio = null, wordAudioKey = "";
function playWordAudio(key, el) {
  const [s, a, pos] = key.split(":").map(Number);
  // Every tap replays the word from the start, even rapid repeats.
  if (wordAudio) { wordAudio.pause(); try { wordAudio.currentTime = 0; } catch (e) {} }
  document.querySelectorAll(".word.playing-word").forEach((x) => x.classList.remove("playing-word"));
  if (player.active) stopPlayback();
  const pad = (n) => String(n).padStart(3, "0");
  wordAudio = new Audio(`https://audio.qurancdn.com/wbw/${pad(s)}_${pad(a)}_${pad(pos)}.mp3`);
  wordAudioKey = key;
  el.classList.add("playing-word");
  const mine = wordAudio;
  const done = () => { if (wordAudio === mine) el.classList.remove("playing-word"); };
  mine.addEventListener("ended", done);
  mine.addEventListener("error", () => { if (wordAudio !== mine) return; done(); playerStatus("শব্দের অডিও লোড করা যায়নি। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করো।"); });
  mine.play().catch(done);
}

/* One card per single Arabic word. Early handcrafted literal entries
   sometimes group 2-3 words in one card (e.g. 112:3 لَمْ يَلِدْ), so a
   tap played only the first word's audio and the rest were unreachable.
   Cards are therefore built from the API word list (one entry per word,
   each with its own word-audio position), and the literal Bengali meaning
   is aligned onto them: a literal entry covering exactly one API word
   keeps its literal meaning; a grouped entry is split and each word
   gets its own Bengali/English meaning from the saved surah data. */
function splitWordCards(litWords, apiWords, enWords) {
  const norm = (s) => String(s || "")
    .replace(/[\u064B-\u065F\u0670\u0640\u06D6-\u06ED]/g, "")
    .replace(/[ٱآأإ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .replace(/ؤ/g, "و").replace(/ئ/g, "ي")
    .replace(/[^\u0621-\u064A]/g, "");
  const L = (litWords || []).map((w) => norm(w[0]));
  const A = apiWords.map((w) => norm(w.text_uthmani || w.text_indopak || w.text));
  const n = L.length, m = A.length, INF = 1e9;
  const dp = Array.from({ length: n + 1 }, () => Array(m + 1).fill(INF));
  const par = new Map(); dp[0][0] = 0;
  const moves = [[1, 1], [1, 2], [1, 3], [2, 1], [3, 1], [1, 0], [0, 1]];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
    const c = dp[i][j]; if (c >= INF) continue;
    for (const [a, b] of moves) {
      if (i + a > n || j + b > m) continue;
      const exact = a && b &&
        L.slice(i, i + a).join("") === A.slice(j, j + b).join("");
      const nc = c + (exact ? 0 : (a && b ? 2 : 3));
      if (nc < dp[i + a][j + b]) {
        dp[i + a][j + b] = nc; par.set((i + a) + "," + (j + b), [i, j, a, b]);
      }
    }
  }
  const bnOf = Array(m).fill(null), arOf = Array(m).fill(null);
  let cur = [n, m];
  while (cur[0] || cur[1]) {
    const p = par.get(cur[0] + "," + cur[1]); if (!p) break;
    const [i, j, a, b] = p;
    if (a === 1 && b === 1) { bnOf[j] = litWords[i][1]; arOf[j] = litWords[i][0]; }
    else if (a > 1 && b === 1) {
      bnOf[j] = litWords.slice(i, i + a).map((w) => w[1]).join(" ");
      // One API word = one card: show that single word, never the
      // joined literal parts (v3.52.3 joined-card fix).
      arOf[j] = (apiWords[j].text_uthmani || apiWords[j].text_indopak ||
        apiWords[j].text || "").trim();
    }
    // a===1,b>1: grouped literal entry split — per-word meaning below.
    cur = [i, j];
  }
  // Word-audio files are numbered by word position (i+1). The API's
  // audio_url numbers skip at pause marks and 404 (verified: 2:255
  // word 50 is file 050, not the audio_url's 058) — never use them.
  return apiWords.map((w, i) => [
    arOf[i] || (w.text_uthmani || w.text_indopak || w.text || "").trim(),
    bnOf[i] !== null ? bnOf[i] : ((w.translation && w.translation.text) || ""),
    (enWords || [])[i] || "",
    i + 1,
  ]);
}
/* নির্দিষ্ট শব্দার্থ সংশোধন (ব্যবহারকারীর তালিকা ১২–১৮): API-র
   English/Bengali gloss যেখানে ভুল, শুধু ওই আয়াতের ওই শব্দেই ঠিক। */
const WORD_FIXES = {
  "1:7:4": { en: "on them" },
  "1:7:6": { bn: "যাদের উপর গজব পড়েছে" },
  "2:255:46": { bn: "তাঁকে ক্লান্ত করে না" },
  "55:6:1": { en: "And the plant/herb" },
  "67:16:5": { en: "that" },
  "78:29:4": { bn: "লিপিবদ্ধ করে" },
  "55:31:1": { bn: "শীঘ্রই আমরা তোমাদের প্রতি মনোনিবেশ করব" },
};
function applyWordFixes(cards, surahN, ayahN) {
  return cards.map((c) => {
    const f = WORD_FIXES[`${surahN}:${ayahN}:${c[3]}`];
    return f ? [c[0], f.bn || c[1], f.en || c[2], c[3]] : c;
  });
}
function apiWordCards(apiWords, enWords) {
  return apiWords.map((w, i) => [
    w.text_indopak || w.text_uthmani || w.text || "",
    (w.translation && w.translation.text) || "",
    (enWords || [])[i] || "", i + 1,
  ]);
}

function apiWordsText(verse) {
  return (verse.words || []).filter((w) => w.char_type_name === "word")
    .map((w, i) => [w.text_uthmani || w.text || "",
      (w.translation && w.translation.text) || "", (verse.enWords || [])[i] || ""].join(" "))
    .join(" ");
}

function ayahHtml(surah, verse) {
  const surahN = surah.n;
  const ayahN = verse.verse_number;
  const key = `${surahN}:${ayahN}`;
  const lit = window.LITERAL[key];
  const litEn = window.LITERAL_EN[key];
  const shan = window.SHAN[key];
  const marked = lastRead && lastRead.surah === surahN && lastRead.ayah === ayahN;
  const trans = {};
  (verse.translations || []).forEach((t) => { trans[t.resource_id] = stripTags(t.text); });
  const bnGeneral = trans[161] || "";
  const enGeneral = trans[20] || "";
  const arabicDisplay = verse.text_indopak_nastaleeq || verse.text_uthmani || "";
  const arabicCopy = verse.text_uthmani || arabicDisplay;

  const apiWords = (verse.words || []).filter((w) => w.char_type_name === "word");
  const wordCards = applyWordFixes(lit
    ? (apiWords.length ? splitWordCards(lit.words, apiWords, verse.enWords)
        : lit.words.map(([ar, bn], i) => [ar, bn, "", i + 1]))
    : apiWordCards(apiWords, verse.enWords), surahN, ayahN);
  currentData[ayahN] = {
    wordCards,
    fields: {
      bismillah: surahN !== 9 && !(surahN === 1 && ayahN === 1),
      arabic: arabicDisplay,
      pron: lit ? lit.pron : "",
      bn: lit ? lit.literal : bnGeneral,
      en: litEn || enGeneral,
      surahNo: bnNum(surahN),
      surahName: surah.bn,
      ayahNo: bnNum(ayahN),
      totalAyahs: bnNum(surah.ayahs),
      revelation: surah.revelation || "",
      shan: shan ? shan.text : "নির্দিষ্ট শানে নুযূল পাওয়া যায়নি",
    },
    bnLiteral: !!lit,
    enLiteral: !!litEn,
    litBn: lit ? lit.literal : "",
    litEn: litEn || "",
    bnGeneral, enGeneral,
    diff: diffOf(key),
    hasPron: !!lit,
    searchText: [arabicCopy, arabicDisplay, lit ? lit.pron : "", lit ? lit.literal : "",
      bnGeneral, litEn || "", enGeneral,
      lit ? lit.words.map((w) => w.join(" ")).join(" ") :
        apiWordsText(verse)].join(" "),
    // Searchable fields, same order/meaning as the home full index
    // (0 literal bn, 1 literal en, 2 pronunciation, 3 word bn,
    // 4 Arabic, 7 word en; standard translations excluded, v3.51.2).
    searchFields: [lit ? lit.literal : bnGeneral, litEn || enGeneral,
      lit ? lit.pron : "", wordCards.map((w) => w[1]).join(" "),
      arabicCopy, "", "", wordCards.map((w) => w[2] || "").join(" ")],
    arabicDisplay,
    shanObj: shan || null,
    shanKnown: key in window.SHAN,
    surah, ayahN,
  };

  const arabicClean = arabicDisplay.replace(/[\uE000-\uF8FF\u06DD\u06DE]/g, "").trim();
  let body = `<div class="arabic" lang="ar" dir="rtl">${esc(arabicClean)} <span class="ayah-end" aria-label="আয়াত ${bnNum(ayahN)} শেষ">﴿${bnNum(ayahN)}﴾</span></div>`;
  if (lit) body += `<div class="label">বাংলা উচ্চারণ</div><p class="pron">${esc(lit.pron)}</p>`;
  if (lit) {
    body += `<div class="label">বাংলা অনুবাদ — আক্ষরিক</div><p class="literal">${esc(lit.literal)}</p>`;
  } else if (bnGeneral) {
    body += `<div class="label">সাধারণ অনুবাদ (বাংলা) — তাইসিরুল কুরআন</div><p class="general">${esc(bnGeneral)}</p>`;
  }
  if (litEn) {
    body += `<div class="label">আক্ষরিক অনুবাদ (English)</div><p class="literal en-text" lang="en">${esc(litEn)}</p>`;
  } else if (enGeneral) {
    body += `<div class="label">সাধারণ অনুবাদ (English) — Saheeh International</div><p class="general en-text" lang="en">${esc(enGeneral)}</p>`;
  }
  if (lit) {
    // One card per single Arabic word (grouped literal entries split),
    // each with its own meaning and word-audio position.
    body += wordsHtml(wordCards, surahN, ayahN);
    if (lit.note) body += `<div class="note"><b>নোট:</b> ${wrapArabicText(esc(lit.note))}</div>`;
  } else {
    body += wordsHtml(wordCards, surahN, ayahN);
    body += `<p class="pending">এই আয়াতের আক্ষরিক অনুবাদ ও বাংলা উচ্চারণ যাচাই করে যোগ করা হবে। উপরেরটা সাধারণ অনুবাদ।</p>`;
  }
  return `<article class="ayah${marked ? " marked" : ""}" id="ayah-${ayahN}">
    <div class="ayah-top">
      <span class="ayah-ref">${bnNum(surahN)}:${bnNum(ayahN)}</span>
      <span class="ayah-actions">
        <button class="act-btn" data-play="${ayahN}" aria-label="শুধু আয়াত ${bnNum(ayahN)} শোনো">▶ এই আয়াত</button>
        <button class="act-btn" data-play-from="${ayahN}" aria-label="আয়াত ${bnNum(ayahN)} থেকে সূরার শেষ পর্যন্ত শোনো">▶▶ এখান থেকে শেষ পর্যন্ত</button>
      </span>
    </div>${body}</article>`;
}

async function openSurah(n, jumpAyah, opts = {}) {
  const seq = ++openSeq;
  if (opts.push !== false) pushNav({ view: "reader", surah: n, ayah: jumpAyah || null });
  else if (opts.replace) replaceNav({ view: "reader", surah: n, ayah: jumpAyah || null });
  currentSurah = n;
  homeAnchorSurah = n; // last-selected surah: return-glow target on home
  renderedSurah = null;
  currentData = {};
  const s = surahs.find((x) => x.n === n);
  show("readerView", 0);
  $("readerTitle").textContent = `সূরা ${s.bn}${s.meaning ? ` — ${s.meaning}` : ""}`;
  fillAyahSelect($("readerAyahSelect"), s.ayahs, jumpAyah || 1);
  $("readerMeta").innerHTML = `<span class="reader-ar" lang="ar">${s.ar}</span><span class="reader-info">${bnNum(s.ayahs)} আয়াত · ${s.revelation || ""}</span><span class="badge-row center-row">${literalBadge(n)}</span>`;
  updateReaderReadProgress(n);
  if (typeof refreshModeButtons === "function") refreshModeButtons();
  $("prevSurahBtn").disabled = n <= 1;
  $("nextSurahBtn").disabled = n >= 114;
  $("ayahList").innerHTML = '<div class="skeleton" aria-hidden="true"></div><div class="skeleton" aria-hidden="true"></div>';
  $("surahSearchInput").value = "";
  $("surahSearchResults").innerHTML = "";
  $("surahSearchResults").classList.add("hidden");
  $("readerStatus").textContent = "লোড হচ্ছে…";
  try {
    const verses = await fetchSurah(n);
    if (seq !== openSeq) return; // user already navigated away
    $("readerStatus").textContent = "";
    let html = "";
    if (s.bismillah) html += `<div class="bismillah" lang="ar" dir="rtl">بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ</div>`;
    html += verses.map((v) => ayahHtml(s, v)).join("");
    $("ayahList").innerHTML = html;
    renderedSurah = n;
    readingCards = [...document.querySelectorAll("#ayahList .ayah")];
    invalidateReadingTops();
    setTimeout(invalidateReadingTops, 900); // fonts settle -> remeasure once
    readingAyah = null; touchedAyah = null;
    setReadingAyah(jumpAyah || 1);
    if (typeof refreshTopActionBar === "function") refreshTopActionBar();
    updateStickyOffset();
    if (opts.searchQ && jumpAyah) applySearchHighlight(opts.searchQ, jumpAyah);
    setupReadTracking(n);
    updateReaderReadProgress(n);
    document.querySelectorAll("[data-play]").forEach((b) =>
      b.addEventListener("click", () => playSingleAyah(n, Number(b.dataset.play))));
    document.querySelectorAll("[data-play-from]").forEach((b) =>
      b.addEventListener("click", () => playSurahFrom(n, Number(b.dataset.playFrom))));
    document.querySelectorAll("[data-word-audio]").forEach((b) => {
      b.addEventListener("click", () => playWordAudio(b.dataset.wordAudio, b));
      b.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); playWordAudio(b.dataset.wordAudio, b); }
      });
    });
    if (opts.scrollY != null) {
      window.scrollTo(0, opts.scrollY);
    } else if (jumpAyah) {
      scheduleLanding(jumpAyah, !!opts.flash, seq);
    }
  } catch (e) {
    if (seq !== openSeq) return;
    $("ayahList").innerHTML = "";
    $("readerStatus").textContent = "ইন্টারনেট সংযোগ পাওয়া যাচ্ছে না। একবার অনলাইনে সূরাটা খুললে পরে অফলাইনেও পড়া যাবে।";
  }
}

/* ---------- Modal ---------- */
function openModal(html, meta = {}) {
  if (!modalOpen && !reopeningModal) {
    // A popup is its own history entry: phone back closes the popup first.
    saveScroll();
    const base = (history.state && history.state.app) ? history.state
      : { app: true, view: currentView === "readerView" ? "reader" : "home", surah: currentSurah };
    history.pushState({ ...base, modal: true, modalKind: meta.kind || null, modalAyah: meta.ayah || null },
      "", navUrl(base));
  }
  modalOpen = true;
  $("modalBox").classList.toggle("sheet-mode", !!meta.sheet);
  $("modalBox").innerHTML = html;
  $("modalOverlay").classList.remove("hidden");
  document.body.style.overflow = "hidden";
}
function closeModalUi() {
  if (typeof ttsStop === "function") ttsStop(false);
  modalOpen = false;
  $("modalBox").classList.remove("sheet-mode");
  $("modalOverlay").classList.add("hidden");
  document.body.style.overflow = "";
  setTimeout(maybeShowUpdate, 60);
}
function closeModal() {
  if (!modalOpen) return;
  // Go through history so in-app close and phone back stay in sync;
  // onPopState performs the actual UI close.
  if (history.state && history.state.modal) history.back();
  else closeModalUi();
}


/* ---------- Ayah image (v3.42.18) ----------
   Per-ayah shareable picture, first demo design: green radial in light
   mode, black in dark mode, gold double frame, Bismillah (Arabic IndoPak
   + pronunciation) where the surah has one, divider, ayah Arabic in the
   IndoPak Mushaf font, pronunciation, Bengali translation, reference.
   Long ayahs get smaller text and a taller image — full ayah always. */
const BISMILLAH_AR = "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ";
const BISMILLAH_PRON = "বিসমিল্লাহির রাহমানির রাহীম";
function wrapCanvasText(ctx, text, maxW) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  const lines = []; let line = "";
  for (const w of words) {
    const t = line ? line + " " + w : w;
    if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; }
    else line = t;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}
async function renderAyahImage(d) {
  // IndoPak + Bengali fonts must be loaded before canvas draws, else the
  // picture would fall back to a non-book Arabic font.
  try {
    await Promise.all([
      document.fonts.load('60px "AlQuran IndoPak"', BISMILLAH_AR),
      document.fonts.load('700 40px "Hind Siliguri"', "আক্ষরিক কোরআন"),
      document.fonts.load('40px "Hind Siliguri"', "বাংলা"),
    ]);
    await document.fonts.ready;
  } catch (e) {}
  const W = 1080, pad = 90, maxW = W - pad * 2;
  const f = d.fields;
  const showBismillah = !!f.bismillah && !(d.surah.n === 1 && d.ayahN === 1);
  const arabic = d.arabicDisplay || f.arabic || "";
  const arSize = arabic.length < 60 ? 76 : arabic.length < 150 ? 64 : arabic.length < 320 ? 54 : 46;
  const bnSize = (f.bn || "").length < 160 ? 42 : 38;
  const meas = document.createElement("canvas").getContext("2d");
  const AR = (px) => px + 'px "AlQuran IndoPak","Amiri Quran",serif';
  const BN = (px, w) => (w ? w + " " : "") + px + 'px "Hind Siliguri","Noto Sans Bengali",sans-serif';
  meas.font = AR(56); const bismLines = showBismillah ? wrapCanvasText(meas, BISMILLAH_AR, maxW) : [];
  meas.font = AR(arSize); const arLines = wrapCanvasText(meas, arabic, maxW);
  meas.font = BN(36); const pronLines = f.pron ? wrapCanvasText(meas, f.pron, maxW) : [];
  meas.font = BN(bnSize); const bnLines = wrapCanvasText(meas, f.bn, maxW);
  const arLH = arSize * 1.9, bnLH = bnSize * 1.75;
  let H = 120 /*top pad*/ + 56 /*logo*/;
  if (showBismillah) H += 34 + bismLines.length * 56 * 1.8 + 12 + 44 + 40 /*divider*/;
  H += 30 + arLines.length * arLH;
  if (pronLines.length) H += 18 + pronLines.length * 54;
  H += 26 + bnLines.length * bnLH + 34 + 52 /*ref*/ + 110 /*bottom pad*/;
  H = Math.max(760, Math.ceil(H));
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d");
  const dark = darkTheme;
  if (dark) { ctx.fillStyle = "#000000"; ctx.fillRect(0, 0, W, H); }
  else {
    const g = ctx.createRadialGradient(W / 2, 0, 60, W / 2, 0, H * 0.95);
    g.addColorStop(0, "#1d7a52"); g.addColorStop(0.55, "#0b3d2e"); g.addColorStop(1, "#06281e");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
  ctx.strokeStyle = "#d4af37"; ctx.lineWidth = 7; rr(26, 26, W - 52, H - 52, 44); ctx.stroke();
  ctx.strokeStyle = "rgba(212,175,55,.55)"; ctx.lineWidth = 2.5; rr(48, 48, W - 96, H - 96, 34); ctx.stroke();
  ctx.textAlign = "center"; ctx.textBaseline = "top";
  let y = 120;
  ctx.fillStyle = "#d4af37"; ctx.font = BN(44, "700"); ctx.direction = "ltr";
  ctx.fillText("আক্ষরিক কোরআন", W / 2, y); y += 56;
  if (showBismillah) {
    y += 34; ctx.fillStyle = "#ffe9a8"; ctx.font = AR(56); ctx.direction = "rtl";
    bismLines.forEach((l) => { ctx.fillText(l, W / 2, y); y += 56 * 1.8; });
    y += 12; ctx.fillStyle = "#a7e8c0"; ctx.font = BN(34); ctx.direction = "ltr";
    ctx.fillText(BISMILLAH_PRON, W / 2, y); y += 44 + 40;
    const dg = ctx.createLinearGradient(pad + 120, 0, W - pad - 120, 0);
    dg.addColorStop(0, "rgba(212,175,55,0)"); dg.addColorStop(0.5, "#d4af37"); dg.addColorStop(1, "rgba(212,175,55,0)");
    ctx.fillStyle = dg; ctx.fillRect(pad + 120, y - 22, W - (pad + 120) * 2, 3);
  }
  y += 30; ctx.fillStyle = "#ffe9a8"; ctx.font = AR(arSize); ctx.direction = "rtl";
  arLines.forEach((l) => { ctx.fillText(l, W / 2, y); y += arLH; });
  if (pronLines.length) {
    y += 18; ctx.fillStyle = "#a7e8c0"; ctx.font = BN(36); ctx.direction = "ltr";
    pronLines.forEach((l) => { ctx.fillText(l, W / 2, y); y += 54; });
  }
  y += 26; ctx.fillStyle = "#ffffff"; ctx.font = BN(bnSize);
  bnLines.forEach((l) => { ctx.fillText(l, W / 2, y); y += bnLH; });
  y += 34; ctx.fillStyle = "#d4af37"; ctx.font = BN(40, "700");
  ctx.fillText(`সূরা ${f.surahName} ${f.surahNo}:${f.ayahNo}`, W / 2, y);
  return cv;
}
async function openImagePopup(ayahN) {
  const d = currentData[ayahN];
  if (!d) return;
  openModal(`<h3>আয়াতের ছবি</h3>
    <p id="imgMsg" class="center">ছবি তৈরি হচ্ছে…</p>
    <img id="imgPreview" class="ayah-img-preview hidden" alt="আয়াতের ছবি">
    <div class="modal-actions">
      <button id="imgShareBtn" class="primary-btn" disabled>শেয়ার করো</button>
      <button id="imgSaveBtn" class="act-btn" disabled>সেভ করো</button>
      <button id="imgCloseBtn" class="act-btn">বন্ধ করো</button>
    </div>`, { kind: "image", ayah: ayahN });
  $("imgCloseBtn").onclick = closeModal;
  let blob = null;
  try {
    const cv = await renderAyahImage(d);
    blob = await new Promise((res) => cv.toBlob(res, "image/png"));
    if (!blob) throw new Error("blob");
    const img = $("imgPreview");
    if (!img) return; // popup already closed
    img.src = URL.createObjectURL(blob);
    img.classList.remove("hidden");
    $("imgMsg").textContent = "";
    $("imgShareBtn").disabled = false;
    $("imgSaveBtn").disabled = false;
  } catch (e) {
    const m = $("imgMsg"); if (m) m.textContent = "ছবি তৈরি করা যায়নি। আবার চেষ্টা করো।";
    return;
  }
  const fileName = `akkhorik-quran-${d.surah.n}-${ayahN}.png`;
  $("imgSaveBtn").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = fileName;
    document.body.appendChild(a); a.click(); a.remove();
    $("imgMsg").textContent = "✓ ছবি সেভ হয়েছে";
  };
  $("imgShareBtn").onclick = async () => {
    const file = new File([blob], fileName, { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; }
      catch (e) { if (e && e.name === "AbortError") return; }
    }
    $("imgSaveBtn").click();
    $("imgMsg").textContent = "শেয়ার করা যায়নি, ছবিটা সেভ করে দিলাম। গ্যালারি থেকে পাঠাও।";
  };
}

/* ---------- Copy popup ---------- */
/* Field aliases for copy/share — NOT search synonyms (bn/en/pron are
   too short to search by); kept separate from SYNONYM_GROUPS. */
const FIELD_ALIASES = [
  ["bismillah", "বিসমিল্লাহ"],
  ["arabic", "আরবি আয়াত"],
  ["pron", "বাংলা উচ্চারণ"],
  ["bn", "বাংলা অনুবাদ"],
  ["en", "ইংরেজি অনুবাদ"],
  ["surahNo", "সূরা নং"],
  ["surahName", "সূরার নাম"],
  ["ayahNo", "আয়াত নং"],
  ["totalAyahs", "মোট আয়াত"],
  ["revelation", "নাযিল"],
  ["shan", "শানে নুযূল"],
];
function openCopyPopup(ayahN) {
  const d = currentData[ayahN];
  if (!d) return;
  const rows = FIELD_ALIASES.map(([key, label]) => {
    let disabled = "", note = "", checked = "checked";
    if (key === "pron" && !d.hasPron) { disabled = "disabled"; checked = ""; note = " (এই আয়াতে এখনো যোগ হয়নি)"; }
    if (key === "bismillah" && !d.fields.bismillah) { disabled = "disabled"; checked = "";
      note = d.surah.n === 9 ? " (সূরা তাওবায় বিসমিল্লাহ নেই)"
        : " (এই আয়াতটাই বিসমিল্লাহ — ১:১)"; }
    if (key === "bismillah" && d.surah.n === 1 && d.ayahN > 1)
      note = " (ফাতিহায় বিসমিল্লাহ ১:১ আয়াত হিসেবে আছে)";
    if (key === "bn") note = d.bnLiteral ? " (আক্ষরিক)" : " (সাধারণ)";
    if (key === "en") note = d.enLiteral ? " (আক্ষরিক)" : " (সাধারণ)";
    return `<label class="copy-row${disabled ? " off" : ""}">
      <input type="checkbox" data-copy-field="${key}" ${checked} ${disabled}>
      <span>${label}${note}</span></label>`;
  }).join("");
  openModal(`
    <h3>কী কী কপি করবে?</h3>
    <p class="modal-sub">সূরা ${esc(d.surah.bn)} · আয়াত ${bnNum(ayahN)}</p>
    <div class="copy-tools">
      <button id="copyAllBtn" class="act-btn">সবগুলো</button>
      <button id="copyNoneBtn" class="act-btn">কোনোটাই না</button>
    </div>
    <div class="copy-rows">${rows}</div>
    <div class="label">কপি হলে এমন দেখাবে</div>
    <pre id="copyPreview" class="copy-preview"></pre>
    <div class="modal-actions">
      <button id="copyDoBtn" class="primary-btn">কপি করো</button>
      <button id="copyCloseBtn" class="act-btn">বন্ধ করো</button>
    </div>
    <p id="copyMsg" class="center"></p>`, { kind: "copy", ayah: ayahN });
  const boxes = () => [...document.querySelectorAll("[data-copy-field]")];
  const update = () => {
    const sel = {};
    boxes().forEach((b) => { sel[b.dataset.copyField] = b.checked && !b.disabled; });
    const txt = window.buildCopyText(d.fields, sel);
    $("copyPreview").textContent = txt || "(কিছু বাছাই করা হয়নি)";
    $("copyDoBtn").disabled = !txt;
  };
  boxes().forEach((b) => b.addEventListener("change", update));
  $("copyAllBtn").onclick = () => { boxes().forEach((b) => { if (!b.disabled) b.checked = true; }); update(); };
  $("copyNoneBtn").onclick = () => { boxes().forEach((b) => { b.checked = false; }); update(); };
  $("copyCloseBtn").onclick = closeModal;
  $("copyDoBtn").onclick = async () => {
    const text = $("copyPreview").textContent;
    if (!text || text.startsWith("(")) { $("copyMsg").textContent = "আগে কিছু বাছাই করো।"; return; }
    try {
      await navigator.clipboard.writeText(text);
      $("copyMsg").textContent = "✓ কপি হয়ে গেছে";
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); $("copyMsg").textContent = "✓ কপি হয়ে গেছে"; }
      catch (e2) { $("copyMsg").textContent = "কপি করা যায়নি। লেখাটা চেপে ধরে নিজে কপি করো।"; }
      ta.remove();
    }
  };
  update();
}


/* ---------- শানে নুযূল popup ---------- */
/* Arabic inside tafsir/shan must use the same book-like IndoPak
   Mushaf font as ayah Arabic: wrap every Arabic run in lang="ar". */
const AR_RUN = /([\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF][\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF\s\u0640]*)/g;
function wrapArabicText(text) {
  return String(text).replace(AR_RUN, (m) => {
    const t = m.replace(/\s+$/, "");
    return '<span lang="ar" dir="rtl" class="tafsir-ar">' + t + "</span>" + m.slice(t.length);
  });
}
function sanitizeTafsir(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script,style,iframe,img,a").forEach((el) => {
    if (el.tagName === "A") el.replaceWith(...el.childNodes); else el.remove();
  });
  doc.querySelectorAll("*").forEach((el) => {
    [...el.attributes].forEach((a) => el.removeAttribute(a.name));
  });
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach((n) => {
    if (!/[\u0600-\u06FF]/.test(n.nodeValue)) return;
    const span = doc.createElement("span");
    span.innerHTML = wrapArabicText(n.nodeValue.replace(/&/g, "&amp;").replace(/</g, "&lt;"));
    n.replaceWith(...span.childNodes);
  });
  return doc.body.innerHTML;
}

/* ---------- তাফসির শোনা: phone/browser Bengali TTS (v3.52.11) ----------
   No audio files: speechSynthesis reads the opened tafsir in the
   phone's own Bengali voice (not Helio). Long text is chunked by
   sentence (Chrome/Android cut long utterances); pause cancels and
   resume restarts the current chunk, which is reliable on Android
   where speechSynthesis.pause() often sticks. Only the word being
   read is highlighted (v3.52.12): utterance boundary events when the
   phone sends them, otherwise a per-word timing estimate, since
   Android Chrome often sends no boundary events. The highlight ran
   ahead of the voice on Mamun's phone (v3.52.13), so it now starts
   late, moves slower, prefers boundary events (delayed slightly,
   byte-offset and implausible jumps corrected), and calibrates its
   speed from each chunk's real speaking time, remembered per device.
   Arabic-script quotes
   are skipped (a Bengali voice mangles them) — the Bengali text
   around them is read in full. */
const ttsState = { chunks: [], idx: 0, playing: false, paused: false, token: 0, prefix: null, timers: [], boundarySeen: false,
  // Highlight pacing (v3.52.13): ms per spoken character, calibrated
  // from real chunk durations and remembered on this device.
  msPerChar: (() => { try { const v = parseFloat(localStorage.getItem("ttsMsPerChar2")); return v >= 55 && v <= 160 ? v : 86; } catch (e) { return 86; } })(),
  chunkStartedAt: 0, lastLit: -1, pendingLight: null, mode: "online", audio: null, note: "", resumeTimer: null, wakeLock: null, ready: false,
  meta: null, nextAudio: null, nextIdx: -1, pausedElapsed: 0, mediaOwned: false };

async function ttsWakeLock(on) {
  // Browser TTS stops when the screen locks (OS limit, no web API can
  // keep speechSynthesis alive locked). Workaround: keep the screen
  // awake while tafsir is playing, so it never auto-locks mid-read.
  // If Mamun locks manually, reading may still stop — honest limit.
  try {
    if (on && "wakeLock" in navigator && !ttsState.wakeLock) {
      ttsState.wakeLock = await navigator.wakeLock.request("screen");
      ttsState.wakeLock.addEventListener("release", () => { ttsState.wakeLock = null; });
    } else if (!on && ttsState.wakeLock) {
      const wl = ttsState.wakeLock; ttsState.wakeLock = null;
      await wl.release();
    }
  } catch (e) { /* unsupported / denied: reading still works unlocked */ }
}
document.addEventListener("visibilitychange", () => {
  // Audio-element playback continues with the screen locked; nothing
  // to revive. On return, refresh the lock-screen state.
  if ((ttsState.playing || ttsState.paused) && document.visibilityState === "visible") ttsMediaSession();
});
function ttsControlsHtml(prefix) {
  return `<div class="tts-bar" role="group" aria-label="তাফসির শোনার বাটন">
    <button type="button" class="tts-btn tts-play" id="${prefix}TtsPlay" disabled>▶ শোনো</button>
    <button type="button" class="tts-btn" id="${prefix}TtsPause" disabled>⏸ পজ</button>
    <button type="button" class="tts-btn" id="${prefix}TtsStop" disabled>⏹ বন্ধ</button>
    <span class="tts-status" id="${prefix}TtsStatus" aria-live="polite"></span>
  </div>`;
}
function ttsClean(text) {
  return String(text || "")
    .replace(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\s+/g, " ").trim();
}
function ttsWrapWords(box) {
  // No early return on dataset.ttsWrapped: selecting another tafsir
  // replaces box.innerHTML, so the flag survives on the box while the
  // new text has no .tts-word spans — chunks came out empty and the
  // play button stayed disabled forever (v3.52.18). Wrap whatever
  // text is not wrapped yet; already-wrapped words are skipped.
  box.dataset.ttsWrapped = "1";
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement && n.parentElement.closest(".credit, script, style, .tts-word"))
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach((n) => {
    if (!/\S/.test(n.nodeValue)) return;
    const frag = document.createDocumentFragment();
    n.nodeValue.split(/(\s+)/).forEach((part) => {
      if (!part) return;
      if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(part)); return; }
      const span = document.createElement("span");
      span.className = "tts-word";
      span.textContent = part;
      frag.appendChild(span);
    });
    n.replaceWith(frag);
  });
}
/* Abbreviation expansion for tafsir reading (v3.52.22): the written
   text keeps (রাঃ) etc., but the voice reads the full form. The whole
   abbreviation token stays lit for the full expansion (its spoken
   length drives highlight timing). Gender/plural/Allah context is
   best-effort from the preceding words in the same paragraph. */
const TTS_FEMALE_HINTS = ["আয়েশা","খাদিজা","ফাতিমা","হাফসা","মাইমুনা","জয়নব","সাফিয়্যা","সাফিয়া","মারিয়া","আসমা","উম্মে","উম্মুল","নারী","মহিলা","স্ত্রী","কন্যা","মেয়ে","মাতা","আম্মাজান"];
const TTS_PLURAL_HINTS = ["সাহাবীগণ","সাহাবায়ে","তাঁদের","তাদের","তাঁরা","উভয়","সবাই","সকলে","গণ","বৃন্দ","সমূহ"];
function ttsExpandAbbrev(spoken, prevText) {
  const m = spoken.match(/^([(\[“"']*)(সাঃ|সঃ|আঃ|রাঃ|রহঃ|রঃ|তাঃ|হাফিঃ|হাঃ)([)\]”"',;:।.!?]*)$/);
  if (!m) return spoken;
  const abbr = m[2], prev = prevText || "";
  const female = TTS_FEMALE_HINTS.some((h) => prev.includes(h));
  const plural = TTS_PLURAL_HINTS.some((h) => prev.includes(h));
  let full;
  if (abbr === "সাঃ" || abbr === "সঃ") full = "সাল্লাল্লাহু আলাইহি ওয়াসাল্লাম";
  else if (abbr === "আঃ") full = /আল্লাহ/.test(prev.slice(-40)) ? "আজ্জা ওয়া জাল" : "আলাইহিস সালাম";
  else if (abbr === "রাঃ") full = plural ? "রাদিয়াল্লাহু তাআলা আনহুম" : female ? "রাদিয়াল্লাহু তাআলা আনহা" : "রাদিআল্লাহু তাআলা আনহু";
  else if (abbr === "রঃ" || abbr === "রহঃ") full = female ? "রহমাতুল্লাহি আলাইহা" : "রহমাতুল্লাহি আলাইহি";
  else if (abbr === "তাঃ") full = "তাআলা";
  else full = "হাফিজাহুল্লাহ"; // হাঃ / হাফিঃ
  const tail = /[।.!?]$/.test(m[3]) ? m[3].slice(-1) : /[,;:]$/.test(m[3]) ? "," : "";
  return full + tail;
}
function ttsChunksFromBox(box) {
  ttsWrapWords(box);
  let els = [...box.querySelectorAll("p, li, h1, h2, h3, h4, blockquote")]
    .filter((el) => !el.classList.contains("credit"));
  if (!els.length) els = [box];
  const chunks = [];
  els.forEach((el) => {
    let words = []; // {el, spoken, start} — start = char offset in chunk text
    let text = "";
    const push = () => {
      if (words.length) chunks.push({ text, words, el });
      words = []; text = "";
    };
    let prevText = "";
    [...el.querySelectorAll(".tts-word")].forEach((w) => {
      const raw = ttsClean(w.textContent);
      const spoken = ttsExpandAbbrev(raw, prevText);
      if (raw) prevText = (prevText + " " + raw).slice(-160);
      if (!spoken) return; // Arabic quote / bare punctuation: not read, never lit
      if (text && text.length + 1 + spoken.length > 200) push();
      const start = text ? text.length + 1 : 0;
      text = text ? text + " " + spoken : spoken;
      words.push({ el: w, spoken, start, byteStart: 0 });
      // Break at sentence ends once the chunk is long enough, so the
      // timing estimate re-syncs often instead of drifting.
      if (text.length >= 110 && /[।.!?]["'”)]*$/.test(spoken)) push();
    });
    push();
  });
  return chunks;
}
function ttsUi() {
  const prefix = ttsState.prefix;
  if (!prefix) return;
  const play = $(prefix + "TtsPlay"), pause = $(prefix + "TtsPause"),
        stop = $(prefix + "TtsStop"), status = $(prefix + "TtsStatus");
  if (!play) return;
  const has = ttsState.ready;
  play.disabled = !has || ttsState.playing;
  play.textContent = ttsState.paused ? "▶ আবার চালাও" : "▶ শোনো";
  pause.disabled = !ttsState.playing;
  stop.disabled = !(ttsState.playing || ttsState.paused);
  if (status) status.textContent = !has ? ""
    : ttsState.playing ? `পড়া হচ্ছে… অংশ ${bnNum(ttsState.idx + 1)}/${bnNum(ttsState.chunks.length)}${ttsState.note ? " · " + ttsState.note : ""}`
    : ttsState.paused ? `পজ করা আছে · অংশ ${bnNum(ttsState.idx + 1)}/${bnNum(ttsState.chunks.length)}`
    : "";
}
function ttsClearTimers() {
  ttsState.timers.forEach((t) => clearTimeout(t));
  ttsState.timers = [];
}
function ttsClearHighlight() {
  ttsClearTimers();
  if (ttsState.pendingLight) { clearTimeout(ttsState.pendingLight); ttsState.pendingLight = null; }
  ttsState.lastLit = -1;
  document.querySelectorAll(".tts-word-active").forEach((el) => el.classList.remove("tts-word-active"));
}
function ttsLightWord(word) {
  document.querySelectorAll(".tts-word-active").forEach((el) => {
    if (el !== word.el) el.classList.remove("tts-word-active");
  });
  if (!word.el || !word.el.isConnected) return;
  word.el.classList.add("tts-word-active");
  const r = word.el.getBoundingClientRect();
  const vh = window.innerHeight || 0;
  if (r.top < vh * 0.18 || r.bottom > vh * 0.82) {
    try { word.el.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) {}
  }
}
function ttsWordAtChar(chunk, charIndex) {
  // Some engines report charIndex as a UTF-8 byte offset; Bengali is
  // 3 bytes/char, so taken as chars the light jumps far ahead. If the
  // index is beyond the text, read it as bytes instead.
  const byBytes = charIndex > chunk.text.length;
  if (byBytes && !chunk.byteStartsReady) {
    const enc = new TextEncoder();
    chunk.words.forEach((w) => { w.byteStart = enc.encode(chunk.text.slice(0, w.start)).length; });
    chunk.byteStartsReady = true;
  }
  let hit = 0;
  chunk.words.forEach((w, i) => {
    if ((byBytes ? w.byteStart : w.start) <= charIndex) hit = i;
  });
  return hit;
}
function ttsWordWeight(w) {
  let weight = w.spoken.length + 1; // the space after it is spoken time too
  if (/[।.!?]["'”)]*$/.test(w.spoken)) weight += 8;
  else if (/[,;:]["'”)]*$/.test(w.spoken)) weight += 4;
  return weight;
}
function ttsChunkWeight(chunk) {
  return chunk.words.reduce((sum, w) => sum + ttsWordWeight(w), 0);
}
function ttsFallbackTiming(chunk, token, offsetMs) {
  // No boundary events (common on Android): light each word after an
  // estimated speaking time. Deliberately late and slow (v3.52.13 —
  // the highlight ran ahead of the voice): first word only after a
  // start delay, then calibrated ms/char. A highlight slightly behind
  // the voice reads fine; ahead of it does not.
  ttsClearTimers();
  let at = 350; // voice start-up latency (middle calibration v3.52.16) before the first word sounds
  chunk.words.forEach((w, i) => {
    const delay = at - (offsetMs || 0);
    if (delay <= 0) { // already spoken before a pause: light the latest
      if (i > ttsState.lastLit) { ttsState.lastLit = i; ttsLightWord(w); }
      at += Math.max(200, ttsWordWeight(w) * ttsState.msPerChar);
      return;
    }
    ttsState.timers.push(setTimeout(() => {
      if (token === ttsState.token && ttsState.playing && !ttsState.boundarySeen && i > ttsState.lastLit) {
        ttsState.lastLit = i;
        ttsLightWord(w);
      }
    }, delay));
    at += Math.max(200, ttsWordWeight(w) * ttsState.msPerChar);
  });
}
function ttsCalibrate(chunk) {
  // Learn this phone's real speaking speed from the chunk just read,
  // so the next chunk's highlight tracks the voice instead of a guess.
  if (!ttsState.chunkStartedAt) return;
  const elapsed = Date.now() - ttsState.chunkStartedAt;
  const weight = ttsChunkWeight(chunk);
  if (elapsed < 1500 || weight < 30) return;
  const measured = (elapsed - 300) / weight; // minus start-up latency
  if (!(measured >= 45 && measured <= 200)) return;
  // Slightly slower than measured keeps the light from running ahead.
  const target = Math.min(160, Math.max(55, measured * 1.0));
  ttsState.msPerChar = ttsState.msPerChar * 0.4 + target * 0.6;
  try { localStorage.setItem("ttsMsPerChar2", String(Math.round(ttsState.msPerChar))); } catch (e) {}
}

/* ---------- Lock-screen media session for tafsir (v3.52.21) ----------
   speechSynthesis never appears on the lock screen and stops when
   the screen locks, so tafsir always plays through ONE persistent
   <audio> element with the online male voice (Pradeep via api/tts).
   The next chunk is preloaded while the current one plays, so the
   hand-off at chunk end is instant and playback survives locking.
   Lock-screen play/pause/next/previous map to chunk controls. */
function ttsAudioEl() {
  if (!ttsState.audio) {
    const a = new Audio();
    a.preload = "auto";
    a.setAttribute("playsinline", "");
    ttsState.audio = a;
  }
  return ttsState.audio;
}
function ttsChunkUrl(chunk) {
  return "api/tts?q=" + encodeURIComponent(chunk.text.slice(0, 200));
}
function ttsPreloadNext() {
  const nx = ttsState.idx + 1;
  if (nx >= ttsState.chunks.length || ttsState.nextIdx === nx) return;
  try {
    const a = new Audio(ttsChunkUrl(ttsState.chunks[nx]));
    a.preload = "auto";
    a.load(); // warms HTTP cache; main element then starts instantly
    ttsState.nextAudio = a;
    ttsState.nextIdx = nx;
  } catch (e) {}
}
function ttsMediaSession() {
  if (!("mediaSession" in navigator)) return;
  try {
    const m = ttsState.meta || {};
    const where = m.surahBn ? `সূরা ${m.surahBn} · আয়াত ${bnNum(m.ayah || 1)}` : "";
    navigator.mediaSession.metadata = new MediaMetadata({
      title: `তাফসির${where ? " — " + where : ""}`,
      artist: m.tafsirBn || "আক্ষরিক কোরআন",
      album: ttsState.chunks.length
        ? `অংশ ${bnNum(Math.min(ttsState.idx + 1, ttsState.chunks.length))}/${bnNum(ttsState.chunks.length)}`
        : "আক্ষরিক কোরআন",
      artwork: [
        { src: "api/icon?size=512", sizes: "512x512", type: "image/png" },
        { src: "icon.svg", sizes: "512x512", type: "image/svg+xml" },
      ],
    });
    navigator.mediaSession.playbackState =
      ttsState.playing ? "playing" : ttsState.paused ? "paused" : "none";
    const a = ttsState.audio;
    if (a && a.duration && isFinite(a.duration)) {
      navigator.mediaSession.setPositionState({
        duration: a.duration,
        playbackRate: a.playbackRate || 1,
        position: Math.min(a.currentTime || 0, a.duration),
      });
    }
    if (!ttsState.mediaOwned) {
      ttsState.mediaOwned = true;
      const set = (action, fn) => { try { navigator.mediaSession.setActionHandler(action, fn); } catch (e) {} };
      set("play", () => ttsResume());
      set("pause", () => ttsPause());
      set("stop", () => ttsStop());
      set("nexttrack", () => ttsJump(1));
      set("previoustrack", () => ttsJump(-1));
      set("seekforward", () => ttsJump(1));
      set("seekbackward", () => ttsJump(-1));
    }
  } catch (e) { /* older browser: in-app buttons still work */ }
}
function ttsReleaseMedia() {
  // Hand the lock screen back to the ayah player.
  ttsState.mediaOwned = false;
  if (!("mediaSession" in navigator)) return;
  try {
    if (typeof installPlayerMediaHandlers === "function") installPlayerMediaHandlers();
    if (typeof player !== "undefined" && player.active && typeof setMediaSession === "function") setMediaSession();
    else navigator.mediaSession.playbackState = "none";
  } catch (e) {}
}
function ttsPause() {
  if (!ttsState.playing) return;
  ttsState.playing = false;
  ttsState.paused = true;
  ttsState.pausedElapsed = ttsState.chunkStartedAt ? Date.now() - ttsState.chunkStartedAt : 0;
  ttsClearTimers();
  if (ttsState.pendingLight) { clearTimeout(ttsState.pendingLight); ttsState.pendingLight = null; }
  if (ttsState.audio) { try { ttsState.audio.pause(); } catch (e) {} }
  if ("speechSynthesis" in window) { try { speechSynthesis.cancel(); } catch (e) {} }
  ttsUi();
  ttsMediaSession();
}
function ttsResume() {
  if (ttsState.playing || !ttsState.chunks.length) return;
  try { if (typeof stopPlayback === "function") stopPlayback(); } catch (e) {}
  const a = ttsState.audio;
  const chunk = ttsState.chunks[ttsState.idx];
  ttsState.playing = true;
  ttsState.paused = false;
  ttsUi();
  ttsMediaSession();
  if (a && a.src && !a.ended && chunk) {
    // Exact resume inside the chunk (lock-screen pause/play).
    const token = ttsState.token;
    ttsState.chunkStartedAt = Date.now() - (ttsState.pausedElapsed || 0);
    const pr = a.play();
    if (pr && pr.catch) pr.catch(() => { if (token === ttsState.token && ttsState.playing) ttsSpeakChunk(token); });
    if (!ttsState.boundarySeen) ttsFallbackTiming(chunk, token, ttsState.pausedElapsed || 0);
    ttsPreloadNext();
  } else {
    ttsSpeakChunk(ttsState.token);
  }
}
function ttsJump(dir) {
  if (!ttsState.chunks.length) return;
  const target = Math.min(ttsState.chunks.length - 1, Math.max(0, ttsState.idx + dir));
  if (target === ttsState.idx && ttsState.playing) return;
  ttsState.idx = target;
  ttsState.token++;
  ttsState.playing = true;
  ttsState.paused = false;
  ttsState.pausedElapsed = 0;
  if (ttsState.audio) { try { ttsState.audio.pause(); } catch (e) {} }
  if ("speechSynthesis" in window) { try { speechSynthesis.cancel(); } catch (e) {} }
  ttsSpeakChunk(ttsState.token);
}
function ttsStop(resetUi) {
  ttsReleaseMedia();
  ttsState.pausedElapsed = 0;
  ttsState.nextAudio = null; ttsState.nextIdx = -1;
  ttsState.token++;
  ttsState.playing = false;
  ttsState.paused = false;
  ttsState.idx = 0;
  if ("speechSynthesis" in window) { try { speechSynthesis.cancel(); } catch (e) {} }
  if (ttsState.audio) { try { ttsState.audio.pause(); ttsState.audio.removeAttribute("src"); ttsState.audio.load(); } catch (e) {} }
  if (ttsState.resumeTimer) { clearInterval(ttsState.resumeTimer); ttsState.resumeTimer = null; }
  ttsClearHighlight();
  if (resetUi !== false) ttsUi();
}
function ttsVoice() {
  // Male voice only (Mamun): a device Bengali voice is used only when
  // it is recognisably male; otherwise the online male voice
  // (bn-BD-PradeepNeural via api/tts) reads the tafsir.
  const voices = speechSynthesis.getVoices() || [];
  const bn = voices.filter((v) => /^bn/i.test(v.lang) || /bengali|বাংলা/i.test(v.name));
  return bn.find((v) => /pradeep|bashkar|male|পুরুষ/i.test(v.name)) || null;
}

function ttsWaitVoices(timeoutMs) {
  // Desktop Chrome/Edge load the voice list asynchronously: getVoices()
  // is often [] at first, so a Bengali voice that exists is missed and
  // the utterance is silently dropped. Wait briefly for voiceschanged.
  return new Promise((resolve) => {
    let vs = [];
    try { vs = speechSynthesis.getVoices() || []; } catch (e) {}
    if (vs.length || !("speechSynthesis" in window)) return resolve(vs);
    let done = false;
    const finish = () => { if (!done) { done = true; try { speechSynthesis.onvoiceschanged = null; } catch (e) {} resolve(speechSynthesis.getVoices() || []); } };
    try { speechSynthesis.onvoiceschanged = finish; } catch (e) {}
    setTimeout(finish, timeoutMs || 900);
  });
}
function ttsOnlineChunk(chunk, token) {
  // Laptop fallback (v3.52.16): many Windows laptops have no Bengali
  // voice installed, so speechSynthesis says nothing at all. Read the
  // chunk with an online Bengali voice instead (needs internet).
  // Same-origin proxy (api/tts.js): the upstream voice endpoint 404s
  // when the request carries our site as Referer, and <audio> cannot
  // reliably suppress it — that is why the laptop voice failed.
  const url = ttsChunkUrl(chunk);
  const audio = ttsAudioEl(); // one persistent element: lock screen keeps it
  audio.src = url;
  let started = false;
  const begin = () => {
    if (started || token !== ttsState.token || !ttsState.playing) return;
    started = true;
    ttsState.chunkStartedAt = Date.now();
    if (!ttsState.boundarySeen) ttsFallbackTiming(chunk, token);
    ttsMediaSession();
    ttsPreloadNext();
  };
  audio.onplaying = begin;
  audio.onloadedmetadata = () => { if (token === ttsState.token) ttsMediaSession(); };
  audio.onended = () => {
    if (token !== ttsState.token || !ttsState.playing) return;
    ttsCalibrate(chunk); ttsState.idx++; ttsSpeakChunk(token);
  };
  let retried = false;
  audio.onerror = () => {
    if (token !== ttsState.token || !ttsState.playing) return;
    if (!retried) { retried = true; try { audio.load(); audio.play().catch(() => {}); } catch (e) {} return; }
    ttsState.playing = false; ttsState.paused = true;
    ttsClearHighlight(); ttsUi(); ttsMediaSession();
    const st = $(ttsState.prefix + "TtsStatus");
    if (st) st.textContent = "ছেলে কণ্ঠের অনলাইন ভয়েস চলল না — ইন্টারনেট দেখে আবার চাপো।";
  };
  const pr = audio.play();
  if (pr && pr.catch) pr.catch(() => { /* onerror / status handles it */ });
  ttsState.timers.push(setTimeout(begin, 1200));
}
function ttsSpeakChunk(token) {
  if (token !== ttsState.token || !ttsState.playing) return;
  if (ttsState.idx >= ttsState.chunks.length) { // finished
    ttsState.playing = false; ttsState.paused = false; ttsState.idx = 0;
    ttsReleaseMedia();
    ttsClearHighlight(); ttsUi();
    const st = $(ttsState.prefix + "TtsStatus");
    if (st) st.textContent = "✓ পড়া শেষ";
    return;
  }
  const chunk = ttsState.chunks[ttsState.idx];
  ttsClearHighlight();
  ttsState.boundarySeen = false;
  ttsState.lastLit = -1;
  ttsState.chunkStartedAt = 0;
  // No word lit yet: the voice has not sounded (v3.52.13).
  ttsUi();
  ttsMediaSession();
  // Always the audio-element male voice: only it shows on the lock
  // screen and keeps playing locked (speechSynthesis does neither).
  ttsState.mode = "online";
  ttsOnlineChunk(chunk, token); return;
  const u = new SpeechSynthesisUtterance(chunk.text);
  u.lang = "bn-BD";
  const voice = ttsVoice();
  if (voice) { u.voice = voice; u.lang = voice.lang; }
  u.rate = 0.95;
  let started = false;
  const beginTiming = () => {
    if (started || token !== ttsState.token || !ttsState.playing) return;
    started = true;
    ttsState.chunkStartedAt = Date.now();
    if (!ttsState.boundarySeen) ttsFallbackTiming(chunk, token);
  };
  u.onstart = beginTiming;
  u.onboundary = (e) => {
    if (token !== ttsState.token || !ttsState.playing) return;
    if (typeof e.charIndex !== "number") return;
    if (!started) beginTiming();
    let i = ttsWordAtChar(chunk, e.charIndex);
    // Plausibility guard: the voice cannot have reached a word far
    // beyond what the elapsed time allows (some engines fire boundary
    // events ahead of the sound). Cap at the time-plausible word.
    const elapsed = Date.now() - (ttsState.chunkStartedAt || Date.now());
    let budget = Math.max(0, elapsed - 150) / Math.max(45, ttsState.msPerChar * 0.55);
    let cap = 0, acc = 0;
    for (let k = 0; k < chunk.words.length; k++) {
      if (acc <= budget) cap = k; else break;
      acc += ttsWordWeight(chunk.words[k]);
    }
    if (i > cap + 2) i = cap + 2;
    if (i <= ttsState.lastLit) return; // never move backwards
    ttsState.boundarySeen = true;
    ttsClearTimers();
    // Light slightly after the event: boundary events can precede the
    // audible word, and Mamun saw the light ahead of the voice.
    if (ttsState.pendingLight) clearTimeout(ttsState.pendingLight);
    ttsState.pendingLight = setTimeout(() => {
      if (token !== ttsState.token || !ttsState.playing || i <= ttsState.lastLit) return;
      ttsState.lastLit = i;
      ttsLightWord(chunk.words[i]);
    }, 120);
  };
  // Some engines never fire onstart either; start the estimate anyway.
  ttsState.timers.push(setTimeout(beginTiming, 900)); // only if onstart never fires
  u.onend = () => { if (token === ttsState.token && ttsState.playing) { ttsCalibrate(chunk); ttsState.idx++; ttsSpeakChunk(token); } };
  u.onerror = (e) => {
    if (token !== ttsState.token || !ttsState.playing) return;
    if (e && (e.error === "interrupted" || e.error === "canceled")) return;
    // No Bengali voice on this device (typical laptop): switch the
    // whole reading to the online voice instead of skipping silently.
    ttsState.mode = "online";
    ttsState.note = "ছেলে কণ্ঠ";
    ttsSpeakChunk(token);
  };
  speechSynthesis.speak(u);
}
function ttsWire(prefix, boxId, meta) {
  ttsStop(false);
  ttsState.meta = meta || null;
  ttsState.prefix = prefix;
  ttsState.ready = false;
  ttsState.chunks = [];
  const play = $(prefix + "TtsPlay"), pause = $(prefix + "TtsPause"), stop = $(prefix + "TtsStop");
  if (!play) return;
  if ("speechSynthesis" in window) {
    try { speechSynthesis.getVoices(); } catch (e) {} // warm up voice list
    try { speechSynthesis.onvoiceschanged = () => {}; } catch (e) {}
  } // no speechSynthesis: online voice fallback still works
  play.onclick = () => {
    if (ttsState.paused && ttsState.chunks.length) { ttsResume(); return; }
    const box = $(boxId);
    if (!box) return;
    ttsState.chunks = ttsChunksFromBox(box);
    ttsState.idx = 0;
    ttsState.paused = false;
    ttsState.pausedElapsed = 0;
    ttsState.nextAudio = null; ttsState.nextIdx = -1;
    if (!ttsState.chunks.length) {
      const st = $(prefix + "TtsStatus");
      if (st) st.textContent = "পড়ার মতো লেখা পাওয়া যায়নি।";
      return;
    }
    try { if (typeof stopPlayback === "function") stopPlayback(); } catch (e) {}
    ttsState.playing = true;
    ttsState.mode = "online";
    ttsState.note = "ছেলে কণ্ঠ";
    const token = ++ttsState.token;
    if ("speechSynthesis" in window) { try { speechSynthesis.cancel(); } catch (e) {} }
    ttsUi();
    ttsMediaSession();
    ttsSpeakChunk(token);
  };
  pause.onclick = () => ttsPause();
  stop.onclick = () => ttsStop();
  ttsUi();
}
function ttsSetReady(prefix, boxId, ready, meta) {
  if (ttsState.prefix !== prefix) return;
  if (meta) ttsState.meta = meta;
  ttsStop(false);
  const box = $(boxId);
  ttsState.ready = !!ready;
  ttsState.chunks = ready && box ? ttsChunksFromBox(box) : [];
  ttsState.idx = 0;
  ttsUi();
}

async function openShanPopup(ayahN) {
  const d = currentData[ayahN];
  if (!d) return;
  const key = `${d.surah.n}:${ayahN}`;
  let shanHtml;
  if (d.shanObj) {
    shanHtml = `<p class="shan-text">${wrapArabicText(esc(d.shanObj.text))}</p>` +
      (d.shanObj.source && d.shanObj.source.trim()
        ? `<p class="credit">উৎস: ${esc(d.shanObj.source)}</p>` : "");
  } else {
    shanHtml = `<p class="shan-text">নির্দিষ্ট শানে নুযূল পাওয়া যায়নি</p>` +
      (d.shanKnown ? "" : `<p class="credit">এই আয়াতের শানে নুযূল যাচাই করে যোগ করা হচ্ছে। নিচের তাফসীরে প্রসঙ্গ থাকতে পারে।</p>`);
  }
  openModal(`
    <div class="sheet-layout">
      <div class="sheet-head"><div class="sheet-head-row"><h3>শানে নুযূল</h3><span class="sheet-sub">সূরা ${esc(d.surah.bn)} · আয়াত ${bnNum(ayahN)}</span></div></div>
      <div class="sheet-body">
        ${shanHtml}
        <div class="label">তাফসীর — ইবনে কাসীর (বাংলা)</div>
        ${ttsControlsHtml("shan")}
        <div id="tafsirBox" class="tafsir-box">লোড হচ্ছে…</div>
      </div>
      <div class="sheet-foot"><button id="shanCloseBtn" class="primary-btn">বন্ধ করো</button></div>
    </div>`, { kind: "shan", ayah: ayahN, sheet: true });
  $("shanCloseBtn").onclick = closeModal;
  ttsWire("shan", "tafsirBox", { surahBn: d.surah.bn, ayah: ayahN, tafsirBn: "তাফসীর ইবনে কাসীর" });
  try {
    // Same path as tafsir popup: downloaded chapter (data/tafsir-164-N.json),
    // per-ayah cache and legacy names all read offline (QA bug 4).
    const text = await fetchTafsirText(164, d.surah.n, ayahN);
    $("tafsirBox").innerHTML = text
      ? sanitizeTafsir(text) + '<p class="credit">উৎস: তাফসীর ইবনে কাসীর (বাংলা), Tawheed Publication — Quran.com</p>'
      : "এই আয়াতের তাফসীর পাওয়া যায়নি।";
    ttsSetReady("shan", "tafsirBox", !!text);
  } catch (e) {
    $("tafsirBox").textContent = "তাফসীর লোড করা যায়নি। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করো।";
  }
}



/* ---------- তাফসির popup: multi Bengali tafsir (v3.42.12) ----------
   Net-dependent by the user's choice: tapping "তাফসির" fetches ONLY
   that ayah from the selected Bengali tafsir on Quran.com. The select
   box at the top lists all four; the last choice is remembered.
   A viewed ayah is cached, and a surah downloaded from the sidebar
   offline panel (offline.js) reads fully offline. */
const TAFSIR_LIST = [
  { id: 164, bn: "তাফসীর ইবনে কাসীর", credit: "তাফসীর ইবনে কাসীর (বাংলা), Tawheed Publication — Quran.com", estPerAyah: 9000 },
  { id: 165, bn: "আহসানুল বায়ান", credit: "তাফসীর আহসানুল বায়ান (বাংলা), Bayaan Foundation — Quran.com", estPerAyah: 2500 },
  { id: 166, bn: "তাফসীর আবু বকর যাকারিয়া", credit: "তাফসীর আবু বকর যাকারিয়া (বাংলা), King Fahd Quran Printing Complex — Quran.com", estPerAyah: 4500 },
  { id: 381, bn: "তাফসীর ফাতহুল মাজীদ", credit: "তাফসীর ফাতহুল মাজীদ (বাংলা) — Quran.com", estPerAyah: 4500 },
];
function selectedTafsirId() {
  const id = Number(localStorage.getItem("aq-tafsir-id"));
  return TAFSIR_LIST.some((t) => t.id === id) ? id : 164;
}
function tafsirChapterUrl(id, surahN) {
  return new URL(`data/tafsir-${id}-${surahN}.json`, location.href).href;
}
/* Grouped tafsir text may sit on the group's first OR last ayah
   (Fathul Majid stores it on the last), so resolve exact, else the
   nearest previous non-empty, else the next non-empty. */
function tafsirTextFromChapter(tdata, ayahN) {
  const t = (tdata && tdata.t) || {};
  if (t[String(ayahN)]) return t[String(ayahN)];
  const keys = Object.keys(t).filter((k) => t[k]).map(Number).sort((a, b) => a - b);
  const prev = keys.filter((a) => a < ayahN).pop();
  if (prev != null) return t[String(prev)];
  const next = keys.find((a) => a > ayahN);
  return next != null ? t[String(next)] : null;
}
async function fetchTafsirText(id, surahN, ayahN) {
  const key = `${surahN}:${ayahN}`;
  const ayahUrl = new URL(`data/tafsir-${id}-ayah-${surahN}-${ayahN}.json`, location.href).href;
  let cache = null;
  if ("caches" in window) {
    cache = await caches.open("akkhorik-quran-data-v1");
    const hit = await cache.match(ayahUrl);
    if (hit) { const txt = (await hit.json()).text; if (txt) return txt; }
    // Downloaded chapter (sidebar tafsir download) reads offline.
    const ch = await cache.match(tafsirChapterUrl(id, surahN));
    if (ch) { const txt = tafsirTextFromChapter(await ch.json(), ayahN); if (txt) return txt; }
    if (id === 164) { // legacy caches from older versions
      const old = await cache.match(new URL(`data/tafsir-ayah-${surahN}-${ayahN}.json`, location.href).href);
      if (old) { const txt = (await old.json()).text; if (txt) return txt; }
      const oldCh = await cache.match(new URL(`data/tafsir-${surahN}.json`, location.href).href);
      if (oldCh) { const txt = tafsirTextFromChapter(await oldCh.json(), ayahN); if (txt) return txt; }
    }
  }
  let text = null;
  const res = await fetch(`${API}/tafsirs/${id}/by_ayah/${key}`);
  if (!res.ok) throw new Error("HTTP " + res.status);
  const data = await res.json();
  text = data.tafsir && data.tafsir.text;
  if (!text) {
    // Some tafsirs return empty per-ayah for grouped text; the chapter
    // file holds it on a neighbouring ayah.
    const cres = await fetch(`${API}/tafsirs/${id}/by_chapter/${surahN}?per_page=300`);
    if (cres.ok) {
      const t = {};
      ((await cres.json()).tafsirs || []).forEach((x) => {
        t[String(Number(x.verse_key.split(":")[1]))] = x.text || "";
      });
      text = tafsirTextFromChapter({ t }, ayahN);
    }
  }
  if (text && cache) {
    try {
      await cache.put(ayahUrl, new Response(JSON.stringify({ key, text }),
        { headers: { "Content-Type": "application/json" } }));
    } catch (e) { /* saving is best-effort */ }
  }
  return text || null;
}
async function openTafsirPopup(ayahN) {
  const d = currentData[ayahN];
  if (!d) return;
  const options = TAFSIR_LIST.map((t) =>
    `<option value="${t.id}"${t.id === selectedTafsirId() ? " selected" : ""}>${esc(t.bn)} (বাংলা)</option>`).join("");
  openModal(`
    <div class="sheet-layout">
      <div class="sheet-head">
        <div class="sheet-head-row"><h3>তাফসির</h3><span class="sheet-sub">সূরা ${esc(d.surah.bn)} · আয়াত ${bnNum(ayahN)}</span></div>
        <select id="tafsirSelect" class="tafsir-select" aria-label="কোন তাফসির পড়বে বেছে নাও">${options}</select>
        ${ttsControlsHtml("tafsir")}
      </div>
      <div class="sheet-body"><div id="tafsirOnlyBox" class="tafsir-box">লোড হচ্ছে…</div></div>
      <div class="sheet-foot"><button id="tafsirCloseBtn" class="primary-btn">বন্ধ করো</button></div>
    </div>`,
    { kind: "tafsir", ayah: ayahN, sheet: true });
  $("tafsirCloseBtn").onclick = closeModal;
  ttsWire("tafsir", "tafsirOnlyBox", { surahBn: d.surah.bn, ayah: ayahN, tafsirBn: (TAFSIR_LIST.find((t) => t.id === selectedTafsirId()) || TAFSIR_LIST[0]).bn });
  let reqSeq = 0;
  async function load(id) {
    const seq = ++reqSeq;
    const box = $("tafsirOnlyBox");
    if (!box) return;
    ttsSetReady("tafsir", "tafsirOnlyBox", false);
    box.textContent = "লোড হচ্ছে…";
    const meta = TAFSIR_LIST.find((t) => t.id === id) || TAFSIR_LIST[0];
    try {
      const text = await fetchTafsirText(id, d.surah.n, ayahN);
      if (seq !== reqSeq) return; // a newer selection superseded this
      const el = $("tafsirOnlyBox");
      if (el) el.innerHTML = text
        ? sanitizeTafsir(text) + `<p class="credit">উৎস: ${esc(meta.credit)}</p>`
        : "এই আয়াতের তাফসির এই বইয়ে পাওয়া যায়নি। উপরের তালিকা থেকে অন্য তাফসির বেছে দেখো।";
      if (el) ttsSetReady("tafsir", "tafsirOnlyBox", !!text, { surahBn: d.surah.bn, ayah: ayahN, tafsirBn: meta.bn });
    } catch (e) {
      if (seq !== reqSeq) return;
      const el = $("tafsirOnlyBox");
      if (el) el.textContent =
        "তাফসির লোড করা যায়নি — এই আয়াতের তাফসির এখনো ফোনে সেভ হয়নি, তাই ইন্টারনেট লাগবে। নেট এলে আবার চেষ্টা করো; একবার দেখলে বা সূরার তাফসির ডাউনলোড করে রাখলে পরে অফলাইনেও পড়া যাবে।";
    }
  }
  $("tafsirSelect").addEventListener("change", (e) => {
    const id = Number(e.target.value);
    try { localStorage.setItem("aq-tafsir-id", String(id)); } catch (err) {}
    load(id);
  });
  load(selectedTafsirId());
}

/* ---------- In-surah live search (only the open surah) ---------- */
/* Synonym search: common Bengali Islamic terms have several spellings /
   same-meaning words (রোজা = সিয়াম, নামাজ = সালাত). Searching one must
   find ayahs written with another. expandQuery returns every variant in
   the group; search + highlight then match any of them. */
const SYNONYM_GROUPS = [
  ["শিঙ্গা", "সিঙ্গা", "শিঙা", "trumpet", "الصور", "صور"],
  ["রোজা", "রোযা", "সিয়াম", "সওম", "fasting", "sawm", "siyam", "roja", "roza"],
  ["নামাজ", "নামায", "সালাত", "সলাত", "সালাহ", "সালাৎ", "prayer", "pray", "salah", "salat", "namaz"],
  ["যাকাত", "জাকাত", "zakat", "jakat"],
  ["হজ", "হজ্জ", "হাজ্জ", "hajj", "pilgrimage"],
  ["জান্নাত", "যান্নাত", "বেহেশত", "বেহেস্ত", "paradise", "jannat"],
  ["জাহান্নাম", "দোজখ", "দোযখ", "hell", "jahannam"],
  ["কোরআন", "কুরআন", "কোরান", "কুরান", "quran", "koran", "qur'an"],
  ["দোয়া", "দুআ", "supplication", "dua"],
  ["ঈমান", "ইমান", "faith", "iman"],
  ["কিয়ামত", "কেয়ামত", "day of judgment", "qiyamat", "kiyamat"],
  ["ফেরেশতা", "ফিরিশতা", "ফেরেস্তা", "angel", "feresta"],
  ["ইবাদত", "এবাদত", "উপাসনা", "worship", "ibadat"],
  ["তওবা", "তোবা", "repentance", "tawba", "toba"],
  ["গুনাহ", "পাপ", "sin", "gunah"],
  ["সওয়াব", "ছওয়াব", "সোয়াব", "reward", "sawab"],
  ["আল্লাহ", "খোদা", "allah"],
  ["নবী", "নবি", "পয়গম্বর", "prophet", "nabi"],
  ["রাসূল", "রসুল", "রাসুল", "messenger", "rasul"],
  ["মৃত্যু", "মরণ", "death", "mrittu"],
  ["কবর", "সমাধি", "grave", "kobor"],
  ["আখিরাত", "আখেরাত", "পরকাল", "afterlife", "akhirat"],
  ["দুনিয়া", "world", "duniya"],
  ["সাদকা", "সদকা", "charity", "sadka"],
  ["ফরজ", "ফরয", "farz", "obligatory"],
  ["সুন্নত", "সুন্নাহ", "সুন্নাত", "sunnah", "sunnat"],
  ["হারাম", "নিষিদ্ধ", "haram", "forbidden"],
  ["হালাল", "বৈধ", "halal", "lawful"],
  ["মাদ্রাসা", "মাদরাসা", "madrasa"],
  ["আলেম", "আলিম", "scholar", "alem"],
  ["হাফেজ", "হাফিজ", "hafiz", "hafez"],
  ["কারি", "ক্বারী", "ক্বারি", "qari"],
  ["মুফতি", "মুফতী", "mufti"],
  ["মুয়াজ্জিন", "মোয়াজ্জিন", "muezzin", "moazzin"],
  ["আজান", "আযান", "adhan", "azan"],
  ["একামত", "ইকামত", "iqamah"],
  ["জুমা", "জুম্মা", "জুমআ", "জুমুআ", "friday", "juma"],
  ["ঈদ", "ইদ", "eid"],
  ["কুরবানি", "কোরবানি", "কুরবানী", "qurbani", "korbani", "sacrifice"],
  ["আকিকা", "আকীকা"],
  ["জানাজা", "জানাযা", "janaza", "funeral"],
  ["গোসল", "গুসল", "ghusl", "gosol"],
  ["ওজু", "অজু", "উজু", "wudu", "ablution", "oju"],
  ["তায়াম্মুম", "তায়াম্মম"],
  ["পবিত্র", "পাক"],
  ["অপবিত্র", "নাপাক"],
  ["হায়েজ", "হায়েয"],
  ["সাহরি", "সেহরি", "সেহেরি", "sahri", "sehri"],
  ["ইফতার", "এফতার", "iftar"],
  ["তারাবি", "তারাবী", "তারাবিহ", "tarabi", "taraweeh"],
  ["তাহাজ্জুদ", "তাহাজ্জত", "tahajjud"],
  ["বিতর", "বেতের", "witr", "bitor"],
  ["ফজর", "ফযর", "fajr", "fojor"],
  ["জোহর", "যোহর", "জুহর", "dhuhr", "johor"],
  ["আসর", "আছর", "asr", "asor"],
  ["মাগরিব", "মাগরীব", "maghrib", "magrib"],
  ["এশা", "ইশা", "isha", "esha"],
  ["রমজান", "রমযান", "রামাদান", "ramadan", "romjan"],
  ["মহররম", "মোহররম", "muharram", "mohorrom"],
  ["হিজরি", "হিজরী", "hijri"],
  ["মক্কা", "মাক্কা", "makkah", "makka", "mecca"],
  ["মদিনা", "মদীনা", "madinah", "modina", "medina"],
  ["উহুদ", "ওহুদ", "uhud", "ohud"],
  ["মিরাজ", "মেরাজ", "miraj"],
  ["লাইলাতুল কদর", "শবে কদর"],
  ["শবে বরাত", "লাইলাতুল বরাত"],
  ["আরাফা", "আরাফাত", "arafat"],
  ["মিনা", "মীনা", "mina"],
  ["মুজদালিফা", "মুযদালিফা"],
  ["জমজম", "যমযম", "zamzam", "jomjom"],
  ["তাওয়াফ", "তোয়াফ", "tawaf"],
  ["ইহরাম", "এহরাম", "ihram"],
  ["উমরা", "ওমরা", "umrah", "umra", "omra"],
  ["হাজি", "হাজী", "haji"],
  ["কাফির", "কাফের", "disbeliever", "kafir"],
  ["মুশরিক", "মুশরেক", "mushrik", "polytheist"],
  ["মুনাফিক", "মুনাফেক", "hypocrite", "munafik"],
  ["মুমিন", "মোমিন", "believer", "mumin"],
  ["মুসলিম", "মুসলমান", "muslim"],
  ["ইহুদি", "ইহুদী", "ইয়াহুদি", "jew", "jewish", "ihudi"],
  ["খ্রিস্টান", "খৃষ্টান", "নাসারা", "christian", "khristan"],
  ["শিরক", "শেরেক", "shirk"],
  ["কুফর", "কুফরি", "কুফুরি", "kufr"],
  ["বিদআত", "বেদাত", "বিদয়াত", "bidah", "bidat"],
  ["হিংসা", "ঈর্ষা", "envy", "jealousy", "hingsa"],
  ["অহংকার", "অহঙ্কার", "দম্ভ", "pride", "arrogance", "ohongkar"],
  ["ক্রোধ", "রাগ", "গোস্বা", "anger", "raag"],
  ["ধৈর্য", "সবর", "patience", "sabr", "dhoirjo"],
  ["কৃতজ্ঞতা", "শুকরিয়া", "শোকর", "gratitude", "shukriya"],
  ["ক্ষমা", "মাফ", "মার্জনা", "forgiveness", "khoma"],
  ["রহমত", "করুণা", "দয়া", "mercy", "rohmat"],
  ["নেয়ামত", "নিয়ামত", "blessing", "neyamot"],
  ["রিজিক", "রিযিক", "রিজক", "provision", "rijik"],
  ["হেদায়েত", "হিদায়াত", "হেদায়াত", "guidance", "hedayet"],
  ["গোমরাহি", "গুমরাহি", "পথভ্রষ্টতা"],
  ["সত্য", "হক", "truth", "sotyo"],
  ["মিথ্যা", "মিছা", "lie", "falsehood", "mittha"],
  ["ন্যায়", "ইনসাফ", "ন্যায়বিচার", "justice", "insaf"],
  ["অন্যায়", "জুলুম", "অত্যাচার", "injustice", "julum"],
  ["যুদ্ধ", "লড়াই", "war", "juddho"],
  ["শহীদ", "শহিদ", "martyr", "shohid"],
  ["গাজী", "গাজি"],
  ["বন্দি", "বন্দী", "কয়েদি", "prisoner", "captive", "bandi"],
  ["দাস", "গোলাম", "ক্রীতদাস", "slave", "das"],
  ["স্ত্রী", "বউ", "পত্নী", "wife", "bou"],
  ["স্বামী", "পতি", "husband", "shami"],
  ["বিবাহ", "বিয়ে", "নিকাহ", "marriage", "biye", "nikah"],
  ["তালাক", "বিচ্ছেদ", "divorce", "talak"],
  ["মোহর", "দেনমোহর", "মোহরানা"],
  ["ওয়ারিশ", "উত্তরাধিকারী"],
  ["সম্পদ", "ধন", "wealth", "sompod"],
  ["সোনা", "স্বর্ণ", "gold", "sona"],
  ["রূপা", "রুপা", "রৌপ্য", "silver", "rupa"],
  ["মদ", "শরাব", "wine", "alcohol"],
  ["সুদ", "রিবা", "interest", "usury", "sud", "الربا", "ربا"],
  ["ব্যভিচার", "জিনা", "যিনা", "adultery", "fornication", "jina"],
  ["তসবিহ", "তাসবিহ", "তসবীহ", "tasbih", "tosbih"],
  ["জিকির", "যিকির", "জেকের", "স্মরণ", "dhikr", "jikir"],
  ["দরুদ", "দরূদ", "dorud"],
  ["তাওহীদ", "তাওহিদ", "একত্ববাদ", "tawhid"],
  ["শরিয়ত", "শরীয়ত", "শরিয়াহ", "shariah", "shariyat"],
  ["ফিকহ", "ফেকাহ", "fiqh"],
  ["হাদিস", "হাদীস", "hadith", "hadis"],
  ["সীরাত", "seerah"],
  ["তাফসির", "তাফসীর", "tafsir"],
  ["মাজহাব", "মাযহাব", "madhhab", "majhab"],
  ["সুন্নি", "সুন্নী", "sunni"],
  ["সুফি", "সূফি", "sufi"],
  ["ওলি", "অলি", "আউলিয়া", "wali", "oli"],
  ["সাহাবি", "সাহাবী", "সাহাবা", "companion", "sahabi"],
  ["খলিফা", "খলীফা", "caliph", "khalifa"],
  ["বাদশা", "বাদশাহ", "badsha"],
  ["সৈন্য", "সেনা", "army", "soldier", "soinno"],
  ["তরবারি", "তলোয়ার", "sword", "torbari"],
  ["তীর", "বাণ", "arrow", "tir"],
  ["ঘোড়া", "অশ্ব", "horse", "ghora"],
  ["গরু", "গাভী", "cow", "goru", "البقرة", "بقرة"],
  ["ভেড়া", "মেষ", "sheep", "bhera"],
  ["শূকর", "শুকর", "শুয়োর", "pig", "swine", "shukor"],
  ["সাপ", "সর্প", "snake", "shap"],
  ["পাখি", "পক্ষী", "bird", "pakhi"],
  ["মাছ", "মৎস্য", "fish", "mach"],
  ["গাছ", "বৃক্ষ", "tree", "gach"],
  ["আঙুর", "আঙ্গুর", "grape", "angur"],
  ["জলপাই", "জয়তুন", "olive", "jolpai"],
  ["ডুমুর", "তীন", "fig", "dumur"],
  ["আনার", "ডালিম", "pomegranate", "anar"],
  ["দুধ", "দুগ্ধ", "milk", "dudh"],
  ["পানি", "জল", "water", "pani"],
  ["আগুন", "অগ্নি", "fire", "agun"],
  ["বাতাস", "হাওয়া", "বায়ু", "wind", "batas"],
  ["বৃষ্টি", "বরষা", "rain", "brishti"],
  ["বিদ্যুৎ", "বিজলি", "lightning", "biddut"],
  ["সূর্য", "সুরুজ", "sun", "surjo"],
  ["চাঁদ", "চন্দ্র", "moon", "chad"],
  ["নক্ষত্র", "তারা", "star", "tara"],
  ["আকাশ", "আসমান", "sky", "akash"],
  ["জমিন", "যমিন", "ভূমি", "পৃথিবী", "earth", "land", "jomin"],
  ["পাহাড়", "পর্বত", "mountain", "pahar"],
  ["সমুদ্র", "সাগর", "sea", "ocean", "somudro"],
  ["মরুভূমি", "মরু", "desert", "morubhumi"],
  ["বাগান", "উদ্যান", "garden", "bagan"],
  ["ঘর", "বাড়ি", "গৃহ", "house", "home", "ghor"],
  ["দরজা", "দ্বার", "door", "dorja"],
  ["রাস্তা", "পথ", "road", "path", "rasta"],
  ["সিরাত", "الصراط", "صراط"],
  ["সেতু", "পুল", "bridge", "setu"],
  ["শহর", "নগর", "city", "shohor"],
  ["মানুষ", "মানব", "ইনসান", "man", "human", "manush"],
  ["নারী", "মহিলা", "woman", "nari"],
  ["শিশু", "বাচ্চা", "child", "shishu"],
  ["বৃদ্ধ", "বুড়ো", "elderly", "briddho"],
  ["যুবক", "তরুণ", "young", "jubok"],
  ["মা", "মাতা", "আম্মা", "mother", "ma"],
  ["বাবা", "পিতা", "আব্বা", "father", "baba"],
  ["ভাই", "ভ্রাতা", "brother", "bhai"],
  ["বোন", "ভগিনী", "sister", "bon"],
  ["ছেলে", "পুত্র", "son", "chele"],
  ["মেয়ে", "কন্যা", "daughter", "meye"],
  ["বন্ধু", "মিত্র", "friend", "bondhu"],
  ["শত্রু", "দুশমন", "enemy", "shotru"],
  ["দরিদ্র", "গরিব", "poor", "doridro", "gorib"],
  ["এতিম", "অনাথ", "orphan", "etim"],
  ["বধির", "deaf", "bodhir"],
  ["বোবা", "মূক", "mute", "boba"],
  ["রোগ", "ব্যাধি", "অসুখ", "illness", "disease", "rog"],
  ["ঔষধ", "ওষুধ", "medicine", "oushodh"],
  ["ঘুম", "নিদ্রা", "sleep", "ghum"],
  ["স্বপ্ন", "খোয়াব", "dream", "shopno"],
  ["ভয়", "ডর", "খওফ", "fear", "bhoy"],
  ["ভালোবাসা", "মহব্বত", "প্রেম", "love", "bhalobasha"],
  ["আনন্দ", "খুশি", "happiness", "joy", "anondo"],
  ["কান্না", "ক্রন্দন", "crying", "kanna"],
  ["জ্ঞান", "ইলম", "knowledge", "gyan"],
  ["অজ্ঞতা", "মূর্খতা", "ignorance", "oggota"],
  ["বুদ্ধি", "আকল", "intellect", "buddhi"],
  ["হৃদয়", "অন্তর", "কলব", "heart", "hridoy"],
  ["বুক", "বক্ষ", "chest", "صدر", "الصدر", "صدور", "الصدور"],
  ["চোখ", "নয়ন", "eye", "chokh"],
  ["কান", "কর্ণ", "ear"],
  ["হাত", "হস্ত", "hand", "haat"],
  ["পা", "পদ", "চরণ", "foot"],
  ["মাথা", "মস্তক", "head", "matha"],
  ["চুল", "কেশ", "hair", "chul"],
  ["হাড়", "অস্থি", "bone", "har"],
  ["মাংস", "গোশত", "meat", "flesh", "mangsho"],
  ["চামড়া", "ত্বক", "skin", "chamra"],
  ["রূহ", "রুহ", "spirit", "الروح", "روح"],
  ["নফস", "soul", "النفس", "نفس"],
  ["শরীর", "দেহ", "body", "shorir"],
  ["জীবন", "হায়াত", "life", "jibon"],
  ["দিন", "দিবস", "day"],
  ["রাত", "রাত্রি", "নিশি", "night", "raat"],
  ["সকাল", "প্রভাত", "morning", "sokal"],
  ["বছর", "বৎসর", "year", "bochor"],
  ["সপ্তাহ", "হপ্তা", "week", "soptaho"],
  ["ভালো", "উত্তম", "good", "bhalo"],
  ["মন্দ", "খারাপ", "bad", "evil", "mondo"],
  ["বড়", "বৃহৎ", "big", "great", "boro"],
  ["ছোট", "ক্ষুদ্র", "small", "choto"],
  ["শক্তিশালী", "শক্তিমান", "strong", "shoktishali"],
  ["ধনী", "বিত্তবান", "rich", "dhoni"],
  ["শয়তান", "সয়তান", "satan", "devil", "shoytan"],
  ["ইবলিস", "ইবলীস", "iblis"],
  ["মসজিদ", "mosque", "masjid"],
  ["রব", "প্রতিপালক", "প্রভু", "lord", "rabb"],
  ["শান্তি", "সালাম", "peace", "shanti"],
  ["আশা", "উম্মিদ", "hope", "asha"],
  ["ইমাম", "imam"],
  ["উট", "camel"],
  ["গ্রাম", "জনপদ", "village", "town"],
  ["মুখ", "face", "mukh"],
  ["দুর্বল", "weak", "durbol"],
  ["রক্ত", "blood", "rokto"],
  ["নদী", "river", "nodi"],
  ["বিধবা", "widow", "bidhoba"],
  ["অন্ধ", "blind", "ondho"],
  ["হাসি", "laughter", "hasi"],
  ["জুয়া", "gambling", "jua"],
  ["চুরি", "theft", "churi"],
  ["ঘুষ", "bribe", "ghush"],
  ["ছাগল", "goat", "chagol"],
  ["কুকুর", "dog", "kukur"],
  ["ফল", "fruit", "fol"],
  ["মধু", "honey", "modhu"],
  ["মেঘ", "cloud", "megh"],
  ["সন্ধ্যা", "evening", "sondha"],
  ["মাস", "month"],
  ["ark", "সিন্দুক", "التابوت", "تابوت"],
  ["নৌকা", "জাহাজ", "সফিনা", "ship", "السفينة", "سفينة", "الفلك", "فلك"],
  ["আরশ", "throne", "العرش", "عرش"],
  ["কুরসি", "সিংহাসন", "الكرسي", "كرسي"],
  ["দাঁড়িপাল্লা", "পাল্লা", "মিযান", "মীজান", "scale", "balance", "الميزان", "ميزان"],
  ["মিশকাত", "مشكاة", "المشكاة"],
];
const expandQueryCache = new Map();
function expandQuery(q) {
  const cached = expandQueryCache.get(q);
  if (cached) return cached;
  const result = expandQueryUncached(q);
  if (expandQueryCache.size > 2000) expandQueryCache.clear();
  expandQueryCache.set(q, result);
  return result;
}
function expandQueryUncached(q) {
  const nq = normalizeSearch(q);
  // Inflected/plural forms find their group too: "chests" -> chest group,
  // "বুকটিকে" -> বুক group, "prayers" -> prayer group.
  const variants = [nq];
  if (/^[a-z']+$/.test(nq)) {
    if (nq.endsWith("ies")) variants.push(nq.slice(0, -3) + "y");
    if (nq.endsWith("es")) variants.push(nq.slice(0, -2));
    if (nq.endsWith("s")) variants.push(nq.slice(0, -1));
  }
  for (const suf of ["গুলোকে", "গুলোতে", "গুলোর", "টিকে", "টিতে", "দেরকে",
      "সমূহে", "সমূহের", "গুলো", "সমূহ", "টির", "টার", "টাকে", "খানাকে",
      "দের", "েদের", "িদের", "ের", "কে", "তে", "েতে", "টি", "টা", "রা",
      "\u09DFের", "\u09DFকে", "\u09DF", "র", "ই", "ও", "ে"])
    if (nq.length > suf.length + 1 && nq.endsWith(normalizeSearch(suf)))
      variants.push(nq.slice(0, -normalizeSearch(suf).length));
  const group = SYNONYM_GROUPS.find((g) =>
    g.some((w) => variants.includes(normalizeSearch(w))));
  if (!group) return { terms: [q], note: "" };
  // Same-script synonyms only (v3.51.2): expanding বুক to chest/breast
  // pulled in ayahs where chest means সিন্দুক (2:248) or breasted means
  // something else — a different word in another language must never
  // widen results. Cross-language marking inside a found ayah still
  // works through the word-by-word cards (crossHighlight).
  const qs = scriptOf(q);
  const others = group.filter((w) => w !== q.trim() && scriptOf(w) === qs && w !== "তারা");
  if (q.trim() === "তারা")
    return { terms: others, note: `তারা → ${others[0]} হিসেবে খোঁজা হচ্ছে` };
  // Inflected query (শিঙ্গায়/আল্লাহর/মায়ের): the group's base form must
  // be a term too, else bare-word ayahs are missed (QA bug 8).
  return { terms: [q, ...others],
    note: others.length
      ? `${q.trim()} → ${others[0]} হিসেবে খোঁজা হচ্ছে` +
        (others.length > 1 ? ` (আরও সমার্থক: ${others.slice(1).join(" / ")})` : "") : "" };
}
/* Light normalization: script/diacritic cleanup only, spelling kept.
   Used to rank exact-spelling matches before phonetic ones. */
function normalizeExact(s) {
  return String(s ?? "")
    .normalize("NFC")
    .replace(/[\u064B-\u065F\u0670\u0640\u06D6-\u06ED]/g, "") // Arabic diacritics/tatweel/marks
    .replace(/[إأآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .replace(/ؤ/g, "و").replace(/ئ/g, "ي")
    .replace(/صلو/g, "صلا").replace(/زكو/g, "زكا").replace(/حيو/g, "حيا")
    .replace(/مشكو/g, "مشكا").replace(/ربوا/g, "ربا") // Uthmani spelling: الصلوة=الصلاة
    .replace(/[\u200C\u200D]/g, "")                              // ZWNJ/ZWJ
    .replace(/[’‘`]/g, "'").replace(/[\u09E6-\u09EF]/g, (d) => "০১২৩৪৫৬৭৮৯".indexOf(d))
    .toLowerCase().replace(/\s+/g, " ").trim();
}
/* Search normalization: only folds that cannot merge two different
   Bengali words (v3.51.2). The old phonetic folds merged distinct
   words and returned false ayahs — হয়=হজ (য়→জ), শোনা=সোনা (শ→স),
   আশা=আসা, ভরসা=বরষা (ভ→ব), দিন=দীন (ঈ→ই), ঘোড়া=ঘোরা (ড়→র),
   ন্যায়=নেয় (্য-ফলা→ে), কর্ণ=করণ (ণ→ন). Those folds are gone;
   common misspellings people actually type (বাতাশ, যান্নাত, রোযা,
   সিঙ্গা, ইমান, কোরান) live in SYNONYM_GROUPS instead, where they
   can only widen to the one word they mean. Remaining folds:
   ক্ষ/খ, জ্ঞ/গ্গ, ইয়/য়, ঐ/ওই, ঔ/ওউ, ঋ/রি, ং/ঙ. হসন্তও থাকে:
   তুলে দিলে কর্ণ=করণ, অন্তর=অন্ত্র হয়ে যেত. Exact-spelling
   matches are ranked first (normalizeExact). */
function normalizeSearch(s) {
  return normalizeExact(s)
    .replace(/ক্ষ/g, "খ").replace(/জ্ঞ/g, "গ্গ")
    .replace(/ই(?:য়|\u09DF)/g, "\u09DF")
    .replace(/ঐ/g, "ওই").replace(/ঔ/g, "ওউ")
    .replace(/ৈ/g, "োই").replace(/ৌ/g, "োউ")
    .replace(/ঋ/g, "রি").replace(/ৃ/g, "রি")
    // য় is its own sound, never জ: হয় ≠ হজ, পায় ≠ পা.
    .replace(/য\u09BC/g, "\u09DF")
    .replace(/ড\u09BC/g, "\u09DC").replace(/ঢ\u09BC/g, "\u09DD")
    .replace(/ং/g, "ঙ")
    .replace(/\u09BC/g, "");
}
/* Highlight every occurrence of the query in text, matching through the
   same normalization (Arabic diacritics, Bengali spelling variants), so
   what search matched is exactly what the eye sees highlighted. */
/* Normalized copy of raw text with a map back to raw indices. Multi-char
   Bengali sequences that fold as one sound (ক্ষ, জ্ঞ, ্য-ফলা, ইয়) are
   consumed as one segment so the map stays exact. */
function buildNormMap(raw) {
  let norm = "", map = [], mapEnd = [];
  const SEQS = ["্যা", "ক্ষ", "জ্ঞ", "ইয়", "্য", "ড\u09BC", "ঢ\u09BC", "য\u09BC"];
  for (let i = 0; i < raw.length;) {
    if (raw[i] === " ") {
      if (norm && !norm.endsWith(" ")) { norm += " "; map.push(i); mapEnd.push(i + 1); }
      i++; continue;
    }
    const seq = SEQS.find((s) => raw.startsWith(s, i));
    const seg = seq || raw[i];
    const c = normalizeSearch(seg);
    for (const ch of c) { norm += ch; map.push(i); mapEnd.push(i + seg.length); }
    i += seg.length;
  }
  // Arabic Uthmani folds span letters separated by diacritics in the raw
  // text (ٱلصَّلَوٰة), so apply them on the built norm, adjusting the map.
  for (const [from, to] of [["صلو", "صلا"], ["زكو", "زكا"], ["حيو", "حيا"],
      ["مشكو", "مشكا"], ["ربوا", "ربا"]]) {
    let at;
    while ((at = norm.indexOf(from)) !== -1) {
      norm = norm.slice(0, at) + to + norm.slice(at + from.length);
      const m = map.slice(at, at + from.length), me = mapEnd.slice(at, at + from.length);
      map.splice(at, from.length, ...to.split("").map((_, k) => m[Math.min(k, m.length - 1)]));
      mapEnd.splice(at, from.length, ...to.split("").map((_, k) => me[Math.min(k, me.length - 1)]));
    }
  }
  return { norm, map, mapEnd };
}
/* Whole-word highlight matching (v3.42.20): a term marks a word only
   when it IS that word (allowing Arabic و/ال-type prefixes, Bengali
   inflection suffixes and English plural/verb suffixes) — never when
   it merely occurs inside another word. Substring matching marked
   آل inside التابوت, which then cascaded to family/الملائكة (2:248,
   searching "chest"). No word search may false-highlight. */
function hlNorm(s) { return normalizeSearch(s).replace(/'/g, ""); }
function hlScript(s) {
  return /[\u0980-\u09FF]/.test(s) ? "bn" : /[\u0600-\u06FF]/.test(s) ? "ar" : "en";
}
function arStrip(n) {
  let s = n;
  if (s.length === 3 && /^[وف]ال$/.test(s)) s = s.slice(1); // وآل = و + آل
  if (s.length > 3 && /^[وف]/.test(s)) s = s.slice(1);
  if (s.length > 3 && /^[بلك]/.test(s) && s.startsWith("ال", 1)) s = s.slice(1);
  if (s.length > 3 && s.startsWith("ال")) s = s.slice(2);
  return s;
}
const EN_SUFFIX = ["s", "es", "ed", "d", "er", "ers", "est", "ly", "ness", "ment", "ments", "ing"];
const EN_ING_FALSE = new Set(["evening", "staring", "landing", "king", "thing", "string", "spring", "during"]); // even/star/land + ing are different words
function hlWordMatch(nWord, nTerm) {
  if (!nWord || !nTerm || nWord.includes(" ") || nTerm.includes(" ")) return false;
  const script = hlScript(nTerm);
  if (hlScript(nWord) !== script) return false;
  if (script === "ar") {
    const w = arStrip(nWord), t = arStrip(nTerm);
    if (w === t) return true;
    // Partial/inflected form only when the stem is substantial and the
    // extra ending is short (الصلوات ~ الصلاة), never ال inside a word.
    return t.length >= 3 && w.startsWith(t) && w.length - t.length <= 2;
  }
  if (nWord === nTerm) return true;
  if (script === "bn") {
    // মনে (thinks / মনে করা) is a verb, not মন + ে (v3.52.20).
    if (nWord === "মনে" && nTerm === "মন") return false;
    // Inflection: সিন্দুকের/নামাজের/বুকের mark for সিন্দুক/নামাজ/বুক, and
    // the reverse for an inflected query. A short stem with a long
    // suffix is a different word (মন in মনোযোগ, দিন in দিনমজুর).
    const BN_SUFFIX = ["ের", "ে", "এ", "কে", "রা", "দের", "িদের", "েদের", "দেরকে", "তে", "েতে", "\u09DF", "\u09DFের", "\u09DFকে", "গুলো", "গুলোর", "গুলোকে", "গুলোতে", "টি", "টা", "টিকে", "টির", "টিতে", "টার", "টাকে", "খানা", "খানার", "খানাকে", "ি", "র", "সমূহ", "সমূহে", "সমূহের", "গণ", "গণের", "রই", "কেই", "তেই", "েরই", "দেরই", "গুলোরই", "সমূহেরই", "টিরই", "টারই", "সমূহকে", "সমূহও", "গুলোয়", "গুলোকেও", "খানায়", "টায়", "টাতে", "টাকেও", "দেরও", "কেও", "তেও", "েতেও", "েরও", "গুলোরও", "সমূহেরও"]; 
    const suf = (long, short) => {
      if (!long.startsWith(short)) return false;
      const rest = long.slice(short.length);
      // হাত + ি = হাতি (elephant) is a different word: the ি suffix
      // only counts on a longer stem (নামাজি, সালাতি).
      if (rest === "ি") return short.length >= 4;
      // Emphatic clitics: আল্লাহই/আল্লাহরই/বুকই/হাতও are the same word;
      // on a two-letter stem they make another word (পাই, পাও, রবি).
      if (rest === "ই" || rest === "ও") {
        // খোদাই (carving) is not খোদা + ই; বড়াই is not বড় + ই.
        if (long === "খোদাই" || long === "বড়াই") return false;
        return short.length >= 3;
      }
      // Two-letter stems: মা+টি = মাটি (soil), মা+রা = মারা, পা+য় =
      // পায় (gets), পা+র = পার are different words, not inflections
      // of মা/পা (v3.51.2). Those endings need a longer stem; মাকে,
      // রবের, রবে, পাগুলো, পাসমূহ still count.
      if (short.length < 3 && ["টি", "টা", "টিকে", "টির", "টিতে", "টার",
          "টাকে", "রা", "\u09DF", "র", "তে", "েতে", "খানা", "খানার",
          "খানাকে"].includes(rest)) return false;
      // Derived forms of the same word (ঈমানদার, ধৈর্যশীল, জ্ঞানী,
      // পবিত্রতা) count; any other ending is a different word —
      // মিথ্যারোপ is not মিথ্যা, হাওয়ারী is not হাওয়া (v3.51.2).
      // Single-letter rests keep partial typing working
      // (জান্না→জান্নাত, আল্লা→আল্লাহ, সিন্দু→সিন্দুক).
      return BN_SUFFIX.includes(rest) ||
        (short.length >= 5 && ["ত", "হ", "ক", "দার", "শীল", "বান",
          "মান", "ময়", "তা", "ত্ব", "িত", "ী", "কারী", "কার"].includes(rest));
    };
    if (nTerm.length >= 2 && suf(nWord, nTerm)) return true;
    // Reverse (inflected query, bare word in text): পায়ের must not
    // match পায় (gets) — a word ending in য় is a verb form, not the
    // bare stem পা.
    return nWord.length >= 3 && !nWord.endsWith("\u09DF") &&
      suf(nTerm, nWord);
  }
  // English: exact or a real suffix (prayers, prayer for pray) — never
  // chestnut/signal/dark for chest/sign/ark. Short stems take only a
  // plural ending: roman-Bengali terms must not suffix-match English
  // words (hat→haters, bon→bones, har→hard, fol→fold, ma→mad, go→god).
  const suf = (long, short) => {
    if (!long.startsWith(short)) return false;
    const rest = long.slice(short.length);
    if (short.length < 4) return rest === "s" ||
      (rest === "es" && /[sxz]$/.test(short)); // bon→bones, tir→tires are not plurals of those stems
    // -es is a plural only after s/x/z/ch/sh: shap→shapes is not.
    if (rest === "es" && !/(s|x|z|ch|sh)$/.test(short)) return false;
    if (rest === "ing" && (short.length < 4 || EN_ING_FALSE.has(long))) return false;
    return EN_SUFFIX.includes(rest);
  };
  return suf(nWord, nTerm) || suf(nTerm, nWord);
}
function hlTokens(raw) {
  const toks = [];
  const re = /[\u0600-\u06FF\u0980-\u09FF\u200C]+|[A-Za-z]+(?:'[A-Za-z]+)?/g;
  let m;
  while ((m = re.exec(raw))) toks.push({ text: m[0], start: m.index, end: m.index + m[0].length, norm: hlNorm(m[0]) });
  return toks;
}
/* Pronunciation tokens (v3.51.2): the Bengali pronunciation writes one
   Arabic word with hyphens/apostrophes (আসা-বি'আহুম, দ্বা'ঈ-ফা,
   ফাদ্বলাম). Splitting on those marks made আসা and দ্বারা match
   fragments of unrelated Arabic words. A pronunciation word is the
   whole whitespace token with its internal marks removed, so আসা no
   longer matches আসাবিআহুম, while রাব্বুকা/আলহামদু still find their
   ayahs exactly. */
function pronTokens(raw) {
  const toks = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(String(raw || "")))) {
    const clean = m[0].replace(/[-'’‘`‘,.;:!?()\[\]{}"“”]/g, "");
    if (!clean) continue;
    toks.push({ text: m[0], start: m.index, end: m.index + m[0].length,
      norm: hlNorm(clean), exactNorm: normalizeExact(clean) });
  }
  return toks;
}
function searchFieldTokens(text, fi) {
  return fi === 2 ? pronTokens(text) : hlTokens(text);
}
/* Whole-word search matching (v3.51.2): search used substring matching,
   so বুক matched রব্বুকা/বুকমুন in pronunciation, অন্তর্ভুক্ত and চাবুক
   in translation — ৪০৫ বার, ৩৯৬ আয়াত, almost all false; short words
   (মন, হাত, দিন, কান, পা, মা, রব) were far worse. Now a term matches
   only a whole word (inflection allowed via hlWordMatch, the same rule
   highlighting uses, so what is found is what is marked). No prefix
   matching either: দ্বার prefix-matched দ্বারা, নিশি matched নিষিদ্ধ,
   মাতা matched মাতাল — partial typing simply finds the word once it
   is typed whole, which is the zero-false trade Mamun asked for. */
function searchTermMatch(nWord, nTerm) {
  return hlWordMatch(nWord, nTerm);
}
function termSeqsOf(terms) {
  return (terms || [])
    .map((t) => hlTokens(String(t)).map((x) => x.norm))
    .filter((s) => s.length && s.join("").length >= 2);
}
function tokensMatchSeqs(toks, seqs) {
  return seqs.some((seq) => {
    for (let i = 0; i + seq.length <= toks.length; i++)
      if (seq.every((p, k) => searchTermMatch(toks[i + k].norm, p))) return true;
    return false;
  });
}
function textMatchesTerms(text, seqs) {
  return !!seqs.length && tokensMatchSeqs(hlTokens(String(text || "")), seqs);
}
/* Exact-spelling check on raw tokens, for ranking only: জান্নাত ranks
   before যান্নাত-style phonetic-only matches. */
/* Prefilter stem: an inflected query (বুকটিকে, শিঙ্গায়, prayers) must
   still candidate-match fields holding the bare word (বুক, শিঙ্গা,
   prayer), so strip a known inflection ending before the substring
   prefilter; whole-word verification then decides. */
function prefilterStem(nTerm) {
  for (const suf of ["গুলোকে", "গুলোতে", "সমূহের", "সমূহে", "টিকে", "টিতে",
      "দেরকে", "গুলোর", "সমূহ", "গুলো", "টির", "টার", "টাকে", "দের", "েদের",
      "িদের", "ের", "কে", "তে", "েতে", "টি", "টা", "রা", "\u09DF", "জ", "ে",
      "ing", "ers", "er", "ed", "es", "s", "هم", "ها", "كم", "نا", "ي"])
    if (nTerm.length - suf.length >= 2 && nTerm.endsWith(suf))
      return nTerm.slice(0, -suf.length);
  return nTerm;
}
function tokensExactMatch(toks, eqSeqs) {
  return eqSeqs.some((seq) => {
    for (let i = 0; i + seq.length <= toks.length; i++)
      if (seq.every((p, k) => {
        const t = toks[i + k];
        if (t.exactNorm === undefined) t.exactNorm = normalizeExact(t.text);
        const w = t.exactNorm;
        return w === p || (w.startsWith(p) && w.length - p.length <= 4) ||
          (p.startsWith(w) && p.length - w.length <= 4);
      })) return true;
    return false;
  });
}
/* Whole-word rank (v3.52.20): দিল must rank ayahs with the whole word
   দিল before দিলেন/দিলাম inflections — tokensExactMatch prefix-matched
   both as "exact", so order was plain Quran order. Rank 0 = typed word
   itself as a whole token, 1 = inflected form, 2 = synonym only. */
function tokensWholeMatch(toks, eqSeqs) {
  return eqSeqs.some((seq) => {
    for (let i = 0; i + seq.length <= toks.length; i++)
      if (seq.every((p, k) => {
        const t = toks[i + k];
        if (t.exactNorm === undefined) t.exactNorm = normalizeExact(t.text);
        return t.exactNorm === p;
      })) return true;
    return false;
  });
}
function highlightText(text, q, pron) {
  const raw = String(text ?? "");
  const terms = [...new Set((Array.isArray(q) ? q : [q]).map(hlNorm).filter(Boolean))];
  if (!terms.length) return esc(raw);
  const toks = pron ? pronTokens(raw) : hlTokens(raw);
  const marked = new Array(toks.length).fill(false);
  for (const term of terms) {
    const parts = term.split(/[\s-]+/).filter(Boolean);
    if (parts.length > 1) {
      for (let i = 0; i + parts.length <= toks.length; i++)
        if (parts.every((p, k) => hlWordMatch(toks[i + k].norm, p)))
          for (let k = 0; k < parts.length; k++) marked[i + k] = true;
    } else {
      toks.forEach((t, i) => { if (hlWordMatch(t.norm, term)) marked[i] = true; });
    }
  }
  if (!marked.some(Boolean)) return esc(raw);
  let out = "", pos = 0;
  toks.forEach((t, i) => {
    out += esc(raw.slice(pos, t.start));
    out += marked[i]
      ? '<mark class="hit-mark">' + esc(t.text) + "</mark>" : esc(t.text);
    pos = t.end;
  });
  return out + esc(raw.slice(pos));
}
function snippetAround(text, q, len) {
  const raw = String(text ?? "");
  if (raw.length <= len) return raw;
  const terms = (Array.isArray(q) ? q : [q]).map(normalizeSearch).filter(Boolean);
  const { norm, map } = buildNormMap(raw);
  let idx = -1;
  for (const t of terms) { const i = norm.indexOf(t); if (i !== -1 && (idx === -1 || i < idx)) idx = i; }
  if (idx === -1) return raw.slice(0, len) + "…";
  const at = map[idx];
  const start = Math.max(0, at - 60);
  return (start ? "…" : "") + raw.slice(start, start + len) + (start + len < raw.length ? "…" : "");
}
/* Local literal index: every handcrafted ayah's literal Bengali + literal
   English + pronunciation + word-by-word (Arabic + Bengali). Home search
   MUST check this first — the Quran.com API search returns 0 for common
   Bengali words like "আমরা" and knows nothing of our literal layer. */
let localIndex = null;
function buildLocalIndex() {
  if (localIndex) return localIndex;
  localIndex = Object.keys(window.LITERAL || {}).map((key) => {
    const lit = window.LITERAL[key];
    const fields = [lit.literal, (window.LITERAL_EN || {})[key] || "", lit.pron,
      lit.words.map((w) => w[1]).join(" "), lit.words.map((w) => w[0]).join(" ")];
    const [sn, an] = key.split(":").map(Number);
    return { key, sn, an, lit, arabic: lit.words.map((w) => w[0]).join(" "),
      words: lit.words.map((w) => [w[0], w[1], w[2] || ""]),
      fields, norm: fields.map(normalizeSearch),
      normExact: fields.map(normalizeExact) };
  });
  return localIndex;
}
/* Exact-spelling terms for ranking: only variants in the query's own
   script, so e.g. যান্নাত is not ranked by English "heaven" matches. */
function exactTerms(q, terms) {
  const script = (s) => /[\u0980-\u09FF]/.test(s) ? "bn" : /[\u0600-\u06FF]/.test(s) ? "ar" : "en";
  const qs = script(q);
  return (terms || [q]).filter((t) => script(t) === qs)
    .map(normalizeExact).filter((t) => t.length >= 2);
}
function localSearch(q, terms) {
  const plan = multiWordPlan(q);
  if (plan) {
    const out = [];
    const eqSeqs = exactTerms(q, [q])
      .map((t) => t.split(/[\s-]+/).filter(Boolean)).filter((x) => x.length);
    for (const e of (fullIndex || buildLocalIndex())) {
      const candidate = plan.parts.every((pt) => {
        if (pt.lemma) return pt.lemma.byAyah.has(e.key);
        if (plan.exactMode) {
          const stem = normalizeExact(pt.word);
          return e.fields.some((f, fi) =>
            fi !== 3 && fi !== 5 && fi !== 6 && fi !== 7 &&
            (e.normExact[fi] || "").includes(stem));
        }
        return pt.terms.some((t) => {
          const stem = prefilterStem(normalizeSearch(t).split(/[\s-]+/)[0] || "");
          return stem && e.fields.some((f, fi) =>
            fi !== 5 && fi !== 6 && (e.norm[fi] || "").includes(stem));
        });
      });
      if (!candidate) continue;
      const getToks = (fi) => {
        if (!e._tok) e._tok = [];
        if (!e._tok[fi]) e._tok[fi] = searchFieldTokens(e.fields[fi], fi);
        return e._tok[fi];
      };
      if (!plan.parts.every((pt) =>
          multiPartMatches(pt, e.key, e.fields, getToks, plan.exactMode)))
        continue;
      e._lemmaForms = plan.parts.flatMap((pt) =>
        pt.lemma ? (pt.lemma.byAyah.get(e.key) || []) : []);
      const allToks = e.fields.map((f, fi) =>
        (fi === 5 || fi === 6) ? [] : getToks(fi));
      const phrase = !plan.exactMode &&
        allToks.some((t) => tokensMatchSeqs(t, eqSeqs));
      const whole = plan.words.every((w) => {
        const seq = exactTerms(w, [w]).map((t) => t.split(/[\s-]+/));
        return allToks.some((t) => tokensWholeMatch(t, seq));
      });
      e.exact = whole || plan.exactMode;
      e._rank = phrase ? 0 : whole ? 1 : 2;
      out.push(e);
    }
    out.sort((a, b) => ((a._rank ?? 2) - (b._rank ?? 2)) ||
      (a.sn - b.sn) || (a.an - b.an));
    return out;
  }
  if (isExactSearch()) {
    const out = [];
    const stem = normalizeExact(String(q).trim()).split(/[\s-]+/)[0] || "";
    for (const e of (fullIndex || buildLocalIndex())) {
      let matched = false;
      for (let fi = 0; fi < e.fields.length && !matched; fi++) {
        // Standard translation (5/6) and word-by-word glosses (3/7)
        // never match exact search (v3.52.20): জান্নাত exact pulled
        // বাগান ayahs (2:265, 18:32) whose gloss says জান্নাত, and
        // কিয়ামত exact pulled ساعة ayahs glossed কিয়ামত.
        if (fi === 3 || fi === 5 || fi === 6 || fi === 7) continue;
        if (stem && !(e.normExact[fi] || "").includes(stem)) continue;
        matched = exactTextMatch(e.fields[fi], fi, q);
      }
      if (matched) { e.exact = true; out.push(e); }
    }
    out.sort((a, b) => (a.sn - b.sn) || (a.an - b.an));
    return out;
  }
  const seqs = termSeqsOf(terms || [q]);
  if (!seqs.length) return [];
  const eqSeqs = exactTerms(q, [q]) // ranking: typed word itself first, synonyms after
    .map((t) => t.split(/[\s-]+/).filter(Boolean)).filter((s) => s.length);
  // Candidate prefilter: the stem must start a word (Arabic prefixes
  // و/ف/ب/ل/ك/ال allowed), not merely occur inside one — substring
  // prefiltering made short queries (মা, রব) tokenize nearly every
  // ayah. Whole-word verification below still decides every hit.
  const candRes = seqs.map((seq) => {
    const stem = prefilterStem(seq[0])
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const script = hlScript(seq[0]);
    if (script === "ar")
      return new RegExp("(^|[^\u0600-\u06FF])(?:[وفبلك]?ال|[وفبلك])?" + stem);
    if (script === "bn")
      return new RegExp("(^|[^\u0980-\u09FF])" + stem);
    return new RegExp("(^|[^a-z'])" + stem);
  });
  const out = [];
  for (const e of (fullIndex || buildLocalIndex())) {
    // Substring prefilter only to find candidates fast; a candidate
    // counts only when a whole word in that field matches (v3.51.2).
    let matched = false, exact = false, whole = false;
    for (let fi = 0; fi < e.fields.length; fi++) {
      // Standard translations (fields 5/6) never match (v3.51.2): the
      // literal layer is complete, and a word present only in the
      // standard translation (বুক = earth's chest, 16:14) is invisible
      // in the result and the ayah — it looks exactly like a false hit.
      if (fi === 5 || fi === 6) continue;
      // Pronunciation homographs: মা in pronunciation is Arabic ما,
      // not mother. For a known Bengali word (synonym group), the
      // pronunciation field must not match; typing an Arabic word's
      // pronunciation (রাব্বুকা) still searches it.
      if (fi === 2 && scriptOf(q) === "bn" && (terms || []).length > 1) continue;
      if (!candRes.some((re) => re.test(e.norm[fi]))) continue;
      if (!e._tok) e._tok = [];
      if (!e._tok[fi]) e._tok[fi] = searchFieldTokens(e.fields[fi], fi);
      if (tokensMatchSeqs(e._tok[fi], seqs)) {
        matched = true;
        if (!exact && tokensExactMatch(e._tok[fi], eqSeqs)) exact = true;
        if (!whole && tokensWholeMatch(e._tok[fi], eqSeqs)) whole = true;
      }
    }
    if (!matched) continue;
    e.exact = exact;
    e._rank = whole ? 0 : exact ? 1 : 2;
    out.push(e);
  }
  // Whole word first, then inflected, then synonym; Quran order within.
  out.sort((a, b) => ((a._rank ?? 2) - (b._rank ?? 2)) ||
    (a.sn - b.sn) || (a.an - b.an));
  return out;
}
/* Cross-language search highlight (v3.42.20, bridge v3.43.0): whatever language was
   searched, the corresponding word is highlighted in Arabic, Bengali
   AND English. The word-by-word cards are the bridge: a card matched in
   any language (Arabic form / Bengali meaning / English meaning, via
   synonyms or lemma forms) contributes its Arabic word + Bengali tokens
   + English tokens as highlight terms, so e.g. searching "chest" marks
   التَّابُوت and সিন্দুক too, and সালাত marks الصَّلَاة and "prayer".
   A few gloss-vs-translation divergences (wbw "ark" vs Saheeh "chest")
   are bridged by a highlight-only equivalence list — it never widens
   search results, only what gets marked inside a found ayah. */
const HL_EQUIV = [
  // صدر is "chest/breast/বুক" in the translation, but the word-by-word
  // gloss says "my breast" (20:25) — without this bridge searching
  // "chest" marked only the English, not صدري / বুকটিকে.
  ["chest", "breast", "বুক", "বক্ষ", "صدر", "الصدر", "صدور", "الصدور"],
  ["ark", "সিন্দুক", "التابوت", "تابوت"],
  ["ship", "নৌকা", "জাহাজ", "সফিনা", "الفلك", "فلك", "السفينة", "سفينة"],
  ["throne", "আরশ", "العرش", "عرش"],
  ["কুরসি", "সিংহাসন", "الكرسي", "كرسي"],
  ["spirit", "রূহ", "রুহ", "الروح", "روح"],
  ["soul", "নফস", "النفس", "نفس"],
  ["trumpet", "শিঙ্গা", "শিঙা", "الصور", "صور"],
  ["গাভী", "গরু", "cow", "البقرة", "بقرة"],
  ["scale", "balance", "দাঁড়িপাল্লা", "পাল্লা", "মিযান", "মীজান", "الميزان", "ميزان"],
  ["path", "রাস্তা", "পথ"],
  ["সিরাত", "الصراط", "صراط"],
];
const HL_STOP = new Set(("the of to in is that and for with from will was are were has have had not but who whom this those these upon into over under than then when what which their they them you your our his her its all any one own very can shall may do does did be been being am an as at by or if so no he she we it me him us my also indeed surely through between among against without within toward towards before after while where whose having doing done made make makes take taken give given come came go goes gone put set get got even still yet ever never always often thus therefore however moreover truly verily behold nay " +
  "সেই এই ওই এবং ও যে তা তাঁর তার আমি তুমি সে হয় হলো করে থেকে জন্য মধ্যে উপর কাছে দ্বারা না নয় আছে ছিল হবে এক সব কোনো যা যার তাদের আমাদের তোমাদের তিনি তাঁকে তাকে এটা ওটা আর কিন্তু যদি তাহলে যেন মতো করে করা করেন করো দিয়ে মাধ্যমে হতে জন্যে নিচে আগে পরে সাথে সঙ্গে প্রতি দিকে মাঝে ভিতরে বাইরে ছাড়া ব্যতীত অথবা কিংবা তবে কারণ যাতে যখন তখন এখন কখন কোথায় কিভাবে কেন কি কী কে কারা যারা তারা এরা ওরা নিজে নিজের আমার তোমার তাঁদের এদের ওদের এমন তেমন কেমন যত তত সকল প্রত্যেক কিছু কেউ অথচ বরং হলে হোক থাকবে থাকে গেল এল আসে যায় দিল নিল পেল হল করল করতে সুতরাং অবশ্যই নিশ্চয়ই নিশ্চয় সত্যিই তারপর অতঃপর এরপর প্রথমে শেষে").split(" "));
function hlEquivTerms(q) {
  const nq = normalizeSearch(String(q || "").trim());
  const out = [];
  for (const g of HL_EQUIV)
    if (g.some((w) => normalizeSearch(w) === nq)) out.push(...g);
  return out;
}
function cardHlTokens(card, queryTerms) {
  const [ar, bn, en] = card;
  const toks = [];
  if (ar) toks.push(String(ar).trim());
  const nTerms = (queryTerms || []).map(hlNorm);
  // Per language: if a gloss token matches the searched word (or its
  // synonym/equivalence), only that token is a highlight term — the
  // rest of a gloss phrase (সুতরাং নামাজ পড়ো) must not mark. Only when
  // no token matches (cross-language bridge) do gloss tokens carry over.
  const qScript = nTerms.length ? hlScript(nTerms[0]) : "";
  const pick = (list) => {
    const hit = list.filter((t) => nTerms.some((nt) => hlWordMatch(hlNorm(t), nt)));
    // Same-script gloss words that do not match the query (একটি,
    // সম্পর্কে, ধৈর্যটি in a gloss phrase) must never highlight (QA 9);
    // only other-language gloss tokens carry over as the bridge.
    const chosen = hit.length ? hit
      : list.filter((t) => hlScript(hlNorm(t)) !== qScript);
    toks.push(...chosen);
    // A gloss word's synonyms mark too: gloss "breast" must mark the
    // translation's "chest", gloss "বুক" marks "chest" (20:25).
    for (const t of chosen) toks.push(...expandQuery(t).terms);
  };
  pick(String(bn || "").split(/[^\u0980-\u09FF]+/)
    .filter((t) => t.length >= 2 && !HL_STOP.has(t)));
  pick(String(en || "").toLowerCase().split(/[^a-z']+/)
    .filter((t) => t.length >= 3 && !HL_STOP.has(t)));
  return toks;
}
/* Cards whose Arabic / Bengali / English matches the query (expanded
   terms + lemma forms + highlight equivalences). Returns matched card
   indices and the cross-language highlight terms from those cards. */
function crossHighlight(q, terms, cards, ayahText) {
  if (isExactSearch()) {
    const words = queryWords(q);
    const matched = [];
    (cards || []).forEach((card, i) => {
      if (words.some((w) =>
          card.slice(0, 3).some((f) => exactTextMatch(f, 0, w))))
        matched.push(i);
    });
    return { matched, terms: words.length ? words : [String(q || "").trim()] };
  }
  // ayahText may be a plain string or {ar, bn:[], en:[], all} fields;
  // the structured form lets the gloss-divergence bridge below align a
  // matched translation word with its Arabic card.
  const fields = (ayahText && typeof ayahText === "object") ? ayahText : null;
  if (fields) ayahText = fields.all || [fields.ar || "",
    ...(fields.bn || []), ...(fields.en || [])].join(" ");
  const baseTerms = [...new Set((terms || [])
    .map((t) => String(t).trim()).filter((t) => normalizeSearch(t).length >= 2))];
  // Equivalence bridges (chest=ark=সিন্দুক) only fire when the searched
  // word itself is in this ayah or on a card — otherwise searching
  // "ship" would mark التابوت in 2:248 via the shared gloss "ark".
  const cardToks = (cards || []).map((card) =>
    card.slice(0, 3).flatMap((f) => hlTokens(String(f || "")).map((t) => t.norm)));
  const qWords = queryWords(q);
  const qPresent = !ayahText || qWords.some((w) => {
    const qNorm = hlNorm(w);
    return hlTokens(String(ayahText)).some((t) => hlWordMatch(t.norm, qNorm)) ||
      cardToks.some((toks) => toks.some((t) => hlWordMatch(t, qNorm)));
  });
  const hyphenParts = baseTerms.flatMap((t) => t.split(/[-–—]/))
    .filter((t) => t.length >= 3 || (t.length >= 2 && hlScript(t) !== "en"));
  const queryTerms = [...new Set([...baseTerms, ...hyphenParts,
    ...(qPresent ? qWords.flatMap((w) => hlEquivTerms(w)) : [])])];
  const nTerms = queryTerms.map(hlNorm);
  const matched = [], extra = [];
  (cards || []).forEach((card, i) => {
    // Strict whole-word match only (v3.42.20): آل must not match
    // التابوت just because ال occurs inside it.
    const hit = nTerms.some((nt) => nt.includes(" ")
      ? card.slice(0, 3).some((f) => hlNorm(f || "").includes(nt))
      : cardToks[i].some((t) => hlWordMatch(t, nt)));
    if (hit) { matched.push(i); extra.push(...cardHlTokens(card, queryTerms)); }
  });
  /* Gloss-divergence bridge (v3.43.0): the searched word can appear in
     the translation while the word-by-word gloss uses a different word
     for the same Arabic word (translation "chest", gloss "my breast",
     20:25) — then no card matched and Arabic/Bengali stayed unmarked.
     Generally: if the query occurs in the Bengali/English translation
     more times than cards matched, the missing card is the one whose
     gloss in the searched language is absent from that translation
     (unexplained) while its gloss in the other language is fully
     present in the other translation (anchored). Only when the such
     cards are exactly as many as needed are they marked — never a
     guess among equals, so no false highlight can come from here. */
  const qScript = hlScript(hlNorm(String(q || "").trim()));
  if (fields && qWords.length < 2 &&
      (qScript === "bn" || qScript === "en") && (cards || []).length >= 1) {
    const other = qScript === "bn" ? "en" : "bn";
    const trans = (fields[qScript] || []).filter(Boolean);
    const otherTrans = (fields[other] || []).filter(Boolean);
    const glossIdx = qScript === "bn" ? 1 : 2;
    const otherIdx = qScript === "bn" ? 2 : 1;
    const contentToks = (text) => hlTokens(String(text || ""))
      .map((t) => t.text)
      .filter((t) => hlNorm(t).length >= 2 && !HL_STOP.has(t.toLowerCase()) &&
        !HL_STOP.has(t));
    const transToks = trans.map((t) => hlTokens(t));
    const otherToks = otherTrans.map((t) => hlTokens(t));
    const presentIn = (tok, toksList) => toksList.some((toks) =>
      toks.some((t) => hlWordMatch(t.norm, hlNorm(tok))));
    // Occurrences of the query (or its same-script synonyms) in the
    // translation, with relative positions.
    const sameScript = queryTerms.filter((t) =>
      hlScript(hlNorm(t)) === qScript && !hlNorm(t).includes(" "));
    const occPos = [];
    for (const text of trans.slice(0, 1)) {
      const toks = hlTokens(text);
      toks.forEach((t, i) => {
        if (sameScript.some((qt) => hlWordMatch(t.norm, hlNorm(qt))))
          occPos.push(toks.length > 1 ? i / (toks.length - 1) : 0);
      });
    }
    const needed = occPos.length - matched.length;
    if (needed > 0 && otherTrans.length) {
      const candidates = [];
      (cards || []).forEach((card, i) => {
        if (matched.includes(i)) return;
        const gloss = contentToks(card[glossIdx]);
        const anchor = contentToks(card[otherIdx]);
        if (!gloss.length || !anchor.length) return;
        if (gloss.some((t) => presentIn(t, transToks))) return; // explained
        if (!anchor.every((t) => presentIn(t, otherToks))) return;
        candidates.push(i);
      });
      const take = (i) => {
        matched.push(i);
        extra.push(...cardHlTokens(cards[i], queryTerms));
      };
      // Unique set only: if more cards could explain the word than are
      // needed, mark none of them rather than guess (no false marks).
      if (candidates.length === needed) candidates.forEach(take);
    }
  }
  matched.sort((a, b) => a - b);
  return { matched, terms: [...new Set([...queryTerms, ...extra])] };
}
/* Search-term highlight inside the reader: wrap matches in <mark> in the
   rendered ayah text only. Copy/share read currentData fields, never the
   DOM, so no markup can leak; playback highlight is a class on the ayah
   card / whole text block, so the word-level mark coexists inside it. */
function applySearchHighlight(q, ayahN) {
  const root = ayahN ? document.getElementById("ayah-" + ayahN) : $("ayahList");
  if (!root) return;
  const plan = normalizeSearch(q || "").length >= 2 ? multiWordPlan(q) : null;
  const baseTerms = normalizeSearch(q || "").length >= 2
    ? (plan ? plan.terms
      : isExactSearch() ? [String(q).trim()] : expandQuery(q).terms) : null;
  const lemma = baseTerms && !plan && !isExactSearch()
    ? resolveLemmaSearch(String(q).trim()) : null;
  const ayahEls = ayahN ? [root] : [...root.querySelectorAll(".ayah")];
  // Bismillah banner sits outside ayah cards.
  root.querySelectorAll(":scope > .bismillah").forEach((el) => {
    el.innerHTML = baseTerms ? highlightText(el.textContent, baseTerms) : esc(el.textContent);
  });
  for (const ayahEl of ayahEls) {
    const an = Number(String(ayahEl.id || "").replace("ayah-", ""));
    let terms = baseTerms ? [...baseTerms] : null;
    let matched = [];
    if (terms && lemma &&
        !lemma.byAyah.has(`${currentSurah}:${an}`)) {
      // All-forms search: only ayahs where the word actually occurs get
      // marks — a look-alike (الجنة paradise vs الجنة jinn, same skeleton
      // without vowels) in another ayah must not highlight.
      terms = null;
    }
    if (terms) {
      if (lemma) {
        // Highlight the actual matched form (e.g. صَلَاتِهِمْ) in this ayah.
        terms.push(...lemma.occ
          .filter((o) => o.sn === currentSurah && o.an === an)
          .map((o) => o.form));
      }
      if (plan) for (const pt of plan.parts)
        if (pt.lemma)
          terms.push(...(pt.lemma.byAyah.get(`${currentSurah}:${an}`) || []));
      const cards = (currentData[an] || {}).wordCards || [];
      const cd = currentData[an] || {};
      const cross = crossHighlight(q, terms, cards,
        { ar: (cd.fields || {}).arabic || "",
          bn: [(cd.fields || {}).bn || "", cd.bnGeneral || ""],
          en: [(cd.fields || {}).en || "", cd.enGeneral || ""],
          all: ayahEl.textContent });
      terms = cross.terms; matched = cross.matched;
    }
    ayahEl.querySelectorAll(".arabic,.pron,.literal,.general,.w-ar,.w-bn,.w-en")
      .forEach((el) => {
        el.innerHTML = terms ? highlightText(el.textContent, terms,
          el.classList.contains("pron")) : esc(el.textContent);
      });
    ayahEl.querySelectorAll(".word").forEach((el, i) =>
      el.classList.toggle("hit-word", matched.includes(i)));
  }
}
function inSurahSearch(q) {
  const box = $("surahSearchResults");
  const query = normalizeSearch(q);
  if (query.length < 2) {
    box.innerHTML = ""; box.classList.add("hidden");
    applySearchHighlight("");
    return;
  }
  applySearchHighlight(q);
  const exactMode = isExactSearch();
  const plan = multiWordPlan(q.trim());
  const { terms, note } = plan ? plan : exactMode
    ? { terms: [q.trim()], note: "হুবহু খোঁজা হচ্ছে — সমার্থক ছাড়া" }
    : expandQuery(q.trim());
  const lemma = (exactMode || plan) ? null : resolveLemmaSearch(q.trim());
  const lemmaInSurah = lemma ? lemma.occ.filter((o) => o.sn === currentSurah) : [];
  const seqs = termSeqsOf(terms);
  const eqSeqs = exactTerms(q, [q])
    .map((t) => t.split(/[\s-]+/).filter(Boolean)).filter((s) => s.length);
  const hits = lemma
    ? Object.values(currentData)
        .filter((d) => lemma.byAyah.has(`${currentSurah}:${d.ayahN}`))
        .map((d) => ({ ...d, exact: true,
          _lemmaForms: lemma.byAyah.get(`${currentSurah}:${d.ayahN}`) }))
        .sort((a, b) => a.ayahN - b.ayahN)
    : Object.values(currentData)
        // Whole-word only, same fields/rules as home search (v3.51.2):
        // বুক must not match রব্বুকা in pronunciation, nor a word that
        // exists only in the standard translation, inside a surah either.
        .map((d) => {
          if (plan) {
            const key = `${currentSurah}:${d.ayahN}`;
            const getToks = (fi) => searchFieldTokens(d.searchFields[fi], fi);
            const hit = plan.parts.every((pt) => multiPartMatches(
              pt, key, d.searchFields || [], getToks, plan.exactMode));
            const whole = hit && plan.words.every((w) => {
              const seq = exactTerms(w, [w]).map((t) => t.split(/[\s-]+/));
              return (d.searchFields || []).some((f, fi) =>
                fi !== 5 && fi !== 6 && tokensWholeMatch(getToks(fi), seq));
            });
            return { ...d, _hit: hit, exact: whole || plan.exactMode,
              _rank: whole ? 1 : 2,
              _lemmaForms: plan.parts.flatMap((pt) =>
                pt.lemma ? (pt.lemma.byAyah.get(key) || []) : []) };
          }
          if (exactMode) {
            const hit = (d.searchFields || []).some((f, fi) =>
              fi !== 3 && fi !== 5 && fi !== 6 && fi !== 7 &&
              exactTextMatch(f, fi, q));
            return { ...d, _hit: hit, exact: hit };
          }
          const toks = (d.searchFields || []).map((f, fi) =>
            (fi === 5 || fi === 6 ||
              (fi === 2 && scriptOf(q) === "bn" && terms.length > 1))
              ? [] : searchFieldTokens(f, fi));
          const exact = toks.some((t) => tokensExactMatch(t, eqSeqs));
          const whole = toks.some((t) => tokensWholeMatch(t, eqSeqs));
          return { ...d,
            _hit: toks.some((t) => tokensMatchSeqs(t, seqs)),
            exact, _rank: whole ? 0 : exact ? 1 : 2 };
        })
        .filter((d) => d._hit)
        .sort((a, b) => ((a._rank ?? 2) - (b._rank ?? 2)) ||
          (a.ayahN - b.ayahN));
  box.classList.remove("hidden");
  if (!hits.length) {
    box.innerHTML = exactMode
      ? `<p class="center">হুবহু ‘${esc(q.trim())}’ শব্দটা এই সূরার টেক্সটে পাওয়া যায়নি।</p>` +
        `<p class="center">${exactModeButtonHtml()}</p>`
      : '<p class="center">এই সূরায় কোনো আয়াত পাওয়া যায়নি।</p>';
    wireModeSwitch(box);
    return;
  }
  const s = surahs.find((x) => x.n === currentSurah);
  const spellNote = !note && !lemma && !hits.some((d) => d.exact)
    ? `<p class="search-count">শব্দটির কাছাকাছি বানান ও রূপ মিলিয়ে খোঁজা হয়েছে</p>` : "";
  const lemmaNote = lemma
    ? `“${q.trim()}” (${lemma.lemmas.join("، ")}) শব্দের সব রূপ খোঁজা হয়েছে` : note;
  // Occurrence numbers within this surah (v3.42.15), same badge as home.
  let surahTotalOcc = 0;
  if (lemma) {
    surahTotalOcc = lemmaInSurah.length;
    const nums = new Map();
    lemmaInSurah.forEach((o, i) => {
      if (!nums.has(o.an)) nums.set(o.an, []);
      nums.get(o.an).push(i + 1);
    });
    hits.forEach((d) => { d._nums = nums.get(d.ayahN) || []; });
  } else {
    let next = 1;
    hits.forEach((d) => {
      const texts = { bn: [d.fields.bn, d.fields.pron],
        en: [d.fields.en], ar: [d.fields.arabic] };
      const c = plan ? plan.parts.reduce((sum, pt) => sum +
          (pt.lemma
            ? (pt.lemma.byAyah.get(`${currentSurah}:${d.ayahN}`) || []).length
            : hitOccCount(pt.word, pt.terms, texts)), 0)
        : hitOccCount(q, terms, texts);
      d._nums = Array.from({ length: c }, () => next++);
    });
    surahTotalOcc = next - 1;
  }
  box.innerHTML = (lemmaNote ? `<p class="search-count">${esc(lemmaNote)}${exactModeButtonHtml()}</p>` : "") + spellNote +
    `<p class="search-count">এই সূরায় শব্দটি ${bnNum(surahTotalOcc)} বার, ${bnNum(hits.length)}টি আয়াতে পাওয়া গেছে:</p>` +
    hits.map((d) => {
      // Snippet from ONE field (Bengali first), never the concatenated
      // searchText — mixing Arabic+Bengali+English in one line rendered
      // garbled with tofu boxes (QA bug 4).
      // Full ayah always (v3.42.12): full Bengali translation, no snippet cut.
      const snip = d.fields.bn || d.fields.en || "";
      const hlTerms = crossHighlight(q,
        [...terms, ...(d._lemmaForms || [])], d.wordCards || [],
        { ar: (d.fields || {}).arabic || "",
          bn: [(d.fields || {}).bn || "", d.bnGeneral || ""],
          en: [(d.fields || {}).en || "", d.enGeneral || ""],
          all: d.searchText }).terms;
      return `<button class="search-hit" data-surah-hit="${d.ayahN}">${numBadge(d._nums)}
        <span class="ayah-ref">সূরা ${s ? s.bn : ""} ${bnNum(currentSurah)}:${bnNum(d.ayahN)}</span>
        <span class="hit-ar" lang="ar" dir="rtl">${highlightText(d.fields.arabic, hlTerms)}</span>
        <span class="hit-snippet" dir="auto">${highlightText(snip, hlTerms)}</span>
      </button>`;
    }).join("");
  wireModeSwitch(box);
  applyActiveHit(box);
  box.querySelectorAll("[data-surah-hit]").forEach((b) =>
    b.addEventListener("click", () => {
      setActiveHit(b);
      jumpToAyah(Number(b.dataset.surahHit));
    }));
}
function jumpToAyah(ayahN) {
  if (!$("ayah-" + ayahN)) return;
  scheduleLanding(ayahN, true, null);
  // Keep the URL/deep link on this ayah without adding a back-button stop.
  const st = history.state;
  if (st && st.app && st.view === "reader" && !st.modal)
    replaceNav({ ...st, ayah: ayahN });
}

/* ---------- Audio player: Arabic recitation + Bengali literal audio ----------
   Lock-screen design (v2.2.0): whole-surah playback is ONE continuous
   audio stream, never a JS-chained playlist — Android suspends page JS
   when the screen locks, so chained per-ayah files stopped after 1-2
   ayahs. Modes:
   - Arabic only (any surah): the reciter's single full-surah MP3 from
     Quran Foundation, with per-ayah timestamps for highlight/seek.
   - Bengali only / Arabic+Bengali (literal surahs): all ayah MP3s are
     downloaded, decoded and merged in the browser into one WAV file
     (with an ayah timestamp map), then played as a single file.
   - Arabic+Bengali on a surah without full literal audio yet: Arabic
     full-surah stream (Bengali note shown; single-ayah button still
     plays Arabic+Bengali for literal ayahs).
   The old per-ayah chain remains only as an error fallback. */
const pad3 = (n) => String(n).padStart(3, "0");
/* Bengali literal audio (v3.52.38): only the two noecho92 voice sets
   below, complete 6236 ayahs each, reading the current translation
   with no echo. The old echo92 folders are no longer used anywhere,
   so they can be deleted from the repository. */
const hasBnAudio = (s, a) => s >= 1 && s <= 114 && a >= 1 && a <= surahAyahCount(s);
const surahHasBnAudio = (s) => {
  const total = surahAyahCount(s);
  for (let a = 1; a <= total; a++) if (hasBnAudio(s, a)) return true;
  return false;
};
const bnPartCount = () => 1; // one file per ayah in both new voice sets
/* Bengali voice choice (v3.52.38): ছেলে কণ্ঠ Helio / মেয়ে কণ্ঠ Aria,
   both speed-92 no-echo sets, complete 6236 ayahs each:
   audio/bn-helio-noecho92/ and audio/bn-aria-noecho92/. Choice is kept
   in localStorage and used for playback, share and offline download. */
let bnVoice = localStorage.getItem("aq-bn-voice") === "female" ? "female" : "male";
const bnVoiceDir = (voice = bnVoice) =>
  voice === "female" ? "bn-aria-noecho92" : "bn-helio-noecho92";
const bnVoiceLabel = (voice = bnVoice) =>
  voice === "female" ? "মেয়ে কণ্ঠ" : "ছেলে কণ্ঠ";
const bnAudioUrl = (s, a, part = 1, voice = bnVoice) =>
  `audio/${bnVoiceDir(voice)}/${pad3(s)}${pad3(a)}.mp3`;
const bnAudioFallback = () => null; // no old-set fallback (v3.52.38)
function globalAyahNumber(s, a) {
  let total = a;
  for (const x of surahs) { if (x.n < s) total += x.ayahs; }
  return total;
}
const arAudioUrl = (s, a) => `https://verses.quran.foundation/Alafasy/mp3/${pad3(s)}${pad3(a)}.mp3`;
/* Bismillah precedes whole-surah playback in every mode, except
   Surah 9 (no Bismillah) and Surah 1 (Bismillah is ayah 1 itself).
   Bismillah is segment/track ayah 0; single-ayah play never prepends. */
const needsBismillah = (s) => s !== 1 && s !== 9;
const bismillahTracks = (mode) => {
  const tracks = [];
  if (mode !== "bn") tracks.push({ ayah: 0, stage: "ar", url: arAudioUrl(1, 1), fallback: arAudioFallback(1, 1) });
  if (mode !== "ar") tracks.push({ ayah: 0, stage: "bn", url: bnAudioUrl(1, 1), fallback: bnAudioFallback(1, 1) });
  return tracks;
};
const arAudioFallback = (s, a) =>
  `https://cdn.islamic.network/quran/audio/128/ar.alafasy/${globalAyahNumber(s, a)}.mp3`;

const playerAudio = new Audio();
playerAudio.preload = "auto";
const preloadAudio = new Audio();
preloadAudio.preload = "auto";
let player = { surah: null, ayah: null, stage: "ar", part: 1, single: false, active: false,
               mode: localStorage.getItem("aq-audio-mode") || "both", triedFallback: false,
               kind: "chain", segments: [], preparing: false,
               userPaused: false, retry: 0, window: null };
let playSeq = 0; // cancels stale async builds when user taps again/stops
let mergedCache = null; // {key, url, segments} — last merged surah file
const chapterCache = new Map(); // surah -> Promise<{url, segments}>

function playerStatus(msg) { const el = $("playerStatus"); if (el) el.textContent = msg; }
function surahName(n) { const s = surahs.find((x) => x.n === n); return s ? s.bn : ""; }
function surahAyahCount(n) { const s = surahs.find((x) => x.n === n); return s ? s.ayahs : 0; }
function stageLabel(stage) { return stage === "bn" ? `বাংলা অনুবাদ (${bnVoiceLabel()})` : "আরবি তিলাওয়াত"; }
function playingStatus() {
  if (player.ayah === 0) {
    playerStatus(`▶ সূরা ${surahName(player.surah)} · বিসমিল্লাহ · ${stageLabel(player.stage)} · স্ক্রিন লক করলেও চলবে`);
    return;
  }
  let note = "";
  if (player.mode === "both" && player.stage === "ar" && !hasBnAudio(player.surah, player.ayah))
    note = " (বাংলা অডিও শীঘ্রই আসছে — এখন শুধু আরবি)";
  playerStatus(`▶ সূরা ${surahName(player.surah)} · আয়াত ${bnNum(player.ayah)} · ${stageLabel(player.stage)}${note} · স্ক্রিন লক করলেও চলবে`);
}

/* First playable step at/after (surah, ayah) for the mode; dir = +1 or -1.
   Bengali mode skips ayahs whose literal audio is not added yet. */
function findStep(surah, ayah, dir) {
  const total = surahAyahCount(surah);
  for (let a = ayah; a >= 1 && a <= total; a += dir) {
    if (player.mode === "bn" && !hasBnAudio(surah, a)) continue;
    return a;
  }
  return null;
}
function trackFor(surah, ayah, stage, part = 1) {
  if (ayah === 0) return stage === "bn"
    ? { url: bnAudioUrl(1, 1), fallback: bnAudioFallback(1, 1) }
    : { url: arAudioUrl(1, 1), fallback: arAudioFallback(1, 1) };
  if (stage === "bn") return { url: bnAudioUrl(surah, ayah, part), fallback: bnAudioFallback(surah, ayah) };
  return { url: arAudioUrl(surah, ayah), fallback: arAudioFallback(surah, ayah) };
}
function nextStep() {
  // Chain fallback only: {ayah, stage} after the current track, or null.
  if (player.ayah === 0) {
    if (player.mode === "both" && player.stage === "ar")
      return { ayah: 0, stage: "bn", part: 1 };
    const first = findStep(player.surah, 1, 1);
    return first === null ? null : { ayah: first, stage: player.mode === "bn" ? "bn" : "ar", part: 1 };
  }
  if (player.stage === "bn" && player.part < bnPartCount(player.surah, player.ayah))
    return { ayah: player.ayah, stage: "bn", part: player.part + 1 };
  if (player.mode === "both" && player.stage === "ar" && hasBnAudio(player.surah, player.ayah))
    return { ayah: player.ayah, stage: "bn", part: 1 };
  if (player.single) return null;
  const next = findStep(player.surah, player.ayah + 1, 1);
  if (next === null) return null;
  return { ayah: next, stage: player.mode === "bn" ? "bn" : "ar", part: 1 };
}
function refreshModeButtons() {
  const hasBn = surahHasBnAudio(currentSurah || player.surah || 1);
  document.querySelectorAll("[data-mode]").forEach((b) => {
    const mode = b.dataset.mode;
    b.disabled = mode === "bn" && !hasBn;
    b.title = mode === "bn" && !hasBn ? "বাংলা অডিও শীঘ্রই আসছে"
      : mode === "both" && !hasBn ? "বাংলা অডিও শীঘ্রই আসছে — এখন শুধু আরবি চলবে" : "";
    if (mode === "bn") b.textContent = hasBn ? "শুধু বাংলা" : "বাংলা শীঘ্রই আসছে";
    if (mode === "both") b.textContent = hasBn ? "আরবি+বাংলা" : "আরবি (বাংলা শীঘ্রই)";
  });
  if (!player.active && !hasBn)
    playerStatus("বাংলা অডিও শীঘ্রই আসছে — এই সূরায় এখন শুধু আরবি তিলাওয়াত চলবে।");
  else if (!player.active)
    playerStatus("আরবি ও বাংলা আক্ষরিক অডিও সব আয়াতে আছে।");
}
/* ----- Follow-along scroll (v3.52.10) -----
   Mamun's screenshot (50:2, Arabic+Bengali): when the Bengali stage
   started, the translation sat half-hidden behind the player — scroll
   only happened on ayah change, never on the Arabic->Bengali switch,
   and a tall card was top-aligned so its translation fell below the
   player. Now every stage scrolls its own text into the middle of the
   space between the sticky bars and the player:
   - Arabic stage -> Arabic block centred; Bengali stage -> Bengali
     translation (with its label) centred, fully above the player.
   - Both mode, short ayah: if Arabic..translation together fit that
     space, the combined block is centred once and does not move
     between stages.
   - Block taller than the space (long ayah): start at its top, then
     scroll gradually with the audio so the bottom is fully above the
     player before the stage ends — the whole text gets read.
   A manual touch/wheel/key scroll cancels the gradual follow for that
   stage; the next ayah/stage follows again. Pause/resume never yanks. */
let playerScrollPlan = null; // {key,startY,endY,fromY,t0,lastY,cancelled,running}
function cancelPlayerScrollPlan() {
  if (playerScrollPlan) playerScrollPlan.cancelled = true;
  playerScrollPlan = null;
}
["touchstart", "wheel", "keydown"].forEach((ev) =>
  window.addEventListener(ev, () => {
    if (playerScrollPlan) playerScrollPlan.cancelled = true;
  }, { passive: true }));
function playerVisibleBox() {
  updateStickyOffset();
  const panel = document.querySelector(".player-panel");
  const playerH = panel ? panel.offsetHeight + 20 : 170;
  return { top: stickyOffset(), bottom: window.innerHeight - playerH - 8 };
}
function stageBlockRect(card, stage) {
  // Absolute {top,bottom} of the text being heard, label included.
  let el = null;
  if (stage === "bn")
    el = card.querySelector(".literal:not(.en-text),.general:not(.en-text)");
  else if (!noArabic) el = card.querySelector(".arabic");
  if (!el) el = card.querySelector(".pron") || card.querySelector(".arabic");
  if (!el) return null;
  let topEl = el;
  const prev = el.previousElementSibling;
  if (prev && prev.classList.contains("label")) topEl = prev;
  const r1 = topEl.getBoundingClientRect(), r2 = el.getBoundingClientRect();
  return { top: r1.top + window.scrollY, bottom: r2.bottom + window.scrollY };
}
function playerSegmentTimes() {
  const segs = player.segments || [];
  if (segs.length) {
    let seg = segmentAt(playerAudio.currentTime);
    if (!seg || seg.ayah !== player.ayah || seg.stage !== player.stage)
      seg = segs.find((s) => s.ayah === player.ayah && s.stage === player.stage);
    if (seg) return { start: seg.start, end: seg.end || playerAudio.duration };
  }
  return { start: 0, end: playerAudio.duration };
}
function runPlayerScrollPlan(plan) {
  if (plan.running) return;
  plan.running = true;
  const tick = () => {
    if (playerScrollPlan !== plan || plan.cancelled || !player.active ||
        currentView !== "readerView") { plan.running = false; return; }
    const now = performance.now();
    let y;
    if (now - plan.t0 < 650) { // glide to the block top first
      const k = (now - plan.t0) / 650, e = 1 - Math.pow(1 - k, 3);
      y = plan.fromY + (plan.startY - plan.fromY) * e;
    } else {
      // Reader grabbed the page themselves: stop following this stage.
      if (plan.lastY != null && Math.abs(window.scrollY - plan.lastY) > 90) {
        plan.cancelled = true; plan.running = false; return;
      }
      const t = playerSegmentTimes();
      let q = 0;
      if (t.end && isFinite(t.end) && t.end > t.start) {
        const p = (playerAudio.currentTime - t.start) / (t.end - t.start);
        q = Math.min(1, Math.max(0, (p - 0.08) / 0.78)); // hold, then reveal, bottom readable before the end
      }
      y = plan.startY + (plan.endY - plan.startY) * q;
      if (q >= 1 && Math.abs(window.scrollY - plan.endY) < 2) {
        plan.running = false; return;
      }
    }
    if (Math.abs(window.scrollY - y) > 0.5) window.scrollTo(0, Math.max(0, y));
    plan.lastY = window.scrollY;
    if (playerAudio.paused && now - plan.t0 >= 650) { plan.running = false; return; }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
playerAudio.addEventListener("play", () => {
  if (playerScrollPlan && !playerScrollPlan.cancelled)
    runPlayerScrollPlan(playerScrollPlan);
});
function scrollStageIntoView() {
  const box = playerVisibleBox();
  const visibleH = box.bottom - box.top;
  if (visibleH < 80) return;
  let block = null;
  if (player.ayah === 0) {
    const b = document.querySelector("#ayahList .bismillah");
    if (!b) return;
    const r = b.getBoundingClientRect();
    block = { top: r.top + window.scrollY, bottom: r.bottom + window.scrollY };
  } else {
    const card = $("ayah-" + player.ayah);
    if (!card) return;
    block = stageBlockRect(card, player.stage);
    if (!block) return;
    if (player.mode === "both") {
      // Short ayah: centre Arabic..translation together, no stage jump.
      const ar = stageBlockRect(card, "ar"), bn = stageBlockRect(card, "bn");
      if (ar && bn && bn.bottom - ar.top <= visibleH)
        block = { top: ar.top, bottom: bn.bottom };
    }
  }
  const h = block.bottom - block.top;
  cancelPlayerScrollPlan();
  if (h <= visibleH) {
    const y = block.top - box.top - (visibleH - h) / 2; // centred in the free space
    if (Math.abs(window.scrollY - y) > 36)
      window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
  } else {
    const plan = {
      key: lastPlayerScrollKey,
      startY: Math.max(0, block.top - box.top),
      endY: Math.max(0, block.bottom - box.bottom),
      fromY: window.scrollY, t0: performance.now(),
      lastY: null, cancelled: false, running: false,
    };
    playerScrollPlan = plan;
    runPlayerScrollPlan(plan);
  }
}

function updatePlayerProgress() {
  const fill = $("playerProgressFill");
  if (!fill) return;
  let pct = 0;
  const d = playerAudio.duration;
  if (player.active && d && isFinite(d) && d > 0) {
    // Merged whole-surah file: progress inside the current ayah segment.
    const seg = (player.segments || []).find(
      (x) => x.ayah === player.ayah && x.stage === player.stage);
    if (seg && seg.end > seg.start)
      pct = (playerAudio.currentTime - seg.start) / (seg.end - seg.start);
    else pct = playerAudio.currentTime / d;
  }
  pct = Math.max(0, Math.min(1, pct || 0));
  fill.style.width = (pct * 100).toFixed(1) + "%";
}

function updatePlayerUi() {
  // Paused place restored after reload/update: keep the floating player
  // visible with a clear resume button, instead of hiding it at the top
  // of the reader where he cannot find it (Mamun, 2026-12-26).
  const restored = !player.active && typeof restoredAudio !== "undefined" &&
    restoredAudio && restoredAudio.surah === currentSurah && restoredAudio.ayah;
  document.body.classList.toggle("player-active", !!player.active || !!restored);
  refreshModeButtons();
  const panel = document.querySelector(".player-panel");
  if (player.active && panel)
    document.body.style.setProperty("--player-space", (panel.offsetHeight + 16) + "px");
  document.querySelectorAll("[data-mode]").forEach((b) =>
    b.classList.toggle("on", b.dataset.mode === player.mode));
  document.querySelectorAll("[data-voice]").forEach((b) => {
    b.classList.toggle("on", b.dataset.voice === bnVoice);
    b.setAttribute("aria-pressed", String(b.dataset.voice === bnVoice));
  });
  $("playPauseBtn").textContent = player.active && !playerAudio.paused ? "❚❚" : "▶";
  const psb = $("playSurahBtn");
  if (psb) psb.textContent = player.active && player.surah === currentSurah
    ? (playerAudio.paused && !player.preparing
        ? `▶ আবার চালাও — ${player.single ? "এই আয়াত" : "পুরো সূরা"}, আয়াত ${bnNum(player.ayah || 1)} থেকে`
        : player.single
          ? `❚❚ এই আয়াত চলছে — আয়াত ${bnNum(player.ayah || 1)}`
          : `❚❚ পুরো সূরা চলছে — আয়াত ${bnNum(player.ayah || 1)}`)
    : restored
      ? `▶ আবার চালাও — ${restoredAudio.single ? "এই আয়াত" : "পুরো সূরা"}, আয়াত ${bnNum(restoredAudio.ayah)} থেকে`
      : "▶ পুরো সূরা শোনো";
  if (typeof refreshTopActionBar === "function") refreshTopActionBar();
  updatePlayerProgress();
  document.querySelectorAll(".ayah.playing,.ayah.playing-ar,.ayah.playing-bn,.ayah.playing-paused")
    .forEach((el) => el.classList.remove("playing", "playing-ar", "playing-bn", "playing-paused"));
  document.querySelectorAll(".bismillah.playing-ar,.bismillah.playing-bn,.bismillah.playing-paused")
    .forEach((el) => el.classList.remove("playing-ar", "playing-bn", "playing-paused"));
  if (!player.active) { lastPlayerScrollKey = null; cancelPlayerScrollPlan(); }
  // Language highlight: Arabic stage lights the Arabic text, Bengali stage
  // lights the Bengali translation; both-mode switches with player.stage.
  const stageClass = player.stage === "bn" ? "playing-bn" : "playing-ar";
  if (player.active && player.surah === currentSurah && player.ayah === 0) {
    const b = document.querySelector("#ayahList .bismillah");
    if (b) {
      b.classList.add(stageClass);
      if (playerAudio.paused) b.classList.add("playing-paused");
    }
  }
  if (player.active && player.surah === currentSurah && player.ayah) {
    const el = $("ayah-" + player.ayah);
    if (el) {
      el.classList.add("playing", stageClass);
      if (playerAudio.paused) el.classList.add("playing-paused");
    }
  }
  // Follow-along scroll on every ayah AND stage change (Arabic->Bengali
  // included, v3.52.10), never on pause/resume. While preparing (merged
  // file building) wait — the key is set only when audio really starts,
  // so the starting ayah still scrolls into view then.
  if (player.active && !player.preparing && player.surah === currentSurah &&
      document.visibilityState === "visible" && currentView === "readerView") {
    const key = player.surah + ":" + player.ayah + ":" + player.stage;
    if (key !== lastPlayerScrollKey) {
      lastPlayerScrollKey = key;
      scrollStageIntoView();
    }
  }
}
function setMediaSession() {
  if (!("mediaSession" in navigator) || !player.surah) return;
  if (typeof ttsState !== "undefined" && ttsState.mediaOwned && (ttsState.playing || ttsState.paused)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: player.ayah === 0 ? `সূরা ${surahName(player.surah)} — বিসমিল্লাহ (${stageLabel(player.stage)})` : `সূরা ${surahName(player.surah)} — আয়াত ${bnNum(player.ayah)} (${stageLabel(player.stage)})`,
      artist: "আক্ষরিক কোরআন",
      album: `সূরা ${surahName(player.surah)}`,
      artwork: [{ src: "icon.svg", sizes: "512x512", type: "image/svg+xml" }],
    });
    navigator.mediaSession.playbackState = playerAudio.paused ? "paused" : "playing";
    if (playerAudio.duration && isFinite(playerAudio.duration)) {
      navigator.mediaSession.setPositionState({
        duration: playerAudio.duration,
        playbackRate: playerAudio.playbackRate || 1,
        position: Math.min(playerAudio.currentTime, playerAudio.duration),
      });
    }
  } catch (e) { /* older browser */ }
}

/* ----- Continuous playback: segment sync (highlight/status/lock screen) ----- */
function segmentAt(time) {
  const segs = player.segments;
  if (!segs.length) return null;
  let lo = 0, hi = segs.length - 1, ans = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segs[mid].start <= time) { ans = segs[mid]; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}
function syncFromTime() {
  if (player.kind === "chain" || !player.active) return;
  const seg = segmentAt(playerAudio.currentTime);
  if (!seg) return;
  if (seg.ayah !== player.ayah || seg.stage !== player.stage) {
    const finishedAyah = player.ayah;
    player.ayah = seg.ayah;
    player.stage = seg.stage;
    // আগের আয়াত শেষ হলেই পড়া গোনা (শুরু হলেই নয়)
    if (!playerAudio.paused && finishedAyah > 0 && seg.ayah !== finishedAyah)
      markRead(player.surah, finishedAyah);
    playingStatus();
    setMediaSession();
  }
  updatePlayerUi();
}
function seekToAyah(ayah) {
  const seg = player.segments.find((s) => s.ayah === ayah);
  if (!seg) return false;
  player.ayah = ayah;
  player.stage = seg.stage;
  lastPlayerScrollKey = null;
  const apply = () => { try { playerAudio.currentTime = seg.start + 0.01; } catch (e) {} };
  if (playerAudio.readyState >= 1) apply();
  else playerAudio.addEventListener("loadedmetadata", apply, { once: true });
  playingStatus();
  setMediaSession();
  updatePlayerUi();
  return true;
}
function playContinuous(surah, ayah, kind, url, segments, wholeStart) {
  player.surah = surah; player.kind = kind; player.segments = segments || [];
  player.active = true; player.preparing = false; player.triedFallback = false;
  player.userPaused = false; player.retry = 0;
  playerAudio.src = url;
  const seg = (((wholeStart || ayah <= 1)) && player.segments[0] && player.segments[0].ayah === 0)
    ? player.segments[0]
    : (player.segments.find((s) => s.ayah >= ayah) || player.segments[0]);
  player.ayah = seg ? seg.ayah : ayah;
  player.stage = seg ? seg.stage : (player.mode === "bn" ? "bn" : "ar");
  if (seg && seg.start > 0.05) { playerAudio.addEventListener("loadedmetadata", () => { try { playerAudio.currentTime = seg.start + 0.01; } catch (e) {} }, { once: true }); }
  const p = playerAudio.play();
  if (p) p.catch(() => playerStatus("অডিও চালানো যায়নি। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করো।"));
  playingStatus();
  setMediaSession();
  updatePlayerUi();
}

/* ----- Arabic only: single full-surah MP3 + ayah timestamps ----- */
function chapterAudio(surah) {
  if (!chapterCache.has(surah)) {
    chapterCache.set(surah, (async () => {
      try {
        if ("caches" in window) {
          const hit = await caches.match(offlineChapterUrl(surah));
          if (hit) return await hit.json();
        }
      } catch (e) {}
      const res = await fetch(`${API}/chapter_recitations/7/${surah}?segments=true`);
      if (!res.ok) throw new Error("chapter audio " + res.status);
      const af = (await res.json()).audio_file;
      const segments = (af.timestamps || []).map((t) => ({
        ayah: Number(t.verse_key.split(":")[1]), stage: "ar",
        start: t.timestamp_from / 1000, end: t.timestamp_to / 1000,
      }));
      return { url: af.audio_url.replace(/^http:/, "https:"), segments, fileSize: af.file_size || 0 };
    })().catch((e) => { chapterCache.delete(surah); throw e; }));
  }
  return chapterCache.get(surah);
}

/* ----- Bengali / Arabic+Bengali: merge ayah MP3s into one WAV file ----- */
const MERGE_RATE = 22050;
let audioCtx = null;
function getAudioCtx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  return audioCtx;
}
function tracksFor(surah, singleAyah) {
  const total = surahAyahCount(surah);
  const ayahs = singleAyah ? [singleAyah]
    : Array.from({ length: total }, (_, i) => i + 1);
  const tracks = [];
  if (!singleAyah && needsBismillah(surah)) tracks.push(...bismillahTracks(player.mode));
  for (const a of ayahs) {
    if (player.mode !== "bn")
      tracks.push({ ayah: a, stage: "ar", ...trackFor(surah, a, "ar") });
    if (player.mode !== "ar" && hasBnAudio(surah, a))
      for (let part = 1; part <= bnPartCount(surah, a); part++)
        tracks.push({ ayah: a, stage: "bn", ...trackFor(surah, a, "bn", part) });
  }
  return tracks;
}
const mergeAborts = new Set();
async function fetchTrackBuffer(track, signal) {
  try {
    const res = await fetch(track.url, signal ? { signal } : undefined);
    if (!res.ok) throw new Error(res.status);
    return await res.arrayBuffer();
  } catch (e) {
    if (!track.fallback || (signal && signal.aborted)) throw e;
    const res = await fetch(track.fallback, signal ? { signal } : undefined);
    if (!res.ok) throw e;
    return await res.arrayBuffer();
  }
}
function toMono16(buffer) {
  // Downmix + resample (linear) to MERGE_RATE mono 16-bit PCM.
  const ratio = buffer.sampleRate / MERGE_RATE;
  const outLen = Math.floor(buffer.length / ratio);
  const out = new Int16Array(outLen);
  const chans = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio, i0 = Math.floor(pos), frac = pos - i0;
    let v = 0;
    for (const ch of chans) {
      const a = ch[i0] || 0, b = ch[Math.min(i0 + 1, ch.length - 1)] || 0;
      v += a + (b - a) * frac;
    }
    v /= chans.length;
    out[i] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
  }
  return out;
}
function wavBlob(chunks, totalSamples) {
  const header = new ArrayBuffer(44);
  const v = new DataView(header);
  const wstr = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  const dataBytes = totalSamples * 2;
  wstr(0, "RIFF"); v.setUint32(4, 36 + dataBytes, true); wstr(8, "WAVE");
  wstr(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, 1, true); v.setUint32(24, MERGE_RATE, true);
  v.setUint32(28, MERGE_RATE * 2, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); wstr(36, "data"); v.setUint32(40, dataBytes, true);
  return new Blob([header, ...chunks], { type: "audio/wav" });
}
async function buildMergedTracks(tracks, seq) {
  if (!tracks.length) throw new Error("no tracks");
  const ctx = getAudioCtx();
  const buffers = new Array(tracks.length);
  let done = 0, next = 0;
  const ctrl = new AbortController();
  mergeAborts.add(ctrl);
  const signal = ctrl.signal;
  try {
    async function worker() {
      while (next < tracks.length) {
        if (seq !== playSeq || signal.aborted) throw new Error("cancelled");
        const i = next++;
        const raw = await fetchTrackBuffer(tracks[i], signal);
        if (seq !== playSeq || signal.aborted) throw new Error("cancelled");
        buffers[i] = toMono16(await ctx.decodeAudioData(raw));
        done++;
        if (seq === playSeq && player.preparing && tracks.length > 4)
          playerStatus(`অডিও প্রস্তুত হচ্ছে… ${bnNum(Math.round((done / tracks.length) * 100))}% (স্ক্রিন লক করলেও পুরো সূরা বাজবে বলে একটানা ফাইল বানানো হচ্ছে)`);
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, tracks.length) }, worker));
  } finally { mergeAborts.delete(ctrl); }
  if (seq !== playSeq) throw new Error("cancelled");
  const gap = new Int16Array(Math.round(MERGE_RATE * 0.15));
  const chunks = [], segments = [];
  let samples = 0;
  tracks.forEach((t, i) => {
    const start = samples / MERGE_RATE;
    chunks.push(buffers[i]); samples += buffers[i].length;
    const end = samples / MERGE_RATE;
    const last = segments[segments.length - 1];
    if (last && last.ayah === t.ayah && last.stage === t.stage) last.end = end;
    else segments.push({ ayah: t.ayah, stage: t.stage, start, end });
    if (i < tracks.length - 1) { chunks.push(gap); samples += gap.length; }
  });
  const url = URL.createObjectURL(wavBlob(chunks, samples));
  return { url, segments };
}
async function buildMerged(surah, singleAyah, seq) {
  const key = `${surah}|${player.mode}|${bnVoice}|${singleAyah || 0}`;
  if (mergedCache && mergedCache.key === key) return mergedCache;
  const built = await buildMergedTracks(tracksFor(surah, singleAyah), seq);
  if (mergedCache) URL.revokeObjectURL(mergedCache.url);
  mergedCache = { key, url: built.url, segments: built.segments };
  return mergedCache;
}

/* ----- Long surahs (Bengali / Arabic+Bengali): rolling merged windows -----
   Per-ayah chaining dies on a locked screen: each ayah end needs JS to
   start the next file, and the network may sleep between ayahs — a few
   ayahs play, then silence. Merging the WHOLE long surah (Al-Baqara
   both-mode) would be a hundreds-of-MB WAV. So merge a window of tracks
   into one continuous file, and pre-build the NEXT window while this one
   plays; the handoff then needs no network and no decode, just a src swap
   to an already-ready blob every few minutes. */
const WINDOW_TRACKS = 24;
function prebuildNextWindow() {
  const w = player.window;
  if (!w || w.nextPromise) return;
  const nextOffset = w.offset + WINDOW_TRACKS;
  if (nextOffset >= w.tracks.length) return;
  const slice = w.tracks.slice(nextOffset, nextOffset + WINDOW_TRACKS);
  w.nextPromise = buildMergedTracks(slice, w.seq)
    .then((built) => ({ offset: nextOffset, built }))
    .catch(() => null);
}
async function startWindowPlayback(surah, start, seq, wholeStart) {
  const tracks = tracksFor(surah, 0);
  let offset = wholeStart ? 0 : tracks.findIndex((t) => t.ayah >= start);
  if (offset < 0) offset = 0;
  player.window = { tracks, offset, seq, nextPromise: null };
  player.preparing = true; player.active = true; player.ayah = start;
  player.stage = player.mode === "bn" ? "bn" : "ar";
  playerStatus("অডিও প্রস্তুত হচ্ছে…");
  updatePlayerUi();
  const slice = tracks.slice(offset, offset + WINDOW_TRACKS);
  const built = await buildMergedTracks(slice, seq);
  if (seq !== playSeq) return;
  playContinuous(surah, slice[0].ayah, "window", built.url, built.segments, wholeStart);
  prebuildNextWindow();
}
async function advanceWindow() {
  const w = player.window;
  if (!w) { stopPlayback("সূরা শেষ। আলহামদুলিল্লাহ।"); return; }
  if (player.ayah > 0) markRead(player.surah, player.ayah);
  if (!w.nextPromise) { stopPlayback("সূরা শেষ। আলহামদুলিল্লাহ।"); return; }
  const seq = w.seq;
  player.preparing = true;
  playerStatus("অডিও প্রস্তুত হচ্ছে…");
  updatePlayerUi();
  const nxt = await w.nextPromise;
  if (seq !== playSeq || player.window !== w) return;
  if (!nxt) { // pre-build failed (network slept): rebuild this window now
    w.nextPromise = null;
    try {
      const slice = w.tracks.slice(w.offset + WINDOW_TRACKS,
                                   w.offset + WINDOW_TRACKS * 2);
      const built = await buildMergedTracks(slice, seq);
      if (seq !== playSeq || player.window !== w) return;
      w.offset += WINDOW_TRACKS; w.nextPromise = null;
      playContinuous(player.surah, slice[0].ayah, "window", built.url, built.segments);
      prebuildNextWindow();
    } catch (e) {
      if (seq === playSeq) chainFallback(player.surah, (player.ayah || 1) + 1);
    }
    return;
  }
  w.offset = nxt.offset; w.nextPromise = null;
  playContinuous(player.surah, nxt.built.segments[0].ayah, "window",
                 nxt.built.url, nxt.built.segments);
  prebuildNextWindow();
}

/* ----- Chapter stream + Bismillah prepended -----
   The reciter's full-surah MP3 starts at ayah 1 (no Bismillah), so for
   whole-surah playback Bismillah is prepended. Small/medium chapters are
   decoded and merged with the Bismillah track(s) into ONE continuous WAV
   (lock-screen safe, timestamps shifted by the Bismillah duration).
   Very long chapters (e.g. Al-Baqara) would make a huge WAV, so there
   the Bismillah track(s) play first, then the chapter stream starts. */
let chapterMergedCache = null;
async function buildChapterWithBismillah(surah, ch, seq) {
  const key = `${surah}|${player.mode}`;
  if (chapterMergedCache && chapterMergedCache.key === key) return chapterMergedCache;
  const pre = bismillahTracks(player.mode);
  const ctx = getAudioCtx();
  const ctrl = new AbortController();
  mergeAborts.add(ctrl);
  const signal = ctrl.signal;
  const parts = [];
  for (const tr of pre) {
    if (seq !== playSeq || signal.aborted) throw new Error("cancelled");
    parts.push(toMono16(await ctx.decodeAudioData(await fetchTrackBuffer(tr, signal))));
  }
  const res = await fetch(ch.url, { signal });
  if (!res.ok) throw new Error("chapter fetch " + res.status);
  parts.push(toMono16(await ctx.decodeAudioData(await res.arrayBuffer())));
  if (seq !== playSeq) throw new Error("cancelled");
  const gap = new Int16Array(Math.round(MERGE_RATE * 0.15));
  const chunks = [], segments = [];
  let samples = 0;
  parts.forEach((buf, i) => {
    const start = samples / MERGE_RATE;
    chunks.push(buf); samples += buf.length;
    const end = samples / MERGE_RATE;
    if (i < pre.length) segments.push({ ayah: 0, stage: pre[i].stage, start, end });
    if (i < parts.length - 1) { chunks.push(gap); samples += gap.length; }
  });
  const offset = samples / MERGE_RATE - (parts[parts.length - 1].length / MERGE_RATE);
  for (const s of ch.segments)
    segments.push({ ayah: s.ayah, stage: "ar", start: s.start + offset, end: s.end + offset });
  mergeAborts.delete(ctrl);
  const url = URL.createObjectURL(wavBlob(chunks, samples));
  if (chapterMergedCache) URL.revokeObjectURL(chapterMergedCache.url);
  chapterMergedCache = { key, url, segments };
  return chapterMergedCache;
}
let bismillahQueue = null; // {surah, start, ch, tracks} for long chapters
function playBismillahThenChapter(surah, start, ch) {
  bismillahQueue = { surah, start, ch, tracks: bismillahTracks(player.mode) };
  advanceBismillahQueue();
}
function advanceBismillahQueue() {
  const q = bismillahQueue;
  if (!q) return;
  const track = q.tracks.shift();
  if (!track) {
    bismillahQueue = null;
    playContinuous(q.surah, q.start, "chapter", q.ch.url, q.ch.segments);
    return;
  }
  player.surah = q.surah; player.ayah = 0; player.stage = track.stage;
  player.kind = "bismillah"; player.segments = [];
  player.active = true; player.preparing = false; player.currentTrack = track;
  playerAudio.src = track.url;
  const p = playerAudio.play();
  if (p) p.catch(() => playerStatus("অডিও চালানো যায়নি। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করো।"));
  playingStatus(); setMediaSession(); updatePlayerUi();
}

/* ----- Chain fallback (old behaviour, only if continuous fails) ----- */
function playStep(surah, ayah, stage, part = 1) {
  player.surah = surah; player.ayah = ayah; player.stage = stage; player.part = part;
  player.kind = "chain"; player.segments = []; player.window = null;
  player.active = true; player.preparing = false; player.userPaused = false;
  const track = trackFor(surah, ayah, stage, part);
  player.currentTrack = track;
  playerAudio.src = track.url;
  const p = playerAudio.play();
  if (p) p.catch(() => playerStatus("অডিও চালানো যায়নি। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করো।"));
  playingStatus();
  const nx = nextStep();
  if (nx) preloadAudio.src = trackFor(player.surah, nx.ayah, nx.stage, nx.part).url;
  prefetchChainAhead(surah, ayah, stage, part);
  setMediaSession();
  updatePlayerUi();
}
/* Chain fallback only: pull the next several ayah files into the service
   worker cache NOW, while the network is awake, so a locked screen (Wi-Fi
   sleep) cannot starve the chain a few ayahs in. */
function prefetchChainAhead(surah, ayah, stage, part) {
  try {
    const save = { ayah: player.ayah, stage: player.stage, part: player.part };
    let cur = { ayah, stage, part };
    for (let i = 0; i < 10 && cur; i++) {
      player.ayah = cur.ayah; player.stage = cur.stage; player.part = cur.part;
      cur = nextStep();
      if (cur) fetch(trackFor(surah, cur.ayah, cur.stage, cur.part).url).catch(() => {});
    }
    player.ayah = save.ayah; player.stage = save.stage; player.part = save.part;
  } catch (e) {}
}
function chainFallback(surah, ayah, wholeStart) {
  player.triedFallback = true;
  const start = findStep(surah, ayah, 1);
  if (start !== null && !player.single && (wholeStart || start === 1) && needsBismillah(surah))
    playStep(surah, 0, player.mode === "bn" ? "bn" : "ar");
  else if (start !== null) playStep(surah, start, player.mode === "bn" ? "bn" : "ar");
  else stopPlayback("অডিও লোড করা যায়নি। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করো।");
}

async function startPlayback(surah, fromAyah, single) {
  restoredAudio = null;
  const seq = ++playSeq;
  player.single = !!single;
  player.surah = surah;
  lastPlayerScrollKey = null; // explicit play: bring the starting ayah into view
  const start = findStep(surah, fromAyah, 1);
  if (start === null) {
    playerStatus(player.mode === "bn"
      ? "এই সূরায় বাংলা আক্ষরিক অডিও এখনো যোগ হয়নি। অনুবাদের কাজ আগে শেষ করে পরে অডিও যোগ করা হবে।"
      : "শোনার মতো আয়াত পাওয়া যায়নি।");
    return;
  }
  const complete = (window.LITERAL_COMPLETE || []).includes(surah);
  const downloaded = !!(offlineState[`${surah}:${bnVoice}`] || offlineState[surah]);
  const wholeStart = !single && fromAyah <= 1;
  try {
    if (single && player.mode === "ar") {
      playStep(surah, start, "ar"); // one file already; nothing to chain
    } else if (single ||
               (player.mode !== "ar" || (downloaded && !navigator.onLine)) &&
               tracksFor(surah, single ? start : 0).length <= 80) {
      // Merge cap (QA bug 1): long surahs (Baqara both-mode = ~291
      // tracks, hundreds of MB WAV) must never merge — chain below.
      // Offline + downloaded: merge the downloaded per-ayah files into
      // one continuous file (lock-screen safe), no chapter stream needed.
      player.preparing = true; player.active = true; player.ayah = start;
      player.stage = player.mode === "bn" ? "bn" : "ar";
      playerStatus("অডিও প্রস্তুত হচ্ছে…");
      updatePlayerUi();
      const merged = await buildMerged(surah, single ? start : 0, seq);
      if (seq !== playSeq) return;
      playContinuous(surah, start, "merged", merged.url, merged.segments, wholeStart);
    } else if (player.mode !== "ar" || (downloaded && !navigator.onLine)) {
      // Long Bengali / Arabic+Bengali: rolling merged windows (pre-built
      // next window), Bismillah first — no giant merged file, no per-ayah
      // chain to die on a locked screen.
      await startWindowPlayback(surah, start, seq, wholeStart);
    } else {
      // Arabic only:
      // one full-surah stream keeps playing with the screen locked.
      player.preparing = true; player.active = true; player.ayah = start;
      player.stage = "ar";
      playerStatus("অডিও প্রস্তুত হচ্ছে…");
      updatePlayerUi();
      const ch = await chapterAudio(surah);
      if (seq !== playSeq) return;
      if (!single && start === 1 && needsBismillah(surah)) {
        const dur = ch.segments.length ? ch.segments[ch.segments.length - 1].end : 0;
        if (dur && dur <= 1500) {
          const merged = await buildChapterWithBismillah(surah, ch, seq);
          if (seq !== playSeq) return;
          playContinuous(surah, start, "chapter", merged.url, merged.segments);
        } else {
          playBismillahThenChapter(surah, start, ch);
        }
      } else {
        playContinuous(surah, start, "chapter", ch.url, ch.segments);
      }
    }
  } catch (e) {
    if (seq !== playSeq) return;
    player.preparing = false;
    chainFallback(surah, start, wholeStart);
  }
}
function playSingleAyah(surah, ayah) {
  if (player.mode === "bn" && !hasBnAudio(surah, ayah)) {
    playerStatus("এই আয়াতের বাংলা আক্ষরিক অডিও এখনো যোগ হয়নি। শুধু আরবি বা আরবি+বাংলা বেছে শুনতে পারো।");
    return;
  }
  return startPlayback(surah, ayah, true);
}
/* Play from any ayah to the end of the surah (v3.52.37): Mamun was in
   one surah/ayah and had to go back to the start to hear the whole
   surah. Single-ayah play stays as it was; this is the continuous one.
   From ayah 1 it is the whole surah with Bismillah, from any later ayah
   it starts exactly there (no Bismillah prepended mid-surah) and keeps
   going ayah after ayah to the end, in the chosen mode and voice. */
function playSurahFrom(surah, ayah) {
  if (player.mode === "bn" && !hasBnAudio(surah, ayah)) {
    playerStatus("এই আয়াতের বাংলা আক্ষরিক অডিও এখনো যোগ হয়নি। শুধু আরবি বা আরবি+বাংলা বেছে শুনতে পারো।");
    return;
  }
  return startPlayback(surah, ayah, false);
}
function stopPlayback(msg) {
  restoredAudio = null;
  playSeq++;
  mergeAborts.forEach((c) => { try { c.abort(); } catch (e) {} });
  mergeAborts.clear();
  bismillahQueue = null;
  player.window = null; player.userPaused = true; player.retry = 0;
  playerAudio.pause();
  playerAudio.removeAttribute("src");
  player.active = false;
  player.preparing = false;
  player.segments = [];
  if ("mediaSession" in navigator && !(typeof ttsState !== "undefined" && ttsState.mediaOwned)) {
    try { navigator.mediaSession.playbackState = "none"; } catch (e) {}
  }
  if (msg) playerStatus(msg);
  updatePlayerUi();
  setTimeout(maybeShowUpdate, 60);
}
function gotoAyah(dir) {
  if (!player.surah || player.preparing) return;
  if (player.ayah === 0 && dir > 0) {
    const seg = player.segments.find((s) => s.ayah === 1);
    if (seg && seekToAyah(1)) { if (playerAudio.paused) playerAudio.play().catch(() => {}); return; }
  }
  if (dir < 0 && player.ayah === 1 && player.segments.length && player.segments[0].ayah === 0) {
    player.ayah = 0; player.stage = player.segments[0].stage; lastPlayerScrollKey = null;
    try { playerAudio.currentTime = player.segments[0].start + 0.01; } catch (e) {}
    if (playerAudio.paused) playerAudio.play().catch(() => {});
    playingStatus(); setMediaSession(); updatePlayerUi();
    return;
  }
  const target = findStep(player.surah, (player.ayah || 1) + dir, dir);
  if (target === null) {
    if (dir > 0) stopPlayback("সূরা শেষ। আলহামদুলিল্লাহ।");
    return;
  }
  player.single = false;
  if (player.kind !== "chain" && seekToAyah(target)) {
    if (playerAudio.paused) playerAudio.play().catch(() => {});
    return;
  }
  if (player.kind === "chain") {
    playSeq++;
    playStep(player.surah, target, player.mode === "bn" ? "bn" : "ar");
    return;
  }
  startPlayback(player.surah, target, false);
}
function installPlayerMediaHandlers() {
  if (!("mediaSession" in navigator)) return;
  const set = (action, fn) => { try { navigator.mediaSession.setActionHandler(action, fn); } catch (e) {} };
  set("play", () => { player.userPaused = false; playerAudio.play().catch(() => {}); });
  set("pause", () => { player.userPaused = true; playerAudio.pause(); });
  set("stop", () => stopPlayback("অডিও বন্ধ করা হয়েছে।"));
  set("previoustrack", () => gotoAyah(-1));
  set("nexttrack", () => gotoAyah(1));
  set("seekforward", () => gotoAyah(1));
  set("seekbackward", () => gotoAyah(-1));
  set("seekto", (d) => { if (d.seekTime != null) playerAudio.currentTime = d.seekTime; });
}

/* ---------- C5 top action bar (v3.52.27) ----------
   বুকমার্ক · কপি · শেয়ার · তাফসির · শানে নুযূল · আরও — one sticky row
   on top acting on the current ayah: the playing ayah while audio is
   active in this surah, otherwise the ayah being read/touched.
   আরও holds ছবি শেয়ার, এই আয়াত শোনো and পার্থক্য আছে (when present). */
function currentTopAyah() {
  if (typeof player !== "undefined" && player.active &&
      player.surah === currentSurah && player.ayah > 0) return player.ayah;
  return readingAyah || 1;
}
function refreshTopActionBar() {
  const bar = document.querySelector(".reader-actionbar");
  if (!bar || !currentSurah) return;
  const a = currentTopAyah();
  const bm = $("topBookmarkBtn");
  if (bm && typeof isBookmarked === "function") {
    const on = isBookmarked(currentSurah, a);
    bm.classList.toggle("on", on);
    bm.setAttribute("aria-pressed", String(on));
    bm.setAttribute("aria-label", `আয়াত ${bnNum(a)} বুকমার্ক ${on ? "সরাও" : "করো"}`);
    const lab = bm.querySelector("span");
    if (lab) lab.textContent = on ? "বুকমার্ক করা" : "বুকমার্ক";
  }
  const mark = $("topMarkBtn");
  if (mark) {
    const on = !!(lastRead && lastRead.surah === currentSurah && lastRead.ayah === a);
    mark.classList.toggle("on", on);
    mark.textContent = on ? "✓ এখানে থেমেছো" : "এখানে থামলাম";
    mark.setAttribute("aria-label", `আয়াত ${bnNum(a)} এখানে থামলাম বলে চিহ্ন দাও`);
  }
  const playOne = $("topPlayBtn");
  if (playOne) playOne.textContent = `▶ শুধু আয়াত ${bnNum(a)} শোনো`;
  const playFrom = $("topPlayFromBtn");
  if (playFrom) playFrom.textContent = `▶▶ আয়াত ${bnNum(a)} থেকে সূরার শেষ পর্যন্ত শোনো`;
  const diff = (typeof diffOf === "function") ? diffOf(`${currentSurah}:${a}`) : null;
  const diffBtn = $("topDiffBtn");
  if (diffBtn) {
    diffBtn.classList.toggle("hidden", !diff);
    if (diff) diffBtn.textContent =
      `⚠ পার্থক্য আছে — ${diffCatLabels(diff).join(" · ")}`;
  }
  const more = $("topMoreBtn");
  if (more) more.classList.toggle("has-diff", !!diff);
}
function closeTopMoreMenu() {
  const menu = $("topMoreMenu"), more = $("topMoreBtn");
  if (menu) menu.classList.add("hidden");
  if (more) more.setAttribute("aria-expanded", "false");
}
function initTopActionBar() {
  const need = () => (currentSurah && renderedSurah === currentSurah)
    ? currentTopAyah() : null;
  const on = (id, fn) => { const el = $(id); if (el) el.addEventListener("click", fn); };
  on("topBookmarkBtn", () => { const a = need(); if (a) toggleBookmark(currentSurah, a); });
  on("topCopyBtn", () => { const a = need(); if (a) openCopyPopup(a); });
  on("topShareBtn", () => { const a = need(); if (a) openSharePopup(a); });
  on("topTafsirBtn", () => { const a = need(); if (a) openTafsirPopup(a); });
  on("topShanBtn", () => { const a = need(); if (a) openShanPopup(a); });
  on("topPlayBtn", () => { const a = need(); closeTopMoreMenu(); if (a) playSingleAyah(currentSurah, a); });
  on("topPlayFromBtn", () => { const a = need(); closeTopMoreMenu(); if (a) playSurahFrom(currentSurah, a); });
  on("topImageBtn", () => { const a = need(); closeTopMoreMenu(); if (a) openImagePopup(a); });
  on("topDiffBtn", () => { const a = need(); closeTopMoreMenu(); if (a) openDiffPopup(a); });
  on("topMoreBtn", (e) => {
    e.stopPropagation();
    const menu = $("topMoreMenu");
    if (!menu) return;
    const open = menu.classList.toggle("hidden") === false;
    $("topMoreBtn").setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("click", (e) => {
    const menu = $("topMoreMenu");
    if (menu && !menu.classList.contains("hidden") &&
        !e.target.closest(".reader-actionbar")) closeTopMoreMenu();
  });
  on("topMarkBtn", () => {
    const a = need(); if (!a) return;
    lastRead = { surah: currentSurah, ayah: a, ts: Date.now() };
    localStorage.setItem("aq-last", JSON.stringify(lastRead));
    markRead(currentSurah, a);
    document.querySelectorAll("#ayahList .ayah.marked")
      .forEach((el) => el.classList.remove("marked"));
    const card = $("ayah-" + a);
    if (card) card.classList.add("marked");
    replaceNav({ view: "reader", surah: currentSurah, ayah: a });
    refreshTopActionBar();
  });
  refreshTopActionBar();
}

function resumeIfNeeded() {
  if (player.active && !player.preparing && !player.userPaused &&
      playerAudio.paused && !playerAudio.ended &&
      playerAudio.getAttribute("src"))
    playerAudio.play().catch(() => {});
}
function initPlayer() {
  document.querySelectorAll("[data-voice]").forEach((b) =>
    b.addEventListener("click", () => {
      if (bnVoice === b.dataset.voice) return;
      bnVoice = b.dataset.voice;
      localStorage.setItem("aq-bn-voice", bnVoice);
      if (mergedCache) { URL.revokeObjectURL(mergedCache.url); mergedCache = null; }
      updatePlayerUi();
      if (player.active && player.surah && player.mode !== "ar")
        startPlayback(player.surah, player.ayah || 1, player.single);
      else playerStatus(`বাংলা অডিওর কণ্ঠ: ${bnVoiceLabel()} সিলেক্ট করা হয়েছে।`);
    }));
  document.querySelectorAll("[data-mode]").forEach((b) =>
    b.addEventListener("click", () => {
      player.mode = b.dataset.mode;
      localStorage.setItem("aq-audio-mode", player.mode);
      updatePlayerUi();
      if (player.active && player.surah) startPlayback(player.surah, player.ayah || 1, player.single);
    }));
  $("playSurahBtn").addEventListener("click", () => {
    if (player.preparing) { stopPlayback("অডিও বন্ধ করা হয়েছে।"); return; }
    if (player.active && !player.single && player.surah === currentSurah &&
        !player.preparing) {
      if (playerAudio.paused) { player.userPaused = false; playerAudio.play().catch(() => {}); }
      else { player.userPaused = true; playerAudio.pause(); }
      return;
    }
    if (restoredAudio && restoredAudio.surah === currentSurah) {
      const r = restoredAudio; restoredAudio = null;
      startPlayback(r.surah, r.ayah || 1, r.single);
      return;
    }
    if (currentSurah) startPlayback(currentSurah, 1, false);
  });
  $("playPauseBtn").addEventListener("click", () => {
    if (player.preparing) { stopPlayback("অডিও বন্ধ করা হয়েছে।"); return; }
    if (!player.active) {
      if (restoredAudio && restoredAudio.surah === currentSurah) {
        const r = restoredAudio; restoredAudio = null;
        startPlayback(r.surah, r.ayah || 1, r.single);
        return;
      }
      if (currentSurah) startPlayback(currentSurah, 1, false);
      return;
    }
    if (playerAudio.paused) { player.userPaused = false; playerAudio.play().catch(() => {}); }
      else { player.userPaused = true; playerAudio.pause(); }
  });
  $("stopBtn").addEventListener("click", () => stopPlayback("অডিও বন্ধ করা হয়েছে।"));
  $("prevAyahBtn").addEventListener("click", () => gotoAyah(-1));
  $("nextAyahBtn").addEventListener("click", () => gotoAyah(1));
  playerAudio.addEventListener("timeupdate", () => { syncFromTime(); updatePlayerProgress(); });
  playerAudio.addEventListener("durationchange", updatePlayerProgress);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") { syncFromTime(); setMediaSession(); resumeIfNeeded(); }
  });
  playerAudio.addEventListener("ended", () => {
    if (player.kind === "bismillah") { advanceBismillahQueue(); return; }
    if (player.kind === "window") { advanceWindow(); return; }
    if (player.kind !== "chain") {
      if (player.ayah > 0) markRead(player.surah, player.ayah);
      stopPlayback(player.single ? "আয়াত শেষ।" : "সূরা শেষ। আলহামদুলিল্লাহ।");
      return;
    }
    if (player.ayah > 0 && player.stage !== "ar") markRead(player.surah, player.ayah);
    else if (player.ayah > 0 && player.mode === "ar") markRead(player.surah, player.ayah);
    const nx = nextStep();
    if (nx) playStep(player.surah, nx.ayah, nx.stage, nx.part);
    else stopPlayback(player.single ? "আয়াত শেষ।" : "সূরা শেষ। আলহামদুলিল্লাহ।");
  });
  playerAudio.addEventListener("error", () => {
    if (!player.active || player.preparing) return;
    if (player.kind === "bismillah") {
      const track = player.currentTrack;
      if (track && track.fallback && !player.triedFallback) {
        player.triedFallback = true;
        playerAudio.src = track.fallback;
        playerAudio.play().catch(() => {});
        return;
      }
      player.triedFallback = false;
      advanceBismillahQueue();
      return;
    }
    if (player.kind === "window") {
      if (!player.triedFallback) chainFallback(player.surah, player.ayah || 1);
      return;
    }
    if (player.kind !== "chain") {
      if (!player.triedFallback) chainFallback(player.surah, player.ayah || 1);
      return;
    }
    const track = player.currentTrack || trackFor(player.surah, player.ayah, player.stage, player.part);
    if (track.fallback && !player.triedFallback) {
      player.triedFallback = true;
      playerAudio.src = track.fallback;
      playerAudio.play().catch(() => {});
      return;
    }
    // Locked-screen network sleep must not skip the rest of the surah:
    // retry this same ayah with backoff before ever skipping it.
    if (player.retry < 4 && !player.userPaused) {
      player.retry++;
      const wait = [2000, 5000, 10000, 20000][player.retry - 1];
      const at = { surah: player.surah, ayah: player.ayah, stage: player.stage, part: player.part };
      playerStatus("ইন্টারনেট ঘুমিয়ে গেছে মনে হচ্ছে — আবার চেষ্টা করছি…");
      setTimeout(() => {
        if (player.active && player.kind === "chain" && !player.userPaused &&
            player.surah === at.surah && player.ayah === at.ayah)
          playStep(at.surah, at.ayah, at.stage, at.part);
      }, wait);
      return;
    }
    player.retry = 0;
    const nx = nextStep();
    if (nx) { playerStatus("একটি অডিও লোড হয়নি, পরেরটায় যাচ্ছি…"); playStep(player.surah, nx.ayah, nx.stage, nx.part); }
    else stopPlayback("অডিও লোড করা যায়নি। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করো।");
  });
  playerAudio.addEventListener("play", () => { player.retry = 0; setMediaSession(); updatePlayerUi(); });
  playerAudio.addEventListener("pause", () => {
    setMediaSession(); updatePlayerUi(); setTimeout(maybeShowUpdate, 60); savePlace("hide");
    // Unexpected pause while locked (not the user's own pause, not the
    // end): nudge playback back instead of going silent for good.
    if (player.active && !player.preparing && !player.userPaused &&
        !playerAudio.ended && document.hidden)
      setTimeout(resumeIfNeeded, 800);
  });
  // Watchdog: if playback should be running but the element is paused
  // (locked-screen freeze, rejected play(), audio-focus hiccup), resume.
  setInterval(resumeIfNeeded, 4000);
  installPlayerMediaHandlers();
  updatePlayerUi();
}

/* ---------- Quick surah+ayah dropdowns (home row + reader) ---------- */
function fillAyahSelect(sel, count, value) {
  if (!sel) return;
  sel.innerHTML = Array.from({ length: count }, (_, i) =>
    `<option value="${i + 1}">${bnNum(i + 1)}</option>`).join("");
  sel.value = String(Math.min(Math.max(value || 1, 1), count));
}
function initQuickJump() {
  const sSel = $("homeSurahSelect"), aSel = $("homeAyahSelect"), go = $("homeGoBtn");
  if (!sSel || !aSel || !go) return;
  sSel.innerHTML = surahs.map((s) =>
    `<option value="${s.n}">${bnNum(s.n)}. সূরা ${esc(s.bn)}${s.meaning ? ` — ${esc(s.meaning)}` : ""}</option>`).join("");
  const start = (lastRead && surahs.find((x) => x.n === lastRead.surah)) || surahs[0];
  sSel.value = String(start.n);
  fillAyahSelect(aSel, start.ayahs, lastRead && lastRead.surah === start.n ? lastRead.ayah : 1);
  sSel.addEventListener("change", () => {
    const s = surahs.find((x) => x.n === Number(sSel.value));
    if (s) fillAyahSelect(aSel, s.ayahs, 1);
  });
  go.addEventListener("click", () =>
    openSurah(Number(sSel.value), Number(aSel.value) || 1, { flash: true }));
}
function initReaderAyahJump() {
  const sel = $("readerAyahSelect");
  if (!sel) return;
  sel.addEventListener("change", () => {
    const ayah = Number(sel.value) || 1;
    if (renderedSurah === currentSurah) {
      scheduleLanding(ayah, true, null);
      replaceNav({ view: "reader", surah: currentSurah, ayah });
    } else {
      openSurah(currentSurah, ayah, { push: false, replace: true, flash: true });
    }
  });
}

/* ---------- Init ---------- */
async function init() {
  // Badge/footer/about always show APP_VERSION — never a stale hard-coded copy.
  $("versionBadge").textContent = "v" + APP_VERSION;
  const av=$("aboutVersion"); if(av) av.textContent="v"+APP_VERSION;
  const fv=$("footerVersion"); if(fv) fv.textContent="v"+APP_VERSION;
  const sv=$("sidebarVersion"); if(sv) sv.textContent="v"+APP_VERSION;
  applyFonts();
  // Bundled list first (v3.34.0): home + pickers render instantly
  // offline; surahs.json fetch is only a fallback, never a blocker.
  if (Array.isArray(window.SURAHS_DATA) && window.SURAHS_DATA.length === 114) {
    surahs = window.SURAHS_DATA;
  } else {
    try {
      const res = await fetch("surahs.json");
      if (!res.ok) throw new Error("HTTP " + res.status);
      surahs = await res.json();
    } catch (e) { surahs = []; }
  }
  if (surahs.length) renderList();
  else $("surahList").innerHTML = "<li class='center'>সূরার তালিকা লোড হয়নি। ইন্টারনেট চালু করে অ্যাপটা একবার খুলে ডাটা সেভ ১০০% হতে দাও।</li>";
  // Loading screen (v3.39.0): fade out when ready; brief minimum so the
  // Islamic animation is actually seen, app is already rendered beneath.
  const boot = $("bootSplash");
  if (boot) {
    const wait = Math.max(0, 1100 - performance.now());
    setTimeout(() => { boot.classList.add("boot-hide"); setTimeout(() => boot.remove(), 500); }, wait);
  }
  initSurahTouch();
  initHitTouch();
  initAyahTouch();
  if (typeof ensureOfflineData === "function")
    setTimeout(() => ensureOfflineData(), 600);
  renderContinue();
  renderProgress();
  renderDiffHome();
  initBookmarks();
  initPicker();
  initSearchMode();
  $("searchInput").addEventListener("input", (e) => {
    if (!searchReturn || e.target.value.trim() !== searchReturn.q) searchReturn = null;
    renderList(e.target.value);
    clearTimeout(searchTimer);
    syncSearchClear();
    searchTimer = setTimeout(() => liveSearch(e.target.value), 160);
    setTimeout(() => savePlace("search"), 900);
  });
  const clearBtn = $("searchClearBtn");
  if (clearBtn) clearBtn.addEventListener("click", () => {
    const inp = $("searchInput"); inp.value = ""; searchReturn = null;
    searchSeq++; clearTimeout(searchTimer);
    const box = $("searchResults"); box.innerHTML = ""; box.classList.add("hidden");
    renderList(""); syncSearchClear(); inp.focus();
  });
  syncSearchClear();
  // Prebuild the full search index in idle time so the first search is fast.
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1200));
  idle(() => { ensureFullIndex(); }, { timeout: 4000 });
  const topBtn = $("backTopBtn");
  if (topBtn) topBtn.addEventListener("click", () =>
    window.scrollTo({ top: 0, behavior: "smooth" }));
  let surahSearchTimer = null;
  $("surahSearchInput").addEventListener("input", (e) => {
    clearTimeout(surahSearchTimer);
    surahSearchTimer = setTimeout(() => inSurahSearch(e.target.value), 200);
    setTimeout(() => savePlace("search"), 900);
  });
  initPlayer();
  initTopActionBar();
  initLiveUpdate();
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  window.addEventListener("popstate", onPopState);
  window.addEventListener("hashchange", () => {
    // Direct hash navigation while the app is already open (QA bug 9):
    // changing #surah-2-255 in the address bar must open that ayah.
    const hm = location.hash.match(/^#surah-(\d+)(?:-(\d+))?$/);
    if (hm) {
      const sn = Number(hm[1]);
      const sObj = surahs.find((x) => x.n === sn);
      const an = hm[2] ? Math.min(Math.max(Number(hm[2]), 1), sObj ? sObj.ayahs : Number(hm[2])) : undefined;
      if (sn >= 1 && sn <= 114) {
        if (currentView === "readerView" && renderedSurah === sn && an)
          scheduleLanding(an, true, null);
        else openSurah(sn, an, { flash: true });
      }
    } else if (location.hash === "#about") openAbout();
    else if (/^#panel-/.test(location.hash)) {
      const kind = validPanel(location.hash.replace("#panel-", ""));
      if (kind && !(currentView === "panelView" && currentPanel === kind)) openPanel(kind);
    }
  });
  window.addEventListener("resize", () => { updateStickyOffset(); invalidateReadingTops(); });
  window.addEventListener("orientationchange", () => setTimeout(updateStickyOffset, 120));
  let scrollSaveTimer = null;
  let scrollingTimer = null, backTopShown = false, lastScrollTs = 0;
  window.addEventListener("scroll", () => {
    lastScrollTs = Date.now();
    if (!document.body.classList.contains("is-scrolling"))
      document.body.classList.add("is-scrolling");
    if (!scrollingTimer) {
      const settle = () => {
        const wait = 160 - (Date.now() - lastScrollTs);
        if (wait > 0) { scrollingTimer = setTimeout(settle, wait); return; }
        scrollingTimer = null;
        document.body.classList.remove("is-scrolling");
        queueReadingUpdate();
      };
      scrollingTimer = setTimeout(settle, 160);
    }
    const showTop = window.scrollY > 1400;
    if (showTop !== backTopShown) {
      backTopShown = showTop;
      const tb = $("backTopBtn");
      if (tb) tb.classList.toggle("show", showTop);
    }
    if (currentView === "homeView") homeScrollY = window.scrollY;
    /* v3.42.12: do NOT move reading highlight during scroll —
       highlight jumping ayah-to-ayah each frame = light flicker.
       It updates once when scrolling settles (below). */
    if (scrollSaveTimer) return; // one pending settle-save is enough
    scrollSaveTimer = setTimeout(() => {
      scrollSaveTimer = null;
      if (modalOpen) return;
      saveScroll();
      savePlace("hide");
      if (currentView === "readerView" && renderedSurah &&
          Date.now() > landingUntil) {
        // Only sync the ayah dropdown here. Last-read is set by the
        // dwell tracker / "এখানে থামলাম" / playback — overwriting it
        // from the topmost card on every scroll settle corrupted it
        // after deep-link landings (QA bugs 1 + 8).
        const a = readingAyah; // v3.40.2: no per-card rect scan mid-scroll
        const sel = $("readerAyahSelect");
        if (a && sel && document.activeElement !== sel) sel.value = String(a);
      }
    }, 450);
  }, { passive: true });
  $("backBtn").addEventListener("click", () => {
    if (modalOpen) { closeModal(); return; }
    if (currentView !== "homeView" && history.state && history.state.app) history.back();
    else { goHome(0); replaceNav({ view: "home", scrollY: 0 }); }
  });
  $("aboutBtn").addEventListener("click", openAbout);
  $("homeTitleBtn").addEventListener("click", goHomeFromTitle);
  $("homeBtn").addEventListener("click", goHomeFromTitle);
  const sbHome = $("sidebarHomeBtn");
  if (sbHome) sbHome.addEventListener("click", goHomeFromTitle);
  $("menuBtn").addEventListener("click", openSidebar);
  $("sidebarCloseBtn").addEventListener("click", closeSidebar);
  $("sidebarBackdrop").addEventListener("click", closeSidebar);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && sidebarOpen && !modalOpen) closeSidebar();
  });
  $("pickerToggleBtn").addEventListener("click", () => openPanel("picker"));
  $("dataToggleBtn").addEventListener("click", () => openPanel("data"));
  initQuickJump();
  initReaderAyahJump();
  $("prevSurahBtn").addEventListener("click", () => currentSurah > 1 && openSurah(currentSurah - 1));
  $("nextSurahBtn").addEventListener("click", () => currentSurah < 114 && openSurah(currentSurah + 1));
  $("modalOverlay").addEventListener("click", (e) => { if (e.target === $("modalOverlay")) closeModal(); });
  document.querySelectorAll("[data-font]").forEach((b) =>
    b.addEventListener("click", () => {
      const k = b.dataset.font;
      fonts[k] = Math.min(52, Math.max(12, fonts[k] + Number(b.dataset.delta)));
      applyFonts();
      updateStickyOffset();
    }));
  updateStickyOffset();
  let justUpdated = null;
  try { justUpdated = JSON.parse(localStorage.getItem("aq-just-updated") || "null"); } catch (e) {}
  const m = location.hash.match(/^#surah-(\d+)(?:-(\d+))?$/);
  const hashPanel = /^#panel-/.test(location.hash)
    ? validPanel(location.hash.replace("#panel-", "")) : null;
  if (!m && !hashPanel && location.hash !== "#about" &&
      justUpdated && cmpVersion(APP_VERSION, justUpdated.version) >= 0) {
    // Just updated: go back to exactly where he was before the reload.
    try { localStorage.removeItem("aq-just-updated"); } catch (e) {}
    let place = null;
    try { place = JSON.parse(localStorage.getItem("aq-place") || "null"); } catch (e) {}
    restorePlace(place, true);
  } else if (m) {
    // ডিপ লিংক/রিফ্রেশ: URL-এর হ্যাশই শেষ কথা — সেভ করা জায়গা দিয়ে
    // বদলানো যাবে না। হোম নিচে থাকে, ব্যাক দিলে তালিকায় ফেরে।
    let place = null;
    try { place = JSON.parse(localStorage.getItem("aq-place") || "null"); } catch (e) {}
    const sn = Number(m[1]);
    const sObj = surahs.find((x) => x.n === sn);
    if (sObj) {
      const an = m[2] ? Math.min(Math.max(Number(m[2]), 1), sObj.ayahs) : undefined;
      history.replaceState({ app: true, view: "home", scrollY: place && place.homeScrollY || 0 }, "", location.pathname);
      if (place && place.homeScrollY) homeScrollY = place.homeScrollY;
      openSurah(sn, an, { flash: !!an });
    } else {
      replaceNav({ view: "home", scrollY: 0 });
    }
  } else if (location.hash === "#about") {
    history.replaceState({ app: true, view: "home", scrollY: 0 }, "", location.pathname);
    openAbout();
  } else if (hashPanel) {
    // Refresh / deep link on a sidebar page: the hash names the exact
    // panel — restore THAT panel, never a default one.
    history.replaceState({ app: true, view: "home", scrollY: 0 }, "", location.pathname);
    openPanel(hashPanel);
  } else {
    // Exact place restore (v3.38.0): minimize, swipe from recents or
    // restart the phone — reopening lands exactly where he was
    // (surah, ayah, scroll, search, panel), saved continuously.
    let place = null;
    try { place = JSON.parse(localStorage.getItem("aq-place") || "null"); } catch (e) {}
    if (place && (place.view !== "home" || place.scrollY > 0 || place.homeSearch))
      restorePlace(place, false);
    else
      replaceNav({ view: "home", scrollY: 0 });
  }
}

/* ---------- In-app install (sidebar only, v3.37.3) ----------
   v3.37.3: a phone still showed the old home install card from its
   cached shell after v3.37.2 removed it. Belt and braces: strip any
   legacy install card found inside the home view, in every state
   (not installed / installed / prompt available), whenever install
   UI refreshes. Install lives ONLY in the sidebar. */
function removeHomeInstallCards() {
  document.querySelectorAll(
    "#homeView #homeInstallBtn, #homeView #installCard, " +
    "#homeView .install-card, #homeView .home-install, " +
    "#homeView [data-install-card]"
  ).forEach((el) => el.remove());
}
/* Native dialog when the browser offers beforeinstallprompt;
   otherwise Bengali step-by-step instructions (sidebar only). */
let deferredInstall = window.__installPrompt || null;
let relatedAppInstalled = false;
function isInstalledApp() {
  return window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    window.navigator.standalone === true;
}
function refreshInstallButtons() {
  removeHomeInstallCards();
  // ইনস্টল প্রম্পট হাতে থাকা মানেই এখনো ইনস্টল হয়নি — তখন
  // getInstalledRelatedApps-এর পুরনো/ভুল ফল বিশ্বাস করা যাবে না।
  if (deferredInstall || window.__installPrompt) relatedAppInstalled = false;
  const standalone = isInstalledApp();
  ["sidebarInstallBtn"].forEach((id) => {
    const b = $(id); if (!b) return;
    b.classList.remove("hidden"); // installed state shows, never missing
    b.style.display = ""; // sidebar install row is ALWAYS visible
    if (!(standalone || relatedAppInstalled)) {
      const strong0 = b.querySelector("strong, .opt-main");
      if (strong0) strong0.textContent = "অ্যাপ ইনস্টল করো";
      const sub0 = b.querySelector("small, .opt-sub");
      if (sub0) sub0.textContent = "ফোনের হোম স্ক্রিনে AL QurAn অ্যাপ হিসেবে রাখো";
    }
    if (standalone || relatedAppInstalled) {
      const strong = b.querySelector("strong, .opt-main");
      if (strong) strong.textContent = "✓ অ্যাপ ইনস্টল করা আছে";
      const sub = b.querySelector("small, .opt-sub");
      if (sub) sub.textContent = "হোম স্ক্রিনের AL QurAn আইকন থেকে সরাসরি খোলো";
    }
  });
}
async function checkRelatedInstalled() {
  try {
    if (navigator.getInstalledRelatedApps) {
      const apps = await navigator.getInstalledRelatedApps();
      if (apps && apps.length && !deferredInstall && !window.__installPrompt)
        relatedAppInstalled = true;
    }
  } catch (e) { /* not supported */ }
  refreshInstallButtons();
}
function showInstallHelp() {
  const ua = navigator.userAgent || "";
  const isIOS = /iphone|ipad|ipod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const steps = isIOS
    ? `<ol>
        <li>নিচের <strong>Share (শেয়ার)</strong> বাটনে চাপ দাও — বর্গের ভেতর উপরের দিকে তীর চিহ্ন।</li>
        <li>তালিকা থেকে <strong>“Add to Home Screen”</strong> বেছে নাও।</li>
        <li>উপরে ডানে <strong>“Add”</strong> চাপ দাও।</li>
        <li>হোম স্ক্রিনে <strong>AL QurAn</strong> আইকন এসে যাবে।</li>
      </ol>`
    : `<ol>
        <li>Chrome-এর উপরে ডানে <strong>⋮ (তিন ডট)</strong> মেনুতে চাপ দাও।</li>
        <li><strong>“Install app”</strong> অথবা <strong>“Add to Home screen”</strong> বেছে নাও।</li>
        <li><strong>“Install” / “Add”</strong> চাপ দিয়ে নিশ্চিত করো।</li>
        <li>হোম স্ক্রিনে <strong>AL QurAn</strong> আইকন এসে যাবে।</li>
      </ol>`;
  openModal(`<div class="install-help">
    <h2>📲 অ্যাপ ইনস্টল করো</h2>
    <p>তোমার এই ব্রাউজার সরাসরি ইনস্টলের বাটন দিচ্ছে না, তাই হাতে ইনস্টল করতে হবে:</p>
    ${steps}
    <p class="install-note">ইনস্টল হয়ে গেলে হোম স্ক্রিনের <strong>AL QurAn</strong> আইকন থেকে অ্যাপ খুলবে, ব্রাউজারের ঠিকানার বার থাকবে না।</p>
    <button id="installHelpCloseBtn" class="primary-btn" type="button">বুঝেছি</button>
  </div>`, { kind: "install-help" });
  const c = $("installHelpCloseBtn"); if (c) c.onclick = closeModal;
}
function showAlreadyInstalled() {
  openModal(`<div class="install-help">
    <h2>✓ অ্যাপ ইনস্টল করা আছে</h2>
    <p>AL QurAn তোমার ফোনে আগে থেকেই ইনস্টল করা আছে। হোম স্ক্রিনের <strong>AL QurAn</strong> আইকনে চাপ দিলেই অ্যাপ খুলবে।</p>
    <button id="installHelpCloseBtn" class="primary-btn" type="button">বুঝেছি</button>
  </div>`, { kind: "install-help" });
  const c = $("installHelpCloseBtn"); if (c) c.onclick = closeModal;
}
function waitForInstallPrompt(ms) {
  if (deferredInstall || window.__installPrompt) return Promise.resolve(true);
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), ms);
    window.addEventListener("installpromptready", () => { clearTimeout(t); resolve(true); }, { once: true });
  });
}
async function handleInstallClick() {
  if (isInstalledApp()) { refreshInstallButtons(); showAlreadyInstalled(); return; }
  if (relatedAppInstalled) { showAlreadyInstalled(); return; }
  if (!deferredInstall && window.__installPrompt) deferredInstall = window.__installPrompt;
  if (!deferredInstall) {
    // Chrome may fire beforeinstallprompt a moment after load — wait briefly
    // so the DIRECT install dialog appears instead of instructions.
    await waitForInstallPrompt(3000);
    if (!deferredInstall && window.__installPrompt) deferredInstall = window.__installPrompt;
  }
  if (deferredInstall) {
    const promptEvent = deferredInstall;
    deferredInstall = null; window.__installPrompt = null;
    try {
      promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice && choice.outcome === "accepted") { relatedAppInstalled = true; refreshInstallButtons(); }
    } catch (e) { showInstallHelp(); }
    return;
  }
  await checkRelatedInstalled();
  if (relatedAppInstalled) { showAlreadyInstalled(); return; }
  showInstallHelp();
}
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstall = e;
  refreshInstallButtons();
});
window.addEventListener("installpromptready", () => {
  if (window.__installPrompt) deferredInstall = window.__installPrompt;
  refreshInstallButtons();
});
window.addEventListener("appinstalled", () => {
  deferredInstall = null; relatedAppInstalled = true;
  refreshInstallButtons();
});
["sidebarInstallBtn"].forEach((id) => {
  const b = $(id); if (b) b.addEventListener("click", handleInstallClick);
});
refreshInstallButtons();
checkRelatedInstalled();

/* Live-update checking (poll + banner with changelog) lives in
   initLiveUpdate() above — no more silent reloads. */

/* Register the service worker only after the app has opened and the
   browser is idle (v3.52.41). Registering in <head> made the worker
   precache ~94 shell files in parallel with the page's own 87 scripts
   on a first visit — the same ~4 MB downloaded twice at once, so on a
   slow phone connection the splash ("অনুগ্রহ করে একটু অপেক্ষা করুন…")
   could sit there for minutes. The app itself opens first now; the
   offline cache fills in quietly afterwards. */
if ("serviceWorker" in navigator) {
  const registerSW = () => {
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((reg) => {
      reg.update();
      reg.addEventListener("updatefound", () => setTimeout(checkForUpdate, 800));
    }).catch(() => {});
  };
  const whenIdle = () => {
    if (window.requestIdleCallback) requestIdleCallback(registerSW, { timeout: 8000 });
    else setTimeout(registerSW, 3000);
  };
  if (document.readyState === "complete") whenIdle();
  else window.addEventListener("load", whenIdle, { once: true });
}

init();
