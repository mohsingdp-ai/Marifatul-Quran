"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

// app.js is one browser IIFE, so lift the root sheet's table out of its source.
const src = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
const grab = (name) => src.match(new RegExp("function " + name + "\\([\\s\\S]*?\\n  }\\n"))[0];
const line = (name) => src.match(new RegExp("var " + name + " = .*;\\n"))[0];
const escapeHtml = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const roots = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "asset", "roots.json"), "utf8"));
const window = { MQ_MORPH_UR: { verbForm: { VF3: "باب مفاعلہ", VF6: "باب تفاعل", VF4: "باب افعال" } } };
const { rootEntryHtml, rootMeaningFor, rootRowFor } = new Function("escapeHtml", "rootDict", "window",
  line("ROOT_PIECE") + line("ROOT_NEXT_WORD") + line("rootMeaningCache") +
  ["rootPieces", "rootRich", "rootLineColon", "rootRowParts", "rootRowHtml", "rootRows", "rootEntryHtml",
    "rootSkeleton", "rootMeaningFor", "rootRowFor"].map(grab).join("") +
  "return { rootEntryHtml, rootMeaningFor, rootRowFor };")(escapeHtml, roots, window);
const rows = (html) => html.split("<div class=\"rs-row\">").slice(1);
const text = (html) => html.replace(/<[^>]+>/g, "");

test("ک ت ب: one box per word, each with its own ayah", () => {
  const r = rows(rootEntryHtml(roots["كتب"][3]));
  assert.strictEqual(r.length, 6);
  assert.match(r[0], /كَتَبَ يَكْتُبُ/);
  assert.match(r[0], /باب \(ن\)/);
  assert.strictEqual((r[0].match(/rs-ayah/g) || []).length, 2); // 2:183 and 2:282
  assert.match(r[1], /كِتَابٌ/);
  assert.match(r[1], /اسمِ ذات/);
  assert.match(r[1], /ذٰلِكَ الْكِتٰبُ لَا رَيْبَ فِيْهِ[\s\S]*البقرۃ ۲:۲</);
});

test("ر ی ب: a second word after ؛ gets its own box", () => {
  const r = rows(rootEntryHtml(roots["ريب"][3]));
  const murib = r.find((x) => /مُرِيْبٌ/.test(x.split("rs-mean")[0]));
  assert.ok(murib, "مُرِيْبٌ heads a box");
  assert.match(murib, /اسم الفاعل/);
  assert.match(murib, /مُرِيْبٍ﴾/);
  assert.doesNotMatch(murib, /اَرَابَ/);
});

test("Urdu-only lines go under the table", () => {
  const html = rootEntryHtml(roots["كون"][3]);
  assert.match(html, /<p class="rs-note">اردو میں اس مادے سے: کائنات۔<\/p>/);
  assert.match(html, /rs-note">«شیرازہ بندِ/);
});

test("no Arabic word or ayah is lost from any entry", () => {
  for (const [root, r] of Object.entries(roots)) {
    const html = rootEntryHtml(r[3]);
    assert.doesNotMatch(html, /[\x01\x02]/, root + " shows a raw marker");
    const shown = text(html);
    for (const m of r[3].matchAll(/\x01[aq]([^\x02]*)\x02/g)) {
      assert.ok(shown.includes(escapeHtml(m[1]).replace(/&[a-z]+;/g, "")), root + " lost " + m[1]);
    }
  }
});

test("a word gets its own box's meaning, not the root's first", () => {
  // The corpus tags التَّكَاثُرُ VF3, so the letters, not the باب, find its تفاعل box.
  assert.strictEqual(rootMeaningFor("كثر", ["تَّكَاثُرُ", 0, "N", "VN", "M", "كثر", "VN,VF3,NOM"]),
    "کثرت میں ایک دوسرے سے آگے بڑھنے کا مقابلہ کرنا");
  // A conjugated verb, matched by its باب.
  assert.strictEqual(rootMeaningFor("كثر", ["أَكْثَرُوا۟", 0, "V", "PERF", "3MP", "كثر", "VF4"]), "زیادہ کرنا");
  // Same letters as أَرَى يُرِي (افعال), but يَرَى is ثلاثی.
  assert.notStrictEqual(rootMeaningFor("رأي", ["يَرَى", 0, "V", "IMPF", "3MS", "رأي", ""]), "دکھانا، سمجھانا");
  // The root's own first word keeps the prebuilt first meaning.
  assert.strictEqual(rootMeaningFor("كثر", ["كَثُرَ", 0, "V", "PERF", "3MS", "كثر", ""]), "");
});

test("the sheet marks the tapped word's box", () => {
  const seg = ["تَّكَاثُرُ", 0, "N", "VN", "M", "كثر", "VN,VF3,NOM"];
  const boxes = rootEntryHtml(roots["كثر"][3], rootRowFor("كثر", seg)).split("<div class=\"rs-row").slice(1);
  const mine = boxes.filter((b) => b.startsWith(" rs-mine"));
  assert.strictEqual(mine.length, 1);
  assert.match(mine[0], /تَكَاثَرَ يَتَكَاثَرُ/);
  assert.strictEqual(rootEntryHtml(roots["كثر"][3], -1).indexOf("rs-mine"), -1);
});
