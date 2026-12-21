"use strict";
/* আক্ষরিক কোরআন — ayah bookmarks + folders + data export/import (v3.11.0).
   Loaded BEFORE app.js (like progress-update.js); app.js globals
   ($, bnNum, esc, surahs, openSurah, currentData, fonts, lastRead,
   readAyahs, showToast, openModal, closeModal...) resolve at runtime.
   Bookmarks live in localStorage "aq-bookmarks":
   [{surah, ayah, ts, ar, bn, folderId}] — ar/bn are short snippets
   captured when the bookmark was added, so the list works offline.
   Folders live in "aq-bookmark-folders": [{id, name, ts}].
   folderId null = সাধারণ (uncategorized). v3.9 data without folderId
   migrates to null without loss. */
let bookmarks = [];
let bookmarkFolders = [];
try {
  const rawF = JSON.parse(localStorage.getItem("aq-bookmark-folders") || "[]");
  if (Array.isArray(rawF)) bookmarkFolders = rawF.filter(validFolder)
    .map((f) => ({ id: String(f.id), name: cleanFolderName(f.name),
                   ts: Number.isFinite(f.ts) ? f.ts : 0 }))
    .filter((f) => f.name);
} catch (e) { bookmarkFolders = []; }
try {
  const raw = JSON.parse(localStorage.getItem("aq-bookmarks") || "[]");
  if (Array.isArray(raw)) bookmarks = raw.filter(validBookmark).map((b) => ({
    ...b,
    folderId: (typeof b.folderId === "string" &&
      bookmarkFolders.some((f) => f.id === b.folderId)) ? b.folderId : null,
  }));
} catch (e) { bookmarks = []; }
let bookmarkSort = "recent"; // "recent" | "surah"
let bookmarkFilter = "all"; // "all" | "none" | folderId

function validFolder(f) {
  return f && (typeof f.id === "string" || Number.isFinite(f.id)) &&
    typeof f.name === "string" && cleanFolderName(f.name).length > 0;
}
function cleanFolderName(name) {
  return String(name == null ? "" : name).trim().replace(/\s+/g, " ").slice(0, 40);
}
function folderById(id) {
  return bookmarkFolders.find((f) => f.id === id) || null;
}
function folderName(id) {
  const f = folderById(id);
  return f ? f.name : "সাধারণ";
}
function saveFolders() {
  try { localStorage.setItem("aq-bookmark-folders", JSON.stringify(bookmarkFolders)); } catch (e) {}
}
function newFolderId() {
  return "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
/* Returns {folder} or {error} — duplicate names (any case) are refused. */
function createFolder(name) {
  const clean = cleanFolderName(name);
  if (!clean) return { error: "ফোল্ডারের নাম লেখো।" };
  if (bookmarkFolders.some((f) => f.name.toLowerCase() === clean.toLowerCase()))
    return { error: `“${clean}” নামে ফোল্ডার আগেই আছে।` };
  const folder = { id: newFolderId(), name: clean, ts: Date.now() };
  bookmarkFolders.push(folder);
  saveFolders();
  return { folder };
}
function renameFolder(id, name) {
  const f = folderById(id);
  if (!f) return { error: "ফোল্ডারটা পাওয়া যায়নি।" };
  const clean = cleanFolderName(name);
  if (!clean) return { error: "ফোল্ডারের নাম লেখো।" };
  if (bookmarkFolders.some((x) => x.id !== id &&
      x.name.toLowerCase() === clean.toLowerCase()))
    return { error: `“${clean}” নামে ফোল্ডার আগেই আছে।` };
  f.name = clean;
  saveFolders();
  return { folder: f };
}
/* Deleting a folder never deletes bookmarks: they become সাধারণ. */
function deleteFolder(id) {
  const f = folderById(id);
  if (!f) return null;
  let moved = 0;
  for (const b of bookmarks) if (b.folderId === id) { b.folderId = null; moved++; }
  bookmarkFolders = bookmarkFolders.filter((x) => x.id !== id);
  if (bookmarkFilter === id) bookmarkFilter = "all";
  saveFolders(); saveBookmarks();
  return { folder: f, moved };
}
function setBookmarkFolder(surah, ayah, folderId) {
  const b = bookmarks.find((x) => x.surah === surah && x.ayah === ayah);
  if (!b) return false;
  b.folderId = (folderId && folderById(folderId)) ? folderId : null;
  saveBookmarks();
  return true;
}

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
function captureBookmark(surah, ayah, folderId) {
  const d = (typeof renderedSurah !== "undefined" && renderedSurah === surah &&
    typeof currentData !== "undefined" && currentData[ayah]) || null;
  const lit = (window.LITERAL || {})[`${surah}:${ayah}`];
  bookmarks.push({
    surah, ayah, ts: Date.now(), folderId: folderId || null,
    ar: d ? (d.fields.arabic || "").slice(0, 160) : "",
    bn: d ? (d.fields.bn || "").slice(0, 220) : (lit ? lit.literal.slice(0, 220) : ""),
  });
  saveBookmarks();
  refreshBookmarkButtons();
  renderBookmarksHome();
  showToast(`✓ বুকমার্ক করা হয়েছে (${folderName(folderId)}): সূরা ${bmSurahName(surah)} · আয়াত ${bnNum(ayah)}`);
}
function toggleBookmark(surah, ayah) {
  const i = bookmarks.findIndex((b) => b.surah === surah && b.ayah === ayah);
  if (i >= 0) {
    bookmarks.splice(i, 1);
    saveBookmarks();
    showToast(`বুকমার্ক সরানো হয়েছে: সূরা ${bmSurahName(surah)} · আয়াত ${bnNum(ayah)}`);
    refreshBookmarkButtons();
    renderBookmarksHome();
  } else {
    openFolderPicker(surah, ayah, null, (folderId) => captureBookmark(surah, ayah, folderId));
  }
}
/* Folder chooser used when adding a bookmark and when moving one.
   onPick(folderId|null) runs after the modal closes. */
function openFolderPicker(surah, ayah, currentFolderId, onPick) {
  const rows = [
    `<button class="folder-pick${!currentFolderId ? " on" : ""}" data-pick-folder="">` +
      `<span>সাধারণ (কোনো ফোল্ডার নয়)</span></button>`,
    ...bookmarkFolders.map((f) =>
      `<button class="folder-pick${currentFolderId === f.id ? " on" : ""}" data-pick-folder="${esc(f.id)}">` +
      `<span>${esc(f.name)}</span><span class="folder-count">${bnNum(bookmarks.filter((b) => b.folderId === f.id).length)}টি</span></button>`),
  ].join("");
  openModal(`
    <h3>কোন ফোল্ডারে রাখবে?</h3>
    <p class="modal-sub">সূরা ${esc(bmSurahName(surah))} · আয়াত ${bnNum(ayah)} — ইচ্ছামতো ফোল্ডার বেছে নাও, যেমন দোয়া, প্রিয় আয়াত, মুখস্থ করার জন্য।</p>
    <div class="folder-pick-list">${rows}</div>
    <div class="folder-new-row">
      <input id="newFolderInput" type="text" maxlength="40" placeholder="নতুন ফোল্ডারের নাম লেখো" aria-label="নতুন ফোল্ডারের নাম">
      <button id="newFolderBtn" class="primary-btn" type="button">নতুন ফোল্ডার তৈরি করে রাখো</button>
    </div>
    <div class="modal-actions"><button id="folderPickCancel" class="act-btn" type="button">বাতিল</button></div>`,
    { kind: "folder-pick", ayah });
  document.querySelectorAll("[data-pick-folder]").forEach((el) =>
    el.addEventListener("click", () => {
      const id = el.dataset.pickFolder || null;
      closeModal();
      onPick(id);
    }));
  $("folderPickCancel").onclick = closeModal;
  const create = () => {
    const r = createFolder($("newFolderInput").value);
    if (r.error) { showToast(r.error); return; }
    closeModal();
    onPick(r.folder.id);
  };
  $("newFolderBtn").onclick = create;
  $("newFolderInput").addEventListener("keydown", (e) => { if (e.key === "Enter") create(); });
}
function openCreateFolder() {
  openModal(`
    <h3>নতুন ফোল্ডার</h3>
    <p class="modal-sub">ইচ্ছামতো নাম দাও — যেমন দোয়া, প্রিয় আয়াত, মুখস্থ করার জন্য।</p>
    <div class="folder-new-row">
      <input id="createFolderInput" type="text" maxlength="40" placeholder="ফোল্ডারের নাম লেখো" aria-label="ফোল্ডারের নাম">
      <button id="createFolderBtn" class="primary-btn" type="button">ফোল্ডার তৈরি করো</button>
    </div>
    <div class="modal-actions"><button id="createFolderCancel" class="act-btn" type="button">বাতিল</button></div>`,
    { kind: "folder-create" });
  const create = () => {
    const r = createFolder($("createFolderInput").value);
    if (r.error) { showToast(r.error); return; }
    bookmarkFilter = r.folder.id;
    closeModal();
    renderBookmarksHome();
    showToast(`✓ ফোল্ডার তৈরি হয়েছে: ${r.folder.name}`);
  };
  $("createFolderBtn").onclick = create;
  $("createFolderCancel").onclick = closeModal;
  $("createFolderInput").addEventListener("keydown", (e) => { if (e.key === "Enter") create(); });
  setTimeout(() => { const i = $("createFolderInput"); if (i) i.focus(); }, 60);
}
function openRenameFolder(id) {
  const f = folderById(id);
  if (!f) return;
  openModal(`
    <h3>ফোল্ডারের নাম বদলাও</h3>
    <div class="folder-new-row">
      <input id="renameFolderInput" type="text" maxlength="40" value="${esc(f.name)}" aria-label="ফোল্ডারের নতুন নাম">
      <button id="renameFolderBtn" class="primary-btn" type="button">নাম বদলাও</button>
    </div>
    <div class="modal-actions"><button id="renameFolderCancel" class="act-btn" type="button">বাতিল</button></div>`,
    { kind: "folder-rename" });
  const save = () => {
    const r = renameFolder(id, $("renameFolderInput").value);
    if (r.error) { showToast(r.error); return; }
    closeModal();
    renderBookmarksHome();
    showToast(`✓ ফোল্ডারের নাম এখন: ${r.folder.name}`);
  };
  $("renameFolderBtn").onclick = save;
  $("renameFolderCancel").onclick = closeModal;
  $("renameFolderInput").addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
}
function openDeleteFolder(id) {
  const f = folderById(id);
  if (!f) return;
  const n = bookmarks.filter((b) => b.folderId === id).length;
  openModal(`
    <h3>ফোল্ডার মুছে ফেলবে?</h3>
    <p class="modal-sub">“${esc(f.name)}” ফোল্ডারটা মুছে যাবে। ভেতরের ${bnNum(n)}টি বুকমার্ক মুছবে না — সেগুলো <strong>সাধারণ</strong>-এ চলে যাবে।</p>
    <div class="modal-actions">
      <button id="deleteFolderBtn" class="primary-btn" type="button">হ্যাঁ, ফোল্ডার মুছো</button>
      <button id="deleteFolderCancel" class="act-btn" type="button">বাতিল</button>
    </div>`, { kind: "folder-delete" });
  $("deleteFolderBtn").onclick = () => {
    const r = deleteFolder(id);
    closeModal();
    renderBookmarksHome();
    if (r) showToast(`ফোল্ডার মোছা হয়েছে: ${r.folder.name}। ${bnNum(r.moved)}টি বুকমার্ক সাধারণ-এ গেছে।`);
  };
  $("deleteFolderCancel").onclick = closeModal;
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
function filteredBookmarks() {
  if (bookmarkFilter === "all") return [...bookmarks];
  if (bookmarkFilter === "none") return bookmarks.filter((b) => !b.folderId);
  if (!folderById(bookmarkFilter)) { bookmarkFilter = "all"; return [...bookmarks]; }
  return bookmarks.filter((b) => b.folderId === bookmarkFilter);
}
function sortedBookmarks() {
  const arr = filteredBookmarks();
  if (bookmarkSort === "surah")
    arr.sort((a, b) => a.surah - b.surah || a.ayah - b.ayah);
  else
    arr.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return arr;
}
function renderFolderChips() {
  const bar = $("bookmarkFolders");
  if (!bar) return;
  const count = (id) => id === "all" ? bookmarks.length
    : id === "none" ? bookmarks.filter((b) => !b.folderId).length
    : bookmarks.filter((b) => b.folderId === id).length;
  const chip = (id, label) =>
    `<button class="folder-chip${bookmarkFilter === id ? " on" : ""}" data-folder-filter="${esc(id)}" aria-pressed="${bookmarkFilter === id}">${esc(label)} <span class="folder-count">${bnNum(count(id))}</span></button>`;
  let html = chip("all", "সব") + chip("none", "সাধারণ") +
    bookmarkFolders.map((f) => chip(f.id, f.name)).join("");
  const sel = folderById(bookmarkFilter);
  if (sel) html += `<span class="folder-manage">
      <button class="act-btn folder-manage-btn" data-folder-rename="${esc(sel.id)}" type="button">নাম বদলাও</button>
      <button class="act-btn folder-manage-btn" data-folder-delete="${esc(sel.id)}" type="button">ফোল্ডার মুছো</button>
    </span>`;
  bar.innerHTML = html;
  bar.querySelectorAll("[data-folder-filter]").forEach((el) =>
    el.addEventListener("click", () => {
      bookmarkFilter = el.dataset.folderFilter;
      renderBookmarksHome();
    }));
  bar.querySelectorAll("[data-folder-rename]").forEach((el) =>
    el.addEventListener("click", () => openRenameFolder(el.dataset.folderRename)));
  bar.querySelectorAll("[data-folder-delete]").forEach((el) =>
    el.addEventListener("click", () => openDeleteFolder(el.dataset.folderDelete)));
}
function renderBookmarksHome() {
  const btn = $("bookmarkListBtn"), box = $("bookmarkList");
  if (!btn || !box) return;
  btn.innerHTML = `<span class="opt-icon" aria-hidden="true">${BM_ICON}</span><span class="opt-main">আমার বুকমার্ক</span><span class="opt-sub">${bnNum(bookmarks.length)}টি বুকমার্ক · ফোল্ডারসহ</span>`;
  const sortBtn = $("bookmarkSortBtn");
  if (sortBtn) sortBtn.textContent = bookmarkSort === "recent"
    ? "সাজানো: সাম্প্রতিক আগে" : "সাজানো: সূরা অনুযায়ী";
  renderFolderChips();
  const list = sortedBookmarks();
  if (!list.length) {
    box.innerHTML = bookmarks.length
      ? `<p class="search-count bm-empty">এই ফোল্ডারে এখনো কোনো বুকমার্ক নেই। আয়াত বুকমার্ক করার সময় এই ফোল্ডার বেছে নিলে, বা তালিকা থেকে “ফোল্ডার” বোতামে সরালে, এখানে আসবে।</p>`
      : `<p class="search-count bm-empty">এখনো কোনো বুকমার্ক নেই। যেকোনো আয়াতের “বুকমার্ক” বোতামে চাপ দিলে ফোল্ডার বেছে রাখা যাবে — যেমন দোয়া, প্রিয় আয়াত, মুখস্থ করার জন্য। পরে চাপ দিলেই সরাসরি ওই আয়াতে যাওয়া যাবে।</p>`;
    return;
  }
  box.innerHTML = list.map((b) => {
    const lit = (window.LITERAL || {})[`${b.surah}:${b.ayah}`];
    const bn = b.bn || (lit ? lit.literal : "");
    return `<div class="bm-item">
      <button class="search-hit bm-hit" data-bm-go="${b.surah}:${b.ayah}">
        <span class="ayah-ref">সূরা ${esc(bmSurahName(b.surah))} · আয়াত ${bnNum(b.ayah)} <span class="bm-ref">(${bnNum(b.surah)}:${bnNum(b.ayah)})</span> <span class="bm-folder-tag">${esc(folderName(b.folderId))}</span></span>
        ${b.ar ? `<span class="hit-ar" lang="ar" dir="rtl">${esc(b.ar)}</span>` : ""}
        ${bn ? `<span class="hit-snippet">${esc(bn)}</span>` : ""}
        ${b.ts ? `<span class="bm-date">বুকমার্ক করা: ${esc(bmDate(b.ts))}</span>` : ""}
      </button>
      <button class="bm-move" data-bm-move="${b.surah}:${b.ayah}" type="button"
        aria-label="সূরা ${esc(bmSurahName(b.surah))} আয়াত ${bnNum(b.ayah)} অন্য ফোল্ডারে সরাও" title="ফোল্ডার বদলাও">ফোল্ডার</button>
      <button class="bm-remove" data-bm-remove="${b.surah}:${b.ayah}"
        aria-label="সূরা ${esc(bmSurahName(b.surah))} আয়াত ${bnNum(b.ayah)}-এর বুকমার্ক সরাও" title="বুকমার্ক সরাও">✕</button>
    </div>`;
  }).join("");
  box.querySelectorAll("[data-bm-go]").forEach((el) =>
    el.addEventListener("click", () => {
      const [sn, an] = el.dataset.bmGo.split(":").map(Number);
      if (typeof closeSidebarForNav === "function") closeSidebarForNav();
      openSurah(sn, an, { flash: true });
    }));
  box.querySelectorAll("[data-bm-remove]").forEach((el) =>
    el.addEventListener("click", () => {
      const [sn, an] = el.dataset.bmRemove.split(":").map(Number);
      toggleBookmark(sn, an);
    }));
  box.querySelectorAll("[data-bm-move]").forEach((el) =>
    el.addEventListener("click", () => {
      const [sn, an] = el.dataset.bmMove.split(":").map(Number);
      const cur = bookmarks.find((b) => b.surah === sn && b.ayah === an);
      openFolderPicker(sn, an, cur ? cur.folderId : null, (folderId) => {
        if (setBookmarkFolder(sn, an, folderId)) {
          renderBookmarksHome();
          showToast(`✓ ফোল্ডার বদল হয়েছে: ${folderName(folderId)}`);
        }
      });
    }));
}

/* ---------- Data export / import ---------- */
function collectExportData() {
  let audioMode = "both";
  try { audioMode = localStorage.getItem("aq-audio-mode") || "both"; } catch (e) {}
  return {
    app: "akkhorik-quran",
    type: "akkhorik-quran-data",
    formatVersion: 2,
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    bookmarkFolders: bookmarkFolders.map((f) => ({ ...f })),
    bookmarks: bookmarks.map((b) => ({ ...b, folderId: b.folderId || null })),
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
    showToast(`✓ ডাটা এক্সপোর্ট হয়েছে: বুকমার্ক ${bnNum(data.bookmarks.length)}টি, ফোল্ডার ${bnNum(data.bookmarkFolders.length)}টি। ফাইলটা যত্নে রাখো।`);
  };
  // On phones the share sheet (Drive/WhatsApp) is often easier than a
  // download folder; offer it when the browser supports file sharing.
  if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
    openModal(`
      <h3>ডাটা এক্সপোর্ট</h3>
      <p class="modal-sub">বুকমার্ক ${bnNum(data.bookmarks.length)}টি, ফোল্ডার ${bnNum(data.bookmarkFolders.length)}টি, পড়ার অগ্রগতি ও সর্বশেষ পড়া জায়গাসহ পুরো ডাটা একটা ফাইলে যাবে। ফোন বদলালে বা অ্যাপ আবার ইনস্টল করলে এই ফাইল ইমপোর্ট করলেই সব ফিরে আসবে।</p>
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
  const folders = [];
  const folderIds = new Set();
  if (Array.isArray(data.bookmarkFolders)) {
    for (const f of data.bookmarkFolders) {
      if (!validFolder(f)) continue;
      const id = String(f.id), name = cleanFolderName(f.name);
      if (folderIds.has(id) ||
          folders.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue;
      folderIds.add(id);
      folders.push({ id, name, ts: Number.isFinite(f.ts) ? f.ts : 0 });
    }
  }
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
      folderId: (typeof b.folderId === "string" && folderIds.has(b.folderId))
        ? b.folderId : null,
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
  return { bookmarks: bms, bookmarkFolders: folders,
           readingProgress: progress, lastRead: lr, settings,
           appVersion: typeof data.appVersion === "string" ? data.appVersion : "" };
}
function applyImport(incoming, mode) {
  if (mode === "replace") {
    bookmarkFolders = (incoming.bookmarkFolders || []).map((f) => ({ ...f }));
    bookmarks = incoming.bookmarks;
    bookmarkFilter = "all";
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
    // Map imported folders onto existing ones by name (no duplicates);
    // a clashing id with a different name gets a fresh id.
    const idMap = {};
    for (const f of incoming.bookmarkFolders || []) {
      const sameName = bookmarkFolders.find(
        (x) => x.name.toLowerCase() === f.name.toLowerCase());
      if (sameName) { idMap[f.id] = sameName.id; continue; }
      const id = folderById(f.id) ? newFolderId() : f.id;
      bookmarkFolders.push({ id, name: f.name, ts: f.ts || Date.now() });
      idMap[f.id] = id;
    }
    for (const b of incoming.bookmarks) {
      const mapped = { ...b, folderId: b.folderId ? (idMap[b.folderId] || null) : null };
      const existing = bookmarks.find((x) => x.surah === b.surah && x.ayah === b.ayah);
      if (!existing) bookmarks.push(mapped);
      else if (!existing.folderId && mapped.folderId) existing.folderId = mapped.folderId;
    }
    for (const [k, v] of Object.entries(incoming.readingProgress)) {
      const cur = new Set(readAyahs[k] || []);
      v.forEach((a) => cur.add(a));
      readAyahs[k] = [...cur].sort((a, b) => a - b);
    }
    if (!lastRead && incoming.lastRead) lastRead = incoming.lastRead;
  }
  saveFolders();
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
  showToast(`✓ ডাটা ইমপোর্ট হয়েছে: বুকমার্ক ${bnNum(bookmarks.length)}টি, ফোল্ডার ${bnNum(bookmarkFolders.length)}টি, পড়া আয়াত ${bnNum(readTotal)}টি।`);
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
      <p class="modal-sub">ফাইলে আছে: বুকমার্ক ${bnNum(incoming.bookmarks.length)}টি, ফোল্ডার ${bnNum((incoming.bookmarkFolders || []).length)}টি, পড়া আয়াত ${bnNum(readTotal)}টি${incoming.lastRead ? `, সর্বশেষ পড়া সূরা ${esc(bmSurahName(incoming.lastRead.surah))} · আয়াত ${bnNum(incoming.lastRead.ayah)}` : ""}।</p>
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
      const foldersBar = $("bookmarkFolders");
      if (foldersBar) foldersBar.classList.toggle("hidden", !opening);
      if (opening) renderBookmarksHome();
    };
  }
  const sortBtn = $("bookmarkSortBtn");
  if (sortBtn) sortBtn.onclick = () => {
    bookmarkSort = bookmarkSort === "recent" ? "surah" : "recent";
    renderBookmarksHome();
  };
  const newFolder = $("bookmarkNewFolderBtn");
  if (newFolder) newFolder.onclick = openCreateFolder;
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
