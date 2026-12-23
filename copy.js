// Copy-text builder — Mamun's exact order/format.
// Pure function so it can be unit-tested in Node.
(function (global) {
  "use strict";
  var ORDER = [
    "bismillah", "arabic", "pron", "bn", "en",
    "surahNo", "surahName", "ayahNo", "totalAyahs", "revelation", "shan"
  ];
  function buildCopyText(fields, selected) {
    var lines = [];
    var meta = [];
    ORDER.forEach(function (key) {
      if (!selected[key]) return;
      var v = fields[key];
      if (v === undefined || v === null || v === "" || v === false) return;
      if (key === "bismillah") lines.push("بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ");
      else if (key === "surahNo") meta.push("সূরা নং: " + v);
      else if (key === "surahName") meta.push("সূরার নাম: " + v);
      else if (key === "ayahNo") meta.push("আয়াত নং: " + v);
      else if (key === "totalAyahs") meta.push("মোট আয়াত: " + v);
      else if (key === "revelation") meta.push("নাযিল: " + v);
      else if (key === "shan") {
        if (meta.length) { lines.push.apply(lines, meta); meta = []; }
        lines.push("");
        lines.push("শানে নুযূল: " + v);
      } else lines.push(v);
    });
    if (meta.length) lines.push.apply(lines, meta);
    return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  global.buildCopyText = buildCopyText;
  global.COPY_ORDER = ORDER;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { buildCopyText: buildCopyText, COPY_ORDER: ORDER };
  }
})(typeof window !== "undefined" ? window : globalThis);
