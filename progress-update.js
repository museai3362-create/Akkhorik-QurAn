"use strict";
/* আক্ষরিক কোরআন — reading progress, last-read, place restore, live update.
   Loaded BEFORE app.js (deploy connector file-size limit). Functions here
   are called from app.js at runtime; player/playerAudio/currentView etc.
   are app.js globals resolved when the functions run, not at load. */
/* ---------- Reading progress, last-read, place, live update (v2.3.0) ----------
   - Per-surah reading %: an ayah counts as read when its card stays
     sufficiently on screen for ~2.5s (fast scrolling past does not count),
     or when it is played. Stored in localStorage "aq-read".
   - Last-read (aq-last) follows the ayah actually read/played/stopped at;
     the home card taps back to that exact ayah.
   - Place (aq-place) is saved on hide/pagehide/scroll-settle and before an
     update reload, so after updating he lands exactly where he was.
   - Live update: version.json is polled while the app runs. RELEASE RULE:
     every release MUST bump APP_VERSION + index.html + sw.js CACHE and set
     version.json to {"version":"X.Y.Z","notes_bn":[...]} with Bengali
     notes saying what was fixed/changed — those notes are shown in the
     "নতুন আপডেট এসেছে" banner before he taps update. */
let readAyahs = {};
try { readAyahs = JSON.parse(localStorage.getItem("aq-read") || "{}") || {}; } catch (e) { readAyahs = {}; }
let pendingUpdate = null;   // {version, notes_bn} newer than APP_VERSION
let updateRetryTimer = null; // banner retry while audio/popup blocks it
let restoredAudio = null;   // audio place restored after update (paused)
let readObserver = null;
const readTimers = new Map();
const visibleAyahs = new Set();

function saveRead() { try { localStorage.setItem("aq-read", JSON.stringify(readAyahs)); } catch (e) {} }
function readCount(n) {
  const s = surahs.find((x) => x.n === n);
  const arr = readAyahs[String(n)] || [];
  // Only distinct, in-range ayahs count (imports/duplicates must not
  // push a surah past 100%).
  return new Set(arr.filter((a) => Number.isInteger(a) && a >= 1 &&
    (!s || a <= s.ayahs))).size;
}
function readPct(n) {
  const s = surahs.find((x) => x.n === n);
  if (!s || !s.ayahs) return 0;
  const c = readCount(n);
  if (!c) return 0;
  if (c >= s.ayahs) return 100;
  // Never a false ১০০% (285/286 rounds to 100) or false ০% (1/286).
  return Math.min(99, Math.max(1, Math.round(c / s.ayahs * 100)));
}
function readProgressHtml(n) {
  const c = readCount(n);
  if (!c) return "";
  const pct = readPct(n), done = pct >= 100;
  return `<span class="read-progress${done ? " done" : ""}"><span class="rp-line"><span>${done ? "✓ সম্পূর্ণ পড়া" : "পড়া হয়েছে"}</span><span>${bnNum(pct)}%</span></span><span class="rp-bar"><span class="rp-fill" style="width:${pct}%"></span></span></span>`;
}
function updateReaderReadProgress(n) {
  const el = $("readerReadProgress");
  if (!el) return;
  const s = surahs.find((x) => x.n === n);
  if (!s) { el.classList.add("hidden"); return; }
  const c = readCount(n), pct = readPct(n);
  el.classList.remove("hidden");
  el.classList.toggle("done", pct >= 100);
  const fill = el.querySelector(".rp-fill");
  const line = el.querySelector(".rp-line");
  if (fill && line && el.dataset.surah === String(n)) {
    // v3.40.2: update in place — rebuilding this header's HTML on
    // every ayah read shifted layout above the reader (jump).
    fill.style.width = pct + "%";
    line.children[0].textContent = pct >= 100
      ? "✓ এই সূরা সম্পূর্ণ পড়া হয়েছে"
      : `এই সূরার পড়া হয়েছে ${bnNum(c)} / ${bnNum(s.ayahs)} আয়াত`;
    line.children[1].textContent = bnNum(pct) + "%";
    return;
  }
  el.dataset.surah = String(n);
  el.innerHTML = `<span class="rp-line"><span>${pct >= 100
    ? "✓ এই সূরা সম্পূর্ণ পড়া হয়েছে"
    : `এই সূরার পড়া হয়েছে ${bnNum(c)} / ${bnNum(s.ayahs)} আয়াত`}</span><span>${bnNum(pct)}%</span></span>` +
    `<span class="rp-bar"><span class="rp-fill" style="width:${pct}%"></span></span>`;
}
function setLastRead(surah, ayah) {
  if (!surah || !ayah) return;
  if (lastRead && lastRead.surah === surah && lastRead.ayah === ayah) return;
  lastRead = { surah, ayah, ts: Date.now() };
  try { localStorage.setItem("aq-last", JSON.stringify(lastRead)); } catch (e) {}
  if (surahs.length) renderContinue();
}
function markRead(surah, ayah) {
  if (!surah || !ayah) return;
  const key = String(surah);
  const arr = readAyahs[key] || (readAyahs[key] = []);
  if (!arr.includes(ayah)) {
    arr.push(ayah); arr.sort((a, b) => a - b); saveRead();
    if (renderedSurah === surah) updateReaderReadProgress(surah);
    const main = document.querySelector(`.surah-card[data-surah="${surah}"] .surah-main`);
    if (main) {
      const old = main.querySelector(".read-progress");
      const html = readProgressHtml(surah);
      if (old) old.outerHTML = html; else main.insertAdjacentHTML("beforeend", html);
    }
  }
  setLastRead(surah, ayah);
}
/* v3.42.6: dwell tracking tied to the current reading ayah (the
   glowing card). The IntersectionObserver alone stopped counting:
   tall ayah cards crossing its thresholds fired "not enough visible"
   entries that cancelled the dwell timer again and again, so the
   per-surah % never moved. Now whichever ayah stays the reading
   ayah for ~1.8s counts as read; fast scrolling keeps changing it,
   so skipped ayahs still do not count. */
let dwellKey = null, dwellTimer = null;
function trackReadingAyah(surah, ayah) {
  if (!surah || !ayah) return;
  const key = surah + ":" + ayah;
  if (key === dwellKey) return;
  dwellKey = key;
  if (dwellTimer) clearTimeout(dwellTimer);
  const fire = () => {
    dwellTimer = null;
    if (dwellKey !== key) return;
    if (currentView !== "readerView" || renderedSurah !== surah) return;
    const until = window.__aqLandingUntil ? window.__aqLandingUntil() : 0;
    if (Date.now() < until) { // programmatic jump still settling: wait it out
      dwellTimer = setTimeout(fire, until - Date.now() + 300);
      return;
    }
    markRead(surah, ayah);
  };
  dwellTimer = setTimeout(fire, 1800);
}
function setupReadTracking(n) {
  if (readObserver) readObserver.disconnect();
  readTimers.forEach((t) => clearTimeout(t));
  readTimers.clear(); visibleAyahs.clear();
  if (!("IntersectionObserver" in window)) return;
  readObserver = new IntersectionObserver((entries) => {
    for (const en of entries) {
      const ayah = Number(en.target.id.replace("ayah-", ""));
      // Enough of the card on screen (cards can be taller than the
      // viewport, so use visible height, not only ratio).
      const enough = en.isIntersecting &&
        (en.intersectionRect.height >= Math.min(120, en.target.offsetHeight * 0.25) ||
         en.intersectionRatio >= 0.2);
      if (enough && currentView === "readerView" && renderedSurah === n) {
        // শুধু পর্দায় দেখা গেলেই "পড়া" নয় (ফাতিহা খুললেই ৪/৭ হয়ে যেত)।
        // পড়া গোনা হয় শুধু বর্তমান পড়ার আয়াতে থামলে (trackReadingAyah)
        // অথবা অডিওতে আয়াত শেষ হলে।
        visibleAyahs.add(ayah);
      } else if (!en.isIntersecting) {
        // Only leaving the screen cancels dwell. A threshold crossing
        // while still partly visible must not cancel it (v3.42.6 bug:
        // tall cards kept cancelling their own timer, % never moved).
        visibleAyahs.delete(ayah);
        if (readTimers.has(ayah)) { clearTimeout(readTimers.get(ayah)); readTimers.delete(ayah); }
      }
    }
  }, { threshold: [0, 0.1, 0.25, 0.5, 0.75], rootMargin: "-70px 0px -40px 0px" });
  document.querySelectorAll("#ayahList .ayah").forEach((el) => readObserver.observe(el));
}
function topmostVisibleAyah() {
  if (currentView !== "readerView" || !renderedSurah) return null;
  const off = stickyOffset();
  let best = null;
  document.querySelectorAll("#ayahList .ayah").forEach((el) => {
    if (best !== null) return;
    const r = el.getBoundingClientRect();
    if (r.bottom > off + 10 && r.top < window.innerHeight)
      best = Number(el.id.replace("ayah-", ""));
  });
  return best;
}

/* ----- Place save / restore ----- */
function capturePlace(reason) {
  const ayah = currentView === "readerView"
    ? (readingAyah ||
       (player.surah === currentSurah ? player.ayah : null) ||
       (lastRead && lastRead.surah === currentSurah ? lastRead.ayah : 1))
    : null;
  return {
    reason: reason || "hide",
    view: currentView === "readerView" ? "reader"
      : currentView === "panelView" ? "panel"
      : currentView === "aboutView" ? "about" : "home",
    panel: currentView === "panelView"
      ? (currentPanel ||
         (history.state && history.state.panel) ||
         (location.hash.startsWith("#panel-") ? location.hash.slice(7) : null))
      : null,
    surah: currentSurah, ayah, scrollY: window.scrollY,
    homeAnchorSurah: homeAnchorSurah || null,
    homeScrollY: homeScrollY || 0,
    homeSearch: $("searchInput") ? $("searchInput").value : "",
    surahSearch: $("surahSearchInput") ? $("surahSearchInput").value : "",
    searchReturn: searchReturn || null,
    activeHitKey: activeHitKey || null,
    audio: (player.surah && player.active) ? {
      mode: player.mode, surah: player.surah, ayah: player.ayah,
      single: !!player.single, active: true,
      position: playerAudio ? playerAudio.currentTime : 0,
    } : null,
    ts: Date.now(),
  };
}
let restoringPlace = false;
function savePlace(reason) {
  // Never overwrite the saved place with the half-restored screen
  // while a restore is still running (scroll-settle fires meanwhile).
  if (restoringPlace && reason !== "update") return;
  try { localStorage.setItem("aq-place", JSON.stringify(capturePlace(reason))); } catch (e) {}
}
/* Re-apply an exact scroll position as fonts/layout settle; a manual
   touch/wheel/key cancels so the page never yanks away from him. */
function restoreExactScroll(y) {
  if (!y) return;
  const view = currentView;
  let cancelled = false;
  const cancel = () => { cancelled = true; cleanup(); };
  const cleanup = () => {
    window.removeEventListener("touchstart", cancel);
    window.removeEventListener("wheel", cancel);
    window.removeEventListener("keydown", cancel);
  };
  window.addEventListener("touchstart", cancel, { passive: true });
  window.addEventListener("wheel", cancel, { passive: true });
  window.addEventListener("keydown", cancel);
  const apply = () => { if (!cancelled && currentView === view) window.scrollTo(0, y); };
  requestAnimationFrame(apply);
  [120, 350, 700, 1200].forEach((ms) => setTimeout(apply, ms));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(apply);
  setTimeout(cleanup, 1800);
}
let toastTimer = null;
function showToast(msg) {
  const t = $("toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), 4500);
}
async function restorePlace(place, afterUpdate) {
  if (!place) { if (afterUpdate) showToast("✓ আপডেট হয়েছে"); return; }
  restoringPlace = true;
  try {
    if (place.audio && place.audio.mode) {
      player.mode = place.audio.mode;
      try { localStorage.setItem("aq-audio-mode", player.mode); } catch (e) {}
      updatePlayerUi();
    }
    if (place.homeAnchorSurah) homeAnchorSurah = place.homeAnchorSurah;
    if (place.homeScrollY) homeScrollY = place.homeScrollY;
    if (place.view === "reader" && place.surah) {
      history.replaceState({ app: true, view: "home", scrollY: 0 }, "", location.pathname);
      // Exact scroll, not just the ayah top: he lands mid-ayah exactly
      // where he left, with that ayah glowing.
      if ((place.scrollY || 0) > 10)
        await openSurah(place.surah, undefined, { scrollY: place.scrollY });
      else
        await openSurah(place.surah, place.ayah || 1, { flash: true });
      if (place.ayah) {
        setReadingAyah(place.ayah);
        const sel = $("readerAyahSelect");
        if (sel) sel.value = String(place.ayah);
        const card = $("ayah-" + place.ayah);
        if (card) { card.classList.add("flash"); setTimeout(() => card.classList.remove("flash"), 2200); }
      }
      restoreExactScroll(place.scrollY || 0);
      if (place.surahSearch) {
        $("surahSearchInput").value = place.surahSearch;
        inSurahSearch(place.surahSearch);
      }
      if (place.audio && place.audio.surah && place.audio.ayah) {
        restoredAudio = place.audio; // paused at that ayah; never autoplay
        playerStatus(`অডিও যেখানে ছিলে: সূরা ${surahName(place.audio.surah)} · আয়াত ${bnNum(place.audio.ayah)}। ▶ আবার চালাও চাপলে সেখান থেকে শুনতে পারবে।`);
        updatePlayerUi(); // floating resume player, not hidden at reader top
      }
    } else if (place.view === "panel" && place.panel &&
               (typeof validPanel !== "function" || validPanel(place.panel))) {
      history.replaceState({ app: true, view: "home", scrollY: 0 }, "", location.pathname);
      pushNav({ view: "panel", panel: place.panel });
      showPanelUi(place.panel, place.scrollY || 0);
      restoreExactScroll(place.scrollY || 0);
    } else if (place.view === "about") {
      history.replaceState({ app: true, view: "home", scrollY: 0 }, "", location.pathname);
      openAbout();
      restoreExactScroll(place.scrollY || 0);
    } else {
      const q = place.homeSearch || "";
      if (q) {
        $("searchInput").value = q;
        renderList(q);
        syncSearchClear();
        await liveSearch(q); // search results come back too
      }
      searchReturn = place.searchReturn || null;
      activeHitKey = place.activeHitKey || null;
      show("homeView", place.scrollY || 0);
      homeScrollY = place.scrollY || 0;
      renderContinue();
      const box = $("searchResults");
      if (box) applyActiveHit(box);
      applyActiveSurahRow();
      restoreExactScroll(place.scrollY || 0);
    }
  } finally {
    restoringPlace = false;
    savePlace("restored");
  }
  if (afterUpdate) showToast("✓ আপডেট হয়েছে — আগের জায়গায় ফিরে এসেছো");
}

/* ----- Live update detection while the app is running ----- */
function cmpVersion(a, b) {
  const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}
/* v3.52.33: the old "aq-applied-version" marker must never gate the
   banner. A tab still running an old version (e.g. v3.52.24) while
   another tab/app copy had already run a newer one kept that marker
   at the newer version, so every update banner was suppressed in the
   old tab forever. The running APP_VERSION is the only comparison. */
function clearLegacyAppliedMarker() {
  try { localStorage.removeItem("aq-applied-version"); } catch (e) {}
}
function updateDismissed(v) {
  try {
    const d = JSON.parse(localStorage.getItem("aq-update-dismissed") || "null");
    // "পরে" hides it for this session (reappears next app open), or for
    // 2 hours if the app simply stays open.
    return !!(d && d.version === v &&
      sessionStorage.getItem("aq-update-dismissed-session") === v &&
      Date.now() < d.until);
  } catch (e) { return false; }
}
function maybeShowUpdate() {
  if (!pendingUpdate) return;
  // Never show for a version already running or already applied (v2.4.2 fix:
  // banner kept reappearing after updating because APP_VERSION was stale).
  if (cmpVersion(pendingUpdate.version, APP_VERSION) <= 0) {
    pendingUpdate = null;
    $("updateBanner").classList.add("hidden");
    return;
  }
  if ((player.active && !playerAudio.paused) || modalOpen) {
    // Never interrupt audio / a popup, but retry soon after it ends
    // instead of waiting for the next 30s poll (v3.52.33).
    if (!updateRetryTimer)
      updateRetryTimer = setTimeout(() => {
        updateRetryTimer = null; maybeShowUpdate();
      }, 4000);
    return;
  }
  const u = pendingUpdate;
  $("updateVersion").textContent = `নতুন ভার্সন v${u.version} এসেছে (এখন চলছে v${APP_VERSION})`;
  const notes = (u.notes_bn && u.notes_bn.length) ? u.notes_bn
    : ["কিছু ঠিক করা ও উন্নত করা হয়েছে।"];
  $("updateNotes").innerHTML = notes.map((n) => `<li>${esc(n)}</li>`).join("");
  $("updateBanner").classList.remove("hidden");
}
async function checkForUpdate() {
  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) reg.update().catch(() => {});
    }
  } catch (e) { /* ignore */ }
  try {
    const res = await fetch("version.json?t=" + Date.now(), { cache: "no-store" });
    if (!res.ok) return;
    const v = await res.json();
    if (v.version && cmpVersion(v.version, APP_VERSION) > 0 &&
        !updateDismissed(v.version)) {
      pendingUpdate = v;
      maybeShowUpdate();
    } else {
      pendingUpdate = null;
      $("updateBanner").classList.add("hidden");
    }
  } catch (e) { /* offline: try again next poll */ }
}
async function applyUpdate() {
  if (!pendingUpdate) return;
  const v = pendingUpdate.version;
  savePlace("update"); // remember exactly where he is
  try { localStorage.setItem("aq-just-updated", JSON.stringify({ version: v, ts: Date.now() })); } catch (e) {}
  // No applied-version marker is written: if this reload somehow
  // still lands on the old version, the banner must come back.
  const btn = $("updateNowBtn");
  btn.textContent = "আপডেট হচ্ছে… অনুগ্রহ করে একটু অপেক্ষা করুন"; btn.disabled = true;
  let reloaded = false;
  const reloadFresh = () => {
    if (reloaded) return; reloaded = true;
    const u = new URL(location.href);
    u.searchParams.set("aqv", v);
    location.replace(u.toString());
  };
  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        // Wait until the NEW worker has fully precached the new shell
        // and taken control. The old code reloaded after a fixed
        // 1.6s, long before precaching ~70 shell files finished, so
        // the old cache-first worker served the old version again and
        // only a later manual refresh showed the update.
        const controlled = new Promise((resolve) => {
          navigator.serviceWorker.addEventListener(
            "controllerchange", () => resolve(true), { once: true });
          setTimeout(() => resolve(false), 45000);
        });
        await reg.update().catch(() => {});
        let worker = reg.waiting || reg.installing;
        if (!worker) {
          worker = await new Promise((resolve) => {
            const to = setTimeout(() => resolve(null), 3000);
            reg.addEventListener("updatefound", () => {
              clearTimeout(to); resolve(reg.installing);
            }, { once: true });
          });
        }
        if (worker) {
          if (worker.state !== "installed" && worker.state !== "activated") {
            await new Promise((resolve) => {
              const to = setTimeout(resolve, 45000);
              worker.addEventListener("statechange", () => {
                if (worker.state === "installed" ||
                    worker.state === "activated" ||
                    worker.state === "redundant") {
                  clearTimeout(to); resolve();
                }
              });
            });
          }
          if (reg.waiting) reg.waiting.postMessage({ type: "SKIP_WAITING" });
          else if (worker.state === "installed")
            worker.postMessage({ type: "SKIP_WAITING" });
          if (worker.state !== "redundant" && await controlled) {
            reloadFresh(); return;
          }
        }
      }
    }
  } catch (e) { /* fall through to cache-clear reload below */ }
  // Fallback: no new worker took control (already active, or install
  // failed). Clear only the app-shell caches — audio, offline
  // downloads and saved data stay — then reload cache-busted so the
  // network serves the new shell in this same reload.
  try {
    if ("caches" in window) {
      const keep = ["akkhorik-quran-audio-v2", "akkhorik-quran-offline-v1",
                    "akkhorik-quran-data-v1"];
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => !keep.includes(k))
        .map((k) => caches.delete(k)));
    }
  } catch (e) { /* reload anyway */ }
  reloadFresh();
}
function initLiveUpdate() {
  // Strip the ?aqv= update-reload marker so later reloads use cache.
  try {
    const u = new URL(location.href);
    if (u.searchParams.has("aqv")) {
      u.searchParams.delete("aqv");
      history.replaceState(history.state, "", u.toString());
    }
  } catch (e) {}
  clearLegacyAppliedMarker(); // old marker suppressed banners (v3.52.33)
  $("updateNowBtn").addEventListener("click", applyUpdate);
  $("updateLaterBtn").addEventListener("click", () => {
    if (pendingUpdate) {
      try {
        localStorage.setItem("aq-update-dismissed", JSON.stringify({
          version: pendingUpdate.version, until: Date.now() + 2 * 60 * 60 * 1000 }));
        sessionStorage.setItem("aq-update-dismissed-session", pendingUpdate.version);
      } catch (e) {}
    }
    $("updateBanner").classList.add("hidden");
  });
  checkForUpdate();
  setInterval(checkForUpdate, 30000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkForUpdate();
    else savePlace("hide");
  });
  window.addEventListener("focus", checkForUpdate);
  window.addEventListener("online", checkForUpdate);
  window.addEventListener("pageshow", checkForUpdate);
  if ("serviceWorker" in navigator)
    navigator.serviceWorker.addEventListener("controllerchange", () => setTimeout(checkForUpdate, 300));
  window.addEventListener("pagehide", () => savePlace("hide"));
}

