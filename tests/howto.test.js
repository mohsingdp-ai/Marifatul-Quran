"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { en, ur } = require("../i18n.js").strings;
const root = path.join(__dirname, "..");

test("every how-to clip has its video, poster and both titles", () => {
  const src = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const keys = JSON.parse(src.match(/var HOWTO = (\[[^\]]+\])/)[1]);
  assert.ok(keys.includes("recite"), "the Recite card opens the recite clip");
  for (const k of keys) {
    for (const ext of ["mp4", "jpg"]) assert.ok(fs.existsSync(path.join(root, "asset/howto", k + "." + ext)), k + "." + ext);
    assert.ok(en["howto." + k] && ur["howto." + k], "title for " + k);
  }
});
