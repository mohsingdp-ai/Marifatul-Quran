"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const Recite = require("../recite.js");
const I18N = require("../i18n.js");

const t = (k, v) => I18N.t(k, v);
const ev = (id, state, cls, ayah, word, extra) =>
  Object.assign({ type: "checker", id, state, errorClass: cls, location: { surah: 1, ayah, word } }, extra);

test("a mistake shows once confirmed and comes down when resolved", () => {
  let m = {};
  m = Recite.applyChecker(m, ev("a", "suspected", "short_vowel", 2, 1));
  assert.deepStrictEqual(Object.keys(m), [], "suspected is not shown");
  m = Recite.applyChecker(m, ev("a", "confirmed", "short_vowel", 2, 1));
  assert.deepStrictEqual(Object.keys(m), ["a"]);
  m = Recite.applyChecker(m, ev("a", "resolved", "short_vowel", 2, 1));
  assert.deepStrictEqual(Object.keys(m), []);
});

test("a word still owed (suspected + due) shows, and goes on uncertain", () => {
  let m = Recite.applyChecker({}, ev("b", "suspected", "omitted_word", 3, 2, { due: true }));
  assert.deepStrictEqual(Object.keys(m), ["b"]);
  m = Recite.applyChecker(m, ev("b", "uncertain", "omitted_word", 3, 2));
  assert.deepStrictEqual(Object.keys(m), []);
});

test("applyChecker does not change its input", () => {
  const before = {};
  Recite.applyChecker(before, ev("c", "confirmed", "wrong_word", 1, 1));
  assert.deepStrictEqual(before, {});
});

test("marks outside the passage are dropped and the rest sorted in reading order", () => {
  const marks = {
    x: ev("x", "confirmed", "ghunna", 5, 3),
    y: ev("y", "confirmed", "wrong_word", 2, 4),
    z: ev("z", "confirmed", "wrong_word", 9, 1),
    w: ev("w", "confirmed", "tafkheem", 2, 1)
  };
  const out = Recite.sortedMarks(marks, { surah: 1, fromAyah: 1, toAyah: 7 });
  assert.deepStrictEqual(out.map((m) => m.id), ["w", "y", "x"]);
});

test("memorization vs pronunciation classes", () => {
  for (const c of ["wrong_word", "omitted_word", "added_word", "skipped_passage"]) assert.ok(Recite.isMemorization(c), c);
  for (const c of ["short_vowel", "missing_shadda", "tafkheem", "consonant_sad_sin"]) assert.ok(!Recite.isMemorization(c), c);
});

test("a harakah note names the letter and the vowel expected and heard, or dropped", () => {
  if (I18N.setLang) I18N.setLang("en");
  // al-hamdu read as al-hamda: the pesh on د heard as zabar.
  const swap = Recite.noteFor({ errorClass: "short_vowel", expected: "حaمدu", observed: "حaمدa" }, t);
  assert.strictEqual(swap, "Harakah: دُ (pesh) read as دَ (zabar)");
  const dropped = Recite.noteFor({ errorClass: "short_vowel", expected: "كaتiبa", observed: "كaتبa" }, t);
  assert.strictEqual(dropped, "Harakah dropped: تِ (zer) not heard");
  // Tilawa's own symbols (heavy ra, qalqalah) show as the letter in the mushaf.
  assert.strictEqual(Recite.noteFor({ errorClass: "short_vowel", expected: "ʀaB", observed: "ʀiB" }, t),
    "Harakah: رَ (zabar) read as رِ (zer)");
  // No phonemes to compare: the class label.
  assert.strictEqual(Recite.noteFor({ errorClass: "short_vowel" }, t), Recite.labelFor("short_vowel", t));
  assert.strictEqual(Recite.noteFor({ errorClass: "ghunna", expected: "نna", observed: "na" }, t), Recite.labelFor("ghunna", t));
});

test("every error class Tilawa can send has a label in both languages", () => {
  const classes = ["wrong_word", "omitted_word", "added_word", "skipped_passage", "short_vowel", "long_vowel",
    "vowel_length", "consonant_other", "missing_shadda", "madd_natural", "tafkheem", "ghunna", "qalqalah"]
    .concat(Object.keys(Recite.LETTER_PAIRS));
  for (const lang of ["en", "ur"]) {
    I18N.setLang ? I18N.setLang(lang) : null;
    for (const c of classes) {
      const label = Recite.labelFor(c, (k, v) => I18N.t(k, v));
      assert.ok(label && !label.includes("recite.") && !label.includes("_"), lang + " " + c + " -> " + label);
    }
  }
  assert.match(Recite.labelFor("consonant_sad_sin", t), /ص.*س/);
});

test("the speech files the library will ask for are in the repo, whole", () => {
  const dir = path.join(__dirname, "../vendor/tilawa/");
  const lib = fs.readFileSync(dir + "tilawa-web.js", "utf8");
  const sha = (f) => require("node:crypto").createHash("sha256").update(fs.readFileSync(dir + "v6/" + f)).digest("hex");
  for (const f of ["models/tilawa-v6-lite-int8/2/model.onnx", "models/tilawa-v6-verifier-int8/2/verifier.onnx", "reference/ref-v6-45.json"]) {
    assert.ok(lib.includes(f.slice(0, f.lastIndexOf("/") + 1)), f);
    assert.ok(lib.includes(sha(f)), f + " does not match the library");
  }
  const wasm = /ORT_WASM = ASSET_BASE \+ "([^"]+)"/.exec(fs.readFileSync(path.join(__dirname, "../recite.js"), "utf8"))[1];
  assert.ok(fs.existsSync(dir + "v6/" + wasm), wasm);
});
