/* আক্ষরিক কোরআন — Google account + cloud sync (Firebase Auth + Firestore).
   - Login: Google account picker (prompt=select_account) — সব Gmail অ্যাকাউন্ট
     দেখাবে, যেটা সিলেক্ট করে Continue দেবে সেটাতেই লগইন হবে।
   - Sync: bookmarks, folders, reading progress, last read, settings
     -> Firestore users/{uid} (rules: শুধু নিজের ডকুমেন্ট).
   - Config না থাকলে (firebase-config.js-এ null) বাটনই দেখাবে না। */
(function () {
  "use strict";
  var cfg = window.AQ_FIREBASE_CONFIG;
  if (!cfg || !cfg.apiKey || !cfg.projectId) return;

  var user = null, db = null, auth = null, unsub = null;
  var lastUploadedHash = "", applyingRemote = false, uploadTimer = null;
  /* MERGE-FIRST GATE: nothing uploads until the first cloud copy has
     been fetched and merged with local data. An empty/fresh app can
     therefore never overwrite (delete) existing cloud bookmarks, and
     offline local data merges in instead of being replaced. */
  var initialSyncDone = false;

  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement("script");
      s.src = src; s.onload = res; s.onerror = rej;
      document.head.appendChild(s);
    });
  }

  function collectAll() {
    var data = (typeof collectExportData === "function") ? collectExportData() : {};
    data.extraSettings = {};
    ["aq-theme", "aq-no-arabic", "aq-search-mode", "aq-tafsir-id"].forEach(function (k) {
      try { data.extraSettings[k] = localStorage.getItem(k); } catch (e) {}
    });
    return data;
  }

  function hashOf(data) {
    var c = Object.assign({}, data); delete c.exportedAt;
    return JSON.stringify(c);
  }

  function applyRemote(data) {
    if (!data || typeof validateImport !== "function") return;
    var incoming = validateImport(data);
    if (!incoming) return;
    applyingRemote = true;
    try {
      applyImport(incoming, "merge", { silent: true });
      if (data.extraSettings) {
        Object.keys(data.extraSettings).forEach(function (k) {
          // Fill only what this device has not set — never overwrite
          // a local choice with the cloud copy during merge.
          var cur = null;
          try { cur = localStorage.getItem(k); } catch (e) {}
          if (data.extraSettings[k] != null && cur == null)
            try { localStorage.setItem(k, data.extraSettings[k]); } catch (e) {}
        });
      }
    } finally { applyingRemote = false; }
  }

  function upload() {
    if (!user || !db || applyingRemote || !initialSyncDone) return;
    var data = collectAll(), h = hashOf(data);
    if (h === lastUploadedHash) return;
    lastUploadedHash = h;
    db.collection("users").doc(user.uid).set({
      profile: { name: user.displayName || "", email: user.email || "" },
      data: data,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true }).then(function () {
      setStatus("☁️ ক্লাউডে সেভ হয়েছে");
    }).catch(function () {
      lastUploadedHash = "";
      setStatus("☁️ সেভ হয়নি — ইন্টারনেট দেখো");
    });
  }

  function scheduleUpload() {
    clearTimeout(uploadTimer);
    uploadTimer = setTimeout(upload, 1500);
  }

  /* localStorage বদল ধরার সহজ উপায়: মাঝে মাঝে hash মিলিয়ে দেখা */
  setInterval(function () {
    if (!user || applyingRemote || !initialSyncDone) return;
    if (hashOf(collectAll()) !== lastUploadedHash) scheduleUpload();
  }, 4000);

  /* ---------- UI ---------- */
  var btn, mainEl, subEl;
  function setStatus(t) { if (subEl) subEl.textContent = t; }
  function renderBtn() {
    if (!btn) return;
    if (user) {
      mainEl.textContent = "☁️ " + (user.displayName || user.email || "আমার অ্যাকাউন্ট");
      setStatus("লগইন আছে · বুকমার্ক ক্লাউডে সিঙ্ক হচ্ছে · বের হতে চাপ দাও");
    } else {
      mainEl.textContent = "Google দিয়ে লগইন করো";
      setStatus("বুকমার্ক ও পড়ার জায়গা ক্লাউডে সেভ থাকবে");
    }
  }
  function buildBtn() {
    var grid = document.querySelector(".options-grid");
    if (!grid || document.getElementById("cloudSyncBtn")) return;
    btn = document.createElement("button");
    btn.id = "cloudSyncBtn";
    btn.className = "option-card opt-cloud";
    btn.type = "button";
    btn.innerHTML = '<span class="opt-icon" aria-hidden="true">☁️</span>' +
      '<span class="opt-main"></span><span class="opt-sub"></span>';
    mainEl = btn.querySelector(".opt-main");
    subEl = btn.querySelector(".opt-sub");
    grid.insertBefore(btn, grid.firstChild);
    btn.onclick = function () { user ? signOut() : signIn(); };
    renderBtn();
  }

  function signIn() {
    var provider = new firebase.auth.GoogleAuthProvider();
    /* সব Gmail অ্যাকাউন্ট দেখাও — যেটা সিলেক্ট করবে সেটাই লগইন */
    provider.setCustomParameters({ prompt: "select_account" });
    auth.signInWithPopup(provider).catch(function (e) {
      if (e && (e.code === "auth/popup-blocked" ||
                e.code === "auth/operation-not-supported-in-this-environment"))
        return auth.signInWithRedirect(provider);
      if (e && e.code !== "auth/popup-closed-by-user" &&
          e.code !== "auth/cancelled-popup-request")
        setStatus("লগইন হয়নি — আবার চেষ্টা করো");
    });
  }
  function signOut() {
    if (!confirm("লগআউট করবে? বুকমার্ক এই ফোনে থেকেই যাবে, ক্লাউডেও সেভ থাকবে।")) return;
    auth.signOut();
  }

  function onUser(u) {
    user = u;
    initialSyncDone = false;
    renderBtn();
    if (unsub) { unsub(); unsub = null; }
    if (!u) return;
    setStatus("☁️ ক্লাউড থেকে ডাটা আনা হচ্ছে…");
    var ref = db.collection("users").doc(u.uid);
    ref.get().then(function (snap) {
      if (snap.exists && snap.data() && snap.data().data) {
        applyRemote(snap.data().data);   // cloud + local MERGE, কিছুই মুছবে না
      }
      initialSyncDone = true;            // merge শেষ — এখনই প্রথম আপলোড
      lastUploadedHash = "";             // merged অবস্থা আপলোড
      upload();
      unsub = ref.onSnapshot(function (s) {
        if (!s.exists || !s.data() || !s.data().data) return;
        if (s.metadata.hasPendingWrites) return;  // নিজের আপলোড
        applyRemote(s.data().data);      // অন্য ডিভাইসের ডাটা merge
        scheduleUpload();                // merged union ফেরত পাঠাও
        setStatus("☁️ অন্য ডিভাইস থেকে আপডেট এসেছে");
      });
    }).catch(function () {
      // Cloud copy not fetched: keep the gate CLOSED so local (possibly
      // empty) data can never overwrite the cloud copy. Retry on focus.
      setStatus("☁️ ক্লাউডে পৌঁছানো যায়নি — ইন্টারনেট দেখো");
      setTimeout(function () { if (user === u && !initialSyncDone) onUser(u); }, 15000);
    });
  }

  var V = "10.14.1";
  Promise.all([
    loadScript("https://www.gstatic.com/firebasejs/" + V + "/firebase-app-compat.js"),
    loadScript("https://www.gstatic.com/firebasejs/" + V + "/firebase-auth-compat.js"),
    loadScript("https://www.gstatic.com/firebasejs/" + V + "/firebase-firestore-compat.js")
  ]).then(function () {
    firebase.initializeApp(cfg);
    auth = firebase.auth();
    db = firebase.firestore();
    try { db.enablePersistence({ synchronizeTabs: true }).catch(function () {}); } catch (e) {}
    buildBtn();
    auth.getRedirectResult().catch(function () {});
    auth.onAuthStateChanged(onUser);
  }).catch(function () { /* offline / blocked: app আগের মতোই চলবে */ });
})();
