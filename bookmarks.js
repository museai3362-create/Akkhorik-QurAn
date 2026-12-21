"use strict";
/* আক্ষরিক কোরআন — ayah bookmarks + data export/import (v3.9.0).
   Loaded BEFORE app.js (like progress-update.js); app.js globals
   ($, bnNum, esc, surahs, openSurah, currentData, fonts, lastRead,
   readAyahs, showToast, openModal, closeModal...) resolve at runtime.
   Bookmarks live in localStorage "aq-bookmarks":
   [{surah, ayah, ts, ar, bn}] — ar/bn are short snippets captured when
   the bookmark was added, so the list works offline. */
let bookmarks = [];
try {
  const raw = JSON.parse(localStorage.getItem("aq-bookmarks") || "[]");
  if (Array.isArray(raw)) bookmarks = raw.filter(validBookmark);
} catch (e) { bookmarks = []; }
let bookmarkSort = "recent"; // "recent" | "surah"

function validBookmark(b) {
  return b && Number.isInteger(b.surah) && b.surah >= 1 && b.surah <= 114 &&
    Number.isInteger(b.ayah) && b.ayah >= 1 && b.ayah <= 286;
}
function saveBookmarks() {
  try { localStorage.setItem("aq-bookmarks", JSON.stringify(bookmarks)); } catch (e) {}
}
function isBookmarked(surah, ayah) {
  return bookmarks.some((b) => b.surah === surah && b.ayah === ayah);
}
const BM_ICON = '<svg class="bm-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.2L5 21V4a1 1 0 0 1 1-1z"/></svg>';
function bookmarkBtnHtml(surah, ayah) {
  const on = isBookmarked(surah, ayah);
  return `<button class="act-btn bookmark-btn${on ? " on" : ""}" data-bookmark="${ayah}" ` +
    `aria-pressed="${on}" title="বুকমার্ক" aria-label="আয়াত ${bnNum(ayah)} বুকমার্ক ${on ? "সরাও" : "করো"}">` +
    `${BM_ICON}<span>${on ? "বুকমার্ক করা" : "বুকমার্ক"}</span></button>`;
}
function refreshBookmarkButtons() {
  document.querySelectorAll("[data-bookmark]").forEach((b) => {
    const ayah = Number(b.dataset.bookmark);
    const on = renderedSurah && isBookmarked(renderedSurah, ayah);
    b.classList.toggle("on", !!on);
    b.setAttribute("aria-pressed", String(!!on));
    b.setAttribute("aria-label", `আয়াত ${bnNum(ayah)} বুকমার্ক ${on ? "সরাও" : "করো"}`);
    const label = b.querySelector("span");
    if (label) label.textContent = on ? "বুকমার্ক করা" : "বুকমার্ক";
  });
}
function toggleBookmark(surah, ayah) {
  const i = bookmarks.findIndex((b) => b.surah === surah && b.ayah === ayah);
  if (i >= 0) {
    bookmarks.splice(i, 1);
    saveBookmarks();
    showToast(`বুকমার্ক সরানো হয়েছে: সূরা ${bmSurahName(surah)} · আয়াত ${bnNum(ayah)}`);
  } else {
    const d = (renderedSurah === surah && currentData[ayah]) || null;
    const lit = (window.LITERAL || {})[`${surah}:${ayah}`];
    bookmarks.push({
      surah, ayah, ts: Date.now(),
      ar: d ? (d.fields.arabic || "").slice(0, 160) : "",
      bn: d ? (d.fields.bn || "").slice(0, 220) : (lit ? lit.literal.slice(0, 220) : ""),
    });
    saveBookmarks();
    showToast(`✓ বুকমার্ক করা হয়েছে: সূরা ${bmSurahName(surah)} · আয়াত ${bnNum(ayah)}`);
  }
  refreshBookmarkButtons();
  renderBookmarksHome();
}
function bmSurahName(n) {
  const s = (typeof surahs !== "undefined" ? surahs : []).find((x) => x.n === n);
  return s ? s.bn : bnNum(n);
}
function bmDate(ts) {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleDateString("bn-BD",
      { day: "numeric", month: "long", year: "numeric" });
  } catch (e) { return ""; }
}
function sortedBookmarks() {
  const arr = [...bookmarks];
  if (bookmarkSort === "surah")
    arr.sort((a, b) => a.surah - b.surah || a.ayah - b.ayah);
  else
    arr.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return arr;
}
function renderBookmarksHome() {
  const btn = $("bookmarkListBtn"), box = $("bookmarkList");
  if (!btn || !box) return;
  btn.innerHTML = `${BM_ICON}<span>আমার বুকমার্ক (${bnNum(bookmarks.length)}টি)</span>`;
  const sortBtn = $("bookmarkSortBtn");
  if (sortBtn) sortBtn.textContent = bookmarkSort === "recent"
    ? "সাজানো: সাম্প্রতিক আগে" : "সাজানো: সূরা অনুযায়ী";
  if (!bookmarks.length) {
    box.innerHTML = `<p class="search-count bm-empty">এখনো কোনো বুকমার্ক নেই। যেকোনো আয়াতের “বুকমার্ক” বোতামে চাপ দিলে আয়াতটা এখানে জমা হবে, পরে চাপ দিলেই সরাসরি ওই আয়াতে যাওয়া যাবে।</p>`;
    return;
  }
  box.innerHTML = sortedBookmarks().map((b) => {
    const lit = (window.LITERAL || {})[`${b.surah}:${b.ayah}`];
    const bn = b.bn || (lit ? lit.literal : "");
    return `<div class="bm-item">
      <button class="search-hit bm-hit" data-bm-go="${b.surah}:${b.ayah}">
        <span class="ayah-ref">সূরা ${esc(bmSurahName(b.surah))} · আয়াত ${bnNum(b.ayah)} <span class="bm-ref">(${bnNum(b.surah)}:${bnNum(b.ayah)})</span></span>
        ${b.ar ? `<span class="hit-ar" lang="ar" dir="rtl">${esc(b.ar)}</span>` : ""}
        ${bn ? `<span class="hit-snippet">${esc(bn)}</span>` : ""}
        ${b.ts ? `<span class="bm-date">বুকমার্ক করা: ${esc(bmDate(b.ts))}</span>` : ""}
      </button>
      <button class="bm-remove" data-bm-remove="${b.surah}:${b.ayah}"
        aria-label="সূরা ${esc(bmSurahName(b.surah))} আয়াত ${bnNum(b.ayah)}-এর বুকমার্ক সরাও" title="বুকমার্ক সরাও">✕</button>
    </div>`;
  }).join("");
  box.querySelectorAll("[data-bm-go]").forEach((el) =>
    el.addEventListener("click", () => {
      const [sn, an] = el.dataset.bmGo.split(":").map(Number);
      openSurah(sn, an, { flash: true });
    }));
  box.querySelectorAll("[data-bm-remove]").forEach((el) =>
    el.addEventListener("click", () => {
      const [sn, an] = el.dataset.bmRemove.split(":").map(Number);
      toggleBookmark(sn, an);
    }));
}

/* ---------- Data export / import ---------- */
function collectExportData() {
  let audioMode = "both";
  try { audioMode = localStorage.getItem("aq-audio-mode") || "both"; } catch (e) {}
  return {
    app: "akkhorik-quran",
    type: "akkhorik-quran-data",
    formatVersion: 1,
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    bookmarks: bookmarks.map((b) => ({ ...b })),
    readingProgress: JSON.parse(JSON.stringify(readAyahs || {})),
    lastRead: lastRead ? { ...lastRead } : null,
    settings: { fonts: { ...fonts }, audioMode },
  };
}
function exportData() {
  const data = collectExportData();
  const day = new Date().toISOString().slice(0, 10);
  const name = `akkhorik-quran-data-${day}.json`;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const file = typeof File !== "undefined" ? new File([blob], name, { type: "application/json" }) : null;
  const download = () => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast(`✓ ডাটা এক্সপোর্ট হয়েছে: বুকমার্ক ${bnNum(data.bookmarks.length)}টি। ফাইলটা যত্নে রাখো।`);
  };
  // On phones the share sheet (Drive/WhatsApp) is often easier than a
  // download folder; offer it when the browser supports file sharing.
  if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
    openModal(`
      <h3>ডাটা এক্সপোর্ট</h3>
      <p class="modal-sub">বুকমার্ক ${bnNum(data.bookmarks.length)}টি, পড়ার অগ্রগতি ও সর্বশেষ পড়া জায়গাসহ পুরো ডাটা একটা ফাইলে যাবে। ফোন বদলালে বা অ্যাপ আবার ইনস্টল করলে এই ফাইল ইমপোর্ট করলেই সব ফিরে আসবে।</p>
      <div class="modal-actions">
        <button id="exportShareBtn" class="primary-btn">শেয়ার করে রাখো</button>
        <button id="exportDownloadBtn" class="act-btn">ডাউনলোড করো</button>
      </div>`, { kind: "export" });
    $("exportDownloadBtn").onclick = () => { closeModal(); download(); };
    $("exportShareBtn").onclick = async () => {
      try {
        await navigator.share({ files: [file], title: "আক্ষরিক কোরআন — আমার ডাটা" });
        closeModal();
        showToast("✓ ডাটা শেয়ার হয়েছে। ফাইলটা যত্নে রাখো।");
      } catch (e) { /* user cancelled the share sheet */ }
    };
  } else {
    download();
  }
}
function validateImport(data) {
  if (!data || typeof data !== "object") return null;
  if (data.type !== "akkhorik-quran-data" && data.app !== "akkhorik-quran") return null;
  if (!Array.isArray(data.bookmarks)) return null;
  const maxAyah = (n) => {
    const s = (typeof surahs !== "undefined" ? surahs : []).find((x) => x.n === n);
    return s ? s.ayahs : 286;
  };
  const seen = new Set();
  const bms = [];
  for (const b of data.bookmarks) {
    if (!validBookmark(b) || b.ayah > maxAyah(b.surah)) continue;
    const key = `${b.surah}:${b.ayah}`;
    if (seen.has(key)) continue;
    seen.add(key);
    bms.push({
      surah: b.surah, ayah: b.ayah,
      ts: Number.isFinite(b.ts) ? b.ts : Date.now(),
      ar: typeof b.ar === "string" ? b.ar.slice(0, 160) : "",
      bn: typeof b.bn === "string" ? b.bn.slice(0, 220) : "",
    });
  }
  const progress = {};
  if (data.readingProgress && typeof data.readingProgress === "object") {
    for (const [k, v] of Object.entries(data.readingProgress)) {
      const n = Number(k);
      if (!Number.isInteger(n) || n < 1 || n > 114 || !Array.isArray(v)) continue;
      const ayahs = [...new Set(v.filter((a) =>
        Number.isInteger(a) && a >= 1 && a <= maxAyah(n)))].sort((a, b) => a - b);
      if (ayahs.length) progress[String(n)] = ayahs;
    }
  }
  let lr = null;
  if (data.lastRead && validBookmark(data.lastRead) &&
      data.lastRead.ayah <= maxAyah(data.lastRead.surah))
    lr = { surah: data.lastRead.surah, ayah: data.lastRead.ayah };
  let settings = null;
  if (data.settings && typeof data.settings === "object") {
    const f = data.settings.fonts || {};
    settings = {
      fonts: {
        ar: Math.min(52, Math.max(12, Number(f.ar) || 32)),
        bn: Math.min(52, Math.max(12, Number(f.bn) || 17)),
      },
      audioMode: ["ar", "bn", "both"].includes(data.settings.audioMode)
        ? data.settings.audioMode : "both",
    };
  }
  return { bookmarks: bms, readingProgress: progress, lastRead: lr, settings,
           appVersion: typeof data.appVersion === "string" ? data.appVersion : "" };
}
function applyImport(incoming, mode) {
  if (mode === "replace") {
    bookmarks = incoming.bookmarks;
    for (const k of Object.keys(readAyahs)) delete readAyahs[k];
    Object.assign(readAyahs, incoming.readingProgress);
    lastRead = incoming.lastRead;
    if (incoming.settings) {
      fonts = { ...incoming.settings.fonts };
      applyFonts();
      try { localStorage.setItem("aq-audio-mode", incoming.settings.audioMode); } catch (e) {}
      if (typeof player !== "undefined") { player.mode = incoming.settings.audioMode; updatePlayerUi(); }
    }
  } else { // merge: keep everything current, add what is missing
    for (const b of incoming.bookmarks)
      if (!isBookmarked(b.surah, b.ayah)) bookmarks.push(b);
    for (const [k, v] of Object.entries(incoming.readingProgress)) {
      const cur = new Set(readAyahs[k] || []);
      v.forEach((a) => cur.add(a));
      readAyahs[k] = [...cur].sort((a, b) => a - b);
    }
    if (!lastRead && incoming.lastRead) lastRead = incoming.lastRead;
  }
  saveBookmarks();
  saveRead();
  try {
    if (lastRead) localStorage.setItem("aq-last", JSON.stringify(lastRead));
    else localStorage.removeItem("aq-last");
  } catch (e) {}
  renderBookmarksHome();
  refreshBookmarkButtons();
  renderContinue();
  renderList($("searchInput") ? $("searchInput").value : "");
  if (renderedSurah) updateReaderReadProgress(renderedSurah);
  const readTotal = Object.values(readAyahs).reduce((t, v) => t + v.length, 0);
  showToast(`✓ ডাটা ইমপোর্ট হয়েছে: বুকমার্ক ${bnNum(bookmarks.length)}টি, পড়া আয়াত ${bnNum(readTotal)}টি।`);
}
function importDataFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onerror = () => showToast("ফাইলটা পড়া যায়নি। আবার চেষ্টা করো।");
  reader.onload = () => {
    let parsed = null;
    try { parsed = JSON.parse(String(reader.result || "")); } catch (e) { parsed = null; }
    const incoming = validateImport(parsed);
    if (!incoming) {
      showToast("এটা আক্ষরিক কোরআনের ডাটা ফাইল নয়। তোমার বর্তমান ডাটা অপরিবর্তিত আছে।");
      return;
    }
    const readTotal = Object.values(incoming.readingProgress)
      .reduce((t, v) => t + v.length, 0);
    openModal(`
      <h3>ডাটা ইমপোর্ট</h3>
      <p class="modal-sub">ফাইলে আছে: বুকমার্ক ${bnNum(incoming.bookmarks.length)}টি, পড়া আয়াত ${bnNum(readTotal)}টি${incoming.lastRead ? `, সর্বশেষ পড়া সূরা ${esc(bmSurahName(incoming.lastRead.surah))} · আয়াত ${bnNum(incoming.lastRead.ayah)}` : ""}।</p>
      <p class="modal-sub"><strong>যোগ করো (Merge)</strong> — বর্তমান ডাটার সঙ্গে ফাইলের ডাটা মিশে যাবে, কিছুই হারাবে না।<br>
      <strong>বদলে দাও (Replace)</strong> — বর্তমান বুকমার্ক ও পড়ার অগ্রগতি মুছে ফাইলের ডাটাই থাকবে।</p>
      <div class="modal-actions">
        <button id="importMergeBtn" class="primary-btn">যোগ করো (Merge)</button>
        <button id="importReplaceBtn" class="act-btn">বদলে দাও (Replace)</button>
      </div>
      <div class="modal-actions">
        <button id="importCancelBtn" class="act-btn">বাতিল</button>
      </div>`, { kind: "import" });
    $("importMergeBtn").onclick = () => { closeModal(); applyImport(incoming, "merge"); };
    $("importReplaceBtn").onclick = () => { closeModal(); applyImport(incoming, "replace"); };
    $("importCancelBtn").onclick = closeModal;
  };
  reader.readAsText(file);
}

function initBookmarks() {
  const btn = $("bookmarkListBtn"), box = $("bookmarkList");
  if (btn && box) {
    btn.onclick = () => {
      const opening = box.classList.contains("hidden");
      box.classList.toggle("hidden", !opening);
      const tools = $("bookmarkTools");
      if (tools) tools.classList.toggle("hidden", !opening);
      if (opening) renderBookmarksHome();
    };
  }
  const sortBtn = $("bookmarkSortBtn");
  if (sortBtn) sortBtn.onclick = () => {
    bookmarkSort = bookmarkSort === "recent" ? "surah" : "recent";
    renderBookmarksHome();
  };
  const exp = $("dataExportBtn");
  if (exp) exp.onclick = exportData;
  const imp = $("dataImportBtn"), fileInput = $("dataImportFile");
  if (imp && fileInput) {
    imp.onclick = () => fileInput.click();
    fileInput.addEventListener("change", () => {
      importDataFile(fileInput.files && fileInput.files[0]);
      fileInput.value = "";
    });
  }
  renderBookmarksHome();
}
