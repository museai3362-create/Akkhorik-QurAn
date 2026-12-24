// Online Bengali voice proxy for tafsir listening on devices with no
// Bengali speechSynthesis voice (typical Windows laptop).
// The upstream endpoint returns 404 when the request carries our site
// as Referer, and an <audio> element cannot reliably suppress it, so
// the browser calls this same-origin route and we fetch server-side
// with no referer. Bengali only, short chunks only (client slices).
module.exports = async (req, res) => {
  const q = String((req.query && req.query.q) || "").slice(0, 200).trim();
  if (!q) { res.status(400).json({ error: "q required" }); return; }
  const url = "https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=bn&q="
    + encodeURIComponent(q);
  try {
    const upstream = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
        "Accept": "audio/mpeg,*/*"
      }
    });
    if (!upstream.ok) { res.status(502).json({ error: "upstream " + upstream.status }); return; }
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (!buf.length) { res.status(502).json({ error: "empty audio" }); return; }
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Content-Length", buf.length);
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.status(200).end(buf);
  } catch (e) {
    res.status(502).json({ error: "fetch failed" });
  }
};
