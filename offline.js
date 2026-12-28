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
let offlineAllJob = null; // {cancelled, current, voice}
let offlineVoice = localStorage.getItem("aq-bn-voice") === "female" ? "female" : "male";
// Bengali audio set this build downloads (v3.52.38: no-echo sets).
// Entries saved before the switch hold the old echo files in cache, so
// they are stale: the panel asks for a re-download (already-cached
// Arabic/word/data files are skipped, only the new Bengali files fetch).
const OFFLINE_BN_SET = "noecho92";
const offlineStale = (st) => !!st && st.bnSet !== OFFLINE_BN_SET;
const offlineKey = (n, voice = offlineVoice) => `${n}:${voice}`;
const offlineEntry = (n, voice = offlineVoice) => offlineState[offlineKey(n, voice)] || null;
const offlineVoiceLabel = (voice = offlineVoice) =>
  voice === "female" ? "মেয়ে কণ্ঠ" : "ছেলে কণ্ঠ";

function saveOfflineState() {
  try { localStorage.setItem("aq-offline", JSON.stringify(offlineState)); } catch (e) {}
}
function offlineBnAyahs(s) {
  let c = 0;
  for (let a = 1; a <= s.ayahs; a++) if (hasBnAudio(s.n, a)) c++;
  return c;
}
// Estimate (QA bug 5): Arabic per-ayah recitation averages ~0.42 MB
// per ayah (Baqara Arabic alone ~121 MB), word-by-word audio adds
// ~12 words/ayah, Bengali + Arabic+Bangla files where they exist.
function offlineEstBytes(s) {
  return Math.round(s.ayahs * 430000 + s.ayahs * 12 * 15000 +
    offlineBnAyahs(s) * 125000 + 200000);
}
function offlineUrlsFor(s, verses = null, voice = offlineVoice) {
  const urls = [];
  const seen = new Set();
  const add = (u, fallback) => {
    const abs = new URL(u, location.href).href;
    if (!seen.has(abs)) { seen.add(abs); urls.push({ url: abs, fallback: fallback || null }); }
  };
  // Bismillah tracks precede whole-surah playback (except surah 9; surah 1
  // has it as ayah 1), so every download carries them.
  if (s.n !== 9) { add(arAudioUrl(1, 1), arAudioFallback(1, 1)); add(bnAudioUrl(1, 1, 1, voice), bnAudioFallback(1, 1, voice)); }
  for (let a = 1; a <= s.ayahs; a++) {
    add(arAudioUrl(s.n, a), arAudioFallback(s.n, a));
    // Word-by-word tap audio (QA bug 6): every word, position-numbered
    // exactly as playWordAudio builds it, so untapped words play offline.
    const verse = verses && verses.find((v) => v.verse_number === a);
    const wordCount = verse
      ? (verse.words || []).filter((w) => w.char_type_name === "word").length
      : ((window.LITERAL || {})[`${s.n}:${a}`] || {}).words?.length || 0;
    for (let pos = 1; pos <= wordCount; pos++)
      add(`https://audio.qurancdn.com/wbw/${pad3(s.n)}_${pad3(a)}_${pad3(pos)}.mp3`);
    if (hasBnAudio(s.n, a))
      add(bnAudioUrl(s.n, a, 1, voice), bnAudioFallback(s.n, a, voice));
  }
  return urls;
}
async function offlineCachePut(cache, url, response) {
  try { await cache.put(url, response); } catch (e) { /* quota: caller checks */ }
}
async function downloadSurahOffline(n, opts = {}) {
  const voice = opts.voice || offlineVoice;
  const s = surahs.find((x) => x.n === n);
  if (!s || offlineJobs.has(offlineKey(n, voice))) return false;
  if (!("caches" in window)) { alert("এই ব্রাউজারে অফলাইন ডাউনলোড সাপোর্ট করে না।"); return false; }
  const controller = new AbortController();
  const job = { controller, done: 0, total: 0, bytes: 0 };
  offlineJobs.set(offlineKey(n, voice), job);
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
    const items = offlineUrlsFor(s, verses, voice);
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
    offlineState[offlineKey(n, voice)] = { at: Date.now(), bytes: job.bytes, files: job.total,
      failed, wordAudio: true, complete: failed === 0, voice, bnSet: OFFLINE_BN_SET };
    saveOfflineState();
    if (failed > 0) {
      if (!opts.quiet) alert(`সূরা ${s.bn} ডাউনলোড পুরো হয়নি — ${bnNum(failed)}টি ফাইল বাকি। ইন্টারনেট দেখে আবার ডাউনলোড চাপলে বাকিগুলো থেকে শুরু হবে।`);
      return false;
    }
    return true;
  } catch (e) {
    if (!controller.signal.aborted)
      alert(`সূরা ${s.bn} ডাউনলোড হয়নি। ইন্টারনেট সংযোগ আর ফোনে জায়গা আছে কিনা দেখে আবার চেষ্টা করো।`);
    return false;
  } finally {
    offlineJobs.delete(offlineKey(n, voice));
    renderOfflinePanel();
  }
}
async function deleteSurahOffline(n, voice = offlineVoice) {
  const s = surahs.find((x) => x.n === n);
  if (!s) return;
  if (!confirm(`সূরা ${s.bn}-এর ${offlineVoiceLabel(voice)} অফলাইন ডাউনলোড মুছে ফেলবে? পরে আবার ডাউনলোড করা যাবে।`)) return;
  const otherVoice = voice === "female" ? "male" : "female";
  const otherVoiceRemains = !!offlineEntry(n, otherVoice);
  const othersRemain = Object.keys(offlineState).some((k) => k !== offlineKey(n, voice));
  const keepBismillah = othersRemain && n !== 9;
  const cache = await caches.open(OFFLINE_CACHE);
  const audioCache = await caches.open("akkhorik-quran-audio-v2").catch(() => null);
  if (!otherVoiceRemains) {
    await cache.delete(offlineDataUrl(n));
    await cache.delete(offlineChapterUrl(n));
  }
  for (const item of offlineUrlsFor(s, null, voice)) {
    if (otherVoiceRemains && !item.url.includes(bnVoiceDir(voice))) continue;
    if (keepBismillah && /001001\.mp3$/.test(item.url)) continue;
    await cache.delete(item.url);
    if (audioCache) await audioCache.delete(item.url).catch(() => {});
    if (item.fallback) await cache.delete(item.fallback);
  }
  // Remove cached word audio for this surah too (QA bug 6), plus this
  // voice's old echo-set files for the surah (pre-v3.52.38 downloads).
  try {
    const oldDir = voice === "female" ? "bn-aria-echo92" : "bn-helio-echo92";
    const oldPrefix = `/audio/${oldDir}/${String(n).padStart(3, "0")}`;
    for (const c of [cache, audioCache]) {
      if (!c) continue;
      for (const req of await c.keys())
        if (req.url.includes(oldPrefix) &&
            !(keepBismillah && /001001\.mp3$/.test(req.url)))
          await c.delete(req);
    }
    if (!otherVoiceRemains) {
    for (const req of await cache.keys())
      if (new RegExp(`/wbw/${String(n).padStart(3,'0')}_\\d+_\\d+\\.mp3$`).test(req.url))
        await cache.delete(req);
    if (audioCache) for (const req of await audioCache.keys())
      if (new RegExp(`/wbw/${String(n).padStart(3,'0')}_\\d+_\\d+\\.mp3$`).test(req.url))
        await audioCache.delete(req);
    }
  } catch (e) {}
  delete offlineState[offlineKey(n, voice)];
  saveOfflineState();
  renderOfflinePanel();
}
async function downloadAllOffline() {
  if (offlineAllJob) return;
  const voice = offlineVoice;
  const todo = surahs.filter((s) => { const st = offlineEntry(s.n, voice); return !st || st.failed > 0 || !st.wordAudio || offlineStale(st); });
  if (!todo.length) { alert(`সব সূরার ${offlineVoiceLabel(voice)} ডাউনলোড করা আছে।`); return; }
  const est = todo.reduce((sum, s) => sum + offlineEstBytes(s), 0);
  const ok = confirm(
    `সব সূরার ${offlineVoiceLabel(voice)} (${bnNum(todo.length)}টি বাকি) ডাউনলোড করলে আনুমানিক ${formatBytesBn(est)} জায়গা লাগবে এবং অনেক সময় লাগতে পারে। ` +
    `Wi-Fi দিয়ে করা ভালো, ফোনে যথেষ্ট জায়গা আছে কিনা দেখে নাও। মাঝখানে বাতিল করা যাবে, ডাউনলোড হওয়া সূরাগুলো থেকে যাবে। শুরু করবে?`);
  if (!ok) return;
  offlineAllJob = { cancelled: false, current: null, voice };
  renderOfflinePanel();
  let failedSurahs = 0;
  for (const s of todo) {
    if (offlineAllJob.cancelled) break;
    offlineAllJob.current = s.n;
    const ok = await downloadSurahOffline(s.n, { quiet: true, voice });
    if (!ok && !offlineAllJob.cancelled) failedSurahs++;
  }
  const wasCancelled = offlineAllJob.cancelled;
  offlineAllJob = null;
  renderOfflinePanel();
  if (!wasCancelled && failedSurahs)
    alert(`${bnNum(failedSurahs)}টি সূরার ডাউনলোড পুরো হয়নি — তালিকায় ⚠ চিহ্নে বাকি ফাইলের সংখ্যা দেখা যাবে। আবার ডাউনলোড চাপলে বাকিগুলো থেকে শুরু হবে।`);
}
function cancelOffline(n, voice = offlineVoice) {
  const job = offlineJobs.get(offlineKey(n, voice));
  if (job) job.controller.abort();
}

/* ---------- Tafsir download (v3.42.0) ----------
   Per-surah or all-surah download of a chosen Bengali tafsir into the
   data cache (data/tafsir-{id}-{surah}.json), read offline by the
   tafsir popup in app.js. TAFSIR_LIST / selectedTafsirId /
   tafsirChapterUrl are app.js globals, touched only at render/click
   time after app.js has run. */
let tafsirOfflineState = {};
try { tafsirOfflineState = JSON.parse(localStorage.getItem("aq-tafsir-offline") || "{}") || {}; } catch (e) { tafsirOfflineState = {}; }
const tafsirJobs = new Set(); // "id:surah"
let tafsirAllJob = null; // {cancelled, ids, done, total, failed, current}
let tafsirSurahJob = null; // {n, ids, done, total, current} per-surah multi download
let offlineTab = "audio"; // "audio" | "tafsir" — top tabs in the panel (v3.42.3)
/* v3.42.5: multi-select — tick any of the four tafsirs, or "সব তাফসির"
   for all of them; a surah download then fetches every ticked tafsir. */
let tafsirDlIds = null;
try {
  const saved = JSON.parse(localStorage.getItem("aq-tafsir-dl-selected") || "null");
  if (Array.isArray(saved)) tafsirDlIds = saved.map(Number);
} catch (e) {}
function tafsirDlMetas() {
  if (!tafsirDlIds) tafsirDlIds = [selectedTafsirId()];
  tafsirDlIds = tafsirDlIds.filter((id) => TAFSIR_LIST.some((t) => t.id === id));
  return TAFSIR_LIST.filter((t) => tafsirDlIds.includes(t.id));
}
function saveTafsirDlSelection() {
  try { localStorage.setItem("aq-tafsir-dl-selected", JSON.stringify(tafsirDlIds || [])); } catch (e) {}
}
function saveTafsirOfflineState() {
  try { localStorage.setItem("aq-tafsir-offline", JSON.stringify(tafsirOfflineState)); } catch (e) {}
}
async function downloadTafsirSurah(id, n, quiet) {
  const key = `${id}:${n}`;
  if (tafsirJobs.has(key)) return false;
  if (!("caches" in window)) { if (!quiet) alert("এই ব্রাউজারে অফলাইন ডাউনলোড সাপোর্ট করে না।"); return false; }
  tafsirJobs.add(key); renderOfflinePanel();
  try {
    if (navigator.storage && navigator.storage.persist)
      navigator.storage.persist().catch(() => {});
    const res = await fetch(`https://api.quran.com/api/v4/tafsirs/${id}/by_chapter/${n}?per_page=300`);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const t = {};
    ((await res.json()).tafsirs || []).forEach((x) => {
      t[String(Number(x.verse_key.split(":")[1]))] = x.text || "";
    });
    if (!Object.values(t).some(Boolean)) throw new Error("empty");
    const blob = new Blob([JSON.stringify({ n, id, t })], { type: "application/json" });
    const cache = await caches.open("akkhorik-quran-data-v1");
    await cache.put(tafsirChapterUrl(id, n),
      new Response(blob, { headers: { "Content-Type": "application/json" } }));
    if (!tafsirOfflineState[id]) tafsirOfflineState[id] = {};
    tafsirOfflineState[id][n] = { at: Date.now(), bytes: blob.size };
    saveTafsirOfflineState();
    return true;
  } catch (e) {
    if (!quiet) alert("তাফসির ডাউনলোড হয়নি। ইন্টারনেট সংযোগ আর ফোনে জায়গা আছে কিনা দেখে আবার চেষ্টা করো।");
    return false;
  } finally {
    tafsirJobs.delete(key); renderOfflinePanel();
  }
}
/* Download every ticked tafsir for one surah (skipping ones already saved),
   showing progress per tafsir. */
async function downloadTafsirSurahMulti(n) {
  if (tafsirSurahJob || tafsirAllJob) return;
  const metas = tafsirDlMetas();
  if (!metas.length) { alert("আগে অন্তত একটা তাফসির সিলেক্ট করো।"); return; }
  const todo = metas.filter((m) => !(tafsirOfflineState[m.id] || {})[n]);
  if (!todo.length) return;
  tafsirSurahJob = { n, done: 0, total: todo.length, current: "" };
  renderOfflinePanel();
  let failed = 0;
  for (const m of todo) {
    tafsirSurahJob.current = m.bn;
    renderOfflinePanel();
    const okOne = await downloadTafsirSurah(m.id, n, true);
    if (!okOne) failed++;
    tafsirSurahJob.done++;
    renderOfflinePanel();
  }
  tafsirSurahJob = null;
  renderOfflinePanel();
  if (failed)
    alert(`${bnNum(failed)}টি তাফসির আসেনি। ইন্টারনেট দেখে আবার ডাউনলোড চাপলে বাকিগুলো থেকে শুরু হবে।`);
}
async function deleteTafsirSurahMulti(n) {
  const metas = tafsirDlMetas().filter((m) => (tafsirOfflineState[m.id] || {})[n]);
  if (!metas.length) return;
  const s = surahs.find((x) => x.n === n);
  if (!confirm(`সূরা ${s ? s.bn : n}-এর সিলেক্ট করা তাফসির ডাউনলোড মুছে ফেলবে?\n${metas.map((m) => "• " + m.bn).join("\n")}\nপরে আবার ডাউনলোড করা যাবে।`)) return;
  try {
    const cache = await caches.open("akkhorik-quran-data-v1");
    for (const m of metas) await cache.delete(tafsirChapterUrl(m.id, n));
  } catch (e) {}
  metas.forEach((m) => { if (tafsirOfflineState[m.id]) delete tafsirOfflineState[m.id][n]; });
  saveTafsirOfflineState();
  renderOfflinePanel();
}
async function downloadAllTafsir() {
  if (tafsirAllJob || tafsirSurahJob) return;
  const metas = tafsirDlMetas();
  if (!metas.length) { alert("আগে অন্তত একটা তাফসির সিলেক্ট করো।"); return; }
  const todo = [];
  metas.forEach((m) => surahs.forEach((s) => {
    if (!(tafsirOfflineState[m.id] || {})[s.n]) todo.push({ meta: m, s });
  }));
  if (!todo.length) { alert("সিলেক্ট করা সব তাফসিরের সব সূরাই ডাউনলোড করা আছে।"); return; }
  const est = todo.reduce((sum, x) => sum + x.s.ayahs * x.meta.estPerAyah, 0);
  const ok = confirm(
    `সিলেক্ট করা তাফসির (${metas.map((m) => m.bn).join(", ")}): বাকি ${bnNum(todo.length)}টি ডাউনলোডে আনুমানিক ${formatBytesBn(est)} জায়গা লাগবে। ` +
    `Wi-Fi দিয়ে করা ভালো। মাঝখানে বাতিল করা যাবে, ডাউনলোড হওয়াগুলো থেকে যাবে। শুরু করবে?`);
  if (!ok) return;
  tafsirAllJob = { cancelled: false, done: 0, total: todo.length, failed: 0, current: "" };
  renderOfflinePanel();
  for (const x of todo) {
    if (tafsirAllJob.cancelled) break;
    tafsirAllJob.current = `${x.meta.bn} · সূরা ${x.s.bn}`;
    renderOfflinePanel();
    const okOne = await downloadTafsirSurah(x.meta.id, x.s.n, true);
    if (!okOne) tafsirAllJob.failed++;
    tafsirAllJob.done++;
    renderOfflinePanel();
  }
  const failed = tafsirAllJob.failed, cancelled = tafsirAllJob.cancelled;
  tafsirAllJob = null;
  renderOfflinePanel();
  if (failed && !cancelled)
    alert(`${bnNum(failed)}টি তাফসির আসেনি। ইন্টারনেট দেখে আবার ডাউনলোড চাপলে বাকিগুলো থেকে শুরু হবে।`);
}
function tafsirDownloadSectionHtml() {
  const metas = tafsirDlMetas();
  const allChecked = metas.length === TAFSIR_LIST.length;
  const checkRows = `
    <label class="tafsir-check all">
      <input type="checkbox" id="tafsirCheckAll" ${allChecked ? "checked" : ""}>
      <span>সব তাফসির</span><small>${bnNum(TAFSIR_LIST.length)}টি তাফসিরই নামবে</small>
    </label>` + TAFSIR_LIST.map((t) => {
    const doneCount = Object.keys(tafsirOfflineState[t.id] || {}).length;
    return `<label class="tafsir-check">
      <input type="checkbox" data-tafsir-check="${t.id}" ${tafsirDlIds.includes(t.id) ? "checked" : ""}>
      <span>${esc(t.bn)} (বাংলা)</span><small>ডাউনলোড করা ${bnNum(doneCount)} / ${bnNum(114)} সূরা</small>
    </label>`;
  }).join("");
  const allPct = tafsirAllJob && tafsirAllJob.total
    ? Math.round((tafsirAllJob.done / tafsirAllJob.total) * 100) : 0;
  const summaries = metas.map((m) => {
    const doneMap = tafsirOfflineState[m.id] || {};
    const used = Object.values(doneMap).reduce((sum, v) => sum + (v.bytes || 0), 0);
    return `<p class="offline-summary">${esc(m.bn)}: ডাউনলোড করা <strong>${bnNum(Object.keys(doneMap).length)} / ${bnNum(114)} সূরা</strong>${used ? ` · <strong>${formatBytesBn(used)}</strong>` : ""}</p>`;
  }).join("");
  const rows = surahs.map((s) => {
    const doneMetas = metas.filter((m) => (tafsirOfflineState[m.id] || {})[s.n]);
    const missing = metas.filter((m) => !(tafsirOfflineState[m.id] || {})[s.n]);
    const usedBytes = doneMetas.reduce((sum, m) => sum + (tafsirOfflineState[m.id][s.n].bytes || 0), 0);
    const busyHere = (tafsirSurahJob && tafsirSurahJob.n === s.n) ||
      metas.some((m) => tafsirJobs.has(`${m.id}:${s.n}`));
    let action, stateHtml;
    if (!metas.length) {
      stateHtml = `<span class="offline-state">আগে উপরে তাফসির সিলেক্ট করো</span>`;
      action = `<button class="act-btn offline-btn" type="button" disabled>⬇ তাফসির</button>`;
    } else if (busyHere) {
      const cur = tafsirSurahJob && tafsirSurahJob.n === s.n
        ? `${esc(tafsirSurahJob.current)} (${bnNum(tafsirSurahJob.done + 1)}/${bnNum(tafsirSurahJob.total)})`
        : metas.filter((m) => tafsirJobs.has(`${m.id}:${s.n}`)).map((m) => esc(m.bn)).join(", ");
      stateHtml = `<span class="offline-state downloading">তাফসির ডাউনলোড হচ্ছে… ${cur}</span>`;
      action = `<button class="act-btn offline-btn" type="button" disabled>অপেক্ষা করো</button>`;
    } else if (!missing.length) {
      stateHtml = `<span class="offline-state done">✓ সিলেক্ট করা ${bnNum(metas.length)}টি তাফসিরই ডাউনলোড করা · ${formatBytesBn(usedBytes)}</span>`;
      action = `<button class="act-btn offline-btn" data-tafsir-delete="${s.n}" type="button" ${tafsirAllJob ? "disabled" : ""}>মুছে ফেলো</button>`;
    } else if (doneMetas.length) {
      const est = missing.reduce((sum, m) => sum + s.ayahs * m.estPerAyah, 0);
      stateHtml = `<span class="offline-state">✓ ${bnNum(doneMetas.length)}/${bnNum(metas.length)} তাফসির ডাউনলোড করা · বাকি: ${missing.map((m) => esc(m.bn)).join(", ")} · আনুমানিক ${formatBytesBn(est)}</span>`;
      action = `<button class="act-btn offline-btn primary" data-tafsir-dl="${s.n}" type="button" ${tafsirAllJob || tafsirSurahJob ? "disabled" : ""}>⬇ বাকি তাফসির</button>`;
    } else {
      const est = metas.reduce((sum, m) => sum + s.ayahs * m.estPerAyah, 0);
      stateHtml = `<span class="offline-state">আনুমানিক ${formatBytesBn(est)}${metas.length > 1 ? ` · ${bnNum(metas.length)}টি তাফসির` : ""}</span>`;
      action = `<button class="act-btn offline-btn primary" data-tafsir-dl="${s.n}" type="button" ${tafsirAllJob || tafsirSurahJob ? "disabled" : ""}>⬇ তাফসির</button>`;
    }
    return `<li class="offline-row">
      <span class="surah-num" data-n="${bnNum(s.n)}">${bnNum(s.n)}</span>
      <span class="offline-main">
        <span class="offline-name">সূরা ${esc(s.bn)}${s.meaning ? ` <span class="surah-meaning">— ${esc(s.meaning)}</span>` : ""} <small>${bnNum(s.ayahs)} আয়াত</small></span>
        ${stateHtml}
      </span>${action}</li>`;
  }).join("");
  return `
    <h3 class="offline-head">তাফসির ডাউনলোড</h3>
    <p class="offline-intro">যেই সূরার তাফসির ডাউনলোড করে রাখবে, নেট না থাকলেও ওই সূরার তাফসির পড়া যাবে। কোন কোন তাফসির নামাবে টিক দিয়ে বেছে নাও — “সব তাফসির” টিক দিলে সূরায় ক্লিক করলেই সব তাফসির নামবে:</p>
    <div class="tafsir-checks">${checkRows}</div>
    <div class="offline-top">
      ${tafsirAllJob
        ? `<button class="act-btn offline-all" id="tafsirCancelAllBtn" type="button">✕ তাফসির ডাউনলোড বাতিল করো</button>
           <p class="offline-summary">ডাউনলোড হচ্ছে… ${bnNum(tafsirAllJob.done)} / ${bnNum(tafsirAllJob.total)} (${bnNum(allPct)}%)${tafsirAllJob.current ? ` · ${esc(tafsirAllJob.current)}` : ""}</p>
           <span class="offline-bar"><span style="width:${allPct}%"></span></span>`
        : `<button class="act-btn offline-all primary" id="tafsirAllBtn" type="button" ${metas.length ? "" : "disabled"}>⬇ সব সূরার সিলেক্ট করা তাফসির ডাউনলোড করো</button>`}
      ${summaries}
    </div>
    <ul class="offline-list">${rows}</ul>`;
}
function bindTafsirDownloadSection(box) {
  const allBox = box.querySelector("#tafsirCheckAll");
  if (allBox) allBox.addEventListener("change", (e) => {
    tafsirDlIds = e.target.checked ? TAFSIR_LIST.map((t) => t.id) : [];
    saveTafsirDlSelection();
    renderOfflinePanel();
  });
  box.querySelectorAll("[data-tafsir-check]").forEach((c) =>
    c.addEventListener("change", () => {
      const id = Number(c.dataset.tafsirCheck);
      tafsirDlIds = c.checked
        ? [...new Set([...(tafsirDlIds || []), id])]
        : (tafsirDlIds || []).filter((x) => x !== id);
      saveTafsirDlSelection();
      renderOfflinePanel();
    }));
  const allBtn = box.querySelector("#tafsirAllBtn");
  if (allBtn) allBtn.addEventListener("click", () => downloadAllTafsir());
  const cancelAll = box.querySelector("#tafsirCancelAllBtn");
  if (cancelAll) cancelAll.addEventListener("click", () => {
    if (tafsirAllJob) tafsirAllJob.cancelled = true;
  });
  box.querySelectorAll("[data-tafsir-dl]").forEach((b) =>
    b.addEventListener("click", () => downloadTafsirSurahMulti(Number(b.dataset.tafsirDl))));
  box.querySelectorAll("[data-tafsir-delete]").forEach((b) =>
    b.addEventListener("click", () => deleteTafsirSurahMulti(Number(b.dataset.tafsirDelete))));
}

function renderOfflinePanel() {
  const box = document.getElementById("offlinePanel");
  if (!box || box.classList.contains("hidden") || !surahs.length) return;
  const voiceEntries = surahs.map((s) => offlineEntry(s.n)).filter(Boolean);
  const doneCount = voiceEntries.filter((v) => !v.failed && v.wordAudio && !offlineStale(v)).length;
  const usedBytes = voiceEntries.reduce((sum, v) => sum + (v.bytes || 0), 0);
  const rows = surahs.map((s) => {
    const st = offlineEntry(s.n);
    const job = offlineJobs.get(offlineKey(s.n));
    const bnCount = offlineBnAyahs(s);
    const bnNote = bnCount === s.ayahs
      ? `${offlineVoiceLabel()} বাংলা অডিওসহ`
      : bnCount > 0 ? `বাংলা অডিও ${bnNum(bnCount)} আয়াতে` : "বাংলা অডিও এখনো যোগ হয়নি";
    let action, stateHtml;
    if (job) {
      const pct = job.total ? Math.round((job.done / job.total) * 100) : 0;
      stateHtml = `<span class="offline-state downloading">ডাউনলোড হচ্ছে… ${bnNum(pct)}%</span>
        <span class="offline-bar"><span style="width:${pct}%"></span></span>`;
      action = `<button class="act-btn offline-btn" data-offline-cancel="${s.n}" type="button">বাতিল</button>`;
    } else if (offlineStale(st)) {
      stateHtml = `<span class="offline-state">⚠ নতুন ইকো-ছাড়া কণ্ঠের অডিও বাকি · ${formatBytesBn(st.bytes)}</span>`;
      action = `<button class="act-btn offline-btn primary" data-offline-dl="${s.n}" type="button" ${offlineAllJob ? "disabled" : ""}>⬇ নতুন কণ্ঠ ডাউনলোড</button>
        <button class="act-btn offline-btn" data-offline-delete="${s.n}" type="button">মুছে ফেলো</button>`;
    } else if (st && (st.failed > 0 || !st.wordAudio)) {
      stateHtml = `<span class="offline-state">⚠ ${st.failed > 0
        ? `${bnNum(st.failed)}টি ফাইল বাকি` : "শব্দের অডিও বাকি"} · ${formatBytesBn(st.bytes)}</span>`;
      action = `<button class="act-btn offline-btn primary" data-offline-dl="${s.n}" type="button" ${offlineAllJob ? "disabled" : ""}>⬇ বাকিটা ডাউনলোড</button>
        <button class="act-btn offline-btn" data-offline-delete="${s.n}" type="button">মুছে ফেলো</button>`;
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
        <span class="offline-name">সূরা ${esc(s.bn)}${s.meaning ? ` <span class="surah-meaning">— ${esc(s.meaning)}</span>` : ""} <small>${bnNum(s.ayahs)} আয়াত · ${bnNote}</small></span>
        ${stateHtml}
      </span>${action}</li>`;
  }).join("");
  const tabsHtml = `<div class="offline-tabs" role="tablist">
      <button class="offline-tab${offlineTab === "audio" ? " active" : ""}" data-offline-tab="audio" type="button" role="tab" aria-selected="${offlineTab === "audio"}">⬇ অডিও ডাউনলোড</button>
      <button class="offline-tab${offlineTab === "tafsir" ? " active" : ""}" data-offline-tab="tafsir" type="button" role="tab" aria-selected="${offlineTab === "tafsir"}">⬇ তাফসির ডাউনলোড</button>
    </div>`;
  if (offlineTab === "tafsir") {
    box.innerHTML = tabsHtml + tafsirDownloadSectionHtml();
    box.querySelectorAll("[data-offline-tab]").forEach((b) =>
      b.addEventListener("click", () => { offlineTab = b.dataset.offlineTab; renderOfflinePanel(); }));
    bindTafsirDownloadSection(box);
    return;
  }
  box.innerHTML = tabsHtml + `
    <div class="offline-tabs" role="group" aria-label="বাংলা কণ্ঠ বেছে ডাউনলোড">
      <button class="offline-tab${offlineVoice === "male" ? " active" : ""}" data-offline-voice="male" type="button" aria-pressed="${offlineVoice === "male"}">ছেলে কণ্ঠ ডাউনলোড</button>
      <button class="offline-tab${offlineVoice === "female" ? " active" : ""}" data-offline-voice="female" type="button" aria-pressed="${offlineVoice === "female"}">মেয়ে কণ্ঠ ডাউনলোড</button>
    </div>
    <p class="offline-intro">ডাউনলোড করা সূরা নেটওয়ার্ক ছাড়াই পড়া ও শোনা যাবে — লেখা, অনুবাদ, শব্দে শব্দে অর্থ আর অডিওসহ। উপরে কণ্ঠ বেছে নাও: ছেলে ও মেয়ে কণ্ঠ আলাদা আলাদা ডাউনলোড হবে, একটা ডাউনলোড করলে অন্যটা হবে না। এখন দেখাচ্ছে <strong>${offlineVoiceLabel()}</strong> ডাউনলোডের অবস্থা।</p>
    <div class="offline-top">
      ${offlineAllJob
        ? `<button class="act-btn offline-all" id="offlineCancelAllBtn" type="button">✕ সব ডাউনলোড বাতিল করো</button>`
        : `<button class="act-btn offline-all primary" id="offlineAllBtn" type="button">⬇ সব সূরার ${offlineVoiceLabel()} ডাউনলোড করো</button>`}
      <p class="offline-summary">${offlineVoiceLabel()} ডাউনলোড করা: <strong>${bnNum(doneCount)} / ${bnNum(114)} সূরা</strong>${usedBytes ? ` · জায়গা নিয়েছে আনুমানিক <strong>${formatBytesBn(usedBytes)}</strong>` : ""}</p>
    </div>
    <ul class="offline-list">${rows}</ul>`;
  box.querySelectorAll("[data-offline-voice]").forEach((b) =>
    b.addEventListener("click", () => {
      offlineVoice = b.dataset.offlineVoice;
      bnVoice = offlineVoice;
      localStorage.setItem("aq-bn-voice", bnVoice);
      if (typeof updatePlayerUi === "function") updatePlayerUi();
      renderOfflinePanel();
    }));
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
  box.querySelectorAll("[data-offline-tab]").forEach((b) =>
    b.addEventListener("click", () => { offlineTab = b.dataset.offlineTab; renderOfflinePanel(); }));
  box.querySelectorAll("[data-offline-delete]").forEach((b) =>
    b.addEventListener("click", () => deleteSurahOffline(Number(b.dataset.offlineDelete))));
}
// Sidebar entry (button exists in index.html; app.js defines openPanel).
document.getElementById("offlineToggleBtn")
  .addEventListener("click", () => { offlineTab = "audio"; openPanel("offline"); renderOfflinePanel(); });
document.getElementById("tafsirOfflineToggleBtn")
  .addEventListener("click", () => { offlineTab = "tafsir"; openPanel("offline"); renderOfflinePanel(); });

/* ---------- First-open full offline save (v3.33.0) ----------
   On first open (and every open until complete) the whole app data —
   shell, fonts, all 114 surahs (Arabic, translations, word-by-word)
   — is saved into Cache Storage with a progress banner. Tafsir is
   net-dependent by the user's choice (v3.40.0): fetched per ayah on
   tap, never preloaded.
   Audio is excluded; it stays in the per-surah download above.
   Already-saved files are skipped, so an interrupted save resumes. */
const DATA_CACHE = "akkhorik-quran-data-v1";
const OFFLINE_SHELL = ["./", "index.html", "styles.css", "app.js", "literal.js", "literal-en.js", "literal-89-92.js", "literal-85-88.js", "literal-81-84.js", "literal-77-80.js", "literal-73-76.js", "literal-69-72.js", "literal-65-68.js", "literal-61-64.js", "literal-57-60.js", "literal-55-56.js", "literal-53-54.js", "literal-49-52.js", "literal-45-48.js", "literal-43-44.js", "literal-41-42.js", "literal-39-40.js", "literal-38.js", "literal-37.js", "literal-36.js", "literal-34-35.js", "literal-31-33.js", "literal-29-30.js", "literal-27-28.js", "literal-26.js", "literal-24-25.js", "literal-22-23.js", "literal-20-21.js", "literal-18-19.js", "literal-16-17.js", "literal-13-15.js", "literal-11-12.js", "literal-9-10.js", "literal-7-8.js", "literal-5-6.js", "literal-3-4.js", "literal-2.js", "literal-beautiful.js", "copy.js", "share.js", "difference.js", "difference-2.js", "difference-3.js", "difference-4.js", "difference-5.js", "difference-6.js", "difference-7.js", "difference-8.js", "difference-9.js", "difference-10.js", "difference-11.js", "difference-12.js", "difference-13.js", "difference-14.js", "difference-15.js", "difference-16.js", "difference-17.js", "difference-18.js", "difference-19.js", "difference-20.js", "difference-21.js", "difference-22.js", "difference-23.js", "difference-24.js", "difference-25.js", "difference-26.js", "difference-27.js", "difference-28.js", "difference-29.js", "difference-30.js", "difference-31.js", "difference-32.js", "difference-33.js", "difference-34.js", "difference-35.js", "difference-36.js", "difference-37.js", "audio-parts.js", "progress-update.js", "bookmarks.js", "offline.js", "surahs-data.js", "lemma-data.js", "surahs.json", "manifest.json", "icon.svg"];
const OFFLINE_FONTS = [
  "https://verses.quran.foundation/fonts/quran/hafs/nastaleeq/indopak/indopak-nastaleeq-waqf-lazim-v4.2.1.woff2",
  "https://verses.quran.foundation/fonts/quran/hafs/nastaleeq/indopak/indopak-nastaleeq-waqf-lazim-v4.2.1.woff",
  "https://fonts.gstatic.com/s/notosansbengali/v33/Cn-fJsCGWQxOjaGwMQ6fIiMywrNJIky6nvd8BjzVMvJx2mc4I3mYrtU3_I-n.woff2",
];
const GOOGLE_FONTS_CSS =
  "https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;500;600;700" +
  "&family=Noto+Sans+Bengali:wght@500;600;700" +
  "&family=Noto+Serif+Bengali:wght@600;700;800" +
  "&family=Playfair+Display:ital,wght@0,700;0,800;1,700&display=swap";
let offlineDataJob = null;

function offlineDataBanner() {
  let el = document.getElementById("offlineDataBanner");
  if (!el) {
    el = document.createElement("div");
    el.id = "offlineDataBanner";
    el.className = "offline-data-banner hidden";
    el.setAttribute("role", "status");
    el.innerHTML = `<p class="odb-text"></p>
      <span class="offline-bar odb-bar"><span></span></span>
      <button class="act-btn odb-retry hidden" type="button">আবার চেষ্টা করো</button>`;
    document.body.appendChild(el);
    el.querySelector(".odb-retry").addEventListener("click", () => ensureOfflineData(true));
  }
  return el;
}
function showOfflineDataProgress(done, total, failed) {
  const el = offlineDataBanner();
  const pct = total ? Math.round((done / total) * 100) : 0;
  el.classList.remove("hidden");
  el.querySelector(".odb-text").textContent = failed
    ? `অফলাইন ডাটা পুরো সেভ হয়নি (${bnNum(done)}/${bnNum(total)}) — ইন্টারনেট এলে আবার চেষ্টা হবে।`
    : `অফলাইনের জন্য ডাটা সেভ হচ্ছে… ${bnNum(pct)}% (${bnNum(done)}/${bnNum(total)}) — অ্যাপটা একটু খোলা রাখো।`;
  el.querySelector(".odb-bar span").style.width = pct + "%";
  el.querySelector(".odb-retry").classList.toggle("hidden", !failed);
  if (failed) setTimeout(() => el.classList.add("hidden"), 12000);
}
/* Compact one surah's API verses into the bundled-row format that
   expandBundledSurah (app.js) reads back. */
function compactSurahVerses(bnVerses, enVerses) {
  const enWords = {};
  (enVerses || []).forEach((v) => {
    enWords[v.verse_number] = (v.words || [])
      .filter((w) => w.char_type_name === "word")
      .map((w) => (w.translation && w.translation.text) || "");
  });
  const clean = (t) => String(t || "")
    .replace(/<sup[^>]*>.*?<\/sup>/g, "").replace(/<[^>]+>/g, "").trim();
  return {
    v: bnVerses.map((v) => {
      const trans = {};
      (v.translations || []).forEach((t) => { trans[t.resource_id] = clean(t.text); });
      const ew = enWords[v.verse_number] || [];
      let wi = 0;
      const words = (v.words || [])
        .filter((w) => w.char_type_name === "word")
        .map((w) => [w.text_indopak || w.text_uthmani || "", w.text_uthmani || "",
          (w.translation && w.translation.text) || "", ew[wi++] || ""]);
      return [v.verse_number, v.text_indopak_nastaleeq || "",
        (v.text_uthmani || "").trim(), trans[161] || "", trans[20] || "", words];
    }),
  };
}
async function saveSurahDataOffline(n, cache) {
  const base = `https://api.quran.com/api/v4/verses/by_chapter/${n}` +
    `?words=true&per_page=300&translations=161,20` +
    `&fields=text_indopak_nastaleeq,text_uthmani&word_fields=text_indopak,text_uthmani`;
  const [bnRes, enRes] = await Promise.all([
    fetch(base + "&language=bn"), fetch(base + "&language=en"),
  ]);
  if (!bnRes.ok || !enRes.ok) throw new Error("API HTTP");
  const compact = { n, ...compactSurahVerses(
    (await bnRes.json()).verses, (await enRes.json()).verses) };
  const blob = new Blob([JSON.stringify(compact)], { type: "application/json" });
  await cache.put(new URL(`data/surah-${n}.json`, location.href).href,
    new Response(blob, { headers: { "Content-Type": "application/json" } }));
  return blob.size;
}
async function saveTafsirDataOffline(n, cache) {
  const res = await fetch(
    `https://api.quran.com/api/v4/tafsirs/164/by_chapter/${n}?per_page=300`);
  if (!res.ok) throw new Error("API HTTP");
  const t = {};
  ((await res.json()).tafsirs || []).forEach((x) => {
    t[String(Number(x.verse_key.split(":")[1]))] = x.text || "";
  });
  const blob = new Blob([JSON.stringify({ n, t })], { type: "application/json" });
  await cache.put(new URL(`data/tafsir-${n}.json`, location.href).href,
    new Response(blob, { headers: { "Content-Type": "application/json" } }));
  return blob.size;
}
async function ensureOfflineData(force) {
  if (offlineDataJob) return offlineDataJob;
  if (!navigator.onLine) return false; // offline: never hang on fetches; "online" event retries
  if (!("caches" in window)) return false;
  offlineDataJob = (async () => {
    try {
      if (navigator.storage && navigator.storage.persist)
        navigator.storage.persist().catch(() => {});
      const dataCache = await caches.open(DATA_CACHE);
      const shellCache = await caches.open("akkhorik-quran-v" + APP_VERSION).catch(() => null);
      // Work list of async tasks; already-saved items count as done, so
      // an interrupted first-open save resumes where it stopped.
      const tasks = [];
      for (let n = 1; n <= 114; n++) {
        tasks.push({
          url: new URL(`data/surah-${n}.json`, location.href).href, cache: dataCache,
          run: () => saveSurahDataOffline(n, dataCache),
        });
      }
      OFFLINE_FONTS.concat([GOOGLE_FONTS_CSS]).forEach((url) => tasks.push({
        url, cache: dataCache,
        run: async () => {
          const res = await fetch(url);
          if (!res.ok) throw new Error("HTTP " + res.status);
          const blob = await res.blob();
          if (!blob.size) throw new Error("empty");
          await dataCache.put(url, new Response(blob, {
            headers: { "Content-Type": blob.type || "application/octet-stream" },
          }));
          if (url === GOOGLE_FONTS_CSS) {
            const css = await blob.text();
            const fontUrls = [...new Set(
              [...css.matchAll(/url\((https:[^)]+)\)/g)].map((m) => m[1]))];
            for (const fu of fontUrls) {
              if (await dataCache.match(fu)) continue;
              const fres = await fetch(fu);
              if (fres.ok) await dataCache.put(fu, fres);
            }
          }
          return blob.size;
        },
      }));
      if (shellCache)
        OFFLINE_SHELL.forEach((p) => {
          const url = new URL(p, location.href).href;
          tasks.push({
            url, cache: shellCache,
            run: async () => {
              const res = await fetch(url);
              if (!res.ok) throw new Error("HTTP " + res.status);
              await shellCache.put(url, res.clone());
              return (await res.blob()).size;
            },
          });
        });
      let done = 0, failed = 0, bytes = 0;
      const total = tasks.length;
      const missing = [];
      for (const t of tasks) {
        if (await t.cache.match(t.url, { ignoreSearch: true })) done++;
        else missing.push(t);
      }
      if (!missing.length) {
        try { localStorage.setItem("aq-offline-data",
          JSON.stringify({ done: total, total, at: Date.now() })); } catch (e) {}
        return true; // already fully saved: stay silent
      }
      showOfflineDataProgress(done, total, false);
      let next = 0;
      async function worker() {
        while (next < missing.length) {
          const t = missing[next++];
          try { bytes += await t.run(); done++; }
          catch (e) { failed++; }
          if ((done + failed) % 3 === 0 || done + failed >= total)
            showOfflineDataProgress(done, total, false);
        }
      }
      await Promise.all(Array.from({ length: 6 }, worker));
      if (failed) { showOfflineDataProgress(done, total, true); return false; }
      try { localStorage.setItem("aq-offline-data",
        JSON.stringify({ done, total, bytes, at: Date.now() })); } catch (e) {}
      const el = offlineDataBanner();
      el.querySelector(".odb-text").textContent =
        "✓ অফলাইন ডাটা সেভ হয়ে গেছে — এখন নেট ছাড়াই পুরো অ্যাপ চলবে (অডিও ছাড়া)।";
      el.querySelector(".odb-bar span").style.width = "100%";
      setTimeout(() => el.classList.add("hidden"), 6000);
      return true;
    } catch (e) {
      return false;
    } finally {
      offlineDataJob = null;
    }
  })();
  return offlineDataJob;
}
window.addEventListener("online", () => ensureOfflineData());
