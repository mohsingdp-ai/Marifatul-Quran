/* Marifatul Quran — Service Worker */

const CACHE = "mq-v53";
const MEDIA_NOTIF_TAG = "mq-media";

function mediaNotifIconUrl() {
  try {
    return new URL("./icon-192.png", self.registration.scope).href;
  } catch (e) {
    return "./icon-192.png";
  }
}

self.addEventListener("message", function (event) {
  var d = event.data;
  if (!d || typeof d !== "object") return;

  if (d.type === "MQ_MEDIA_NOTIF_SHOW") {
    var title = d.title || "Understand The Quran";
    var playing = !!d.playing;
    var opts = {
      body: d.body || "",
      tag: MEDIA_NOTIF_TAG,
      icon: mediaNotifIconUrl(),
      badge: mediaNotifIconUrl(),
      renotify: true,
      requireInteraction: true,
      silent: true,
      ongoing: true,
      data: { scope: self.registration.scope },
      actions: playing
        ? [{ action: "pause", title: d.pauseLabel || "Pause" }]
        : [{ action: "play", title: d.playLabel || "Play" }]
    };

    var p = self.registration.showNotification(title, opts);
    if (event.waitUntil) event.waitUntil(p);
    return;
  }

  if (d.type === "MQ_MEDIA_NOTIF_CLOSE") {
    var p = self.registration.getNotifications({ tag: MEDIA_NOTIF_TAG }).then(function (ns) {
      ns.forEach(function (n) {
        n.close();
      });
    });
    if (event.waitUntil) event.waitUntil(p);
  }
});

self.addEventListener("notificationclick", function (event) {
  event.preventDefault();
  var action = event.action;
  var scope = (event.notification.data && event.notification.data.scope) || self.registration.scope;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (clientList) {
      var client = null;
      for (var i = 0; i < clientList.length; i++) {
        if (clientList[i].url.indexOf(scope) === 0) {
          client = clientList[i];
          break;
        }
      }
      if (!client && clientList.length) client = clientList[0];

      if (client) {
        return client.focus().then(function () {
          if (action === "play" || action === "pause") {
            client.postMessage({ type: "MQ_MEDIA_CONTROL", action: action });
          }
        });
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(scope);
      }
    })
  );
});
// v2: every recording was re-cleaned in place (AI noise removal); the old store is dropped on activate.
const AUDIO_CACHE = "mq-audio-v2";
// Recite (recite.js) keeps its speech model in the library's own cache, and the speech
// engine's runtime files and its vendored library here. Both outlive app updates: ~25-70 MB each time is too much.
const TILAWA_MODEL_CACHE = "tilawa-models";
const TILAWA_RUNTIME_CACHE = "tilawa-runtime";
// Our copy of the model, reference and runtime (recite.js names the same address), and where they
// came from before mq-v53. Same layout and same bytes in both.
const TILAWA_FILES = "https://mohsingdp-ai.github.io/tilawa-v5-files/";
const TILAWA_OLD_FILES = "https://tilawa.dev/v3/";

/**
 * Cached audio is always a full 200 body, but media elements ask for byte ranges when
 * seeking. Returning the whole file for a Range request makes the element restart or
 * give up, so slice the cached body into a proper 206 instead.
 */
function audioCacheResponse(cached, request) {
  const range = request.headers.get("range");
  if (!range) return cached;

  return cached.arrayBuffer().then(function (buf) {
    const size = buf.byteLength;
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!m || (m[1] === "" && m[2] === "")) return cached;

    let start;
    let end;
    if (m[1] === "") {
      // Suffix range: "bytes=-500" means the last 500 bytes.
      start = Math.max(0, size - parseInt(m[2], 10));
      end = size - 1;
    } else {
      start = parseInt(m[1], 10);
      end = m[2] === "" ? size - 1 : Math.min(parseInt(m[2], 10), size - 1);
    }

    if (start > end || start >= size) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": "bytes */" + size }
      });
    }

    return new Response(buf.slice(start, end + 1), {
      status: 206,
      statusText: "Partial Content",
      headers: {
        "Content-Type": cached.headers.get("Content-Type") || "audio/ogg",
        "Content-Length": String(end - start + 1),
        "Content-Range": "bytes " + start + "-" + end + "/" + size,
        "Accept-Ranges": "bytes"
      }
    });
  }).catch(function () {
    return cached;
  });
}

const STATIC = [
  "./",
  "./index.html",
  "./quiz.html",
  "./style.css",
  "./app.js",
  "./material.js",
  "./i18n.js",
  "./hifz.js",
  "./recite.js",
  "./download.js",
  "./morphology-labels.js",
  "./sarf.js",
  "./asset/sarf-counts.json",
  "./data.js",
  "./verses.js",
  "./verses-indopak.js",
  "./indopak-plain.js",
  "./asset/fonts/indopak-nastaleeq.woff2",
  "./asset/fonts/noto-sans-arabic-400.woff2",
  "./asset/fonts/noto-sans-arabic-600.woff2",
  "./timings.js",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png"
];

/**
 * Every para's word meanings and translation, so the quiz works offline on any para (~5.7 MB),
 * and the root dictionary (~2 MB) so a root opens offline too.
 */
const QUIZ_DATA = ["./asset/roots.json"];
for (let p = 1; p <= 30; p++) {
  QUIZ_DATA.push("./asset/word-meanings/para-" + p + ".json", "./asset/translations/maududi/para-" + p + ".json");
}

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (cache) {
      // The app shell must all arrive; quiz data is saved file by file, so one failed para
      // neither blocks the install nor costs the others (it is fetched again when opened).
      return cache.addAll(STATIC).then(function () {
        return Promise.all(QUIZ_DATA.map(function (url) {
          return cache.add(url).catch(function () { /* fetched again when opened */ });
        }));
      });
    })
  );
  self.skipWaiting();
});

/**
 * Recordings that were corrected in place. Their URLs did not change, and the audio cache is
 * keyed by URL and never expires, so a client that already downloaded the wrong take would
 * keep playing it forever. Evict just these instead of dropping the whole audio cache, which
 * would cost offline users every track they have saved.
 */
const AUDIO_EVICT = [
  // Para 1's opening recording is Al-Baqarah 1-7, not Al-Fatihah; it moved to a truthful
  // name, so the old URL is dead weight in any cache that already holds it.
  "./audio/1/1__R1__Al-Fatihah.opus",
  "./audio/2/2__R8__Al-Baqarah.ogg",
  "./audio/6/6__R13__Al-Ma'idah.opus",
  // An-Nisa R1 was re-cut (8:10 -> 5:46) and re-exported over the same URL, so a client
  // holding the old take would keep playing the sections that were meant to come out.
  "./audio/5/5__R1__An-Nisa.opus",
  // Para 20's recordings sat one ruku early: every slot from R2 on carried the previous
  // ruku's lecture. The URLs did not change, only what is behind them, so any client that
  // downloaded them holds the wrong lecture. R1 and R17 are gone entirely.
  "./audio/20/20__R2__An-Naml.opus",
  "./audio/20/20__R3__An-Naml.opus",
  "./audio/20/20__R4__An-Naml.opus",
  "./audio/20/20__R5__Al-Qasas.opus",
  "./audio/20/20__R6__Al-Qasas.opus",
  "./audio/20/20__R7__Al-Qasas.opus",
  "./audio/20/20__R8__Al-Qasas.opus",
  "./audio/20/20__R9__Al-Qasas.opus",
  "./audio/20/20__R10__Al-Qasas.opus",
  "./audio/20/20__R11__Al-Qasas.opus",
  "./audio/20/20__R12__Al-Qasas.opus",
  "./audio/20/20__R1__An-Naml.opus",
  "./audio/20/20__R17__Al-'Ankabut.opus",
  // Para 21 had the same fault from R13 on: each slot carried the previous ruku's lecture.
  // Same URLs, different contents, so a cached copy is the wrong lecture. R19 is gone — its
  // three ayat are the tail of a ruku the next para records.
  "./audio/21/21__R13__As-Sajdah.opus",
  "./audio/21/21__R14__As-Sajdah.opus",
  "./audio/21/21__R15__As-Sajdah.opus",
  "./audio/21/21__R16__Al-Ahzab.opus",
  "./audio/21/21__R17__Al-Ahzab.opus",
  "./audio/21/21__R18__Al-Ahzab.opus",
  "./audio/21/21__R19__Al-Ahzab.opus",
  // Byte copies of their siblings that no row referenced; dropped, so a client holding them
  // is holding a URL that no longer exists.
  "./audio/22/22__R6__Al-Ahzab.opus",
  "./audio/22/22__R19__Ya-Sin.opus"
];

function evictCorrectedAudio() {
  return caches.open(AUDIO_CACHE).then(function (cache) {
    return Promise.all(AUDIO_EVICT.map(function (rel) {
      var href;
      try { href = new URL(rel, self.registration.scope).href; } catch (err) { href = rel; }
      return cache.delete(href, { ignoreSearch: true }).catch(function () { /* not cached */ });
    }));
  }).catch(function () { /* audio cache unavailable */ });
}

self.addEventListener("activate", function (e) {
  e.waitUntil(
    Promise.all([
      caches.keys().then(function (keys) {
        return Promise.all(
          keys.filter(function (k) {
            return k !== CACHE && k !== AUDIO_CACHE && k !== TILAWA_MODEL_CACHE && k !== TILAWA_RUNTIME_CACHE;
          })
              .map(function (k) { return caches.delete(k); })
        );
      }),
      evictCorrectedAudio()
    ])
  );
  self.clients.claim();
});

self.addEventListener("fetch", function (e) {
  var url = e.request.url;

  // Never intercept GitHub API calls, visit counts, or the dev server's live-reload stream (it never ends).
  if (url.includes("api.github.com") || url.includes("cloudflareinsights.com") ||
      url.includes("googletagmanager.com") || url.includes("google-analytics.com") ||
      url.includes("mq-users.omarchy-noop.workers.dev") ||
      url.includes("/__live")) return;

  // Recite's vendored library (~1.1 MB): fresh when online, but kept in the Tilawa cache, which
  // outlives app updates. In the app cache it was deleted on every update, so Recite failed
  // offline until the next online visit even with the model saved.
  if (url.indexOf("/vendor/tilawa/") >= 0 && url.indexOf(self.location.origin) === 0) {
    e.respondWith(
      caches.open(TILAWA_RUNTIME_CACHE).then(function (cache) {
        return fetch(e.request).then(function (res) {
          if (res.status === 200) cache.put(url, res.clone()).catch(function () { /* quota */ });
          return res;
        }).catch(function () {
          return cache.match(url).then(function (c) { return c || caches.match(e.request); });
        });
      })
    );
    return;
  }

  // Recite's speech engine. Its runtime files (versioned paths, never changed) are kept for
  // offline use; the model and Quran reference the library caches itself, so they pass
  // straight through rather than being stored twice. A runtime saved under the old address
  // (28 MB) is used as it is, so an update costs no download and still works offline. A page
  // opened before the update still asks the old address.
  var ownFiles = url.indexOf(TILAWA_FILES) === 0;
  if (ownFiles || url.indexOf(TILAWA_OLD_FILES) === 0) {
    if (url.indexOf("/runtime/ort/") < 0) return;
    e.respondWith(
      caches.open(TILAWA_RUNTIME_CACHE).then(function (cache) {
        return cache.match(url).then(function (cached) {
          return cached || (ownFiles && cache.match(TILAWA_OLD_FILES + url.slice(TILAWA_FILES.length)));
        }).then(function (cached) {
          return cached || fetch(e.request).then(function (res) {
            if (res.status === 200) cache.put(url, res.clone()).catch(function () { /* quota */ });
            return res;
          });
        });
      })
    );
    return;
  }

  // A tapped word's sound from quran.com, ~45 KB each. There are ~77k of them, so none is
  // precached; each one heard is kept here for offline. The whole file is fetched, not the
  // byte range the audio element asks for, so it can be stored and sliced like the rest.
  if (url.indexOf("https://audio.qurancdn.com/wbw/") === 0) {
    e.respondWith(
      caches.open(AUDIO_CACHE).then(function (cache) {
        return cache.match(url).then(function (cached) {
          if (cached) return audioCacheResponse(cached, e.request);
          return fetch(url).then(function (res) {
            if (!res.ok) return res;
            return cache.put(url, res.clone()).catch(function () { /* quota */ }).then(function () {
              return audioCacheResponse(res, e.request);
            });
          });
        });
      })
    );
    return;
  }

  // Audio files: serve from audio cache first, then network
  if (/\.(opus|ogg|wav)(\?|$)/i.test(url)) {
    e.respondWith(
      caches.open(AUDIO_CACHE).then(function (cache) {
        return cache.match(e.request).then(function (cached) {
          // "Re-download fresh copy" asks with cache:"reload"; the app overwrites the saved copy.
          if (cached && e.request.cache !== "reload") return audioCacheResponse(cached, e.request);
          return fetch(e.request).then(function (res) {
            // Only whole, successful bodies are worth keeping. A 206 slice or an error
            // page stored here would fail to decode on every later play of this track,
            // and Cache.put rejects on 206 anyway.
            if (res.status === 200) {
              cache.put(e.request, res.clone()).catch(function () { /* quota / unsupported */ });
            }
            return res;
          });
        });
      }).catch(function () {
        // A failed "Re-download fresh copy" must fail, not hand back the old copy as if new.
        return e.request.cache === "reload" ? Response.error() : caches.match(e.request);
      })
    );
    return;
  }

  // All other requests: network first, fall back to cache (works offline, always fresh online)
  e.respondWith(
    fetch(e.request).then(function (res) {
      // An error page is never kept, and a good cached copy beats it.
      if (!res.ok) return caches.match(e.request).then(function (c) { return c || res; });
      var clone = res.clone();
      caches.open(CACHE).then(function (c) {
        return c.put(e.request, clone);
      }).catch(function () { /* quota / unsupported */ });
      return res;
    }).catch(function () {
      return caches.match(e.request);
    })
  );
});
