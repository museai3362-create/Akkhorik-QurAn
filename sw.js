// আক্ষরিক কোরআন service worker — v3.33.0
// Network-first for the app shell so a new deploy reaches the phone on reopen;
// cache is only an offline fallback. Bump CACHE on every version.
const CACHE = "akkhorik-quran-v3.33.0";
const AUDIO_CACHE = "akkhorik-quran-audio-v2"; // kept across app versions
const OFFLINE_CACHE = "akkhorik-quran-offline-v1"; // downloaded surahs, kept across versions
const DATA_CACHE = "akkhorik-quran-data-v1"; // all surah/tafsir data + fonts, kept across versions
const SHELL = ["./", "index.html", "styles.css", "app.js", "literal.js", "literal-en.js", "literal-89-92.js", "literal-85-88.js", "literal-81-84.js", "literal-77-80.js", "literal-73-76.js", "literal-69-72.js", "literal-65-68.js", "literal-61-64.js", "literal-57-60.js", "literal-55-56.js", "literal-53-54.js", "literal-49-52.js", "literal-45-48.js", "literal-43-44.js", "literal-41-42.js", "literal-39-40.js", "literal-38.js", "literal-37.js", "literal-36.js", "literal-34-35.js", "literal-31-33.js", "literal-29-30.js", "literal-27-28.js", "literal-26.js", "literal-24-25.js", "literal-22-23.js", "literal-20-21.js", "copy.js", "share.js", "difference.js", "difference-2.js", "difference-3.js", "difference-4.js", "difference-5.js", "difference-6.js", "difference-7.js", "difference-8.js", "difference-9.js", "difference-10.js", "difference-11.js", "difference-12.js", "difference-13.js", "difference-14.js", "difference-15.js", "difference-16.js", "difference-17.js", "difference-18.js", "difference-19.js", "difference-20.js", "difference-21.js", "difference-22.js", "difference-23.js", "difference-24.js", "difference-25.js", "difference-26.js", "difference-27.js", "difference-28.js", "audio-parts.js", "progress-update.js", "bookmarks.js", "offline.js", "surahs.json", "manifest.json", "icon.svg"];

self.addEventListener("install", (e) => {
  // Per-file precache: one failed file must never block the whole worker
  // (that left the app with no offline shell at all). The page-driven
  // first-open save (offline.js) fills any gaps with progress shown.
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.allSettled(SHELL.map((p) => c.add(p))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== AUDIO_CACHE && k !== OFFLINE_CACHE && k !== DATA_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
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

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  // Quran API: network first, fall back to cached surah for offline reading.
  if (url.hostname === "api.quran.com") {
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(OFFLINE_CACHE).then((c) => c.put(e.request, copy));
          return res;
        })
        .catch(() => caches.match(e.request, { ignoreSearch: false }))
    );
    return;
  }
  // Downloaded / previously played audio (Arabic per-ayah, fallback CDN,
  // full-surah stream if cached): cache first so it plays offline.
  if ((url.hostname === "verses.quran.foundation" ||
       url.hostname === "cdn.islamic.network" ||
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
    e.respondWith(
      caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
        const copy = res.clone();
        caches.open(DATA_CACHE).then((c) => c.put(e.request, copy));
        return res;
      }))
    );
    return;
  }
  if (url.origin !== location.origin) return;
  // version.json drives the live-update banner: always from the network,
  // never from cache, or a running app would never see a new version.
  if (url.pathname.endsWith("/version.json")) {
    e.respondWith(fetch(e.request, { cache: "no-store" }));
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
    e.respondWith(
      caches.match(e.request, { ignoreSearch: true }).then((hit) => hit ||
        fetch(e.request).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(DATA_CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
          }
          return res;
        }))
    );
    return;
  }
  // App shell: network first so updates are never trapped in cache.
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(async () => {
        const hit = await caches.match(e.request, { ignoreSearch: true });
        if (hit) return hit;
        // Offline navigation to any path: serve the cached app shell.
        if (e.request.mode === "navigate")
          return (await caches.match("index.html")) ||
                 (await caches.match("./")) ||
                 Response.error();
        return Response.error();
      })
  );
});
