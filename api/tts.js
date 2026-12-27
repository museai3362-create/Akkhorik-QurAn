// Online Bengali MALE voice for tafsir listening.
// Primary: Microsoft Edge Read Aloud "bn-BD-PradeepNeural" (male,
// Bangladeshi Bengali) via msedge-tts. Fallback: Google translate_tts
// (female) so reading never breaks if the male voice is unreachable.
// Bengali only, short chunks only (client slices to <=200 chars).
async function maleVoice(q) {
  const { MsEdgeTTS, OUTPUT_FORMAT } = require("msedge-tts");
  const tts = new MsEdgeTTS();
  await tts.setMetadata(
    "bn-BD-PradeepNeural",
    OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3
  );
  const { audioStream } = tts.toStream(q);
  const parts = [];
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("male tts timeout")), 12000);
    audioStream.on("data", (d) => parts.push(d));
    audioStream.on("end", () => { clearTimeout(timer); resolve(); });
    audioStream.on("error", (e) => { clearTimeout(timer); reject(e); });
  });
  const buf = Buffer.concat(parts);
  if (!buf.length) throw new Error("empty male audio");
  return buf;
}

async function fallbackVoice(q) {
  const url = "https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=bn&q="
    + encodeURIComponent(q);
  const upstream = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
      "Accept": "audio/mpeg,*/*"
    }
  });
  if (!upstream.ok) throw new Error("upstream " + upstream.status);
  const buf = Buffer.from(await upstream.arrayBuffer());
  if (!buf.length) throw new Error("empty audio");
  return buf;
}

module.exports = async (req, res) => {
  const q = String((req.query && req.query.q) || "").slice(0, 200).trim();
  if (!q) { res.status(400).json({ error: "q required" }); return; }
  let buf = null, voice = "bn-BD-PradeepNeural-male";
  try {
    buf = await maleVoice(q);
  } catch (e) {
    try { buf = await fallbackVoice(q); voice = "google-fallback"; }
    catch (e2) { res.status(502).json({ error: "tts failed" }); return; }
  }
  res.setHeader("Content-Type", "audio/mpeg");
  res.setHeader("Content-Length", buf.length);
  res.setHeader("X-Tts-Voice", voice);
  res.setHeader("Cache-Control", "public, max-age=86400");
  res.status(200).end(buf);
};
