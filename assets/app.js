/* =========================================================================
   assets/app.js — 페이지별 화면 조립
   body[data-page] = home | search | item | calendar | courts | regions | calculators | glossary
   ========================================================================= */
(function () {
  "use strict";

  var C = window.AuctionCore;
  var CFG = window.AUCTION_CONFIG || {};
  var GATE_CFG = CFG.gate || {};
  var MAX = GATE_CFG.maxDailyViews === undefined ? 15 : GATE_CFG.maxDailyViews;

  var state = { data: null, items: [], meta: {}, today: C.todayIso() };

  function $(id) { return document.getElementById(id); }
  function setHtml(id, html) { var el = $(id); if (el) el.innerHTML = html; }
  function qs(name) {
    var m = new RegExp("[?&]" + name + "=([^&#]*)").exec(window.location.search);
    return m ? decodeURIComponent(m[1].replace(/\+/g, " ")) : "";
  }

  /* ------------------------------------------------------------ 데이터 */
  function loadData() {
    var url = (CFG.data && CFG.data.url) || "data/auctions.json";
    return fetch(url, { cache: "no-store" })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .catch(function () {
        if (window.AUCTION_DATA) return window.AUCTION_DATA;
        return { meta: { source: "none", count: 0 }, items: [] };
      })
      .then(function (d) {
        state.data = d;
        state.items = (d.items || []).slice();
        state.meta = d.meta || {};
        return d;
      });
  }

  function sampleBanner() {
    var el = $("data-note");
    if (!el) return;
    if (state.meta.source === "sample") {
      el.innerHTML = '<div class="banner banner--sample">' +
        '<b>예시 데이터로 동작 중입니다.</b> ' +
        '<span>' + C.escapeHtml(state.meta.notice || "실제 입찰 전 법원경매정보·온비드에서 사건번호로 확인하세요.") + "</span>" +
        "</div>";
      el.hidden = false;
    } else if (state.meta.updatedAt) {
      el.innerHTML = '<div class="banner banner--info">데이터 기준 ' + C.fmtDate(state.meta.updatedAt.slice(0, 10)) +
        " · " + C.fmtNum(state.items.length) + "건" +
        (state.meta.source === "onbid" ? " (온비드 공공데이터)" : "") + "</div>";
      el.hidden = false;
    }
  }

  /* ------------------------------------------------------------ 공통 */
  function fillSelect(sel, values, placeholder, current) {
    if (!sel) return;
    var html = '<option value="">' + placeholder + "</option>";
    values.forEach(function (v) {
      html += '<option value="' + C.escapeHtml(v) + '"' + (v === current ? " selected" : "") + ">" + C.escapeHtml(v) + "</option>";
    });
    sel.innerHTML = html;
  }

  function uniq(arr) {
    var seen = {}, out = [];
    arr.forEach(function (v) { if (!seen[v]) { seen[v] = 1; out.push(v); } });
    return out;
  }

  function refreshAds() {
    if (window.AuctionAds && window.AuctionAds.refresh) window.AuctionAds.refresh();
  }

  function updateUrl(params) {
    try {
      var p = new URLSearchParams(window.location.search);
      Object.keys(params).forEach(function (k) {
        if (params[k]) p.set(k, params[k]); else p.delete(k);
      });
      var q = p.toString();
      window.history.replaceState(null, "", window.location.pathname + (q ? "?" + q : ""));
    } catch (e) { /* 무시 */ }
  }

  /* ------------------------------------------------------------ 홈 */
  function initHome() {
    var s = C.stats(state.items, state.today);
    setHtml("home-stats", C.renderStats(s, state.today));

    var upcoming = C.sortItems(state.items.filter(function (it) { return it.auctionDate >= state.today; }), "date").slice(0, 6);
    setHtml("home-upcoming", upcoming.length ? upcoming.map(function (it) { return C.renderCompactRow(it, state.today); }).join("")
      : '<p class="empty">예정된 매각기일이 없습니다.</p>');

    setHtml("home-popular", C.renderItemCards(C.sortItems(state.items, "views").slice(0, 3), { today: state.today }));
    setHtml("home-new", C.renderItemCards(C.sortItems(state.items.filter(function (it) { return it.failedCount === 0; }), "date").slice(0, 3), { today: state.today }));
    setHtml("home-regions", C.renderBars(s.bySido, { href: "search.html" }));
    setHtml("home-courts", C.renderCourtTable(s.byCourt.slice(0, 8)));

    var now = C.parseIso(state.today);
    var y = now.getFullYear(), m = now.getMonth() + 1;
    function paintMonth() {
      var cal = C.calendar(state.items, y, m);
      setHtml("home-cal-month", y + "년 " + m + "월");
      setHtml("home-calendar", C.renderCalendar(cal, { max: 3 }));
      var days = Object.keys(cal.counts).filter(function (d) { return d.slice(0, 7) === y + "-" + String(m).padStart(2, "0"); }).sort();
      var first = days[0] || (y + "-" + String(m).padStart(2, "0") + "-01");
      paintDay(first);
    }
    function paintDay(date) {
      var list = C.sortItems(state.items.filter(function (it) { return it.auctionDate === date; }), "date");
      setHtml("home-day-title", C.fmtDate(date) + " · " + list.length + "건");
      setHtml("home-day-list", list.length ? list.map(function (it) { return C.renderCompactRow(it, state.today); }).join("")
        : '<p class="empty">이 날은 매각기일이 없습니다.</p>');
      var cells = document.querySelectorAll("#home-calendar .cal__day");
      for (var i = 0; i < cells.length; i++) cells[i].classList.toggle("active", cells[i].getAttribute("data-date") === date);
    }
    paintMonth();
    var calEl = $("home-calendar");
    if (calEl) {
      calEl.addEventListener("click", function (ev) {
        var t = ev.target;
        while (t && t !== calEl && !(t.hasAttribute && t.hasAttribute("data-date"))) t = t.parentNode;
        if (t && t.hasAttribute && t.hasAttribute("data-date")) paintDay(t.getAttribute("data-date"));
      });
    }
    var goCal = $("home-cal-link");
    if (goCal) goCal.href = "calendar.html";
  }

  /* ------------------------------------------------------------ 검색 */
  function initSearch() {
    var f = {
      q: qs("q") || "",
      sido: qs("sido") || "",
      court: qs("court") || "",
      usage: qs("usage") || "",
      kind: qs("kind") || "",
      sort: qs("sort") || "date",
      maxRate: qs("maxRate") || ""
    };
    var sidoSel = $("f-sido"), usageSel = $("f-usage"), courtSel = $("f-court"), kindSel = $("f-kind"), sortSel = $("f-sort"), rateSel = $("f-rate"), qInput = $("f-q");

    fillSelect(sidoSel, uniq(state.items.map(function (i) { return i.region.sido; })), "지역 전체", f.sido);
    fillSelect(usageSel, uniq(state.items.map(function (i) { return i.usage; })), "용도 전체", f.usage);
    fillSelect(courtSel, uniq(state.items.map(function (i) { return i.court; })).sort(), "법원 전체", f.court);
    if (kindSel) kindSel.value = f.kind;
    if (sortSel) sortSel.value = f.sort;
    if (rateSel) rateSel.value = f.maxRate;
    if (qInput) qInput.value = f.q;

    function render() {
      var list = C.filterItems(state.items, {
        q: f.q, sido: f.sido, court: f.court, usage: f.usage, kind: f.kind,
        maxRate: f.maxRate === "" ? null : Number(f.maxRate)
      });
      list = C.sortItems(list, f.sort);
      var s = C.stats(list, state.today);
      setHtml("result-count", '<b>' + C.fmtNum(list.length) + "</b>건" +
        (list.length ? " · 평균 최저가율 <b>" + C.fmtPct(s.avgRate) + "</b> · 신건 <b>" + s.newCount + "</b>건" : ""));
      setHtml("result-list", C.renderItemCards(list, { today: state.today }));
      setHtml("result-summary", list.length ? C.renderBars(s.bySido.slice(0, 8), { href: "search.html" }) : "");
      updateUrl({ q: f.q, sido: f.sido, court: f.court, usage: f.usage, kind: f.kind, sort: f.sort === "date" ? "" : f.sort, maxRate: f.maxRate });
    }

    function bind(el, key) {
      if (!el) return;
      el.addEventListener("change", function () {
        f[key] = el.value;
        render();
      });
    }
    bind(sidoSel, "sido"); bind(usageSel, "usage"); bind(courtSel, "court");
    bind(kindSel, "kind"); bind(sortSel, "sort"); bind(rateSel, "maxRate");
    if (qInput) {
      qInput.addEventListener("input", function () { f.q = qInput.value; render(); });
    }
    var form = $("search-form");
    if (form) form.addEventListener("submit", function (e) { e.preventDefault(); f.q = qInput ? qInput.value : ""; render(); });

    var reset = $("f-reset");
    if (reset) reset.addEventListener("click", function () {
      f = { q: "", sido: "", court: "", usage: "", kind: "", sort: "date", maxRate: "" };
      if (sidoSel) sidoSel.value = ""; if (usageSel) usageSel.value = ""; if (courtSel) courtSel.value = "";
      if (kindSel) kindSel.value = ""; if (sortSel) sortSel.value = "date"; if (rateSel) rateSel.value = "";
      if (qInput) qInput.value = "";
      render();
    });

    render();
  }

  /* ------------------------------------------------------------ 물건 상세 */
  function initItem() {
    var id = qs("id");
    var it = null;
    for (var i = 0; i < state.items.length; i++) if (state.items[i].id === id) it = state.items[i];
    var root = $("item-root");
    if (!it) {
      if (root) root.innerHTML = '<div class="panel"><h1 class="h2">물건을 찾을 수 없습니다</h1>' +
        '<p class="small">사건번호가 바뀌었거나 삭제된 물건입니다. <a href="search.html">물건 검색</a>에서 다시 찾아보세요.</p></div>';
      var t = document.querySelector("title"); if (t) t.textContent = "물건을 찾을 수 없습니다 | 경매온";
      return;
    }
    document.title = it.region.sigungu + " " + it.usage + " " + (it.area.building || it.area.land) + "㎡ 최저가 " +
      C.fmtWon(it.minPrice) + " | " + it.caseNo + " | 경매온";
    var md = document.querySelector('meta[name="description"]');
    if (md) md.setAttribute("content", it.court + " " + it.caseNo + " " + it.address + " · 감정가 " + C.fmtWon(it.appraisal) +
      " · 최저가 " + C.fmtWon(it.minPrice) + "(" + C.fmtPct(it.minRate) + ") · 매각기일 " + C.fmtDate(it.auctionDate) + ". 권리분석 요약과 실거래 비교를 확인하세요.");
    var can = document.querySelector('link[rel="canonical"]');
    if (can) can.setAttribute("href", "https://auction.wishwifi.com/item.html?id=" + encodeURIComponent(it.id));

    function paint(allowed, q) {
      var isAdmin = !!(q && q.admin) || !!(window.AuctionGate && window.AuctionGate.isAdmin && window.AuctionGate.isAdmin());
      var html = C.renderDetail(it, { today: state.today, allowed: allowed, quota: q, admin: isAdmin });
      setHtml("item-head", html.head);
      setHtml("item-facts", html.facts);
      setHtml("item-summary", html.summary);
      setHtml("item-gated", html.gated);
      var calc = $("item-calc-link");
      if (calc) {
        var comp = (it.market && it.market.comps && it.market.comps[0]) ? it.market.comps[0].price : Math.round(it.appraisal * 1.02);
        calc.href = "calculators.html?appraisal=" + Math.round(it.appraisal / 10000) +
          "&minPrice=" + Math.round(it.minPrice / 10000) +
          "&market=" + Math.round(comp / 10000) +
          "&accepted=" + Math.round(((it.rights || {}).accepted || []).reduce(function (s, a) { return s + (a.amount || 0); }, 0) / 10000) +
          "&rent=" + Math.round((((it.rent || {}).monthly) || 0) / 10000);
        calc.hidden = false;
      }
      var remain = $("item-remain");
      if (remain && q) {
        if (q.admin) {
          remain.innerHTML = "🔓 <b>" + C.escapeHtml(C.adminLabel()) + "</b> — 열람 한도·차감 없음 (오늘 " + q.used + "건 확인)";
        } else {
          remain.innerHTML = "오늘 열람 가능 <b>" + q.remaining + "건</b> / " + q.limit + "건" +
            (q.limit >= q.cap ? " (최대 " + q.cap + "건)" : "");
        }
        remain.hidden = false;
      }
      refreshAds();
    }

    var gate = window.AuctionGate;
    function attempt() {
      if (!gate) { paint(false, C.computeQuota({ maxDailyViews: MAX }, {})); return; }
      gate.view(it.id).then(function (res) { paint(res.allowed, res.quota); });
    }
    attempt();
    document.addEventListener("auction:gate", function () {
      // 로그인/체류 보상으로 한도가 늘면 잠금 화면을 다시 확인
      var locked = document.querySelector("#item-gated .gate-lock");
      if (locked) attempt();
      else {
        var q = gate && gate.quota ? gate.quota() : null;
        var remain = $("item-remain");
        if (remain && q) {
          remain.innerHTML = q.admin
            ? "🔓 <b>" + C.escapeHtml(C.adminLabel()) + "</b> — 열람 한도·차감 없음 (오늘 " + q.used + "건 확인)"
            : "오늘 열람 가능 <b>" + q.remaining + "건</b> / " + q.limit + "건";
        }
      }
    });
  }

  /* ------------------------------------------------------------ 캘린더 */
  function initCalendar() {
    var d = qs("date") || state.today;
    var parts = d.split("-");
    var y = Number(parts[0]), m = Number(parts[1]);
    var selected = d;
    var filter = { sido: qs("sido") || "", kind: qs("kind") || "" };
    fillSelect($("c-sido"), uniq(state.items.map(function (i) { return i.region.sido; })), "지역 전체", filter.sido);
    if ($("c-kind")) $("c-kind").value = filter.kind;

    function itemsFiltered() {
      return C.filterItems(state.items, { sido: filter.sido, kind: filter.kind });
    }

    function paint() {
      var list = itemsFiltered();
      var cal = C.calendar(list, y, m);
      setHtml("cal-month", y + "년 " + m + "월");
      setHtml("cal-grid", C.renderCalendar(cal, { max: 3 }));
      setHtml("cal-total", C.fmtNum(cal.total) + "건");
      var cells = document.querySelectorAll("#cal-grid .cal__day");
      for (var i = 0; i < cells.length; i++) cells[i].classList.toggle("active", cells[i].getAttribute("data-date") === selected);
      paintDay();
    }

    function paintDay() {
      var list = C.sortItems(itemsFiltered().filter(function (it) { return it.auctionDate === selected; }), "date");
      setHtml("cal-day-title", C.fmtDate(selected) + " 매각기일");
      setHtml("cal-day-count", list.length + "건");
      setHtml("cal-day-list", C.renderItemCards(list, { today: state.today }));
      updateUrl({ date: selected, sido: filter.sido, kind: filter.kind });
    }

    var grid = $("cal-grid");
    if (grid) grid.addEventListener("click", function (ev) {
      var t = ev.target;
      while (t && t !== grid && !(t.hasAttribute && t.hasAttribute("data-date"))) t = t.parentNode;
      if (!t || !t.hasAttribute) return;
      var iso = t.getAttribute("data-date");
      if (!iso) return;
      if (iso.slice(0, 7) !== y + "-" + String(m).padStart(2, "0")) {
        var p = iso.split("-"); y = Number(p[0]); m = Number(p[1]);
      }
      selected = iso;
      paint();
    });

    if ($("cal-prev")) $("cal-prev").addEventListener("click", function () {
      var s = C.shiftMonth(y, m, -1); y = s.year; m = s.month; paint();
    });
    if ($("cal-next")) $("cal-next").addEventListener("click", function () {
      var s = C.shiftMonth(y, m, 1); y = s.year; m = s.month; paint();
    });
    if ($("cal-today")) $("cal-today").addEventListener("click", function () {
      var p = state.today.split("-"); y = Number(p[0]); m = Number(p[1]); selected = state.today; paint();
    });
    if ($("c-sido")) $("c-sido").addEventListener("change", function () { filter.sido = this.value; paint(); });
    if ($("c-kind")) $("c-kind").addEventListener("change", function () { filter.kind = this.value; paint(); });

    paint();
  }

  /* ------------------------------------------------------------ 법원·지역 */
  function initCourts() {
    var s = C.stats(state.items, state.today);
    setHtml("court-table", C.renderCourtTable(s.byCourt));
    setHtml("court-bars", C.renderBars(s.byCourt.map(function (c) { return { key: c.key, count: c.count, avgRate: c.avgRate }; }), {}));
    setHtml("court-count", C.fmtNum(s.byCourt.length) + "곳");
    var cards = s.byCourt.slice(0, 6).map(function (c) {
      var list = C.sortItems(state.items.filter(function (i) { return i.court === c.key; }), "date").slice(0, 3);
      return '<div class="panel panel--tight"><div class="panel__head"><h3 class="h3">' + C.escapeHtml(c.key) + "</h3>" +
        '<span class="tag">' + c.count + "건</span></div>" +
        '<p class="small">평균 최저가율 <b>' + C.fmtPct(c.avgRate) + "</b> · 유찰 " + c.failed + "건 · 다음 기일 " + C.fmtDate(c.nextDate) + "</p>" +
        list.map(function (it) { return C.renderCompactRow(it, state.today); }).join("") +
        '<a class="btn btn-ghost btn-sm mt-8" href="search.html?court=' + encodeURIComponent(c.key) + '">이 법원 물건 보기</a></div>';
    }).join("");
    setHtml("court-cards", cards);
  }

  function initRegions() {
    var s = C.stats(state.items, state.today);
    setHtml("region-bars", C.renderBars(s.bySido, { href: "search.html" }));
    setHtml("region-total", C.fmtNum(s.total) + "건");
    var rows = s.bySido.map(function (r) {
      return "<tr><th scope=\"row\"><a href=\"search.html?sido=" + encodeURIComponent(r.key) + '">' + C.escapeHtml(r.key) + "</a></th>" +
        "<td>" + C.fmtNum(r.count) + "건</td><td>" + C.fmtPct(r.avgRate) + "</td><td>" + C.fmtWon(r.minPriceSum) + "</td><td>" + C.fmtDate(r.nextDate) + "</td></tr>";
    }).join("");
    setHtml("region-table", '<div class="table-wrap"><table class="table"><thead><tr><th>시·도</th><th>진행</th><th>평균 최저가율</th><th>최저가 합계</th><th>다음 매각기일</th></tr></thead><tbody>' + rows + "</tbody></table></div>");

    var gugun = {};
    state.items.forEach(function (it) {
      var k = it.region.sido + " " + it.region.sigungu;
      if (!gugun[k]) gugun[k] = { key: k, count: 0, rates: [], min: 0, sido: it.region.sido, sigungu: it.region.sigungu };
      gugun[k].count += 1;
      gugun[k].rates.push(it.minRate);
      gugun[k].min += it.minPrice;
    });
    var top = Object.keys(gugun).map(function (k) {
      var g = gugun[k];
      return { key: g.sigungu, count: g.count, avgRate: Math.round(C.avg(g.rates) * 10) / 10, sido: g.sido, sigungu: g.sigungu, min: g.min };
    }).sort(function (a, b) { return b.count - a.count || a.avgRate - b.avgRate; }).slice(0, 12);
    setHtml("region-gugun", '<div class="table-wrap"><table class="table"><thead><tr><th>시·군·구</th><th>진행</th><th>평균 최저가율</th><th>최저가 합계</th><th></th></tr></thead><tbody>' +
      top.map(function (g) {
        return "<tr><th scope=\"row\">" + C.escapeHtml(g.sido) + " " + C.escapeHtml(g.sigungu) + "</th><td>" + g.count + "건</td><td>" +
          C.fmtPct(g.avgRate) + "</td><td>" + C.fmtWon(g.min) + '</td><td><a class="link" href="search.html?sido=' + encodeURIComponent(g.sido) + '">보기</a></td></tr>';
      }).join("") + "</tbody></table></div>");
  }

  /* ------------------------------------------------------------ 계산기 */
  function wonFromMan(id) {
    var el = $(id);
    if (!el) return 0;
    return Math.round(C.toNum(el.value) * 10000);
  }
  function numVal(id, fallback) {
    var el = $(id);
    if (!el) return fallback === undefined ? 0 : fallback;
    return C.toNum(el.value, fallback);
  }

  function initCalculators() {
    /* ---- 1) 입찰가 계산기 ---- */
    var itemSel = $("bid-item");
    if (itemSel && state.items.length) {
      itemSel.innerHTML = '<option value="">직접 입력</option>' + state.items.map(function (it) {
        return '<option value="' + C.escapeHtml(it.id) + '">' + C.escapeHtml(it.region.sigungu + " " + it.usage + " · " + it.caseNo) + "</option>";
      }).join("");
      itemSel.addEventListener("change", function () {
        var id = itemSel.value;
        var it = null;
        for (var i = 0; i < state.items.length; i++) if (state.items[i].id === id) it = state.items[i];
        if (!it) return;
        if ($("bid-appraisal")) $("bid-appraisal").value = Math.round(it.appraisal / 10000);
        if ($("bid-target")) $("bid-target").value = Math.max(50, Math.round(it.minRate));
        if ($("bid-market")) $("bid-market").value = Math.round(((it.market.comps[0] || {}).price || it.appraisal) / 10000);
        if ($("bid-accepted")) $("bid-accepted").value = ((it.rights.accepted || []).reduce(function (s, a) { return s + (a.amount || 0); }, 0)) / 10000;
        if ($("bid-rent")) $("bid-rent").value = ((it.rent || {}).monthly || 0) / 10000;
        bidRun();
      });
    }

    function bidRun() {
      var out = C.calcBid({
        appraisal: wonFromMan("bid-appraisal"),
        targetRate: numVal("bid-target"),
        transferRate: numVal("bid-transfer", 4.6),
        legalRate: numVal("bid-legal", 0.35),
        accepted: wonFromMan("bid-accepted"),
        repair: wonFromMan("bid-repair"),
        eviction: wonFromMan("bid-eviction"),
        marketPrice: wonFromMan("bid-market"),
        minPrice: wonFromMan("bid-min")
      });
      var maxBid = C.calcMaxBid({
        marketPrice: wonFromMan("bid-market"),
        targetMarginRate: numVal("bid-margin", 15),
        transferRate: numVal("bid-transfer", 4.6),
        legalRate: numVal("bid-legal", 0.35),
        accepted: wonFromMan("bid-accepted"),
        repair: wonFromMan("bid-repair"),
        eviction: wonFromMan("bid-eviction")
      });
      var cls = out.margin >= 0 ? "pos" : "neg";
      setHtml("bid-result",
        '<div class="result-big"><span>내 입찰가</span><b>' + C.fmtWon(out.bid) + "</b>" +
          '<em class="' + cls + '">시세 대비 ' + (out.margin >= 0 ? "+" : "") + C.fmtPct(out.marginRate) + "</em></div>" +
        (out.belowMin ? '<p class="warn-line">⚠ 최저가(' + C.fmtWon(out.minPrice) + ")보다 낮습니다. 이 금액으로는 입찰할 수 없습니다.</p>" : "") +
        '<ul class="result-list">' +
          "<li><span>취득세 (" + numVal("bid-transfer", 4.6) + "%)</span><b>" + C.fmtWon(out.transferTax) + "</b></li>" +
          "<li><span>법무·등기 (" + numVal("bid-legal", 0.35) + "%)</span><b>" + C.fmtWon(out.legalFee) + "</b></li>" +
          "<li><span>인수 권리</span><b>" + C.fmtWon(out.accepted) + "</b></li>" +
          "<li><span>수리비</span><b>" + C.fmtWon(out.repair) + "</b></li>" +
          "<li><span>명도비</span><b>" + C.fmtWon(out.eviction) + "</b></li>" +
          '<li class="total"><span>총투자원가</span><b>' + C.fmtWon(out.total) + "</b></li>" +
          '<li class="total"><span>시세(' + C.fmtWon(out.marketPrice) + ") 대비 마진</span><b class=\"" + cls + '">' + C.fmtWon(out.margin) + "</b></li>" +
        "</ul>" +
        (maxBid ? '<p class="small mt-8">목표 마진 ' + numVal("bid-margin", 15) + "%를 지키는 최대 입찰가는 <b>" + C.fmtWon(maxBid) + "</b>입니다.</p>" : ""));
    }
    ["bid-appraisal", "bid-target", "bid-transfer", "bid-legal", "bid-accepted", "bid-repair", "bid-eviction", "bid-market", "bid-min", "bid-margin"].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener("input", bidRun);
      if (el) el.addEventListener("change", bidRun);
    });
    if ($("bid-appraisal")) {
      if (qs("appraisal")) $("bid-appraisal").value = qs("appraisal");
      if (qs("minPrice") && $("bid-min")) $("bid-min").value = qs("minPrice");
      if (qs("market") && $("bid-market")) $("bid-market").value = qs("market");
      if (qs("accepted") && $("bid-accepted")) $("bid-accepted").value = qs("accepted");
      if (qs("rent") && $("bid-rent")) $("bid-rent").value = qs("rent");
      bidRun();
    }

    /* ---- 2) 배당 계산기 ---- */
    var claimBox = $("dist-claims");
    function claimRow(name, amount, rank, isCost) {
      var div = document.createElement("div");
      div.className = "claim-row";
      div.setAttribute("data-cost", isCost ? "1" : "0");
      div.innerHTML = '<input class="claim-name" type="text" placeholder="채권자 (예: ○○은행 근저당)" value="' + C.escapeHtml(name || "") + '">' +
        '<input class="claim-amount" type="text" inputmode="numeric" placeholder="채권액(만원)" value="' + C.escapeHtml(amount || "") + '">' +
        '<input class="claim-rank" type="number" min="1" max="99" placeholder="순위" value="' + (rank || "") + '">' +
        '<button type="button" class="btn btn-ghost btn-sm claim-del" aria-label="삭제">✕</button>';
      div.querySelector(".claim-del").addEventListener("click", function () { div.remove(); distRun(); });
      div.addEventListener("input", distRun);
      return div;
    }
    if (claimBox && !claimBox.children.length) {
      claimBox.appendChild(claimRow("경매집행비용", "500", 0, true));
      claimBox.appendChild(claimRow("근저당권 ○○은행", "65000", 1, false));
      claimBox.appendChild(claimRow("임차인 보증금", "30000", 2, false));
    }
    function distRun() {
      if (!claimBox) return;
      var rows = [];
      var nodes = claimBox.children;
      var cost = 0;
      for (var i = 0; i < nodes.length; i++) {
        var isCost = nodes[i].getAttribute("data-cost") === "1";
        var amount = nodes[i].querySelector(".claim-amount").value;
        if (isCost) {
          cost = Math.round(C.toNum(amount) * 10000);
          continue;
        }
        if (!amount) continue;
        var rank = nodes[i].querySelector(".claim-rank").value;
        rows.push({
          name: nodes[i].querySelector(".claim-name").value,
          amount: Math.round(C.toNum(amount) * 10000),
          rank: rank === "" ? i + 1 : Number(rank)
        });
      }
      var r = C.calcDist({ salePrice: wonFromMan("dist-price"), cost: cost, claims: rows });
      var body = r.rows.map(function (x) {
        return "<tr><td>" + x.rank + "</td><td>" + C.escapeHtml(x.name || "-") + "</td><td>" + C.fmtWon(x.amount) + "</td><td><b>" +
          C.fmtWon(x.paid) + "</b></td><td>" + (x.short ? '<span class="neg">' + C.fmtWon(x.short) + "</span>" : '<span class="pos">전액</span>') + "</td></tr>";
      }).join("");
      setHtml("dist-result",
        '<div class="result-big"><span>배당 가능액</span><b>' + C.fmtWon(r.totalPaid) + "</b>" +
          '<em>채권 충족률 ' + C.fmtPct(r.coverage) + "</em></div>" +
          '<div class="table-wrap"><table class="table table--sm"><thead><tr><th>순위</th><th>채권자</th><th>채권액</th><th>배당액</th><th>부족액</th></tr></thead><tbody>' + body + "</tbody></table></div>" +
          '<ul class="result-list mt-8">' +
            "<li><span>매각대금</span><b>" + C.fmtWon(r.salePrice) + "</b></li>" +
            "<li><span>집행비용</span><b>-" + C.fmtWon(r.cost) + "</b></li>" +
            '<li class="total"><span>잉여금(소유자에게)</span><b>' + C.fmtWon(r.surplus) + "</b></li>" +
          "</ul>");
    }
    if ($("dist-add")) $("dist-add").addEventListener("click", function () { claimBox.appendChild(claimRow("", "", claimBox.children.length, false)); distRun(); });
    ["dist-price"].forEach(function (id) { if ($(id)) $(id).addEventListener("input", distRun); });
    if ($("dist-price")) { if (!qs("appraisal") && !$("dist-price").value) $("dist-price").value = "70000"; distRun(); }

    /* ---- 3) 대출 수익률 계산기 ---- */
    function loanRun() {
      var r = C.calcLoan({
        investment: wonFromMan("loan-invest"),
        loan: wonFromMan("loan-amount"),
        rate: numVal("loan-rate", 4.6),
        years: numVal("loan-years", 20),
        monthlyRent: wonFromMan("loan-rent"),
        vacancyRate: numVal("loan-vacancy", 5),
        monthlyOpex: wonFromMan("loan-opex"),
        repayment: $("loan-repay") ? $("loan-repay").value : "interest"
      });
      var ltv = wonFromMan("loan-invest") > 0 ? wonFromMan("loan-amount") / wonFromMan("loan-invest") * 100 : 0;
      setHtml("loan-result",
        '<div class="result-big"><span>월 현금흐름</span><b class="' + (r.cashflow >= 0 ? "pos" : "neg") + '">' + C.fmtWon(r.cashflow) + "</b>" +
          '<em>자기자본 수익률 ' + (r.cashOnCash === null ? "-" : C.fmtPct(r.cashOnCash)) + "</em></div>" +
        '<ul class="result-list">' +
          "<li><span>총투자원가</span><b>" + C.fmtWon(wonFromMan("loan-invest")) + "</b></li>" +
          "<li><span>대출 (LTV " + C.fmtPct(ltv, 0) + ")</span><b>" + C.fmtWon(wonFromMan("loan-amount")) + "</b></li>" +
          "<li><span>자기자본</span><b>" + C.fmtWon(r.equity) + "</b></li>" +
          "<li><span>월 임대료(공실 반영)</span><b>" + C.fmtWon(r.effRent) + "</b></li>" +
          "<li><span>월 운영비</span><b>-" + C.fmtWon(wonFromMan("loan-opex")) + "</b></li>" +
          "<li><span>월 원리금" + ($("loan-repay") && $("loan-repay").value === "amortizing" ? "(원리금균등)" : "(이자만)") + "</span><b>-" + C.fmtWon(r.debtService) + "</b></li>" +
          "<li><span>순영업이익(연)</span><b>" + C.fmtWon(r.noi * 12) + "</b></li>" +
          "<li><span>연 현금흐름</span><b>" + C.fmtWon(r.annualCashflow) + "</b></li>" +
          '<li class="total"><span>Cap Rate</span><b>' + C.fmtPct(r.capRate) + "</b></li>" +
          '<li class="total"><span>DSCR</span><b>' + (r.dscr === null ? "-" : r.dscr.toFixed(2)) + "</b></li>" +
        "</ul>" +
        (r.dscr !== null && r.dscr < 1 ? '<p class="warn-line">⚠ DSCR이 1 미만입니다. 임대료만으로 원리금을 감당하지 못합니다.</p>' : ""));
    }
    ["loan-invest", "loan-amount", "loan-rate", "loan-years", "loan-rent", "loan-vacancy", "loan-opex", "loan-repay"].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener("input", loanRun);
      if (el) el.addEventListener("change", loanRun);
    });
    if ($("loan-invest")) {
      // HTML 기본값이 비어 있을 때만 채우고, 결과는 항상 한 번 계산한다
      if (!$("loan-invest").value) $("loan-invest").value = "70000";
      if ($("loan-amount") && !$("loan-amount").value) $("loan-amount").value = "42000";
      if ($("loan-rent") && !$("loan-rent").value) $("loan-rent").value = "250";
      if ($("loan-opex") && !$("loan-opex").value) $("loan-opex").value = "25";
      if ($("loan-rate") && !$("loan-rate").value) $("loan-rate").value = "4.6";
      if ($("loan-vacancy") && !$("loan-vacancy").value) $("loan-vacancy").value = "5";
      loanRun();
    }

    refreshAds();
  }

  /* ------------------------------------------------------------ 용어사전 */
  function initGlossary() {
    var input = $("gloss-search");
    var list = $("gloss-list");
    if (!list) return;
    var terms = list.querySelectorAll("[data-term]");
    function apply() {
      var q = input ? input.value.trim().toLowerCase() : "";
      var shown = 0;
      for (var i = 0; i < terms.length; i++) {
        var t = terms[i];
        var text = (t.getAttribute("data-term") + " " + t.textContent).toLowerCase();
        var ok = !q || text.indexOf(q) >= 0;
        t.hidden = !ok;
        if (ok) shown++;
      }
      var cnt = $("gloss-count");
      if (cnt) cnt.textContent = shown + "개 용어";
      var empty = $("gloss-empty");
      if (empty) empty.hidden = shown !== 0;
    }
    if (input) input.addEventListener("input", apply);
    apply();
  }

  /* ------------------------------------------------------------ 부트 */
  loadData().then(function () {
    sampleBanner();
    var page = document.body.getAttribute("data-page");
    try {
      if (page === "home") initHome();
      else if (page === "search") initSearch();
      else if (page === "item") initItem();
      else if (page === "calendar") initCalendar();
      else if (page === "courts") initCourts();
      else if (page === "regions") initRegions();
      else if (page === "calculators") initCalculators();
      else if (page === "glossary") initGlossary();
    } catch (e) {
      if (window.console && console.error) console.error("[auction] page init failed", e);
    }
    refreshAds();
    var y = $("year");
    if (y) y.textContent = String(new Date().getFullYear());

    // PWA: https 에서만 서비스 워커 등록(로컬 http 개발 중 캐시 방지)
    if ("serviceWorker" in navigator && window.location.protocol === "https:") {
      window.addEventListener("load", function () {
        navigator.serviceWorker.register("sw.js").catch(function () { /* 등록 실패는 무시 */ });
      });
    }
  });
})();
