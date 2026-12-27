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
/* Deletion tombstones (v3.52.24): an explicit delete/reset must stay
   deleted after cloud merge — without these, another device's copy
   would resurrect it. {bookmarks: {"surah:ayah": ts}, folders:{id:ts}} */
let deletedData = { bookmarks: {}, folders: {} };
try {
  const rawD = JSON.parse(localStorage.getItem("aq-bookmark-deleted") || "null");
  if (rawD && typeof rawD === "object")
    deletedData = { bookmarks: cleanTombstones(rawD.bookmarks),
                    folders: cleanTombstones(rawD.folders) };
} catch (e) { deletedData = { bookmarks: {}, folders: {} }; }
function cleanTombstones(obj) {
  const out = {};
  if (obj && typeof obj === "object")
    for (const [k, v] of Object.entries(obj))
      if (Number.isFinite(v) && v > 0) out[String(k)] = v;
  return out;
}
function saveDeleted() {
  try { localStorage.setItem("aq-bookmark-deleted", JSON.stringify(deletedData)); } catch (e) {}
}
try {
  const rawF = JSON.parse(localStorage.getItem("aq-bookmark-folders") || "[]");
  if (Array.isArray(rawF)) bookmarkFolders = rawF.filter(validFolder)
    .map((f) => ({ id: String(f.id), name: cleanFolderName(f.name),
                   ts: Number.isFinite(f.ts) ? f.ts : 0,
                   updatedAt: Number.isFinite(f.updatedAt) ? f.updatedAt
                     : (Number.isFinite(f.ts) ? f.ts : 0),
                   parentId: (typeof f.parentId === "string" && f.parentId !== String(f.id))
                     ? f.parentId : null }))
    .filter((f) => f.name);
  fixFolderParents();
} catch (e) { bookmarkFolders = []; }
try {
  const raw = JSON.parse(localStorage.getItem("aq-bookmarks") || "[]");
  if (Array.isArray(raw)) bookmarks = raw.filter(validBookmark).map((b) => ({
    surah: b.surah, ayah: b.ayah,
    ts: Number.isFinite(b.ts) ? b.ts : 0,
    updatedAt: Number.isFinite(b.updatedAt) ? b.updatedAt
      : (Number.isFinite(b.ts) ? b.ts : 0),
    title: typeof b.title === "string" ? b.title.slice(0, 80) : "",
    ar: typeof b.ar === "string" ? b.ar : "",
    bn: typeof b.bn === "string" ? b.bn : "",
    folderId: (typeof b.folderId === "string" &&
      bookmarkFolders.some((f) => f.id === b.folderId)) ? b.folderId : null,
  }));
} catch (e) { bookmarks = []; }
/* Drop anything a tombstone already deleted (newer re-add survives). */
bookmarks = bookmarks.filter((b) => {
  const t = deletedData.bookmarks[`${b.surah}:${b.ayah}`] || 0;
  return !(t > 0 && t >= (b.ts || 0));
});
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
function folderPath(id) {
  const parts = []; let cur = folderById(id), guard = 0;
  while (cur && guard++ < 50) { parts.unshift(cur.name); cur = folderById(cur.parentId); }
  return parts.join(" / ");
}
function folderDepth(id) {
  let d = 0, cur = folderById(id), guard = 0;
  while (cur && cur.parentId && guard++ < 50) { d++; cur = folderById(cur.parentId); }
  return d;
}
function isDescendantFolder(id, ancestorId) {
  let cur = folderById(id), guard = 0;
  while (cur && guard++ < 50) {
    if (cur.parentId === ancestorId) return true;
    cur = folderById(cur.parentId);
  }
  return false;
}
/* Invalid / cyclic parents fall back to root — data is never dropped. */
function fixFolderParents() {
  for (const f of bookmarkFolders) {
    if (f.parentId && !bookmarkFolders.some((x) => x.id === f.parentId))
      f.parentId = null;
  }
  for (const f of bookmarkFolders) {
    const seen = new Set([f.id]); let cur = f;
    while (cur.parentId) {
      if (seen.has(cur.parentId)) { f.parentId = null; break; }
      seen.add(cur.parentId);
      cur = bookmarkFolders.find((x) => x.id === cur.parentId);
      if (!cur) break;
    }
  }
}
function childFolders(parentId) {
  return bookmarkFolders.filter((f) => (f.parentId || null) === (parentId || null))
    .sort((a, b) => a.name.localeCompare(b.name, "bn"));
}
function saveFolders() {
  try { localStorage.setItem("aq-bookmark-folders", JSON.stringify(bookmarkFolders)); } catch (e) {}
}
function newFolderId() {
  return "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
/* Returns {folder} or {error} — duplicate names (any case) are refused. */
function createFolder(name, parentId) {
  const clean = cleanFolderName(name);
  if (!clean) return { error: "ফোল্ডারের নাম লেখো।" };
  const parent = (parentId && folderById(parentId)) ? parentId : null;
  if (bookmarkFolders.some((f) => (f.parentId || null) === parent &&
      f.name.toLowerCase() === clean.toLowerCase()))
    return { error: `“${clean}” নামে ফোল্ডার এখানে আগেই আছে।` };
  const now = Date.now();
  const folder = { id: newFolderId(), name: clean, ts: now, updatedAt: now, parentId: parent };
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
      (x.parentId || null) === (f.parentId || null) &&
      x.name.toLowerCase() === clean.toLowerCase()))
    return { error: `“${clean}” নামে ফোল্ডার এখানে আগেই আছে।` };
  f.name = clean;
  f.updatedAt = Date.now();
  saveFolders();
  return { folder: f };
}
/* Deleting a folder never deletes bookmarks or subfolders: they move
   up to the deleted folder's parent (file-manager behaviour). The
   folder itself gets a tombstone so cloud merge cannot resurrect it. */
function deleteFolder(id) {
  const f = folderById(id);
  if (!f) return null;
  const parent = f.parentId || null;
  let moved = 0;
  for (const b of bookmarks) if (b.folderId === id) {
    b.folderId = parent; b.updatedAt = Date.now(); moved++;
  }
  for (const x of bookmarkFolders) if (x.parentId === id) {
    x.parentId = parent; x.updatedAt = Date.now();
  }
  bookmarkFolders = bookmarkFolders.filter((x) => x.id !== id);
  deletedData.folders[id] = Date.now(); saveDeleted();
  if (bookmarkFilter === id) bookmarkFilter = parent || "all";
  saveFolders(); saveBookmarks();
  return { folder: f, moved };
}
function moveFolder(id, parentId) {
  const f = folderById(id);
  if (!f) return { error: "ফোল্ডারটা পাওয়া যায়নি।" };
  const parent = (parentId && folderById(parentId)) ? parentId : null;
  if (parent === id || (parent && isDescendantFolder(parent, id)))
    return { error: "ফোল্ডারটা নিজের ভেতরে সরানো যাবে না।" };
  if (bookmarkFolders.some((x) => x.id !== id &&
      (x.parentId || null) === parent &&
      x.name.toLowerCase() === f.name.toLowerCase()))
    return { error: `“${f.name}” নামে ফোল্ডার ওখানে আগেই আছে।` };
  f.parentId = parent;
  f.updatedAt = Date.now();
  saveFolders();
  return { folder: f };
}
function setBookmarkFolder(surah, ayah, folderId) {
  const b = bookmarks.find((x) => x.surah === surah && x.ayah === ayah);
  if (!b) return false;
  b.folderId = (folderId && folderById(folderId)) ? folderId : null;
  b.updatedAt = Date.now();
  saveBookmarks();
  return true;
}
function renameBookmark(surah, ayah, title) {
  const b = bookmarks.find((x) => x.surah === surah && x.ayah === ayah);
  if (!b) return false;
  b.title = String(title == null ? "" : title).trim().replace(/\s+/g, " ").slice(0, 80);
  b.updatedAt = Date.now();
  saveBookmarks();
  return true;
}
/* Explicit delete: tombstone first, so merge never brings it back.
   Re-bookmarking the same ayah later (newer ts) survives the tombstone. */
function deleteBookmark(surah, ayah) {
  const i = bookmarks.findIndex((b) => b.surah === surah && b.ayah === ayah);
  if (i < 0) return false;
  deletedData.bookmarks[`${surah}:${ayah}`] = Date.now(); saveDeleted();
  bookmarks.splice(i, 1);
  saveBookmarks();
  refreshBookmarkButtons();
  renderBookmarksHome();
  return true;
}
/* Reset: every bookmark + folder tombstoned, then cleared — cloud
   merge propagates the reset instead of resurrecting everything. */
function resetBookmarks() {
  const now = Date.now();
  for (const b of bookmarks) deletedData.bookmarks[`${b.surah}:${b.ayah}`] = now;
  for (const f of bookmarkFolders) deletedData.folders[f.id] = now;
  saveDeleted();
  const n = bookmarks.length, nf = bookmarkFolders.length;
  bookmarks = []; bookmarkFolders = []; bookmarkFilter = "all";
  saveFolders(); saveBookmarks();
  refreshBookmarkButtons();
  renderBookmarksHome();
  return { bookmarks: n, folders: nf };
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
  if (typeof refreshTopActionBar === "function") refreshTopActionBar();
}
function captureBookmark(surah, ayah, folderId) {
  const d = (typeof renderedSurah !== "undefined" && renderedSurah === surah &&
    typeof currentData !== "undefined" && currentData[ayah]) || null;
  const lit = (window.LITERAL || {})[`${surah}:${ayah}`];
  const now = Date.now();
  bookmarks.push({
    surah, ayah, ts: now, updatedAt: now, title: "", folderId: folderId || null,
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
    deleteBookmark(surah, ayah);
    showToast(`বুকমার্ক সরানো হয়েছে: সূরা ${bmSurahName(surah)} · আয়াত ${bnNum(ayah)}`);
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
    ...[...bookmarkFolders]
      .sort((a, b) => folderPath(a.id).localeCompare(folderPath(b.id), "bn"))
      .map((f) =>
      `<button class="folder-pick${currentFolderId === f.id ? " on" : ""}" data-pick-folder="${esc(f.id)}">` +
      `<span>${"&nbsp;&nbsp;".repeat(folderDepth(f.id))}📁 ${esc(folderPath(f.id))}</span><span class="folder-count">${bnNum(bookmarks.filter((b) => b.folderId === f.id).length)}টি</span></button>`),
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
    const parent = folderById(bookmarkFilter) ? bookmarkFilter : null;
    const r = createFolder($("newFolderInput").value, parent);
    if (r.error) { showToast(r.error); return; }
    closeModal();
    onPick(r.folder.id);
  };
  $("newFolderBtn").onclick = create;
  $("newFolderInput").addEventListener("keydown", (e) => { if (e.key === "Enter") create(); });
}
function openCreateFolder() {
  const parent = folderById(bookmarkFilter);
  openModal(`
    <h3>নতুন ফোল্ডার</h3>
    <p class="modal-sub">${parent ? `“${esc(folderPath(parent.id))}” ফোল্ডারের ভেতরে তৈরি হবে। ` : ""}ইচ্ছামতো নাম দাও — যেমন দোয়া, প্রিয় আয়াত, মুখস্থ করার জন্য।</p>
    <div class="folder-new-row">
      <input id="createFolderInput" type="text" maxlength="40" placeholder="ফোল্ডারের নাম লেখো" aria-label="ফোল্ডারের নাম">
      <button id="createFolderBtn" class="primary-btn" type="button">ফোল্ডার তৈরি করো</button>
    </div>
    <div class="modal-actions"><button id="createFolderCancel" class="act-btn" type="button">বাতিল</button></div>`,
    { kind: "folder-create" });
  const create = () => {
    const r = createFolder($("createFolderInput").value, parent ? parent.id : null);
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
    <p class="modal-sub">“${esc(folderPath(f.id))}” ফোল্ডারটা মুছে যাবে। ভেতরের ${bnNum(n)}টি বুকমার্ক আর ভেতরের ফোল্ডার মুছবে না — সেগুলো <strong>${f.parentId ? esc(folderPath(f.parentId)) : "সাধারণ"}</strong>-এ চলে যাবে।</p>
    <div class="modal-actions">
      <button id="deleteFolderBtn" class="primary-btn" type="button">হ্যাঁ, ফোল্ডার মুছো</button>
      <button id="deleteFolderCancel" class="act-btn" type="button">বাতিল</button>
    </div>`, { kind: "folder-delete" });
  $("deleteFolderBtn").onclick = () => {
    const r = deleteFolder(id);
    closeModal();
    renderBookmarksHome();
    if (r) showToast(`ফোল্ডার মোছা হয়েছে: ${r.folder.name}। ${bnNum(r.moved)}টি বুকমার্ক উপরের ফোল্ডারে গেছে।`);
  };
  $("deleteFolderCancel").onclick = closeModal;
}
function openMoveFolder(id) {
  const f = folderById(id);
  if (!f) return;
  const targets = [...bookmarkFolders]
    .filter((x) => x.id !== id && !isDescendantFolder(x.id, id))
    .sort((a, b) => folderPath(a.id).localeCompare(folderPath(b.id), "bn"));
  const rows = [
    `<button class="folder-pick${!f.parentId ? " on" : ""}" data-move-folder="">` +
      `<span>সাধারণ (সবার উপরে)</span></button>`,
    ...targets.map((x) =>
      `<button class="folder-pick${f.parentId === x.id ? " on" : ""}" data-move-folder="${esc(x.id)}">` +
      `<span>${"&nbsp;&nbsp;".repeat(folderDepth(x.id))}📁 ${esc(folderPath(x.id))}</span></button>`),
  ].join("");
  openModal(`
    <h3>ফোল্ডার সরাও</h3>
    <p class="modal-sub">“${esc(folderPath(f.id))}” কোন ফোল্ডারের ভেতরে যাবে বেছে নাও।</p>
    <div class="folder-pick-list">${rows}</div>
    <div class="modal-actions"><button id="moveFolderCancel" class="act-btn" type="button">বাতিল</button></div>`,
    { kind: "folder-move" });
  document.querySelectorAll("[data-move-folder]").forEach((el) =>
    el.addEventListener("click", () => {
      const r = moveFolder(id, el.dataset.moveFolder || null);
      if (r.error) { showToast(r.error); return; }
      closeModal();
      renderBookmarksHome();
      showToast(`✓ ফোল্ডার সরানো হয়েছে: ${folderPath(id)}`);
    }));
  $("moveFolderCancel").onclick = closeModal;
}
function openRenameBookmark(surah, ayah) {
  const b = bookmarks.find((x) => x.surah === surah && x.ayah === ayah);
  if (!b) return;
  openModal(`
    <h3>বুকমার্কের নাম দাও</h3>
    <p class="modal-sub">সূরা ${esc(bmSurahName(surah))} · আয়াত ${bnNum(ayah)} — নিজের মতো নাম রাখতে পারো, ফাঁকা রাখলে নাম থাকবে না।</p>
    <div class="folder-new-row">
      <input id="renameBookmarkInput" type="text" maxlength="80" value="${esc(b.title || "")}" placeholder="যেমন: কঠিন সময়ের দোয়া" aria-label="বুকমার্কের নাম">
      <button id="renameBookmarkBtn" class="primary-btn" type="button">নাম রাখো</button>
    </div>
    <div class="modal-actions"><button id="renameBookmarkCancel" class="act-btn" type="button">বাতিল</button></div>`,
    { kind: "bookmark-rename", ayah });
  const save = () => {
    renameBookmark(surah, ayah, $("renameBookmarkInput").value);
    closeModal();
    renderBookmarksHome();
    showToast("✓ বুকমার্কের নাম রাখা হয়েছে।");
  };
  $("renameBookmarkBtn").onclick = save;
  $("renameBookmarkCancel").onclick = closeModal;
  $("renameBookmarkInput").addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
  setTimeout(() => { const i = $("renameBookmarkInput"); if (i) i.focus(); }, 60);
}
function openDeleteBookmark(surah, ayah) {
  const b = bookmarks.find((x) => x.surah === surah && x.ayah === ayah);
  if (!b) return;
  openModal(`
    <h3>বুকমার্ক মুছে ফেলবে?</h3>
    <p class="modal-sub">${b.title ? `“${esc(b.title)}” — ` : ""}সূরা ${esc(bmSurahName(surah))} · আয়াত ${bnNum(ayah)}-এর বুকমার্ক মুছে যাবে। লগইন করা থাকলে ক্লাউড থেকেও মুছবে।</p>
    <div class="modal-actions">
      <button id="deleteBookmarkBtn" class="primary-btn" type="button">হ্যাঁ, মুছো</button>
      <button id="deleteBookmarkCancel" class="act-btn" type="button">বাতিল</button>
    </div>`, { kind: "bookmark-delete", ayah });
  $("deleteBookmarkBtn").onclick = () => {
    deleteBookmark(surah, ayah);
    closeModal();
    showToast(`বুকমার্ক মোছা হয়েছে: সূরা ${bmSurahName(surah)} · আয়াত ${bnNum(ayah)}`);
  };
  $("deleteBookmarkCancel").onclick = closeModal;
}
function openResetBookmarks() {
  if (!bookmarks.length && !bookmarkFolders.length) {
    showToast("বুকমার্ক এমনিতেই ফাঁকা আছে।");
    return;
  }
  openModal(`
    <h3>সব বুকমার্ক রিসেট করবে?</h3>
    <p class="modal-sub">সব ${bnNum(bookmarks.length)}টি বুকমার্ক আর ${bnNum(bookmarkFolders.length)}টি ফোল্ডার মুছে যাবে। লগইন করা থাকলে ক্লাউড থেকেও মুছবে, অন্য ফোনেও আর ফিরে আসবে না। পড়ার অগ্রগতি মুছবে না।</p>
    <div class="modal-actions">
      <button id="resetBookmarksBtn" class="primary-btn" type="button">হ্যাঁ, সব রিসেট করো</button>
      <button id="resetBookmarksCancel" class="act-btn" type="button">বাতিল</button>
    </div>`, { kind: "bookmark-reset" });
  $("resetBookmarksBtn").onclick = () => {
    const r = resetBookmarks();
    closeModal();
    showToast(`রিসেট হয়েছে: ${bnNum(r.bookmarks)}টি বুকমার্ক, ${bnNum(r.folders)}টি ফোল্ডার মোছা হয়েছে।`);
  };
  $("resetBookmarksCancel").onclick = closeModal;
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
  const sel = folderById(bookmarkFilter);
  // Breadcrumb: সব / সাধারণ / … / current folder (file-manager style)
  let crumbs = chip("all", "সব") + chip("none", "সাধারণ");
  if (sel) {
    const chain = []; let cur = sel, guard = 0;
    while (cur && guard++ < 50) { chain.unshift(cur); cur = folderById(cur.parentId); }
    crumbs += chain.map((f) => chip(f.id, "📁 " + f.name)).join("");
  }
  let html = `<div class="folder-crumbs">${crumbs}</div>`;
  if (sel) html += `<span class="folder-manage">
      <button class="act-btn folder-manage-btn" data-folder-rename="${esc(sel.id)}" type="button">✎ নাম বদলাও</button>
      <button class="act-btn folder-manage-btn" data-folder-move="${esc(sel.id)}" type="button">📁 সরাও</button>
      <button class="act-btn folder-manage-btn" data-folder-delete="${esc(sel.id)}" type="button">🗑 ফোল্ডার মুছো</button>
    </span>`;
  // Folder rows: subfolders of the open folder (root folders otherwise),
  // each with rename / move / delete — exactly like a file manager.
  const rows = childFolders(sel ? sel.id : null);
  if (rows.length) {
    html += `<div class="folder-rows">` + rows.map((f) => {
      const sub = childFolders(f.id).length;
      return `<div class="folder-row">
        <button class="folder-row-open" data-folder-filter="${esc(f.id)}" type="button">
          <span class="folder-row-icon" aria-hidden="true">📁</span>
          <span class="folder-row-name">${esc(f.name)}</span>
          <span class="folder-count">${bnNum(count(f.id))}টি বুকমার্ক${sub ? ` · ${bnNum(sub)}টি ফোল্ডার` : ""}</span>
        </button>
        <button class="folder-row-btn" data-folder-rename="${esc(f.id)}" type="button" aria-label="${esc(f.name)} ফোল্ডারের নাম বদলাও" title="নাম বদলাও">✎</button>
        <button class="folder-row-btn" data-folder-move="${esc(f.id)}" type="button" aria-label="${esc(f.name)} ফোল্ডার সরাও" title="অন্য ফোল্ডারে সরাও">⇪</button>
        <button class="folder-row-btn" data-folder-delete="${esc(f.id)}" type="button" aria-label="${esc(f.name)} ফোল্ডার মুছো" title="ফোল্ডার মুছো">🗑</button>
      </div>`;
    }).join("") + `</div>`;
  }
  bar.innerHTML = html;
  bar.querySelectorAll("[data-folder-filter]").forEach((el) =>
    el.addEventListener("click", () => {
      bookmarkFilter = el.dataset.folderFilter;
      renderBookmarksHome();
    }));
  bar.querySelectorAll("[data-folder-rename]").forEach((el) =>
    el.addEventListener("click", () => openRenameFolder(el.dataset.folderRename)));
  bar.querySelectorAll("[data-folder-move]").forEach((el) =>
    el.addEventListener("click", () => openMoveFolder(el.dataset.folderMove)));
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
      ? `<p class="search-count bm-empty">এই ফোল্ডারে এখনো কোনো বুকমার্ক নেই। আয়াত বুকমার্ক করার সময় এই ফোল্ডার বেছে নিলে, বা তালিকা থেকে “মুভ” বোতামে সরালে, এখানে আসবে। “নতুন ফোল্ডার” চাপলে এর ভেতরেই ফোল্ডার তৈরি হবে।</p>`
      : `<p class="search-count bm-empty">এখনো কোনো বুকমার্ক নেই। যেকোনো আয়াতের “বুকমার্ক” বোতামে চাপ দিলে ফোল্ডার বেছে রাখা যাবে — যেমন দোয়া, প্রিয় আয়াত, মুখস্থ করার জন্য। পরে চাপ দিলেই সরাসরি ওই আয়াতে যাওয়া যাবে।</p>`;
    return;
  }
  box.innerHTML = list.map((b) => {
    const lit = (window.LITERAL || {})[`${b.surah}:${b.ayah}`];
    const bn = b.bn || (lit ? lit.literal : "");
    return `<div class="bm-item">
      <button class="search-hit bm-hit" data-bm-go="${b.surah}:${b.ayah}">
        ${b.title ? `<span class="bm-title">${esc(b.title)}</span>` : ""}
        <span class="ayah-ref">সূরা ${esc(bmSurahName(b.surah))} · আয়াত ${bnNum(b.ayah)} <span class="bm-ref">(${bnNum(b.surah)}:${bnNum(b.ayah)})</span> <span class="bm-folder-tag">${esc(b.folderId ? folderPath(b.folderId) : "সাধারণ")}</span></span>
        ${b.ar ? `<span class="hit-ar" lang="ar" dir="rtl">${esc(b.ar)}</span>` : ""}
        ${bn ? `<span class="hit-snippet">${esc(bn)}</span>` : ""}
        ${b.ts ? `<span class="bm-date">বুকমার্ক করা: ${esc(bmDate(b.ts))}</span>` : ""}
      </button>
      <span class="bm-actions">
        <button class="bm-act" data-bm-rename="${b.surah}:${b.ayah}" type="button"
          aria-label="সূরা ${esc(bmSurahName(b.surah))} আয়াত ${bnNum(b.ayah)} বুকমার্কের নাম দাও" title="নাম দাও / বদলাও">✎ নাম</button>
        <button class="bm-act" data-bm-move="${b.surah}:${b.ayah}" type="button"
          aria-label="সূরা ${esc(bmSurahName(b.surah))} আয়াত ${bnNum(b.ayah)} অন্য ফোল্ডারে সরাও" title="অন্য ফোল্ডারে সরাও">📁 মুভ</button>
        <button class="bm-act bm-act-del" data-bm-remove="${b.surah}:${b.ayah}" type="button"
          aria-label="সূরা ${esc(bmSurahName(b.surah))} আয়াত ${bnNum(b.ayah)}-এর বুকমার্ক মুছো" title="বুকমার্ক মুছো">🗑 মুছো</button>
      </span>
    </div>`;
  }).join("");
  if (typeof applyActiveHit === "function") applyActiveHit(box);
  box.querySelectorAll("[data-bm-go]").forEach((el) =>
    el.addEventListener("click", () => {
      if (typeof setActiveHit === "function") setActiveHit(el);
      const [sn, an] = el.dataset.bmGo.split(":").map(Number);
      if (typeof closeSidebarForNav === "function") closeSidebarForNav();
      openSurah(sn, an, { flash: true });
    }));
  box.querySelectorAll("[data-bm-remove]").forEach((el) =>
    el.addEventListener("click", () => {
      const [sn, an] = el.dataset.bmRemove.split(":").map(Number);
      openDeleteBookmark(sn, an);
    }));
  box.querySelectorAll("[data-bm-rename]").forEach((el) =>
    el.addEventListener("click", () => {
      const [sn, an] = el.dataset.bmRename.split(":").map(Number);
      openRenameBookmark(sn, an);
    }));
  box.querySelectorAll("[data-bm-move]").forEach((el) =>
    el.addEventListener("click", () => {
      const [sn, an] = el.dataset.bmMove.split(":").map(Number);
      const cur = bookmarks.find((b) => b.surah === sn && b.ayah === an);
      openFolderPicker(sn, an, cur ? cur.folderId : null, (folderId) => {
        if (setBookmarkFolder(sn, an, folderId)) {
          renderBookmarksHome();
          showToast(`✓ সরানো হয়েছে: ${folderId ? folderPath(folderId) : "সাধারণ"}`);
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
    formatVersion: 3,
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    bookmarkFolders: bookmarkFolders.map((f) => ({ ...f, parentId: f.parentId || null })),
    bookmarks: bookmarks.map((b) => ({ ...b, folderId: b.folderId || null })),
    deletedBookmarks: { ...deletedData.bookmarks },
    deletedFolders: { ...deletedData.folders },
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
      folders.push({ id, name, ts: Number.isFinite(f.ts) ? f.ts : 0,
        updatedAt: Number.isFinite(f.updatedAt) ? f.updatedAt
          : (Number.isFinite(f.ts) ? f.ts : 0),
        parentId: (typeof f.parentId === "string" && f.parentId !== id)
          ? f.parentId : null });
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
      updatedAt: Number.isFinite(b.updatedAt) ? b.updatedAt
        : (Number.isFinite(b.ts) ? b.ts : Date.now()),
      title: typeof b.title === "string" ? b.title.slice(0, 80) : "",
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
    lr = { surah: data.lastRead.surah, ayah: data.lastRead.ayah,
           ts: Number.isFinite(data.lastRead.ts) ? data.lastRead.ts : 0 };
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
           deletedBookmarks: cleanTombstones(data.deletedBookmarks),
           deletedFolders: cleanTombstones(data.deletedFolders),
           readingProgress: progress, lastRead: lr, settings,
           appVersion: typeof data.appVersion === "string" ? data.appVersion : "" };
}
function applyImport(incoming, mode, opts) {
  const silent = !!(opts && opts.silent);
  if (mode === "replace") {
    bookmarkFolders = (incoming.bookmarkFolders || []).map((f) => ({ ...f }));
    fixFolderParents();
    bookmarks = incoming.bookmarks;
    deletedData = { bookmarks: { ...(incoming.deletedBookmarks || {}) },
                    folders: { ...(incoming.deletedFolders || {}) } };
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
  } else {
    /* MERGE (cloud login / import): both sides survive. Nothing is
       deleted by merging itself — only an explicit delete/reset
       tombstone removes an item, and a newer re-add beats it.
       Empty local data can therefore never wipe cloud data, and
       offline local data is never wiped by cloud data. */
    for (const [k, v] of Object.entries(incoming.deletedBookmarks || {}))
      deletedData.bookmarks[k] = Math.max(deletedData.bookmarks[k] || 0, v);
    for (const [k, v] of Object.entries(incoming.deletedFolders || {}))
      deletedData.folders[k] = Math.max(deletedData.folders[k] || 0, v);
    // Folders: same id = same folder (newer updatedAt wins name/parent);
    // otherwise same name under same parent maps onto the existing one.
    const idMap = {};
    const incomingFolders = [...(incoming.bookmarkFolders || [])];
    // Parents first so name+parent matching sees mapped parents.
    incomingFolders.sort((a, b) =>
      (a.parentId ? 1 : 0) - (b.parentId ? 1 : 0));
    for (const f of incomingFolders) {
      const parent = f.parentId ? (idMap[f.parentId] || null) : null;
      const sameId = folderById(f.id);
      if (sameId) {
        idMap[f.id] = sameId.id;
        if ((f.updatedAt || 0) > (sameId.updatedAt || 0)) {
          sameId.name = f.name;
          sameId.parentId = parent;
          sameId.updatedAt = f.updatedAt;
        }
        continue;
      }
      const sameName = bookmarkFolders.find((x) =>
        (x.parentId || null) === parent &&
        x.name.toLowerCase() === f.name.toLowerCase());
      if (sameName) { idMap[f.id] = sameName.id; continue; }
      const id = f.id;
      bookmarkFolders.push({ id, name: f.name, ts: f.ts || Date.now(),
        updatedAt: f.updatedAt || f.ts || Date.now(), parentId: parent });
      idMap[f.id] = id;
    }
    fixFolderParents();
    // Bookmarks: union; newer updatedAt wins title/folder for same ayah.
    for (const b of incoming.bookmarks) {
      const mapped = { ...b, folderId: b.folderId ? (idMap[b.folderId] || null) : null };
      const existing = bookmarks.find((x) => x.surah === b.surah && x.ayah === b.ayah);
      if (!existing) bookmarks.push(mapped);
      else if ((mapped.updatedAt || 0) > (existing.updatedAt || 0)) {
        existing.title = mapped.title || "";
        existing.folderId = mapped.folderId;
        existing.updatedAt = mapped.updatedAt;
        if (!existing.ar && mapped.ar) existing.ar = mapped.ar;
        if (!existing.bn && mapped.bn) existing.bn = mapped.bn;
      } else {
        if (!existing.folderId && mapped.folderId) existing.folderId = mapped.folderId;
        if (!existing.title && mapped.title) existing.title = mapped.title;
      }
    }
    // Tombstones: remove only what was explicitly deleted/reset and
    // not re-added afterwards.
    bookmarks = bookmarks.filter((b) => {
      const t = deletedData.bookmarks[`${b.surah}:${b.ayah}`] || 0;
      return !(t > 0 && t >= (b.ts || 0));
    });
    const deadFolders = bookmarkFolders.filter((f) => {
      const t = deletedData.folders[f.id] || 0;
      return t > 0 && t >= (f.ts || 0);
    });
    for (const f of deadFolders) {
      for (const b of bookmarks) if (b.folderId === f.id) b.folderId = f.parentId || null;
      for (const x of bookmarkFolders) if (x.parentId === f.id) x.parentId = f.parentId || null;
    }
    if (deadFolders.length) {
      const dead = new Set(deadFolders.map((f) => f.id));
      bookmarkFolders = bookmarkFolders.filter((f) => !dead.has(f.id));
      if (dead.has(bookmarkFilter)) bookmarkFilter = "all";
      fixFolderParents();
    }
    for (const b of bookmarks)
      if (b.folderId && !folderById(b.folderId)) b.folderId = null;
    for (const [k, v] of Object.entries(incoming.readingProgress)) {
      const cur = new Set(readAyahs[k] || []);
      v.forEach((a) => cur.add(a));
      readAyahs[k] = [...cur].sort((a, b) => a - b);
    }
    if (incoming.lastRead &&
        (!lastRead || (incoming.lastRead.ts || 0) > (lastRead.ts || 0)))
      lastRead = incoming.lastRead;
  }
  saveFolders();
  saveBookmarks();
  saveDeleted();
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
  if (!silent)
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
    btn.onclick = () => { if (typeof openPanel === "function") openPanel("bookmarks"); };
  }
  const sortBtn = $("bookmarkSortBtn");
  if (sortBtn) sortBtn.onclick = () => {
    bookmarkSort = bookmarkSort === "recent" ? "surah" : "recent";
    renderBookmarksHome();
  };
  const newFolder = $("bookmarkNewFolderBtn");
  if (newFolder) newFolder.onclick = openCreateFolder;
  const resetBtn = $("bookmarkResetBtn");
  if (resetBtn) resetBtn.onclick = openResetBookmarks;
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
