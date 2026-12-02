/**
 * The Urdu root dictionary (قرآنی مادّوں کی لغت, Muhammad Rizwan Zubair) for the root tags,
 * the root strip on a word's grammar card and the root sheet.
 *
 * The site embeds the whole dictionary as one gzipped, base64 blob: [["ک ت ب", entry], ...].
 * An entry marks its pieces as \x01<kind>text\x02 — h root, v باب, a Arabic, s separator,
 * q Quran, r reference, u Urdu usage — and the app styles them as they are.
 *
 * Keys are rewritten to the corpus's own roots (كتب, أله, هدي) so the app looks up seg[5]
 * as is. Each root keeps how many Quran words use it, a short meaning for the tag and a
 * longer one for the strip, cut from the entry's first line.
 *
 * Run:  node scripts/build-root-dictionary.js [saved-page.html]
 * Out:  asset/roots.json
 */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const assert = require("assert");

const ROOT = path.join(__dirname, "..");
const URL = "https://www.rizwanzubair.net/quran-arabic-grammar/quranic-root-words";

/** The site spells roots with Urdu letters and a bare alif for hamza; the corpus does not. */
function rootKey(r) {
  const map = { "أ": "ا", "إ": "ا", "ء": "ا", "آ": "ا", "ؤ": "ا", "ئ": "ا", "ي": "ی", "ى": "ی", "ه": "ھ", "ك": "ک", "ة": "ت" };
  return r.replace(/\s+/g, "").replace(/./g, (c) => map[c] || c);
}

/**
 * The first meaning in the entry as plain text: what follows the first ":" of the first line
 * that has one. Four-letter roots put the root alone on line one; a verb the Quran never
 * uses says so in brackets and leaves the meaning to the next line.
 */
function firstGloss(entry) {
  for (const line of entry.split("\n")) {
    const gloss = lineGloss(line);
    if (gloss) return gloss;
  }
  return "";
}

function lineGloss(raw) {
  // Asides in brackets go too: "(اصلی: هَدَيَ)" holds a colon of its own.
  // Arabic words stay (حالتِ رفع میں أَبُو); the root, باب, ayat and Urdu notes go.
  const line = raw
    .replace(/\x01a([^\x02]*)\x02/g, "$1")
    .replace(/\x01[a-z][^\x02]*\x02/g, "")
    .replace(/\([^()]*\)|\[[^\]]*\]/g, "");
  const at = line.indexOf(":");
  if (at === -1) return "";
  return line.slice(at + 1)
    .replace(/\s+([؛،۔:])/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/^[\s—:،؛۔]+|[\s—:،؛۔]+$/g, "");
}

/** A few words for the tag: up to the first comma, semicolon or full stop. */
function shortMeaning(entry) {
  return firstGloss(entry).split(/[،؛۔(:]/)[0].trim();
}

/** A sentence for the strip: up to the first full stop, at most ~140 letters. */
function longMeaning(entry) {
  let s = firstGloss(entry).split("۔")[0].replace(/[؛،\s]+$/, "");
  if (s.length > 140) s = s.slice(0, s.lastIndexOf(" ", 140)) + "…";
  return s;
}

function corpusRoots() {
  const counts = {};
  for (let p = 1; p <= 30; p++) {
    const morph = JSON.parse(fs.readFileSync(path.join(ROOT, "asset", "morphology", "para-" + p + ".json"), "utf8"));
    for (const ref in morph) {
      for (const segs of morph[ref]) {
        // A word counts once for its root, however many pieces it has.
        const root = (segs.find((s) => s[5]) || [])[5];
        if (root) counts[root] = (counts[root] || 0) + 1;
      }
    }
  }
  return counts;
}

async function main() {
  const html = process.argv[2]
    ? fs.readFileSync(process.argv[2], "utf8")
    : await (await fetch(URL)).text();
  // The dictionary page sits HTML-escaped in an attribute; its blob is the longest run of
  // base64 that starts like gzip ("H4sI").
  const blob = (html.match(/H4sI[A-Za-z0-9+/=]{1000,}/g) || []).sort((a, b) => b.length - a.length)[0];
  if (!blob) throw new Error("dictionary data not found on the page");
  const entries = JSON.parse(zlib.gunzipSync(Buffer.from(blob, "base64")).toString("utf8"));

  const site = {};
  for (const [root, entry] of entries) site[rootKey(root)] = entry;

  const counts = corpusRoots();
  const out = {};
  const missing = [];
  for (const root of Object.keys(counts).sort()) {
    const entry = site[rootKey(root)];
    if (!entry) { missing.push(root + " ×" + counts[root]); continue; }
    out[root] = [counts[root], shortMeaning(entry), longMeaning(entry), entry];
  }

  // Self-check against entries read by hand.
  assert.strictEqual(entries.length, 1675, "the site lists 1,675 roots");
  assert.strictEqual(out["كتب"][0], 319);
  assert.strictEqual(out["كتب"][1], "اصل معنی جوڑنا اور سینا");
  assert.ok(out["هدي"][1].startsWith("رہنمائی کرنا"));
  assert.ok(out["أله"] && out["ريب"] && out["وقي"], "hamza, ya and ha roots map across");
  assert.ok(Object.keys(out).length > 1600);

  fs.writeFileSync(path.join(ROOT, "asset", "roots.json"), JSON.stringify(out));
  const kb = fs.statSync(path.join(ROOT, "asset", "roots.json")).size / 1024;
  console.log(Object.keys(out).length + " roots, " + kb.toFixed(0) + " KB; no entry for: " + missing.join(", "));
}

main().catch((e) => { console.error(e); process.exit(1); });
