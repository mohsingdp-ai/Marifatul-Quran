"use strict";
// Recite's model, reference and runtime come from our own files site (mohsingdp-ai/tilawa-v5-files).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const SITE = "https://site.test/Marifatul-Quran/";
const OURS = "https://mohsingdp-ai.github.io/tilawa-v5-files/";
const OLD = "https://tilawa.dev/v3/";
const WASM = "runtime/ort/1.30.0/ort-wasm-simd-threaded.jsep.wasm";
const MODEL = "models/tilawa-v3-lite-c16-l256-int8/1/model.onnx";

test("recite.js and sw.js name the same address, and its runtime is the library's version", () => {
  const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
  assert.ok(read("recite.js").includes("ASSET_URL = \"" + OURS + "\";"));
  assert.ok(read("sw.js").includes("TILAWA_FILES = \"" + OURS + "\";"));
  assert.ok(read("vendor/tilawa/tilawa-web.js").includes("ONNX Runtime Web v" + WASM.split("/")[2]));
});

/** sw.js with in-memory caches; ask(url) says who answered: "cache", "network" or "passed" (not intercepted). */
function worker() {
  const stores = {};
  const on = {};
  const caches = {
    open: async (name) => {
      const m = stores[name] = stores[name] || new Map();
      return { match: async (u) => m.get(u), put: async (u, r) => { m.set(u, r); } };
    }
  };
  const ctx = {
    URL, Response, Promise, caches,
    fetch: async () => ({ status: 200, from: "network", clone: () => ({ from: "cache" }) }),
    self: { location: new URL(SITE + "sw.js"), addEventListener: (type, fn) => { on[type] = fn; } }
  };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "sw.js"), "utf8"), ctx);
  return {
    stores,
    ask: async (url) => {
      let answer = null;
      on.fetch({ request: { url, headers: new Headers() }, respondWith: (p) => { answer = p; } });
      return answer ? (await answer).from : "passed";
    }
  };
}

test("the service worker keeps the runtime and leaves models and the reference to the library", async () => {
  const sw = worker();
  for (const base of [OURS, OLD]) {
    assert.strictEqual(await sw.ask(base + MODEL), "passed");
    assert.strictEqual(await sw.ask(base + "reference/ref-v3.json"), "passed");
  }
  assert.strictEqual(await sw.ask(OURS + WASM), "network");
  assert.strictEqual(await sw.ask(OURS + WASM), "cache");
  assert.deepStrictEqual(Object.keys(sw.stores), ["tilawa-runtime"]);
});

test("a runtime saved from tilawa.dev is used without a new download", async () => {
  const sw = worker();
  sw.stores["tilawa-runtime"] = new Map([[OLD + WASM, { from: "cache" }]]);
  assert.strictEqual(await sw.ask(OURS + WASM), "cache");
  assert.strictEqual(sw.stores["tilawa-runtime"].size, 1);
});
