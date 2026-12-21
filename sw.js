// আক্ষরিক কোরআন service worker — v3.23.0
// Network-first for the app shell so a new deploy reaches the phone on reopen;
// cache is only an offline fallback. Bump CACHE on every version.
const CACHE = "akkhorik-quran-v3.23.0";
const AUDIO_CACHE = "akkhorik-quran-audio-v2"; // kept across app versions
const SHELL = ["./", "index.html", "styles.css", "app.js", "literal.js", "literal-en.js", "literal-89-92.js", "literal-85-88.js", "literal-81-84.js", "literal-77-80.js", "literal-73-76.js", "literal-69-72.js", "literal-65-68.js", "literal-61-64.js", "literal-57-60.js", "literal-55-56.js", "literal-53-54.js", "literal-49-52.js", "literal-45-48.js", "literal-43-44.js", "literal-41-42.js", "literal-39-40.js", "literal-38.js", "literal-37.js", "literal-36.js", "literal-34-35.js", "literal-31-33.js", "literal-29-30.js", "literal-27-28.js", "literal-26.js", "literal-24-25.js", "literal-22-23.js", "literal-20-21.js", "copy.js", "share.js", "difference.js", "difference-2.js", "difference-3.js", "difference-4.js", "difference-5.js", "difference-6.js", "difference-7.js", "difference-8.js", "difference-9.js", "difference-10.js", "difference-11.js", "difference-12.js", "difference-13.js", "difference-14.js", "difference-15.js", "difference-16.js", "difference-17.js", "difference-18.js", "difference-19.js", "difference-20.js", "difference-21.js", "difference-22.js", "difference-23.js", "difference-24.js", "difference-25.js", "difference-26.js", "difference-27.js", "difference-28.js", "audio-parts.js", "progress-update.js", "bookmarks.js", "surahs.json", "manifest.json", "icon.svg"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== AUDIO_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// The page asks the waiting worker to take over when the user taps
// "এখন আপডেট করো" in the update banner.
self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  // Quran API: network first, fall back to cached surah for offline reading.
  if (url.hostname === "api.quran.com") {
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
          return res;
        })
        .catch(() => caches.match(e.request))
    );
    return;
  }
  // Mushaf + Bengali fonts: cache-first so text renders offline too.
  if (url.hostname === "verses.quran.foundation" ||
      url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    e.respondWith(
      caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      }))
    );
    return;
  }
  // Full-surah recitation stream: never cache (large, range-streamed).
  if (url.hostname === "download.quranicaudio.com") return;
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
    e.respondWith(
      caches.open(AUDIO_CACHE).then(async (c) => {
        const hit = await c.match(e.request, { ignoreSearch: true });
        if (hit) return hit;
        const res = await fetch(url.href);
        if (res.ok) c.put(e.request, res.clone());
        return res;
      })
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
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
