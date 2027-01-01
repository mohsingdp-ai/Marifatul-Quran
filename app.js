(function () {
  "use strict";

  /** i18n.js's t(); see there for why it is not called `t` here. */
  var i18n = window.I18N.t;

  /** localStorage that never throws: blocked storage reads as empty, and set/remove say if they
   *  worked. Some private modes and "block all cookies" make every access throw. */
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
    remove: function (k) { try { localStorage.removeItem(k); return true; } catch (e) { return false; } }
  };

  function isUrdu() {
    return window.I18N.lang() === "ur";
  }

  function getUiTheme() {
    var t = store.get("ui_theme");
    return t === "light" ? "light" : "dark";
  }

  function setUiTheme(theme) {
    store.set("ui_theme", theme === "light" ? "light" : "dark");
  }

  function applyUiTheme(theme) {
    var t = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", t);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", t === "dark" ? "#062a2a" : "#0a3d3d");
    }
  }

  applyUiTheme(getUiTheme());

  /* Mushaf text size: scales the Arabic and the meaning under each word, nothing else. */
  var FONT_SCALE_MIN = 70, FONT_SCALE_MAX = 200, FONT_SCALE_STEP = 5;

  function getFontScale() {
    var n = parseInt(store.get("mushaf_scale"), 10);
    return isNaN(n) ? 100 : Math.max(FONT_SCALE_MIN, Math.min(FONT_SCALE_MAX, n));
  }

  function setFontScale(pct) {
    pct = Math.max(FONT_SCALE_MIN, Math.min(FONT_SCALE_MAX, pct));
    if (pct === 100) store.remove("mushaf_scale");
    else store.set("mushaf_scale", String(pct));
    applyFontScale(pct);
  }

  function applyFontScale(pct) {
    document.documentElement.style.setProperty("--mushaf-scale", String(pct / 100));
  }

  applyFontScale(getFontScale());

  /* Mushaf script: the Indo-Pak text (verses-indopak.js, preloaded by index.html when Indo-Pak
     is the choice and run from here, so it never holds up first paint) in its Nastaleeq font
     ("indopak", the default) or in the Uthmani-style Naskh faces ("indopak-naskh"), or v4's
     Uthmani text (verses.js). html[data-mushaf] says which is on screen; it switches only when that text and the
     Indo-Pak font (both faces draw its ayah ornaments) are in hand, so the ayat never show
     one script in another's style or as empty boxes. */
  var MUSHAF_SCRIPTS = ["uthmani", "indopak", "indopak-naskh"];

  function getMushafScript() {
    try {
      var s = store.get("mushaf_script");
      return MUSHAF_SCRIPTS.indexOf(s) >= 0 ? s : "indopak";
    } catch (e) {
      return "indopak";
    }
  }

  function setMushafScript(script) {
    try {
      if (MUSHAF_SCRIPTS.indexOf(script) >= 0) store.set("mushaf_script", script);
    } catch (e) { /* private mode: the setting just will not stick */ }
  }

  /** Either Indo-Pak look: the Indo-Pak text, with its own end-of-ayah ornaments. */
  function indoPakShown() {
    return (document.documentElement.getAttribute("data-mushaf") || "").indexOf("indopak") === 0;
  }

  var indoPakReady = null;
  var indoPakFace = null;

  /** The Indo-Pak text and font, loaded once; a failed load is tried again on the next call. */
  function loadIndoPak() {
    if (indoPakReady) return indoPakReady;
    var text = typeof QURAN_VERSES_INDOPAK !== "undefined" ? null : new Promise(function (ok, no) {
      var s = document.createElement("script");
      s.src = "verses-indopak.js";
      // A cut-off file loads without defining the text; drop it so the next try fetches again.
      s.onload = function () {
        if (typeof QURAN_VERSES_INDOPAK !== "undefined") return ok();
        s.remove();
        no(new Error("verses-indopak.js loaded without its text"));
      };
      s.onerror = function () { s.remove(); no(new Error("verses-indopak.js failed to load")); };
      document.head.appendChild(s);
    });
    // Registered here rather than in style.css: a face that failed once stays failed, so a
    // retry needs a fresh one.
    if (!indoPakFace || indoPakFace.status === "error") {
      if (indoPakFace) document.fonts.delete(indoPakFace);
      indoPakFace = new FontFace("IndoPak Nastaleeq", 'url("asset/fonts/indopak-nastaleeq.woff2") format("woff2")');
      document.fonts.add(indoPakFace);
    }
    // A stalled request would never settle; give up after a while so the next pick retries.
    var timeout = new Promise(function (ok, no) {
      setTimeout(function () { no(new Error("Indo-Pak text or font took over 15 s")); }, 15000);
    });
    indoPakReady = Promise.race([Promise.all([text, indoPakFace.load()]), timeout]);
    indoPakReady.catch(function () { indoPakReady = null; });
    return indoPakReady;
  }

  function showMushafScript(script, render, failed) {
    var note = document.getElementById("mushaf-script-note");
    if (note) note.hidden = !failed;
    if (document.documentElement.getAttribute("data-mushaf") !== script) {
      document.documentElement.setAttribute("data-mushaf", script);
      hideWordPopover(); // its word is redrawn away
      if (render) renderTable();
    }
    syncMushafScriptUI();
  }

  function applyMushafScript(render) {
    var want = getMushafScript();
    if (want !== "uthmani") {
      // Offline before it was ever cached, a cut-off file or a failed font: stay on Uthmani
      // with a note; the next pick retries.
      loadIndoPak().then(function () {
        if (getMushafScript() === want) showMushafScript(want, true);
      }, function (err) {
        console.warn("Indo-Pak mushaf not loaded:", err);
        if (getMushafScript() === want) showMushafScript("uthmani", true, true);
      });
      if (document.documentElement.getAttribute("data-mushaf")) return;
    }
    showMushafScript("uthmani", render);
  }

  applyMushafScript(false);

  const tbody = document.getElementById("ruku-tbody");
  const paraSelect = document.getElementById("para-select");

  /** The 30 paras by the words they open with, as they are known across South Asia. The
      Arabic is the mushaf's own spelling, lifted from the Uthmani text in verses.js. */
  var PARA_NAMES = [
    ["الٓمٓ", "Alif Lam Mim"], ["سَيَقُولُ", "Sayaqul"], ["تِلْكَ ٱلرُّسُلُ", "Tilka r-Rusul"],
    ["لَن تَنَالُوا۟", "Lan Tanalu"], ["وَٱلْمُحْصَنَٰتُ", "Wal Muhsanat"], ["لَّا يُحِبُّ ٱللَّهُ", "La Yuhibbullah"],
    ["وَإِذَا سَمِعُوا۟", "Wa Idha Sami'u"], ["وَلَوْ أَنَّنَا", "Wa Law Annana"], ["قَالَ ٱلْمَلَأُ", "Qalal Mala'"],
    ["وَٱعْلَمُوٓا۟", "Wa'lamu"], ["يَعْتَذِرُونَ", "Ya'tadhirun"], ["وَمَا مِن دَآبَّةٍۢ", "Wa Ma Min Dabbah"],
    ["وَمَآ أُبَرِّئُ", "Wa Ma Ubarri'u"], ["رُّبَمَا", "Rubama"], ["سُبْحَٰنَ ٱلَّذِىٓ", "Subhanalladhi"],
    ["قَالَ أَلَمْ", "Qala Alam"], ["ٱقْتَرَبَ لِلنَّاسِ", "Iqtaraba"], ["قَدْ أَفْلَحَ", "Qad Aflaha"],
    ["وَقَالَ ٱلَّذِينَ", "Wa Qalalladhina"], ["أَمَّنْ خَلَقَ", "Amman Khalaq"], ["ٱتْلُ مَآ أُوحِىَ", "Utlu Ma Uhiya"],
    ["وَمَن يَقْنُتْ", "Wa Man Yaqnut"], ["وَمَا لِىَ", "Wa Ma Liya"], ["فَمَنْ أَظْلَمُ", "Fa Man Azlam"],
    ["إِلَيْهِ يُرَدُّ", "Ilayhi Yuraddu"], ["حمٓ", "Ha Mim"], ["قَالَ فَمَا خَطْبُكُمْ", "Qala Fama Khatbukum"],
    ["قَدْ سَمِعَ ٱللَّهُ", "Qad Sami'allah"], ["تَبَٰرَكَ ٱلَّذِى", "Tabarakalladhi"], ["عَمَّ", "Amma"]
  ];

  /** Surah names as the mushaf index writes them, with their harakat; data.js carries the
      bare letters. Keyed by surah number. */
  var SURAH_NAMES_AR = {
    1: "ٱلْفَاتِحَة", 2: "ٱلْبَقَرَة", 3: "آلِ عِمْرَان", 4: "ٱلنِّسَاء", 5: "ٱلْمَائِدَة", 6: "ٱلْأَنْعَام",
    7: "ٱلْأَعْرَاف", 8: "ٱلْأَنْفَال", 9: "ٱلتَّوْبَة", 10: "يُونُس", 11: "هُود", 12: "يُوسُف",
    13: "ٱلرَّعْد", 14: "إِبْرَاهِيم", 15: "ٱلْحِجْر", 16: "ٱلنَّحْل", 17: "ٱلْإِسْرَاء", 18: "ٱلْكَهْف",
    19: "مَرْيَم", 20: "طه", 21: "ٱلْأَنْبِيَاء", 22: "ٱلْحَجّ", 23: "ٱلْمُؤْمِنُون", 24: "ٱلنُّور",
    25: "ٱلْفُرْقَان", 26: "ٱلشُّعَرَاء", 27: "ٱلنَّمْل", 28: "ٱلْقَصَص", 29: "ٱلْعَنكَبُوت", 30: "ٱلرُّوم",
    31: "لُقْمَان", 32: "ٱلسَّجْدَة", 33: "ٱلْأَحْزَاب", 34: "سَبَإ", 35: "فَاطِر", 36: "يس",
    37: "ٱلصَّافَّات", 38: "ص", 39: "ٱلزُّمَر", 40: "غَافِر", 41: "فُصِّلَت", 42: "ٱلشُّورَىٰ",
    43: "ٱلزُّخْرُف", 44: "ٱلدُّخَان", 45: "ٱلْجَاثِيَة", 46: "ٱلْأَحْقَاف", 47: "مُحَمَّد", 48: "ٱلْفَتْح",
    49: "ٱلْحُجُرَات", 50: "ق", 51: "ٱلذَّارِيَات", 52: "ٱلطُّور", 53: "ٱلنَّجْم", 54: "ٱلْقَمَر",
    55: "ٱلرَّحْمَٰن", 56: "ٱلْوَاقِعَة", 57: "ٱلْحَدِيد", 58: "ٱلْمُجَادَلَة", 59: "ٱلْحَشْر", 60: "ٱلْمُمْتَحَنَة",
    61: "ٱلصَّفّ", 62: "ٱلْجُمُعَة", 63: "ٱلْمُنَافِقُون", 64: "ٱلتَّغَابُن", 65: "ٱلطَّلَاق", 66: "ٱلتَّحْرِيم",
    67: "ٱلْمُلْك", 68: "ٱلْقَلَم", 69: "ٱلْحَاقَّة", 70: "ٱلْمَعَارِج", 71: "نُوح", 72: "ٱلْجِنّ",
    73: "ٱلْمُزَّمِّل", 74: "ٱلْمُدَّثِّر", 75: "ٱلْقِيَامَة", 76: "ٱلْإِنسَان", 77: "ٱلْمُرْسَلَات", 78: "ٱلنَّبَإ",
    79: "ٱلنَّازِعَات", 80: "عَبَسَ", 81: "ٱلتَّكْوِير", 82: "ٱلْإِنفِطَار", 83: "ٱلْمُطَفِّفِين", 84: "ٱلْإِنشِقَاق",
    85: "ٱلْبُرُوج", 86: "ٱلطَّارِق", 87: "ٱلْأَعْلَىٰ", 88: "ٱلْغَاشِيَة", 89: "ٱلْفَجْر", 90: "ٱلْبَلَد",
    91: "ٱلشَّمْس", 92: "ٱللَّيْل", 93: "ٱلضُّحَىٰ", 94: "ٱلشَّرْح", 95: "ٱلتِّين", 96: "ٱلْعَلَق",
    97: "ٱلْقَدْر", 98: "ٱلْبَيِّنَة", 99: "ٱلزَّلْزَلَة", 100: "ٱلْعَادِيَات", 101: "ٱلْقَارِعَة", 102: "ٱلتَّكَاثُر",
    103: "ٱلْعَصْر", 104: "ٱلْهُمَزَة", 105: "ٱلْفِيل", 106: "قُرَيْش", 107: "ٱلْمَاعُون", 108: "ٱلْكَوْثَر",
    109: "ٱلْكَافِرُون", 110: "ٱلنَّصْر", 111: "ٱلْمَسَد", 112: "ٱلْإِخْلَاص", 113: "ٱلْفَلَق", 114: "ٱلنَّاس"
  };

  function surahArabic(row) {
    return SURAH_NAMES_AR[row.surahNumber] || row.surahArabic;
  }

  /** The surah's name as a label: English in English, the Arabic in Urdu. */
  function surahLabel(row) {
    return isUrdu() ? surahArabic(row) : row.surah;
  }

  function paraName(n) {
    return PARA_NAMES[Number(n) - 1] || ["", ""];
  }

  /** The stepper's face: "Para N" over the para's name. */
  function syncParaFace() {
    var num = document.getElementById("para-picker-num");
    var name = document.getElementById("para-picker-name");
    if (!num || !name) return;
    var n = paraSelect.value;
    var first = surahMode() && surahItems(currentSurah)[0];
    var label = first ? [surahArabic(first.row), first.row.surah] : paraName(n);
    num.textContent = first ? i18n("para.pickerSurah", { n: currentSurah }) : i18n("para.pickerNum", { n: n });
    name.textContent = label[0];
    var meterName = document.getElementById("hifz-meter-name");
    if (meterName) meterName.textContent = label[0];
    // The transliteration helps an English reader; in Urdu the Arabic name says it all.
    if (isUrdu()) name.removeAttribute("title");
    else name.title = label[1];
  }

  // The native list shows the names too.
  function labelParaOptions() {
    Array.prototype.forEach.call(allParaOptions || paraSelect.options, function (opt) {
      var nm = paraName(opt.value)[0];
      if (nm) opt.textContent = i18n("para.option", { n: opt.value, name: nm });
    });
  }
  labelParaOptions();
  /** Settings: list one surah at a time instead of one para (the default). */
  function surahMode() { return store.get("browse_by") === "surah"; }
  /** The surah shown in surah mode. `paraSelect` then holds the para it starts in, so the
      para-based tools (download, share, quiz) still have a para to work on. */
  var currentSurah = 1;
  /** What the table shows: the para number, or "s<surah>" in surah mode. */
  function viewKey() { return surahMode() ? "s" + currentSurah : String(paraSelect.value); }
  /** View that `tbody` currently reflects (fixes scroll restore when the dropdown changes). */
  var tableRenderedPara = paraSelect ? String(paraSelect.value) : "1";
  /** When opening `?para=&ruku=`, scroll to that ruku after the first table render. */
  var pendingRukuHighlightFromUrl = null;
  /** Para last written to the address bar, so the URL is only rewritten when it changes. */
  var paraInUrl = null;

  /**
   * Keep `?para=` in step with the dropdown, so a reload or a copied address lands on the
   * para being read. replaceState rather than push: changing para is not a navigation step,
   * and Back should still leave the app rather than walk the paras in reverse.
   *
   * `dropRuku` clears an inbound deep link's `ruku`, which named a row in the para just
   * left. The first sync passes false so a shared ?para=&ruku= link survives being opened.
   */
  function syncParaInUrl(dropRuku) {
    paraInUrl = viewKey();
    if (!window.history || !history.replaceState) return;
    try {
      var u = new URL(window.location.href);
      if (surahMode()) {
        u.searchParams.set("surah", String(currentSurah));
        u.searchParams.delete("para");
        u.searchParams.delete("ruku"); // a ruku label only means something next to its para
      } else {
        u.searchParams.set("para", paraInUrl);
        u.searchParams.delete("surah");
      }
      if (dropRuku) u.searchParams.delete("ruku");
      history.replaceState(history.state, "", u.pathname + u.search + u.hash);
    } catch (err) {
      /* No history API: the app still works, the address bar just does not follow. */
    }
  }

  if (!tbody || typeof QURAN_DATA === "undefined") return;

  // Data from QURAN_DATA (no persistence, no editing)
  var data = JSON.parse(JSON.stringify(QURAN_DATA));
  /** Playback snapshot kept when that ruku row is not in the table (e.g. after switching Para). */
  var stickyPlaybackResume = null;
  var escapeNode = document.createElement("div");
  var indexedData = buildParaIndex(data);
  var currentPlayingAudio = null;
  /** Ayat panels currently expanded, keyed "<para>|<rukuInPara>". Survives table re-renders. */
  var expandedAyat = {};
  /** Panel opened automatically by playback, so starting another track can close it again. */
  var autoOpenedAyatKey = null;
  var PLAYBACK_STORAGE_KEY = "mq_playback_v1";
  /** globalIndex -> { t: seconds } last heard position per recording */
  var POSITIONS_STORAGE_KEY = "mq_audio_positions_v1";
  var mqPlayback = {
    el: null,
    _listenersBound: false,
    activeGlobalIndex: null,
    alternateUrls: [],
    alternateIndex: 0,
    /** Plain URL of the active track, so a bad offline copy can fall back to the network. */
    networkUrl: null,
    /** URL whose offline-cache entry produced the current blob src, else null. */
    cachedFrom: null,
    /** Whether `networkUrl` has already been given its second chance for this track. */
    networkRetried: false
  };
  var persistPlaybackTimer = null;
  var mediaSessionKeepaliveTimer = null;
  var screenWakeLock = null;
  var noSleepVideo = null;

  // Hover tooltip: show audio path

  function buildParaIndex(rows) {
    var index = {};
    rows.forEach(function (row, globalIndex) {
      if (!index[row.para]) index[row.para] = [];
      index[row.para].push({ row: row, globalIndex: globalIndex });
    });
    return index;
  }

  function getFilteredData() {
    return surahMode() ? surahItems(currentSurah) : getFilteredDataForPara(paraSelect.value);
  }

  function getFilteredDataForPara(para) {
    return indexedData[parseInt(para, 10)] || [];
  }

  function surahItems(n) {
    var out = [];
    data.forEach(function (row, gi) { if (row.surahNumber === n) out.push({ row: row, globalIndex: gi }); });
    return out;
  }

  /** Each surah that has a recording, once: its first recorded ruku. */
  function surahFirstRows() {
    var seen = {};
    return data.filter(function (row, gi) {
      if (seen[row.surahNumber] || !hasRecording({ row: row, globalIndex: gi })) return false;
      seen[row.surahNumber] = true;
      return true;
    });
  }

  /** Show surah `n` (surah mode); the select follows to the para its first recording is in. */
  function setSurah(n) {
    currentSurah = Number(n);
    var first = surahFirstRows().filter(function (r) { return r.surahNumber === currentSurah; })[0];
    if (first) paraSelect.value = String(first.para);
  }

  var ADMIN_PASSWORD = "484215";
  var USER_COUNTER = "https://mq-users.omarchy-noop.workers.dev";

  function getRole() {
    return store.get("app_role") || "user";
  }

  function setRole(role) {
    store.set("app_role", role);
  }

  function isAdmin() {
    return getRole() === "admin";
  }

  function getPlaybackMode() {
    var v = store.get("playback_mode");
    return (v === "loop" || v === "next") ? v : "none";
  }
  function setPlaybackMode(val) {
    store.set("playback_mode", val);
  }
  /** How many times each ayah plays before the next one: 1 is plain playback. */
  function getAyahRepeat() {
    var v = parseInt(store.get("ayah_repeat"), 10);
    return [2, 3, 5].indexOf(v) >= 0 ? v : 1;
  }
  function setAyahRepeat(val) {
    store.set("ayah_repeat", String(val));
  }
  /** The speeds the player and Settings offer; anything else saved (0, -1, 99) reads as 1x. */
  var SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];
  function getDefaultSpeed() {
    var v = parseFloat(store.get("default_speed"));
    return SPEEDS.indexOf(v) >= 0 ? v : 1;
  }
  function setDefaultSpeed(val) {
    store.set("default_speed", String(val));
  }

  function getPositionsMap() {
    try {
      return JSON.parse(store.get(POSITIONS_STORAGE_KEY) || "{}");
    } catch (e) {
      return {};
    }
  }

  function getSavedPositionForIndex(globalIndex) {
    var x = getPositionsMap()[String(globalIndex)];
    return x && typeof x.t === "number" && isFinite(x.t) ? x.t : null;
  }

  /** Mid-track positions only; near start/end removes the entry. */
  function savePositionForIndex(globalIndex, currentTime, duration) {
    if (globalIndex == null || !isFinite(currentTime)) return;
    var key = String(globalIndex);
    var map = getPositionsMap();
    var durOk = duration && isFinite(duration) && duration > 1;
    var nearEnd = durOk && currentTime >= duration - 0.85;
    if (nearEnd) {
      delete map[key];
    } else if (currentTime < 0.35) {
      if (durOk) delete map[key];
    } else {
      map[key] = { t: currentTime };
    }
    try {
      store.set(POSITIONS_STORAGE_KEY, JSON.stringify(map));
    } catch (e) { /* quota */ }
  }

  function clearSavedPositionForIndex(globalIndex) {
    if (globalIndex == null) return;
    var map = getPositionsMap();
    delete map[String(globalIndex)];
    try {
      store.set(POSITIONS_STORAGE_KEY, JSON.stringify(map));
    } catch (e) { /* ignore */ }
  }

  function applyStoredMapPosition(globalIndex, a) {
    var t = getSavedPositionForIndex(globalIndex);
    if (t == null || !a.duration || !isFinite(a.duration) || a.duration <= 0) return;
    var end = Math.max(0, a.duration - 0.4);
    var clamped = Math.min(Math.max(0, t), end);
    if (clamped < 0.35) return;
    a.currentTime = clamped;
  }

  function readPlaybackPersist() {
    try {
      var raw = store.get(PLAYBACK_STORAGE_KEY);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (o.globalIndex == null) return null;
      var gi = parseInt(o.globalIndex, 10);
      if (isNaN(gi) || gi < 0 || gi >= data.length) return null;
      return {
        globalIndex: String(gi),
        currentTime: typeof o.currentTime === "number" ? o.currentTime : 0,
        wasPlaying: !!o.wasPlaying,
        playbackRate: SPEEDS.indexOf(o.playbackRate) >= 0 ? o.playbackRate : 1
      };
    } catch (e) {
      return null;
    }
  }

  function clearPlaybackPersist() {
    try {
      store.remove(PLAYBACK_STORAGE_KEY);
    } catch (e) { /* ignore */ }
  }

  function savePlaybackPersist() {
    if (!mqPlayback.el || mqPlayback.activeGlobalIndex == null) return;
    var a = mqPlayback.el;
    var gi = mqPlayback.activeGlobalIndex;
    try {
      store.set(PLAYBACK_STORAGE_KEY, JSON.stringify({
        globalIndex: gi,
        currentTime: a.currentTime,
        wasPlaying: !a.paused,
        playbackRate: a.playbackRate || 1
      }));
    } catch (e) { /* ignore */ }
    var dur = a.duration && isFinite(a.duration) ? a.duration : 0;
    savePositionForIndex(gi, a.currentTime, dur);
  }

  function schedulePersistPlayback() {
    if (persistPlaybackTimer) clearTimeout(persistPlaybackTimer);
    persistPlaybackTimer = setTimeout(savePlaybackPersist, 500);
  }

  /* ===================== Hifz (memorization) tracking ===================== */
  var HIFZ_STORAGE_KEY = "hifz_status";
  var hifzAllKeysCache = null;
  var hifzValidKeysCache = null;

  function getHifzEnabled() {
    return store.get("hifz_enabled") !== "false";
  }
  function setHifzEnabled(on) {
    store.set("hifz_enabled", on ? "true" : "false");
  }

  /** Whether the first-run guided walkthrough has already been shown. */
  function isGuideSeen() {
    return store.get("guide_seen") === "true";
  }
  function setGuideSeen() {
    store.set("guide_seen", "true");
  }
  function applyHifzEnabled(on) {
    document.documentElement.setAttribute("data-hifz", on ? "on" : "off");
    var io = document.getElementById("hifz-io-section");
    if (io) io.style.display = on ? "" : "none";
    var toggle = document.getElementById("hifz-enabled-toggle");
    if (toggle) toggle.checked = on;
    if (on) renderHifzMeter();
  }

  function getHifzMap() {
    try { return JSON.parse(store.get(HIFZ_STORAGE_KEY) || "{}"); }
    catch (e) { return {}; }
  }
  function saveHifzMap(map) {
    return store.set(HIFZ_STORAGE_KEY, JSON.stringify(map));
  }
  function hifzAllKeys() {
    if (!hifzAllKeysCache) {
      hifzAllKeysCache = data.map(function (row) { return Hifz.keyFor(row.para, row.rukuInPara); });
    }
    return hifzAllKeysCache;
  }
  function hifzValidKeySet() {
    if (!hifzValidKeysCache) hifzValidKeysCache = new Set(hifzAllKeys());
    return hifzValidKeysCache;
  }
  function rukusForPara(para) {
    return (indexedData[para] || []).map(function (item) { return item.row.rukuInPara; });
  }

  /**
   * The ruku number to SHOW. Two numbers exist and they differ on most rows:
   * `rukuInPara` is a sequential position within the para and the key hifz progress,
   * verses.js and deep links are stored under, so it can never move. `bookRuku` is the
   * number the Marifatul Quran bookmark itself uses, restarting at R1 at each new surah —
   * that is the one a reader following the book recognises, so it is what we display.
   */
  function rukuDisplay(row) {
    return (row && (row.bookRuku || row.rukuInPara)) || "";
  }

  /**
   * A merged row states both rukus it covers, e.g. "(243–248)(249–252)". Left as one
   * unbreakable string that single value sets the Verses column width for every row in the
   * para, which pushed the table wider than the page and produced a horizontal scrollbar.
   * Offer a break between the groups while keeping each range intact, so the column is only
   * as wide as it needs to be.
   */
  function versesHtml(text, trailingHtml) {
    var parts = versesParts(text);
    return parts.map(function (g, i) {
      var last = i === parts.length - 1;
      return "<span class=\"verses-part\">" + escapeHtml(g) + (last ? (trailingHtml || "") : "") + "</span>";
    }).join("<span class=\"verses-sep\">\u00b7</span>");
  }

  /** "(1-30)(31-40)" -> ["1-30", "31-40"]; a plain range stays as one part. */
  function versesParts(text) {
    var groups = String(text).match(/\([^)]*\)/g);
    if (!groups) return [String(text)];
    return groups.map(function (g) { return g.replace(/^\(|\)$/g, ""); });
  }

  /** Verse ranges as prose: "1-30 · 31-40". */
  function versesText(text) {
    return versesParts(text).join(" \u00b7 ");
  }

  /**
   * Rukus that share one recording are merged in data.js (e.g. "R5" + "R6" -> "R5-R6"),
   * which renames their progress keys. Fold pre-merge keys onto their new home, otherwise a
   * user who had memorized them sees the progress vanish. Idempotent, so running every load
   * is fine; it only writes when something actually moved.
   */
  function migrateHifzKeys() {
    var map = getHifzMap();
    if (!Object.keys(map).length) return;
    var res = Hifz.migrateKeys(map, hifzValidKeySet());
    var norm = Hifz.normalizeMap(res.merged);
    if (res.migrated || norm.changed) saveHifzMap(norm.map);
  }
  function todayISO() {
    var d = new Date();
    return d.getFullYear() + "-" +
      String(d.getMonth() + 1).padStart(2, "0") + "-" +
      String(d.getDate()).padStart(2, "0");
  }

  /** Star on or off for a ruku. Persists and returns the new entry (or null). */
  function hifzSetMemorized(para, ruku, on) {
    var map = getHifzMap();
    var key = Hifz.keyFor(para, ruku);
    var next = Hifz.setMemorized(map[key], on, todayISO());
    if (next) map[key] = next; else delete map[key];
    saveHifzMap(map);
    return next;
  }

  /** One more full listen of a ruku. Persists and returns the new entry. */
  function hifzRecordPlay(para, ruku) {
    var map = getHifzMap();
    var key = Hifz.keyFor(para, ruku);
    map[key] = Hifz.recordPlay(map[key], todayISO());
    saveHifzMap(map);
    return map[key];
  }

  /* A check in a circle: hollow until the ruku is memorized, then filled. */
  var MEMORIZED_OFF_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.59 7.58L10 14.17l-3.59-3.58L5 12l5 5 8-8zM12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z"/></svg>';
  var MEMORIZED_ON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>';
  var LISTENS_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1c-4.97 0-9 4.03-9 9v7c0 1.66 1.34 3 3 3h3v-8H5v-2c0-3.87 3.13-7 7-7s7 3.13 7 7v2h-4v8h3c1.66 0 3-1.34 3-3v-7c0-4.97-4.03-9-9-9z"/></svg>';

  /** Push an entry onto a card's memorized mark and listen count. */
  function paintHifzControls(wrap, entry) {
    var mark = wrap.querySelector(".hifz-mark");
    var playsEl = wrap.querySelector(".hifz-plays");
    var on = Hifz.isMemorized(entry);
    var n = Hifz.plays(entry);
    var label = Hifz.playsLabel(n);
    mark.innerHTML = on ? MEMORIZED_ON_SVG : MEMORIZED_OFF_SVG;
    mark.setAttribute("aria-pressed", on ? "true" : "false");
    mark.setAttribute("aria-label", i18n(on ? "hifz.markOnAria" : "hifz.markOffAria"));
    mark.title = i18n(on ? "hifz.markOnTitle" : "hifz.markOffTitle");
    playsEl.hidden = !n;
    playsEl.querySelector(".hifz-plays-count").textContent = label;
    var listened = i18n(n === 1 ? "hifz.listenedOnce" : "hifz.listenedTimes", { n: label });
    playsEl.setAttribute("aria-label", listened);
    playsEl.title = listened;
  }

  /** A check to mark a ruku memorized, and how many times its recording has been heard through. */
  function buildHifzControls(row) {
    var para = row.para, ruku = row.rukuInPara;
    var wrap = document.createElement("div");
    wrap.className = "hifz-controls";

    var mark = document.createElement("button");
    mark.type = "button";
    mark.className = "hifz-mark";

    var playsEl = document.createElement("span");
    playsEl.className = "hifz-plays";
    playsEl.innerHTML = LISTENS_SVG + '<span class="hifz-plays-count"></span>';

    wrap.appendChild(mark);
    wrap.appendChild(playsEl);
    paintHifzControls(wrap, getHifzMap()[Hifz.keyFor(para, ruku)]);

    mark.addEventListener("click", function () {
      var on = mark.getAttribute("aria-pressed") !== "true";
      paintHifzControls(wrap, hifzSetMemorized(para, ruku, on));
      renderHifzMeter();
    });

    return wrap;
  }

  /** A recording reached its end: one more listen for its ruku, on the card and the meter. */
  function countListen(gi) {
    if (gi == null || !data[gi] || !getHifzEnabled()) return;
    var row = data[gi];
    var entry = hifzRecordPlay(row.para, row.rukuInPara);
    var tr = tbody.querySelector('tr[data-global-index="' + gi + '"]');
    var wrap = tr && tr.querySelector(".hifz-controls");
    if (wrap) paintHifzControls(wrap, entry);
    renderHifzMeter();
  }

  function renderHifzMeter() {
    var meter = document.getElementById("hifz-meter");
    if (!meter) return;
    var map = getHifzMap();
    var p = { memorized: 0, listened: 0, total: 0 };
    getFilteredData().forEach(function (it) {
      var q = Hifz.computeParaProgress(map, it.row.para, [it.row.rukuInPara]);
      p.memorized += q.memorized;
      p.listened += q.listened;
      p.total++;
    });
    var overall = Hifz.computeOverall(map, hifzAllKeys());

    document.getElementById("hifz-meter-para").textContent =
      i18n("hifz.memorizedOf", { n: p.memorized, total: p.total });
    document.getElementById("hifz-meter-total").textContent =
      i18n("hifz.overall", { n: overall.memorized, total: overall.total });

    var pct = p.total ? Math.round((p.memorized / p.total) * 100) : 0;
    // The ring's arc: pct of the circle's 100 path units. Nothing is drawn at 0, where a round
    // cap would otherwise leave a dot; the track shows the empty ring.
    var fill = document.getElementById("hifz-meter-fill");
    fill.style.strokeDasharray = pct + " 100";
    fill.style.opacity = pct ? "1" : "0";
    var bar = meter.querySelector(".hifz-meter-bar");
    if (bar) bar.setAttribute("aria-valuenow", String(pct));

    var counts = document.getElementById("hifz-meter-counts");
    counts.textContent = "";
    function addCount(kind, n, text) {
      if (!n) return;
      var span = document.createElement("span");
      span.className = "hifz-count";
      span.dataset.kind = kind;
      span.textContent = text;
      counts.appendChild(span);
    }
    addCount("listened", p.listened, i18n("hifz.listenedOf", { n: p.listened, total: p.total }));
  }

  function exportHifz() {
    var payload = Hifz.serialize(getHifzMap(), todayISO());
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "hifz-progress-" + todayISO() + ".json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    setHifzIoStatus(i18n("hifz.exported", { n: Object.keys(getHifzMap()).length }));
  }

  function importHifzFromFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var parsed;
      try { parsed = JSON.parse(reader.result); }
      catch (e) { setHifzIoStatus(i18n("hifz.importBadJson")); return; }
      var res = Hifz.parseAndMerge(getHifzMap(), parsed, hifzValidKeySet());
      if (!saveHifzMap(res.merged)) { setHifzIoStatus(i18n("hifz.importSaveFailed")); return; }
      renderTable({ skipViewRestore: true });
      setHifzIoStatus(i18n("hifz.imported", { n: res.imported, skipped: res.skipped }));
    };
    reader.onerror = function () { setHifzIoStatus(i18n("hifz.importUnreadable")); };
    reader.readAsText(file);
  }

  function resetHifz() {
    if (!window.confirm(i18n("hifz.resetConfirm"))) return;
    store.remove(HIFZ_STORAGE_KEY);
    renderTable({ skipViewRestore: true });
    setHifzIoStatus(i18n("hifz.resetDone"));
  }

  function setHifzIoStatus(msg) {
    var el = document.getElementById("hifz-io-status");
    if (el) el.textContent = msg;
  }

  function clearPlayingClass() {
    tbody.querySelectorAll("tr.playing, tr.audio-paused").forEach(function (tr) {
      tr.classList.remove("playing", "audio-paused");
    });
  }

  function normalizeAudioPath(value) {
    if (typeof value !== "string") return "";
    return value.trim();
  }

  /** Return alternate audio URLs (same path, .wav then .ogg) to try when the primary URL fails. */
  function getAudioUrlAlternates(src) {
    if (typeof src !== "string" || !src.trim()) return [];
    var base = src.replace(/\.(opus|ogg|wav)$/i, "");
    var ext = (src.match(/\.(opus|ogg|wav)$/i) || [])[1] || "";
    var others = ["wav", "ogg", "opus"].filter(function (e) { return e.toLowerCase() !== ext.toLowerCase(); });
    return others.map(function (e) { return base + "." + e; });
  }

  function getAudioSrc(row, globalIndex) {
    return normalizeAudioPath(row.audioUrl);
  }

  var allParaOptions = null; // cached for iOS option.hidden fix

  /**
   * A failed load is usually transient (dropped request) or a stale offline copy, not a
   * genuinely missing file — so leave the user a way back instead of a dead-end label.
   */
  function buildAudioRetryBtn(globalIndex) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "audio-retry-btn";
    btn.textContent = i18n("card.retry");
    btn.title = i18n("card.retryTitle");
    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      btn.disabled = true;
      var row = data[globalIndex];
      var src = row ? getAudioSrc(row, globalIndex) : null;
      var urls = src ? [src].concat(getAudioUrlAlternates(src)) : [];
      Promise.all(urls.map(evictCachedAudio)).then(function () {
        renderTable({ skipViewRestore: false });
      });
    });
    return btn;
  }

  function showNoRecording(audioCell) {
    var span = document.createElement("span");
    span.className = "no-recording";
    span.textContent = i18n("card.noRecording");
    audioCell.appendChild(span);
  }

  /* ----------------------------------------------------------------- */
  /* Ayat panel — Arabic text of a ruku, revealed under its table row.  */
  /* Text lives in verses.js; rukus missing from it keep a plain cell.   */
  /* ----------------------------------------------------------------- */

  /** verses.js key for a ruku, e.g. "10|R1". */
  function ayatKeyFor(row) {
    return String(row.para) + "|" + String(row.rukuInPara);
  }

  var indoPakEntries = {};

  /** A ruku's ayat, in the mushaf script on screen. */
  function getRukuAyat(row) {
    if (typeof QURAN_VERSES === "undefined" || !row) return null;
    var key = ayatKeyFor(row);
    var entry = QURAN_VERSES[key] || null;
    if (!entry || !indoPakShown()) return entry;
    var naskh = document.documentElement.getAttribute("data-mushaf") === "indopak-naskh";
    var cacheKey = (naskh ? "n|" : "") + key;
    return indoPakEntries[cacheKey] || (indoPakEntries[cacheKey] = Object.assign({}, entry, {
      ayahs: entry.ayahs.map(function (a) {
        var text = QURAN_VERSES_INDOPAK[entry.surahNumber + ":" + a.n] || a.text;
        return { n: a.n, text: naskh ? indoPakNaskhText(text) : text };
      })
    }));
  }

  /**
   * Indo-Pak text for the Naskh faces: the words in plain Unicode (indopak-plain.js); the
   * closing marks and any sign-bearing ornament stay, since the Indo-Pak font draws them in
   * the ayah-number span.
   */
  function indoPakNaskhText(text) {
    var words = text.split(/\s+/);
    var end = [];
    while (words.length && wordSkeleton(words[words.length - 1]) === "") end.unshift(words.pop());
    return indoPakPlainWords(words.join(" ")) + (end.length ? " " + end.join(" ") : "");
  }

  function isAyatOpen(row) {
    return !!row && expandedAyat[ayatKeyFor(row)] === true;
  }

  function ayatPanelId(globalIndex) {
    return "ayat-panel-" + globalIndex;
  }

  function toArabicDigits(n) {
    var digits = "\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669";
    return String(n).replace(/\d/g, function (d) { return digits.charAt(Number(d)); });
  }

  /**
   * The Indo-Pak font's own end-of-ayah ornament, the number drawn inside it, as in a printed
   * mushaf: private-use U+F500 is ayah 1, up to U+F61D for 286. Placed straight after the
   * ayah's closing pause mark, the font sets that mark above the ornament.
   */
  function ayahOrnament(n) {
    return String.fromCharCode(0xF4FF + n);
  }

  /**
   * An Indo-Pak ayah split for drawing: its words, and its closing pause marks, which go into
   * the ornament's span so the Indo-Pak font sets them on top of the ornament as a printed
   * mushaf does. A sajdah ayah, or one with stacked pause signs, ends in the font's own
   * ornament for it (`ornament`); the rest get the plain one from ayahOrnament().
   */
  function indoPakParts(text) {
    var words = text.split(/\s+/);
    var endMarks = [];
    while (words.length && wordSkeleton(words[words.length - 1]) === "") endMarks.unshift(words.pop());
    var endText = endMarks.join("");
    var own = endText.match(/[\uF631-\uF63D\uF681-\uF68E\uF690-\uF693]$/);
    return {
      body: words.join(" "),
      endText: own ? endText.slice(0, own.index) : endText,
      ornament: own ? own[0] : ""
    };
  }

  /** An ayah's words as HTML: the Uthmani text whole, the Indo-Pak one without its end marks. */
  function ayahTextHtml(text, gloss) {
    if (!indoPakShown()) return ayahWordsHtml(text, gloss);
    return ayahWordsHtml(indoPakParts(text).body, gloss).replace(/ $/, "");
  }

  /** End-of-ayah marker: v4's gold ring with the number, or the Indo-Pak font's ornament. */
  function ayahNumHtml(a) {
    if (!indoPakShown()) return "<span class=\"ayat-num\">" + toArabicDigits(a.n) + "</span>";
    var parts = indoPakParts(a.text);
    return "<span class=\"ayat-num\" role=\"img\" aria-label=\"" + i18n("ayat.numAria", { n: a.n }) + "\">" +
      (parts.endText ? "<span class=\"ayat-num-mark\">" + escapeHtml(parts.endText) + "</span>" : "") +
      (parts.ornament || ayahOrnament(a.n)) + "</span>";
  }

  /**
   * Consonant skeleton of one token, for matching our Uthmani or Indo-Pak text against
   * quran.com's Uthmani. Indo-Pak and Uthmani carry the same words but differ in harakat, pause marks, long alifs
   * (ٱلصِّرَٰطَ against الصِّرَاطَ) and how a hamza sits (أُو۟لَـٰٓئِكَ against اُولٰٓىِٕكَ), so
   * alifs and hamzas drop out and the Urdu-style ی ک fold into Arabic ي ك. A few words are
   * written with private-use ligatures of the Indo-Pak font (اُنْثٰی, وَلْیَتَلَطَّفْ), spelled
   * back out here; the font's other private-use glyphs are signs.
   */
  function wordSkeleton(tok) {
    return tok.replace(/[\uF664\uF665]/g, "\u0646\u062B\u064A").replace(/\uF667/g, "\u0644\u064A")
      .replace(/\uF668/g, "\u0641\u064A").replace(/\uF669/g, "\u0643\u064A")
      .replace(/\uF666/g, "\u062B\u0644\u062B\u064A")
      .replace(/\uF658/g, "\u0648\u0644\u064A\u062A\u0644\u0637\u0641")
      .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u200B-\u200F\uFEFF\uE000-\uF8FF]/g, "")
      .replace(/[\u0649\u06CC\u0626]/g, "\u064A")
      .replace(/\u06A9/g, "\u0643")
      .replace(/\u0624/g, "\u0648")
      .replace(/\s+/g, "")
      .replace(/[\u0621-\u0623\u0625\u0627\u0671]/g, "");
  }

  /*
   * Word meanings are opt-in. They lay a tappable layer over the ayat and fetch extra data
   * per para, which is not what someone who just wants to listen is after — so the ayat
   * stay plain text until this is switched on in settings.
   */
  // Admin only for now: a user reads every word-meaning setting as off.
  var WORD_MEANINGS_PREF_KEY = "mq_pref_word_meanings";

  function wordMeaningsEnabled() {
    try {
      return isAdmin() && store.get(WORD_MEANINGS_PREF_KEY) === "true";
    } catch (e) {
      return false;
    }
  }

  function setWordMeaningsEnabled(on) {
    try {
      store.set(WORD_MEANINGS_PREF_KEY, on ? "true" : "false");
    } catch (e) { /* private mode: the setting just will not stick */ }
    if (!on) hideWordPopover();
  }

  /*
   * How much a tapped word's box says: just its meaning, or its parts and their grammar too
   * (the default, and all the box ever showed before this choice existed).
   */
  var WORD_DETAIL_PREF_KEY = "mq_pref_word_detail";

  function wordMeaningsSimple() {
    try {
      return store.get(WORD_DETAIL_PREF_KEY) === "simple";
    } catch (e) {
      return false;
    }
  }

  function setWordMeaningsSimple(on) {
    try {
      store.set(WORD_DETAIL_PREF_KEY, on ? "simple" : "grammar");
    } catch (e) { /* private mode: the setting just will not stick */ }
  }

  /*
   * The Urdu meaning printed under every word, so a reader can follow word by word without
   * tapping. Opt-in: it roughly doubles the height of each ayah. One or the other with the
   * word cards, which carry the same meaning: with both saved on, the cards win.
   */
  var WORD_GLOSS_PREF_KEY = "mq_pref_word_gloss";

  function wordGlossEnabled() {
    try {
      return isAdmin() && store.get(WORD_GLOSS_PREF_KEY) === "true" && !wordTableEnabled();
    } catch (e) {
      return false;
    }
  }

  function setWordGlossEnabled(on) {
    try {
      store.set(WORD_GLOSS_PREF_KEY, on ? "true" : "false");
    } catch (e) { /* private mode: the setting just will not stick */ }
  }

  /*
   * A button on each ayah that turns just that ayah's word meanings on or off, for learning:
   * hide them, recall each word, then check. Opt-in, so listeners never see the extra button.
   */
  var AYAH_GLOSS_SWITCH_PREF_KEY = "mq_pref_ayah_gloss_switch";

  function ayahGlossSwitchEnabled() {
    try {
      return isAdmin() && store.get(AYAH_GLOSS_SWITCH_PREF_KEY) === "true";
    } catch (e) {
      return false;
    }
  }

  function setAyahGlossSwitchEnabled(on) {
    try {
      store.set(AYAH_GLOSS_SWITCH_PREF_KEY, on ? "true" : "false");
    } catch (e) { /* private mode: the setting just will not stick */ }
  }

  /*
   * Copy-prompt buttons on each ruku and ayah: an AI grammar prompt for that text. Admin-only
   * and opt-in, so the ayat stay uncluttered unless the admin asks for them.
   */
  var AI_PROMPT_PREF_KEY = "mq_pref_ai_prompt";

  function aiPromptEnabled() {
    try {
      return isAdmin() && store.get(AI_PROMPT_PREF_KEY) === "true";
    } catch (e) {
      return false;
    }
  }

  function setAiPromptEnabled(on) {
    try {
      store.set(AI_PROMPT_PREF_KEY, on ? "true" : "false");
    } catch (e) { /* private mode: the setting just will not stick */ }
  }

  /*
   * A card for every word under each ayah: the word, its meaning, what each of its pieces
   * means, and each piece's grammar. For study, so opt-in.
   */
  var WORD_TABLE_PREF_KEY = "mq_pref_word_table";

  function wordTableEnabled() {
    try {
      return isAdmin() && store.get(WORD_TABLE_PREF_KEY) === "true";
    } catch (e) {
      return false;
    }
  }

  function setWordTableEnabled(on) {
    try {
      store.set(WORD_TABLE_PREF_KEY, on ? "true" : "false");
    } catch (e) { /* private mode: the setting just will not stick */ }
  }

  /**
   * Fill each ayah's word cards once the para's word data, grammar and stem meanings are in.
   */
  function fillWordTables(container, row, entry) {
    var slots = container.querySelectorAll(".wt:not([data-filled])");
    if (!slots.length) return;
    Array.prototype.forEach.call(slots, function (slot) { slot.dataset.filled = ""; });
    Promise.all([getParaMorphology(row.para), getStemMeanings(), getPartFixes(), getRootDictionary()]).then(function (res) {
      var morph = res[0] || {};
      Array.prototype.forEach.call(slots, function (slot) {
        var n = Number(slot.closest(".ayat-item").dataset.ayah);
        var ayah = entry.ayahs.filter(function (a) { return a.n === n; })[0];
        if (!ayah) return;
        getAyahWords(row.para, row.surahNumber, n).then(function (list) {
          slot.innerHTML = wordTableRowsHtml(ayah.text, list || [], morph[row.surahNumber + ":" + n],
            row.surahNumber + ":" + n);
        });
      });
    });
  }

  var wordTableSarf = {};

  /** One card per word, laid out like the card a tapped word opens. */
  function wordTableRowsHtml(text, list, morphWords, ayahKey) {
    var html = "";
    var i = 0;
    text.split(/\s+/).forEach(function (tok) {
      if (!tok || wordSkeleton(tok) === "") return;
      var hit = findWordMeaning(list, tok, i);
      var segs = findWordSegments(morphWords, i, tok);
      i++;
      var ref = ayahKey + ":" + i;
      var translit = hit && hit.transliteration && hit.transliteration.text;
      // The same صرف button the tap card has, its sheet kept by the word's ref until tapped.
      var sarf = sarfFor(segs, tok, hit && hit.translation && hit.translation.text);
      if (sarf) wordTableSarf[ref] = sarf;
      html += "<div class=\"wt-card\" role=\"listitem\">" +
        "<div class=\"wpop-head\"><div class=\"wpop-word\" lang=\"ar\" dir=\"rtl\">" + escapeHtml(tok) + "</div>" +
          (sarf ? "<button type=\"button\" class=\"wpop-sarf\" lang=\"ur\" data-ref=\"" + ref + "\">\u0635\u0631\u0641</button>" : "") +
        "</div>" +
        (translit ? "<div class=\"wpop-translit\" dir=\"ltr\">" + escapeHtml(translit) + "</div>" : "") +
        "<div class=\"wpop-meaning\" lang=\"ur\" dir=\"rtl\">" +
          escapeHtml((hit && hit.translation && hit.translation.text) || "\u2014") + "</div>" +
        wordPartsHtml(segs, hit && hit.translation && hit.translation.text, ref) + rootStripHtml(segs) + "</div>";
    });
    return html;
  }

  /** Fill each word's gloss slot from the same data the tap card uses. */
  function fillWordGlosses(container, row) {
    Array.prototype.forEach.call(container.querySelectorAll(".ayat-item"), function (item) {
      fillAyahGlosses(item, row);
    });
  }

  function fillAyahGlosses(item, row) {
    var words = item.querySelectorAll("[data-w]");
    if (!words.length || !words[0].querySelector(".ayah-gloss")) return;
    var n = Number(item.dataset.ayah);
    Promise.all([getAyahWords(row.para, row.surahNumber, n), getParaMorphology(row.para), getRootDictionary()]).then(function (res) {
      var list = res[0];
      if (!list) return;
      var morphWords = res[1] && res[1][row.surahNumber + ":" + n];
      Array.prototype.forEach.call(words, function (w) {
        var text = w.firstChild.nodeValue;
        var hit = findWordMeaning(list, text, Number(w.dataset.w));
        w.querySelector(".ayah-gloss").textContent = (hit && hit.translation && hit.translation.text) || "";
        var segs = findWordSegments(morphWords, Number(w.dataset.w), text);
        var root = wordRoot(segs);
        if (root && !w.querySelector(".root-tag")) w.insertAdjacentHTML("beforeend", rootTagHtml(root, segs));
      });
      sizeGlossCells(item);
    });
  }

  /**
   * One ayah's word cards, or with no cards its meanings under the words, on or off. Each
   * ayah starts as the settings say; a switch lasts until the ayat are drawn again.
   */
  function toggleAyahGloss(btn) {
    var item = btn.closest(".ayat-item");
    var tr = btn.closest("tr[data-ayat-for]");
    var row = tr && data[tr.dataset.ayatFor];
    var entry = row && getRukuAyat(row);
    var n = Number(item.dataset.ayah);
    var ayah = entry && entry.ayahs.filter(function (a) { return a.n === n; })[0];
    if (!ayah) return;
    var table = item.querySelector(".wt");
    if (table) {
      table.hidden = !table.hidden;
      btn.setAttribute("aria-pressed", String(!table.hidden));
      return;
    }
    var on = !item.classList.contains("has-gloss");
    item.querySelector(".ayah-text").innerHTML = ayahTextHtml(ayah.text, on);
    item.classList.toggle("has-gloss", on);
    btn.setAttribute("aria-pressed", String(on));
    if (on) fillAyahGlosses(item, row);
  }

  /**
   * Every cell in one ayah as wide as its widest word, so the grid reads as a table; the
   * next ayah gets its own width. Needs layout, so a hidden panel is sized when it opens.
   */
  function sizeGlossCells(scope) {
    var grids = scope.querySelectorAll(".ayah-cells");
    Array.prototype.forEach.call(grids, function (g) {
      if (!g.offsetParent) return;
      g.classList.add("is-measuring");
      var widest = 0;
      Array.prototype.forEach.call(g.children, function (c) { widest = Math.max(widest, c.offsetWidth); });
      g.classList.remove("is-measuring");
      g.style.setProperty("--cell", Math.ceil(widest) + "px");
    });
  }

  /*
   * Maududi's Urdu translation under each ayah. On unless switched off in settings.
   * asset/translations/maududi/para-*.json ships it locally (scripts/build-translations.js);
   * quran.com is only a fallback if that file cannot be loaded.
   */
  /* The report-a-mistake flag on each ayah: off until switched on in settings. */
  var REPORT_FLAG_PREF_KEY = "mq_pref_report_flag";

  function reportFlagEnabled() {
    try {
      return store.get(REPORT_FLAG_PREF_KEY) === "true";
    } catch (e) {
      return false;
    }
  }

  function setReportFlagEnabled(on) {
    try {
      store.set(REPORT_FLAG_PREF_KEY, on ? "true" : "false");
    } catch (e) { /* private mode: the setting just will not stick */ }
  }

  var TRANSLATION_PREF_KEY = "mq_pref_translation";
  var paraTranslations = {};

  function translationEnabled() {
    try {
      return store.get(TRANSLATION_PREF_KEY) !== "false";
    } catch (e) {
      return true;
    }
  }

  function setTranslationEnabled(on) {
    try {
      store.set(TRANSLATION_PREF_KEY, on ? "true" : "false");
    } catch (e) { /* private mode: the setting just will not stick */ }
  }

  function stripTranslationMarkup(html) {
    return html.replace(/<sup[^>]*>.*?<\/sup>/g, "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  }

  function fetchParaTranslation(para) {
    var url = "https://api.quran.com/api/v4/quran/translations/97?fields=verse_key&juz_number=" + para;
    return fetch(url).then(function (res) { return res.ok ? res.json() : null; }).then(function (j) {
      if (!j || !Array.isArray(j.translations)) return null;
      var out = {};
      j.translations.forEach(function (t) { out[t.verse_key] = stripTranslationMarkup(t.text || ""); });
      return out;
    });
  }

  function getParaTranslation(para) {
    if (paraTranslations[para]) return paraTranslations[para];
    var pending = fetch("asset/translations/maududi/para-" + para + ".json").then(function (res) {
      return res.ok ? res.json() : null;
    }).catch(function () { return null; }).then(function (local) {
      return local || fetchParaTranslation(para);
    }).catch(function () { return null; }).then(function (all) {
      // Forget a failed load so the next render can try again once back online.
      if (!all) delete paraTranslations[para];
      return all;
    });
    paraTranslations[para] = pending;
    return pending;
  }

  function fillTranslations(container, row) {
    var slots = container.querySelectorAll(".ayat-translation[data-key]");
    if (!slots.length) return;
    getParaTranslation(row.para).then(function (all) {
      if (!all) return;
      for (var i = 0; i < slots.length; i++) {
        slots[i].textContent = all[slots[i].dataset.key] || "";
      }
    });
  }

  /**
   * Ayah text as tappable words. Standalone recitation marks (۞ ۖ ۗ ۚ) strip to an empty
   * skeleton and stay plain, unclickable text — they are not words, and quran.com glues
   * them inside neighbouring words, so they can never be matched to a meaning. A word is
   * tappable when a tap does something: opens its meaning, plays its sound, or both.
   */
  function ayahWordsHtml(text, gloss) {
    var tap = wordMeaningsEnabled() || wordSoundOnTap();
    if (!tap && !gloss) return escapeHtml(text);
    // Without tapping on, the words still need a wrapper to hang the gloss under.
    var cls = tap ? "ayah-word" : "gloss-word";
    if (gloss) return glossCellsHtml(text, cls);
    var out = "";
    var wordIndex = 0;
    text.split(/\s+/).forEach(function (tok) {
      if (!tok) return;
      if (wordSkeleton(tok) === "") {
        out += escapeHtml(tok) + " ";
        return;
      }
      out += "<span class=\"" + cls + "\" data-w=\"" + wordIndex + "\">" + escapeHtml(tok) + "</span> ";
      wordIndex++;
    });
    return out;
  }

  /**
   * Word-by-word grid: one cell per word, its gloss slot filled later. A pause mark is not a
   * word, so it rides in the corner of the word before it rather than taking a cell.
   * The word's own text stays the cell's first node — the tap card reads it from there.
   */
  function glossCellsHtml(text, cls) {
    var cells = [];
    var lead = "";
    text.split(/\s+/).forEach(function (tok) {
      if (!tok) return;
      if (wordSkeleton(tok) === "") {
        var mark = "<span class=\"ayah-mark\">" + escapeHtml(tok) + "</span>";
        if (cells.length) cells[cells.length - 1].marks += mark;
        else lead += mark;
        return;
      }
      cells.push({ tok: tok, marks: "" });
    });
    return "<span class=\"ayah-cells\">" + cells.map(function (c, i) {
      return "<span class=\"" + cls + "\" data-w=\"" + i + "\">" + escapeHtml(c.tok) +
        (i === 0 ? lead : "") + c.marks + "<span class=\"ayah-gloss\" lang=\"ur\"></span></span>";
    }).join("") + "</span>";
  }

  /**
   * The start control for one ayah. Where it ends is where the next one starts, so that
   * number belongs to the next row and is edited there — one boundary, one box.
   *
   * A time can be typed, taken from wherever the recording is sitting by pressing the clock,
   * or walked with the up and down arrows. "hear" plays the ayah from here to the next
   * boundary so a correction can be checked rather than trusted.
   */
  function ayahTimingEditorHtml(timings, key, ayahNumber, nextAyahNumber) {
    var start = ayahExactStart(timings, ayahNumber);
    var isEdited = editedStart(key, ayahNumber) !== null;
    var flag = flagFor(key, ayahNumber);
    return "<div class=\"ayat-timing\" data-ayah=\"" + ayahNumber + "\"" +
        (nextAyahNumber == null ? "" : " data-next=\"" + nextAyahNumber + "\"") + ">" +
      "<label class=\"tm-field" + (isEdited ? " is-edited" : "") + "\">" +
        "<span class=\"tm-label\">" + i18n("timing.start") + "</span>" +
        "<input type=\"text\" class=\"tm-input\" data-field=\"s\" " +
          "inputmode=\"decimal\" spellcheck=\"false\" value=\"" + formatTimeInput(start) + "\" />" +
        "<button type=\"button\" class=\"tm-now\" " +
          "title=\"" + i18n("timing.nowTitle") + "\">\u23F1</button>" +
      "</label>" +
      "<button type=\"button\" class=\"tm-hear\" title=\"" + i18n("timing.hearTitle") + "\">" + i18n("timing.hear") + "</button>" +
      "<button type=\"button\" class=\"tm-reset\" title=\"" + i18n("timing.resetTitle") + "\"" +
        (isEdited ? "" : " hidden") + ">" + i18n("timing.reset") + "</button>" +
      (flag ? timingFlagHtml(flag) : "") +
      "</div>";
  }

  /**
   * "Recite" in the panel header: the reader recites this ruku and recite.js follows along,
   * marking slips and pronunciation mistakes on the words. Needs the browser's microphone.
   */
  function reciteButtonHtml(entry) {
    if (!window.Recite || !entry.ayahs.length) return "";
    return "<button type=\"button\" class=\"ayat-recite\" aria-pressed=\"false\"" +
      " data-surah=\"" + entry.surahNumber + "\" data-from=\"" + entry.ayahs[0].n + "\"" +
      " data-to=\"" + entry.ayahs[entry.ayahs.length - 1].n + "\" title=\"" + i18n("recite.title") + "\">" +
      MIC_SVG + "<span class=\"recite-label\">" + i18n("recite.start") + "</span></button>";
  }

  function buildAyatRow(item) {
    var row = item.row;
    var entry = getRukuAyat(row);
    if (!entry) return null;

    var tr = document.createElement("tr");
    tr.className = "ayat-row";
    tr.dataset.ayatFor = item.globalIndex;
    tr.hidden = !isAyatOpen(row);

    var td = document.createElement("td");
    td.className = "ayat-cell";
    // Widest the table ever gets (7 columns, admin Action column included).
    td.colSpan = 7;

    var count = entry.ayahs.length;
    var toCheck = timingEditorEnabled() ? flagCount(ayatKeyFor(row)) : 0;
    var html = "<div class=\"ayat-panel\" id=\"" + ayatPanelId(item.globalIndex) + "\">" +
      "<div class=\"ayat-head\">" +
        "<span class=\"ayat-head-surah\">" + escapeHtml(i18n("ayat.headSurah", { surah: surahLabel(row),
          ref: row.surahNumber + ":" + versesText(row.verses) })) + "</span>" +
        "<span class=\"ayat-head-count\">" + i18n(count === 1 ? "ayat.countOne" : "ayat.countMany", { n: count }) + "</span>" +
        (toCheck ? "<span class=\"ayat-head-check\">" + i18n("timing.toCheck", { n: toCheck }) + "</span>" : "") +
        reciteButtonHtml(entry) +
        (aiPromptEnabled()
          ? "<button type=\"button\" class=\"ayat-prompt\" title=\"" + i18n("ayat.promptRukuTitle") + "\">" +
            COPY_SVG + "<span>" + i18n("ayat.prompt") + "</span></button>"
          : "") +
      "</div>";

    if (entry.showBasmala) {
      html += "<div class=\"ayat-basmala\" lang=\"ar\">\ufdfd</div>";
    }

    html += "<div class=\"ayat-body\" dir=\"rtl\" lang=\"ar\">";
    var gloss = wordGlossEnabled();
    var glossSwitch = ayahGlossSwitchEnabled();
    var table = wordTableEnabled();
    // A ruku the aligner never reached has no timings at all. Show the boxes empty rather
    // than not at all, so its ayat can be placed from scratch.
    var editTimings = timingEditorEnabled()
      ? (getRukuTimings(row) || { trim: null, ayahs: [], ends: {} })
      : null;
    var editKey = editTimings ? ayatKeyFor(row) : null;
    var showTranslation = translationEnabled();
    var aiPrompt = aiPromptEnabled();
    var reportFlag = reportFlagEnabled();
    entry.ayahs.forEach(function (a, ayahPos) {
      html += "<div class=\"ayat-item" + (gloss ? " has-gloss" : "") + "\" data-ayah=\"" + a.n + "\">" +
        "<button type=\"button\" class=\"ayah-play\" data-ayah=\"" + a.n + "\" title=\"" + i18n("ayat.playFromTitle") + "\" aria-label=\"" + i18n("ayat.playFromAria", { n: a.n }) + "\">" + PLAY_SVG + "</button>" +
        (glossSwitch
          ? "<button type=\"button\" class=\"ayah-play ayah-gloss-toggle\" aria-pressed=\"" + (table || gloss) + "\" title=\"" + i18n("ayat.glossToggleTitle") + "\" aria-label=\"" + i18n("ayat.glossToggleAria", { n: a.n }) + "\">" + GLOSS_SVG + "</button>"
          : "") +
        (aiPrompt
          ? "<button type=\"button\" class=\"ayah-play ayat-prompt\" data-ayah=\"" + a.n + "\" title=\"" + i18n("ayat.promptAyahTitle") + "\" aria-label=\"" + i18n("ayat.promptAyahAria", { n: a.n }) + "\">" + COPY_SVG + "</button>"
          : "") +
        (reportFlag
          ? "<button type=\"button\" class=\"ayah-play ayah-report\" data-ayah=\"" + a.n + "\" title=\"" + i18n("report.title") + "\" aria-label=\"" + i18n("report.aria", { n: a.n }) + "\">" + FLAG_SVG + "</button>"
          : "") +
        "<span class=\"ayah-text\">" + ayahTextHtml(a.text, gloss) + "</span>" +
        ayahNumHtml(a) +
        (showTranslation
          ? "<span class=\"ayat-translation\" lang=\"ur\" data-key=\"" + entry.surahNumber + ":" + a.n + "\"></span>"
          : "") +
        (table ? "<div class=\"wt\" role=\"list\" dir=\"rtl\"></div>" : "") +
        "</div>";
      if (editTimings) {
        var following = entry.ayahs[ayahPos + 1];
        html += ayahTimingEditorHtml(editTimings, editKey, a.n, following ? following.n : null);
      }
    });
    html += "</div>";

    html += "</div>";

    td.innerHTML = html;
    tr.appendChild(td);
    if (window.Recite && window.Recite.decorate) window.Recite.decorate(td.querySelector(".ayat-panel"));
    fillTranslations(td, row);
    fillWordGlosses(td, row);
    // Word cards are the heaviest part of a panel (para 27 holds ~2,500), so a closed panel
    // gets them only when it opens (syncAyatRows). Building them all made the page stall.
    if (!tr.hidden) fillWordTables(td, row, entry);
    return tr;
  }

  /** Push `expandedAyat` onto the rendered rows (visibility, aria, joined-card styling). */
  function syncAyatRows() {
    var ayatRows = tbody.querySelectorAll("tr.ayat-row[data-ayat-for]");
    for (var i = 0; i < ayatRows.length; i++) {
      var gi = ayatRows[i].dataset.ayatFor;
      var open = isAyatOpen(data[gi]);
      ayatRows[i].hidden = !open;
      if (open) {
        sizeGlossCells(ayatRows[i]);
        fillWordTables(ayatRows[i], data[gi], getRukuAyat(data[gi]));
      }
      var mainTr = tbody.querySelector('tr[data-global-index="' + gi + '"]');
      if (!mainTr) continue;
      mainTr.classList.toggle("has-ayat-open", open);
      var btn = mainTr.querySelector(".verses-toggle");
      if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
    }
  }

  function toggleAyat(globalIndex) {
    var row = data[globalIndex];
    if (!getRukuAyat(row)) return;
    var key = ayatKeyFor(row);
    if (expandedAyat[key]) {
      delete expandedAyat[key];
      if (autoOpenedAyatKey === key) autoOpenedAyatKey = null;
    } else {
      expandedAyat[key] = true;
    }
    syncAyatRows();
  }

  /* ------------------------------------------------------------------ */
  /* Following the recitation: which ayah is being said right now.       */
  /* Times live in timings.js; a ruku missing from it behaves as before.  */
  /* ------------------------------------------------------------------ */

  /** timings.js entry for a ruku, or null while it has not been aligned. */
  /* ------------------------------------------------------------------ */
  /* Ayah timing editor.                                                  */
  /*                                                                      */
  /* One boundary sits between two ayat: where an ayah ends is where the   */
  /* next one starts, which is why timings.js records starts only. Both    */
  /* sides are shown so a boundary can be corrected from whichever end is  */
  /* easier to hear, and either edit moves the same number. The last       */
  /* ayah's end is the trim end, since nothing follows it.                 */
  /*                                                                      */
  /* Corrections live in localStorage while the work is under way and are  */
  /* written into timings.js by scripts/apply-timing-edits.js. The editor  */
  /* is for a local run only and never appears on a deployed copy.         */
  /* ------------------------------------------------------------------ */

  var TIMING_EDITS_KEY = "mq_timing_edits";

  function isLocalRun() {
    return location.hostname === "localhost" || location.hostname === "127.0.0.1" ||
      location.hostname === "[::1]" || location.protocol === "file:";
  }

  /**
   * The editor is for correcting the shipped data, so it can only appear where that is the
   * job at hand: the app is being run locally, where a dev server exists to write timings.js,
   * and the reader is in the admin role. Even then it is opt-in from settings, so an admin
   * just listening sees clean ayat. A deployed copy, or anyone reading as a user, never sees
   * the boxes or the save pill.
   */
  var TIMING_EDITOR_PREF_KEY = "mq_pref_timing_editor";

  function timingEditorAvailable() {
    return isLocalRun() && isAdmin();
  }

  function timingEditorEnabled() {
    try {
      return timingEditorAvailable() && store.get(TIMING_EDITOR_PREF_KEY) === "true";
    } catch (e) {
      return false;
    }
  }

  function setTimingEditorEnabled(on) {
    try {
      store.set(TIMING_EDITOR_PREF_KEY, on ? "true" : "false");
    } catch (e) { /* private mode: the setting just will not stick */ }
  }

  // Parsed once and kept, because getRukuTimings is called on every timeupdate and must not
  // read and parse storage sixty times a second.
  var timingEditsCache = null;

  function getTimingEdits() {
    if (timingEditsCache) return timingEditsCache;
    try {
      timingEditsCache = JSON.parse(store.get(TIMING_EDITS_KEY) || "{}") || {};
    } catch (e) {
      timingEditsCache = {};
    }
    return timingEditsCache;
  }

  function saveTimingEdits(all) {
    timingEditsCache = all;
    try {
      store.set(TIMING_EDITS_KEY, JSON.stringify(all));
    } catch (e) { /* private mode */ }
  }

  /* Corrections for one ruku: { starts: { "<ayah>": seconds } }. */
  function rukuEdits(key) {
    return getTimingEdits()[key] || null;
  }

  function editedStart(key, ayahNumber) {
    var e = rukuEdits(key);
    return e && e.starts && typeof e.starts[ayahNumber] === "number" ? e.starts[ayahNumber] : null;
  }

  function setEditedStart(key, ayahNumber, seconds) {
    var all = getTimingEdits();
    var forRuku = all[key] || (all[key] = {});
    var starts = forRuku.starts || (forRuku.starts = {});
    if (seconds === null) delete starts[ayahNumber];
    else starts[ayahNumber] = seconds;
    if (!Object.keys(starts).length) {
      delete forRuku.starts;
      delete all[key];
    }
    saveTimingEdits(all);
  }

  function clearRukuEdits(key) {
    var all = getTimingEdits();
    delete all[key];
    saveTimingEdits(all);
  }

  /* ------------------------------------------------------------------ */
  /* Starts a person should hear. scripts/find-onsets.sh --edits writes  */
  /* timing-flags.json: the ayat whose corrected start it was least sure  */
  /* of, each with a reason. The editor shows them as chips, and "ok"     */
  /* asks the dev server to strike one off the file.                      */
  /* ------------------------------------------------------------------ */

  var timingFlags = null;

  function loadTimingFlags() {
    if (!timingEditorEnabled()) return;
    fetch("timing-flags.json", { cache: "no-store" }).then(function (res) {
      return res.ok ? res.json() : {};
    }).then(function (flags) {
      timingFlags = flags && typeof flags === "object" ? flags : {};
      if (Object.keys(timingFlags).length) renderTable();
    }).catch(function () { timingFlags = {}; });
  }

  function rukuFlags(key) {
    var f = timingFlags && timingFlags[key];
    return f && Object.keys(f).length ? f : null;
  }

  function flagFor(key, ayahNumber) {
    var f = rukuFlags(key);
    return f && f[ayahNumber] ? f[ayahNumber] : null;
  }

  function flagCount(key) {
    var f = rukuFlags(key);
    return f ? Object.keys(f).length : 0;
  }

  function resolveTimingFlag(key, ayahNumber) {
    return fetch("__resolve-flag", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: key, n: ayahNumber })
    }).then(function (res) {
      if (!res.ok) throw new Error("server error");
      var f = timingFlags && timingFlags[key];
      if (f) {
        delete f[ayahNumber];
        if (!Object.keys(f).length) delete timingFlags[key];
      }
    });
  }

  /** Why the onset finder wants this start heard, and a button to say it has been. */
  function timingFlagHtml(flag) {
    var detail = typeof flag.from === "number" && typeof flag.to === "number"
      ? i18n("timing.wasNow", { from: formatTimeInput(flag.from), to: formatTimeInput(flag.to) })
      : typeof flag.to === "number" ? i18n("timing.suggested", { time: formatTimeInput(flag.to) }) : "";
    return "<span class=\"tm-flag\" title=\"" + escapeHtml(detail) + "\">\u26A0 " + escapeHtml(flag.why) + "</span>" +
      "<button type=\"button\" class=\"tm-ok\" title=\"" + i18n("timing.okTitle") + "\">" + i18n("timing.ok") + "</button>";
  }

  /**
   * The shipped timings with corrections laid over them. A corrected start replaces what was
   * generated, and places an ayah the aligner left out entirely.
   */
  function mergeTimingEdits(base, edits) {
    var startOf = {};
    if (base && base.ayahs) base.ayahs.forEach(function (pair) { startOf[pair[0]] = pair[1]; });
    if (edits.starts) {
      Object.keys(edits.starts).forEach(function (n) { startOf[n] = edits.starts[n]; });
    }
    var ayahs = Object.keys(startOf).map(Number).map(function (n) { return [n, startOf[n]]; });
    ayahs.sort(function (a, b) { return a[1] - b[1]; });   // recitation order, as shipped
    return { trim: base ? base.trim : null, ayahs: ayahs };
  }

  /** Where an ayah actually starts, or null when nothing places it. */
  function ayahExactStart(timings, ayahNumber) {
    var list = (timings && timings.ayahs) || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i][0] === ayahNumber) return list[i][1];
    }
    return null;
  }

  /**
   * Where an ayah ends: where the next one in the ruku starts. The last ayah runs to the
   * trim end, past which the recording is closing announcements.
   */
  function ayahEndTime(timings, ayahNumber, nextAyahNumber) {
    if (!timings) return null;
    if (nextAyahNumber == null) {
      return timings.trim && typeof timings.trim.end === "number" ? timings.trim.end : null;
    }
    return ayahExactStart(timings, nextAyahNumber);
  }

  /** Accepts plain seconds ("157.5") or "m:ss.ss", which is how the player shows time. */
  function parseTimeInput(text) {
    text = String(text == null ? "" : text).trim();
    if (!text) return null;
    var clock = text.match(/^(\d+):([0-5]?\d(?:\.\d+)?)$/);
    if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
    var n = Number(text);
    return isFinite(n) && n >= 0 ? n : null;
  }

  function formatTimeInput(seconds) {
    return typeof seconds === "number" && isFinite(seconds) ? seconds.toFixed(2) : "";
  }

  function getRukuTimings(row) {
    if (typeof QURAN_TIMINGS === "undefined" || !row) return null;
    var key = ayatKeyFor(row);
    var base = QURAN_TIMINGS[key] || null;
    if (!isLocalRun()) return base;
    var edits = getTimingEdits()[key];
    return edits ? mergeTimingEdits(base, edits) : base;
  }

  /**
   * The ayah being recited at `t` seconds, or null before the first one arrives.
   *
   * An ayah holds until the next one starts rather than for some measured length, which is
   * also what covers the ayat the aligner could not place: the one before it stays lit while
   * the shaykh works through them, which is what he is doing. Before the first placed ayah
   * nothing is lit. The recording opens on course branding, and playback of that is left
   * exactly as it was, so there is nothing to point at until the recitation begins.
   */
  function recitingAyahAt(timings, t) {
    if (!timings || !timings.ayahs || !timings.ayahs.length) return null;
    var found = null;
    for (var i = 0; i < timings.ayahs.length; i++) {
      if (timings.ayahs[i][1] > t) break;
      found = timings.ayahs[i][0];
    }
    return found;
  }

  /**
   * Where playback must jump to start at `ayahNumber`, or null when nothing usable is placed.
   * An ayah the aligner could not place falls back to the placed ayah before it (the same
   * hold-over rule recitingAyahAt uses), and one before the first placed ayah to the trim
   * start, so the listener still skips the opening branding.
   */
  function ayahSeekTime(timings, ayahNumber) {
    if (!timings || !timings.ayahs || !timings.ayahs.length) return null;
    var prev = null;
    for (var i = 0; i < timings.ayahs.length; i++) {
      if (timings.ayahs[i][0] === ayahNumber) return timings.ayahs[i][1];
      if (timings.ayahs[i][0] < ayahNumber) prev = timings.ayahs[i][1];
    }
    if (prev != null) return prev;
    var trim = timings.trim;
    return trim && typeof trim.start === "number" ? trim.start : null;
  }

  /**
   * Repeat each ayah: when the recitation runs on past an ayah's end (the next placed start,
   * or the trim end for the last one), jump back to its start until it has played
   * getAyahRepeat() times. Only a small forward step counts as running on; a seek either
   * way, a track change or the loop restart drops the count, so the listener's own jump wins.
   */
  var repeatTick = null;   // { gi, t } of the last timeupdate
  var repeatAyah = null;   // { gi, n, plays } of the ayah being repeated

  function repeatAyahIfDue(gi, a) {
    var prev = repeatTick && repeatTick.gi === gi ? repeatTick.t : null;
    var t = a.currentTime;
    repeatTick = { gi: gi, t: t };
    var times = getAyahRepeat();
    if (times < 2 || prev == null || previewStopAt != null) return;
    if (t < prev || t - prev > 3) { repeatAyah = null; return; }
    var timings = getRukuTimings(data[gi]);
    var from = recitingAyahAt(timings, prev);
    if (from == null) return;
    var end = timings.trim && typeof timings.trim.end === "number" ? timings.trim.end : null;
    for (var i = 0; i < timings.ayahs.length; i++) {
      if (timings.ayahs[i][1] > prev) { end = timings.ayahs[i][1]; break; }
    }
    // Some trim ends sit at or past the file's end, where "ended" fires before any tick
    // reaches them; a second short of the end is still inside the last ayah.
    if (end != null && isFinite(a.duration)) end = Math.min(end, a.duration - 1);
    if (end == null || t < end) return;
    if (!repeatAyah || repeatAyah.gi !== gi || repeatAyah.n !== from) repeatAyah = { gi: gi, n: from, plays: 1 };
    if (repeatAyah.plays >= times) { repeatAyah = null; return; }
    repeatAyah.plays++;
    a.currentTime = ayahExactStart(timings, from);
    repeatTick.t = a.currentTime;
  }

  /** "<globalIndex>|<ayah>" currently lit, so the DOM is only touched when it changes. */
  var recitingKey = null;

  function clearReciting() {
    var lit = tbody.querySelectorAll(".ayat-item.is-reciting");
    for (var i = 0; i < lit.length; i++) lit[i].classList.remove("is-reciting");
    recitingKey = null;
  }

  /** Follow the recitation down the panel, but only while the reader is looking at it. */
  function keepRecitingInView(el) {
    var panel = el.closest ? el.closest(".ayat-panel") : null;
    if (!panel) return;
    var vh = window.innerHeight || document.documentElement.clientHeight;
    var box = panel.getBoundingClientRect();
    if (box.bottom < 0 || box.top > vh) return;   // panel is off screen: leave the page alone
    var r = el.getBoundingClientRect();
    if (r.top >= 0 && r.bottom <= vh) return;     // already readable
    // The highlight itself honours prefers-reduced-motion in style.css; the scroll that
    // follows it has to agree, or the setting buys nothing.
    var still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
  }

  function syncReciting(globalIndex, t) {
    var n = recitingAyahAt(getRukuTimings(data[globalIndex]), t);
    var key = n == null ? null : globalIndex + "|" + n;
    var panel = n == null ? null : document.getElementById(ayatPanelId(globalIndex));
    var el = panel && panel.querySelector(".ayat-item[data-ayah=\"" + n + "\"]");
    // Not merely "has the ayah changed?". renderTable() rebuilds the panel from scratch on
    // search, para navigation and the recorded-only toggle, and the new rows come back without
    // the class while `recitingKey` still matches -- so the ayah would go dark until the next
    // one began, which in these lectures can be a minute away. Re-apply whenever the element
    // that ought to be lit is not.
    if (key === recitingKey && (el == null || el.classList.contains("is-reciting"))) return;
    clearReciting();
    if (n == null) return;
    // Panel not rendered yet: leave the key unset so the next tick tries again rather than
    // recording a highlight that was never applied.
    if (!el) return;
    recitingKey = key;
    el.classList.add("is-reciting");
    keepRecitingInView(el);
  }

  /** Reveal the ayat of the track that just started, closing the one playback opened before it. */
  function revealAyatForTrack(globalIndex) {
    var row = data[globalIndex];
    var key = row ? ayatKeyFor(row) : null;
    // Close the previous auto-opened panel even when the new track has no ayat text yet.
    if (autoOpenedAyatKey && autoOpenedAyatKey !== key) {
      delete expandedAyat[autoOpenedAyatKey];
      autoOpenedAyatKey = null;
    }
    if (getRukuAyat(row)) {
      expandedAyat[key] = true;
      autoOpenedAyatKey = key;
    }
    syncAyatRows();
  }

  /* ----------------------------------------------------------------- */
  /* Card tools -- memorized, share, download, the quizzes. Each can be  */
  /* pinned to the card as an icon; all of them sit in the card's menu.  */
  /* Which are pinned is this viewer's choice, kept in localStorage.     */
  /* ----------------------------------------------------------------- */
  var ROW_PINS_KEY = "mq-row-pins";
  var ROW_PINS_DEFAULT = []; // a clean card: everything waits in its menu until pinned
  function toolSvg(paths) {
    return '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + "</svg>";
  }
  var QUIZ_TOOLS = [
    { id: "wbw", label: "quiz.wbw", svg: toolSvg('<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>') },
    { id: "build", label: "quiz.build", svg: toolSvg('<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>') }
  ];
  var MORE_SVG = toolSvg('<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>');
  var PIN_SVG = toolSvg('<line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/>');

  function getRowPins() {
    try {
      var pins = JSON.parse(store.get(ROW_PINS_KEY));
      if (Array.isArray(pins)) return pins;
    } catch (e) { /* private window or bad JSON: the default */ }
    return ROW_PINS_DEFAULT.slice();
  }
  function setRowPins(pins) {
    try { store.set(ROW_PINS_KEY, JSON.stringify(pins)); } catch (e) { /* pins last this visit only */ }
  }
  function paintRowPins(scope) {
    var pins = getRowPins();
    scope.querySelectorAll("[data-tool]").forEach(function (el) {
      el.classList.toggle("tool-unpinned", pins.indexOf(el.dataset.tool) < 0);
    });
  }

  /** Fill the card's tools cell: hifz, then share and download (moved from the player), the quizzes and the menu. */
  function buildRowTools(tr, row) {
    var cell = tr.querySelector(".col-tools");
    var hifz = buildHifzControls(row);
    hifz.dataset.tool = "hifz";
    cell.appendChild(hifz);
    var wa = tr.querySelector(".audio-share-wa-btn");
    var dl = tr.querySelector(".audio-offline-btn");
    if (wa) { wa.dataset.tool = "wa"; cell.appendChild(wa); }
    if (dl) { dl.dataset.tool = "dl"; cell.appendChild(dl); }
    QUIZ_TOOLS.forEach(function (g) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "row-quiz-btn";
      b.dataset.tool = g.id;
      b.innerHTML = g.svg;
      b.title = i18n(g.label);
      b.setAttribute("aria-label", b.title);
      b.addEventListener("click", function (e) {
        e.stopPropagation();
        location.href = "quiz.html?para=" + row.para + "&ruku=" + encodeURIComponent(row.rukuInPara) + "&quiz=" + g.id;
      });
      cell.appendChild(b);
    });
    var more = document.createElement("button");
    more.type = "button";
    more.className = "row-more-btn";
    more.innerHTML = MORE_SVG;
    more.title = i18n("tools.more");
    more.setAttribute("aria-label", more.title);
    more.setAttribute("aria-haspopup", "menu");
    more.setAttribute("aria-expanded", "false");
    more.addEventListener("click", function (e) {
      e.stopPropagation();
      openRowMenu(more, cell);
    });
    cell.appendChild(more);
    paintRowPins(cell);
  }

  var rowMenu = null;
  function closeRowMenu() {
    if (!rowMenu) return;
    rowMenu.opener.setAttribute("aria-expanded", "false");
    rowMenu.remove();
    rowMenu = null;
  }

  /** The card's menu: every tool, each with a pin that puts it on (or takes it off) every card. */
  function openRowMenu(btn, cell) {
    var same = rowMenu && rowMenu.opener === btn;
    closeRowMenu();
    if (same) return;
    var menu = document.createElement("div");
    menu.className = "row-menu";
    menu.setAttribute("role", "menu");
    menu.opener = btn;
    cell.querySelectorAll("[data-tool]").forEach(function (tool) {
      var id = tool.dataset.tool;
      if (id === "hifz" && !getHifzEnabled()) return;
      if (id === QUIZ_TOOLS[0].id) {
        var head = document.createElement("div");
        head.className = "row-menu-title";
        head.textContent = i18n("menu.quiz");
        menu.appendChild(head);
      }
      var target = id === "hifz" ? tool.querySelector(".hifz-mark") : tool;
      var line = document.createElement("div");
      line.className = "row-menu-line";
      var act = document.createElement("button");
      act.type = "button";
      act.className = "toolbar-menu-item row-menu-act";
      act.setAttribute("role", "menuitem");
      act.innerHTML = target.innerHTML + "<span>" + escapeHtml(target.title) + "</span>";
      act.addEventListener("click", function () {
        closeRowMenu();
        target.click();
      });
      var pin = document.createElement("button");
      pin.type = "button";
      pin.className = "row-pin-btn";
      pin.innerHTML = PIN_SVG;
      function paintPin() {
        var on = getRowPins().indexOf(id) >= 0;
        pin.setAttribute("aria-pressed", on ? "true" : "false");
        pin.title = i18n(on ? "tools.unpin" : "tools.pin");
        pin.setAttribute("aria-label", pin.title);
      }
      pin.addEventListener("click", function (e) {
        e.stopPropagation();
        var pins = getRowPins(), at = pins.indexOf(id);
        if (at < 0) pins.push(id); else pins.splice(at, 1);
        setRowPins(pins);
        paintRowPins(tbody);
        paintPin();
      });
      paintPin();
      line.appendChild(act);
      line.appendChild(pin);
      menu.appendChild(line);
    });
    document.body.appendChild(menu);
    // Under the button, its end edge on the button's; above it when there is no room below.
    var r = btn.getBoundingClientRect();
    var w = menu.offsetWidth, h = menu.offsetHeight;
    var left = isUrdu() ? r.left : r.right - w;
    menu.style.left = Math.max(8, Math.min(left, window.innerWidth - w - 8)) + "px";
    menu.style.top = (r.bottom + 4 + h > window.innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4) + "px";
    btn.setAttribute("aria-expanded", "true");
    rowMenu = menu;
  }

  var REPORT_FORM = "https://docs.google.com/forms/d/1cjGR7OI9kSGUbu2GFeP6urqqgHWZaL8PuinSB_ZePDY/viewform?usp=pp_url&entry.2035425167=";
  var FLAG_SVG = toolSvg('<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>');

  /** Open the mistake-report form with the ayah already filled in. */
  function openReportForm(btn) {
    var row = data[btn.closest("tr.ayat-row").dataset.ayatFor];
    // In English whatever the app's language: the reports are read by the team, not the reader.
    var where = "Para " + row.para + ", Ruku " + String(rukuDisplay(row)).replace(/^R/, "") + ", " + row.surah + " " +
      getRukuAyat(row).surahNumber + ":" + btn.dataset.ayah;
    window.open(REPORT_FORM + encodeURIComponent(where), "_blank", "noopener");
  }

  document.addEventListener("click", function (e) {
    if (rowMenu && !rowMenu.contains(e.target)) closeRowMenu();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closeRowMenu();
  });
  window.addEventListener("scroll", closeRowMenu, { passive: true });
  window.addEventListener("resize", closeRowMenu);

  function buildRow(item, playbackResume) {
    var row = item.row;
    var globalIndex = item.globalIndex;
    var tr = document.createElement("tr");
    tr.dataset.globalIndex = globalIndex;

    // Three lines: the surah in both scripts with its number, then para and ruku, then ayat.
    var surahLine =
      "<span class=\"card-arabic\" lang=\"ar\" dir=\"rtl\">" + escapeHtml(row.surahArabic) + "</span>" +
      "<span class=\"card-sep\">\u00b7</span>" +
      "<span class=\"card-surah\">" + escapeHtml(row.surah) + "</span>" +
      "<span class=\"card-sep\">\u00b7</span>" +
      "<span class=\"card-num\">" + escapeHtml(String(row.surahNumber)) + "</span>";
    // Two titles, one shown per width: the surah on a wide screen, "Para N · R1–R2" on a phone.
    var rukuTag = escapeHtml(String(rukuDisplay(row)).replace(/-/g, "\u2013"));
    // Starts the onset finder wants heard, so a ruku with work in it can be found from the list.
    var toCheck = timingEditorEnabled() ? flagCount(ayatKeyFor(row)) : 0;
    var checkTag = toCheck
      ? " <span class=\"ruku-check\" title=\"" + i18n(toCheck === 1 ? "timing.toHearOne" : "timing.toHearMany", { n: toCheck }) + "\">\u26A0 " + toCheck + "</span>"
      : "";
    var rukuLine =
      "<span class=\"ruku-title-wide\">" + escapeHtml(surahLabel(row)) + " <span class=\"col-ruku-tag\">" + (isUrdu() ? i18n("card.ruku", { n: rukuTag.replace(/R/g, "") }) : rukuTag) + "</span>" + checkTag + "</span>" +
      "<span class=\"ruku-title-narrow\">" + i18n("card.titleNarrow", { para: row.para, ruku: isUrdu() ? rukuTag.replace(/R/g, "") : rukuTag }) + checkTag + "</span>";
    // Number and name as two spans, so the phone can put the name first: "النبأ · 78".
    var surahArabicCell =
      "<span class=\"surah-num\">" + escapeHtml(String(row.surahNumber)) + "</span>" +
      "<span class=\"surah-ar\" lang=\"ar\">" + escapeHtml(surahArabic(row)) + "</span>";
    var audioSrc = getAudioSrc(row, globalIndex);
    var hasAyat = !!getRukuAyat(row);
    var ayahLabel = "<span class=\"verses-label\">" + i18n("card.ayah") + "</span>";
    var versesCell = hasAyat
      ? "<button type=\"button\" class=\"verses-toggle\" aria-expanded=\"" + (isAyatOpen(row) ? "true" : "false") +
        "\" aria-controls=\"" + ayatPanelId(globalIndex) + "\" title=\"" + i18n("card.showAyatTitle") + "\">" +
        AYAT_BOOK_SVG + ayahLabel + versesHtml(row.verses, AYAT_CHEVRON_SVG) + "</button>"
      : "<span class=\"verses-plain\">" + ayahLabel + versesHtml(row.verses) + "</span>";

    if (hasAyat && isAyatOpen(row)) tr.classList.add("has-ayat-open");

    tr.innerHTML =
      "<td class=\"col-tools\" data-label=\"Tools\"></td>" +
      "<td class=\"col-ruku\" data-label=\"Ruku #\">" + rukuLine + "</td>" +
      "<td class=\"col-surah\" data-label=\"Surah\">" + surahLine + "</td>" +
      "<td class=\"col-verses\" data-label=\"Verses\">" + versesCell + "</td>" +
      "<td class=\"col-surah-arabic\" data-label=\"Arabic\">" + surahArabicCell + "</td>" +
      "<td class=\"col-audio audio-cell\" data-label=\"Audio\"></td>";

    var audioCell = tr.querySelector(".audio-cell");

    // Any row with a source gets a player; an offline copy is not a precondition for one.
    if (audioSrc) {
      var resumeThis = playbackResume && String(playbackResume.globalIndex) === String(globalIndex) ? playbackResume : null;
      buildAudioPlayer(tr, audioCell, row, globalIndex, audioSrc, clearPlayingClass, resumeThis);
    } else {
      showNoRecording(audioCell);
    }
    buildRowTools(tr, row);


    return tr;
  }

  function hasRecording(item) {
    var audioSrc = getAudioSrc(item.row, item.globalIndex);
    return !!audioSrc;
  }

  /** Snapshot active (or paused mid-track) audio before tbody is replaced. */
  function capturePlaybackResumeState() {
    var a = mqPlayback.el;
    var gi = mqPlayback.activeGlobalIndex;
    if (a && gi != null) {
      if (a.paused && a.currentTime < 0.05) return null;
      return {
        globalIndex: String(gi),
        currentTime: a.currentTime,
        wasPlaying: !a.paused,
        playbackRate: a.playbackRate || 1
      };
    }
    return null;
  }

  /** @param {string|undefined} scrollBasePara If set, `tbody` still shows this para (e.g. before a select change). */
  function saveTableViewState(scrollBasePara) {
    var wrap = document.querySelector(".table-wrapper");
    if (!wrap) return null;
    var state = {
      para: scrollBasePara != null ? String(scrollBasePara) : viewKey(),
      scrollTop: wrap.scrollTop
    };
    var rows = tbody.querySelectorAll("tr[data-global-index]");
    if (!rows.length) return state;
    var wrapRect = wrap.getBoundingClientRect();
    for (var i = 0; i < rows.length; i++) {
      var rect = rows[i].getBoundingClientRect();
      if (rect.bottom > wrapRect.top + 1) {
        state.anchorGlobalIndex = rows[i].dataset.globalIndex;
        state.anchorOffset = rect.top - wrapRect.top;
        break;
      }
    }
    return state;
  }

  function restoreTableViewState(state) {
    if (!state) return;
    if (state.para !== viewKey()) return;
    var wrap = document.querySelector(".table-wrapper");
    if (!wrap) return;
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        if (state.anchorGlobalIndex != null) {
          var tr = tbody.querySelector('tr[data-global-index="' + state.anchorGlobalIndex + '"]');
          if (tr) {
            var wrapRect = wrap.getBoundingClientRect();
            var rect = tr.getBoundingClientRect();
            wrap.scrollTop += rect.top - wrapRect.top - state.anchorOffset;
            return;
          }
        }
        var maxScroll = Math.max(0, wrap.scrollHeight - wrap.clientHeight);
        wrap.scrollTop = Math.max(0, Math.min(state.scrollTop, maxScroll));
      });
    });
  }

  function scrollTableToRukuRow(paraNum, rukuLabel, behavior) {
    if (rukuLabel == null || String(rukuLabel).trim() === "") return;
    var items = indexedData[paraNum] || [];
    var foundGi = null;
    for (var i = 0; i < items.length; i++) {
      if (items[i].row.rukuInPara === rukuLabel) {
        foundGi = items[i].globalIndex;
        break;
      }
    }
    if (foundGi == null) return;
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        var tr = tbody.querySelector('tr[data-global-index="' + foundGi + '"]');
        if (!tr) return;
        tr.scrollIntoView({ block: "center", behavior: behavior || "smooth" });
      });
    });
  }

  /** Only paras with a recording are offered. */
  function updateParaSelect() {
    // Cache all options once (iOS Safari doesn't support option.hidden, so we remove/re-add from DOM)
    if (!allParaOptions) {
      allParaOptions = Array.from(paraSelect.options);
    }

    var currentValue = paraSelect.value;

    // Remove all options from select
    while (paraSelect.options.length > 0) paraSelect.remove(0);

    // Re-add only the ones that should be visible
    allParaOptions.forEach(function (opt) {
      var items = indexedData[parseInt(opt.value, 10)] || [];
      if (items.some(hasRecording)) paraSelect.appendChild(opt);
    });

    // When fetch failed or filter removed every option (e.g. on mobile), show all paras so the app is usable
    if (paraSelect.options.length === 0 && allParaOptions.length) {
      allParaOptions.forEach(function (opt) { paraSelect.appendChild(opt); });
    }

    // Restore previous selection if still present, else pick first
    if (paraSelect.querySelector('option[value="' + currentValue + '"]')) {
      paraSelect.value = currentValue;
    } else if (paraSelect.options.length > 0) {
      paraSelect.value = paraSelect.options[0].value;
    }
  }

  /**
   * @param {{ skipViewRestore?: boolean, scrollBasePara?: string }} [options]
   *   skipViewRestore — filters/list changed in a way that invalidates scroll.
   *   scrollBasePara — para the old `tbody` was built for when `para-select` has already changed.
   */
  function renderTable(options) {
    options = options || {};
    var viewState = options.skipViewRestore ? null : saveTableViewState(options.scrollBasePara);
    var snap = capturePlaybackResumeState();
    if (!snap) snap = readPlaybackPersist();
    if (snap) stickyPlaybackResume = snap;
    else stickyPlaybackResume = null;
    // Update para select first so any para jump happens before getFilteredData reads the value
    updateParaSelect();

    // Only rukus with a recording are listed.
    var filtered = getFilteredData().filter(hasRecording);

    var resumeIndex = stickyPlaybackResume ? stickyPlaybackResume.globalIndex : null;
    var willResume = resumeIndex != null && filtered.some(function (item) {
      return String(item.globalIndex) === String(resumeIndex);
    });

    var fragment = document.createDocumentFragment();
    tbody.textContent = "";

    filtered.forEach(function (item, i) {
      var rowResume = stickyPlaybackResume && String(stickyPlaybackResume.globalIndex) === String(item.globalIndex)
        ? stickyPlaybackResume
        : null;
      var tr = buildRow(item, rowResume);
      // Ayat rows sit between track rows, so zebra striping is by class rather than :nth-child.
      tr.classList.add(i % 2 === 0 ? "row-odd" : "row-even");
      fragment.appendChild(tr);
      var ayatTr = buildAyatRow(item);
      if (ayatTr) fragment.appendChild(ayatTr);
    });

    if (filtered.length === 0) {
      var emptyTr = document.createElement("tr");
      emptyTr.innerHTML = "<td colspan=\"7\" class=\"table-empty\">" + i18n("card.emptyPara") + "</td>";
      fragment.appendChild(emptyTr);
    }

    tbody.appendChild(fragment);
    restoreTableViewState(viewState);
    tableRenderedPara = viewKey();
    syncParaFace();
    if (paraInUrl !== null && paraInUrl !== tableRenderedPara) syncParaInUrl(true);
    syncParaStepButtons();
    if (!willResume) {
      var a = mqPlayback.el;
      var gi = mqPlayback.activeGlobalIndex;
      var keepsContext = a && gi != null && (!a.paused || (a.currentTime > 0.05 && isFinite(a.currentTime)));
      if (keepsContext && data[gi]) {
        syncToolbarNowPlaying(data[gi], a.paused ? "paused" : "playing");
        syncToolbarTransport();
        updatePersistentMediaNotification();
      } else {
        syncToolbarNowPlaying(null, "idle");
        syncToolbarTransport();
      }
    } else {
      syncToolbarTransport();
    }
    renderHifzMeter();
  }

  function buildAudioPlayer(tr, audioCell, row, globalIndex, src, clearPlayingFn, playbackResume) {
    function ensureAudioElement() {
      return getMqAudioEl();
    }

    var wrap = document.createElement("div");
    wrap.className = "audio-controls";

    var playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.className = "audio-play-btn";
    playBtn.setAttribute("aria-label", i18n("card.play"));
    playBtn.innerHTML = PLAY_SVG;

    var timeCurrent = document.createElement("span");
    timeCurrent.className = "audio-time audio-time-current";
    timeCurrent.textContent = "0:00";

    var progressWrap = document.createElement("div");
    progressWrap.className = "audio-progress-wrap";
    var progress = document.createElement("input");
    progress.type = "range";
    progress.className = "audio-progress";
    progress.min = 0;
    progress.max = 100;
    progress.value = 0;
    progress.setAttribute("aria-label", i18n("card.seek"));
    progress.style.pointerEvents = "none";

    var progressOverlay = document.createElement("div");
    progressOverlay.className = "audio-progress-overlay";

    var hoverTime = document.createElement("span");
    hoverTime.className = "audio-hover-time";
    hoverTime.setAttribute("aria-hidden", "true");

    var timeDuration = document.createElement("span");
    timeDuration.className = "audio-time audio-time-duration";
    timeDuration.textContent = "0:00";

    var speeds = SPEEDS;
    var defaultSpeed = getDefaultSpeed();
    var currentSpeedIndex = speeds.indexOf(defaultSpeed);
    if (currentSpeedIndex === -1) currentSpeedIndex = 1;

    var speedBtn = document.createElement("button");
    speedBtn.type = "button";
    speedBtn.className = "audio-speed-btn";
    speedBtn.textContent = speeds[currentSpeedIndex] + "x";
    speedBtn.setAttribute("aria-label", i18n("card.speed"));

    speedBtn.addEventListener("click", function () {
      currentSpeedIndex = (currentSpeedIndex + 1) % speeds.length;
      var speed = speeds[currentSpeedIndex];
      speedBtn.textContent = speed + "x";
      if (mqPlayback.activeGlobalIndex === globalIndex && mqPlayback.el) {
        mqPlayback.el.playbackRate = speed;
      }
    });

    var seekBackBtn = document.createElement("button");
    seekBackBtn.type = "button";
    seekBackBtn.className = "audio-seek-btn audio-seek-back-btn";
    seekBackBtn.innerHTML = SEEK_BACK_SVG;
    seekBackBtn.setAttribute("aria-label", i18n("card.back5"));

    seekBackBtn.addEventListener("click", function () {
      prepareMqTrack(globalIndex, row, src).then(function () {
        var a = mqPlayback.el;
        if (a) a.currentTime = Math.max(0, a.currentTime - 5);
      });
    });

    var seekFwdBtn = document.createElement("button");
    seekFwdBtn.type = "button";
    seekFwdBtn.className = "audio-seek-btn audio-seek-fwd-btn";
    seekFwdBtn.innerHTML = SEEK_FWD_SVG;
    seekFwdBtn.setAttribute("aria-label", i18n("card.fwd5"));

    seekFwdBtn.addEventListener("click", function () {
      prepareMqTrack(globalIndex, row, src).then(function () {
        var a = mqPlayback.el;
        if (a) a.currentTime = Math.min(a.duration || a.currentTime, a.currentTime + 5);
      });
    });

    // The card puts play, share and download on the header line and keeps `wrap` for the
    // transport, which only the playing row shows. They are siblings in the cell so the
    // row's grid can place each one; see "Ruku card" in style.css.
    audioCell.appendChild(playBtn);
    wrap.appendChild(seekBackBtn);
    wrap.appendChild(seekFwdBtn);
    wrap.appendChild(timeCurrent);
    progressWrap.appendChild(progress);
    progressWrap.appendChild(progressOverlay);
    progressWrap.appendChild(hoverTime);
    wrap.appendChild(progressWrap);
    wrap.appendChild(timeDuration);
    wrap.appendChild(speedBtn);

    playBtn.addEventListener("click", function () {
      previewStopAt = null;
      var a = ensureAudioElement();
      if (mqPlayback.activeGlobalIndex === globalIndex && a && !a.paused) {
        a.pause();
        return;
      }
      prepareMqTrack(globalIndex, row, src).then(function () {
        var mqA = mqPlayback.el;
        mqA.playbackRate = speeds[currentSpeedIndex];
        mqA.loop = false;
        mqA.play();
      });
    });

    function getClientX(e) {
      if (e.touches && e.touches.length) return e.touches[0].clientX;
      if (e.changedTouches && e.changedTouches.length) return e.changedTouches[0].clientX;
      return e.clientX;
    }
    function pctFromEvent(e) {
      var rect = progressOverlay.getBoundingClientRect();
      var x = getClientX(e);
      return Math.max(0, Math.min(100, ((x - rect.left) / rect.width) * 100));
    }
    function seekToPct(pct) {
      progress.value = pct;
      progress.style.setProperty("--progress", pct + "%");
      prepareMqTrack(globalIndex, row, src).then(function () {
        var a = mqPlayback.el;
        if (a && a.duration && isFinite(a.duration)) {
          a.currentTime = (pct / 100) * a.duration;
        }
      });
    }

    var seeking = false;
    progressOverlay.addEventListener("mousemove", function (e) {
      var pct = pctFromEvent(e);
      var a = mqPlayback.el;
      if (mqPlayback.activeGlobalIndex === globalIndex && a && a.duration && isFinite(a.duration)) {
        var sec = (pct / 100) * a.duration;
        hoverTime.textContent = formatTime(sec) + " / " + formatTime(a.duration);
        hoverTime.style.left = pct + "%";
        hoverTime.classList.add("is-visible");
        if (seeking) seekToPct(pct);
      }
    });
    progressOverlay.addEventListener("mouseleave", function () {
      hoverTime.classList.remove("is-visible");
      seeking = false;
    });
    progressOverlay.addEventListener("mousedown", function (e) {
      e.preventDefault();
      seeking = true;
      seekToPct(pctFromEvent(e));
      window.addEventListener("mouseup", stopSeeking, { once: true });
    });
    progressOverlay.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      seekToPct(pctFromEvent(e));
    });
    function stopSeeking() {
      seeking = false;
    }

    /* Touch support for progress bar (mobile) —
       Wait for horizontal movement before seeking so vertical scrolls aren't hijacked. */
    var touchStartX = null;
    var touchStartY = null;
    var touchLocked = false; // true once we decide seek vs scroll
    progressOverlay.addEventListener("touchstart", function (e) {
      touchStartX = getClientX(e);
      touchStartY = e.touches[0].clientY;
      touchLocked = false;
      seeking = false;
    }, { passive: true });
    progressOverlay.addEventListener("touchmove", function (e) {
      if (touchStartX === null) return;
      if (!touchLocked) {
        var dx = Math.abs(getClientX(e) - touchStartX);
        var dy = Math.abs(e.touches[0].clientY - touchStartY);
        if (dy > 8 && dy > dx) {
          // vertical scroll — bail out entirely
          touchStartX = null;
          return;
        }
        if (dx > 8) {
          touchLocked = true;
          seeking = true;
        } else {
          return; // not enough movement yet
        }
      }
      if (seeking && e.cancelable) e.preventDefault();
      var pct = pctFromEvent(e);
      seekToPct(pct);
      var a = mqPlayback.el;
      if (mqPlayback.activeGlobalIndex === globalIndex && a && a.duration && isFinite(a.duration)) {
        var sec = (pct / 100) * a.duration;
        hoverTime.textContent = formatTime(sec) + " / " + formatTime(a.duration);
        hoverTime.style.left = pct + "%";
        hoverTime.classList.add("is-visible");
      }
    }, { passive: false });
    progressOverlay.addEventListener("touchend", function (e) {
      // If locked to seek but barely moved, treat as a tap-to-seek
      if (touchStartX !== null && !touchLocked) {
        var dx = Math.abs(getClientX(e) - touchStartX);
        if (dx < 8) {
          seekToPct(pctFromEvent(e));
        }
      }
      seeking = false;
      touchStartX = null;
      touchLocked = false;
      hoverTime.classList.remove("is-visible");
    });
    progressOverlay.addEventListener("touchcancel", function () {
      seeking = false;
      touchStartX = null;
      touchLocked = false;
      hoverTime.classList.remove("is-visible");
    });

    var offlineBtn = buildOfflineBtn(src);
    audioCell.appendChild(buildWhatsAppShareBtn(row, src));
    audioCell.appendChild(offlineBtn);

    audioCell.appendChild(wrap);

    if (playbackResume) {
      (function () {
        var snap = playbackResume;
        var pr = snap.playbackRate || 1;
        var si = speeds.indexOf(pr);
        if (si === -1) {
          si = 0;
          var best = Infinity;
          for (var j = 0; j < speeds.length; j++) {
            var d = Math.abs(speeds[j] - pr);
            if (d < best) {
              best = d;
              si = j;
            }
          }
        }
        currentSpeedIndex = si;
        speedBtn.textContent = speeds[currentSpeedIndex] + "x";
        prepareMqTrack(globalIndex, row, src, { skipStoredPosition: true }).then(function () {
          var a = mqPlayback.el;
          a.playbackRate = speeds[currentSpeedIndex];
          var dur = a.duration && isFinite(a.duration) ? a.duration : 0;
          var t = snap.currentTime;
          if (dur > 0) t = Math.min(Math.max(0, t), Math.max(0, dur - 0.05));
          else t = Math.max(0, t);
          a.currentTime = t;
          savePositionForIndex(globalIndex, t, dur);
          if (dur > 0) {
            var pct = (t / dur) * 100;
            progress.value = pct;
            progress.style.setProperty("--progress", pct + "%");
            timeCurrent.textContent = formatTime(t);
            timeDuration.textContent = formatTime(dur);
            var toolbarFill = document.getElementById("toolbar-progress-fill");
            if (toolbarFill) toolbarFill.style.width = pct + "%";
          } else {
            timeCurrent.textContent = formatTime(t);
          }
          if (snap.wasPlaying) {
            a.play().catch(function () { /* autoplay policy */ });
            playBtn.innerHTML = PAUSE_SVG;
            playBtn.setAttribute("aria-label", i18n("card.pause"));
            tr.classList.remove("audio-paused");
            tr.classList.add("playing");
            currentPlayingAudio = a;
            setNowPlayingMetadata(row, a);
            syncToolbarNowPlaying(row, "playing");
            setMediaPlaybackState("playing");
          } else {
            playBtn.innerHTML = PLAY_SVG;
            playBtn.setAttribute("aria-label", i18n("card.play"));
            tr.classList.add("playing", "audio-paused");
            currentPlayingAudio = a;
            revealAyatForTrack(globalIndex);
            setNowPlayingMetadata(row, a);
            syncToolbarNowPlaying(row, "paused");
            setMediaPlaybackState("paused");
            if (dur > 0 && "mediaSession" in navigator && navigator.mediaSession.setPositionState) {
              try {
                navigator.mediaSession.setPositionState({
                  duration: dur,
                  playbackRate: a.playbackRate || 1,
                  position: t
                });
              } catch (e) { /* ignore */ }
            }
            startPausedMediaSessionKeepalive();
          }
          stickyPlaybackResume = null;
          syncToolbarTransport();
        });
      })();
    }
  }

  var AUDIO_CACHE = "mq-audio-v2"; // must match sw.js
  var DOWNLOAD_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"><path fill="currentColor" d="m12 16l-5-5l1.4-1.45l2.6 2.6V4h2v8.15l2.6-2.6L17 11zm-6 4q-.825 0-1.412-.587T4 18v-3h2v3h12v-3h2v3q0 .825-.587 1.413T18 20z"/></svg>';
  var WHATSAPP_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12.04 2.005c-5.52 0-10 4.48-10 10.002 0 1.76.46 3.47 1.34 4.98L2.05 22l5.08-1.34c1.46.8 3.12 1.23 4.91 1.23 5.52 0 10-4.48 10-10.002 0-2.67-1.04-5.18-2.93-7.07a9.95 9.95 0 0 0-7.07-2.893zm.03 17.92c-1.5 0-2.97-.4-4.25-1.15l-.3-.18-3.18.84.85-3.11-.2-.31a7.764 7.764 0 0 1-1.2-4.12c0-4.28 3.47-7.75 7.75-7.75 2.07 0 4.02.81 5.48 2.28a7.684 7.684 0 0 1 2.25 5.47c-.01 4.28-3.48 7.76-7.75 7.76zm4.26-4.51c-.24-.12-1.43-.7-1.66-.78-.22-.08-.39-.12-.56.12-.17.24-.64.78-.79.94-.15.16-.3.18-.54.06-.24-.12-1.02-.37-1.95-1.2-.72-.64-1.2-1.43-1.34-1.67-.15-.24-.02-.37.11-.49.12-.12.24-.27.37-.4.12-.14.16-.24.24-.4.08-.16.04-.31-.02-.43-.06-.12-.53-1.26-.73-1.73-.19-.46-.39-.39-.53-.41h-.45c-.15 0-.4.06-.61.3-.21.24-.81.79-.81 1.92s.83 2.23.94 2.39c.12.16 1.62 2.48 3.93 3.48.55.23.98.37 1.31.47.55.18 1.05.16 1.44.09.44-.07 1.42-.58 1.62-1.14.21-.56.21-1.03.15-1.13-.06-.1-.22-.16-.46-.28z"/></svg>';
  var AYAT_BOOK_SVG = '<svg class="verses-toggle-icon" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M21 5c-1.11-.35-2.33-.5-3.5-.5-1.95 0-4.05.4-5.5 1.5-1.45-1.1-3.55-1.5-5.5-1.5S2.45 4.9 1 6v14.65c0 .25.25.5.5.5.1 0 .15-.05.25-.05C3.1 20.45 5.05 20 6.5 20c1.95 0 4.05.4 5.5 1.5 1.35-.85 3.8-1.5 5.5-1.5 1.65 0 3.35.3 4.75 1.05.1.05.15.05.25.05.25 0 .5-.25.5-.5V6c-.6-.45-1.25-.75-2-1zm0 13.5c-1.1-.35-2.3-.5-3.5-.5-1.7 0-4.15.65-5.5 1.5V8c1.35-.85 3.8-1.5 5.5-1.5 1.2 0 2.4.15 3.5.5v11.5z"/></svg>';
  var AYAT_CHEVRON_SVG = '<svg class="verses-toggle-chevron" xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';
  var GLOSS_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/></svg>';
  var PLAY_SVG  = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"><path fill="currentColor" d="M8 5.14v14l11-7z"/></svg>';
  var SPEAKER_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 9v6h4l5 5V4L7 9zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02M14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77"/></svg>';
  var PAUSE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"><path fill="currentColor" d="M14 19V5h4v14zm-8 0V5h4v14z"/></svg>';
  var SEEK_BACK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 2v6h6"/><path d="M2.5 8A10 10 0 1 1 4.4 17.5"/><text x="12" y="16" text-anchor="middle" font-size="10" font-weight="700" fill="currentColor" stroke="none" font-family="system-ui,sans-serif">-5</text></svg>';
  var SEEK_FWD_SVG  = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 2v6h-6"/><path d="M21.5 8A10 10 0 1 0 19.6 17.5"/><text x="12" y="16" text-anchor="middle" font-size="10" font-weight="700" fill="currentColor" stroke="none" font-family="system-ui,sans-serif">+5</text></svg>';

  function resolveUrl(url) {
    var a = document.createElement("a");
    a.href = url;
    return a.href;
  }

  /** Same folder as the main app; base URL for player.html deep links. */
  function getPlayerPageUrl() {
    var u = new URL("player.html", window.location.href);
    u.hash = "";
    return u.href.replace(/#$/, "");
  }

  /**
   * Stable share link: player.html?para=&ruku= — maps directly to the ruku row
   * (and its audioUrl). No tokens, so links never expire across data rebuilds.
   */
  function buildPlayerDeepLink(paraNum, row) {
    var u = new URL(getPlayerPageUrl());
    u.searchParams.set("para", String(paraNum));
    u.searchParams.set("ruku", row.rukuInPara);
    return u.href.replace(/#$/, "");
  }

  /** "P1: R1 — Al-Fatihah (1–7)"; in Urdu the Arabic surah name and the bare ruku number. */
  function shareRukuTitle(paraNum, row) {
    return i18n("share.rukuTitle", { para: paraNum, ruku: rukuLabel(row), surah: surahLabel(row), verses: row.verses });
  }

  /** The ruku as a label: "R1" in English, "1" in Urdu (where "رکوع" says the rest). */
  function rukuLabel(row) {
    var r = String(rukuDisplay(row));
    return isUrdu() ? r.replace(/R/g, "") : r;
  }

  /** One ruku block: title line + stable ?para=&ruku= player URL. */
  function formatBulkRukuLinkBlock(paraNum, row) {
    var title = shareRukuTitle(paraNum, row);
    return title + "\n" + buildPlayerDeepLink(paraNum, row);
  }

  /** Rows in this Para that have audio, for file+caption share (one ruku per share action). */
  function getParaRukuFileShareItems(paraNum) {
    var items = indexedData[paraNum] || [];
    var list = [];
    items.forEach(function (item) {
      var row = item.row;
      var src = getAudioSrc(row, item.globalIndex);
      if (!src) return;
      var title = shareRukuTitle(row.para, row);
      var caption = title + "\n" + buildPlayerDeepLink(row.para, row);
      list.push({ row: row, src: src, caption: caption });
    });
    return list;
  }

  function isAudioCached(url) {
    var abs = resolveUrl(url);
    return caches.open(AUDIO_CACHE).then(function (cache) {
      return cache.match(abs).then(function (resp) { return !!resp; });
    }).catch(function () { return false; });
  }

  /** Smallest plausible recording; anything shorter is a truncated or error-page cache write. */
  var MIN_CACHED_AUDIO_BYTES = 1024;

  function getCachedAudioBlob(url) {
    var abs = resolveUrl(url);
    return caches.open(AUDIO_CACHE).then(function (cache) {
      return cache.match(abs).then(function (resp) {
        // A partial (206) or error response cached here would fail to decode forever,
        // leaving the row stuck on "Path Not found". Drop it and fall back to the network.
        if (!resp || resp.status !== 200) {
          return (resp ? cache.delete(abs) : Promise.resolve()).then(function () { return null; });
        }
        return resp.blob().then(function (blob) {
          if (!blob || blob.size < MIN_CACHED_AUDIO_BYTES) {
            return cache.delete(abs).then(function () { return null; });
          }
          return URL.createObjectURL(blob);
        });
      });
    }).catch(function () { return null; });
  }

  function evictCachedAudio(url) {
    if (!url) return Promise.resolve(false);
    var abs = resolveUrl(url);
    return caches.open(AUDIO_CACHE).then(function (cache) {
      return cache.delete(abs);
    }).catch(function () { return false; });
  }

  /**
   * Saves one recording for offline. A saved copy is kept unless `fresh`, which fetches past
   * both caches (the service worker reads cache:"reload") and overwrites it only on success.
   */
  function cacheAudioFile(url, fresh) {
    var abs = resolveUrl(url);
    return caches.open(AUDIO_CACHE).then(function (cache) {
      return (fresh ? Promise.resolve(null) : cache.match(abs)).then(function (existing) {
        if (existing) return; // already cached, skip download
        return fetch(abs, fresh ? { cache: "reload" } : undefined).then(function (resp) {
          if (!resp.ok) throw new Error("HTTP " + resp.status);
          return cache.put(abs, resp);
        });
      });
    });
  }

  /** cacheAudioFile, falling back to the other extensions. A full disk fails at once. */
  function saveAudioForOffline(src, fresh) {
    return MqDownload.saveWithFallback([src].concat(getAudioUrlAlternates(src)), function (url) {
      return cacheAudioFile(url, fresh);
    });
  }

  /** Load raw audio bytes for sharing (offline cache first, then network). */
  function fetchAudioBlobForShare(src) {
    if (!src || typeof src !== "string") return Promise.resolve(null);

    function getBlob(url) {
      return fetch(url).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.blob();
      });
    }

    if (src.indexOf("blob:") === 0) {
      return getBlob(src).catch(function () { return null; });
    }

    var urls = [src].concat(getAudioUrlAlternates(src)).map(resolveUrl);

    function tryIndex(i) {
      if (i >= urls.length) return Promise.resolve(null);
      var abs = urls[i];
      return caches.open(AUDIO_CACHE)
        .then(function (cache) { return cache.match(abs); })
        .then(function (resp) {
          if (resp) return resp.blob();
          return getBlob(abs);
        })
        .then(function (blob) {
          if (blob && blob.size) return blob;
          return tryIndex(i + 1);
        })
        .catch(function () { return tryIndex(i + 1); });
    }

    return tryIndex(0);
  }

  function recordingShareFilename(row, src) {
    var m = typeof src === "string" ? src.match(/\.(opus|ogg|wav)$/i) : null;
    var ext = m ? "." + m[1].toLowerCase() : ".ogg";
    return row.para + "__" + row.rukuInPara + "__" + row.surah + ext;
  }

  function audioMimeForShare(src) {
    var lower = (src || "").toLowerCase();
    if (lower.indexOf(".wav") >= 0) return "audio/wav";
    if (lower.indexOf(".opus") >= 0) return "audio/opus";
    return "audio/ogg";
  }

  function legacyCopyText(text) {
    var textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-1000px";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();

    var copied = false;
    try {
      copied = document.execCommand("copy");
    } catch (err) {
      copied = false;
    }

    document.body.removeChild(textarea);
    return copied;
  }

  function copyShareCaption(text) {
    if (!text) return Promise.resolve(false);

    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function" && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () {
        return true;
      }).catch(function () {
        return legacyCopyText(text);
      });
    }

    return Promise.resolve(legacyCopyText(text));
  }

  function markSaved(btn) {
    btn.classList.remove("is-saving");
    btn.classList.add("is-saved");
    btn.innerHTML = DOWNLOAD_SVG;
    btn.title = i18n("download.savedTitle");
    btn.setAttribute("aria-label", i18n("download.savedTitle"));
  }

  function markUnsaved(btn) {
    btn.classList.remove("is-saving", "is-saved");
    btn.innerHTML = DOWNLOAD_SVG;
    btn.title = i18n("download.saveTitle");
    btn.setAttribute("aria-label", i18n("download.saveAria"));
  }

  function buildOfflineBtn(src) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "audio-offline-btn";
    btn.innerHTML = DOWNLOAD_SVG;
    btn.setAttribute("aria-label", i18n("download.saveAria"));
    btn.title = i18n("download.saveTitle");

    isAudioCached(src).then(function (cached) {
      if (cached) markSaved(btn);
    });

    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      if (btn.classList.contains("is-saving")) return;

      if (!navigator.onLine) {
        if (btn.classList.contains("is-saved")) return;
        alert(i18n("download.noInternet"));
        return;
      }

      var wasSaved = btn.classList.contains("is-saved");
      if (wasSaved && !confirm(i18n("download.redownloadConfirm"))) return;

      btn.classList.add("is-saving");
      btn.title = i18n("download.saving");

      saveAudioForOffline(src, wasSaved).then(function () {
        markSaved(btn);
      }, function (err) {
        // A failed refresh never touched the saved copy.
        if (wasSaved) markSaved(btn); else markUnsaved(btn);
        alert(i18n(MqDownload.isQuotaError(err) ? "download.storageFull" : "download.failed"));
      });
    });

    return btn;
  }

  /**
   * Share one recording via Web Share API (audio file + text) or download fallback.
   * @returns {Promise<void>}
   */
  function shareAudioFileWithCaption(src, row, caption) {
    function tryDownloadFileFallback(blob) {
      var mime = blob.type && blob.type.indexOf("audio/") === 0 ? blob.type : audioMimeForShare(src);
      var name = recordingShareFilename(row, src);
      var objectUrl = URL.createObjectURL(new Blob([blob], { type: mime }));
      var a = document.createElement("a");
      a.href = objectUrl;
      a.download = name;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(objectUrl); }, 60000);
    }

    var captionCopied = false;

    return copyShareCaption(caption)
      .then(function (copied) {
        captionCopied = !!copied;
        return fetchAudioBlobForShare(src);
      })
      .then(function (blob) {
        if (!blob || !blob.size) {
          alert(i18n("share.loadFailed"));
          return;
        }

        var mime = blob.type && blob.type.indexOf("audio/") === 0 ? blob.type : audioMimeForShare(src);
        var file = new File([blob], recordingShareFilename(row, src), { type: mime });

        var canFileShare =
          typeof navigator.share === "function" &&
          typeof navigator.canShare === "function" &&
          navigator.canShare({ files: [file] });

        if (canFileShare) {
          return navigator
            .share({
              text: caption,
              files: [file]
            })
            .then(function () {
              if (captionCopied) {
                alert(i18n("share.sharedPasteCaption"));
              }
            })
            .catch(function (err) {
              if (err && err.name === "AbortError") return;
              tryDownloadFileFallback(blob);
              alert(i18n(captionCopied ? "share.noSheetDownloadedCaption" : "share.noSheetDownloaded"));
            });
        }

        tryDownloadFileFallback(blob);
        alert(i18n(captionCopied ? "share.downloadedCaption" : "share.downloaded"));
      })
      .catch(function () {
        alert(i18n(captionCopied ? "share.fileFailedCaption" : "share.fileFailed"));
      });
  }

  /** Combined caption for sharing every ruku in a Para in one share sheet. */
  function buildParaBatchShareCaption(paraNum, items) {
    var lines = [
      i18n("share.batchHeader", { para: paraNum, n: items.length }),
      ""
    ];
    items.forEach(function (it) {
      lines.push(shareRukuTitle(it.row.para, it.row));
    });
    return lines.join("\n");
  }

  /**
   * Share all Para recordings in one native share (multiple files + caption) when supported.
   * @returns {Promise<void>}
   */
  function shareAllParaRecordingsAsFiles(items, paraNum) {
    if (!items || !items.length) return Promise.resolve();

    var caption = buildParaBatchShareCaption(paraNum, items);

    return Promise.all(
      items.map(function (it) {
        return fetchAudioBlobForShare(it.src).then(function (blob) {
          if (!blob || !blob.size) {
            throw new Error(i18n("share.loadRukuFailed", { ruku: rukuLabel(it.row) }));
          }
          var mime =
            blob.type && blob.type.indexOf("audio/") === 0 ? blob.type : audioMimeForShare(it.src);
          return new File([blob], recordingShareFilename(it.row, it.src), { type: mime });
        });
      })
    )
      .then(function (files) {
        var canMulti =
          typeof navigator.share === "function" &&
          typeof navigator.canShare === "function" &&
          navigator.canShare({ files: files });

        if (!canMulti) {
          alert(i18n("share.noMulti"));
          return;
        }

        var captionCopied = false;
        return copyShareCaption(caption)
          .then(function (copied) {
            captionCopied = !!copied;
            return navigator.share({ text: caption, files: files });
          })
          .then(function () {
            if (captionCopied) {
              alert(i18n("share.sharedFiles", { n: files.length }));
            }
          })
          .catch(function (err) {
            if (err && err.name === "AbortError") return;
            alert(i18n("share.allFailed"));
          });
      })
      .catch(function (e) {
        console.error("Share all recordings:", e);
        alert(i18n("share.loadAllFailed"));
      });
  }

  function buildWhatsAppShareBtn(row, src) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "audio-share-wa-btn";
    btn.innerHTML = WHATSAPP_SVG;
    btn.setAttribute("aria-label", i18n("share.waFile"));
    btn.title = i18n("share.waFile");

    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      if (btn.disabled) return;

      btn.disabled = true;
      var caption = shareRukuTitle(row.para, row);
      shareAudioFileWithCaption(src, row, caption).finally(function () {
        btn.disabled = false;
      });
    });

    return btn;
  }

  function formatTime(seconds) {
    if (!isFinite(seconds) || isNaN(seconds)) return "0:00";
    var m = Math.floor(seconds / 60);
    var s = Math.floor(seconds % 60);
    return m + ":" + (s < 10 ? "0" : "") + s;
  }

  function escapeHtml(text) {
    escapeNode.textContent = text;
    return escapeNode.innerHTML;
  }

  /* ----------------------------------------------------------------- */
  /* Docked mini-player -- while a track is loaded and the card that owns  */
  /* it is out of view, the now-playing strip pins to the bottom of the   */
  /* viewport so playback stays controllable. While the card itself is on */
  /* screen the strip stays hidden: the card already shows everything the */
  /* strip would. Same element, same ids throughout, so every sync path   */
  /* keeps working.                                                       */
  /* ----------------------------------------------------------------- */
  var toolbarBottom = document.querySelector(".toolbar-bottom");
  /** The active track's card, as far as the observer is concerned. */
  var dockedRow = null;
  var dockedRowOffscreen = false;
  var dockObserver = typeof IntersectionObserver === "function"
    ? new IntersectionObserver(function (entries) {
        var entry = entries[entries.length - 1];
        if (entry.target !== dockedRow) return;
        dockedRowOffscreen = entry.intersectionRatio < 0.5;
        applyToolbarDock();
      }, { threshold: [0, 0.5, 1] })
    : null;

  function toolbarHasTrack() {
    var shell = document.getElementById("toolbar-now-playing");
    return !!shell && (shell.classList.contains("is-playing") || shell.classList.contains("is-paused"));
  }

  function applyToolbarDock() {
    if (!toolbarBottom) return;
    // No card to watch (the track belongs to another para): the bar is the only control left.
    var wantDocked = toolbarHasTrack() && (!dockedRow || dockedRowOffscreen);
    if (wantDocked === toolbarBottom.classList.contains("is-docked")) return;
    toolbarBottom.classList.toggle("is-docked", wantDocked);
    document.body.classList.toggle("has-docked-player", wantDocked);
  }

  /** Point the observer at the active track's card (rows are rebuilt on every render). */
  function syncToolbarDock() {
    var row = toolbarHasTrack() ? tbody.querySelector("tr.playing") : null;
    if (row !== dockedRow) {
      if (dockObserver) {
        if (dockedRow) dockObserver.unobserve(dockedRow);
        if (row) dockObserver.observe(row);
      }
      dockedRow = row;
      if (row) {
        var r = row.getBoundingClientRect();
        var visible = Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0);
        dockedRowOffscreen = visible < r.height * 0.5;
      } else {
        dockedRowOffscreen = true;
      }
    }
    applyToolbarDock();
  }

  /** Toolbar strip: shows which ruku is active (playing or paused). */
  function syncToolbarNowPlaying(row, state) {
    state = state || "idle";
    var shell = document.getElementById("toolbar-now-playing");
    var badge = document.getElementById("toolbar-now-playing-badge");
    var titleEl = document.getElementById("toolbar-now-playing-title");
    var metaEl = document.getElementById("toolbar-now-playing-meta");
    var gotoBtn = document.getElementById("goto-playing-btn");
    if (!titleEl || !metaEl || !gotoBtn) return;

    if (state === "idle" || !row) {
      clearPlaybackPersist();
      closePersistentMediaNotification();
      if (badge) {
        badge.hidden = true;
        badge.textContent = "";
        badge.className = "toolbar-now-playing-badge";
      }
      titleEl.textContent = i18n("dock.idleTitle");
      metaEl.textContent = i18n("dock.idleMeta");
      var toolbarFill = document.getElementById("toolbar-progress-fill");
      if (toolbarFill) toolbarFill.style.width = "0%";
      gotoBtn.disabled = true;
      if (shell) shell.classList.remove("is-playing", "is-paused");
      syncToolbarTransport();
      syncToolbarDock();
      return;
    }

    titleEl.textContent = i18n("dock.title", { para: row.para, ruku: rukuLabel(row) });
    metaEl.textContent = parseInt(paraSelect.value, 10) !== row.para
      ? i18n("dock.metaOtherPara", { surah: surahLabel(row), verses: versesText(row.verses), para: row.para })
      : i18n("dock.meta", { surah: surahLabel(row), verses: versesText(row.verses) });
    gotoBtn.disabled = false;

    if (badge) {
      badge.hidden = true;
    }
    if (shell) {
      shell.classList.toggle("is-playing", state === "playing");
      shell.classList.toggle("is-paused", state === "paused");
    }
    syncToolbarTransport();
    syncToolbarDock();
  }

  function getRowControlsByGlobalIndex(gi) {
    var tr = tbody.querySelector('tr[data-global-index="' + gi + '"]');
    if (!tr) return null;
    var playBtn = tr.querySelector(".audio-play-btn");
    var progress = tr.querySelector(".audio-progress");
    var timeCurrent = tr.querySelector(".audio-time-current");
    var timeDuration = tr.querySelector(".audio-time-duration");
    if (!playBtn || !progress) return null;
    return { tr: tr, playBtn: playBtn, progress: progress, timeCurrent: timeCurrent, timeDuration: timeDuration };
  }

  function triggerPlayNextForGlobalIndex(gi) {
    var playBtns = Array.from(tbody.querySelectorAll(".audio-play-btn"));
    var tr = tbody.querySelector('tr[data-global-index="' + gi + '"]');
    if (!tr) return false;
    var btn = tr.querySelector(".audio-play-btn");
    if (!btn) return false;
    var idx = playBtns.indexOf(btn);
    if (idx === -1 || idx + 1 >= playBtns.length) return false;
    var nextBtn = playBtns[idx + 1];
    var ntr = nextBtn.closest("tr");
    if (!ntr) return false;
    var nextGi = ntr.getAttribute("data-global-index");
    var nextRow = data[nextGi];
    if (!nextRow) {
      nextBtn.click();
      if (ntr) ntr.scrollIntoView({ behavior: "smooth", block: "center" });
      return true;
    }
    var nextSrc = getAudioSrc(nextRow, nextGi);
    if (!nextSrc) {
      nextBtn.click();
      if (ntr) ntr.scrollIntoView({ behavior: "smooth", block: "center" });
      return true;
    }
    prepareMqTrack(nextGi, nextRow, nextSrc).then(function () {
      var mqA = mqPlayback.el;
      mqA.loop = false;
      mqA.play();
    });
    if (ntr) ntr.scrollIntoView({ behavior: "smooth", block: "center" });
    return true;
  }

  /** Toggle the spinner on the active track's play button (and toolbar) while it buffers. */
  function setTrackLoading(isLoading) {
    var gi = mqPlayback.activeGlobalIndex;
    var els = gi != null ? getRowControlsByGlobalIndex(gi) : null;
    if (els && els.playBtn) {
      els.playBtn.classList.toggle("is-loading", isLoading);
      els.playBtn.setAttribute("aria-busy", isLoading ? "true" : "false");
    }
    var toolbarBtn = document.getElementById("toolbar-play-pause-btn");
    if (toolbarBtn) toolbarBtn.classList.toggle("is-loading", isLoading);
  }

  // Browsers without the Wake Lock API (iOS <= 16.3, Chrome/Firefox Android < 84/126)
  // keep the screen on while a video plays, so a tiny silent looping clip stands in
  // for the real lock there.
  var NOSLEEP_MP4_SRC = "data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMrbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAB9AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAlZ0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAB9AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAQAAAAEAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAfQAAAAAAABAAAAAAHObWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAgABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABeW1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAATlzdGJsAAAAuXN0c2QAAAAAAAAAAQAAAKlhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAQABABIAAAASAAAAAAAAAABFExhdmM2My4xLjEwMSBsaWJ4MjY0AAAAAAAAAAAAAAAAGP//AAAAL2F2Y0MBQsAN/+EAF2dCwA3afnnwEQAAAwABAAADAAIPFCqgAQAFaM4PLIAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAAKPAAAAAAAAAAYc3R0cwAAAAAAAAABAAAAAgAAQAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxzdHNjAAAAAAAAAAEAAAABAAAAAgAAAAEAAAAcc3RzegAAAAAAAAAAAAAAAgAAAoYAAAAJAAAAFHN0Y28AAAAAAAAAAQAAA1sAAABhdWR0YQAAAFltZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAACxpbHN0AAAAJKl0b28AAAAcZGF0YQAAAAEAAAAATGF2ZjYzLjEuMTAxAAAACGZyZWUAAAKXbWRhdAAAAnAGBf//bNxF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjUgcjMyMjIgYjM1NjA1YSAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjUgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0wIHJlZj0xIGRlYmxvY2s9MTowOjAgYW5hbHlzZT0weDE6MHgxMTEgbWU9aGV4IHN1Ym1lPTcgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MCBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTEgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9LTIgdGhyZWFkcz0xIGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBjb25zdHJhaW5lZF9pbnRyYT0wIGJmcmFtZXM9MCB3ZWlnaHRwPTAga2V5aW50PTI1MCBrZXlpbnRfbWluPTEgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0wIHJjX2xvb2thaGVhZD00MCByYz1jcmYgbWJ0cmVlPTEgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAAOZYiEBb///w9FAAFPf4AAAAAFQZogFfU=";
  var NOSLEEP_WEBM_SRC = "data:video/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAINEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEyTbuMU6uEHFO7a1OsggH37AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjMuMS4xMDFXQYxMYXZmNjMuMS4xMDFEiYhAn0AAAAAAABZUrmvXrgEAAAAAAABO14EBc8WIuj/WS2ionOGcgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4Q7msoA4JCwgQS6gQSagQJVsIRVuYEBVe6BAOwBAAAAAAAAAgAAElTDZ/pzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYzLjEuMTAxc3PVY8CLY8WIuj/WS2ionOFnyKBFo4dFTkNPREVSRIeTTGF2YzYzLjEuMTAxIGxpYnZweGfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDIuMDAwMDAwMDAwAB9DtnXB54EAo6KBAACAEAIAnQEqBAAEAAvHCIWFiJmEiD+CAAwNYAD+5rUAo5iBA+gAsQEALxH8ABgAMD/0DAAAAP7mtQAcU7trkbuPs4EAt4r3gQHxggGx8IED";

  function startNoSleepVideo() {
    if (noSleepVideo) {
      if (noSleepVideo.paused) {
        var prev = noSleepVideo.play();
        if (prev && typeof prev.catch === "function") prev.catch(function () {});
      }
      return;
    }
    var v = document.createElement("video");
    if (typeof v.canPlayType !== "function") return;
    var src = "";
    if (v.canPlayType("video/mp4")) src = NOSLEEP_MP4_SRC;
    else if (v.canPlayType("video/webm")) src = NOSLEEP_WEBM_SRC;
    if (!src) return;
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.setAttribute("playsinline", "");
    v.setAttribute("webkit-playsinline", "");
    v.setAttribute("aria-hidden", "true");
    v.setAttribute("tabindex", "-1");
    var s = v.style;
    s.position = "fixed";
    s.left = "0";
    s.bottom = "0";
    s.width = "1px";
    s.height = "1px";
    s.opacity = "0.01";
    s.pointerEvents = "none";
    s.zIndex = "-1";
    v.src = src;
    (document.body || document.documentElement).appendChild(v);
    var p = v.play();
    if (p && typeof p.catch === "function") p.catch(function () {});
    noSleepVideo = v;
  }

  function stopNoSleepVideo() {
    if (!noSleepVideo) return;
    var v = noSleepVideo;
    noSleepVideo = null;
    try { v.pause(); } catch (e) { /* ignore */ }
    v.removeAttribute("src");
    try { v.load(); } catch (e) { /* ignore */ }
    if (v.parentNode) v.parentNode.removeChild(v);
  }

  function isScreenWakeLockSupported() {
    return "wakeLock" in navigator && navigator.wakeLock && typeof navigator.wakeLock.request === "function";
  }

  function releaseWakeLockSentinel(sentinel) {
    try {
      var p = sentinel.release();
      if (p && typeof p.catch === "function") p.catch(function () {});
    } catch (e) { /* ignore */ }
  }

  function requestScreenWakeLock() {
    if (!isScreenWakeLockSupported()) {
      startNoSleepVideo();
      return;
    }
    if (screenWakeLock) return;
    navigator.wakeLock.request("screen").then(function (sentinel) {
      if (screenWakeLock) {
        releaseWakeLockSentinel(sentinel);
        return;
      }
      screenWakeLock = sentinel;
      sentinel.addEventListener("release", function () {
        if (screenWakeLock === sentinel) screenWakeLock = null;
      });
    }).catch(function () {
      // Denied (hidden page, low battery, insecure context): audio keeps playing.
    });
  }

  function releaseScreenWakeLock() {
    if (screenWakeLock) {
      var sentinel = screenWakeLock;
      screenWakeLock = null;
      releaseWakeLockSentinel(sentinel);
    }
    stopNoSleepVideo();
  }

  function syncScreenWakeLock() {
    if (document.visibilityState === "visible") requestScreenWakeLock();
    else releaseScreenWakeLock();
  }

  function bindMqAudioLifecycle() {
    if (mqPlayback._listenersBound) return;
    mqPlayback._listenersBound = true;
    var a = mqPlayback.el;

    // Loading/buffering indicator: on when fetching or stalled, off once playable.
    a.addEventListener("loadstart", function () {
      if (a.networkState === 2 /* NETWORK_LOADING */) setTrackLoading(true);
    });
    a.addEventListener("waiting", function () { setTrackLoading(true); });
    a.addEventListener("stalled", function () { setTrackLoading(true); });
    a.addEventListener("canplay", function () { setTrackLoading(false); });
    a.addEventListener("playing", function () { setTrackLoading(false); });

    a.addEventListener("play", function () {
      lessonPausedForWord = false; // the listener took over from a word sound
      stopMediaSessionKeepalive();
      currentPlayingAudio = a;
      requestScreenWakeLock();
      clearPlayingClass();
      var gi = mqPlayback.activeGlobalIndex;
      if (gi == null) return;
      if (typeof preloadNextTrack === "function") preloadNextTrack(gi);
      var els = getRowControlsByGlobalIndex(gi);
      if (els) {
        els.tr.classList.add("playing");
        els.tr.classList.remove("audio-paused");
        els.playBtn.innerHTML = PAUSE_SVG;
        els.playBtn.setAttribute("aria-label", i18n("card.pause"));
      }
      var r = data[gi];
      if (r) {
        setNowPlayingMetadata(r, a);
        syncToolbarNowPlaying(r, "playing");
        revealAyatForTrack(gi);
      }
      setMediaPlaybackState("playing");
      savePlaybackPersist();
      updatePersistentMediaNotification();
    });

    a.addEventListener("pause", function () {
      var gi = mqPlayback.activeGlobalIndex;
      var els = gi != null ? getRowControlsByGlobalIndex(gi) : null;
      if (els) {
        els.playBtn.innerHTML = PLAY_SVG;
        els.playBtn.setAttribute("aria-label", i18n("card.play"));
        els.tr.classList.add("audio-paused");
        if (!els.tr.classList.contains("playing")) els.tr.classList.add("playing");
      }
      if (gi != null && data[gi]) {
        setNowPlayingMetadata(data[gi], a);
        syncToolbarNowPlaying(data[gi], "paused");
      }
      setMediaPlaybackState("paused");
      savePlaybackPersist();
      startPausedMediaSessionKeepalive();
      updatePersistentMediaNotification();
    });

    a.addEventListener("ended", function () {
      var pbMode = getPlaybackMode();
      countListen(mqPlayback.activeGlobalIndex);
      if (pbMode === "loop") {
        a.currentTime = 0;
        a.play();
        return;
      }
      stopMediaSessionKeepalive();
      clearReciting();
      var gi = mqPlayback.activeGlobalIndex;
      var els = gi != null ? getRowControlsByGlobalIndex(gi) : null;
      if (els) {
        els.playBtn.innerHTML = PLAY_SVG;
        els.playBtn.setAttribute("aria-label", i18n("card.play"));
        els.tr.classList.remove("playing", "audio-paused");
        els.progress.value = 0;
        els.progress.style.setProperty("--progress", "0%");
        els.timeCurrent.textContent = "0:00";
      }
      if (gi != null) clearSavedPositionForIndex(gi);
      currentPlayingAudio = null;
      mqPlayback.activeGlobalIndex = null;
      setMediaPlaybackState("none");
      if (pbMode === "next" && gi != null && triggerPlayNextForGlobalIndex(gi)) return;
      clearPlaybackPersist();
      syncToolbarNowPlaying(null, "idle");
    });

    a.addEventListener("timeupdate", function () {
      stopPreviewIfPast(a);
      schedulePersistPlayback();
      var gi = mqPlayback.activeGlobalIndex;
      if (gi == null) return;
      repeatAyahIfDue(gi, a);
      syncReciting(gi, a.currentTime);
      var els = getRowControlsByGlobalIndex(gi);
      if (!els || !a.duration || !isFinite(a.duration)) return;
      var pct = (a.currentTime / a.duration) * 100;
      els.progress.value = pct;
      els.progress.style.setProperty("--progress", pct + "%");
      els.timeCurrent.textContent = formatTime(a.currentTime);
      var toolbarFill = document.getElementById("toolbar-progress-fill");
      if (toolbarFill) toolbarFill.style.width = pct + "%";
      if ("mediaSession" in navigator && navigator.mediaSession.setPositionState) {
        try {
          navigator.mediaSession.setPositionState({
            duration: a.duration,
            playbackRate: a.playbackRate || 1,
            position: a.currentTime
          });
        } catch (e) { /* ignore */ }
      }
    });

    a.addEventListener("loadedmetadata", function () {
      var gi = mqPlayback.activeGlobalIndex;
      var els = gi != null ? getRowControlsByGlobalIndex(gi) : null;
      if (els && a.duration && isFinite(a.duration)) {
        els.timeDuration.textContent = formatTime(a.duration);
      }
      if (gi != null && a.paused) pulseMediaSessionIfActive();
    });

    a.addEventListener("error", function () {
      setTrackLoading(false);

      // Playing from a saved offline copy that will not decode (truncated download, a
      // partial response an older service worker stored). Drop it and retry the network
      // URL — otherwise the row stays on "Path Not found" for good, even though the file
      // is fine on the server.
      if (mqPlayback.cachedFrom && mqPlayback.networkUrl) {
        var stale = mqPlayback.cachedFrom;
        var networkUrl = mqPlayback.networkUrl;
        mqPlayback.cachedFrom = null;
        mqPlayback.networkRetried = true;
        evictCachedAudio(stale).then(function () {
          a.src = networkUrl;
          a.load();
          a.addEventListener("canplay", function onNetwork() {
            a.removeEventListener("canplay", onNetwork);
            a.play();
          }, { once: true });
        });
        return;
      }

      /**
       * A dropped request is the usual cause of a failed load, and the alternates below are
       * extensions 485 of the 527 recorded rows simply do not have — so falling straight to
       * them turns one blip into two guaranteed 404s and a "Path Not found" on a file that
       * is fine. Give the canonical URL one more go first. The flag caps it at one, so a
       * genuinely missing file still reaches the alternates and the label.
       */
      if (mqPlayback.networkUrl && !mqPlayback.networkRetried) {
        mqPlayback.networkRetried = true;
        a.src = mqPlayback.networkUrl;
        a.load();
        a.addEventListener("canplay", function onNetworkRetry() {
          a.removeEventListener("canplay", onNetworkRetry);
          a.play();
        }, { once: true });
        return;
      }

      var alts = mqPlayback.alternateUrls || [];
      var idx = mqPlayback.alternateIndex || 0;
      if (alts.length && idx < alts.length) {
        mqPlayback.alternateIndex = idx + 1;
        a.src = alts[idx];
        a.load();
        a.addEventListener("canplay", function onAlt() {
          a.removeEventListener("canplay", onAlt);
          a.play();
        }, { once: true });
        return;
      }
      var gi = mqPlayback.activeGlobalIndex;
      stopMediaSessionKeepalive();
      currentPlayingAudio = null;
      mqPlayback.activeGlobalIndex = null;
      mqPlayback.cachedFrom = null;
      mqPlayback.networkUrl = null;
      clearPlaybackPersist();
      syncToolbarNowPlaying(null, "idle");
      if (gi == null) return;
      var tr = tbody.querySelector('tr[data-global-index="' + gi + '"]');
      if (tr) {
        var cell = tr.querySelector(".audio-cell");
        if (cell) {
          cell.innerHTML = "";
          var msg = document.createElement("span");
          msg.className = "path-not-found";
          msg.textContent = i18n("card.loadFailed");
          cell.appendChild(msg);
          cell.appendChild(buildAudioRetryBtn(gi));
        }
      }
    });
  }

  function getMqAudioEl() {
    if (!mqPlayback.el) {
      mqPlayback.el = document.createElement("audio");
      mqPlayback.el.preload = "auto";
      var host = document.getElementById("mq-audio-host");
      (host || document.body).appendChild(mqPlayback.el);
    }
    if (!mqPlayback._listenersBound) bindMqAudioLifecycle();
    return mqPlayback.el;
  }

  function preloadNextTrack(gi) {
    var playBtns = Array.from(tbody.querySelectorAll(".audio-play-btn"));
    var currentTr = tbody.querySelector('tr[data-global-index="' + gi + '"]');
    if (!currentTr) return;
    var currentBtn = currentTr.querySelector(".audio-play-btn");
    if (!currentBtn) return;
    var idx = playBtns.indexOf(currentBtn);
    if (idx === -1 || idx + 1 >= playBtns.length) return;
    var nextBtn = playBtns[idx + 1];
    var ntr = nextBtn.closest("tr");
    if (!ntr) return;
    var nextGi = ntr.getAttribute("data-global-index");
    if (nextGi == null) return;
    if (mqPlayback._preloadedAudio && mqPlayback._preloadedAudio.gi === nextGi) return;
    var nextRow = data[nextGi];
    if (!nextRow) return;
    var nextSrc = getAudioSrc(nextRow, nextGi);
    if (!nextSrc) return;

    var allUrls = [nextSrc].concat(getAudioUrlAlternates(nextSrc));

    function tryPreload(i) {
      if (i >= allUrls.length) {
        var preloadAudio = new Audio();
        preloadAudio.preload = "auto";
        preloadAudio.src = nextSrc;
        preloadAudio.load();
        mqPlayback._preloadedAudio = { gi: nextGi, audio: preloadAudio, src: nextSrc };
        return;
      }
      getCachedAudioBlob(allUrls[i]).then(function(blobUrl) {
        if (blobUrl) {
          var preloadAudio = new Audio();
          preloadAudio.preload = "auto";
          preloadAudio.src = blobUrl;
          preloadAudio.load();
          mqPlayback._preloadedAudio = { gi: nextGi, audio: preloadAudio, src: blobUrl, cachedFrom: allUrls[i] };
        } else {
          tryPreload(i + 1);
        }
      });
    }
    tryPreload(0);
  }

  function prepareMqTrack(globalIndex, row, src, options) {
    options = options || {};
    // The index arrives as a real array index from the row that built itself, but as a
    // string from every dataset read — data-global-index when a track auto-advances,
    // data-ayat-for when an ayah's play button starts one. Mixed, "5" === 5 is false, so
    // the check that should pause a playing ruku misses and starts it over instead.
    globalIndex = Number(globalIndex);
    getMqAudioEl();
    var a = mqPlayback.el;
    if (mqPlayback.activeGlobalIndex === globalIndex) {
      updatePersistentMediaNotification();
      return Promise.resolve(a);
    }
    tbody.querySelectorAll(".audio-play-btn").forEach(function (btn) {
      btn.innerHTML = PLAY_SVG;
      btn.setAttribute("aria-label", i18n("card.play"));
      // Clear any spinner orphaned by a superseded load on another row's button
      // (is-loading sets pointer-events:none, so a stuck spinner makes the row unclickable).
      btn.classList.remove("is-loading");
      btn.setAttribute("aria-busy", "false");
    });
    clearPlayingClass();
    mqPlayback.activeGlobalIndex = globalIndex;
    mqPlayback.alternateUrls = getAudioUrlAlternates(src);
    mqPlayback.alternateIndex = 0;
    mqPlayback.networkUrl = src;
    mqPlayback.cachedFrom = null;
    mqPlayback.networkRetried = false;

    if (mqPlayback._preloadedAudio && mqPlayback._preloadedAudio.gi === String(globalIndex)) {
      var preloaded = mqPlayback._preloadedAudio;
      mqPlayback._preloadedAudio = null;
      mqPlayback.cachedFrom = preloaded.cachedFrom || null;
      a.src = preloaded.src;
      a.load();
      if (!options.skipStoredPosition) {
        applyStoredMapPosition(globalIndex, a);
      }
      updatePersistentMediaNotification();
      return Promise.resolve(a);
    }

    var allUrls = [src].concat(mqPlayback.alternateUrls);

    function whenReadyThenResolve(resolve) {
      function runSeekAndResolve() {
        if (!options.skipStoredPosition) {
          applyStoredMapPosition(globalIndex, a);
        }
        updatePersistentMediaNotification();
        resolve(a);
      }
      if (a.readyState >= 2) {
        runSeekAndResolve();
        return;
      }
      function onCanPlay() {
        a.removeEventListener("canplay", onCanPlay);
        a.removeEventListener("loadedmetadata", onMeta);
        a.removeEventListener("error", onErr);
        runSeekAndResolve();
      }
      function onMeta() {
        a.removeEventListener("loadedmetadata", onMeta);
        a.removeEventListener("error", onErr);
        runSeekAndResolve();
      }
      function onErr() {
        a.removeEventListener("canplay", onCanPlay);
        a.removeEventListener("loadedmetadata", onMeta);
        a.removeEventListener("error", onErr);
        resolve(a);
      }
      a.addEventListener("canplay", onCanPlay, { once: true });
      a.addEventListener("loadedmetadata", onMeta, { once: true });
      a.addEventListener("error", onErr, { once: true });
    }

    return new Promise(function (resolve) {
      (function tryLoad(i) {
        if (i >= allUrls.length) {
          a.src = src;
          a.load();
          whenReadyThenResolve(resolve);
          return;
        }
        getCachedAudioBlob(allUrls[i]).then(function (blobUrl) {
          if (blobUrl) {
            mqPlayback.cachedFrom = allUrls[i];
            a.src = blobUrl;
            a.load();
            whenReadyThenResolve(resolve);
          } else tryLoad(i + 1);
        });
      })(0);
    });
  }

  /**
   * An ayah's play control starts its ruku's recording at that ayah — the text itself stays
   * inert so reading and scrolling never trip playback. The stored mid-track position is
   * deliberately skipped: the user asked for this ayah, not wherever listening last stopped.
   * Rukus without timings play from the top, which is still what the click promised.
   */
  function playFromAyah(globalIndex, ayahNumber) {
    globalIndex = Number(globalIndex);
    previewStopAt = null;
    var row = data[globalIndex];
    if (!row) return;
    var src = getAudioSrc(row, globalIndex);
    if (!src) return;
    var wasActive = mqPlayback.activeGlobalIndex === globalIndex;
    var t = ayahSeekTime(getRukuTimings(row), ayahNumber);
    if (t == null) t = 0;
    prepareMqTrack(globalIndex, row, src, { skipStoredPosition: true }).then(function () {
      var a = mqPlayback.el;
      if (!a) return;
      a.loop = false;
      if (!wasActive) a.playbackRate = getDefaultSpeed();
      if (a.duration && isFinite(a.duration)) t = Math.min(Math.max(0, t), Math.max(0, a.duration - 0.05));
      a.currentTime = t;
      a.play().catch(function () { /* autoplay policy */ });
    });
  }

  /* ---- timing editor interactions ---------------------------------- */

  var previewStopAt = null;

  /** Play just one stretch, so a corrected boundary can be heard rather than trusted. */
  function previewRange(globalIndex, start, end) {
    globalIndex = Number(globalIndex);
    var row = data[globalIndex];
    if (!row || start == null) return;
    var src = getAudioSrc(row, globalIndex);
    if (!src) return;
    prepareMqTrack(globalIndex, row, src, { skipStoredPosition: true }).then(function () {
      var a = mqPlayback.el;
      if (!a) return;
      a.loop = false;
      a.currentTime = start;
      previewStopAt = typeof end === "number" && end > start ? end : null;
      a.play().catch(function () { /* autoplay policy */ });
    });
  }

  function stopPreviewIfPast(a) {
    if (previewStopAt == null || !a) return;
    if (a.currentTime >= previewStopAt) {
      previewStopAt = null;
      a.pause();
    }
  }

  /**
   * Redraw one ruku's boxes. A single edit shows up twice — as this ayah's end and as the
   * next one's start — so the whole panel is refreshed rather than the one box that changed.
   */
  function refreshTimingEditor(panel, row) {
    if (!panel) return;
    var timings = getRukuTimings(row) || { trim: null, ayahs: [] };
    var key = ayatKeyFor(row);
    panel.querySelectorAll(".ayat-timing").forEach(function (box) {
      var n = Number(box.dataset.ayah);
      var input = box.querySelector(".tm-input");
      if (!input) return;
      var isEdited = editedStart(key, n) !== null;
      // The box is always rewritten, focused or not. This only runs after a change has been
      // committed — never mid-keystroke — and skipping the focused one left a reset showing
      // the value it had just thrown away.
      input.value = formatTimeInput(ayahExactStart(timings, n));
      input.closest(".tm-field").classList.toggle("is-edited", isEdited);
      var reset = box.querySelector(".tm-reset");
      if (reset) reset.hidden = !isEdited;
    });
    syncSaveTimingsUI();
  }

  function timingContext(el) {
    var box = el.closest(".ayat-timing");
    var tr = box ? box.closest("tr.ayat-row[data-ayat-for]") : null;
    if (!box || !tr) return null;
    var globalIndex = Number(tr.dataset.ayatFor);
    var row = data[globalIndex];
    if (!row) return null;
    return {
      box: box,
      panel: tr,
      row: row,
      globalIndex: globalIndex,
      key: ayatKeyFor(row),
      ayah: Number(box.dataset.ayah),
      next: box.dataset.next ? Number(box.dataset.next) : null
    };
  }

  /**
   * Write one edited boundary. The start field is this ayah's own; the end field is the next
   * ayah's start, or the ruku's trim end when nothing follows.
   */
  /**
   * Store a corrected start. A value matching what timings.js already says is not a
   * correction: storing it would leave the box marked as edited and put an entry in the
   * export that changes nothing, so it clears the override instead.
   */
  function applyTimingEdit(ctx, seconds) {
    var shipped = typeof QURAN_TIMINGS === "undefined" ? null : QURAN_TIMINGS[ctx.key];
    var generated = null;
    if (shipped && shipped.ayahs) {
      for (var i = 0; i < shipped.ayahs.length; i++) {
        if (shipped.ayahs[i][0] === ctx.ayah) { generated = shipped.ayahs[i][1]; break; }
      }
    }
    var unchanged = typeof seconds === "number" && typeof generated === "number" &&
      Math.abs(seconds - generated) < 0.005;
    setEditedStart(ctx.key, ctx.ayah, unchanged ? null : seconds);
  }

  /* Arrow keys walk a start: a tenth normally, a second with shift, a hundredth with alt. */
  var TIMING_STEP = { plain: 0.1, shift: 1, alt: 0.01 };
  var timingRestartTimer = null;

  /**
   * Play from the start that just moved, so a correction is heard rather than reasoned about.
   * A held arrow key changes the number many times a second and restarting on each one would
   * be unlistenable, so the jump waits for the pressing to stop.
   */
  function scheduleTimingRestart(globalIndex, seconds) {
    if (timingRestartTimer) clearTimeout(timingRestartTimer);
    if (seconds == null) return;

    // Cut the old position off at once. Waiting out the debounce with it still playing means
    // hearing the time you just moved away from, which sounds like the change was ignored.
    var a = mqPlayback.el;
    if (a && !a.paused && Number(mqPlayback.activeGlobalIndex) === Number(globalIndex)) {
      a.pause();
      a.currentTime = seconds;
    }
    previewStopAt = null;

    timingRestartTimer = setTimeout(function () {
      timingRestartTimer = null;
      previewRange(globalIndex, seconds, null);
    }, 300);
  }

  /** Read a box back, store it, and play from it. Shared by typing and by the arrow keys. */
  function commitTimingInput(input) {
    var ctx = timingContext(input);
    if (!ctx) return;
    var raw = input.value.trim();
    var seconds = raw === "" ? null : parseTimeInput(raw);
    if (raw !== "" && seconds == null) {          // unreadable: put back what was there
      refreshTimingEditor(ctx.panel, ctx.row);
      return;
    }
    applyTimingEdit(ctx, seconds);
    refreshTimingEditor(ctx.panel, ctx.row);
    scheduleTimingRestart(ctx.globalIndex, seconds);
  }

  function nudgeTimingInput(input, direction, event) {
    var ctx = timingContext(input);
    if (!ctx) return;
    var step = event.altKey ? TIMING_STEP.alt : event.shiftKey ? TIMING_STEP.shift : TIMING_STEP.plain;
    var current = parseTimeInput(input.value);
    if (current == null) {
      // An ayah the aligner never placed has an empty box; step off where the ayah after it
      // begins rather than from zero, which would be a long way from anything.
      var timings = getRukuTimings(ctx.row) || { trim: null, ayahs: [] };
      current = ayahEndTime(timings, ctx.ayah, ctx.next);
      if (current == null) current = 0;
    }
    var moved = Math.max(0, Math.round((current + direction * step) * 100) / 100);
    input.value = formatTimeInput(moved);
    applyTimingEdit(ctx, moved);
    refreshTimingEditor(ctx.panel, ctx.row);
    scheduleTimingRestart(ctx.globalIndex, moved);
  }

  function handleTimingEditorClick(target) {
    var now = target.closest(".tm-now");
    var hear = target.closest(".tm-hear");
    var reset = target.closest(".tm-reset");
    var ok = target.closest(".tm-ok");
    if (!now && !hear && !reset && !ok) return false;
    var ctx = timingContext(target);
    if (!ctx) return true;

    if (ok) {
      ok.disabled = true;
      resolveTimingFlag(ctx.key, ctx.ayah).then(function () {
        renderTable();
      }).catch(function () {
        ok.disabled = false;
        syncSaveTimingsUI(i18n("timing.devServerDown"));
      });
      return true;
    }

    if (now) {
      var a = mqPlayback.el;
      if (!a || Number(mqPlayback.activeGlobalIndex) !== ctx.globalIndex) return true;
      var captured = Number(a.currentTime.toFixed(2));
      applyTimingEdit(ctx, captured);
      refreshTimingEditor(ctx.panel, ctx.row);
      scheduleTimingRestart(ctx.globalIndex, captured);
      return true;
    }
    if (hear) {
      var t = getRukuTimings(ctx.row);
      previewRange(ctx.globalIndex, ayahExactStart(t, ctx.ayah), ayahEndTime(t, ctx.ayah, ctx.next));
      return true;
    }
    setEditedStart(ctx.key, ctx.ayah, null);
    refreshTimingEditor(ctx.panel, ctx.row);
    scheduleTimingRestart(ctx.globalIndex, ayahExactStart(getRukuTimings(ctx.row), ctx.ayah));
    return true;
  }

  function activateAyatItem(item) {
    var tr = item.closest ? item.closest("tr.ayat-row[data-ayat-for]") : null;
    if (!tr) return;
    var n = parseInt(item.dataset.ayah, 10);
    if (isNaN(n)) return;
    playFromAyah(tr.dataset.ayatFor, n);
  }

  /* ------------------------------------------------------------------ */
  /* Word meanings: tap a word in an ayah to see its Urdu meaning.      */
  /* asset/word-meanings/para-*.json ships the transliteration and gloss */
  /* locally (scripts/build-word-meanings.js); quran.com's word-by-word */
  /* API is only a fallback for paras the local file lacks.             */
  /* ------------------------------------------------------------------ */

  var ayahWordsCache = {};
  var paraWordMeanings = {};
  var wordPopoverEl = null;
  var wordPopToken = 0;

  function getParaWordMeanings(para) {
    if (paraWordMeanings[para]) return paraWordMeanings[para];
    var pending = fetch("asset/word-meanings/para-" + para + ".json").then(function (res) {
      return res.ok ? res.json() : null;
    }).catch(function () { return null; });
    paraWordMeanings[para] = pending;
    return pending;
  }

  /** The local file as quran.com's shape: text_uthmani, transliteration and translation. */
  function localWordsToList(rows) {
    return rows.map(function (w) {
      return {
        text_uthmani: w[0],
        transliteration: w[1] ? { text: w[1] } : null,
        translation: w[2] ? { text: w[2] } : null
      };
    });
  }

  function getAyahWords(para, surahNumber, ayahNumber) {
    var key = surahNumber + ":" + ayahNumber;
    if (ayahWordsCache[key]) return Promise.resolve(ayahWordsCache[key]);
    return getParaWordMeanings(para).then(function (all) {
      var rows = all && all[key];
      if (!rows) return fetchAyahWords(key);
      var list = localWordsToList(rows);
      ayahWordsCache[key] = list;
      return list;
    });
  }

  function fetchAyahWords(key) {
    var url = "https://api.quran.com/api/v4/verses/by_key/" + key +
      "?words=true&word_fields=text_uthmani,translation&language=ur";
    return fetch(url).then(function (res) {
      if (!res.ok) return null;
      return res.json().then(function (j) {
        var list = j && j.verse && Array.isArray(j.verse.words)
          ? j.verse.words.filter(function (w) { return w.char_type_name === "word"; })
          : null;
        if (list) ayahWordsCache[key] = list;
        return list;
      });
    }).catch(function () { return null; });
  }

  /**
   * Once one word is tapped, the listener plainly wants meanings: quietly warm the rest of
   * the ruku so later taps answer instantly, one ayah at a time to stay polite to the API.
   */
  function prefetchRukuWords(globalIndex) {
    var row = data[globalIndex];
    var entry = row ? getRukuAyat(row) : null;
    if (!entry) return;
    entry.ayahs.forEach(function (a, i) {
      setTimeout(function () { getAyahWords(row.para, row.surahNumber, a.n); }, i * 300);
    });
  }

  /**
   * The source word for a tapped one. The editions drift apart now and then: a rare word
   * is spelled differently (ٱفْتَرَىٰهُ against ٱفْتَرَاهُ) or quran.com files two words as
   * one (إِلْ يَاسِينَ), so the one-letter neighbour at the tapped position, or either half
   * of a joined entry, still counts as a match. Skeletons repeat within an ayah (مَّن "who"
   * and مِنۢ "from" are both من), so the match nearest the tapped position wins.
   */
  function findWordMeaning(words, word, wordIndex) {
    var target = wordSkeleton(word);
    var best = null;
    var bestDist = Infinity;
    for (var i = 0; i < words.length; i++) {
      var hit = wordSkeleton(words[i].text_uthmani) === target ||
        words[i].text_uthmani.split(/\s+/).some(function (p) { return wordSkeleton(p) === target; });
      if (hit && Math.abs(i - wordIndex) < bestDist) {
        best = words[i];
        bestDist = Math.abs(i - wordIndex);
      }
    }
    if (best) return best;
    var atIndex = words[wordIndex];
    if (atIndex && oneEditApart(wordSkeleton(atIndex.text_uthmani), target)) return atIndex;
    return null;
  }

  /** True when a and b differ by at most one inserted, dropped or changed letter. */
  function oneEditApart(a, b) {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    var i = 0;
    var j = 0;
    var edits = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++edits > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else { i++; j++; }
    }
    return edits + (a.length - i) + (b.length - j) <= 1;
  }

  /* ------------------------------------------------------------------ */
  /* How a word breaks apart: prefix + stem + suffix, each with its own   */
  /* Urdu wording where one honestly exists. Segments come from the       */
  /* Quranic Arabic Corpus (asset/morphology/para-*.json, built by        */
  /* scripts/build-morphology.js); the Urdu lives in morphology-labels.js.*/
  /* ------------------------------------------------------------------ */

  var paraMorphology = {};

  function getParaMorphology(para) {
    if (paraMorphology[para]) return paraMorphology[para];
    var pending = fetch("asset/morphology/para-" + para + ".json").then(function (res) {
      return res.ok ? res.json() : null;
    }).catch(function () { return null; });
    paraMorphology[para] = pending;
    return pending;
  }

  /**
   * Urdu for the stems themselves, harvested by scripts/build-stem-meanings.js from the
   * one-piece words elsewhere in the Quran that are nothing but that same stem. Loaded
   * once and shared by every para.
   */
  var stemMeanings = null;
  var stemMeaningsPending = null;

  function getStemMeanings() {
    if (stemMeanings) return Promise.resolve(stemMeanings);
    if (stemMeaningsPending) return stemMeaningsPending;
    stemMeaningsPending = fetch("stem-meanings.json").then(function (res) {
      return res.ok ? res.json() : {};
    }).catch(function () { return {}; }).then(function (map) {
      stemMeanings = map;
      return map;
    });
    return stemMeaningsPending;
  }

  /**
   * Hand fixes for one piece in one ayah, from word-part-fixes.tsv: what no shared table can
   * say, because it turns on the words around it — the لَ answering لَوْ is "ضرور" where the
   * same لَ elsewhere is "یقیناً", and the لِ after قَالَ is "سے". Keyed
   * "surah:ayah:word:piece", counted from 1 as the corpus counts. Loaded once, like the stems.
   * House style for that لَ (owner, 2026-10-11, after Hafiz Ahmad Yar): a second answer joined
   * with وَ keeps "ضرور" (وَلَلَبَسْنَا "اور ہم ضرور ..."); only one joined with فَ shows "—"
   * (فَلَعَرَفْتَهُم).
   */
  var partFixes = null;
  var partFixesPending = null;

  function getPartFixes() {
    if (partFixes) return Promise.resolve(partFixes);
    if (partFixesPending) return partFixesPending;
    partFixesPending = fetch("word-part-fixes.tsv").then(function (res) {
      return res.ok ? res.text() : "";
    }).catch(function () { return ""; }).then(function (text) {
      partFixes = parsePartFixes(text);
      return partFixes;
    });
    return partFixesPending;
  }

  /** Columns: ref (surah:ayah:word), piece, Arabic piece, meaning, grammar name, note. */
  function parsePartFixes(text) {
    var out = {};
    text.split(/\r?\n/).slice(1).forEach(function (line) {
      var c = line.split("\t");
      if (c.length >= 5) out[c[0] + ":" + c[1]] = { ar: c[2], meaning: c[3], label: c[4] };
    });
    return out;
  }

  /**
   * The fix for one piece, or null. The Arabic must match too: a word our text splits where the
   * corpus does not can sit at another position, and must not take its neighbour's fix.
   */
  function partFix(ref, index, seg) {
    var fix = ref && partFixes ? partFixes[ref + ":" + (index + 1)] : null;
    return fix && fix.ar === seg[0] ? fix : null;
  }

  function segmentsJoin(segs) {
    return segs.map(function (s) { return s[0]; }).join("");
  }

  /**
   * The segments of one word. The corpus lists words in the same order as our Uthmani
   * text for every ayah but 37:130, so position is tried first and the letters confirm
   * it. A word our text splits where the corpus keeps it whole (بَعْدَ مَا in 2:181, 8:6,
   * 13:37; إِلْ يَاسِينَ in 37:130) gets its own segment next, before the ayah-wide search,
   * which would hand 13:37's مَا the parts of a later, different مَا. Otherwise the rest of
   * the ayah is searched. Last, as for word meanings, one letter off at the same position still
   * counts: the Indo-Pak text writes some hamzas differently (خَطِیْٓئَةً against خَطِيٓـَٔةً).
   */
  function getWordSegments(para, surahNumber, ayahNumber, wordIndex, wordText) {
    return getParaMorphology(para).then(function (all) {
      return all ? findWordSegments(all[surahNumber + ":" + ayahNumber], wordIndex, wordText) : null;
    });
  }

  function findWordSegments(words, wordIndex, wordText) {
    if (!words) return null;
    var target = wordSkeleton(wordText);
    var atIndex = words[wordIndex];
    if (atIndex && wordSkeleton(segmentsJoin(atIndex)) === target) return atIndex;
    var split = splitSegment(atIndex, words[wordIndex - 1], target);
    if (split) return [split];
    for (var i = 0; i < words.length; i++) {
      if (wordSkeleton(segmentsJoin(words[i])) === target) return words[i];
    }
    if (atIndex && oneEditApart(wordSkeleton(segmentsJoin(atIndex)), target)) return atIndex;
    return null;
  }

  /**
   * The segment a split word stands for: the first half of the corpus word at its place, or
   * the second half of the one before it. A segment holding a space (إِلْ يَاسِينَ) counts
   * for either half.
   */
  function splitSegment(here, before, target) {
    function holds(seg) {
      return !!seg && seg[0].split(/\s+/).some(function (p) { return wordSkeleton(p) === target; });
    }
    if (here && holds(here[0])) return here[0];
    if (before && holds(before[before.length - 1])) return before[before.length - 1];
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Admin: copy a ready-made prompt for any AI chat, asking for a word- */
  /* by-word grammar lesson on one ayah or the whole ruku. It carries    */
  /* our own text, Maududi's translation, word meanings and corpus tags, */
  /* so the AI checks and expands our data instead of recalling it.      */
  /* ------------------------------------------------------------------ */

  var MIC_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v1a7 7 0 0 0 14 0v-1"/><path d="M12 18v4"/></svg>';
  var COPY_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

  /** "ذَٰ (N DEM MS) + لِ (P DIST)", with the root where the corpus gives one. */
  function segmentsLine(segs) {
    return segs.map(function (s) {
      var tags = [s[2], s[3], s[4]].filter(Boolean).join(" ");
      return s[0] + " (" + tags + (s[5] ? ", root " + s[5] : "") + ")";
    }).join(" + ");
  }

  function buildLlmPrompt(row, ayahs) {
    var whole = ayahs.length > 1;
    return Promise.all([
      getParaTranslation(row.para),
      getParaMorphology(row.para),
      Promise.all(ayahs.map(function (a) { return getAyahWords(row.para, row.surahNumber, a.n); }))
    ]).then(function (r) {
      var tr = r[0] || {};
      var morph = r[1] || {};
      var ref = row.surah + " " + row.surahNumber + ":" + ayahs[0].n +
        (whole ? "\u2013" + ayahs[ayahs.length - 1].n : "") +
        " (Para " + row.para + ", Ruku " + String(rukuDisplay(row)).replace(/^R/, "") + ")";

      var body = ayahs.map(function (a, i) {
        var key = row.surahNumber + ":" + a.n;
        var list = r[2][i] || [];
        var n = 0;
        var lines = [];
        a.text.split(/\s+/).forEach(function (tok) {
          if (!tok || wordSkeleton(tok) === "") return;
          var hit = findWordMeaning(list, tok, n);
          var segs = findWordSegments(morph[key], n, tok);
          n++;
          lines.push(n + ". " + tok +
            " \u2014 " + ((hit && hit.translation && hit.translation.text) || "?") +
            (segs ? " \u2014 " + segmentsLine(segs) : ""));
        });
        return "Ayah " + key + "\n" +
          "Arabic: " + a.text + "\n" +
          "Maududi: " + (tr[key] || "?") + "\n" +
          "Words:\n" + lines.join("\n");
      }).join("\n\n");

      return [
        "You are a teacher of Quranic Arabic grammar (\u0635\u0631\u0641 \u0648 \u0646\u062d\u0648) for Urdu-speaking students.",
        "",
        "Below is " + ref + ". For " + (whole ? "each ayah" : "the ayah") + " I give the Arabic, Maulana Maududi's Urdu",
        "translation, and our word list with each word's Urdu meaning and its pieces with",
        "grammar tags.",
        "",
        "Sources — follow them, do not correct them:",
        "- Urdu word meanings: our word-by-word translation is the reference. Use each",
        "  word's meaning exactly as given in the \u0644\u0641\u0638\u06cc \u0645\u0639\u0646\u06cc column. Only where it shows",
        "  \"?\" write your own and mark it (your wording).",
        "- Word splits and grammar: the Quranic Arabic Corpus (corpus.quran.com). Keep its",
        "  split and tags, and explain them in Urdu. Use the corpus for anything our tags",
        "  leave out (case, \u0628\u0627\u0628, mood, role in the sentence).",
        "- Whole-ayah translation: Maulana Maududi, exactly as given.",
        "",
        "For " + (whole ? "every ayah" : "the ayah") + " give:",
        "1. A word-by-word table:",
        "   \u0644\u0641\u0638 | \u062a\u0644\u0641\u0638 | \u0644\u0641\u0638\u06cc \u0645\u0639\u0646\u06cc | \u0645\u0627\u062f\u06c1 (root) | \u0642\u0633\u0645 (\u0627\u0633\u0645/\u0641\u0639\u0644/\u062d\u0631\u0641) |",
        "   \u0635\u0631\u0641 (\u0628\u0627\u0628\u060c \u0635\u06cc\u063a\u06c1\u060c \u062c\u0646\u0633\u060c \u0639\u062f\u062f\u060c \u062d\u0627\u0644\u062a) | \u0646\u062d\u0648 (\u0645\u0628\u062a\u062f\u0627\u060c \u062e\u0628\u0631\u060c \u0641\u0627\u0639\u0644\u060c \u0645\u0641\u0639\u0648\u0644\u060c \u062c\u0627\u0631 \u0645\u062c\u0631\u0648\u0631\u2026)",
        "2. \u062a\u0631\u06a9\u06cc\u0628 of the whole ayah in 2\u20134 lines.",
        "3. A short note on any word whose form or meaning is unusual.",
        "",
        whole
          ? "At the end, list the roots that repeat in this ruku, with their meanings."
          : "At the end, list each root used, with its basic meaning.",
        "",
        "Rules: answer in Urdu, write Arabic terms in Arabic script, keep the Arabic exactly",
        "as given, no tafseer beyond grammar, and say \"not sure\" rather than guess.",
        "",
        "--- Data ---",
        body
      ].join("\n");
    });
  }

  function copyLlmPrompt(btn) {
    var tr = btn.closest("tr.ayat-row[data-ayat-for]");
    var row = tr && data[tr.dataset.ayatFor];
    // Always the Uthmani text: the Indo-Pak one carries its font's private glyphs, which an
    // AI reads as junk.
    var entry = row && typeof QURAN_VERSES !== "undefined" && QURAN_VERSES[ayatKeyFor(row)];
    if (!entry) return;
    var n = Number(btn.dataset.ayah);
    var ayahs = n ? entry.ayahs.filter(function (a) { return a.n === n; }) : entry.ayahs;
    buildLlmPrompt(row, ayahs).then(copyShareCaption).then(function (ok) {
      if (!ok) {
        alert(i18n("ayat.copyFailed"));
        return;
      }
      btn.classList.add("is-copied");
      setTimeout(function () { btn.classList.remove("is-copied"); }, 1500);
    });
  }

  /**
   * Which sense of an attached pronoun applies. Off a noun it is the owner; off a
   * preposition, what the preposition points at (اُس in فِي+هَا "اس میں"); off إِنَّ and its
   * sisters, their subject (إِنَّ+ا "بیشک ہم"). A pronoun that is the stem itself (هُوَ,
   * وَ+هُمْ) is a subject, unless a preposition is glued before it (بِ+هِۦ, لَ+هُمْ). Off a
   * verb it is the doer only when it is the verb's own subject ending — the first one,
   * agreeing with the verb's person and number, on a form that spells its subject out
   * (كَفَرُ+وا۟). Otherwise it is what the verb acts on: the هُمْ of جَآءَ+هُمْ, the نَا of ٱهْدِ+نَا.
   */
  function pronounSense(segs, index) {
    var stem = null;
    var stemAt = -1;
    for (var i = 0; i < segs.length; i++) {
      if (segs[i][1] === 0) { stem = segs[i]; stemAt = i; break; }
    }
    if (stemAt === index) return index > 0 && segs[index - 1][3] === "P" ? "b" : "s";
    if (stem && stem[2] === "P") return stem[3] === "ACC" ? "s" : "b";
    if (!stem || stem[2] !== "V") return stem && stem[2] === "N" ? "p" : "o";
    for (var j = stemAt + 1; j < index; j++) {
      if (segs[j][3] === "PRON") return "o";
    }
    return isSubjectEnding(stem[3], stem[4] || "", segs[index][4] || "") ? "s" : "o";
  }

  /** "3MP" vs "3P": same person and number, and same gender where both name one. */
  function isSubjectEnding(tense, verbPgn, pronPgn) {
    if (!verbPgn || !pronPgn) return false;
    // These forms carry their subject in the stem or a prefix, never in an ending.
    if (verbPgn === "3MS" || verbPgn === "3FS") return false;
    if (tense !== "PERF" && (verbPgn === "1S" || verbPgn === "1P" || verbPgn === "2MS")) return false;
    if (verbPgn.charAt(0) !== pronPgn.charAt(0) || verbPgn.slice(-1) !== pronPgn.slice(-1)) return false;
    var vg = verbPgn.length === 3 ? verbPgn.charAt(1) : "";
    var pg = pronPgn.length === 3 ? pronPgn.charAt(1) : "";
    return !vg || !pg || vg === pg;
  }

  /** Whether a later piece of the word is the verb's own subject ending (the وا۟ of كَفَرُوا۟). */
  function hasSubjectEnding(segs, index) {
    for (var j = index + 1; j < segs.length; j++) {
      if (segs[j][3] === "PRON" && pronounSense(segs, j) === "s") return true;
    }
    return false;
  }

  /**
   * A verb stem's meaning without the subject its ending already shows: يُنفِقُ+ونَ reads
   * "خرچ کرتے ہیں" + "وہ سب", not "وہ خرچ کرتے ہیں" + "وہ سب". Each "/" alternative is
   * trimmed on its own, and one that would be left empty, or with a lone "نے", is kept.
   * "تم سے سوال کیا جائے گا" keeps its تم: there it is not the subject. So does "تم دونوں کو دیا
   * جاتا ہے": stripping only the تم would leave "دونوں کو". A bare "دونوں نے چکھا" goes, since the
   * function only runs when the ending names the doer (ا "وہ دونوں").
   */
  function withoutSubject(text) {
    var subject = /^(?:اُنہوں نے|انہوں نے|اُس نے|اس نے|تم نے|ہم نے|میں نے|تُو نے|تو نے|آپ نے|دونوں نے|وہ سب|وہ دونوں|تم سب|تم دونوں|وہ|تم|ہم|میں|تُو|تو|دونوں)\s+(?!(?:سے|کو|کا|کی|کے|پر|میں|نے|سب|دونوں)(?:\s|$))/;
    return text.split(" / ").map(function (alt) {
      var rest = alt.replace(subject, "").trim();
      return rest && rest !== "نے" ? rest : alt;
    }).join(" / ");
  }

  /**
   * A noun piece without the "ہے / ہیں" its borrowed whole-word gloss ends in: مَّرَضٌ reads
   * "بیماری", not "بیماری ہے" — the copula belongs to the sentence. Each "/" or "۔"
   * alternative is trimmed on its own. Kept: a "جو … ہے" clause, and a verb phrase
   * ("جانتا ہے", "لکھا ہوا ہے", "ہو رہے ہیں"), which would read broken without it.
   */
  function withoutCopula(text) {
    if (/^(وہ جو|جو|جس|جن)\s/.test(text)) return text;
    var verbal = /(^|\s)(\S*(تا|تے|کرتی|ہوتی|رہتی|جاتی|سکتی|لگتی|ملتی|جلتی|دیتی|لیتی|چلتی|آتی|پاتی|رکھتی|پیتی|رہا|رہی|رہے|گیا|گئی|گئے|گئیں|چکا|چکی|چکے|ہوں|کردہ)|\S+[اےی]\s+(ہوا|ہوئے|ہوئی))$/;
    return text.split(/(\s*[\/۔]\s*)/).map(function (alt, i) {
      var m = !(i % 2) && alt.match(/^(.*\S)\s+(ہے|ہیں)$/);
      if (!m || (verbal.test(m[1]) && !/(^|\s)(فرشتے|راستے|رشتے|داتا)$/.test(m[1]))) return alt;
      return m[1];
    }).join("");
  }

  /**
   * One segment's Urdu meaning, or "" when it honestly has none: ال and the كَ of ذٰلِكَ
   * are grammar rather than words, and a verb or noun stem carries the verse's own
   * vocabulary, which the whole-word gloss above already gives.
   */
  function segmentMeaning(segs, index) {
    var labels = window.MQ_MORPH_UR;
    if (!labels) return "";
    var seg = segs[index];
    var role = seg[3] || "";
    if (labels.noMeaning[role]) return "";
    if (role === "PRON") {
      var forms = labels.pronoun[seg[4] || ""];
      if (!forms) return "";
      // إِيَّاكَ and kin are always the object, put first for emphasis: "صرف تجھے". إِيَّٰىَ
      // writes its alif small, so only the إي is matched. One joined to another object
      // instead (17:31 وَإِيَّاكُمْ) has no "صرف"; word-part-fixes.tsv covers those ayat.
      if (labels.particleKey(seg[0]).indexOf("إي") === 0) return "صرف " + forms.o;
      return forms[pronounSense(segs, index)];
    }
    var key = labels.particleKey(seg[0]) + "|" + role;
    // A stem is looked up by its exact letters, since that is how the harvest was keyed. A
    // piece the label tables lack (مَا of إِمَّا, the ـًا "surely" ending) falls back to it too.
    // A verb stem can also be filed with its person (يَشَآءُ|V|IMPF|3MS "وہ چاہتا ہے"), so a
    // singular is not handed the meaning written for its plural (يَشَآءُ+ونَ "چاہتے ہیں").
    var stem = stemMeanings ? stemMeanings[seg[0] + "|" + (seg[2] || "") + "|" + role + "|" + (seg[4] || "")] ||
      stemMeanings[seg[0] + "|" + (seg[2] || "") + "|" + role] || "" : "";
    if (seg[1] !== 0) return labels.affix[key] || stem;
    if (seg[2] === "P" || role === "DEM" || role === "REL") return labels.particle[key] || stem;
    // A bare 3MS verb keeps its "وہ": no other piece carries the subject there.
    return seg[2] === "V" && hasSubjectEnding(segs, index) ? withoutSubject(stem) : stem;
  }

  /** The short grammatical name under a segment, with its root when it has one. */
  function segmentLabel(segs, index) {
    var labels = window.MQ_MORPH_UR;
    if (!labels) return "";
    var seg = segs[index];
    var role = seg[3] || "";
    // The question أَ prefix (أَلَمْ) is filed under N too, but it is a حرف, not an اسم.
    var byPos = seg[1] === 1 && seg[2] === "N" ? "" : labels.grammarByPos[role + "|" + seg[2]];
    var text = byPos || labels.grammar[role] || labels.posFallback[seg[2]] || "";
    // A present verb ending in the نونِ نسوہ (يَضَعْ+نَ) has no mood: it is مبنی. An object
    // هُنَّ / كُنَّ after it (لَمْ يَطْمِثْهُنَّ) leaves the mood alone. So does the نونِ تاکید
    // when it sits right on a singular or first-person verb (لَيُسْجَنَنَّ, لَا تَحْسَبَنَّ); a plural
    // or dual ending between them (لَتُبْلَوُنَّ, تَمُوتُنَّ) keeps the mood.
    var next = segs[index + 1];
    var built = seg[2] === "V" && next && next[1] === 2 &&
      (/FP$/.test(next[4] || "") && /^ن/.test(next[0]) ||
        next[3] === "EMPH" && /^(1S|1P|2MS|3MS|3FS)$/.test(seg[4] || ""));
    var flags = String(seg[6] || "").split(",").filter(Boolean);
    if (built && role === "IMPF" && !flags.some(function (f) { return /^(IND|SUBJ|JUS)$/.test(f); })) flags.push("BUILT");
    var extras = flags.map(function (f) {
      return labels.extra[built && /^(IND|SUBJ|JUS)$/.test(f) ? "BUILT" : f] || "";
    }).filter(Boolean);
    if (extras.length) text += " (" + extras.join("\u060C ") + ")";
    return text;
  }

  /**
   * The line under a grammatical name: whether the piece is واحد, تثنیہ or جمع, its gender
   * and person, and the root it comes from. This is what tells a reader that وا۟ is a plural
   * "you" and not a singular one — the name "ضمیر" alone never says so.
   */
  function segmentDetail(seg) {
    var labels = window.MQ_MORPH_UR;
    if (!labels) return "";
    var bits = [];
    var pgn = labels.describePgn(seg[4] || "");
    if (pgn) bits.push(pgn);
    String(seg[6] || "").split(",").forEach(function (f) {
      if (labels.verbForm[f]) bits.push(labels.verbForm[f]);
    });
    return bits.join(" \u00B7 ");
  }

  /**
   * The index of the only part that can carry a meaning (not ال and the like), or -1. A word
   * of one piece is that piece, even الٓمٓ, whose letters are named rather than translated.
   */
  function soleMeaningPart(segs) {
    if (segs.length === 1) return 0;
    var labels = window.MQ_MORPH_UR;
    var found = -1;
    for (var i = 0; i < segs.length; i++) {
      if (labels && labels.noMeaning[segs[i][3] || ""]) continue;
      if (found !== -1) return -1;
      found = i;
    }
    return found;
  }

  /**
   * The table is drawn even for a word that is a single piece. There is nothing to take
   * apart there, but its form still matters — يَكُونَ is واحد where تَكُونُوا۟ is جمع — and
   * showing it the same way everywhere means a reader looks in one place for it.
   */
  function wordPartsHtml(segs, wordGloss, ref) {
    if (!segs || !segs.length) return "";
    var rows = "";
    var sole = soleMeaningPart(segs);
    segs.forEach(function (seg, i) {
      // A fix for this ayah wins; its "—" means the piece is not translated here (the extra
      // بِ of مَا هُم بِمُؤْمِنِينَ).
      var fix = partFix(ref, i, seg);
      // The one part that carries meaning (ٱللَّهَ alone, or دُّنْيَا after ٱلْ) means just
      // what the whole word means.
      var meaning = fix && fix.meaning
        ? fix.meaning.replace(/^—$/, "")
        : segmentMeaning(segs, i) ||
          (i === sole && wordGloss && (seg[2] === "V" ? wordGloss : withoutCopula(wordGloss))) || "";
      var detail = segmentDetail(seg);
      var root = seg[5]
        ? "<span class=\"wpart-root\" lang=\"ar\">" + escapeHtml(seg[5]) + "</span>"
        : "";
      var under = detail || root
        ? "<span class=\"wpart-detail\">" + escapeHtml(detail) + root + "</span>"
        : "";
      // A piece with no letters is the ی of "my" / "me", left unwritten (رَبِّ) or folded into
      // a doubled یَّ (إِلَىَّ): show it faded.
      rows += "<tr>" +
        "<td class=\"wpart-ar\" lang=\"ar\">" +
          (seg[0] ? escapeHtml(seg[0]) : "<span class=\"wpart-none\">(ی)</span>") + "</td>" +
        "<td class=\"wpart-ur\" lang=\"ur\">" +
          (meaning ? escapeHtml(meaning) : "<span class=\"wpart-none\">\u2014</span>") +
        "</td>" +
        "<td class=\"wpart-tag\" lang=\"ur\">" +
          "<span class=\"wpart-name\">" + escapeHtml((fix && fix.label) || segmentLabel(segs, i)) + "</span>" + under +
        "</td>" +
        "</tr>";
    });
    return "<table class=\"wpop-parts\" dir=\"rtl\">" +
      "<thead><tr><th>\u062C\u0632\u0648</th><th>\u0645\u0639\u0646\u06CC</th><th>\u0642\u0648\u0627\u0639\u062F</th></tr></thead>" +
      "<tbody>" + rows + "</tbody></table>";
  }

  function ensureWordPopover() {
    if (wordPopoverEl) return wordPopoverEl;
    wordPopoverEl = document.createElement("div");
    wordPopoverEl.id = "ayah-word-pop";
    wordPopoverEl.setAttribute("role", "tooltip");
    wordPopoverEl.hidden = true;
    wordPopoverEl.addEventListener("click", function (e) {
      if (e.target.closest(".wpop-sound")) playPopWordSound();
      if (e.target.closest(".wpop-sarf")) openSarfSheet();
      var more = e.target.closest(".root-more");
      if (more) openRootSheet(more.dataset.root, Number(more.dataset.row));
    });
    document.body.appendChild(wordPopoverEl);
    return wordPopoverEl;
  }

  function openWordFromElement(wordEl) {
    var ayatTr = wordEl.closest("tr.ayat-row[data-ayat-for]");
    var item = wordEl.closest(".ayat-item");
    var row = ayatTr ? data[ayatTr.dataset.ayatFor] : null;
    if (!row || !item) return;
    var ayahNumber = parseInt(item.dataset.ayah, 10);
    if (wordMeaningsEnabled()) openWordMeaning(wordEl, row.para, row.surahNumber, ayahNumber);
    else playTappedWordOnly(wordEl, row.para, row.surahNumber, ayahNumber);
    prefetchRukuWords(ayatTr.dataset.ayatFor);
  }

  function hideWordPopover() {
    if (wordPopoverEl) wordPopoverEl.hidden = true;
  }

  function positionWordPopover(pop, wordEl) {
    var wr = wordEl.getBoundingClientRect();
    var pr = pop.getBoundingClientRect();
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var left = Math.min(Math.max(8, wr.left + wr.width / 2 - pr.width / 2), vw - pr.width - 8);
    var top = wr.bottom + pr.height + 12 <= vh ? wr.bottom + 8 : Math.max(8, wr.top - pr.height - 8);
    pop.style.left = left + "px";
    pop.style.top = top + "px";
  }

  /* ------------------------------------------------------------------ */
  /* Word sounds: a tapped word is heard as quran.com recites it. The    */
  /* ~77k files stream from quran.com's CDN on tap; sw.js keeps each one */
  /* heard, so it plays offline after that.                              */
  /* ------------------------------------------------------------------ */

  var WORD_SOUND_PREF_KEY = "mq_pref_word_sound";
  var wordSoundEl = null;
  var lessonPausedForWord = false;
  /** The open popover's word: a promise of its file URL, and whether it failed to play. */
  var popWordSound = null;

  function wordSoundOnTap() {
    try {
      return store.get(WORD_SOUND_PREF_KEY) !== "false";
    } catch (e) {
      return true;
    }
  }

  function setWordSoundOnTap(on) {
    try {
      store.set(WORD_SOUND_PREF_KEY, on ? "true" : "false");
    } catch (e) { /* private mode: the setting just will not stick */ }
  }

  /**
   * quran.com's file for a tapped word. Its last number is the word's place among quran.com's
   * words for the ayah — the row its meaning comes from — not the token's place on screen:
   * both halves of a split بَعْدَ مَا are one quran.com word, so they share one file.
   */
  function wordAudioUrl(words, word, wordIndex, surahNumber, ayahNumber) {
    var hit = words ? findWordMeaning(words, word, wordIndex) : null;
    if (!hit) return "";
    function pad(n) { return String(n).padStart(3, "0"); }
    return "https://audio.qurancdn.com/wbw/" + pad(surahNumber) + "_" + pad(ayahNumber) + "_" +
      pad(words.indexOf(hit) + 1) + ".mp3";
  }

  /** Picks the lesson up where the word cut in. A word sound never counts as a listen. */
  function resumeLessonAfterWord() {
    if (!lessonPausedForWord) return;
    lessonPausedForWord = false;
    if (mqPlayback.el && mqPlayback.activeGlobalIndex != null) mqPlayback.el.play().catch(function () {});
  }

  /** One element for every word, so a new tap cuts the last word off. */
  function playWordSound(url, failed) {
    if (!wordSoundEl) {
      wordSoundEl = new Audio();
      wordSoundEl.addEventListener("ended", resumeLessonAfterWord);
    }
    var a = wordSoundEl;
    var lesson = mqPlayback.el;
    if (lesson && !lesson.paused) {
      lessonPausedForWord = true;
      lesson.pause();
    }
    a.src = url;
    a.play().catch(function (err) {
      if (a.src !== url || err.name === "AbortError") return; // a newer tap took over
      resumeLessonAfterWord();
      if (err.name !== "NotAllowedError") failed(); // offline, or no file for this word
    });
  }

  function tappedWordSoundUrl(wordEl, para, surahNumber, ayahNumber) {
    var word = wordEl.firstChild.nodeValue.trim();
    return getAyahWords(para, surahNumber, ayahNumber).then(function (words) {
      return wordAudioUrl(words, word, Number(wordEl.dataset.w), surahNumber, ayahNumber);
    });
  }

  function playWordSoundFrom(urlPromise, failed) {
    urlPromise.then(function (url) {
      if (url) playWordSound(url, failed);
      else failed();
    });
  }

  function playPopWordSound() {
    var sound = popWordSound;
    if (!sound) return;
    playWordSoundFrom(sound.url, function () {
      sound.failed = true;
      var note = popWordSound === sound && wordPopoverEl && wordPopoverEl.querySelector(".wpop-sound-note");
      if (note) note.textContent = i18n("word.soundNeedsInternet");
    });
  }

  /** Meanings off, sound on: the tap just says the word, with a flash to show it was heard. */
  function playTappedWordOnly(wordEl, para, surahNumber, ayahNumber) {
    wordEl.classList.remove("is-sounding");
    void wordEl.offsetWidth; // restart the flash on a quick second tap
    wordEl.classList.add("is-sounding");
    playWordSoundFrom(tappedWordSoundUrl(wordEl, para, surahNumber, ayahNumber), function () {
      wordEl.classList.remove("is-sounding"); // no box to say why, so just stay quiet
    });
  }

  function openWordMeaning(wordEl, para, surahNumber, ayahNumber) {
    var pop = ensureWordPopover();
    var token = ++wordPopToken;
    var word = wordEl.firstChild.nodeValue.trim();
    var wordIndex = Number(wordEl.dataset.w);
    var sound = popWordSound = { url: tappedWordSoundUrl(wordEl, para, surahNumber, ayahNumber), failed: false };
    if (wordSoundOnTap()) playPopWordSound();

    // Show the word exactly as tapped — quran.com's copy can glue a recitation mark (۞)
    // or pause mark into the same token, which the panel never shows.
    function head(extra) {
      return "<div class=\"wpop-head\">" +
        "<div class=\"wpop-word\" lang=\"ar\" dir=\"rtl\">" + escapeHtml(word) + "</div>" +
        "<span class=\"wpop-sound-note\" role=\"status\">" + (sound.failed ? i18n("word.soundNeedsInternet") : "") + "</span>" +
        "<button type=\"button\" class=\"wpop-sound\" aria-label=\"" + i18n("word.playSound") + "\" title=\"" + i18n("word.playSound") + "\">" +
          SPEAKER_SVG + "</button>" + (extra || "") +
        "</div>";
    }

    pop.innerHTML = head() + "<div class=\"wpop-loading\">" + i18n("word.loading") + "</div>";
    pop.hidden = false;
    positionWordPopover(pop, wordEl);

    // The simple box never shows parts, so it never loads them.
    var simple = wordMeaningsSimple();
    Promise.all([
      getAyahWords(para, surahNumber, ayahNumber),
      simple ? null : getWordSegments(para, surahNumber, ayahNumber, wordIndex, word),
      simple ? null : getStemMeanings(),
      simple ? null : getPartFixes(),
      simple ? null : getRootDictionary()
    ]).then(function (results) {
      if (token !== wordPopToken || pop.hidden) return;
      var words = results[0];
      var segs = results[1];
      var hit = words ? findWordMeaning(words, word, wordIndex) : null;
      var parts = wordPartsHtml(segs, hit && hit.translation && hit.translation.text,
        surahNumber + ":" + ayahNumber + ":" + (wordIndex + 1));

      if (!hit && !parts) {
        pop.innerHTML = head() + "<div class=\"wpop-loading\">" + i18n("word.unavailable") + "</div>";
        positionWordPopover(pop, wordEl);
        return;
      }

      var translit = hit && hit.transliteration && hit.transliteration.text
        ? "<div class=\"wpop-translit\" dir=\"ltr\">" + escapeHtml(hit.transliteration.text) + "</div>"
        : "";
      var meaning = hit
        ? "<div class=\"wpop-meaning\" lang=\"ur\" dir=\"rtl\">" +
            escapeHtml((hit.translation && hit.translation.text) || "\u2014") +
          "</div>"
        : "";

      popSarf = sarfFor(segs, word, hit && hit.translation && hit.translation.text);
      var sarfBtn = popSarf
        ? "<button type=\"button\" class=\"wpop-sarf\" lang=\"ur\">\u0635\u0631\u0641</button>"
        : "";
      pop.innerHTML = head(sarfBtn) + translit + meaning + parts + (simple ? "" : rootStripHtml(segs));
      positionWordPopover(pop, wordEl);
    });
  }

  /* ------------------------------------------------------------------ */
  /* صرف: a tapped verb listed in sarf.js gets a button on its card that  */
  /* slides up a sheet with its صرف صغیر, its 14 صیغے (the tapped one     */
  /* lit) and the ayat that use the tapped form. Counts come from         */
  /* asset/sarf-counts.json (scripts/build-sarf-counts.js).               */
  /* ------------------------------------------------------------------ */

  var popSarf = null;
  var sarfSheetEl = null;
  var sarfCounts = null;
  var sarfCountsPending = null;

  function getSarfCounts() {
    if (sarfCounts) return Promise.resolve(sarfCounts);
    if (sarfCountsPending) return sarfCountsPending;
    sarfCountsPending = fetch("asset/sarf-counts.json").then(function (res) {
      return res.ok ? res.json() : {};
    }).catch(function () { return {}; }).then(function (map) {
      sarfCounts = map;
      return map;
    });
    return sarfCountsPending;
  }

  /** The sheet's state for a tapped word, or null when its verb has no صرف yet. */
  function sarfFor(segs, word, gloss) {
    var sarf = window.MQ_SARF;
    var i = sarf && segs ? segs.findIndex(function (x) { return x[2] === "V" && x[1] === 0; }) : -1;
    var seg = i >= 0 ? segs[i] : null;
    // A root and باب can hold two verbs (حَزِنَ, حَزَنَ); the tapped letters say which.
    var key = seg ? sarf.pickVerb(segs, i) : "";
    if (!key || !sarf.verbs[key]) return null;
    return {
      key: key, verb: sarf.verbs[key], seg: seg, word: word, gloss: gloss || "",
      passive: segPassive(seg) && !!sarf.verbs[key].pass,
      tense: seg[3] === "PERF" ? "past" : "pres",
      tab: "six"
    };
  }

  function segPassive(seg) {
    return String(seg[6] || "").split(",").indexOf("PASS") !== -1;
  }

  function sarfSlot(tense, pgn, passive) {
    return (tense === "past" ? "PERF" : "IMPF") + "|" + pgn + "|" + (passive ? "PASS" : "");
  }

  /** How often the Quran uses the slots that start with prefix ("PERF|" counts every person). */
  function sarfCount(counts, prefix, active) {
    var n = 0;
    Object.keys(counts).forEach(function (k) {
      if (k.indexOf(prefix) === 0 && !(active && /\|PASS$/.test(k))) n += counts[k].length;
    });
    return n;
  }

  function sarfTimes(n) {
    return "<span class=\"sarf-n\">" + (n ? "\u00D7" + n : "\u0642\u0631\u0622\u0646 \u0645\u06CC\u06BA \u0646\u06C1\u06CC\u06BA") + "</span>";
  }

  function sarfSixHtml(st, counts) {
    var names = ["\u0645\u0627\u0636\u06CC", "\u0645\u0636\u0627\u0631\u0639", "\u0627\u0645\u0631",
      "\u0645\u0635\u062F\u0631", "\u0627\u0633\u0645 \u0641\u0627\u0639\u0644", "\u0627\u0633\u0645 \u0645\u0641\u0639\u0648\u0644"];
    var tally = [sarfCount(counts, "PERF|", true), sarfCount(counts, "IMPF|", true), sarfCount(counts, "IMPV|", true),
      sarfCount(counts, "VN"), sarfCount(counts, "ACT_PCPL"), sarfCount(counts, "PASS_PCPL")];
    var lit = { PERF: 0, IMPF: 1, IMPV: 2 }[st.seg[3]];
    var ur = window.MQ_SARF.sixUrdu(st.verb);
    return "<div class=\"sarf-six\">" + names.map(function (name, i) {
      var ar = st.verb.six[i];
      return "<div class=\"sarf-c" + (i === lit && !st.passive ? " sel" : "") + (tally[i] ? " q" : " gen") + "\">" +
        "<span class=\"sarf-k\">" + name + "</span>" +
        "<span class=\"sarf-f\" lang=\"ar\">" + escapeHtml(ar || "\u2014") + "</span>" +
        "<span class=\"sarf-u\">" + escapeHtml(ur[i]) + "</span>" + (ar ? sarfTimes(tally[i]) : "") +
        "</div>";
    }).join("") + "</div>";
  }

  /** B2: غائب · حاضر · متکلم, each واحد / تثنیہ / جمع by مذکر / مؤنث; one tense at a time. */
  function sarfGridHtml(st, counts) {
    var rows = window.MQ_SARF.table(st.verb, st.tense, st.passive);
    var tapped = st.passive === segPassive(st.seg) && st.seg[3] === (st.tense === "past" ? "PERF" : "IMPF")
      ? window.MQ_SARF.pgnOf(st.seg) : "";
    function cell(i, wide) {
      var r = rows[i];
      var n = (counts[sarfSlot(st.tense, r.pgn, st.passive)] || []).length;
      return "<div class=\"sarf-c" + (r.pgn === tapped ? " sel" : "") + (n ? " q" : " gen") + (wide ? " wide" : "") + "\">" +
        "<span class=\"sarf-f\" lang=\"ar\">" + escapeHtml(r.ar) + "</span>" +
        "<span class=\"sarf-u\">" + escapeHtml(r.ur) + "</span>" + (n ? sarfTimes(n) : "") + "</div>";
    }
    var NUM = ["\u0648\u0627\u062D\u062F", "\u062A\u062B\u0646\u06CC\u06C1", "\u062C\u0645\u0639"];
    function block(title, base) {
      var html = "<div class=\"sarf-blk\"><div class=\"sarf-h\">" + title + "</div>" +
        "<span></span><span class=\"sarf-colh\">\u0645\u0630\u06A9\u0631</span><span class=\"sarf-colh\">\u0645\u0624\u0646\u062B</span>";
      for (var j = 0; j < 3; j++) html += "<span class=\"sarf-num\">" + NUM[j] + "</span>" + cell(base + j) + cell(base + 3 + j);
      return html + "</div>";
    }
    // The مجہول only where the Quran reads this verb that way.
    var hasPassive = st.passive || Object.keys(counts).some(function (k) { return /\|PASS$/.test(k); });
    var voice = st.verb.pass && hasPassive
      ? "<div class=\"sarf-seg\" role=\"group\">" +
          sarfSegBtn("voice", "act", "\u0645\u0639\u0631\u0648\u0641", !st.passive) +
          sarfSegBtn("voice", "pass", "\u0645\u062C\u06C1\u0648\u0644", st.passive) + "</div>"
      : "";
    return "<div class=\"sarf-seg\" role=\"group\">" +
        sarfSegBtn("tense", "past", "\u0645\u0627\u0636\u06CC", st.tense === "past") +
        sarfSegBtn("tense", "pres", "\u0645\u0636\u0627\u0631\u0639", st.tense === "pres") + "</div>" + voice +
      block("\u063A\u0627\u0626\u0628", 0) + block("\u062D\u0627\u0636\u0631", 6) +
      "<div class=\"sarf-blk\"><div class=\"sarf-h\">\u0645\u062A\u06A9\u0644\u0645</div>" +
        "<span class=\"sarf-num\">\u0648\u0627\u062D\u062F</span>" + cell(12, true) +
        "<span class=\"sarf-num\">\u062C\u0645\u0639</span>" + cell(13, true) + "</div>";
  }

  /** Every ayah that reads the tapped form: same tense, person and voice. */
  function sarfAyatHtml(list) {
    if (!list.length) return "<p class=\"sarf-empty\">\u2014</p>";
    return "<ol class=\"sarf-ayat\">" + list.map(function (hit) {
      return "<li><span class=\"sarf-ref\" dir=\"ltr\">" + escapeHtml(hit[0].split(":").slice(0, 2).join(":")) + "</span>" +
        "<span class=\"sarf-f\" lang=\"ar\">" + escapeHtml(hit[1]) + "</span></li>";
    }).join("") + "</ol>";
  }

  function sarfSegBtn(kind, value, label, on) {
    return "<button type=\"button\" data-" + kind + "=\"" + value + "\" aria-pressed=\"" + on + "\"" +
      (on ? " class=\"on\"" : "") + ">" + label + "</button>";
  }

  function renderSarfSheet(st, counts) {
    var labels = window.MQ_MORPH_UR;
    var seg = st.seg;
    var bab = labels ? labels.verbForm[st.key.split("|")[1].replace(/#.*/, "")] : "";
    var pgn = labels ? labels.describePgn(seg[4] || "") : "";
    var mine = counts[seg[3] + "|" + window.MQ_SARF.pgnOf(seg) + "|" + (segPassive(seg) ? "PASS" : "")] || [];
    var tense = { PERF: "\u0641\u0639\u0644 \u0645\u0627\u0636\u06CC", IMPF: "\u0641\u0639\u0644 \u0645\u0636\u0627\u0631\u0639", IMPV: "\u0641\u0639\u0644 \u0627\u0645\u0631" }[seg[3]] || "";
    var body = st.tab === "six" ? sarfSixHtml(st, counts) : st.tab === "grid" ? sarfGridHtml(st, counts) : sarfAyatHtml(mine);
    sarfSheetEl.innerHTML =
      "<div class=\"sarf-grab\" aria-hidden=\"true\"></div>" +
      "<div class=\"sarf-head\">" +
        "<span class=\"sarf-word\" lang=\"ar\">" + escapeHtml(st.word) + "</span>" +
        (st.gloss ? "<span class=\"sarf-gloss\" lang=\"ur\">" + escapeHtml(st.gloss) + "</span>" : "") +
        "<button type=\"button\" class=\"sarf-close\" aria-label=\"" + i18n("settings.close") + "\">\u2715</button>" +
      "</div>" +
      "<div class=\"sarf-meta\" lang=\"ur\">" + escapeHtml(bab) + " \u2022 \u0645\u0627\u062F\u06C1 " +
        "<span class=\"sarf-root\" lang=\"ar\">" + escapeHtml(seg[5].split("").join(" ")) + "</span> \u00B7 " +
        escapeHtml(tense + (st.passive ? " \u0645\u062C\u06C1\u0648\u0644" : "") + " \u00B7 " + pgn) + "</div>" +
      "<div class=\"sarf-seg sarf-tabs\" role=\"group\">" +
        sarfSegBtn("tab", "six", "\u0635\u0631\u0641 \u0635\u063A\u06CC\u0631", st.tab === "six") +
        sarfSegBtn("tab", "grid", "14 \u0635\u06CC\u063A\u06D2", st.tab === "grid") +
        sarfSegBtn("tab", "ayat", "\u0642\u0631\u0622\u0646 \u0645\u06CC\u06BA \u00D7" + mine.length, st.tab === "ayat") +
      "</div>" +
      "<div class=\"sarf-body\" lang=\"ur\">" + body + "</div>" +
      "<p class=\"sarf-draft\" lang=\"ur\">\u0627\u0631\u062F\u0648 \u0642\u0627\u0639\u062F\u06D2 \u0633\u06D2 \u0628\u0646\u06CC \u06C1\u06D2\u060C \u0627\u0628\u06BE\u06CC \u062C\u0627\u0646\u0686\u06CC \u0646\u06C1\u06CC\u06BA \u06AF\u0626\u06CC (\u0645\u0633\u0648\u062F\u06C1)</p>";
  }

  function openSarfSheet() {
    var st = popSarf;
    if (!st) return;
    if (!sarfSheetEl) {
      sarfSheetEl = document.createElement("dialog");
      sarfSheetEl.id = "sarf-sheet";
      sarfSheetEl.dir = "rtl";
      sarfSheetEl.addEventListener("click", function (e) {
        // A tap on the dimmed page around the sheet lands on the dialog itself.
        if (e.target === sarfSheetEl || e.target.closest(".sarf-close")) return sarfSheetEl.close();
        var b = e.target.closest("button[data-tab], button[data-tense], button[data-voice]");
        if (!b || !sarfSheetEl.state) return;
        var s = sarfSheetEl.state;
        if (b.dataset.tab) s.tab = b.dataset.tab;
        if (b.dataset.tense) s.tense = b.dataset.tense;
        if (b.dataset.voice) s.passive = b.dataset.voice === "pass";
        renderSarfSheet(s, sarfCounts[s.key] || {});
      });
      document.body.appendChild(sarfSheetEl);
    }
    hideWordPopover();
    getSarfCounts().then(function (all) {
      sarfSheetEl.state = Object.assign({}, st);
      renderSarfSheet(sarfSheetEl.state, all[st.key] || {});
      if (!sarfSheetEl.open) sarfSheetEl.showModal();
      sarfSheetEl.scrollTop = 0;
    });
  }

  /* ------------------------------------------------------------------ */
  /* مادّہ: a word's root, from the Urdu root dictionary (قرآنی مادّوں کی  */
  /* لغت, Muhammad Rizwan Zubair) in asset/roots.json, built by           */
  /* scripts/build-root-dictionary.js. A gold tag under each word-by-word */
  /* cell, a strip under the grammar parts; either opens the full entry.  */
  /* ------------------------------------------------------------------ */

  var ROOTS_SOURCE_URL = "https://www.rizwanzubair.net/quran-arabic-grammar/quranic-root-words";
  // root -> [Quran words, short meaning, longer meaning, full entry]
  var rootDict = null;
  var rootDictPending = null;
  var rootSheetEl = null;
  // On unless switched off in settings; off, no tag or strip shows and nothing is fetched.
  var ROOTS_PREF_KEY = "mq_pref_roots";

  function rootsEnabled() {
    return store.get(ROOTS_PREF_KEY) !== "false";
  }

  function getRootDictionary() {
    if (!rootsEnabled()) return Promise.resolve(null);
    if (rootDict) return Promise.resolve(rootDict);
    if (rootDictPending) return rootDictPending;
    rootDictPending = fetch("asset/roots.json").then(function (res) {
      return res.ok ? res.json() : {};
    }).catch(function () { return {}; }).then(function (map) {
      rootDict = map;
      return map;
    });
    return rootDictPending;
  }

  function wordRootSeg(segs) {
    return segs && segs.filter(function (s) { return s[5]; })[0];
  }

  /** The word's root when the dictionary has an entry for it (ٱللَّهِ → أله). */
  function wordRoot(segs) {
    var seg = wordRootSeg(segs);
    return seg && rootsEnabled() && rootDict && rootDict[seg[5]] ? seg[5] : "";
  }

  /** The root as the dictionary heads it (ک ت ب), in Urdu letters rather than the corpus's ك. */
  function rootLetters(root) {
    var head = /\x01h([^\x02]*)\x02/.exec(rootDict[root][3]);
    return head ? head[1].trim() : root.split("").join(" ");
  }

  /** The gold tag under a word-by-word cell: its root and a few words of its own meaning. */
  function rootTagHtml(root, segs) {
    var own = rootMeaningFor(root, wordRootSeg(segs)).split(/[،؛(:]/)[0].trim();
    return "<button type=\"button\" class=\"root-tag\" data-root=\"" + escapeHtml(root) + "\" data-row=\"" +
      rootRowFor(root, wordRootSeg(segs)) + "\" lang=\"ur\">" +
      "<span class=\"root-tag-ar\" lang=\"ar\">" + escapeHtml(rootLetters(root)) + "</span>" +
      "<span class=\"root-tag-ur\">" + (own || escapeHtml(rootDict[root][1])) + "</span></button>";
  }

  /** The strip under a word's grammar parts: its root, its first meaning, the full entry. */
  function rootStripHtml(segs) {
    var root = wordRoot(segs);
    if (!root) return "";
    var r = rootDict[root];
    return "<div class=\"root-strip\" lang=\"ur\" dir=\"rtl\">" +
      "<div class=\"root-strip-head\"><span class=\"root-strip-ar\" lang=\"ar\">" + escapeHtml(rootLetters(root)) + "</span>" +
        "<span class=\"root-strip-k\">مادّہ · قرآن میں ×" + r[0] + "</span></div>" +
      "<div class=\"root-strip-ur\">" + (rootMeaningFor(root, wordRootSeg(segs)) || escapeHtml(r[2])) + "</div>" +
      "<button type=\"button\" class=\"root-more\" data-root=\"" + escapeHtml(root) + "\" data-row=\"" +
        rootRowFor(root, wordRootSeg(segs)) + "\">پوری تفصیل</button>" +
      "</div>";
  }

  /*
   * An entry as a table of boxes, one per word the root makes: the word and its type on one
   * side, its meaning and Urdu notes on the other, its ayat underneath. Each line of an entry
   * is "word: meaning"; a line that also defines a second word after "؛" (اَرَابَ …؛ مُرِيْبٌ …)
   * gets a box for each. A line with no ":" keeps one full-width box, and a line that is only
   * an Urdu note (اردو میں اس مادے سے …, a verse of Iqbal) goes under the table.
   */
  var ROOT_PIECE = /\x01([a-z])([^\x02]*)\x02|\((?:[^()\x01]|\x01[a-z][^\x02]*\x02)*\)|\[[^\]\x01]*\]|[^\x01([]+|[\s\S]/g;
  // "؛" then a word (with its plural, and a bracketed note) and the ":" that defines it.
  var ROOT_NEXT_WORD = /؛\s*(?=(?:\x01[as][^\x02]*\x02\s*)+(?:\((?:[^()\x01]|\x01[a-z][^\x02]*\x02)*\)\s*)?:)/;

  function rootPieces(text) {
    var out = [];
    text.replace(ROOT_PIECE, function (m, kind, inner) {
      out.push(kind ? { k: kind, t: inner } : { k: "", t: m });
    });
    return out;
  }

  function rootRich(text) {
    return escapeHtml(text).replace(/\x01([a-z])/g, "<span class=\"rd-$1\">").replace(/\x02/g, "</span>");
  }

  /** Where a line's word ends: its first ":" outside marked pieces and brackets, or -1. */
  function rootLineColon(line) {
    var depth = 0;
    var inPiece = false;
    for (var i = 0; i < line.length; i++) {
      var c = line[i];
      if (c === "\x01") inPiece = true;
      else if (c === "\x02") inPiece = false;
      else if (!inPiece && c === "(") depth++;
      else if (!inPiece && c === ")") depth = Math.max(0, depth - 1);
      else if (!inPiece && !depth && c === ":") return i;
    }
    return -1;
  }

  /** One box: { word, type, meaning, notes[], ayat[[ayah, ref]] }, as HTML. */
  function rootRowParts(head, body) {
    var word = "";
    var types = [];
    rootPieces(head).forEach(function (p) {
      if (p.k === "h") return;
      if (p.k === "v") types.push("<span class=\"rs-bab\">" + escapeHtml(/رباعی/.test(p.t) ? p.t : "باب " + p.t) + "</span>");
      else if (p.k === "a" || p.k === "s") word += rootRich("\x01" + p.k + p.t + "\x02");
      else if (/^\[/.test(p.t)) word += "<span class=\"rd-a\">" + escapeHtml(p.t.slice(1, -1)) + "</span>";
      else if (/^\(/.test(p.t)) types.push(rootRich(p.t.slice(1, -1)));
      else if (/[ء-ۿ]/.test(p.t)) types.push(escapeHtml(p.t.trim()));
    });
    var meaning = "";
    var notes = [];
    var ayat = [];
    rootPieces(body).forEach(function (p) {
      if (p.k === "q") ayat.push([p.t, ""]);
      else if (p.k === "r" && ayat.length) ayat[ayat.length - 1][1] = p.t.replace(/[()]/g, "").trim();
      else if (p.k === "u") notes.push(escapeHtml(p.t.replace(/^\(|\)$/g, "")));
      // A bracket can hold a marked word of its own: (\x01aأَبُو الْخَيْرِ\x02).
      else meaning += rootRich(p.k ? "\x01" + p.k + p.t + "\x02" : p.t);
    });
    // Pulling the notes and ayat out leaves their commas and semicolons behind.
    meaning = meaning.replace(/\s+/g, " ")
      .replace(/\s+([؛،۔])/g, "$1")
      .replace(/([؛،])(?:\s*[؛،])+/g, "$1")
      .replace(/۔\s*[؛،]/g, "۔")
      .replace(/^[\s؛،:۔]+|[\s؛،:]+$/g, "");
    return { word: word, type: types.join(" · "), meaning: meaning, notes: notes, ayat: ayat };
  }

  function rootRowHtml(row, mine) {
    var side = row.word || row.type
      ? "<div class=\"rs-word\"><span lang=\"ar\">" + row.word + "</span>" +
          (row.type ? "<span class=\"rs-type\">" + row.type + "</span>" : "") + "</div>"
      : "";
    return "<div class=\"rs-row" + (mine ? " rs-mine" : "") + "\"><div class=\"rs-main" + (side ? "" : " rs-wide") + "\">" + side +
        "<div class=\"rs-mean\">" + (row.meaning ? "<div>" + row.meaning + "</div>" : "") +
          row.notes.map(function (n) { return "<div class=\"rs-ur\">" + n + "</div>"; }).join("") +
        "</div></div>" +
      row.ayat.map(function (a) {
        return "<div class=\"rs-ayah\"><span class=\"rd-q\" lang=\"ar\">" + escapeHtml(a[0]) + "</span>" +
          (a[1] ? "<span class=\"rs-ref\">" + escapeHtml(a[1]) + "</span>" : "") + "</div>";
      }).join("") + "</div>";
  }

  /** An entry's boxes and the Urdu-only notes that go under them. */
  function rootRows(entry) {
    var rows = [];
    var tail = [];
    entry.split("\n").forEach(function (line) {
      var pieces = rootPieces(line).filter(function (p) { return p.k ? p.k !== "h" : p.t.trim(); });
      if (!pieces.length) return;
      if (pieces.every(function (p) { return p.k === "u"; })) {
        tail.push("<p class=\"rs-note\">" + escapeHtml(pieces.map(function (p) { return p.t; }).join(" ")) + "</p>");
        return;
      }
      var rest = line;
      // A line that is only the root and a note ("(ثلاثی مجرد استعمال نہیں ہوتا)") has no ":".
      if (rootLineColon(rest) === -1) return rows.push(rootRowParts("", rest));
      while (rest) {
        var at = rootLineColon(rest);
        if (at === -1) break;
        var body = rest.slice(at + 1);
        var next = ROOT_NEXT_WORD.exec(body);
        rows.push(rootRowParts(rest.slice(0, at), next ? body.slice(0, next.index) : body));
        rest = next ? body.slice(next.index + next[0].length) : "";
      }
    });
    return { rows: rows, tail: tail };
  }

  /** The entry as boxes; box `mine` (the tapped word's) is marked. */
  function rootEntryHtml(entry, mine) {
    var e = rootRows(entry);
    return "<div class=\"rs-cols\" aria-hidden=\"true\"><span>لفظ</span><span>معنی</span></div>" +
      e.rows.map(function (r, i) { return rootRowHtml(r, i === mine); }).join("") + e.tail.join("");
  }

  /** Bare letters, so تَّكَاثُرُ and تَكَاثُرًا compare equal. */
  function rootSkeleton(t) {
    return t.replace(/<[^>]+>/g, "").replace(/[أإآٱٰ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
      .replace(/[^ء-ي\s]/g, "").split(/\s+/).map(function (w) { return w.replace(/ا$/, ""); });
  }

  /**
   * The meaning of this word's own box in its root's entry, not the root's first meaning:
   * التَّكَاثُرُ gets تفاعل's "کثرت میں ایک دوسرے سے آگے بڑھنے کا مقابلہ کرنا", not كَثُرَ's.
   * A box whose word has the same letters wins, then one of the same باب; else "" (first meaning).
   */
  var rootMeaningCache = {};
  function rootMeaningFor(root, seg) {
    var at = rootRowFor(root, seg);
    return at > 0 ? rootRows(rootDict[root][3]).rows[at].meaning.replace(/<[^>]+>/g, "").split("۔")[0].trim() : "";
  }

  /** Which box of the root's entry is this word's, or -1. */
  function rootRowFor(root, seg) {
    var key = root + "|" + seg[0] + "|" + (seg[6] || "");
    if (key in rootMeaningCache) return rootMeaningCache[key];
    var rows = rootRows(rootDict[root][3]).rows;
    var word = rootSkeleton(seg[0])[0];
    var labels = window.MQ_MORPH_UR;
    var derived = labels ? Object.keys(labels.verbForm).filter(function (f) { return f !== "VF1"; }) : [];
    var babsOf = function (flags) {
      return derived.filter(function (f) { return flags.indexOf(labels.verbForm[f]) !== -1; });
    };
    var babs = babsOf(String(seg[6] || "").split(",").map(function (f) { return labels && labels.verbForm[f]; }));
    var rowBabs = function (r) {
      return derived.filter(function (f) { return r.type.replace(/[()]/g, "").indexOf(labels.verbForm[f]) !== -1; });
    };
    // Same letters is not enough across ابواب: يَرَى (ثلاثی) is not أَرَى يُرِي (افعال).
    var row = rows.filter(function (r) {
      return rootSkeleton(r.word).indexOf(word) !== -1 && (babs.length || !rowBabs(r).length);
    })[0] || rows.filter(function (r) {
      return rowBabs(r).some(function (f) { return babs.indexOf(f) !== -1; });
    })[0];
    return (rootMeaningCache[key] = rows.indexOf(row));
  }

  function openRootSheet(root, mine) {
    getRootDictionary().then(function (dict) {
      var r = dict && dict[root];
      if (!r) return;
      if (!rootSheetEl) {
        rootSheetEl = document.createElement("dialog");
        rootSheetEl.id = "root-sheet";
        rootSheetEl.dir = "rtl";
        rootSheetEl.addEventListener("click", function (e) {
          // A tap on the dimmed page around the sheet lands on the dialog itself.
          if (e.target === rootSheetEl || e.target.closest(".sarf-close")) rootSheetEl.close();
        });
        document.body.appendChild(rootSheetEl);
      }
      hideWordPopover();
      rootSheetEl.innerHTML =
        "<div class=\"sarf-grab\" aria-hidden=\"true\"></div>" +
        "<div class=\"sarf-head\">" +
          "<span class=\"root-sheet-ar\" lang=\"ar\">" + escapeHtml(rootLetters(root)) + "</span>" +
          "<button type=\"button\" class=\"sarf-close\" aria-label=\"" + i18n("settings.close") + "\">✕</button>" +
        "</div>" +
        "<div class=\"sarf-meta\" lang=\"ur\">مادّہ · قرآن میں ×" + r[0] + "</div>" +
        "<div class=\"root-entry\" lang=\"ur\">" + rootEntryHtml(r[3], mine) + "</div>" +
        "<p class=\"root-source\" dir=\"ltr\"><a href=\"" + ROOTS_SOURCE_URL + "\" target=\"_blank\" rel=\"noopener\">" +
          "قرآنی مادّوں کی لغت — Muhammad Rizwan Zubair</a></p>";
      if (!rootSheetEl.open) rootSheetEl.showModal();
      rootSheetEl.scrollTop = 0;
      var m = rootSheetEl.querySelector(".rs-mine");
      if (m) m.scrollIntoView({ block: "center" });
    });
  }

  function syncToolbarTransport() {
    var btn = document.getElementById("toolbar-play-pause-btn");
    var icon = document.getElementById("toolbar-transport-icon");
    if (!btn || !icon) return;
    var gi = mqPlayback.activeGlobalIndex;
    var has = gi != null && data[gi];
    btn.disabled = !has;
    if (!has) {
      icon.innerHTML = PLAY_SVG;
      btn.setAttribute("aria-label", i18n("dock.playPause"));
      return;
    }
    var a = mqPlayback.el;
    var paused = !a || a.paused;
    icon.innerHTML = paused ? PLAY_SVG : PAUSE_SVG;
    btn.setAttribute("aria-label", i18n(paused ? "card.play" : "card.pause"));
  }

  function setMediaPlaybackState(state) {
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.playbackState = state;
    } catch (e) {
      // Ignore unsupported playback state assignment.
    }
  }

  function setNowPlayingMetadata(row, audio) {
    if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return;

    var title = i18n("notify.title", { para: row.para, ruku: rukuLabel(row) });
    var artist = i18n("notify.artist", { surah: surahLabel(row), verses: row.verses });

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: title,
        artist: artist,
        album: "Understand The Quran",
        artwork: [
          { src: "./icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "./icon-512.png", sizes: "512x512", type: "image/png" }
        ]
      });

      navigator.mediaSession.setActionHandler("play", function () { audio.play(); });
      navigator.mediaSession.setActionHandler("pause", function () { audio.pause(); });
      navigator.mediaSession.setActionHandler("stop", function () {
        audio.pause();
        audio.currentTime = 0;
      });
      navigator.mediaSession.setActionHandler("seekbackward", function (details) {
        var offset = (details && details.seekOffset) ? details.seekOffset : 10;
        audio.currentTime = Math.max(0, audio.currentTime - offset);
      });
      navigator.mediaSession.setActionHandler("seekforward", function (details) {
        var offset = (details && details.seekOffset) ? details.seekOffset : 10;
        audio.currentTime = Math.min(audio.duration || audio.currentTime, audio.currentTime + offset);
      });
      navigator.mediaSession.setActionHandler("seekto", function (details) {
        if (!details || typeof details.seekTime !== "number") return;
        audio.currentTime = details.seekTime;
      });
      if (audio.duration && isFinite(audio.duration)) {
        try {
          navigator.mediaSession.setPositionState({
            duration: audio.duration,
            playbackRate: audio.playbackRate || 1,
            position: audio.currentTime
          });
        } catch (e) { /* ignore */ }
      }
    } catch (e) {
      // Ignore unsupported Media Session handlers on some browsers.
    }
  }

  function stopMediaSessionKeepalive() {
    if (mediaSessionKeepaliveTimer != null) {
      clearInterval(mediaSessionKeepaliveTimer);
      mediaSessionKeepaliveTimer = null;
    }
  }

  /**
   * Mobile OS often drops lock-screen / notification media controls while paused.
   * Re-apply metadata, handlers, position, and playbackState so controls stay available.
   */
  function pulseMediaSessionIfActive() {
    if (!("mediaSession" in navigator)) return;
    var a = mqPlayback.el;
    var gi = mqPlayback.activeGlobalIndex;
    if (!a || gi == null || !data[gi]) return;
    setMediaPlaybackState(a.paused ? "paused" : "playing");
    setNowPlayingMetadata(data[gi], a);
  }

  function startPausedMediaSessionKeepalive() {
    stopMediaSessionKeepalive();
    mediaSessionKeepaliveTimer = setInterval(function () {
      if (!mqPlayback.el || mqPlayback.activeGlobalIndex == null || !mqPlayback.el.paused) {
        stopMediaSessionKeepalive();
        return;
      }
      pulseMediaSessionIfActive();
    }, 22000);
  }

  var MEDIA_NOTIF_PREF_KEY = "mq_pref_media_notif";

  function getPersistentMediaNotifPref() {
    return store.get(MEDIA_NOTIF_PREF_KEY) === "true";
  }

  function setPersistentMediaNotifPref(on) {
    if (on) store.set(MEDIA_NOTIF_PREF_KEY, "true");
    else {
      store.set(MEDIA_NOTIF_PREF_KEY, "false");
      closePersistentMediaNotification();
    }
  }

  function postMediaNotificationToSw(payload) {
    if (!("serviceWorker" in navigator)) return;
    var c = navigator.serviceWorker.controller;
    if (c) {
      c.postMessage(payload);
      return;
    }
    navigator.serviceWorker.ready.then(function (reg) {
      if (reg.active) reg.active.postMessage(payload);
    });
  }

  function closePersistentMediaNotification() {
    postMediaNotificationToSw({ type: "MQ_MEDIA_NOTIF_CLOSE" });
  }

  function updatePersistentMediaNotification() {
    if (!getPersistentMediaNotifPref()) return;
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    var gi = mqPlayback.activeGlobalIndex;
    var a = mqPlayback.el;
    if (gi == null || !data[gi] || !a) {
      closePersistentMediaNotification();
      return;
    }
    var row = data[gi];
    var title = i18n("notify.swTitle", { para: row.para, ruku: rukuLabel(row) });
    var line = i18n(a.paused ? "notify.pausedLine" : "notify.playingLine", { surah: surahLabel(row), verses: row.verses });
    postMediaNotificationToSw({
      type: "MQ_MEDIA_NOTIF_SHOW",
      title: title,
      body: line,
      playing: !a.paused,
      // The worker has no word list of its own; it labels its button with these.
      playLabel: i18n("card.play"),
      pauseLabel: i18n("card.pause")
    });
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", function (e) {
      var d = e.data;
      if (!d || d.type !== "MQ_MEDIA_CONTROL") return;
      var a = mqPlayback.el;
      if (!a || mqPlayback.activeGlobalIndex == null) return;
      if (d.action === "play") {
        a.play().catch(function () {});
      } else if (d.action === "pause") {
        a.pause();
      }
    });
  }

  window.addEventListener("pagehide", function () {
    if (mqPlayback.el && mqPlayback.activeGlobalIndex != null) savePlaybackPersist();
  });

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible" && mqPlayback.el && mqPlayback.activeGlobalIndex != null && mqPlayback.el.paused) {
      pulseMediaSessionIfActive();
    }
    syncScreenWakeLock();
  });
  syncScreenWakeLock();

  window.addEventListener("focus", function () {
    if (mqPlayback.el && mqPlayback.activeGlobalIndex != null && mqPlayback.el.paused) {
      pulseMediaSessionIfActive();
    }
  });

  paraSelect.addEventListener("change", function () {
    renderTable({ scrollBasePara: tableRenderedPara });
    syncParaStepButtons();
  });

  /**
   * Step one para at a time. `paraSelect` only lists paras that survive the current filter,
   * so stepping walks the visible options rather than 1..30 -- otherwise "next" could land
   * on a para the dropdown will not show.
   */
  var paraPrevBtn = document.getElementById("para-prev");
  var paraNextBtn = document.getElementById("para-next");

  /** The paras, or in surah mode the surahs, the arrows walk through. */
  function stepValues() {
    return surahMode()
      ? surahFirstRows().map(function (r) { return String(r.surahNumber); })
      : Array.prototype.map.call(paraSelect.options, function (o) { return o.value; });
  }

  function syncParaStepButtons() {
    if (!paraPrevBtn || !paraNextBtn) return;
    var vals = stepValues();
    var at = vals.indexOf(surahMode() ? String(currentSurah) : paraSelect.value);
    paraPrevBtn.disabled = at <= 0;
    paraNextBtn.disabled = at < 0 || at >= vals.length - 1;
  }

  function stepPara(delta) {
    var vals = stepValues();
    var next = vals[vals.indexOf(surahMode() ? String(currentSurah) : paraSelect.value) + delta];
    if (!next) return;
    var basePara = tableRenderedPara;
    if (surahMode()) setSurah(next); else paraSelect.value = next;
    renderTable({ scrollBasePara: basePara });
    syncParaStepButtons();
  }

  if (paraPrevBtn) paraPrevBtn.addEventListener("click", function () { stepPara(-1); });
  if (paraNextBtn) paraNextBtn.addEventListener("click", function () { stepPara(1); });

  tbody.addEventListener("click", function (e) {
    if (!e.target.closest) return;
    if (handleTimingEditorClick(e.target)) return;
    var promptBtn = e.target.closest(".ayat-prompt");
    if (promptBtn) {
      copyLlmPrompt(promptBtn);
      return;
    }
    var sarfBtn = e.target.closest(".wt-card .wpop-sarf");
    if (sarfBtn) {
      popSarf = wordTableSarf[sarfBtn.dataset.ref] || null;
      openSarfSheet();
      return;
    }
    var rootBtn = e.target.closest(".root-tag, .root-more");
    if (rootBtn) {
      openRootSheet(rootBtn.dataset.root, Number(rootBtn.dataset.row));
      return;
    }
    var wordEl = e.target.closest(".ayah-word");
    if (wordEl) {
      openWordFromElement(wordEl);
      return;
    }
    var reportBtn = e.target.closest(".ayah-report");
    if (reportBtn) {
      openReportForm(reportBtn);
      return;
    }
    var glossBtn = e.target.closest(".ayah-gloss-toggle");
    if (glossBtn) {
      toggleAyahGloss(glossBtn);
      return;
    }
    var ayahPlay = e.target.closest(".ayah-play");
    if (ayahPlay) {
      activateAyatItem(ayahPlay);
      return;
    }
    var btn = e.target.closest(".verses-toggle");
    if (!btn) return;
    var tr = btn.closest("tr[data-global-index]");
    if (tr) toggleAyat(tr.dataset.globalIndex);
  });

  tbody.addEventListener("change", function (e) {
    if (!e.target.closest) return;
    var input = e.target.closest(".tm-input");
    if (input) commitTimingInput(input);
  });

  tbody.addEventListener("keydown", function (e) {
    if (!e.target.closest) return;
    var input = e.target.closest(".tm-input");
    if (!input) return;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();          // the caret and the page both want these otherwise
      nudgeTimingInput(input, e.key === "ArrowUp" ? 1 : -1, e);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      commitTimingInput(input);
    }
  });

  document.addEventListener("click", function (e) {
    if (!wordPopoverEl || wordPopoverEl.hidden) return;
    if (e.target.closest && (e.target.closest("#ayah-word-pop") || e.target.closest(".ayah-word"))) return;
    hideWordPopover();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") hideWordPopover();
  });
  window.addEventListener("scroll", function () { hideWordPopover(); }, true);

  // Recordings were once uploaded from here with a GitHub token kept in localStorage; the
  // feature is gone, so a token left behind by it is cleared rather than kept lying around.
  try { store.remove("gh_token"); } catch (e) { /* storage blocked: nothing kept */ }

  // Settings modal
  var settingsModal = document.getElementById("settings-modal");
  var settingsBtn = document.getElementById("settings-btn");
  var settingsCloseBtn = document.getElementById("settings-close-btn");
  var settingsBackdrop = document.getElementById("settings-modal-backdrop");
  var roleUserBtn = document.getElementById("role-user-btn");
  var roleAdminBtn = document.getElementById("role-admin-btn");
  var roleBadge = document.getElementById("role-badge");
  var wordMeaningsRow = document.getElementById("word-meanings-row");
  var userStatsRow = document.getElementById("user-stats-row");
  var userStatsEl = document.getElementById("user-stats");
  var userStats = null; // last /stats reply, redrawn on language switch

  function renderUserStats() {
    if (!userStats) return;
    var lines = [i18n("settings.userStatsTotals", {
      today: userStats.today, week: userStats.last7days, month: userStats.last30days, all: userStats.allTime
    })];
    userStats.byDay.slice(0, 7).forEach(function (d) {
      lines.push(i18n("settings.userStatsDay", { day: d.day, n: d.users }));
    });
    userStatsEl.textContent = lines.join("\n");
  }

  /** Admin only: unique users from the counter (see countUser at the end). */
  function loadUserStats() {
    userStatsEl.textContent = i18n("settings.userStatsLoading");
    fetch(USER_COUNTER + "/stats").then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (s) {
      userStats = s;
      renderUserStats();
    }).catch(function () {
      userStats = null;
      userStatsEl.textContent = i18n("settings.userStatsFailed");
    });
  }
  var glossSwitchRow = document.getElementById("gloss-switch-row");
  var prefMediaNotif = document.getElementById("pref-media-notification");
  var wordMeaningsGroup = document.getElementById("word-meanings-group");
  var prefTranslation = document.getElementById("pref-translation");
  var prefReportFlag = document.getElementById("pref-report-flag");
  var ayahWordsGroup = document.getElementById("ayah-words-group");
  var prefWordSound = document.getElementById("pref-word-sound");
  var prefRoots = document.getElementById("pref-roots");
  var prefAyahGlossSwitch = document.getElementById("pref-ayah-gloss-switch");
  var aiPromptRow = document.getElementById("ai-prompt-row");
  var timingEditorRow = document.getElementById("timing-editor-row");
  var prefTimingEditor = document.getElementById("pref-timing-editor");
  var prefAiPrompt = document.getElementById("pref-ai-prompt");
  var timingSaveBar = document.getElementById("timing-save-bar");
  var timingSaveBarBtn = document.getElementById("timing-save-btn");
  var timingSaveBarCount = document.getElementById("timing-save-count");
  var mediaNotifHint = document.getElementById("media-notif-hint");
  var playbackModeGroup = document.getElementById("playback-mode-group");
  var ayahRepeatGroup = document.getElementById("ayah-repeat-group");
  var speedSelect = document.getElementById("default-speed-select");
  var themeModeGroup = document.getElementById("theme-mode-group");
  var fontSmallerBtn = document.getElementById("font-smaller-btn");
  var fontLargerBtn = document.getElementById("font-larger-btn");
  var fontResetBtn = document.getElementById("font-reset-btn");
  var fontSizeValue = document.getElementById("font-size-value");
  var mushafScriptGroup = document.getElementById("mushaf-script-group");

  /** Lights the script on screen, which is the saved choice unless that one is still loading
      or failed to load. */
  function syncMushafScriptUI() {
    if (!mushafScriptGroup) return;
    var script = document.documentElement.getAttribute("data-mushaf");
    mushafScriptGroup.querySelectorAll("[data-mushaf-script]").forEach(function (btn) {
      btn.classList.toggle("active", btn.dataset.mushafScript === script);
      btn.classList.remove("loading");
      btn.removeAttribute("aria-busy");
    });
  }

  /** Settings: list by para or by surah. The ruku at the top of the screen stays in view. */
  var browseByGroup = document.getElementById("browse-by-group");
  function syncBrowseByUI() {
    if (!browseByGroup) return;
    browseByGroup.querySelectorAll("[data-browse-by]").forEach(function (btn) {
      btn.classList.toggle("active", btn.dataset.browseBy === (surahMode() ? "surah" : "para"));
    });
  }
  syncBrowseByUI();
  if (browseByGroup) browseByGroup.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-browse-by]");
    if (!btn || btn.dataset.browseBy === (surahMode() ? "surah" : "para")) return;
    // The ruku being read: the one crossing the upper third of the screen, not one barely peeking in.
    var onScreen = Array.prototype.find.call(tbody.querySelectorAll("tr[data-global-index]"), function (tr) {
      return tr.getBoundingClientRect().bottom > window.innerHeight / 3;
    });
    var anchor = onScreen ? data[onScreen.dataset.globalIndex] : null;
    store.set("browse_by", btn.dataset.browseBy);
    if (anchor) {
      if (surahMode()) setSurah(anchor.surahNumber);
      else paraSelect.value = String(anchor.para);
    } else if (surahMode()) {
      setSurah(getFilteredDataForPara(paraSelect.value).filter(hasRecording)[0].row.surahNumber);
    }
    syncBrowseByUI();
    renderTable({ skipViewRestore: true });
    syncParaInUrl(true);
    if (anchor) scrollTableToRukuRow(anchor.para, anchor.rukuInPara, "auto");
  });

  if (mushafScriptGroup) mushafScriptGroup.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-mushaf-script]");
    if (!btn) return;
    setMushafScript(btn.dataset.mushafScript);
    syncMushafScriptUI();
    // Marked until the switch, or the note, clears it.
    if (document.documentElement.getAttribute("data-mushaf") !== btn.dataset.mushafScript) {
      btn.classList.add("loading");
      btn.setAttribute("aria-busy", "true");
    }
    applyMushafScript(true);
  });

  function syncFontScaleUI() {
    var pct = getFontScale();
    if (fontSizeValue) fontSizeValue.textContent = pct + "%";
    if (fontSmallerBtn) fontSmallerBtn.disabled = pct <= FONT_SCALE_MIN;
    if (fontLargerBtn) fontLargerBtn.disabled = pct >= FONT_SCALE_MAX;
    if (fontResetBtn) fontResetBtn.disabled = pct === 100;
    sizeGlossCells(tbody);
  }

  if (fontSmallerBtn) fontSmallerBtn.addEventListener("click", function () {
    setFontScale(getFontScale() - FONT_SCALE_STEP);
    syncFontScaleUI();
  });
  if (fontLargerBtn) fontLargerBtn.addEventListener("click", function () {
    setFontScale(getFontScale() + FONT_SCALE_STEP);
    syncFontScaleUI();
  });
  if (fontResetBtn) fontResetBtn.addEventListener("click", function () {
    setFontScale(100);
    syncFontScaleUI();
  });

  function syncMediaNotifHint() {
    if (!mediaNotifHint) return;
    if (typeof Notification === "undefined") {
      mediaNotifHint.textContent = i18n("settings.notifUnsupported");
      return;
    }
    if (Notification.permission === "denied") {
      mediaNotifHint.textContent = i18n("settings.notifDenied");
    } else if (Notification.permission === "default") {
      mediaNotifHint.textContent = i18n("settings.notifDefault");
    } else {
      mediaNotifHint.textContent = i18n("settings.notifGranted");
    }
  }

  function openSettings() {
    syncSettingsUI();
    settingsModal.classList.add("is-open");
  }

  function closeSettings() {
    settingsModal.classList.remove("is-open");
    renderTable();
  }

  /** App language: English or Urdu, applied at once with no reload. */
  var uiLangGroup = document.getElementById("ui-lang-group");

  function syncUiLangUI() {
    if (!uiLangGroup) return;
    uiLangGroup.querySelectorAll("[data-ui-lang]").forEach(function (b) {
      var on = b.dataset.uiLang === window.I18N.lang();
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  if (uiLangGroup) uiLangGroup.addEventListener("click", function (e) {
    var b = e.target.closest("[data-ui-lang]");
    if (b) window.I18N.setLang(b.dataset.uiLang);
  });

  /*
   * i18n.js refills the markup; this redraws what app.js put on screen in the old language.
   * The word box closes rather than redraws. Each step runs on its own, so one that throws
   * cannot leave the steps after it in the old language.
   */
  document.addEventListener("mq:langchange", function () {
    [
      syncUiLangUI,
      labelParaOptions,
      syncParaFace,
      hideWordPopover,
      function () { renderTable({ scrollBasePara: tableRenderedPara }); },
      renderHifzMeter,
      function () {
        var gi = mqPlayback.activeGlobalIndex;
        if (gi == null || !data[gi] || !mqPlayback.el) return;
        syncToolbarNowPlaying(data[gi], mqPlayback.el.paused ? "paused" : "playing");
        setNowPlayingMetadata(data[gi], mqPlayback.el);
        updatePersistentMediaNotification();
      },
      syncToolbarTransport,
      syncSaveTimingsUI,
      syncMediaNotifHint,
      function () { if (roleBadge) roleBadge.textContent = i18n(isAdmin() ? "settings.roleAdmin" : "settings.roleUser"); },
      function () { setDownloadParaText(downloadParaText[0], downloadParaText[1]); },
      function () { setDownloadAllText(downloadAllText); },
      function () { if (downloadAllStatusText) setDownloadAllStatus(downloadAllStatusText[0], downloadAllStatusText[1]); },
      function () { if (settingsModal.classList.contains("is-open")) syncSettingsUI(); },
      function () {
        if (shareBulkModal && shareBulkModal.classList.contains("is-open")) {
          populateShareBulkLinksModal(parseInt(paraSelect.value, 10));
        }
      },
      function () {
        if (!shareFileModal || !shareFileModal.classList.contains("is-open")) return;
        shareFileItems = getParaRukuFileShareItems(shareFileParaNum);
        if (shareFileTitleEl) shareFileTitleEl.textContent = i18n("share.fileTitlePara", { para: shareFileParaNum });
        updateShareFileModal();
      },
      function () { if (paraMenu && !paraMenu.hidden) openParaMenu(); },
      function () { if (guideRerender) guideRerender(); },
      renderUserStats
    ].forEach(function (step) {
      try { step(); } catch (e) { console.error("Language switch: a redraw step failed", e); }
    });
  });

  function syncSettingsUI() {
    syncUiLangUI();
    syncWordMeaningsUI();
    if (prefTranslation) prefTranslation.checked = translationEnabled();
    if (prefReportFlag) prefReportFlag.checked = reportFlagEnabled();
    syncAyahWordsUI();
    if (prefWordSound) prefWordSound.checked = wordSoundOnTap();
    if (prefRoots) prefRoots.checked = rootsEnabled();
    if (prefAyahGlossSwitch) prefAyahGlossSwitch.checked = ayahGlossSwitchEnabled();
    if (prefAiPrompt) prefAiPrompt.checked = aiPromptEnabled();
    if (prefTimingEditor) prefTimingEditor.checked = timingEditorEnabled();
    syncSaveTimingsUI();
    var admin = isAdmin();
    roleUserBtn.classList.toggle("active", !admin);
    roleAdminBtn.classList.toggle("active", admin);
    roleBadge.textContent = i18n(admin ? "settings.roleAdmin" : "settings.roleUser");
    roleBadge.className = "settings-role-badge" + (admin ? " admin" : "");
    wordMeaningsRow.hidden = !admin;
    userStatsRow.hidden = !admin;
    if (admin) loadUserStats();
    glossSwitchRow.hidden = !admin;
    if (aiPromptRow) aiPromptRow.hidden = !admin;
    if (timingEditorRow) timingEditorRow.hidden = !timingEditorAvailable();
    var mode = getPlaybackMode();
    playbackModeGroup.querySelectorAll("[data-mode]").forEach(function (btn) {
      btn.classList.toggle("active", btn.dataset.mode === mode);
    });
    var repeat = String(getAyahRepeat());
    ayahRepeatGroup.querySelectorAll("[data-repeat]").forEach(function (btn) {
      btn.classList.toggle("active", btn.dataset.repeat === repeat);
    });
    speedSelect.value = String(getDefaultSpeed());
    syncFontScaleUI();
    syncMushafScriptUI();
    var th = getUiTheme();
    if (themeModeGroup) {
      themeModeGroup.querySelectorAll("[data-ui-theme]").forEach(function (btn) {
        btn.classList.toggle("active", btn.dataset.uiTheme === th);
      });
    }
    if (prefMediaNotif) {
      if (typeof Notification !== "undefined") {
        if (getPersistentMediaNotifPref() && Notification.permission !== "granted") {
          setPersistentMediaNotifPref(false);
        }
        prefMediaNotif.checked = getPersistentMediaNotifPref() && Notification.permission === "granted";
      } else {
        prefMediaNotif.checked = false;
      }
      syncMediaNotifHint();
    }
  }



  var gotoPlayingBtn = document.getElementById("goto-playing-btn");
  var toolbarPlayPauseBtn = document.getElementById("toolbar-play-pause-btn");
  function scrollToPlayingRow() {
    var gi = mqPlayback.activeGlobalIndex;
    if (gi == null || !data[gi]) return;
    var r = data[gi];
    if (surahMode() ? currentSurah !== r.surahNumber : parseInt(paraSelect.value, 10) !== r.para) {
      if (surahMode()) setSurah(r.surahNumber); else paraSelect.value = String(r.para);
      renderTable({ scrollBasePara: tableRenderedPara });
    }
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        var row = tbody.querySelector('tr[data-global-index="' + gi + '"]');
        if (row) row.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    });
  }
  if (gotoPlayingBtn) {
    gotoPlayingBtn.addEventListener("click", function () {
      scrollToPlayingRow();
    });
  }
  if (toolbarPlayPauseBtn) {
    toolbarPlayPauseBtn.addEventListener("click", function () {
      var gi = mqPlayback.activeGlobalIndex;
      if (gi == null || !data[gi]) return;
      var row = data[gi];
      var src = getAudioSrc(row, gi);
      if (!src) return;
      var a = getMqAudioEl();
      if (!a.paused) {
        a.pause();
        return;
      }
      prepareMqTrack(gi, row, src).then(function () {
        a.play();
      });
    });
  }

  /** Off, Meaning or + Grammar: the first is the old on/off switch, the rest the box's detail. */
  function syncWordMeaningsUI() {
    if (!wordMeaningsGroup) return;
    var level = !wordMeaningsEnabled() ? "off" : wordMeaningsSimple() ? "simple" : "grammar";
    wordMeaningsGroup.querySelectorAll("[data-word-meanings]").forEach(function (btn) {
      btn.classList.toggle("active", btn.dataset.wordMeanings === level);
    });
  }

  if (wordMeaningsGroup) {
    wordMeaningsGroup.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-word-meanings]");
      if (!btn) return;
      var level = btn.dataset.wordMeanings;
      setWordMeaningsEnabled(level !== "off");
      if (level !== "off") setWordMeaningsSimple(level === "simple");
      syncWordMeaningsUI();
      renderTable();
    });
  }

  if (prefRoots) {
    prefRoots.addEventListener("change", function () {
      store.set(ROOTS_PREF_KEY, this.checked ? "true" : "false");
      renderTable(); // tags and strips come or go with the ayat redrawn
    });
  }

  if (prefWordSound) {
    prefWordSound.addEventListener("change", function () {
      setWordSoundOnTap(this.checked);
      renderTable(); // words turn tappable, or back to plain text
    });
  }

  if (prefTranslation) {
    prefTranslation.addEventListener("change", function () {
      setTranslationEnabled(this.checked);
      renderTable();
    });
  }

  if (prefReportFlag) {
    prefReportFlag.addEventListener("change", function () {
      setReportFlagEnabled(this.checked);
      renderTable();
    });
  }

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () { sizeGlossCells(tbody); });
  }

  /** Off, Meaning (Urdu under each word) or + Grammar (the word cards): one at a time. */
  function syncAyahWordsUI() {
    if (!ayahWordsGroup) return;
    var level = wordTableEnabled() ? "grammar" : wordGlossEnabled() ? "simple" : "off";
    ayahWordsGroup.querySelectorAll("[data-ayah-words]").forEach(function (btn) {
      btn.classList.toggle("active", btn.dataset.ayahWords === level);
    });
  }

  if (ayahWordsGroup) {
    ayahWordsGroup.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-ayah-words]");
      if (!btn) return;
      setWordGlossEnabled(btn.dataset.ayahWords === "simple");
      setWordTableEnabled(btn.dataset.ayahWords === "grammar");
      syncAyahWordsUI();
      renderTable();
    });
  }

  if (prefAyahGlossSwitch) {
    prefAyahGlossSwitch.addEventListener("change", function () {
      setAyahGlossSwitchEnabled(this.checked);
      renderTable();
    });
  }

  if (prefAiPrompt) {
    prefAiPrompt.addEventListener("change", function () {
      setAiPromptEnabled(this.checked);
      renderTable();
    });
  }

  if (prefTimingEditor) {
    prefTimingEditor.addEventListener("change", function () {
      setTimingEditorEnabled(this.checked);
      syncSaveTimingsUI();
      renderTable();
    });
  }

  /** How many corrections are waiting, so the button can say what it would save. */
  function countTimingEdits() {
    var all = getTimingEdits();
    var rukus = 0;
    var starts = 0;
    Object.keys(all).forEach(function (key) {
      var n = Object.keys((all[key] && all[key].starts) || {}).length;
      if (!n) return;
      rukus++;
      starts += n;
    });
    return { rukus: rukus, starts: starts };
  }

  function syncSaveTimingsUI(message) {
    if (!timingSaveBar) return;
    var count = countTimingEdits();
    timingSaveBar.hidden = !timingEditorEnabled() || (count.starts === 0 && !message);
    if (timingSaveBarCount) {
      timingSaveBarCount.textContent = message ||
        i18n(count.starts === 1 ? "timing.unsavedOne" : "timing.unsavedMany", { n: count.starts });
    }
    if (timingSaveBarBtn) timingSaveBarBtn.disabled = count.starts === 0;
  }

  /**
   * Hand the corrections to the dev server, which writes them into timings.js. Once they are
   * in the file they are no longer corrections, so the browser's copy is dropped and the page
   * reloads onto what was just written — leaving them would show every box as edited against
   * a file that already agrees.
   */
  function saveTimingsToFile() {
    var edits = getTimingEdits();
    syncSaveTimingsUI(i18n("timing.saving"));
    fetch("__save-timings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(edits)
    }).then(function (res) {
      return res.json().then(function (body) { return { ok: res.ok, body: body }; });
    }).then(function (r) {
      if (!r.ok) {
        syncSaveTimingsUI(i18n("timing.couldNotSave", { error: r.body && r.body.error ? r.body.error : i18n("timing.serverError") }));
        return;
      }
      var b = r.body;
      var parts = [];
      if (b.moved) parts.push(i18n("timing.moved", { n: b.moved }));
      if (b.placed) parts.push(i18n("timing.placed", { n: b.placed }));
      var note = i18n(b.rukus.length === 1 ? "timing.savedOne" : "timing.savedMany", {
        what: parts.length ? parts.join(", ") : i18n("timing.noChanges"), n: b.rukus.length });
      if (b.missing && b.missing.length) note = i18n("timing.skipped", { note: note, list: b.missing.join(", ") });
      syncSaveTimingsUI(i18n("timing.reloading", { note: note }));
      saveTimingEdits({});
      setTimeout(function () { location.reload(); }, 900);
    }).catch(function () {
      syncSaveTimingsUI(i18n("timing.devServerDown"));
    });
  }

  if (timingSaveBarBtn) timingSaveBarBtn.addEventListener("click", saveTimingsToFile);

  syncSaveTimingsUI();
  loadTimingFlags();

  if (prefMediaNotif) {
    prefMediaNotif.addEventListener("change", function () {
      var want = this.checked;
      if (!want) {
        setPersistentMediaNotifPref(false);
        syncMediaNotifHint();
        return;
      }
      if (typeof Notification === "undefined") {
        this.checked = false;
        syncMediaNotifHint();
        return;
      }
      if (Notification.permission === "granted") {
        setPersistentMediaNotifPref(true);
        updatePersistentMediaNotification();
        syncMediaNotifHint();
        return;
      }
      if (Notification.permission === "denied") {
        this.checked = false;
        syncMediaNotifHint();
        alert(i18n("settings.notifBlocked"));
        return;
      }
      Notification.requestPermission().then(function (perm) {
        if (perm === "granted") {
          setPersistentMediaNotifPref(true);
          updatePersistentMediaNotification();
        } else {
          prefMediaNotif.checked = false;
          setPersistentMediaNotifPref(false);
        }
        syncMediaNotifHint();
      });
    });
  }

  playbackModeGroup.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-mode]");
    if (!btn) return;
    setPlaybackMode(btn.dataset.mode);
    playbackModeGroup.querySelectorAll("[data-mode]").forEach(function (b) {
      b.classList.toggle("active", b === btn);
    });
  });

  ayahRepeatGroup.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-repeat]");
    if (!btn) return;
    setAyahRepeat(btn.dataset.repeat);
    repeatAyah = null;
    ayahRepeatGroup.querySelectorAll("[data-repeat]").forEach(function (b) {
      b.classList.toggle("active", b === btn);
    });
  });

  speedSelect.addEventListener("change", function () {
    setDefaultSpeed(parseFloat(this.value));
  });

  if (themeModeGroup) {
    themeModeGroup.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-ui-theme]");
      if (!btn) return;
      var next = btn.dataset.uiTheme;
      setUiTheme(next);
      applyUiTheme(next);
      themeModeGroup.querySelectorAll("[data-ui-theme]").forEach(function (b) {
        b.classList.toggle("active", b === btn);
      });
    });
  }

  settingsBtn.addEventListener("click", function () { closeToolbarMenu(); openSettings(); });
  settingsCloseBtn.addEventListener("click", closeSettings);
  settingsBackdrop.addEventListener("click", closeSettings);

  /* Para menu: the app's own list in place of the browser's select popup. The <select>
     keeps the value and the options (filters prune them); this list is built from it on
     every open, and picking a row sets the select and fires its change event. */
  var paraPickerBtn = document.getElementById("para-picker-btn");
  var paraMenu = document.getElementById("para-menu");

  function closeParaMenu() {
    if (!paraMenu || paraMenu.hidden) return;
    paraMenu.hidden = true;
    if (paraPickerBtn) paraPickerBtn.setAttribute("aria-expanded", "false");
  }

  var paraMenuList = document.getElementById("para-menu-list");
  var paraMenuSearch = document.getElementById("para-menu-search");

  /** Folds case, harakat, hamza forms and Arabic/Urdu letter variants, and drops spaces and
      punctuation, so "al baqara", "Baqarah", "البقرہ" and "ٱلْبَقَرَة" all meet. */
  function surahSearchKey(s) {
    return String(s).toLowerCase()
      .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "")
      .replace(/[ٱأإآ]/g, "ا").replace(/[يى]/g, "ی").replace(/ك/g, "ک").replace(/[ةۃ]/g, "ه").replace(/ہ/g, "ه")
      .replace(/[^a-z0-9\u0600-\u06FF]/g, "");
  }

  function surahMatches(query) {
    var q = surahSearchKey(query);
    return surahFirstRows().filter(function (row) {
      return String(row.surahNumber) === q ||
        [row.surah, row.surahArabic, surahArabic(row)].some(function (n) { return surahSearchKey(n).indexOf(q) !== -1; });
    });
  }

  function menuItem(className) {
    var item = document.createElement("button");
    item.type = "button";
    item.className = "para-menu-item " + className;
    item.setAttribute("role", "option");
    return item;
  }

  function fillParaMenu() {
    paraMenuList.textContent = "";
    var query = paraMenuSearch.value.trim();
    if (query || surahMode()) {
      var rows = query ? surahMatches(query) : surahFirstRows();
      rows.forEach(function (row) {
        var item = menuItem("para-menu-surah");
        item.dataset.para = row.para;
        item.dataset.ruku = row.rukuInPara;
        item.dataset.surah = row.surahNumber;
        item.setAttribute("aria-selected", surahMode() && row.surahNumber === currentSurah ? "true" : "false");
        var surahNumHtml = "<span class=\"para-menu-surah-num\">" + row.surahNumber + "</span>";
        item.innerHTML =
          // The number sits by the Arabic name at the row's outer edge: far right in English,
          // far left in Urdu. The name is right-to-left, so first means right.
          "<span class=\"para-menu-num\"><bdi>" + escapeHtml(row.surah) + "</bdi>" +
          "<small>" + escapeHtml(i18n("para.menuNum", { n: row.para })) + "</small></span>" +
          "<span class=\"para-menu-name\" lang=\"ar\">" + (isUrdu()
            ? escapeHtml(surahArabic(row)) + " " + surahNumHtml
            : surahNumHtml + " " + escapeHtml(surahArabic(row))) + "</span>";
        paraMenuList.appendChild(item);
      });
      if (!rows.length) {
        var none = document.createElement("p");
        none.className = "para-menu-empty";
        none.textContent = i18n("para.noSurah");
        paraMenuList.appendChild(none);
      }
      return;
    }
    var current = paraSelect.value;
    Array.prototype.forEach.call(paraSelect.options, function (opt) {
      var n = opt.value;
      var item = menuItem("");
      item.dataset.value = n;
      item.setAttribute("aria-selected", n === current ? "true" : "false");
      item.innerHTML =
        "<span class=\"para-menu-num\">" + escapeHtml(i18n("para.menuNum", { n: n })) + "</span>" +
        "<span class=\"para-menu-name\" lang=\"ar\">" + escapeHtml(paraName(n)[0]) + "</span>";
      paraMenuList.appendChild(item);
    });
  }

  function openParaMenu() {
    if (!paraMenu) return;
    paraMenuSearch.value = "";
    fillParaMenu();
    paraMenu.hidden = false;
    paraPickerBtn.setAttribute("aria-expanded", "true");
    var sel = paraMenuList.querySelector('[aria-selected="true"]') || paraMenuList.firstElementChild;
    if (sel) {
      sel.focus({ preventScroll: true });
      // Scroll the list itself, never the page: scrollIntoView would also drag the document.
      paraMenuList.scrollTop = sel.offsetTop - (paraMenuList.clientHeight - sel.offsetHeight) / 2;
    }
  }

  function chooseSurahFromMenu(item) {
    if (surahMode()) {
      closeParaMenu();
      var base = tableRenderedPara;
      setSurah(item.dataset.surah);
      renderTable({ scrollBasePara: base });
      if (paraPickerBtn) paraPickerBtn.focus({ preventScroll: true });
    } else {
      chooseParaFromMenu(item.dataset.para);
    }
    // Instant, not smooth: mid-glide, following a playing recitation would pull the page back.
    scrollTableToRukuRow(parseInt(item.dataset.para, 10), item.dataset.ruku, "auto");
  }

  function chooseParaFromMenu(value) {
    closeParaMenu();
    if (value !== paraSelect.value) {
      paraSelect.value = value;
      paraSelect.dispatchEvent(new Event("change", { bubbles: true }));
    }
    if (paraPickerBtn) paraPickerBtn.focus({ preventScroll: true });
  }

  if (paraPickerBtn && paraMenu) {
    paraPickerBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      if (paraMenu.hidden) openParaMenu(); else closeParaMenu();
    });
    paraMenu.addEventListener("click", function (e) {
      e.stopPropagation();
      var item = e.target.closest ? e.target.closest(".para-menu-item") : null;
      if (!item) return;
      if (item.dataset.ruku) chooseSurahFromMenu(item); else chooseParaFromMenu(item.dataset.value);
    });
    paraMenuSearch.addEventListener("input", function () { fillParaMenu(); paraMenuList.scrollTop = 0; });
    paraMenu.addEventListener("keydown", function (e) {
      var items = Array.prototype.slice.call(paraMenuList.querySelectorAll(".para-menu-item"));
      var at = items.indexOf(document.activeElement);
      if (e.target === paraMenuSearch && e.key === "Enter") {
        e.preventDefault();
        if (items[0]) items[0].click();
      } else if (e.target === paraMenuSearch && e.key !== "ArrowDown" && e.key !== "Escape") {
        return; // typing keys (Home, End, ArrowUp...) belong to the box
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        var next = items[Math.min(items.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)))];
        if (next) next.focus();
      } else if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        items[e.key === "Home" ? 0 : items.length - 1].focus();
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeParaMenu();
        paraPickerBtn.focus();
      }
    });
    document.addEventListener("click", closeParaMenu);
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closeParaMenu();
    });
  }

  /* Three-dot menu: one dropdown, opened from the app bar or from the docked bar. The
     dropdown moves under whichever button opened it, so it drops from the app bar and
     rises from the docked bar. */
  var toolbarMenuBtns = [document.getElementById("toolbar-menu-btn"), document.getElementById("dock-menu-btn")]
    .filter(Boolean);
  var toolbarMenuDropdown = document.getElementById("toolbar-menu-dropdown");
  function closeToolbarMenu() {
    if (!toolbarMenuDropdown) return;
    toolbarMenuDropdown.classList.remove("is-open");
    toolbarMenuBtns.forEach(function (b) { b.setAttribute("aria-expanded", "false"); });
  }
  if (toolbarMenuDropdown) {
    toolbarMenuBtns.forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        var wrap = btn.parentNode;
        var wasOpen = toolbarMenuDropdown.classList.contains("is-open") && toolbarMenuDropdown.parentNode === wrap;
        closeToolbarMenu();
        if (wasOpen) return;
        if (toolbarMenuDropdown.parentNode !== wrap) wrap.appendChild(toolbarMenuDropdown);
        toolbarMenuDropdown.classList.add("is-open");
        btn.setAttribute("aria-expanded", "true");
      });
    });
    toolbarMenuDropdown.addEventListener("click", function () {
      closeToolbarMenu();
    });
    document.addEventListener("click", function () {
      closeToolbarMenu();
    });
  }

  (function wireHifzIo() {
    var enabledToggle = document.getElementById("hifz-enabled-toggle");
    if (enabledToggle) {
      enabledToggle.addEventListener("change", function () {
        setHifzEnabled(enabledToggle.checked);
        applyHifzEnabled(enabledToggle.checked);
      });
    }
    migrateHifzKeys();
    applyHifzEnabled(getHifzEnabled());

    var exportBtn = document.getElementById("hifz-export-btn");
    var importBtn = document.getElementById("hifz-import-btn");
    var importFile = document.getElementById("hifz-import-file");
    var resetBtn = document.getElementById("hifz-reset-btn");
    if (exportBtn) exportBtn.addEventListener("click", exportHifz);
    if (importBtn && importFile) {
      importBtn.addEventListener("click", function () { importFile.click(); });
      importFile.addEventListener("change", function () {
        if (importFile.files && importFile.files[0]) importHifzFromFile(importFile.files[0]);
        importFile.value = "";
      });
    }
    if (resetBtn) resetBtn.addEventListener("click", resetHifz);
  })();

  document.getElementById("clear-cache-btn").addEventListener("click", function () {
    if (!confirm(i18n("settings.clearCacheConfirm"))) return;
    var btn = this;
    btn.disabled = true;
    btn.textContent = i18n("settings.clearing");

    // Preserve current track and essential settings
    var preserve = {};
    var keepKeys = [PLAYBACK_STORAGE_KEY, POSITIONS_STORAGE_KEY, "ui_theme", "mushaf_scale", "mushaf_script", "browse_by", HIFZ_STORAGE_KEY, "guide_seen", "recite_card_hidden"];
    keepKeys.forEach(function (k) {
      var v = store.get(k);
      if (v !== null) preserve[k] = v;
    });

    // 1. Clear all SW caches
    var clearCaches = caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) { return caches.delete(k); }));
    });

    // 2. Unregister all service workers
    var clearSW = ("serviceWorker" in navigator)
      ? navigator.serviceWorker.getRegistrations().then(function (regs) {
          return Promise.all(regs.map(function (r) { return r.unregister(); }));
        })
      : Promise.resolve();

    // 3. Clear localStorage and sessionStorage, then restore preserved keys
    try { localStorage.clear(); } catch (e) {}
    try { sessionStorage.clear(); } catch (e) {}
    Object.keys(preserve).forEach(function (k) {
      store.set(k, preserve[k]);
    });

    // 4. Clear IndexedDB databases
    var clearIDB = ("indexedDB" in window && indexedDB.databases)
      ? indexedDB.databases().then(function (dbs) {
          return Promise.all(dbs.map(function (db) {
            return new Promise(function (resolve) {
              var req = indexedDB.deleteDatabase(db.name);
              req.onsuccess = req.onerror = req.onblocked = resolve;
            });
          }));
        })
      : Promise.resolve();

    Promise.all([clearCaches, clearSW, clearIDB]).then(function () {
      location.reload();
    });
  });

  roleUserBtn.addEventListener("click", function () {
    setRole("user");
    syncSettingsUI();
    renderTable();
  });

  roleAdminBtn.addEventListener("click", function () {
    if (!isAdmin()) {
      var pw = prompt(i18n("settings.adminPassword"));
      if (pw === null) return;
      if (pw !== ADMIN_PASSWORD) {
        alert(i18n("settings.wrongPassword"));
        return;
      }
    }
    setRole("admin");
    syncSettingsUI();
    renderTable();
  });

  var uploadStatusBannerEl = null;

  function ensureUploadStatusBanner() {
    if (uploadStatusBannerEl) return uploadStatusBannerEl;
    var bar = document.createElement("div");
    bar.id = "upload-status-banner";
    bar.className = "upload-status-banner";
    bar.setAttribute("role", "status");
    bar.innerHTML =
      "<span class=\"upload-status-banner-text\" aria-hidden=\"true\"></span>" +
      "<span class=\"upload-status-banner-live sr-only\"></span>" +
      "<button type=\"button\" class=\"upload-status-banner-dismiss btn btn-sm btn-secondary\" aria-label=\"" + i18n("admin.dismissAria") + "\">" + i18n("admin.dismiss") + "</button>";
    bar.style.display = "none";
    document.body.appendChild(bar);
    bar.querySelector(".upload-status-banner-dismiss").addEventListener("click", function () {
      bar.style.display = "none";
      bar.classList.remove("upload-status-banner--progress", "upload-status-banner--success", "upload-status-banner--error");
    });
    uploadStatusBannerEl = bar;
    return bar;
  }

  /**
   * Shows upload/recording status until the user clicks Dismiss (no auto-hide).
   * @param {"progress"|"success"|"error"} kind
   * @param {boolean} [quiet] shown but not read out (a screen reader hears only some counts)
   */
  function showUploadStatus(message, kind, quiet) {
    var el = ensureUploadStatusBanner();
    el.querySelector(".upload-status-banner-text").textContent = message;
    if (!quiet) el.querySelector(".upload-status-banner-live").textContent = message;
    el.classList.remove("upload-status-banner--progress", "upload-status-banner--success", "upload-status-banner--error");
    if (kind === "success") el.classList.add("upload-status-banner--success");
    else if (kind === "error") el.classList.add("upload-status-banner--error");
    else el.classList.add("upload-status-banner--progress");
    el.style.display = "flex";
  }

  document.addEventListener("keydown", function (e) {
    // Don't intercept when typing in inputs
    var tag = document.activeElement && document.activeElement.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      if (!currentPlayingAudio) return;
      e.preventDefault();
      var offset = 5;
      if (e.key === "ArrowLeft") {
        currentPlayingAudio.currentTime = Math.max(0, currentPlayingAudio.currentTime - offset);
      } else {
        currentPlayingAudio.currentTime = Math.min(
          currentPlayingAudio.duration || currentPlayingAudio.currentTime,
          currentPlayingAudio.currentTime + offset
        );
      }
    }

    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      var playBtns = Array.from(tbody.querySelectorAll(".audio-play-btn"));
      if (!playBtns.length) return;
      var playingTr = tbody.querySelector("tr.playing");
      if (!playingTr && mqPlayback.activeGlobalIndex != null) {
        playingTr = tbody.querySelector('tr[data-global-index="' + mqPlayback.activeGlobalIndex + '"]');
      }
      var currentBtn = playingTr ? playingTr.querySelector(".audio-play-btn") : null;
      var idx = currentBtn ? playBtns.indexOf(currentBtn) : -1;
      var nextIdx = e.key === "ArrowDown"
        ? Math.min(playBtns.length - 1, idx + 1)
        : Math.max(0, idx - 1);
      if (nextIdx !== idx) {
        playBtns[nextIdx].click();
        playBtns[nextIdx].closest("tr").scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  });

  // Bulk download helpers
  function getAudioUrlsForPara(para) {
    var items = indexedData[para] || [];
    var urls = [];
    items.forEach(function (item) {
      var src = getAudioSrc(item.row, item.globalIndex);
      if (src) urls.push(src);
    });
    return urls;
  }

  function downloadBatch(urls, onProgress) {
    return MqDownload.downloadBatch(urls, function (url) { return saveAudioForOffline(url); }, onProgress);
  }

  var shareBulkLinksBtn = document.getElementById("share-bulk-links-btn");
  var shareBulkModal = document.getElementById("share-bulk-links-modal");
  var shareBulkBackdrop = document.getElementById("share-bulk-links-modal-backdrop");
  var shareBulkCloseBtn = document.getElementById("share-bulk-links-close-btn");
  var shareBulkTitleEl = document.getElementById("share-bulk-links-modal-title");
  var shareBulkListEl = document.getElementById("share-bulk-links-list");
  var shareBulkCountEl = document.getElementById("share-bulk-links-count");
  var shareBulkSelectAllBtn = document.getElementById("share-bulk-links-select-all-btn");
  var shareBulkClearBtn = document.getElementById("share-bulk-links-clear-btn");
  var shareBulkCopyBtn = document.getElementById("share-bulk-links-copy-btn");
  var shareBulkShareBtn = document.getElementById("share-bulk-links-share-btn");

  function getShareBulkLinksCombinedText() {
    if (!shareBulkListEl) return "";
    var tiles = shareBulkListEl.querySelectorAll(".share-bulk-links-tile.is-selected");
    var parts = [];
    tiles.forEach(function (tile) {
      var gi = parseInt(tile.getAttribute("data-global-index"), 10);
      if (isNaN(gi) || !data[gi]) return;
      var row = data[gi];
      parts.push(formatBulkRukuLinkBlock(row.para, row));
    });
    return parts.join("\n\n");
  }

  function updateShareBulkLinksUi() {
    var n = shareBulkListEl ? shareBulkListEl.querySelectorAll(".share-bulk-links-tile.is-selected").length : 0;
    var total = shareBulkListEl ? shareBulkListEl.querySelectorAll(".share-bulk-links-tile").length : 0;
    if (shareBulkCountEl) shareBulkCountEl.textContent = i18n("share.selectedOf", { n: n, total: total });
    if (shareBulkCopyBtn) shareBulkCopyBtn.disabled = !n;
    if (shareBulkShareBtn) shareBulkShareBtn.disabled = !n;
  }

  function populateShareBulkLinksModal(paraNum) {
    if (shareBulkTitleEl) shareBulkTitleEl.textContent = i18n("share.linksTitlePara", { para: paraNum });
    if (!shareBulkListEl) return;
    shareBulkListEl.textContent = "";
    var items = indexedData[paraNum] || [];
    items.forEach(function (item) {
      var row = item.row;
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "share-bulk-links-tile is-selected";
      btn.setAttribute("aria-pressed", "true");
      btn.setAttribute("data-global-index", String(item.globalIndex));
      btn.setAttribute("title", shareRukuTitle(paraNum, row));

      var keyEl = document.createElement("span");
      keyEl.className = "share-bulk-links-tile-key";
      keyEl.textContent = isUrdu() ? i18n("card.ruku", { n: rukuLabel(row) }) : rukuDisplay(row);

      var surahEl = document.createElement("span");
      surahEl.className = "share-bulk-links-tile-surah";
      surahEl.textContent = surahLabel(row);

      var versesEl = document.createElement("span");
      versesEl.className = "share-bulk-links-tile-verses";
      versesEl.textContent = row.verses;

      btn.appendChild(keyEl);
      btn.appendChild(surahEl);
      btn.appendChild(versesEl);
      shareBulkListEl.appendChild(btn);
    });
    updateShareBulkLinksUi();
  }

  function openShareBulkLinksModal(paraNum) {
    if (!shareBulkModal) return;
    var items = indexedData[paraNum] || [];
    if (!items.length) {
      alert(i18n("share.noRukus", { para: paraNum }));
      return;
    }
    populateShareBulkLinksModal(paraNum);
    shareBulkModal.classList.add("is-open");
    shareBulkModal.setAttribute("aria-hidden", "false");
  }

  function closeShareBulkLinksModal() {
    if (!shareBulkModal) return;
    shareBulkModal.classList.remove("is-open");
    shareBulkModal.setAttribute("aria-hidden", "true");
    if (shareBulkListEl) shareBulkListEl.textContent = "";
  }

  if (shareBulkLinksBtn && shareBulkModal) {
    shareBulkLinksBtn.addEventListener("click", function () {
      closeToolbarMenu();
      var paraNum = parseInt(paraSelect.value, 10);
      if (isNaN(paraNum)) return;
      openShareBulkLinksModal(paraNum);
    });
  }

  if (shareBulkCloseBtn) shareBulkCloseBtn.addEventListener("click", closeShareBulkLinksModal);
  if (shareBulkBackdrop) shareBulkBackdrop.addEventListener("click", closeShareBulkLinksModal);

  if (shareBulkListEl) {
    shareBulkListEl.addEventListener("click", function (e) {
      var tile = e.target.closest(".share-bulk-links-tile");
      if (!tile || !shareBulkListEl.contains(tile)) return;
      var on = tile.classList.toggle("is-selected");
      tile.setAttribute("aria-pressed", on ? "true" : "false");
      updateShareBulkLinksUi();
    });
  }

  if (shareBulkSelectAllBtn && shareBulkListEl) {
    shareBulkSelectAllBtn.addEventListener("click", function () {
      shareBulkListEl.querySelectorAll(".share-bulk-links-tile").forEach(function (t) {
        t.classList.add("is-selected");
        t.setAttribute("aria-pressed", "true");
      });
      updateShareBulkLinksUi();
    });
  }

  if (shareBulkClearBtn && shareBulkListEl) {
    shareBulkClearBtn.addEventListener("click", function () {
      shareBulkListEl.querySelectorAll(".share-bulk-links-tile").forEach(function (t) {
        t.classList.remove("is-selected");
        t.setAttribute("aria-pressed", "false");
      });
      updateShareBulkLinksUi();
    });
  }

  if (shareBulkCopyBtn) {
    shareBulkCopyBtn.addEventListener("click", function () {
      var t = getShareBulkLinksCombinedText();
      if (!t) {
        alert(i18n("share.selectOne"));
        return;
      }
      copyShareCaption(t).then(function (ok) {
        alert(i18n(ok ? "share.copied" : "share.copyFailed"));
      });
    });
  }

  if (shareBulkShareBtn) {
    shareBulkShareBtn.addEventListener("click", function () {
      var t = getShareBulkLinksCombinedText();
      if (!t) {
        alert(i18n("share.selectOne"));
        return;
      }
      if (typeof navigator.share === "function") {
        navigator
          .share({ text: t })
          .then(function () {})
          .catch(function (err) {
            if (err && err.name === "AbortError") return;
            copyShareCaption(t).then(function (ok) {
              alert(i18n(ok ? "share.sheetFailedCopied" : "share.shareCopyFailed"));
            });
          });
      } else {
        copyShareCaption(t).then(function (ok) {
          alert(i18n(ok ? "share.copiedNoShare" : "share.copyFailedShort"));
        });
      }
    });
  }

  var shareParaFileBtn = document.getElementById("share-para-file-btn");
  var shareFileModal = document.getElementById("share-para-file-modal");
  var shareFileBackdrop = document.getElementById("share-para-file-modal-backdrop");
  var shareFileCloseBtn = document.getElementById("share-para-file-close-btn");
  var shareFileTitleEl = document.getElementById("share-para-file-modal-title");
  var shareFileProgressEl = document.getElementById("share-para-file-progress");
  var shareFilePreviewEl = document.getElementById("share-para-file-preview");
  var shareFileShareBtn = document.getElementById("share-para-file-share-btn");
  var shareFileAllBtn = document.getElementById("share-para-file-share-all-btn");
  var shareFileNextBtn = document.getElementById("share-para-file-next-btn");
  var shareFileItems = [];
  var shareFileIndex = 0;
  var shareFileParaNum = 1;

  function updateShareFileModal() {
    if (!shareFilePreviewEl || !shareFileProgressEl || !shareFileNextBtn) return;
    var total = shareFileItems.length;
    if (!total) return;
    var cur = shareFileItems[shareFileIndex];
    var n = shareFileIndex + 1;
    shareFileProgressEl.textContent = i18n("share.fileProgress", { para: shareFileParaNum, n: n, total: total });
    shareFilePreviewEl.textContent = cur.caption;
    var last = shareFileIndex >= total - 1;
    shareFileNextBtn.disabled = last;
    shareFileNextBtn.textContent = i18n(last ? "share.lastRuku" : "share.nextRukuBtn");
    if (shareFileAllBtn) {
      shareFileAllBtn.style.display = total > 1 ? "" : "none";
    }
  }

  function openShareFileModal(paraNum) {
    if (!shareFileModal) return;
    shareFileItems = getParaRukuFileShareItems(paraNum);
    if (!shareFileItems.length) {
      alert(i18n("share.noRecordings", { para: paraNum }));
      return;
    }
    shareFileParaNum = paraNum;
    shareFileIndex = 0;
    if (shareFileTitleEl) {
      shareFileTitleEl.textContent = i18n("share.fileTitlePara", { para: paraNum });
    }
    updateShareFileModal();
    shareFileModal.classList.add("is-open");
    shareFileModal.setAttribute("aria-hidden", "false");
  }

  function closeShareFileModal() {
    if (!shareFileModal) return;
    shareFileModal.classList.remove("is-open");
    shareFileModal.setAttribute("aria-hidden", "true");
    shareFileItems = [];
  }

  if (shareParaFileBtn && shareFileModal) {
    shareParaFileBtn.addEventListener("click", function () {
      closeToolbarMenu();
      var paraNum = parseInt(paraSelect.value, 10);
      if (isNaN(paraNum)) return;
      openShareFileModal(paraNum);
    });
  }

  if (shareFileCloseBtn) shareFileCloseBtn.addEventListener("click", closeShareFileModal);
  if (shareFileBackdrop) shareFileBackdrop.addEventListener("click", closeShareFileModal);

  if (shareFileShareBtn) {
    shareFileShareBtn.addEventListener("click", function () {
      if (!shareFileItems.length || shareFileShareBtn.disabled) return;
      var cur = shareFileItems[shareFileIndex];
      shareFileShareBtn.disabled = true;
      shareAudioFileWithCaption(cur.src, cur.row, cur.caption).then(
        function () {},
        function () {}
      ).then(function () {
        shareFileShareBtn.disabled = false;
      });
    });
  }

  if (shareFileAllBtn) {
    shareFileAllBtn.addEventListener("click", function () {
      if (!shareFileItems.length || shareFileAllBtn.disabled) return;
      var items = shareFileItems;
      var paraNum = shareFileParaNum;
      shareFileAllBtn.disabled = true;
      if (shareFileShareBtn) shareFileShareBtn.disabled = true;
      if (shareFileNextBtn) shareFileNextBtn.disabled = true;
      shareAllParaRecordingsAsFiles(items, paraNum)
        .then(function () {}, function () {})
        .then(function () {
          shareFileAllBtn.disabled = false;
          if (shareFileShareBtn) shareFileShareBtn.disabled = false;
          updateShareFileModal();
        });
    });
  }

  if (shareFileNextBtn) {
    shareFileNextBtn.addEventListener("click", function () {
      if (shareFileNextBtn.disabled) return;
      if (shareFileIndex < shareFileItems.length - 1) {
        shareFileIndex += 1;
        updateShareFileModal();
      }
    });
  }

  /**
   * The two download buttons show progress in their labels. Each remembers which words it is
   * showing, so a language switch redraws them as they are, mid-download included. The para
   * button's words live in its <span>, beside the icon.
   */
  var downloadParaBtn = document.getElementById("download-para-btn");
  var downloadParaLabel = downloadParaBtn.querySelector("span");
  var downloadParaText = ["menu.downloadPara"];
  var downloadParaResetTimer = null;

  function setDownloadParaText(key, vars) {
    downloadParaText = [key, vars];
    downloadParaLabel.textContent = i18n(key, vars);
  }

  downloadParaBtn.addEventListener("click", function () {
    if (!navigator.onLine) { alert(i18n("download.offline")); return; }
    var para = parseInt(paraSelect.value, 10);
    var urls = getAudioUrlsForPara(para);
    if (!urls.length) { alert(i18n("download.noneInPara", { para: para })); return; }
    clearTimeout(downloadParaResetTimer);

    // The menu closes on tap, so progress and the outcome also go to the status bar, which is
    // on screen and read out (role="status"), every 10th file only.
    function progress(done, total) {
      setDownloadParaText("download.progress", { progress: done + "/" + total });
      showUploadStatus(downloadParaLabel.textContent, "progress", !MqDownload.shouldAnnounce(done, total));
    }

    downloadParaBtn.disabled = true;
    progress(0, urls.length);

    downloadBatch(urls, progress).then(function (r) {
      downloadParaBtn.disabled = false;
      if (r.failed) {
        setDownloadParaText("menu.downloadPara");
        showUploadStatus(i18n.apply(null, MqDownload.failMessage(r, urls.length)), "error");
      } else {
        setDownloadParaText("download.savedPara", { para: para });
        showUploadStatus(downloadParaLabel.textContent, "success");
        downloadParaResetTimer = setTimeout(function () { setDownloadParaText("menu.downloadPara"); }, 3000);
      }
      renderTable();
    }).catch(function (err) {
      console.warn("download para", err);
      downloadParaBtn.disabled = false;
      setDownloadParaText("menu.downloadPara");
      showUploadStatus(i18n("download.failed"), "error");
    });
  });

  // Download All Paras button (in settings)
  var downloadAllBtn = document.getElementById("download-all-btn");
  var downloadAllStatus = document.getElementById("download-all-status");
  var downloadAllText = "settings.downloadAll";
  var downloadAllLive = document.getElementById("download-all-live");
  var downloadAllStatusText = null; // [key, vars] while the status is words, not a count
  var downloadAllResetTimer = null;

  function setDownloadAllText(key) {
    downloadAllText = key;
    downloadAllBtn.textContent = i18n(key);
  }
  setDownloadAllText(downloadAllText);

  /** The count shows every file; a screen reader hears it only when `announce`. */
  function setDownloadAllCount(text, announce) {
    downloadAllStatus.textContent = text;
    if (announce) downloadAllLive.textContent = text;
  }

  function setDownloadAllStatus(key, vars) {
    downloadAllStatusText = key ? [key, vars] : null;
    setDownloadAllCount(key ? i18n(key, vars) : "", true);
  }

  function finishDownloadAll(key) {
    downloadAllBtn.disabled = false;
    setDownloadAllText(key);
    if (key !== "settings.downloadAll") downloadAllResetTimer = setTimeout(function () { setDownloadAllText("settings.downloadAll"); }, 3000);
  }

  downloadAllBtn.addEventListener("click", function () {
    if (!navigator.onLine) { alert(i18n("download.offline")); return; }
    clearTimeout(downloadAllResetTimer);

    downloadAllBtn.disabled = true;
    setDownloadAllText("download.checking");
    setDownloadAllStatus("download.preparing");

    var allUrls = [];
    for (var p = 1; p <= 30; p++) allUrls = allUrls.concat(getAudioUrlsForPara(p));

    // Only what is not saved yet is offered and fetched.
    Promise.all(allUrls.map(isAudioCached)).then(function (saved) {
      var toGet = MqDownload.unsavedOnly(allUrls, saved);
      setDownloadAllStatus(null);
      if (!allUrls.length) { finishDownloadAll("settings.downloadAll"); alert(i18n("download.noneFound")); return; }
      if (!toGet.length) { finishDownloadAll("download.allSaved"); return; }
      if (!confirm(i18n("download.allConfirm", { n: toGet.length, cached: allUrls.length - toGet.length }))) {
        finishDownloadAll("settings.downloadAll");
        return;
      }

      setDownloadAllText("download.downloading");
      setDownloadAllCount("0/" + toGet.length, true);

      return downloadBatch(toGet, function (done, total) {
        setDownloadAllCount(done + "/" + total, MqDownload.shouldAnnounce(done, total));
      }).then(function (r) {
        setDownloadAllStatus.apply(null, r.failed ? MqDownload.failMessage(r, toGet.length) : [null]);
        finishDownloadAll(r.failed ? "settings.downloadAll" : "download.allSaved");
        renderTable();
      });
    }).catch(function (err) {
      console.warn("download all", err);
      setDownloadAllStatus("download.failed");
      finishDownloadAll("settings.downloadAll");
    });
  });

  (function bootstrapPlaybackFromStorage() {
    pendingRukuHighlightFromUrl = null;
    var qp = new URLSearchParams(window.location.search);
    var urlPara = parseInt(qp.get("para"), 10);
    var urlParaOk = !isNaN(urlPara) && urlPara >= 1 && urlPara <= 30 &&
      paraSelect.querySelector('option[value="' + urlPara + '"]');
    if (urlParaOk) {
      paraSelect.value = String(urlPara);
      var rk = qp.get("ruku");
      if (rk != null && String(rk).trim() !== "") {
        try {
          pendingRukuHighlightFromUrl = decodeURIComponent(String(rk)).trim();
        } catch (err) {
          pendingRukuHighlightFromUrl = String(rk).trim();
        }
      }
    } else {
      var p = readPlaybackPersist();
      if (p) {
        var gi = parseInt(p.globalIndex, 10);
        if (!isNaN(gi) && data[gi]) {
          paraSelect.value = String(data[gi].para);
        }
      }
    }
    // Surah mode: ?surah=, else the surah of the linked ruku, else the one the para opens with.
    var urlSurah = parseInt(qp.get("surah"), 10);
    var linked = data.filter(function (r) {
      return String(r.para) === paraSelect.value && r.rukuInPara === pendingRukuHighlightFromUrl;
    })[0];
    var opening = getFilteredDataForPara(paraSelect.value).filter(hasRecording)[0];
    currentSurah = urlSurah >= 1 && urlSurah <= 114 ? urlSurah
      : linked ? linked.surahNumber : opening ? opening.row.surahNumber : 1;
    if (surahMode()) {
      setSurah(currentSurah);
      if (linked) paraSelect.value = String(linked.para); // the link's ruku is looked up in its para
    }
    syncParaInUrl(false);
    var ti = document.getElementById("toolbar-transport-icon");
    if (ti) ti.innerHTML = PLAY_SVG;
  })();

  /* ----------------------------------------------------------------- */
  /* First-run guided walkthrough (mirrors native GuideOverlay).        */
  /* ----------------------------------------------------------------- */
  // Each step: a caption anchored to a target element's rect. Selectors are
  // queried live on each render so the guide stays correct if the table
  // re-renders. A null target centers the caption with no spotlight/arrow.
  var GUIDE_STEPS = [
    { key: "guide.para", selector: "#para-picker-btn" },
    { key: "guide.play", selector: "#ruku-tbody .audio-play-btn" },
    { key: "guide.offline", selector: "#ruku-tbody .audio-offline-btn:not(.tool-unpinned)" },
    { key: "guide.whatsapp", selector: "#ruku-tbody .audio-share-wa-btn:not(.tool-unpinned)" },
    { key: "guide.hifz", selector: "#ruku-tbody .hifz-controls:not(.tool-unpinned) .hifz-mark" },
  ];

  /** The open guide's redraw, so a language switch can rewrite its words; null when closed. */
  var guideRerender = null;

  function guideTargetRect(step) {
    if (!step.selector) return null;
    var el = document.querySelector(step.selector);
    if (!el) return null;
    var r = el.getBoundingClientRect();
    // Skip elements that have no box (display:none / zero size).
    if (r.width === 0 && r.height === 0) return null;
    return r;
  }

  function drawGuideArrow(svg, from, to) {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var dx = to.x - from.x;
    var dy = to.y - from.y;
    var len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1) return;
    var line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("x1", from.x);
    line.setAttribute("y1", from.y);
    line.setAttribute("x2", to.x);
    line.setAttribute("y2", to.y);
    line.setAttribute("class", "mq-guide-arrow-line");
    svg.appendChild(line);
    // Arrowhead: a "V" at the target end, pointing along the shaft.
    var head = 11;
    var angle = Math.atan2(dy, dx);
    var a1 = angle + Math.PI - Math.PI / 6;
    var a2 = angle + Math.PI + Math.PI / 6;
    var poly = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
    poly.setAttribute("points",
      to.x + "," + to.y + " " +
      (to.x + head * Math.cos(a1)) + "," + (to.y + head * Math.sin(a1)) + " " +
      (to.x + head * Math.cos(a2)) + "," + (to.y + head * Math.sin(a2)));
    poly.setAttribute("class", "mq-guide-arrow-head");
    svg.appendChild(poly);
  }

  function showGuide() {
    if (document.querySelector(".mq-guide-overlay")) return;

    var root = document.createElement("div");
    root.className = "mq-guide-overlay";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", i18n("guide.aria"));

    var spotlight = document.createElement("div");
    spotlight.className = "mq-guide-spotlight";
    spotlight.style.display = "none";

    var arrowSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    arrowSvg.setAttribute("class", "mq-guide-arrow");

    var caption = document.createElement("div");
    caption.className = "mq-guide-caption";
    caption.innerHTML =
      '<div class="mq-guide-step-label"></div>' +
      '<div class="mq-guide-title"></div>' +
      '<p class="mq-guide-body"></p>' +
      '<div class="mq-guide-actions">' +
      '  <button type="button" class="mq-guide-skip"></button>' +
      '  <button type="button" class="mq-guide-next"></button>' +
      '</div>';

    root.appendChild(spotlight);
    root.appendChild(arrowSvg);
    root.appendChild(caption);
    document.body.appendChild(root);

    var labelEl = caption.querySelector(".mq-guide-step-label");
    var titleEl = caption.querySelector(".mq-guide-title");
    var bodyEl = caption.querySelector(".mq-guide-body");
    var skipBtn = caption.querySelector(".mq-guide-skip");
    var nextBtn = caption.querySelector(".mq-guide-next");

    var index = 0;
    var rafId = 0;

    function renderStep() {
      cancelAnimationFrame(rafId);
      var step = GUIDE_STEPS[index];
      var target = guideTargetRect(step);
      var vh = window.innerHeight;

      root.setAttribute("aria-label", i18n("guide.aria"));
      labelEl.textContent = i18n("guide.stepOf", { i: index + 1, n: GUIDE_STEPS.length });
      titleEl.textContent = i18n(step.key + "Title");
      bodyEl.textContent = i18n(step.key + "Body");
      skipBtn.textContent = i18n("guide.skip");
      nextBtn.textContent = i18n((index === GUIDE_STEPS.length - 1) ? "guide.done" : "guide.next");

      // Spotlight around the target (8px padding, like the native ring pad).
      if (target) {
        var pad = 8;
        spotlight.style.display = "block";
        spotlight.style.left = (target.left - pad) + "px";
        spotlight.style.top = (target.top - pad) + "px";
        spotlight.style.width = (target.width + pad * 2) + "px";
        spotlight.style.height = (target.height + pad * 2) + "px";
      } else {
        spotlight.style.display = "none";
      }

      // Provisional caption placement; finalized after measuring its height.
      var captionBelow = !target || target.top + target.height / 2 < vh * 0.5;
      var provisionalTop;
      if (!target) {
        provisionalTop = vh * 0.4;
      } else if (captionBelow) {
        provisionalTop = target.bottom + 16;
      } else {
        provisionalTop = Math.max(16, target.top - 16 - 150);
      }
      caption.style.top = provisionalTop + "px";

      rafId = requestAnimationFrame(function () {
        var ch = caption.offsetHeight;
        var finalTop;
        if (!target) {
          finalTop = vh * 0.4;
        } else if (captionBelow) {
          finalTop = Math.min(target.bottom + 16, vh - ch - 16);
        } else {
          finalTop = Math.max(16, target.top - 16 - ch);
        }
        caption.style.top = finalTop + "px";

        // Arrow from the caption edge to the target.
        if (target) {
          var capRect = caption.getBoundingClientRect();
          var ax = Math.max(capRect.left + 24, Math.min(target.left + target.width / 2, capRect.right - 24));
          var from, to;
          if (captionBelow) {
            from = { x: ax, y: capRect.top - 4 };
            to = { x: target.left + target.width / 2, y: target.bottom + 6 };
          } else {
            from = { x: ax, y: capRect.bottom + 4 };
            to = { x: target.left + target.width / 2, y: target.top - 6 };
          }
          drawGuideArrow(arrowSvg, from, to);
          arrowSvg.style.display = "";
        } else {
          arrowSvg.style.display = "none";
        }
      });
    }

    function finish() {
      guideRerender = null;
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", renderStep);
      window.removeEventListener("scroll", renderStep, true);
      if (root.parentNode) root.parentNode.removeChild(root);
      setGuideSeen();
    }
    function advance() {
      if (index >= GUIDE_STEPS.length - 1) {
        finish();
      } else {
        index++;
        renderStep();
      }
    }

    root.addEventListener("click", advance);
    skipBtn.addEventListener("click", function (e) { e.stopPropagation(); finish(); });
    nextBtn.addEventListener("click", function (e) { e.stopPropagation(); advance(); });
    window.addEventListener("resize", renderStep);
    // Reposition on any scroll (table is inside a scroll container) — capture phase.
    window.addEventListener("scroll", renderStep, true);

    guideRerender = renderStep;
    renderStep();
  }

  renderTable();
  if (pendingRukuHighlightFromUrl) {
    scrollTableToRukuRow(parseInt(paraSelect.value, 10), pendingRukuHighlightFromUrl);
    pendingRukuHighlightFromUrl = null;
  }

  var quizBtn = document.getElementById("quiz-btn");
  if (quizBtn) quizBtn.addEventListener("click", function () {
    location.href = "quiz.html?para=" + paraSelect.value;
  });

  // Replayable walkthrough via the toolbar menu.
  var showGuideBtn = document.getElementById("show-guide-btn");
  if (showGuideBtn) showGuideBtn.addEventListener("click", showGuide);

  /* How-to videos: one short clip per feature (asset/howto/<key>.mp4), stepped with
     Previous / Next. "Try it now", on the Recite clip only, opens the first ruku's ayat and
     points at its Recite button. */
  var HOWTO = ["para", "listen", "ayat", "hifz", "recite", "quiz", "offline", "share"];
  var howtoModal = document.getElementById("howto-modal");
  var howtoVideo = document.getElementById("howto-video");
  var howtoIndex = 0;
  function showHowto(i) {
    var key = HOWTO[i];
    howtoIndex = i;
    howtoModal.classList.add("is-open");
    howtoModal.setAttribute("aria-hidden", "false");
    var titleKey = "howto." + key;
    document.getElementById("howto-title").textContent = i18n(titleKey);
    document.getElementById("howto-count").textContent = i18n("howto.count", { i: i + 1, n: HOWTO.length });
    document.getElementById("howto-prev").disabled = i === 0;
    document.getElementById("howto-next").disabled = i === HOWTO.length - 1;
    document.getElementById("howto-try").hidden = key !== "recite" || !window.Recite;
    howtoVideo.poster = "asset/howto/" + key + ".jpg";
    howtoVideo.src = "asset/howto/" + key + ".mp4";
    var pr = howtoVideo.play();
    if (pr && pr.catch) pr.catch(function () { /* autoplay refused or skipped on: the controls still work */ });
  }
  function closeHowto() {
    howtoModal.classList.remove("is-open");
    howtoModal.setAttribute("aria-hidden", "true");
    howtoVideo.pause();
  }
  function tryRecite() {
    closeHowto();
    var first = tbody.querySelector("tr[data-global-index] .verses-toggle");
    if (!first) return;
    var gi = first.closest("tr").dataset.globalIndex;
    if (!isAyatOpen(data[gi])) toggleAyat(gi);
    var btn = tbody.querySelector("tr.ayat-row[data-ayat-for=\"" + gi + "\"] .ayat-recite");
    if (!btn) return;
    btn.scrollIntoView({ block: "center", behavior: "smooth" });
    btn.classList.remove("is-pointed");
    void btn.offsetWidth;
    btn.classList.add("is-pointed");
    setTimeout(function () { btn.classList.remove("is-pointed"); }, 4000);
  }
  document.getElementById("howto-btn").addEventListener("click", function () { showHowto(0); });
  document.getElementById("howto-close").addEventListener("click", closeHowto);
  document.getElementById("howto-backdrop").addEventListener("click", closeHowto);
  document.getElementById("howto-prev").addEventListener("click", function () { showHowto(howtoIndex - 1); });
  document.getElementById("howto-next").addEventListener("click", function () { showHowto(howtoIndex + 1); });
  document.getElementById("howto-try").addEventListener("click", tryRecite);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && howtoModal.classList.contains("is-open")) closeHowto();
  });

  // The "New: Recite" card is news only to someone who already uses the app: a new user, with
  // no ruku played or marked on the first visit, never gets it, also not after playing one.
  var card = document.getElementById("recite-card");
  var usedBefore = [POSITIONS_STORAGE_KEY, HIFZ_STORAGE_KEY].some(function (k) {
    return (store.get(k) || "{}") !== "{}";
  });
  if (!usedBefore) store.set("recite_card_hidden", "true");
  if (card && window.Recite && store.get("recite_card_hidden") !== "true") {
    card.hidden = false;
    var watchRecite = function () { showHowto(HOWTO.indexOf("recite")); };
    document.getElementById("recite-card-watch").addEventListener("click", watchRecite);
    document.getElementById("recite-card-video").addEventListener("click", watchRecite);
    document.getElementById("recite-card-try").addEventListener("click", tryRecite);
    document.getElementById("recite-card-close").addEventListener("click", function () {
      store.set("recite_card_hidden", "true");
      card.hidden = true;
    });
  }

  // Show the guided walkthrough automatically the first time the app is opened
  // (after the first table render so the first row's controls exist).
  if (!isGuideSeen()) {
    requestAnimationFrame(function () { requestAnimationFrame(showGuide); });
  }

  // Unique users: a random id kept on this phone is sent at most once a day (counter/ worker).
  // Live site only, so testing on localhost or ngrok is not counted; Admin mode (the owner) neither.
  (function countUser() {
    var today = new Date().toISOString().slice(0, 10);
    if (location.hostname !== "mohsingdp-ai.github.io" || isAdmin() || store.get("user_count_day") === today) return;
    var id = store.get("user_count_id");
    if (!id) {
      id = crypto.randomUUID();
      if (!store.set("user_count_id", id)) return; // storage blocked: every visit would look like a new phone
    }
    if (navigator.sendBeacon(USER_COUNTER + "/hit", id)) store.set("user_count_day", today);
  })();
})();


