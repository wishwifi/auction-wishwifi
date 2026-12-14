/* 경매온 서비스 워커 — 오프라인에서도 마지막으로 본 화면을 보여 줍니다. */
var CACHE = "auction-v20261215b";
var ASSETS = [
  "./",
  "index.html",
  "search.html",
  "item.html",
  "calendar.html",
  "courts.html",
  "regions.html",
  "guide.html",
  "glossary.html",
  "calculators.html",
  "privacy.html",
  "config.js",
  "assets/style.css",
  "assets/core.js",
  "assets/gate.js",
  "assets/app.js",
  "assets/ads.js",
  "assets/share.js",
  "assets/auctions-data.js"
];

self.addEventListener("install", function (ev) {
  ev.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(ASSETS).catch(function () { /* 일부 실패해도 설치 진행 */ });
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (ev) {
  ev.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener("fetch", function (ev) {
  var req = ev.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 데이터(JSON)는 네트워크 우선, 실패하면 캐시
  if (url.pathname.indexOf("/data/") === 0) {
    ev.respondWith(fetch(req).then(function (res) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(req, copy); });
      return res;
    }).catch(function () { return caches.match(req); }));
    return;
  }

  ev.respondWith(caches.match(req).then(function (hit) {
    return hit || fetch(req).then(function (res) {
      if (res && res.status === 200 && res.type === "basic") {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
      }
      return res;
    }).catch(function () { return caches.match("index.html"); });
  }));
});
