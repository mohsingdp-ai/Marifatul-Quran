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
const { rootEntryHtml } = new Function("escapeHtml",
  line("ROOT_PIECE") + line("ROOT_NEXT_WORD") +
  ["rootPieces", "rootRich", "rootLineColon", "rootRowParts", "rootRowHtml", "rootEntryHtml"].map(grab).join("") +
  "return { rootEntryHtml };")(escapeHtml);

const roots = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "asset", "roots.json"), "utf8"));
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
