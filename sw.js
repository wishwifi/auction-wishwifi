/* 경매온 서비스 워커 — 오프라인에서도 마지막으로 본 화면을 보여 줍니다.
   · 화면을 그리는 파일(HTML·CSS·JS)만 미리 받아 둡니다.
   · 물건 데이터는 4.8MB 라서 미리 받지 않습니다. 화면이 뜬 뒤 필요한 청크만
     받아 두고, 같은 버전(?v=)이면 캐시에서 바로 씁니다. */
var CACHE = "auction-v20261217a";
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
  "assets/share.js"
];

/* 최신을 먼저 확인하고, 실패하면 캐시로 대신한다(작은 파일용) */
function networkFirst(req) {
  return fetch(req).then(function (res) {
    var copy = res.clone();
    caches.open(CACHE).then(function (c) { c.put(req, copy); });
    return res;
  }).catch(function () {
    return caches.match(req);
  });
}

/* 캐시 먼저, 없으면 네트워크에서 받아 둔다(?v= 버전이 붙은 데이터용) */
function cacheFirst(req) {
  return caches.match(req).then(function (hit) {
    if (hit) return hit;
    return fetch(req).then(function (res) {
      if (res && res.status === 200) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
      }
      return res;
    });
  });
}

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

  /* 요약 인덱스는 항상 최신을 먼저 확인한다(작은 파일) */
  if (url.pathname === "/data/index.json") {
    ev.respondWith(networkFirst(req));
    return;
  }

  /* 물건 청크·개별 물건 파일은 ?v= 버전이 붙어 있어 바뀌면 URL 이 바뀐다.
     그래서 캐시 먼저 쓰고, 없으면 네트워크에서 받아 둔다. */
  if (url.pathname.indexOf("/data/") === 0) {
    ev.respondWith(cacheFirst(req));
    return;
  }

  ev.respondWith(caches.match(req).then(function (hit) {
    if (hit) return hit;
    return fetch(req).then(function (res) {
      if (res && res.status === 200 && res.type === "basic") {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match("index.html");
    });
  }));
});
