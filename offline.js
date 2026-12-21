// অফলাইন ডাউনলোড (v3.30.0): download a surah's data + audio into Cache
// Storage so it reads and plays with no network. Loaded before app.js;
// app.js globals ($, bnNum, esc, surahs, fetchSurah, chapterAudio,
// hasBnAudio, bnPartCount, bnAudioUrl, arAudioUrl, arAudioFallback,
// openPanel) are only touched at click/render time, after app.js runs.
"use strict";
const OFFLINE_CACHE = "akkhorik-quran-offline-v1";
const offlineDataUrl = (n) => new URL(`offline-data/surah-${n}.json`, location.href).href;
const offlineChapterUrl = (n) => new URL(`offline-data/chapter-${n}.json`, location.href).href;

let offlineState = {};
try { offlineState = JSON.parse(localStorage.getItem("aq-offline") || "{}") || {}; } catch (e) { offlineState = {}; }
const offlineJobs = new Map(); // surah -> {controller, done, total, bytes}
let offlineAllJob = null; // {cancelled, current}

function saveOfflineState() {
  try { localStorage.setItem("aq-offline", JSON.stringify(offlineState)); } catch (e) {}
}
function offlineBnAyahs(s) {
  let c = 0;
  for (let a = 1; a <= s.ayahs; a++) if (hasBnAudio(s.n, a)) c++;
  return c;
}
// Rough estimate: Arabic per-ayah recitation dominates (~0.12 MB/ayah),
// Bengali + Arabic+Bangla share files add ~0.07 MB where they exist.
function offlineEstBytes(s) {
  return Math.round(s.ayahs * 120000 + offlineBnAyahs(s) * 70000 + 60000);
}
let bothPartsCache = null;
function getBothParts() {
  if (!bothPartsCache)
    bothPartsCache = fetch("audio/both-v1/parts.json")
      .then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  return bothPartsCache;
}
function offlineUrlsFor(s, bothParts = {}) {
  const urls = [];
  const seen = new Set();
  const add = (u, fallback) => {
    const abs = new URL(u, location.href).href;
    if (!seen.has(abs)) { seen.add(abs); urls.push({ url: abs, fallback: fallback || null }); }
  };
  // Bismillah tracks precede whole-surah playback (except surah 9; surah 1
  // has it as ayah 1), so every download carries them.
  if (s.n !== 9) { add(arAudioUrl(1, 1), arAudioFallback(1, 1)); add(bnAudioUrl(1, 1)); }
  for (let a = 1; a <= s.ayahs; a++) {
    add(arAudioUrl(s.n, a), arAudioFallback(s.n, a));
    if (hasBnAudio(s.n, a)) {
      for (let p = 1; p <= bnPartCount(s.n, a); p++) add(bnAudioUrl(s.n, a, p));
      const bp = bothParts[`${s.n}:${a}`] || 1;
      if (bp <= 1) add(`audio/both-v1/${pad3(s.n)}${pad3(a)}.mp3`);
      else for (let p = 1; p <= bp; p++) add(`audio/both-v1/${pad3(s.n)}${pad3(a)}-${p}.mp3`);
    }
  }
  return urls;
}
async function offlineCachePut(cache, url, response) {
  try { await cache.put(url, response); } catch (e) { /* quota: caller checks */ }
}
async function downloadSurahOffline(n, opts = {}) {
  const s = surahs.find((x) => x.n === n);
  if (!s || offlineJobs.has(n)) return false;
  if (!("caches" in window)) { alert("এই ব্রাউজারে অফলাইন ডাউনলোড সাপোর্ট করে না।"); return false; }
  const controller = new AbortController();
  const job = { controller, done: 0, total: 0, bytes: 0 };
  offlineJobs.set(n, job);
  renderOfflinePanel();
  try {
    if (navigator.storage && navigator.storage.persist)
      navigator.storage.persist().catch(() => {});
    const cache = await caches.open(OFFLINE_CACHE);
    // 1) Surah data (Arabic, translations, word-by-word) as one JSON.
    const verses = await fetchSurah(n);
    const dataBlob = new Blob([JSON.stringify(verses)], { type: "application/json" });
    await cache.put(offlineDataUrl(n), new Response(dataBlob, { headers: { "Content-Type": "application/json" } }));
    job.bytes += dataBlob.size;
    // 2) Chapter recitation metadata (timestamps) for Arabic playback.
    try {
      const ch = await chapterAudio(n);
      const meta = new Blob([JSON.stringify({ url: ch.url, segments: ch.segments })],
        { type: "application/json" });
      await cache.put(offlineChapterUrl(n), new Response(meta, { headers: { "Content-Type": "application/json" } }));
      job.bytes += meta.size;
    } catch (e) { /* per-ayah audio below still covers offline playback */ }
    // 3) Audio files, a few at a time; already-cached files are skipped
    //    so a cancelled download resumes where it stopped.
    const items = offlineUrlsFor(s, await getBothParts());
    job.total = items.length;
    let next = 0, failed = 0;
    async function worker() {
      while (next < items.length) {
        if (controller.signal.aborted) return;
        const item = items[next++];
        try {
          const hit = await cache.match(item.url);
          if (hit) {
            try { job.bytes += (await hit.clone().blob()).size; } catch (e) {}
          } else {
            let res = null;
            try {
              res = await fetch(item.url, { signal: controller.signal });
              if (!res.ok) throw new Error("HTTP " + res.status);
            } catch (e) {
              if (controller.signal.aborted) return;
              if (!item.fallback) throw e;
              res = await fetch(item.fallback, { signal: controller.signal });
              if (!res.ok) throw e;
              item.url = item.fallback;
            }
            const blob = await res.blob();
            if (!blob.size) throw new Error("empty");
            await cache.put(item.url, new Response(blob, {
              headers: { "Content-Type": blob.type || "audio/mpeg" },
            }));
            job.bytes += blob.size;
          }
        } catch (e) {
          if (controller.signal.aborted) return;
          failed++;
        }
        job.done++;
        if (job.done % 3 === 0 || job.done === job.total) renderOfflinePanel();
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker));
    if (controller.signal.aborted) return false;
    if (failed > items.length * 0.1) {
      alert(`সূরা ${s.bn} ডাউনলোড পুরো হয়নি — ${bnNum(failed)}টি ফাইল আসেনি। ইন্টারনেট দেখে আবার ডাউনলোড চাপলে বাকিগুলো থেকে শুরু হবে।`);
      return false;
    }
    offlineState[n] = { at: Date.now(), bytes: job.bytes, files: job.total, failed };
    saveOfflineState();
    return true;
  } catch (e) {
    if (!controller.signal.aborted)
      alert(`সূরা ${s.bn} ডাউনলোড হয়নি। ইন্টারনেট সংযোগ আর ফোনে জায়গা আছে কিনা দেখে আবার চেষ্টা করো।`);
    return false;
  } finally {
    offlineJobs.delete(n);
    renderOfflinePanel();
  }
}
async function deleteSurahOffline(n) {
  const s = surahs.find((x) => x.n === n);
  if (!s) return;
  if (!confirm(`সূরা ${s.bn}-এর অফলাইন ডাউনলোড মুছে ফেলবে? পরে আবার ডাউনলোড করা যাবে।`)) return;
  const othersRemain = Object.keys(offlineState).some((k) => Number(k) !== n);
  const keepBismillah = othersRemain && n !== 9;
  const cache = await caches.open(OFFLINE_CACHE);
  const audioCache = await caches.open("akkhorik-quran-audio-v2").catch(() => null);
  await cache.delete(offlineDataUrl(n));
  await cache.delete(offlineChapterUrl(n));
  for (const item of offlineUrlsFor(s, await getBothParts())) {
    if (keepBismillah && /001001\.mp3$/.test(item.url)) continue;
    await cache.delete(item.url);
    if (audioCache) await audioCache.delete(item.url).catch(() => {});
    if (item.fallback) await cache.delete(item.fallback);
  }
  delete offlineState[n];
  saveOfflineState();
  renderOfflinePanel();
}
async function downloadAllOffline() {
  if (offlineAllJob) return;
  const todo = surahs.filter((s) => !offlineState[s.n]);
  if (!todo.length) { alert("সব সূরাই ডাউনলোড করা আছে।"); return; }
  const est = todo.reduce((sum, s) => sum + offlineEstBytes(s), 0);
  const ok = confirm(
    `সব সূরা (${bnNum(todo.length)}টি বাকি) ডাউনলোড করলে আনুমানিক ${formatBytesBn(est)} জায়গা লাগবে এবং অনেক সময় লাগতে পারে। ` +
    `Wi-Fi দিয়ে করা ভালো, ফোনে যথেষ্ট জায়গা আছে কিনা দেখে নাও। মাঝখানে বাতিল করা যাবে, ডাউনলোড হওয়া সূরাগুলো থেকে যাবে। শুরু করবে?`);
  if (!ok) return;
  offlineAllJob = { cancelled: false, current: null };
  renderOfflinePanel();
  for (const s of todo) {
    if (offlineAllJob.cancelled) break;
    offlineAllJob.current = s.n;
    await downloadSurahOffline(s.n);
  }
  offlineAllJob = null;
  renderOfflinePanel();
}
function cancelOffline(n) {
  const job = offlineJobs.get(n);
  if (job) job.controller.abort();
}
function renderOfflinePanel() {
  const box = document.getElementById("offlinePanel");
  if (!box || box.classList.contains("hidden") || !surahs.length) return;
  const doneCount = Object.keys(offlineState).length;
  const usedBytes = Object.values(offlineState).reduce((sum, v) => sum + (v.bytes || 0), 0);
  const rows = surahs.map((s) => {
    const st = offlineState[s.n];
    const job = offlineJobs.get(s.n);
    const bnCount = offlineBnAyahs(s);
    const bnNote = bnCount === s.ayahs
      ? "বাংলা অডিওসহ"
      : bnCount > 0 ? `বাংলা অডিও ${bnNum(bnCount)} আয়াতে` : "বাংলা অডিও এখনো যোগ হয়নি";
    let action, stateHtml;
    if (job) {
      const pct = job.total ? Math.round((job.done / job.total) * 100) : 0;
      stateHtml = `<span class="offline-state downloading">ডাউনলোড হচ্ছে… ${bnNum(pct)}%</span>
        <span class="offline-bar"><span style="width:${pct}%"></span></span>`;
      action = `<button class="act-btn offline-btn" data-offline-cancel="${s.n}" type="button">বাতিল</button>`;
    } else if (st) {
      stateHtml = `<span class="offline-state done">✓ ডাউনলোড করা · ${formatBytesBn(st.bytes)}</span>`;
      action = `<button class="act-btn offline-btn" data-offline-delete="${s.n}" type="button">মুছে ফেলো</button>`;
    } else {
      stateHtml = `<span class="offline-state">আনুমানিক ${formatBytesBn(offlineEstBytes(s))}</span>`;
      action = `<button class="act-btn offline-btn primary" data-offline-dl="${s.n}" type="button" ${offlineAllJob ? "disabled" : ""}>⬇ ডাউনলোড</button>`;
    }
    return `<li class="offline-row">
      <span class="surah-num" data-n="${bnNum(s.n)}">${bnNum(s.n)}</span>
      <span class="offline-main">
        <span class="offline-name">সূরা ${esc(s.bn)} <small>${bnNum(s.ayahs)} আয়াত · ${bnNote}</small></span>
        ${stateHtml}
      </span>${action}</li>`;
  }).join("");
  box.innerHTML = `
    <p class="offline-intro">ডাউনলোড করা সূরা নেটওয়ার্ক ছাড়াই পড়া ও শোনা যাবে — লেখা, অনুবাদ, শব্দে শব্দে অর্থ আর অডিওসহ। যেসব সূরায় বাংলা আক্ষরিক অডিও এখনো যোগ হয়নি, সেখানে শুধু আরবি অডিও ডাউনলোড হবে।</p>
    <div class="offline-top">
      ${offlineAllJob
        ? `<button class="act-btn offline-all" id="offlineCancelAllBtn" type="button">✕ সব ডাউনলোড বাতিল করো</button>`
        : `<button class="act-btn offline-all primary" id="offlineAllBtn" type="button">⬇ সব সূরা ডাউনলোড করো</button>`}
      <p class="offline-summary">ডাউনলোড করা: <strong>${bnNum(doneCount)} / ${bnNum(114)} সূরা</strong>${usedBytes ? ` · জায়গা নিয়েছে আনুমানিক <strong>${formatBytesBn(usedBytes)}</strong>` : ""}</p>
    </div>
    <ul class="offline-list">${rows}</ul>`;
  const allBtn = document.getElementById("offlineAllBtn");
  if (allBtn) allBtn.addEventListener("click", downloadAllOffline);
  const cancelAll = document.getElementById("offlineCancelAllBtn");
  if (cancelAll) cancelAll.addEventListener("click", () => {
    if (offlineAllJob) {
      offlineAllJob.cancelled = true;
      if (offlineAllJob.current) cancelOffline(offlineAllJob.current);
    }
  });
  box.querySelectorAll("[data-offline-dl]").forEach((b) =>
    b.addEventListener("click", () => downloadSurahOffline(Number(b.dataset.offlineDl))));
  box.querySelectorAll("[data-offline-cancel]").forEach((b) =>
    b.addEventListener("click", () => cancelOffline(Number(b.dataset.offlineCancel))));
  box.querySelectorAll("[data-offline-delete]").forEach((b) =>
    b.addEventListener("click", () => deleteSurahOffline(Number(b.dataset.offlineDelete))));
}
// Sidebar entry (button exists in index.html; app.js defines openPanel).
document.getElementById("offlineToggleBtn")
  .addEventListener("click", () => openPanel("offline"));
