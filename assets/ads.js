/* 애드센스 광고 슬롯 초기화 — 동적으로 삽입된 광고도 한 번만 push */
(function () {
  "use strict";
  function refresh() {
    if (!window.adsbygoogle) return;
    var slots = document.querySelectorAll("ins.adsbygoogle");
    for (var i = 0; i < slots.length; i++) {
      var el = slots[i];
      if (el.getAttribute("data-adsbygoogle-status")) continue;
      if (!el.getAttribute("data-ad-client")) continue;
      try {
        (window.adsbygoogle = window.adsbygoogle || []).push({});
      } catch (e) {
        if (window.console && console.warn) console.warn("[ads] push failed", e);
      }
    }
  }
  window.AuctionAds = { refresh: refresh };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", refresh);
  } else {
    refresh();
  }
})();
