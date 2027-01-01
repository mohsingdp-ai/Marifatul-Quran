/**
 * Recite: the reader recites a ruku aloud and the app follows along, on the device.
 *
 * Built on Tilawa (tilawa.dev, MIT): a speech model that follows Quran recitation word by
 * word, flags memorization slips (wrong, missed, extra words) and, in its pronunciation mode,
 * harakat, letters, shadda, madd and tajweed. Audio never leaves the phone.
 *
 * The library (vendor/tilawa/tilawa-web.js, an ES module, ~350 KB), its model (~40 MB, cached by the
 * library after the first time) and its runtime (14 MB) are all served from vendor/tilawa, never from
 * tilawa.dev: its old model files were deleted there once and Recite stopped working. They load only
 * when Recite is first tapped. That first tap downloads; the next tap starts the microphone. The split is on
 * purpose: iOS only lets a tap open the microphone while the tap is fresh, and a download
 * is not fresh.
 *
 * app.js draws a ".ayat-recite" button in each ruku's ayat panel header carrying
 * data-surah / data-from / data-to, and calls Recite.decorate(panel) after it rebuilds a panel.
 * Everything else lives here.
 *
 * The pure parts (labels, which mistakes to show) are exported for the Node tests.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.Recite = api;
})(this, function () {
  "use strict";

  var LIB_URL = "vendor/tilawa/tilawa-web.js";
  var ASSET_BASE = "vendor/tilawa/v6/";
  var ORT_WASM = ASSET_BASE + "runtime/ort/1.30.0/ort-wasm-simd-threaded.wasm";

  /** Consonant pairs Tilawa tells apart: class -> [letter it should be, letter often said instead]. */
  var LETTER_PAIRS = {
    consonant_h_ha: ["ح", "ه"],
    consonant_ain_hamza: ["ع", "ء"],
    consonant_sad_sin: ["ص", "س"],
    consonant_dad_dal: ["ض", "د"],
    consonant_ta_ta: ["ط", "ت"],
    consonant_qaf_kaf: ["ق", "ك"],
    consonant_dhal_zay: ["ذ", "ز"],
    consonant_tha_sin: ["ث", "س"],
    consonant_zha_dhal: ["ظ", "ذ"],
    consonant_kha_ha: ["خ", "ح"],
    consonant_shin_sin: ["ش", "س"]
  };

  var MEMORIZATION = { wrong_word: 1, omitted_word: 1, added_word: 1, skipped_passage: 1 };

  function isMemorization(cls) {
    return !!MEMORIZATION[cls];
  }

  /** i18n key for an error class; consonant classes share one key with the two letters filled in. */
  function labelFor(cls, t) {
    if (LETTER_PAIRS[cls]) return t("recite.err.letter", { a: LETTER_PAIRS[cls][0], b: LETTER_PAIRS[cls][1] });
    var key = "recite.err." + cls;
    var out = t(key);
    return out === key ? cls.replace(/_/g, " ") : out;
  }

  /** Tilawa writes short vowels as a / i / u after their letter in `expected` and `observed`. */
  var HARAKAH = { a: "\u064E", i: "\u0650", u: "\u064F" };
  /** Its symbols for a letter said heavy, hidden or with qalqalah -> the letter as written. */
  var LETTER = { "ɫ": "ل", "ʀ": "ر", "ŋ": "ن", "ɱ": "م", Q: "ق", T: "ط", B: "ب", J: "ج", D: "د" };

  /** "دُ (pesh)": the letter carrying the vowel, with its harakah, and the vowel's name. */
  function vowelText(phonemes, at, t) {
    var prev = phonemes.charAt(at - 1);
    prev = LETTER[prev] || prev;
    var letter = /[\u0621-\u064A]/.test(prev) ? prev + HARAKAH[phonemes.charAt(at)] + " " : "";
    return letter + "(" + t("recite.vowel." + phonemes.charAt(at)) + ")";
  }

  /**
   * The note for one mistake. For a harakah it says which vowel was expected and what was
   * heard (al-hamdu read as al-hamda: "دُ (pesh) read as دَ (zabar)"), or which one was
   * dropped; anything else gets its class's label.
   */
  function noteFor(m, t) {
    var exp = m.expected, obs = m.observed;
    if (m.errorClass === "short_vowel" && exp && obs) {
      var i;
      if (exp.length === obs.length) {
        var swaps = [];
        for (i = 0; i < exp.length; i++) {
          if (exp[i] !== obs[i] && HARAKAH[exp[i]] && HARAKAH[obs[i]]) {
            swaps.push(t("recite.err.harakahSwap", { exp: vowelText(exp, i, t), heard: vowelText(obs, i, t) }));
          }
        }
        if (swaps.length) return swaps.join(" · ");
      } else if (exp.length === obs.length + 1) {
        for (i = 0; i < exp.length; i++) {
          if (HARAKAH[exp[i]] && exp.slice(0, i) + exp.slice(i + 1) === obs) {
            return t("recite.err.harakahMissing", { exp: vowelText(exp, i, t) });
          }
        }
      }
    }
    return labelFor(m.errorClass, t);
  }

  /**
   * Mistakes worth showing from the checker's event stream. Tilawa's rule: show a mistake when
   * it is "confirmed", or when it is "suspected" with `due` (a word still owed); take it down
   * when the same id ends "resolved" or "uncertain".
   * Returns the new map (id -> event); the input is not changed.
   */
  function applyChecker(marks, e) {
    var next = {};
    for (var k in marks) next[k] = marks[k];
    if (e.state === "confirmed" || (e.state === "suspected" && e.due)) next[e.id] = e;
    else if (e.state === "resolved" || e.state === "uncertain") delete next[e.id];
    return next;
  }

  /** Marks inside the passage, in reading order. */
  function sortedMarks(marks, passage) {
    var out = [];
    for (var k in marks) {
      var l = marks[k].location;
      if (!l || l.surah !== passage.surah || l.ayah < passage.fromAyah || l.ayah > passage.toAyah) continue;
      out.push(marks[k]);
    }
    out.sort(function (a, b) {
      return a.location.ayah - b.location.ayah || a.location.word - b.location.word;
    });
    return out;
  }

  var api = {
    labelFor: labelFor,
    noteFor: noteFor,
    isMemorization: isMemorization,
    applyChecker: applyChecker,
    sortedMarks: sortedMarks,
    LETTER_PAIRS: LETTER_PAIRS
  };

  if (typeof document === "undefined") return api;

  // ---------------------------------------------------------------- browser part

  var t = function (key, vars) { return window.I18N ? window.I18N.t(key, vars) : key; };

  var lib = null;          // the loaded module
  var tilawa = null;       // ready engine, kept for the page's life
  var loading = null;      // promise while downloading
  var run = null;          // { passage, session, mic, marks, current, done, state }
  var last = null;         // the last finished run, kept so its marks stay on screen

  function panelOf(btn) {
    return btn.closest(".ayat-panel");
  }

  function passageOf(btn) {
    return {
      surah: Number(btn.dataset.surah),
      fromAyah: Number(btn.dataset.from),
      toAyah: Number(btn.dataset.to)
    };
  }

  function statusEl(panel) {
    var el = panel.querySelector(".recite-status");
    if (!el) {
      el = document.createElement("div");
      el.className = "recite-status";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      var head = panel.querySelector(".ayat-head");
      head.parentNode.insertBefore(el, head.nextSibling);
    }
    return el;
  }

  function setStatus(panel, html) {
    if (!panel) return;
    var el = statusEl(panel);
    el.innerHTML = html;
    el.hidden = !html;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c];
    });
  }

  function setButton(btn, mode) {
    if (!btn) return;
    btn.classList.toggle("is-live", mode === "live");
    btn.classList.toggle("is-busy", mode === "busy");
    btn.disabled = mode === "busy";
    var label = btn.querySelector(".recite-label");
    if (label) label.textContent = t(mode === "live" ? "recite.stop" : "recite.start");
    btn.setAttribute("aria-pressed", mode === "live" ? "true" : "false");
  }

  /**
   * The ayah's word elements, in order. The panel already wraps words in [data-w] spans when
   * word taps or glosses are on; otherwise this wraps them, leaving pause marks as plain text.
   */
  function wordEls(panel, ayah) {
    var item = panel.querySelector(".ayat-item[data-ayah=\"" + ayah + "\"]");
    if (!item) return [];
    var textEl = item.querySelector(".ayah-text");
    if (!textEl) return [];
    var spans = textEl.querySelectorAll("[data-w]");
    if (spans.length) return Array.prototype.slice.call(spans);
    var html = "";
    var i = 0;
    textEl.textContent.split(/\s+/).forEach(function (tok) {
      if (!tok) return;
      // A token with no Arabic letter is a pause mark (ۚ ۖ ۗ ۞), not a word.
      if (!/[\u0621-\u064A\u066E-\u06D3\u06FA-\u06FF]/.test(tok)) { html += escapeHtml(tok) + " "; return; }
      html += "<span class=\"recite-word\" data-w=\"" + i + "\">" + escapeHtml(tok) + "</span> ";
      i++;
    });
    textEl.innerHTML = html.replace(/ $/, "");
    return Array.prototype.slice.call(textEl.querySelectorAll("[data-w]"));
  }

  /** Tilawa counts words from 1. One Indo-Pak ayah (37:130) joins two words, so clamp. */
  function wordEl(panel, loc) {
    var els = wordEls(panel, loc.ayah);
    if (!els.length) return null;
    return els[Math.min(Math.max(loc.word, 1), els.length) - 1];
  }

  function clearMarks(panel) {
    if (!panel) return;
    var els = panel.querySelectorAll(".rc-current, .rc-done, .rc-mem, .rc-tajweed");
    for (var i = 0; i < els.length; i++) {
      els[i].classList.remove("rc-current", "rc-done", "rc-mem", "rc-tajweed");
      els[i].removeAttribute("data-rc-note");
    }
  }

  /** Draw a run's state onto its panel (if the panel is on screen). Cheap enough per event. */
  function paint(r) {
    var panel = r && panelFor(r.passage);
    if (!panel) return;
    clearMarks(panel);
    r.done.forEach(function (key) {
      var p = key.split(":");
      var el = wordEl(panel, { ayah: Number(p[0]), word: Number(p[1]) });
      if (el) el.classList.add("rc-done");
    });
    if (r.current && r.state === "live") {
      var cur = wordEl(panel, r.current);
      if (cur) {
        cur.classList.add("rc-current");
        maybeScroll(cur);
      }
    }
    sortedMarks(r.marks, r.passage).forEach(function (m) {
      var el = wordEl(panel, m.location);
      if (!el) return;
      el.classList.add(isMemorization(m.errorClass) ? "rc-mem" : "rc-tajweed");
      var note = noteFor(m, t);
      var prev = el.getAttribute("data-rc-note");
      el.setAttribute("data-rc-note", prev && prev.indexOf(note) < 0 ? prev + " · " + note : note);
      el.title = el.getAttribute("data-rc-note");
    });
  }

  var lastScrolled = null;
  function maybeScroll(el) {
    if (el === lastScrolled) return;
    lastScrolled = el;
    var r = el.getBoundingClientRect();
    var h = window.innerHeight || document.documentElement.clientHeight;
    if (r.top < h * 0.2 || r.bottom > h * 0.8) el.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  function summaryHtml(r) {
    var list = sortedMarks(r.marks, r.passage);
    var mem = 0, taj = 0;
    list.forEach(function (m) { if (isMemorization(m.errorClass)) mem++; else taj++; });
    var head = !r.done.size
      ? t("recite.heardNothing")
      : (list.length ? t("recite.summary", { mem: mem, taj: taj }) : t("recite.clean"));
    var items = list.map(function (m) {
      return "<li class=\"" + (isMemorization(m.errorClass) ? "rc-li-mem" : "rc-li-tajweed") + "\">" +
        "<button type=\"button\" class=\"recite-jump\" data-ayah=\"" + m.location.ayah + "\" data-word=\"" + m.location.word + "\">" +
        escapeHtml(t("recite.where", { ayah: m.location.ayah, word: m.location.word })) + "</button> " +
        escapeHtml(noteFor(m, t)) + "</li>";
    }).join("");
    return "<div class=\"recite-summary-head\"><span>" + escapeHtml(head) + "</span>" +
      "<button type=\"button\" class=\"recite-clear\">" + escapeHtml(t("recite.clear")) + "</button></div>" +
      (items ? "<ol class=\"recite-list\">" + items + "</ol>" : "") +
      "<p class=\"recite-note\">" + escapeHtml(t("recite.teacherNote")) + "</p>";
  }

  function liveStatus(r) {
    var n = sortedMarks(r.marks, r.passage).length;
    return "<span class=\"recite-dot\"></span>" + escapeHtml(t(r.current ? "recite.listening" : "recite.beginAt", { ayah: r.passage.fromAyah })) +
      (n ? " · " + escapeHtml(t("recite.count", { n: n })) : "");
  }

  function loadLib() {
    if (lib) return Promise.resolve(lib);
    // A relative specifier in import() resolves against this script, so pin it to the page.
    return import(new URL(LIB_URL, document.baseURI).href).then(function (m) { lib = m; return m; });
  }

  /** First tap: fetch the library and the model, with progress in the panel. */
  function download(btn) {
    var panel = panelOf(btn);
    if (loading) return loading;
    setButton(btn, "busy");
    setStatus(panel, escapeHtml(t("recite.loadingLib")));
    loading = loadLib().then(function (m) {
      return m.createTilawa({
        assetBase: new URL(ASSET_BASE, document.baseURI).href,
        wasmPaths: { wasm: new URL(ORT_WASM, document.baseURI).href },
        telemetry: false,
        onProgress: function (p) {
          var pct = Math.round((p.fraction || 0) * 100);
          var key = p.stage === "model" ? (p.fromCache ? "recite.loadingCached" : "recite.downloading")
            : p.stage === "warmup" ? "recite.warming" : "recite.loadingRef";
          var mb = p.total ? Math.round(p.total / 1048576) : 0;
          setStatus(panelFor(passageOf(btn)) || panel, escapeHtml(t(key, { pct: pct, mb: mb })));
        }
      });
    }).then(function (engine) {
      tilawa = engine;
      // Ask the browser not to evict the saved model under storage pressure (Tilawa's advice for offline use).
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () { /* refused */ });
      return engine;
    }).catch(function (err) {
      loading = null;
      throw err;
    });
    return loading;
  }

  function start(btn) {
    var panel = panelOf(btn);
    var passage = passageOf(btn);
    // Synchronous, inside the tap: iOS needs the AudioContext and the mic asked for here.
    var prepared;
    try {
      prepared = lib.prepareMicrophone();
    } catch (e) {
      showMicError(panel, e);
      return;
    }
    if (last) { clearMarks(panelFor(last.passage)); last = null; }
    var session = tilawa.startMemorization(passage, { pronunciation: true, confirm: { after: "next-word" } });
    var r = run = {
      passage: passage,
      session: session,
      mic: null,
      marks: {},
      current: null,
      done: new Set(),
      state: "live"
    };
    session.subscribe(function (e) {
      if (run !== r && last !== r) return;
      if (e.type === "position") {
        // Words shown before Tilawa saw the reader had started at another ayah: not read after all.
        (e.withdrawn || []).forEach(function (x) { if (x.surah === passage.surah) r.done.delete(x.ayah + ":" + x.word); });
        var w = e.observed && e.observed[0] && e.observed[0].word;
        if (w && w.surah === passage.surah && w.ayah >= passage.fromAyah && w.ayah <= passage.toAyah &&
            (e.state === "locked" || e.state === "acquiring")) {
          if (r.current) r.done.add(r.current.ayah + ":" + r.current.word);
          r.current = { ayah: w.ayah, word: w.word };
        }
      } else if (e.type === "checker") {
        r.marks = applyChecker(r.marks, e);
      } else {
        return;
      }
      paint(r);
      if (r.state === "live") setStatus(panelFor(r.passage), liveStatus(r));
    });
    setButton(btn, "live");
    setStatus(panel, liveStatus(r));
    tilawa.listen(session, { prepared: prepared }).then(function (mic) {
      if (run !== r) { mic.stop(); return; }
      r.mic = mic;
    }).catch(function (err) {
      if (run === r) run = null;
      try { session.dispose(); } catch (e) { /* already gone */ }
      setButton(findButton(r.passage), "idle");
      clearMarks(panelFor(r.passage));
      showMicError(panelFor(r.passage), err);
    });
  }

  function showMicError(panel, err) {
    var reason = err && err.reason;
    var key = reason === "denied" ? "recite.micDenied"
      : reason === "insecure-context" ? "recite.micInsecure"
      : reason === "unavailable" ? "recite.micMissing" : "recite.failed";
    setStatus(panel, escapeHtml(t(key)));
  }

  function findButton(passage) {
    return document.querySelector(".ayat-recite[data-surah=\"" + passage.surah + "\"][data-from=\"" +
      passage.fromAyah + "\"][data-to=\"" + passage.toAyah + "\"]");
  }

  /** The panel showing a passage now. Panels are rebuilt on settings or para changes, so never keep one. */
  function panelFor(passage) {
    var btn = findButton(passage);
    return btn && panelOf(btn);
  }

  function samePassage(a, b) {
    return a.surah === b.surah && a.fromAyah === b.fromAyah && a.toAyah === b.toAyah;
  }

  /** Stop listening, let the checker decide what it was still weighing, then show the summary. */
  function stop() {
    var r = run;
    if (!r) return Promise.resolve();
    run = null;
    last = r;
    r.state = "ending";
    var btn = findButton(r.passage);
    setButton(btn, "busy");
    setStatus(panelFor(r.passage), escapeHtml(t("recite.finishing")));
    var ended = r.mic ? r.mic.stop() : r.session.end();
    return Promise.resolve(ended).catch(function () { /* already ended */ }).then(function () {
      if (r.current) r.done.add(r.current.ayah + ":" + r.current.word);
      r.state = "done";
      paint(r);
      setButton(findButton(r.passage), "idle");
      setStatus(panelFor(r.passage), summaryHtml(r));
    });
  }

  function onClick(e) {
    if (!e.target.closest) return;
    var btn = e.target.closest(".ayat-recite");
    if (btn) {
      e.preventDefault();
      e.stopPropagation();
      var panel = panelOf(btn);
      if (run && samePassage(run.passage, passageOf(btn))) { stop(); return; }
      if (!window.isSecureContext) { setStatus(panel, escapeHtml(t("recite.micInsecure"))); return; }
      var go = function () {
        if (!tilawa) {
          download(btn).then(function () {
            var b = findButton(passageOf(btn)) || btn;
            setButton(b, "idle");
            setStatus(panelFor(passageOf(btn)) || panel, escapeHtml(t("recite.ready")));
          }).catch(function (err) {
            if (window.console) console.error("Recite: load failed", err);
            setButton(findButton(passageOf(btn)) || btn, "idle");
            setStatus(panelFor(passageOf(btn)) || panel,
              escapeHtml(t(navigator.onLine === false ? "recite.offline" : "recite.loadFailed")));
          });
          return;
        }
        start(btn);
      };
      // One recitation at a time: tapping another ruku's Recite ends the running one first.
      if (run) stop().then(function () { if (tilawa) start(btn); else go(); });
      else go();
      return;
    }
    var clear = e.target.closest(".recite-clear");
    if (clear) {
      var p = clear.closest(".ayat-panel");
      var cb = p && p.querySelector(".ayat-recite");
      if (last && cb && samePassage(last.passage, passageOf(cb))) last = null;
      clearMarks(p);
      setStatus(p, "");
      return;
    }
    var jump = e.target.closest(".recite-jump");
    if (jump) {
      var pn = jump.closest(".ayat-panel");
      var el = pn && wordEl(pn, { ayah: Number(jump.dataset.ayah), word: Number(jump.dataset.word) });
      if (el) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        el.classList.remove("rc-flash");
        void el.offsetWidth;
        el.classList.add("rc-flash");
      }
    }
  }

  document.addEventListener("click", onClick, true);

  /** app.js rebuilt a panel (settings change, para change): put the live or last run back on it. */
  api.decorate = function (panel) {
    if (!panel) return;
    var btn = panel.querySelector(".ayat-recite");
    if (!btn) return;
    [run, last].forEach(function (r) {
      if (!r || !samePassage(r.passage, passageOf(btn))) return;
      setButton(panel.querySelector(".ayat-recite"), r === run ? "live" : "idle");
      paint(r);
      setStatus(panel, r === run ? liveStatus(r) : summaryHtml(r));
    });
  };
  api.stop = stop;
  api.isLive = function () { return !!run; };

  // Leaving the page or hiding it for long must not leave the mic open.
  window.addEventListener("pagehide", function () { if (run) stop(); });

  return api;
});
