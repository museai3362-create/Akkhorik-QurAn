// আক্ষরিক কোরআন service worker — v3.52.41
// Cache-first app shell (v3.42.12): offline open is instant from cache —
// network-first made every script wait for the network to fail, leaving a
// blank green screen on desktop. Updates arrive via the version banner +
// a new worker precaching the new shell. Bump CACHE on every version.
const CACHE = "akkhorik-quran-v3.52.41";
const AUDIO_CACHE = "akkhorik-quran-audio-v2"; // kept across app versions
const OFFLINE_CACHE = "akkhorik-quran-offline-v1"; // downloaded surahs, kept across versions
const DATA_CACHE = "akkhorik-quran-data-v1"; // all surah/tafsir data + fonts, kept across versions
const SHELL = ["./", "index.html", "styles.css", "app.js", "literal.js", "literal-en.js", "literal-89-92.js", "literal-85-88.js", "literal-81-84.js", "literal-77-80.js", "literal-73-76.js", "literal-69-72.js", "literal-65-68.js", "literal-61-64.js", "literal-57-60.js", "literal-55-56.js", "literal-53-54.js", "literal-49-52.js", "literal-45-48.js", "literal-43-44.js", "literal-41-42.js", "literal-39-40.js", "literal-38.js", "literal-37.js", "literal-36.js", "literal-34-35.js", "literal-31-33.js", "literal-29-30.js", "literal-27-28.js", "literal-26.js", "literal-24-25.js", "literal-22-23.js", "literal-20-21.js", "literal-18-19.js", "literal-16-17.js", "literal-13-15.js", "literal-11-12.js", "literal-9-10.js", "literal-7-8.js", "literal-5-6.js", "literal-3-4.js", "literal-2.js", "literal-beautiful.js", "copy.js", "share.js", "difference.js", "difference-2.js", "difference-3.js", "difference-4.js", "difference-5.js", "difference-6.js", "difference-7.js", "difference-8.js", "difference-9.js", "difference-10.js", "difference-11.js", "difference-12.js", "difference-13.js", "difference-14.js", "difference-15.js", "difference-16.js", "difference-17.js", "difference-18.js", "difference-19.js", "difference-20.js", "difference-21.js", "difference-22.js", "difference-23.js", "difference-24.js", "difference-25.js", "difference-26.js", "difference-27.js", "difference-28.js", "difference-29.js", "difference-30.js", "difference-31.js", "difference-32.js", "difference-33.js", "difference-34.js", "difference-35.js", "difference-36.js", "difference-37.js", "audio-parts.js", "progress-update.js", "bookmarks.js", "offline.js", "surahs-data.js", "lemma-data.js", "firebase-config.js", "cloud-sync.js", "surahs.json", "manifest.json", "icon.svg", "404.html"];

const CORE = ["index.html", "styles.css", "app.js", "surahs-data.js", "offline.js"];
async function precacheOne(cache, path) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      // Hard timeout per file: one stalled download must never hang the
      // whole install (and with it, offline readiness) forever.
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 20000);
      let res;
      try {
        res = await fetch(path + (path.includes("?") ? "&" : "?") + "aqv=3.52.41",
          { cache: "reload", signal: ctrl.signal });
      } finally { clearTimeout(timer); }
      if (res.ok) { await cache.put(path, res); return true; }
    } catch (err) { /* retry once below */ }
  }
  return false;
}
self.addEventListener("install", (e) => {
  // Per-file precache with retry: one failed file must never block the
  // whole worker, but the core shell must land before this worker takes
  // over — otherwise keep the old worker/cache serving offline.
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Batched precache (v3.52.41): 94 parallel downloads choked slow
    // phone connections on first visit. Six at a time fills the cache
    // just as surely without starving everything else on the network.
    const results = new Array(SHELL.length).fill(false);
    for (let i = 0; i < SHELL.length; i += 6) {
      const batch = SHELL.slice(i, i + 6);
      const got = await Promise.all(batch.map((path) => precacheOne(cache, path)));
      got.forEach((ok, j) => { results[i + j] = ok; });
    }
    const coreOk = CORE.every((path) => results[SHELL.indexOf(path)]);
    if (coreOk) await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    // Only drop older shell caches once this cache really holds the core
    // shell; an incomplete precache must not destroy the working copy.
    const cache = await caches.open(CACHE);
    const coreOk = (await Promise.all(CORE.map((path) => cache.match(path)))).every(Boolean);
    if (coreOk) {
      const keys = await caches.keys();
      await Promise.all(keys
        .filter((k) => k !== CACHE && k !== AUDIO_CACHE && k !== OFFLINE_CACHE && k !== DATA_CACHE)
        .map((k) => caches.delete(k)));
    }
    await self.clients.claim();
  })());
});

// The page asks the waiting worker to take over when the user taps
// "এখন আপডেট করো" in the update banner.
self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "SKIP_WAITING") self.skipWaiting();
});


// Serve a cached audio file, honouring Range requests from the audio
// element (seeking offline needs 206 slices of the full cached file).
async function serveCachedAudio(request) {
  const hit = await caches.match(request, { ignoreSearch: true });
  if (!hit) return null;
  const range = request.headers.get("range");
  if (!range) return hit;
  const m = /bytes=(\d+)-(\d*)/.exec(range);
  if (!m) return hit;
  try {
    const buf = await hit.clone().arrayBuffer();
    const start = Number(m[1]);
    const end = m[2] ? Math.min(Number(m[2]), buf.byteLength - 1) : buf.byteLength - 1;
    if (start > end) return hit;
    return new Response(buf.slice(start, end + 1), {
      status: 206,
      headers: {
        "Content-Type": hit.headers.get("Content-Type") || "audio/mpeg",
        "Content-Range": `bytes ${start}-${end}/${buf.byteLength}`,
        "Accept-Ranges": "bytes",
        "Content-Length": String(end - start + 1),
      },
    });
  } catch (e) { return hit; }
}

// Network with a hard timeout: offline / dead network must fail fast
// into the cache instead of hanging the app on a blank screen.
function fetchTimeout(request, ms) {
  return Promise.race([
    fetch(request),
    new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms || 4000)),
  ]);
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  // Quran API: network first, fall back to cached surah for offline reading.
  if (url.hostname === "api.quran.com") {
    e.respondWith((async () => {
      try {
        const res = await fetchTimeout(e.request, 5000);
        const copy = res.clone();
        caches.open(OFFLINE_CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
        return res;
      } catch (err) {
        return (await caches.match(e.request, { ignoreSearch: false })) ||
          new Response(JSON.stringify({ verses: [], tafsirs: [] }),
            { status: 503, headers: { "Content-Type": "application/json" } });
      }
    })());
    return;
  }
  // Downloaded / previously played audio (Arabic per-ayah, fallback CDN,
  // full-surah stream if cached): cache first so it plays offline.
  if ((url.hostname === "verses.quran.foundation" ||
       url.hostname === "cdn.islamic.network" ||
       url.hostname === "audio.qurancdn.com" ||
       url.hostname === "download.quranicaudio.com") &&
      url.pathname.endsWith(".mp3")) {
    e.respondWith((async () => {
      const cached = await serveCachedAudio(e.request);
      if (cached) return cached;
      if (url.hostname === "download.quranicaudio.com") return fetch(e.request);
      const res = await fetch(url.href);
      if (res.ok) {
        const copy = res.clone();
        caches.open(OFFLINE_CACHE).then((c) => c.put(url.href, copy)).catch(() => {});
      }
      return res;
    })());
    return;
  }
  // Mushaf + Bengali fonts: cache-first so text renders offline too.
  if (url.hostname === "verses.quran.foundation" ||
      url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    e.respondWith((async () => {
      const hit = await caches.match(e.request, { ignoreSearch: false }) ||
                  await caches.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      try {
        const res = await fetchTimeout(e.request, 4000);
        const copy = res.clone();
        caches.open(DATA_CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
        return res;
      } catch (err) {
        // Never block first paint offline waiting for a font stylesheet.
        return new Response("", { status: 200,
          headers: { "Content-Type": "text/css" } });
      }
    })());
    return;
  }
  if (url.origin !== location.origin) return;
  // version.json drives the live-update banner: always from the network,
  // never from cache, or a running app would never see a new version.
  if (url.pathname.endsWith("/version.json")) {
    e.respondWith(fetch(e.request, { cache: "no-store" }));
    return;
  }
  // Online tafsir voice proxy: always network, never shell cache
  // (ignoreSearch matching would replay the wrong chunk).
  if (url.pathname.includes("/api/tts")) {
    e.respondWith(fetch(e.request));
    return;
  }
  // Bengali literal audio: cache-first (kept across versions), full file so
  // range requests from the audio element still work offline after first play.
  if (url.pathname.includes("/audio/")) {
    e.respondWith((async () => {
      const cached = await serveCachedAudio(e.request);
      if (cached) return cached;
      const res = await fetch(url.href);
      if (res.ok) {
        const copy = res.clone();
        caches.open(AUDIO_CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
      }
      return res;
    })());
    return;
  }
  // Bundled surah/tafsir data: cache-first (saved on first open), so
  // every surah + tafsir reads offline; network only fills a gap.
  if (url.pathname.includes("/data/")) {
    e.respondWith((async () => {
      const hit = await caches.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      try {
        const res = await fetchTimeout(e.request, 3500);
        if (res.ok) {
          const copy = res.clone();
          caches.open(DATA_CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
        }
        return res;
      } catch (err) {
        return new Response("{}", { status: 404,
          headers: { "Content-Type": "application/json" } });
      }
    })());
    return;
  }
  // App shell: cache-first for instant offline open (v3.42.12). A new
  // deploy installs a new worker that precaches the new shell; the
  // version banner tells the user and reloads into it.
  e.respondWith((async () => {
    // Only THIS version's cache may serve the shell. caches.match()
    // searches every cache, so a leftover old-version cache could
    // serve the old app after an update reload (the reported bug).
    const own = await caches.open(CACHE);
    // ?aqv=<version> marks the update reload: always fetch the shell
    // fresh from the network so this one reload lands on the new
    // version; fall back to cache only if the network fails.
    const fresh = url.searchParams.has("aqv");
    if (!fresh && e.request.mode === "navigate") {
      const shell = await own.match("index.html", { ignoreSearch: true }) ||
                    await own.match("./", { ignoreSearch: true });
      if (shell) return shell;
    }
    if (!fresh) {
      const hit = await own.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
    }
    try {
      const res = fresh
        ? await fetch(e.request, { cache: "no-store" })
        : await fetchTimeout(e.request, 5000);
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
      }
      return res;
    } catch (err) {
      if (e.request.mode === "navigate") {
        const shell = await caches.match("index.html", { ignoreSearch: true }) ||
                      await caches.match("./", { ignoreSearch: true });
        if (shell) return shell;
        return new Response(
          "<!DOCTYPE html><html lang=\"bn\"><meta charset=\"UTF-8\">" +
          "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
          "<body style=\"font-family:sans-serif;background:#073d2c;color:#fff;" +
          "display:grid;place-items:center;min-height:100vh;margin:0;text-align:center\">" +
          "<div><h1>আক্ষরিক কোরআন</h1><p>অফলাইন ডাটা এখনো এই ডিভাইসে সেভ হয়নি।<br>" +
          "ইন্টারনেট চালু করে অ্যাপটা একবার খুলে ডাটা সেভ ১০০% হতে দাও,<br>" +
          "তারপর নেট ছাড়াই চলবে ইনশাআল্লাহ।</p></div></body></html>",
          { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
      }
      return Response.error();
    }
  })());
});
