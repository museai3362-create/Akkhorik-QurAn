#!/usr/bin/env node
/* Generate Bengali literal-audio MP3s in Voice 2 (Helio) at NORMAL speed,
 * with emotion-aware delivery matching each ayah's mood. Emotion is carried
 * only by pauses/punctuation in the TTS input — no word of the literal
 * translation is added, removed or changed, and displayed text is untouched.
 * Output: audio/bn-v2/SSSVVV.mp3 (new path = cache-bust vs old voice),
 * audio/manifest.json, audio/mood-manifest.json, audio-parts.js.
 * Re-runnable: existing valid files are skipped unless --force is passed. */
"use strict";
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const ROOT = __dirname;
const OUT = path.join(ROOT, "audio", "bn-v2");
const RAW = path.join(ROOT, "audio", ".raw-v2");
const VOICE = "avocado_v2:MAI_03"; // Voice 2 (Helio), chosen by Mamun
const SPEED = "100"; // normal speed — he rejected slow pacing
const CONCURRENCY = 4;
const FORCE = process.argv.includes("--force");

global.window = { LITERAL_EN: {}, SHAN: {} };
eval(fs.readFileSync(path.join(ROOT, "literal.js"), "utf8"));
eval(fs.readFileSync(path.join(ROOT, "literal-89-92.js"), "utf8"));
eval(fs.readFileSync(path.join(ROOT, "literal-85-88.js"), "utf8"));

/* ---- Mood classification ---------------------------------------------
 * Categories: bhay (fear/warning), dukkho (sorrow), shantona
 * (comfort/mercy), anondo (joy/gratitude), shadharon (neutral).
 * Hand-mapped ranges for the current literal surahs, keyword fallback
 * for future batches. */
const RANGES = [
  [85,1,1,"shadharon"],[85,2,2,"bhay"],[85,3,3,"shadharon"],[85,4,6,"bhay"],[85,7,8,"dukkho"],[85,9,9,"shantona"],[85,10,10,"bhay"],[85,11,11,"anondo"],[85,12,12,"bhay"],[85,13,13,"shadharon"],[85,14,14,"shantona"],[85,15,17,"shadharon"],[85,18,20,"bhay"],[85,21,21,"shantona"],[85,22,22,"shadharon"],[86,1,3,"shadharon"],[86,4,4,"bhay"],[86,5,7,"shadharon"],[86,8,10,"bhay"],[86,11,12,"shadharon"],[86,13,13,"shantona"],[86,14,14,"shadharon"],[86,15,15,"bhay"],[86,16,16,"shantona"],[86,17,17,"bhay"],[87,1,5,"shadharon"],[87,6,8,"shantona"],[87,9,9,"shadharon"],[87,10,13,"bhay"],[87,14,15,"anondo"],[87,16,16,"bhay"],[87,17,17,"shantona"],[87,18,19,"shadharon"],[88,1,7,"bhay"],[88,8,9,"anondo"],[88,10,16,"shantona"],[88,17,22,"shadharon"],[88,23,26,"bhay"],
  [1,1,1,"shantona"],[1,2,2,"anondo"],[1,3,3,"shantona"],[1,4,4,"bhay"],
  [1,5,5,"shadharon"],[1,6,6,"shantona"],[1,7,7,"bhay"],
  [2,255,255,"shadharon"],[39,68,68,"bhay"],
  [89,1,5,"shadharon"],[89,6,14,"bhay"],[89,15,15,"shadharon"],[89,16,16,"dukkho"],
  [89,17,26,"bhay"],[89,27,28,"shantona"],[89,29,30,"anondo"],
  [90,1,3,"shadharon"],[90,4,4,"dukkho"],[90,5,7,"bhay"],[90,8,10,"shadharon"],
  [90,11,16,"shantona"],[90,17,18,"anondo"],[90,19,20,"bhay"],
  [91,1,8,"shadharon"],[91,9,9,"anondo"],[91,10,15,"bhay"],
  [92,1,4,"shadharon"],[92,5,7,"shantona"],[92,8,11,"bhay"],[92,12,13,"shadharon"],
  [92,14,16,"bhay"],[92,17,20,"shantona"],[92,21,21,"anondo"],
  [93,1,11,"shantona"],[94,1,1,"shantona"],[94,2,3,"dukkho"],[94,4,8,"shantona"],
  [95,1,4,"shadharon"],[95,5,5,"dukkho"],[95,6,6,"anondo"],[95,7,8,"bhay"],
  [96,1,5,"shadharon"],[96,6,18,"bhay"],[96,19,19,"shantona"],
  [97,1,2,"shantona"],[97,3,3,"anondo"],[97,4,5,"shantona"],
  [98,1,1,"bhay"],[98,2,3,"shadharon"],[98,4,4,"dukkho"],[98,5,5,"shadharon"],
  [98,6,6,"bhay"],[98,7,8,"anondo"],
  [99,1,6,"bhay"],[99,7,7,"anondo"],[99,8,8,"bhay"],
  [100,1,11,"bhay"],[101,1,6,"bhay"],[101,7,7,"anondo"],[101,8,11,"bhay"],
  [102,1,8,"bhay"],[103,1,1,"shadharon"],[103,2,2,"dukkho"],[103,3,3,"shantona"],
  [104,1,9,"bhay"],[105,1,5,"bhay"],
  [106,1,3,"shadharon"],[106,4,4,"shantona"],
  [107,1,7,"bhay"],[108,1,1,"anondo"],[108,2,2,"shadharon"],[108,3,3,"bhay"],
  [109,1,6,"shadharon"],[110,1,2,"anondo"],[110,3,3,"shantona"],
  [111,1,5,"bhay"],[112,1,4,"shadharon"],
  [113,1,1,"shantona"],[113,2,5,"bhay"],[114,1,1,"shantona"],[114,2,6,"bhay"],
];
const KEYWORDS = [
  ["bhay", /জাহান্নাম|আগুন|শাস্তি|দুর্ভোগ|ধ্বংস|কখনো নয়|সতর্ক|ভয়|গজব|হুতামা|হাবিয়া|জাহীম|কাঁপানো হলো|চূর্ণ|বেহুঁশ/],
  ["dukkho", /কষ্ট|দুঃখ|অভাবী|এতিম|ক্ষুধা|বোঝা|অপমানিত|ক্ষতি/],
  ["shantona", /দয়ালু|করুণাময়|শান্তি|সহজ আছে|আশ্রয়|ক্ষমা|নিরাপদ|সন্তুষ্ট/],
  ["anondo", /প্রশংসা|জান্নাত|সফল|বিজয়|কাউসার|প্রতিদান|ভালো/],
];
function moodFor(key, text) {
  const [s, a] = key.split(":").map(Number);
  for (const [rs, from, to, mood] of RANGES)
    if (s === rs && a >= from && a <= to) return mood;
  for (const [mood, re] of KEYWORDS) if (re.test(text)) return mood;
  return "shadharon";
}

/* Emotion via punctuation/pauses only. Words are never touched. */
function expressive(text, mood) {
  let t = text.trim();
  if (mood === "bhay") {
    let n = 0;
    t = t.replace(/[,;]/g, (m) => (++n <= 2 ? "..." : m));
    if (!t.includes("...") && t.length > 60)
      t = t.replace(/ (এবং|আর|তখন|অতঃপর) /, " ... $1 ");
  } else if (mood === "dukkho") {
    let n = 0;
    t = t.replace(/[,;]/g, (m) => (++n <= 1 ? "..." : m));
  } else if (mood === "shantona") {
    t = t.replace(/;/g, ",");
  }
  return t;
}
const wordsOnly = (t) => t.replace(/[।,;:...!?—–\-“”"']/g, " ").split(/\s+/).filter(Boolean).join(" ");

const fileFor = (key) => {
  const [s, a] = key.split(":").map(Number);
  return String(s).padStart(3, "0") + String(a).padStart(3, "0") + ".mp3";
};
const valid = (p) => { try { return fs.statSync(p).size > 3000; } catch { return false; } };

function run(cmd, args, stdin) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(cmd + " exit " + code + ": " + (err || out).slice(-400)))));
    if (stdin) p.stdin.write(stdin);
    p.stdin.end();
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function splitIfLarge(dest) {
  if (fs.statSync(dest).size <= 88000) return;
  const stem = dest.replace(/\.mp3$/, "");
  const dur = parseFloat(await run("ffprobe", ["-v", "error", "-show_entries",
    "format=duration", "-of", "csv=p=0", dest]));
  const n = Math.ceil(fs.statSync(dest).size / 80000);
  await run("ffmpeg", ["-y", "-v", "error", "-i", dest, "-f", "segment",
    "-segment_time", String(dur / n), "-ac", "1", "-ar", "24000",
    "-codec:a", "libmp3lame", "-b:a", "64k", stem + "-%d.mp3"]);
  const made = fs.readdirSync(OUT).filter((f) => f.startsWith(path.basename(stem) + "-")).sort();
  let kept = 0;
  for (const f of made) {
    const fp = path.join(OUT, f);
    const d = parseFloat(await run("ffprobe", ["-v", "error", "-show_entries",
      "format=duration", "-of", "csv=p=0", fp]));
    if (d < 0.3) { fs.unlinkSync(fp); continue; }
    kept++;
    fs.renameSync(fp, `${stem}-part${kept}.mp3`);
  }
  for (let i = 1; i <= kept; i++)
    fs.renameSync(`${stem}-part${i}.mp3`, `${stem}-${i}.mp3`);
  fs.unlinkSync(dest);
}

async function generateOne(key, mood) {
  const name = fileFor(key);
  const dest = path.join(OUT, name);
  const stem = name.replace(/\.mp3$/, "");
  if (!FORCE && (valid(dest) || valid(path.join(OUT, stem + "-1.mp3"))))
    return { key, status: "skip" };
  const literal = window.LITERAL[key].literal;
  const spoken = expressive(literal, mood);
  if (wordsOnly(spoken) !== wordsOnly(literal))
    throw new Error("word mismatch after expressive punctuation for " + key);
  const raw = path.join(RAW, name);
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const out = await run("/opt/hatch/bin/tts",
        ["speak", "--language", "bn", "--voice", VOICE, "--speed", SPEED,
         "--output", raw, "--text-stdin"], spoken);
      if (!valid(raw)) throw new Error("output too small");
      const meta = JSON.parse(out.trim().split("\n").pop());
      if (meta.voice && meta.voice !== VOICE)
        throw new Error("voice substituted: " + meta.voice);
      lastErr = null; break;
    } catch (e) { lastErr = e; await sleep(3000 * attempt); }
  }
  if (lastErr) throw lastErr;
  await run("ffmpeg", ["-y", "-v", "error", "-i", raw, "-ac", "1", "-ar", "24000",
    "-codec:a", "libmp3lame", "-b:a", "64k", dest]);
  if (!valid(dest)) throw new Error("compressed output too small");
  await splitIfLarge(dest);
  return { key, status: "made" };
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(RAW, { recursive: true });
  const keys = Object.keys(window.LITERAL).sort((a, b) => {
    const [as, aa] = a.split(":").map(Number), [bs, ba] = b.split(":").map(Number);
    return as - bs || aa - ba;
  });
  const moods = {};
  const moodCounts = {};
  for (const key of keys) {
    moods[key] = moodFor(key, window.LITERAL[key].literal);
    moodCounts[moods[key]] = (moodCounts[moods[key]] || 0) + 1;
  }
  console.log("moods:", JSON.stringify(moodCounts));
  const failed = [];
  let done = 0, made = 0, skipped = 0;
  const queue = [...keys];
  async function worker() {
    while (queue.length) {
      const key = queue.shift();
      try {
        const r = await generateOne(key, moods[key]);
        if (r.status === "made") made++; else skipped++;
      } catch (e) {
        failed.push({ key, error: String(e.message || e).slice(0, 300) });
        console.log("FAIL", key, String(e.message || e).slice(0, 200));
      }
      done++;
      if (done % 25 === 0 || done === keys.length)
        console.log(`progress ${done}/${keys.length} made=${made} skipped=${skipped} failed=${failed.length}`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const manifest = { generated: new Date().toISOString(),
    voice: "Voice 2 (Helio)", voiceId: VOICE, language: "bn", speed: 100,
    emotion: "mood-matched pauses/punctuation at normal speed",
    bitrate: "64kbps mono", count: 0, fileCount: 0, totalBytes: 0, parts: {} };
  for (const key of keys) {
    const stem = fileFor(key).replace(/\.mp3$/, "");
    const partFiles = fs.readdirSync(OUT).filter((f) => f === stem + ".mp3" || f.startsWith(stem + "-"));
    if (partFiles.length) {
      manifest.count++;
      if (partFiles.length > 1) manifest.parts[key] = partFiles.length;
      for (const f of partFiles) {
        manifest.fileCount++;
        manifest.totalBytes += fs.statSync(path.join(OUT, f)).size;
      }
    }
  }
  fs.writeFileSync(path.join(ROOT, "audio-parts.js"),
    "// Bengali literal audio (Voice 2) split into parts where one file would be\n" +
    "// too large to upload through the deployment connector. Player chains parts.\n" +
    "window.BN_AUDIO_PARTS = " + JSON.stringify(manifest.parts) + ";\n");
  fs.writeFileSync(path.join(ROOT, "audio", "manifest.json"), JSON.stringify(manifest, null, 1));
  fs.writeFileSync(path.join(ROOT, "audio", "mood-manifest.json"), JSON.stringify({
    generated: manifest.generated, voice: manifest.voice, speed: 100,
    categories: { bhay: "ভয়/সতর্কতা", dukkho: "কষ্ট/দুঃখ", shantona: "সান্ত্বনা/দয়া",
      anondo: "আনন্দ/কৃতজ্ঞতা", shadharon: "সাধারণ" },
    counts: moodCounts, ayahs: moods }, null, 1));
  console.log(JSON.stringify({ total: keys.length, made, skipped, failed: failed.length,
    manifestCount: manifest.count, fileCount: manifest.fileCount,
    totalMB: (manifest.totalBytes / 1048576).toFixed(2), moodCounts }));
  if (failed.length) { console.log("FAILED KEYS:", failed.map((f) => f.key).join(",")); process.exitCode = 2; }
})();
