// Ayah sharing helpers — pure functions, unit-testable in Node.
// Audio kinds: "bn" (Only Bangla), "ar" (Only Arabic),
// "both" (Arabic then Bengali merged into one MP3).
(function (global) {
  "use strict";
  var KIND_SUFFIX = { bn: "Bangla", ar: "Arabic", both: "Arabic-Bangla" };
  function shareFileName(surah, ayah, kind) {
    return "Surah-" + surah + "-Ayah-" + ayah + "-" + (KIND_SUFFIX[kind] || kind) + ".mp3";
  }
  // Strip ID3v2 (head) and ID3v1 (tail) tags from an MP3 buffer.
  // Bengali TTS files carry ID3 tags; left mid-file they make some
  // receiving apps reject or truncate the merged file (v2.4.1 fix).
  function stripId3(buf) {
    var bytes = new Uint8Array(buf);
    var start = 0, end = bytes.length;
    if (bytes.length > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) { // "ID3"
      var size = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) |
                 ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
      start = 10 + size + ((bytes[5] & 0x10) ? 10 : 0); // optional footer
      if (start > bytes.length) start = 0;
    }
    if (end - start > 128 && bytes[end - 128] === 0x54 && bytes[end - 127] === 0x41 &&
        bytes[end - 126] === 0x47) end -= 128; // "TAG"
    return bytes.subarray(start, end);
  }
  // Concatenate MP3 byte chunks in order, tags stripped. NOTE: only safe
  // when all chunks share sample rate/bitrate. Arabic + Bengali must NOT
  // be byte-concatenated — that produced a broken file in v2.4.0; the
  // merged Arabic+Bangla share is decoded and re-encoded as WAV below.
  function concatMp3(buffers) {
    var chunks = buffers.map(stripId3);
    var total = 0;
    chunks.forEach(function (b) { total += b.byteLength; });
    var out = new Uint8Array(total);
    var off = 0;
    chunks.forEach(function (b) { out.set(b, off); off += b.byteLength; });
    return out;
  }
  // Join raw byte chunks of ONE file split for hosting (no tag strip).
  function concatBytes(buffers) {
    var total = 0;
    buffers.forEach(function (b) { total += b.byteLength; });
    var out = new Uint8Array(total);
    var off = 0;
    buffers.forEach(function (b) { out.set(new Uint8Array(b), off); off += b.byteLength; });
    return out;
  }
  var BN_DIGITS = "০১২৩৪৫৬৭৮৯";
  function bnDigits(s) {
    return String(s).replace(/[0-9]/g, function (d) { return BN_DIGITS[Number(d)]; });
  }
  function formatBytes(bytes) {
    if (!bytes || bytes < 0) return "";
    if (bytes < 1024) return bnDigits(bytes) + " B";
    if (bytes < 1024 * 1024) return bnDigits(Math.round(bytes / 1024)) + " KB";
    return bnDigits((bytes / (1024 * 1024)).toFixed(1)) + " MB";
  }
  global.shareFileName = shareFileName;
  global.concatMp3 = concatMp3;
  global.concatBytes = concatBytes;
  global.stripId3 = stripId3;
  global.formatBytesBn = formatBytes;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { shareFileName: shareFileName, concatMp3: concatMp3,
      concatBytes: concatBytes, stripId3: stripId3, formatBytesBn: formatBytes };
  }
})(typeof window !== "undefined" ? window : globalThis);

// Share popup UI (browser only; uses app.js globals at call time:
// currentData, FIELD_ALIASES, openModal, closeModal, esc, bnNum,
// hasBnAudio, bnPartCount, bnAudioUrl, arAudioUrl, arAudioFallback).
/* ---------- Share popup: text fields + audio files (v2.4.0) ----------
   Checked items go through the phone share sheet (WhatsApp / Imo /
   Messenger) via Web Share API with files + text. Audio files are
   prepared as soon as their checkbox is ticked, so the Share tap itself
   stays inside the browser's user-activation window. Fallbacks (copy
   text / download audio) cover browsers or apps that cannot take files,
   or that drop the text when files are attached. */
const shareFileCache = new Map(); // "surah:ayah:kind" -> Promise<File>
const shareReadyFiles = new Map(); // "surah:ayah:kind" -> File, once prepared
async function fetchAudioBuffer(url, fallback) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const buf = await res.arrayBuffer();
    if (!buf.byteLength) throw new Error("empty audio");
    return buf;
  } catch (e) {
    if (!fallback) throw e;
    const res = await fetch(fallback);
    if (!res.ok) throw e;
    const buf = await res.arrayBuffer();
    if (!buf.byteLength) throw e;
    return buf;
  }
}
/* Arabic+Bangla one-file share (v3.52.32): decode the Arabic recitation
   and the selected Bengali voice in the browser and join them into one
   WAV (Arabic first, then Bengali). Works for every ayah and both
   voices; no pre-encoded old folder is needed. */
async function mergeArabicBanglaWav(surah, ayah) {
  const [arBuf, bnBuf] = await Promise.all([
    fetchAudioBuffer(arAudioUrl(surah, ayah), arAudioFallback(surah, ayah)),
    fetchAudioBuffer(bnAudioUrl(surah, ayah), bnAudioFallback(surah, ayah)),
  ]);
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) throw new Error("AudioContext unavailable");
  const ctx = new Ctx();
  try {
    const [ar, bn] = await Promise.all([
      ctx.decodeAudioData(arBuf.slice(0)),
      ctx.decodeAudioData(bnBuf.slice(0)),
    ]);
    const rate = 22050; // mono 16-bit WAV: clear voice, shareable size
    const toMono = (buf) => {
      const len = Math.max(1, Math.round(buf.duration * rate));
      const out = new Float32Array(len);
      const chans = [];
      for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
      const step = buf.sampleRate / rate;
      for (let i = 0; i < len; i++) {
        const pos = Math.min(buf.length - 1, Math.floor(i * step));
        let v = 0;
        for (const ch of chans) v += ch[pos];
        out[i] = v / chans.length;
      }
      return out;
    };
    const a = toMono(ar), b = toMono(bn);
    const gap = Math.round(rate * 0.35);
    const total = a.length + gap + b.length;
    const bytes = new Uint8Array(44 + total * 2);
    const view = new DataView(bytes.buffer);
    const wstr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
    wstr(0, "RIFF"); view.setUint32(4, 36 + total * 2, true); wstr(8, "WAVEfmt ");
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    wstr(36, "data"); view.setUint32(40, total * 2, true);
    let off = 44;
    const put = (samples) => {
      for (let i = 0; i < samples.length; i++) {
        const v = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(off, v < 0 ? v * 0x8000 : v * 0x7fff, true); off += 2;
      }
    };
    put(a); off += gap * 2; put(b); // gap bytes stay zero = silence
    return bytes;
  } finally {
    if (ctx.close) ctx.close().catch(() => {});
  }
}
function prepareShareFile(surah, ayah, kind) {
  const key = `${surah}:${ayah}:${kind}:${kind === "ar" ? "" : bnVoice}`;
  if (!shareFileCache.has(key)) {
    const promise = (async () => {
      let bytes;
      if (kind === "both") {
        bytes = await mergeArabicBanglaWav(surah, ayah);
      } else {
        const buffers = [];
        if (kind === "ar")
          buffers.push(await fetchAudioBuffer(arAudioUrl(surah, ayah), arAudioFallback(surah, ayah)));
        if (kind === "bn")
          for (let part = 1; part <= bnPartCount(surah, ayah); part++)
            buffers.push(await fetchAudioBuffer(bnAudioUrl(surah, ayah, part), bnAudioFallback(surah, ayah)));
        bytes = window.concatMp3(buffers);
      }
      const name = kind === "both"
        ? window.shareFileName(surah, ayah, kind).replace(/\.mp3$/, ".wav")
        : window.shareFileName(surah, ayah, kind);
      const type = kind === "both" ? "audio/wav" : "audio/mpeg";
      try { return new File([bytes], name, { type }); }
      catch (e) { const b = new Blob([bytes], { type }); b.name = name; return b; }
    })();
    promise.then((file) => shareReadyFiles.set(key, file),
      () => { shareFileCache.delete(key); shareReadyFiles.delete(key); }); // allow retry after failure
    shareFileCache.set(key, promise);
  }
  return shareFileCache.get(key);
}
function openSharePopup(ayahN) {
  const d = currentData[ayahN];
  if (!d) return;
  const surahN = d.surah.n;
  const bnAudioOk = hasBnAudio(surahN, ayahN);
  const bothAudioOk = bnAudioOk; // every ayah, selected voice (v3.52.32)
  // Shared text reuses the exact copy format/order. A standard (non-literal)
  // translation is labelled as such in the shared text, never passed off
  // as literal.
  const shareFields = { ...d.fields };
  if (!d.bnLiteral && shareFields.bn) shareFields.bn = "সাধারণ অনুবাদ (বাংলা): " + shareFields.bn;
  if (!d.enLiteral && shareFields.en) shareFields.en = "সাধারণ অনুবাদ (English): " + shareFields.en;
  const textRows = FIELD_ALIASES.map(([key, label]) => {
    let disabled = "", note = "", checked = "checked";
    if (key === "pron" && !d.hasPron) { disabled = "disabled"; checked = ""; note = " (এই আয়াতে এখনো যোগ হয়নি)"; }
    if (key === "bismillah" && !d.fields.bismillah) { disabled = "disabled"; checked = "";
      note = surahN === 9 ? " (সূরা তাওবায় বিসমিল্লাহ নেই)" : " (এই আয়াতটাই বিসমিল্লাহ — ১:১)"; }
    if (key === "bismillah" && surahN === 1 && ayahN > 1)
      note = " (ফাতিহায় বিসমিল্লাহ ১:১ আয়াত হিসেবে আছে)";
    if (key === "bn") note = d.bnLiteral ? " (আক্ষরিক)" : " (সাধারণ — লেখায় উল্লেখ থাকবে)";
    if (key === "en") note = d.enLiteral ? " (আক্ষরিক)" : " (সাধারণ — লেখায় উল্লেখ থাকবে)";
    return `<label class="copy-row${disabled ? " off" : ""}">
      <input type="checkbox" data-share-field="${key}" ${checked} ${disabled}>
      <span>${label}${note}</span></label>`;
  }).join("");
  const audioRow = (kind, label, ok, note) => `
    <label class="copy-row share-audio-row${ok ? "" : " off"}">
      <input type="checkbox" data-share-audio="${kind}" ${ok ? "" : "disabled"}>
      <span>${label}${note ? ` <small>${note}</small>` : ""} <small class="share-size" data-share-size="${kind}"></small></span></label>`;
  openModal(`
    <h3>আয়াত শেয়ার করো</h3>
    <p class="modal-sub">সূরা ${esc(d.surah.bn)} · আয়াত ${bnNum(ayahN)} — যেটা যেটা চেক মার্ক করবে, সেটা সেটাই শেয়ার হবে</p>
    <div class="label">লেখা (Text) — পুরো ডিটেইলস থেকে বেছে নাও</div>
    <div class="copy-tools">
      <button id="shareTextAllBtn" class="act-btn">সব লেখা</button>
      <button id="shareTextNoneBtn" class="act-btn">কোনো লেখা না</button>
    </div>
    <div class="copy-rows">${textRows}</div>
    <div class="label">অডিও (Audio)</div>
    <div class="share-audio-rows">
      ${audioRow("bn", "শুধু বাংলা অডিও (Only Bangla Audio)", bnAudioOk,
        bnAudioOk ? `বাংলা আক্ষরিক অনুবাদ (${bnVoiceLabel()})` : "এই আয়াতের বাংলা আক্ষরিক অডিও এখনো যোগ হয়নি")}
      ${audioRow("ar", "শুধু আরবি অডিও (Only Arabic Audio)", true, "আরবি তিলাওয়াত")}
      ${audioRow("both", "আরবি+বাংলা অডিও (Arabic+Bangla Audio)", bothAudioOk,
        bothAudioOk ? `আগে আরবি, তারপর বাংলা (${bnVoiceLabel()}) — এক ফাইলে`
          : "বাংলা আক্ষরিক অডিও এখনো যোগ হয়নি বলে এইটা এখন হবে না")}
    </div>
    <p id="shareBothNote" class="share-fallback-note" hidden>WhatsApp, Imo, Messenger লেখা আর অডিও একসাথে নেয় না — অডিওটাই যায়, লেখাটা যায় না। তাই শেয়ার চাপলে লেখাটা নিজে নিজে কপি হয়ে যাবে; অডিও পাঠানোর পর লেখাটা পেস্ট করে পাঠিয়ে দিও।</p>
    <div class="label">লেখা শেয়ার হলে এমন দেখাবে</div>
    <pre id="sharePreview" class="copy-preview"></pre>
    <div class="modal-actions">
      <button id="shareDoBtn" class="primary-btn">শেয়ার করো</button>
      <button id="shareCloseBtn" class="act-btn">বন্ধ করো</button>
    </div>
    <div class="share-fallback">
      <p class="share-fallback-note">শেয়ার তালিকায় WhatsApp, Imo, Messenger আসবে। কোনো অ্যাপে লেখা বা ফাইল না গেলে নিচেরগুলো ব্যবহার করো:</p>
      <div class="copy-tools">
        <button id="shareCopyBtn" class="act-btn">লেখা কপি করো</button>
        <button id="shareDownloadBtn" class="act-btn">অডিও ডাউনলোড করো</button>
      </div>
    </div>
    <p id="shareMsg" class="center" aria-live="polite"></p>`, { kind: "share", ayah: ayahN });
  const fieldBoxes = () => [...document.querySelectorAll("[data-share-field]")];
  const audioBoxes = () => [...document.querySelectorAll("[data-share-audio]")];
  const selectedText = () => {
    const sel = {};
    fieldBoxes().forEach((b) => { sel[b.dataset.shareField] = b.checked && !b.disabled; });
    return window.buildCopyText(shareFields, sel);
  };
  const selectedKinds = () => audioBoxes().filter((b) => b.checked && !b.disabled)
    .map((b) => b.dataset.shareAudio);
  const preparing = new Set();
  const refreshShareBtn = () => {
    const btn = $("shareDoBtn");
    if (!btn) return;
    btn.disabled = preparing.size > 0;
    btn.textContent = preparing.size > 0 ? "অডিও প্রস্তুত হচ্ছে…" : "শেয়ার করো";
  };
  const update = () => {
    const text = selectedText();
    $("sharePreview").textContent = text || "(কোনো লেখা বাছাই করা হয়নি — শুধু অডিও যাবে)";
    const note = $("shareBothNote");
    if (note) note.hidden = !(text && selectedKinds().length);
  };
  fieldBoxes().forEach((b) => b.addEventListener("change", update));
  $("shareTextAllBtn").onclick = () => { fieldBoxes().forEach((b) => { if (!b.disabled) b.checked = true; }); update(); };
  $("shareTextNoneBtn").onclick = () => { fieldBoxes().forEach((b) => { b.checked = false; }); update(); };
  // Prepare the audio file (and show its size) as soon as it is ticked.
  audioBoxes().forEach((b) => b.addEventListener("change", async () => {
    update();
    if (!b.checked || b.disabled) return;
    const kind = b.dataset.shareAudio;
    const sizeEl = document.querySelector(`[data-share-size="${kind}"]`);
    if (sizeEl) sizeEl.textContent = "· প্রস্তুত হচ্ছে…";
    // Share button stays disabled until the file is fully ready, so the
    // share tap never waits on a download (that lost user activation
    // and made Arabic+Bangla fail in v2.4.0).
    preparing.add(kind); refreshShareBtn();
    try {
      const file = await prepareShareFile(surahN, ayahN, kind);
      if (sizeEl) sizeEl.textContent = "· " + window.formatBytesBn(file.size);
    } catch (e) {
      if (sizeEl) sizeEl.textContent = "· প্রস্তুত করা যায়নি, ইন্টারনেট দেখো";
      b.checked = false; update();
    } finally {
      preparing.delete(kind); refreshShareBtn();
    }
  }));
  $("shareCloseBtn").onclick = closeModal;
  $("shareCopyBtn").onclick = async () => {
    const text = selectedText();
    if (!text) { $("shareMsg").textContent = "আগে কোনো লেখা বাছাই করো।"; return; }
    try { await navigator.clipboard.writeText(text); $("shareMsg").textContent = "✓ লেখা কপি হয়ে গেছে — এবার যেকোনো জায়গায় পেস্ট করো।"; }
    catch (e) { $("shareMsg").textContent = "কপি করা যায়নি। উপরের লেখাটা চেপে ধরে নিজে কপি করো।"; }
  };
  $("shareDownloadBtn").onclick = async () => {
    const kinds = selectedKinds();
    if (!kinds.length) { $("shareMsg").textContent = "আগে কোনো অডিও চেক মার্ক করো।"; return; }
    $("shareMsg").textContent = "অডিও প্রস্তুত হচ্ছে…";
    try {
      for (const kind of kinds) {
        const file = await prepareShareFile(surahN, ayahN, kind);
        const url = URL.createObjectURL(file);
        const a = document.createElement("a");
        a.href = url; a.download = file.name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      }
      $("shareMsg").textContent = "✓ অডিও ডাউনলোড হচ্ছে — ফাইলটা WhatsApp/Imo/Messenger-এ পাঠিয়ে দাও।";
    } catch (e) {
      $("shareMsg").textContent = "অডিও প্রস্তুত করা যায়নি। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করো।";
    }
  };
  $("shareDoBtn").onclick = async () => {
    const text = selectedText();
    const kinds = selectedKinds();
    if (!text && !kinds.length) { $("shareMsg").textContent = "আগে লেখা বা অডিও কিছু একটা চেক মার্ক করো।"; return; }
    // navigator.share must be called synchronously inside the tap:
    // awaiting anything first (file promise, clipboard) loses the
    // browser's user activation and share fails with NotAllowedError.
    // Audio files are prepared when ticked, so take the ready File
    // objects directly; if one is not ready yet, prepare it now and
    // ask for a fresh tap.
    const files = kinds.map((k) => shareReadyFiles.get(`${surahN}:${ayahN}:${k}:${k === "ar" ? "" : bnVoice}`));
    if (files.some((f) => !f)) {
      $("shareMsg").textContent = "অডিও প্রস্তুত হচ্ছে…";
      try { await Promise.all(kinds.map((k) => prepareShareFile(surahN, ayahN, k))); }
      catch (e) {
        $("shareMsg").textContent = "অডিও প্রস্তুত করা যায়নি। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করো।";
        return;
      }
      $("shareMsg").textContent = "সব প্রস্তুত — এবার আবার “শেয়ার করো” চাপো।";
      return;
    }
    if (!navigator.share) {
      $("shareMsg").textContent = "এই ব্রাউজারে সরাসরি শেয়ার হয় না। নিচে লেখা কপি করে আর অডিও ডাউনলোড করে পাঠাও।";
      return;
    }
    if (files.length && navigator.canShare && !navigator.canShare({ files })) {
      $("shareMsg").textContent = "এই ব্রাউজার থেকে ফাইল সরাসরি শেয়ার হয় না। নিচে অডিও ডাউনলোড করে পাঠাও, লেখা কপি করে দাও।";
      return;
    }
    // WhatsApp/Imo/Messenger drop the text when a file is attached
    // (v2.4.0 bug: text never arrived). So when text+audio are both
    // selected, copy the text too; he pastes it after sending audio.
    // Start the clipboard write and the share in the same tap, without
    // awaiting either first (see user-activation note above).
    let textCopied = false;
    const copyPromise = text && navigator.clipboard
      ? navigator.clipboard.writeText(text).then(() => { textCopied = true; }, () => {})
      : Promise.resolve();
    // No title in payload: some receiving apps (WhatsApp/Imo/Messenger)
    // keep only the title or first line when title+text are both sent,
    // which dropped everything after Bismillah. Full text only, and it
    // is also on the clipboard as a paste fallback.
    const payload = {};
    if (text) payload.text = text;
    if (files.length) payload.files = files;
    try {
      const sharePromise = navigator.share(payload);
      await copyPromise;
      await sharePromise;
      $("shareMsg").textContent = textCopied
        ? "✓ শেয়ার হয়েছে, আর পুরো লেখাটা কপিও করা আছে — চ্যাটে লেখা পুরোটা না গেলে পেস্ট করে পাঠিয়ে দাও।"
        : "✓ শেয়ার হয়ে গেছে";
    } catch (e) {
      if (e && e.name === "AbortError") {
        $("shareMsg").textContent = textCopied ? "লেখাটা কপি করা আছে — চাইলে পেস্ট করে পাঠাতে পারো।" : "";
        return;
      } // he cancelled
      if (e && e.name === "NotAllowedError") {
        $("shareMsg").textContent = "সব প্রস্তুত — এবার আবার “শেয়ার করো” চাপো।";
        return;
      }
      $("shareMsg").textContent = "শেয়ার করা যায়নি। নিচে লেখা কপি করে আর অডিও ডাউনলোড করে পাঠাও।";
    }
  };
  update();
}

