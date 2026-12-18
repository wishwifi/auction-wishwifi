/* =========================================================================
   assets/app.js — 페이지별 화면 조립
   body[data-page] = home | search | item | calendar | courts | regions | calculators | glossary | apt
   ========================================================================= */
(function () {
  "use strict";

  var C = window.AuctionCore;
  var CFG = window.AUCTION_CONFIG || {};
  var GATE_CFG = CFG.gate || {};
  var MAX = GATE_CFG.maxDailyViews === undefined ? 15 : GATE_CFG.maxDailyViews;

  var state = { data: null, index: null, items: [], meta: {}, today: C.todayIso() };
  /* itemsState.items === null 이면 아직 목록을 받는 중이다(빈 결과와 구분) */
  var itemsState = { items: null, loading: false, partial: false, waiting: [] };

  function $(id) { return document.getElementById(id); }
  function setHtml(id, html) { var el = $(id); if (el) el.innerHTML = html; }
  function qs(name) {
    var m = new RegExp("[?&]" + name + "=([^&#]*)").exec(window.location.search);
    return m ? decodeURIComponent(m[1].replace(/\+/g, " ")) : "";
  }

  /* ------------------------------------------------------------ 데이터 */
  function isSampleItem(it) {
    if (!it) return true;
    if (it.kind === "sample") return true;
    var label = String(it.sourceLabel || "");
    return label.indexOf("샘플") >= 0 || label.indexOf("예시") >= 0;
  }

  /** 예시·더미 물건은 어떤 경우에도 화면에 올리지 않는다 */
  function cleanData(d) {
    if (!d || !Array.isArray(d.items)) return null;
    var meta = d.meta || {};
    if (meta.source === "sample") meta.source = "";
    return { meta: meta, items: d.items.filter(function (it) { return !isSampleItem(it); }) };
  }

  /* --- 분할 데이터 로딩 -------------------------------------------------
     예전에는 모든 페이지가 assets/auctions-data.js(4.8MB)를 <script> 로 먼저
     받고, 이어서 data/auctions.json(5.7MB)을 fetch 해 같은 데이터를 두 번
     받았다. 이제는
       · data/index.json        요약(집계)만 먼저 받아 첫 화면을 바로 그린다
       · data/items-<n>.json    목록이 필요한 페이지만 청크를 병렬로 받는다
       · data/item/<id>.json    상세 페이지는 자기 물건 하나만 받는다
     받은 청크는 버전(?v=)이 같으면 브라우저 캐시에서 다시 쓴다. */
  var DATA_CFG = CFG.data || {};
  var INDEX_URL = DATA_CFG.index || "data/index.json";
  var ITEM_DIR = DATA_CFG.itemDir || "data/item/";

  function fetchJson(url, opts) {
    return fetch(url, opts).then(function (r) {
      if (!r || !r.ok) throw new Error("HTTP " + (r && r.status ? r.status : "?"));
      return r.json();
    });
  }

  function buildInfo() { return (state.index && state.index.build) || {}; }

  function versionSuffix() {
    var v = buildInfo().version;
    return v ? "?v=" + encodeURIComponent(v) : "";
  }

  function chunkUrls() {
    var list = buildInfo().chunks;
    return (list && list.length ? list : (DATA_CFG.chunks || [])).slice();
  }

  function applyItems(items) {
    var clean = cleanData({ meta: state.meta, items: items || [] });
    state.data = clean || { meta: state.meta, items: [] };
    state.items = state.data.items;
    return state.items;
  }

  function settleItems(items, partial) {
    applyItems(items);
    itemsState.items = state.items;
    itemsState.partial = !!partial;
    var queue = itemsState.waiting.slice();
    itemsState.waiting.length = 0;
    queue.forEach(function (cb) {
      try { cb(state.items); } catch (e) { if (window.console) console.error("[auction] item load handler", e); }
    });
  }

  /** 물건 목록(청크)을 한 번만 받아 두고, 준비되면 cb 를 부른다 */
  function whenItems(cb) {
    if (itemsState.items) { cb(itemsState.items); return; }
    itemsState.waiting.push(cb);
    if (itemsState.loading) return;
    itemsState.loading = true;
    var urls = chunkUrls();
    if (!urls.length) { settleItems([]); return; }
    var parts = [], pending = urls.length, failed = false;

    function done() {
      if (pending === 0 && !failed) settleItems([].concat.apply([], parts));
    }
    function loadChunk(url, i, retry) {
      fetchJson(url + versionSuffix()).then(function (d) {
        parts[i] = (d && d.items) || [];
        pending -= 1;
        done();
      }, function () {
        if (retry) { loadChunk(url, i, false); return; }
        if (failed) return;
        failed = true;
        if (window.console) console.warn("[auction] 목록 청크를 받지 못했습니다: " + url);
        // 한 청크가 끝내 실패하면 받은 것만 쓰고, 화면에 일부만 보인다고 알린다
        var have = [];
        parts.forEach(function (p) { if (p) have = have.concat(p); });
        settleItems(have, true);
      });
    }
    urls.forEach(function (url, i) { loadChunk(url, i, true); });
  }

  /** 그 물건 1건만 받는다(상세 페이지) */
  function loadItem(id, cb) {
    if (!id) { cb(null); return; }
    fetchJson(ITEM_DIR + C.itemFileName(id) + ".json" + versionSuffix()).then(function (it) {
      cb(it && !isSampleItem(it) ? it : null);
    }, function () {
      // 캐시 무효화 등으로 개별 파일을 못 받으면 목록에서 찾아본다
      whenItems(function () {
        var hit = null;
        for (var i = 0; i < state.items.length; i++) if (state.items[i].id === id) hit = state.items[i];
        cb(hit);
      });
    });
  }

  /* 데이터 고지: 예시 배너 없이, 수집 기준·빈 상태만 알린다 */
  function dataNotice() {
    var el = $("data-note");
    if (!el) return;
    var loading = itemsState.items === null;
    var count = loading ? (state.meta.count || 0) : state.items.length;
    if (!count && !loading && itemsState.partial) {
      el.innerHTML = '<div class="banner banner--info">물건 목록을 불러오지 못했습니다. 잠시 후 새로고침해 주세요.</div>';
      el.hidden = false;
    } else if (!count && !loading) {
      el.innerHTML = '<div class="banner banner--info">아직 수집된 물건이 없습니다. 온비드·법원경매 수집기가 실행되면 물건이 자동으로 채워집니다.</div>';
      el.hidden = false;
    } else if (count) {
      var upd = state.meta.updatedAt ? String(state.meta.updatedAt).slice(0, 10) : "";
      el.innerHTML = '<div class="banner banner--info">' +
        (upd ? "데이터 기준 " + C.fmtDate(upd) + " · " : "") + C.fmtNum(count) + "건" +
        (state.meta.source === "onbid" ? " (온비드 공공데이터)" : "") +
        (itemsState.partial ? " · <b>일부 목록을 불러오지 못했습니다</b>" : "") + "</div>";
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
  function renderEmptyHome() {
    var msg = '<p class="empty">아직 수집된 물건이 없습니다. 온비드·법원경매 수집기가 실행되면 자동으로 채워집니다.</p>';
    ["home-stats", "home-upcoming", "home-popular", "home-new", "home-regions", "home-courts", "home-day-list", "home-apt"].forEach(function (id) { setHtml(id, msg); });
    setHtml("home-cal-month", "기일 없음");
    setHtml("home-calendar", "");
    setHtml("home-day-title", "매각기일 없음");
  }

  function initHome() {
    var today = state.today;
    /* 목록을 이미 받았는데 0건일 때만 '물건 없음'으로 단정한다.
       (요약 인덱스를 못 받은 경우에도 목록으로 화면을 채운다) */
    if (itemsState.items && !state.items.length) { renderEmptyHome(); return; }

    var loading = '<p class="empty">물건 목록을 불러오는 중…</p>';

    /* 요약 인덱스만으로 먼저 그리는 부분(통계·지역 막대·법원 표·달력) */
    var s = C.statsFromIndex(state.index, today);
    setHtml("home-stats", C.renderStats(s, today));
    setHtml("home-regions", C.renderBars(s.bySido, { href: "search.html" }));
    setHtml("home-courts", C.renderCourtTable(s.byCourt.slice(0, 8)));
    ["home-upcoming", "home-popular", "home-new", "home-day-list", "home-apt"].forEach(function (id) { setHtml(id, loading); });
    setHtml("home-day-title", "불러오는 중…");

    var now = C.parseIso(today);
    var y = now.getFullYear(), m = now.getMonth() + 1;
    var selected = "";

    function monthKey() { return y + "-" + String(m).padStart(2, "0"); }

    /** 달력에 쓸 날짜별 건수 — 목록을 받았으면 물건에서, 아니면 인덱스에서 */
    function dateCounts() {
      var out = {};
      if (itemsState.items) {
        state.items.forEach(function (it) { out[it.auctionDate] = (out[it.auctionDate] || 0) + 1; });
      } else {
        var bd = (state.index && state.index.byDate) || {};
        Object.keys(bd).forEach(function (k) { out[k] = bd[k]; });
      }
      return out;
    }

    function highlight(date) {
      var cells = document.querySelectorAll("#home-calendar .cal__day");
      for (var i = 0; i < cells.length; i++) cells[i].classList.toggle("active", cells[i].getAttribute("data-date") === date);
    }

    function paintMonth() {
      var cal = C.calendarFromCounts(dateCounts(), y, m);
      setHtml("home-cal-month", y + "년 " + m + "월");
      setHtml("home-calendar", C.renderCalendar(cal, { max: 3 }));
      var days = Object.keys(cal.counts).filter(function (d) { return d.slice(0, 7) === monthKey(); }).sort();
      var first = days[0] || (monthKey() + "-01");
      if (!selected || selected.slice(0, 7) !== monthKey()) selected = first;
      paintDay(selected);
    }

    function paintDay(date) {
      selected = date;
      highlight(date);
      if (!itemsState.items) {
        setHtml("home-day-title", C.fmtDate(date) + " · 불러오는 중");
        setHtml("home-day-list", loading);
        return;
      }
      var list = C.sortItems(state.items.filter(function (it) { return it.auctionDate === date; }), "date");
      setHtml("home-day-title", C.fmtDate(date) + " · " + list.length + "건");
      setHtml("home-day-list", list.length ? list.map(function (it) { return C.renderCompactRow(it, today); }).join("")
        : '<p class="empty">이 날은 매각기일이 없습니다.</p>');
    }

    paintMonth();

    var calEl = $("home-calendar");
    if (calEl) {
      calEl.addEventListener("click", function (ev) {
        var t = ev.target;
        while (t && t !== calEl && !(t.hasAttribute && t.hasAttribute("data-date"))) t = t.parentNode;
        if (!t || !t.hasAttribute || !t.hasAttribute("data-date")) return;
        var iso = t.getAttribute("data-date");
        if (iso.slice(0, 7) !== monthKey()) {
          var p = iso.split("-"); y = Number(p[0]); m = Number(p[1]);
          selected = iso;
          paintMonth();
        } else paintDay(iso);
      });
    }
    var goCal = $("home-cal-link");
    if (goCal) goCal.href = "calendar.html";

    /* 물건 목록(청크)이 도착하면 목록·그날 물건을 채운다(첫 화면은 이미 그려짐) */
    whenItems(function () {
      dataNotice();
      if (!state.items.length) { renderEmptyHome(); return; }
      if (!state.index) {
        // 요약 인덱스를 못 받았을 때는 목록으로 집계를 대신 채운다
        var full = C.stats(state.items, today);
        setHtml("home-stats", C.renderStats(full, today));
        setHtml("home-regions", C.renderBars(full.bySido, { href: "search.html" }));
        setHtml("home-courts", C.renderCourtTable(full.byCourt.slice(0, 8)));
      }
      var upcoming = C.sortItems(state.items.filter(function (it) { return it.auctionDate >= today; }), "date").slice(0, 6);
      setHtml("home-upcoming", upcoming.length ? upcoming.map(function (it) { return C.renderCompactRow(it, today); }).join("")
        : '<p class="empty">예정된 매각기일이 없습니다.</p>');
      setHtml("home-popular", C.renderItemCards(C.sortItems(state.items, "views").slice(0, 3), { today: today }));
      setHtml("home-new", C.renderItemCards(C.sortItems(state.items.filter(function (it) { return it.failedCount === 0; }), "date").slice(0, 3), { today: today }));
      var aptRec = C.aptRecommend(state.items, {});
      setHtml("home-apt", C.renderAptCards(aptRec.list.slice(0, 3), {
        today: today,
        emptyMessage: "아파트 추천 대상 물건이 없습니다."
      }));
      bindAptCalc($("home-apt"), aptById(state.items));
      paintMonth();
    });
  }

  /* ------------------------------------------------------------ 검색 */
  /* 상세 조건(감정가·최저가·면적·유찰·기일·자산구분·처분방식) 입력 id */
  var ADV_IDS = {
    appraisalMin: "f-appraisal-min", appraisalMax: "f-appraisal-max",
    minPriceMin: "f-minprice-min", minPriceMax: "f-minprice-max",
    landMin: "f-land-min", landMax: "f-land-max",
    buildingMin: "f-building-min", buildingMax: "f-building-max",
    failedMin: "f-failed-min", failedMax: "f-failed-max",
    dateFrom: "f-date-from", dateTo: "f-date-to",
    asset: "f-asset", disposal: "f-disposal"
  };

  var PAGE_STEP = 60;

  function numOrNull(v) {
    var s = String(v === null || v === undefined ? "" : v).replace(/[^0-9.\-]/g, "");
    if (!s) return null;
    var n = Number(s);
    return isNaN(n) ? null : n;
  }

  /** 만원 단위 입력 → 원 */
  function manToWon(v) {
    var n = numOrNull(v);
    return n === null ? null : Math.round(n * 10000);
  }

  function parseConds(raw) {
    var out = {};
    String(raw || "").split(",").forEach(function (pair) {
      var p = pair.split(":");
      if (p.length !== 2) return;
      var k = p[0].trim(), v = p[1].trim();
      if (!k || (v !== "y" && v !== "n")) return;
      out[k] = v;
    });
    return out;
  }

  function serialConds(conds) {
    return Object.keys(conds).filter(function (k) { return conds[k] === "y" || conds[k] === "n"; })
      .map(function (k) { return k + ":" + conds[k]; }).join(",");
  }

  function condSpecByKey(key) {
    var list = C.RIGHTS_CONDS || [];
    for (var i = 0; i < list.length; i++) if (list[i].key === key) return list[i];
    return { key: key, label: key };
  }

  /** 구간 표기: 최소=최대여도 되는 경우 값을 하나로 */
  function rangeText(min, max, unit) {
    var hasMin = min !== "" && min !== null && min !== undefined;
    var hasMax = max !== "" && max !== null && max !== undefined;
    if (hasMin && hasMax) return (String(min) === String(max) ? min : min + "~" + max) + unit;
    if (hasMin) return min + unit + " 이상";
    return max + unit + " 이하";
  }

  /** 만원 단위 입력값 → 보기 좋은 금액(예: 30000 → 3억원) */
  function wonLabel(v) {
    var n = manToWon(v);
    return n === null ? "" : C.fmtWon(n);
  }

  function wonRangeText(min, max) {
    if ((min === "" || min === null) && (max === "" || max === null)) return "";
    if (min !== "" && min !== null && max !== "" && max !== null) return wonLabel(min) + "~" + wonLabel(max);
    if (min !== "" && min !== null) return wonLabel(min) + " 이상";
    return wonLabel(max) + " 이하";
  }

  function initSearch() {
    var f = {
      q: qs("q") || "",
      sido: qs("sido") || "",
      court: qs("court") || "",
      usage: qs("usage") || "",
      kind: qs("kind") || "",
      sort: qs("sort") || "date",
      maxRate: qs("maxRate") || "",
      appraisalMin: qs("am") || "", appraisalMax: qs("aM") || "",
      minPriceMin: qs("pm") || "", minPriceMax: qs("pM") || "",
      landMin: qs("lm") || "", landMax: qs("lM") || "",
      buildingMin: qs("bm") || "", buildingMax: qs("bM") || "",
      failedMin: qs("fm") || "", failedMax: qs("fM") || "",
      dateFrom: qs("df") || "", dateTo: qs("dt") || "",
      asset: qs("asset") || "", disposal: qs("disp") || "",
      conds: parseConds(qs("cond")),
      includeUnknown: qs("unk") !== "0"
    };

    var sidoSel = $("f-sido"), usageSel = $("f-usage"), courtSel = $("f-court"),
      kindSel = $("f-kind"), sortSel = $("f-sort"), rateSel = $("f-rate"), qInput = $("f-q");

    fillSelect(sidoSel, uniq(state.items.map(function (i) { return i.region.sido; })), "지역 전체", f.sido);
    fillSelect(usageSel, uniq(state.items.map(function (i) { return i.usage; })), "용도 전체", f.usage);
    fillSelect(courtSel, uniq(state.items.map(function (i) { return i.court; })).sort(), "법원 전체", f.court);
    if (kindSel) kindSel.value = f.kind;
    if (sortSel) sortSel.value = f.sort;
    if (rateSel) rateSel.value = f.maxRate;
    if (qInput) qInput.value = f.q;

    /* --- 상세 조건 입력값 복원 --- */
    Object.keys(ADV_IDS).forEach(function (key) {
      var el = $(ADV_IDS[key]);
      if (el) el.value = f[key] === null || f[key] === undefined ? "" : String(f[key]);
    });
    var unknownBox = $("f-include-unknown");
    if (unknownBox) unknownBox.checked = f.includeUnknown;
    (C.RIGHTS_CONDS || []).forEach(function (spec) {
      var el = $("f-cond-" + spec.key);
      if (el) el.value = f.conds[spec.key] || "";
    });

    var adv = $("adv-panel");
    var hasAdv = Object.keys(ADV_IDS).some(function (k) { return f[k] !== ""; }) ||
      C.conditionKeys(f.conds).length > 0 || !f.includeUnknown;
    if (adv && hasAdv) adv.open = true;

    /* --- 선택지에 실제 건수를 붙여, 데이터에 없는 값이 0건임을 보이게 한다 --- */
    function annotate(sel, counterFn) {
      if (!sel || !sel.options) return;
      var counts = {};
      state.items.forEach(function (it) {
        var v = counterFn(it);
        if (!v) return;
        counts[v] = (counts[v] || 0) + 1;
      });
      for (var i = 0; i < sel.options.length; i++) {
        var opt = sel.options[i];
        if (!opt.value) continue;
        var base = opt.value;
        opt.textContent = base + " (" + C.fmtNum(counts[base] || 0) + "건)";
      }
    }
    annotate($("f-asset"), C.assetType);
    annotate($("f-disposal"), C.disposalType);

    function criteria() {
      return {
        q: f.q, sido: f.sido, court: f.court, usage: f.usage, kind: f.kind,
        maxRate: f.maxRate === "" ? null : Number(f.maxRate),
        appraisalMin: manToWon(f.appraisalMin), appraisalMax: manToWon(f.appraisalMax),
        minPriceMin: manToWon(f.minPriceMin), minPriceMax: manToWon(f.minPriceMax),
        landMin: numOrNull(f.landMin), landMax: numOrNull(f.landMax),
        buildingMin: numOrNull(f.buildingMin), buildingMax: numOrNull(f.buildingMax),
        failedMin: numOrNull(f.failedMin), failedMax: numOrNull(f.failedMax),
        dateFrom: f.dateFrom, dateTo: f.dateTo,
        asset: f.asset, disposal: f.disposal,
        conds: f.conds, includeUnknown: f.includeUnknown
      };
    }

    var shown = PAGE_STEP;
    var last = null;

    function activeAdvLabels() {
      var parts = [];
      if (f.appraisalMin !== "" || f.appraisalMax !== "") parts.push("감정가 " + wonRangeText(f.appraisalMin, f.appraisalMax));
      if (f.minPriceMin !== "" || f.minPriceMax !== "") parts.push("최저가 " + wonRangeText(f.minPriceMin, f.minPriceMax));
      if (f.landMin !== "" || f.landMax !== "") parts.push("대지 " + rangeText(f.landMin, f.landMax, "㎡"));
      if (f.buildingMin !== "" || f.buildingMax !== "") parts.push("건물 " + rangeText(f.buildingMin, f.buildingMax, "㎡"));
      if (f.failedMin !== "" || f.failedMax !== "") parts.push("유찰 " + rangeText(f.failedMin, f.failedMax, "회"));
      if (f.dateFrom !== "" || f.dateTo !== "") parts.push("기일 " + rangeText(f.dateFrom, f.dateTo, ""));
      if (f.asset) parts.push("자산 " + f.asset);
      if (f.disposal) parts.push("처분 " + f.disposal);
      C.conditionKeys(f.conds).forEach(function (k) {
        parts.push(condSpecByKey(k).label + (f.conds[k] === "y" ? " 있음" : " 없음"));
      });
      return parts;
    }

    function paintFilterSummary() {
      var parts = activeAdvLabels();
      var badge = $("adv-badge");
      if (badge) {
        badge.textContent = parts.length ? parts.length + "개 적용" : "";
        badge.hidden = !parts.length;
      }
      var sum = $("filter-summary");
      if (sum) {
        sum.innerHTML = parts.length
          ? parts.map(function (p) { return '<span class="filter-chip">' + C.escapeHtml(p) + "</span>"; }).join("")
          : '<span class="dim">상세 조건 없음 — 수집된 물건 전체를 보고 있습니다.</span>';
      }
      var hint = $("cond-hint");
      if (hint) {
        var known = state.items.filter(function (it) { return C.rightsKnown(it); }).length;
        hint.innerHTML = "등기 권리정보가 확인되는 물건 <b>" + C.fmtNum(known) + "</b>건 · 미확인 <b>" +
          C.fmtNum(state.items.length - known) + "</b>건. 미확인 물건은 ‘있음/없음’을 단정하지 않고 <b>권리 미확인</b> 배지로 함께 보여 줍니다.";
      }
    }

    function paint() {
      if (!last) return;
      var list = last.list, total = list.length;
      var slice = list.slice(0, shown);
      var s = last.stats;
      var countHtml = "<b>" + C.fmtNum(total) + "</b>건";
      if (total) {
        countHtml += " · 평균 최저가율 <b>" + C.fmtPct(s.avgRate) + "</b> · 신건 <b>" + C.fmtNum(s.newCount) + "</b>건";
        if (last.unknownCount) countHtml += ' · <span class="dim">권리 미확인 <b>' + C.fmtNum(last.unknownCount) + "</b>건 포함</span>";
      }
      setHtml("result-count", countHtml);
      var emptyMsg = state.items.length
        ? "조건에 맞는 물건이 없습니다. 범위를 넓히거나 조건을 지워 보세요."
        : "아직 수집된 물건이 없습니다. 수집기가 실행되면 물건이 채워집니다.";
      setHtml("result-list", C.renderItemCards(slice, {
        today: state.today,
        unknownIds: last.unknownIds,
        emptyMessage: emptyMsg
      }) + (total > shown
        ? '<div class="more"><button type="button" class="btn btn-ghost" data-more="1">더 보기 — 남은 ' + C.fmtNum(total - shown) + "건</button></div>"
        : ""));
      setHtml("result-summary", total ? C.renderBars(s.bySido.slice(0, 8), { href: "search.html" }) : "");
      var note = $("filter-note");
      if (note) {
        if (last.activeKeys.length && total && last.unknownCount === total) {
          note.innerHTML = "선택한 권리조건을 <b>정밀 확인한 물건이 0건</b>입니다. 아래 결과는 모두 <b>권리 미확인</b> 물건(등기·임차인 자료가 없는 온비드 공매 등)입니다. “미확인 물건 포함”을 해제하면 미확인 결과가 빠집니다.";
          note.hidden = false;
        } else {
          note.hidden = true;
          note.innerHTML = "";
        }
      }
      paintFilterSummary();
    }

    function render(resetPage) {
      if (resetPage !== false) shown = PAGE_STEP;
      var list = C.sortItems(C.filterItems(state.items, criteria()), f.sort);
      var activeKeys = C.conditionKeys(f.conds);
      var unknownIds = {}, unknownCount = 0;
      if (activeKeys.length && f.includeUnknown) {
        list.forEach(function (it) {
          if (C.unknownForConditions(it, f.conds)) { unknownIds[it.id] = 1; unknownCount += 1; }
        });
      }
      last = { list: list, stats: C.stats(list, state.today), unknownIds: unknownIds, unknownCount: unknownCount, activeKeys: activeKeys };
      paint();
      updateUrl({
        q: f.q, sido: f.sido, court: f.court, usage: f.usage, kind: f.kind,
        sort: f.sort === "date" ? "" : f.sort, maxRate: f.maxRate,
        am: f.appraisalMin, aM: f.appraisalMax,
        pm: f.minPriceMin, pM: f.minPriceMax,
        lm: f.landMin, lM: f.landMax,
        bm: f.buildingMin, bM: f.buildingMax,
        fm: f.failedMin, fM: f.failedMax,
        df: f.dateFrom, dt: f.dateTo,
        asset: f.asset, disp: f.disposal,
        cond: serialConds(f.conds), unk: f.includeUnknown ? "" : "0"
      });
    }

    function bind(el, key) {
      if (!el) return;
      el.addEventListener("change", function () { f[key] = el.value; render(); });
    }
    bind(sidoSel, "sido"); bind(usageSel, "usage"); bind(courtSel, "court");
    bind(kindSel, "kind"); bind(sortSel, "sort"); bind(rateSel, "maxRate");
    if (qInput) qInput.addEventListener("input", function () { f.q = qInput.value; render(); });

    /* 상세 조건: 숫자·날짜 입력은 입력 즉시 반영 */
    Object.keys(ADV_IDS).forEach(function (key) {
      var el = $(ADV_IDS[key]);
      if (!el) return;
      el.addEventListener("input", function () { f[key] = el.value; render(); });
      el.addEventListener("change", function () { f[key] = el.value; render(); });
    });

    (C.RIGHTS_CONDS || []).forEach(function (spec) {
      var el = $("f-cond-" + spec.key);
      if (!el) return;
      el.addEventListener("change", function () {
        if (el.value === "y" || el.value === "n") f.conds[spec.key] = el.value;
        else delete f.conds[spec.key];
        render();
      });
    });

    if (unknownBox) unknownBox.addEventListener("change", function () {
      f.includeUnknown = !!unknownBox.checked;
      render();
    });

    var form = $("search-form");
    if (form) form.addEventListener("submit", function (e) { e.preventDefault(); f.q = qInput ? qInput.value : ""; render(); });

    var listEl = $("result-list");
    if (listEl) listEl.addEventListener("click", function (ev) {
      var t = ev.target;
      while (t && t !== listEl && !(t.getAttribute && t.getAttribute("data-more"))) t = t.parentNode;
      if (t && t !== listEl && t.getAttribute && t.getAttribute("data-more")) {
        shown += PAGE_STEP;
        paint();
      }
    });

    var reset = $("f-reset");
    if (reset) reset.addEventListener("click", function () {
      f = {
        q: "", sido: "", court: "", usage: "", kind: "", sort: "date", maxRate: "",
        appraisalMin: "", appraisalMax: "", minPriceMin: "", minPriceMax: "",
        landMin: "", landMax: "", buildingMin: "", buildingMax: "",
        failedMin: "", failedMax: "", dateFrom: "", dateTo: "",
        asset: "", disposal: "", conds: {}, includeUnknown: true
      };
      if (sidoSel) sidoSel.value = ""; if (usageSel) usageSel.value = ""; if (courtSel) courtSel.value = "";
      if (kindSel) kindSel.value = ""; if (sortSel) sortSel.value = "date"; if (rateSel) rateSel.value = "";
      if (qInput) qInput.value = "";
      Object.keys(ADV_IDS).forEach(function (key) { var el = $(ADV_IDS[key]); if (el) el.value = ""; });
      (C.RIGHTS_CONDS || []).forEach(function (spec) { var el = $("f-cond-" + spec.key); if (el) el.value = ""; });
      if (unknownBox) unknownBox.checked = true;
      render();
    });

    render();
  }

  /* ------------------------------------------------------------ 물건 상세 */
  function initItem(it) {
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
    var sidoNames = (state.index && state.index.bySido || []).map(function (r) { return r.key; });
    fillSelect($("c-sido"), sidoNames.length ? sidoNames : uniq(state.items.map(function (i) { return i.region.sido; })), "지역 전체", filter.sido);
    if ($("c-kind")) $("c-kind").value = filter.kind;

    function itemsFiltered() {
      return itemsState.items ? C.filterItems(state.items, { sido: filter.sido, kind: filter.kind }) : null;
    }

    /** 필터가 걸렸는데 목록이 아직 없으면 건수를 보여 주지 않는다(틀린 숫자를 보이지 않게) */
    function countsFor(filtered) {
      if (filtered) {
        var out = {};
        filtered.forEach(function (it) { out[it.auctionDate] = (out[it.auctionDate] || 0) + 1; });
        return out;
      }
      if (!filter.sido && !filter.kind) return (state.index && state.index.byDate) || {};
      return {};
    }

    function paint() {
      var list = itemsFiltered();
      var cal = C.calendarFromCounts(countsFor(list), y, m);
      setHtml("cal-month", y + "년 " + m + "월");
      setHtml("cal-grid", C.renderCalendar(cal, { max: 3 }));
      setHtml("cal-total", C.fmtNum(cal.total) + "건");
      var cells = document.querySelectorAll("#cal-grid .cal__day");
      for (var i = 0; i < cells.length; i++) cells[i].classList.toggle("active", cells[i].getAttribute("data-date") === selected);
      paintDay();
    }

    function paintDay() {
      var filtered = itemsFiltered();
      setHtml("cal-day-title", C.fmtDate(selected) + " 매각기일");
      if (!filtered) {
        setHtml("cal-day-count", "");
        setHtml("cal-day-list", '<p class="empty">물건 목록을 불러오는 중…</p>');
      } else {
        var list = C.sortItems(filtered.filter(function (it) { return it.auctionDate === selected; }), "date");
        setHtml("cal-day-count", list.length + "건");
        setHtml("cal-day-list", C.renderItemCards(list, { today: state.today }));
      }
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
    whenItems(function () { dataNotice(); paint(); });
  }

  /* ------------------------------------------------------------ 🏢 아파트 추천 */
  var aptState = { byId: {}, result: null };

  function aptById(items) {
    var m = {};
    (items || []).forEach(function (it) { m[it.id] = it; });
    return m;
  }

  /** 인라인 "네이버 시세 입력 → 시세차익" 계산기 위임 이벤트 (홈 카드·아파트 추천 페이지 공용) */
  function bindAptCalc(container, byId, onMore) {
    if (!container) return;
    function update(id) {
      var it = byId[id];
      var input = document.getElementById("apt-market-" + id);
      var res = document.getElementById("apt-res-" + id);
      if (!it || !input || !res) return;
      var mp = Math.round(C.toNum(input.value) * 10000);
      res.innerHTML = C.renderAptCalcResult(it, mp);
    }
    container.addEventListener("input", function (ev) {
      var t = ev.target;
      if (t && t.id && t.id.indexOf("apt-market-") === 0) {
        update(t.getAttribute("data-apt-id") || t.id.slice("apt-market-".length));
      }
    });
    container.addEventListener("click", function (ev) {
      var t = ev.target;
      while (t && t !== container && !(t.hasAttribute && (t.hasAttribute("data-apt-calc") || t.hasAttribute("data-apt-more")))) t = t.parentNode;
      if (!t || t === container || !t.hasAttribute) return;
      if (t.hasAttribute("data-apt-more")) { if (onMore) onMore(); return; }
      if (t.hasAttribute("data-apt-calc")) update(t.getAttribute("data-apt-calc"));
    });
  }

  function initApartments() {
    dataNotice();
    var listEl = $("apt-list"), sortEl = $("apt-sort"), capEl = $("apt-capital");
    var f = { sort: qs("sort") || "score", capitalOnly: qs("cap") === "1" };
    var STEP = 30, shown = STEP;
    if (f.sort !== "discount" && f.sort !== "minPrice") f.sort = "score";
    if (sortEl) sortEl.value = f.sort;
    if (capEl) capEl.checked = f.capitalOnly;

    var byId = aptById(state.items);
    aptState.byId = byId;

    function paint() {
      var rec = C.aptRecommend(state.items, { sort: f.sort, capitalOnly: f.capitalOnly });
      aptState.result = rec;
      setHtml("apt-stats", C.renderAptStats(rec.stats));
      setHtml("apt-count", "추천 <b>" + C.fmtNum(rec.list.length) + "</b>건 · 주의 키워드 제외 <b>" + C.fmtNum(rec.stats.excludedRisk) + "</b>건");
      var slice = rec.list.slice(0, shown);
      setHtml("apt-list", C.renderAptCards(slice, {
        today: state.today,
        emptyMessage: "조건에 맞는 아파트 추천 물건이 없습니다. ‘수도권만’을 해제하거나 정렬을 바꿔 보세요."
      }) + (rec.list.length > shown
        ? '<div class="more"><button type="button" class="btn btn-ghost" data-apt-more="1">더 보기 — 남은 ' + C.fmtNum(rec.list.length - shown) + "건</button></div>"
        : ""));
      refreshAds();
    }

    function refreshUrl() {
      updateUrl({ sort: f.sort === "score" ? "" : f.sort, cap: f.capitalOnly ? "1" : "" });
    }

    if (sortEl) sortEl.addEventListener("change", function () { f.sort = sortEl.value || "score"; shown = STEP; refreshUrl(); paint(); });
    if (capEl) capEl.addEventListener("change", function () { f.capitalOnly = !!capEl.checked; shown = STEP; refreshUrl(); paint(); });
    bindAptCalc(listEl, byId, function () { shown += STEP; paint(); });

    paint();
  }

  /* ------------------------------------------------------------ 법원·지역 */
  function initCourts() {
    var s = C.statsFromIndex(state.index, state.today);
    setHtml("court-table", C.renderCourtTable(s.byCourt));
    setHtml("court-bars", C.renderBars(s.byCourt.map(function (c) { return { key: c.key, count: c.count, avgRate: c.avgRate }; }), {}));
    setHtml("court-count", C.fmtNum(s.byCourt.length) + "곳");
    setHtml("court-cards", '<p class="empty">물건 목록을 불러오는 중…</p>');

    whenItems(function () {
      dataNotice();
      var full = C.stats(state.items, state.today);
      if (!state.index) {
        setHtml("court-table", C.renderCourtTable(full.byCourt));
        setHtml("court-bars", C.renderBars(full.byCourt.map(function (c) { return { key: c.key, count: c.count, avgRate: c.avgRate }; }), {}));
        setHtml("court-count", C.fmtNum(full.byCourt.length) + "곳");
      }
      var cards = full.byCourt.slice(0, 6).map(function (c) {
        var list = C.sortItems(state.items.filter(function (i) { return i.court === c.key; }), "date").slice(0, 3);
        return '<div class="panel panel--tight"><div class="panel__head"><h3 class="h3">' + C.escapeHtml(c.key) + "</h3>" +
          '<span class="tag">' + c.count + "건</span></div>" +
          '<p class="small">평균 최저가율 <b>' + C.fmtPct(c.avgRate) + "</b> · 유찰 " + c.failed + "건 · 다음 기일 " + C.fmtDate(c.nextDate) + "</p>" +
          list.map(function (it) { return C.renderCompactRow(it, state.today); }).join("") +
          '<a class="btn btn-ghost btn-sm mt-8" href="search.html?court=' + encodeURIComponent(c.key) + '">이 법원 물건 보기</a></div>';
      }).join("");
      setHtml("court-cards", cards);
    });
  }

  function initRegions() {
    var s = C.statsFromIndex(state.index, state.today);
    setHtml("region-bars", C.renderBars(s.bySido, { href: "search.html" }));
    setHtml("region-total", C.fmtNum(s.total) + "건");
    var rows = s.bySido.map(function (r) {
      return "<tr><th scope=\"row\"><a href=\"search.html?sido=" + encodeURIComponent(r.key) + '">' + C.escapeHtml(r.key) + "</a></th>" +
        "<td>" + C.fmtNum(r.count) + "건</td><td>" + C.fmtPct(r.avgRate) + "</td><td>" + C.fmtWon(r.minPriceSum) + "</td><td>" + C.fmtDate(r.nextDate) + "</td></tr>";
    }).join("");
    setHtml("region-table", '<div class="table-wrap"><table class="table"><thead><tr><th>시·도</th><th>진행</th><th>평균 최저가율</th><th>최저가 합계</th><th>다음 매각기일</th></tr></thead><tbody>' + rows + "</tbody></table></div>");

    /* 시·군·구 표는 요약 인덱스의 집계를 그대로 쓴다 */
    var top = (s.bySigungu || []).slice(0, 12);
    setHtml("region-gugun", '<div class="table-wrap"><table class="table"><thead><tr><th>시·군·구</th><th>진행</th><th>평균 최저가율</th><th>최저가 합계</th><th></th></tr></thead><tbody>' +
      top.map(function (g) {
        return "<tr><th scope=\"row\">" + C.escapeHtml(g.sido) + " " + C.escapeHtml(g.sigungu) + "</th><td>" + g.count + "건</td><td>" +
          C.fmtPct(g.avgRate) + "</td><td>" + C.fmtWon(g.minPriceSum) + '</td><td><a class="link" href="search.html?sido=' + encodeURIComponent(g.sido) + '">보기</a></td></tr>';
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
    if (itemSel) {
      /* 물건 목록은 이 페이지에서 필요할 때(청크 도착 후) 채운다 */
      whenItems(function () {
        if (!state.items.length) return;
        itemSel.innerHTML = '<option value="">직접 입력</option>' + state.items.map(function (it) {
          return '<option value="' + C.escapeHtml(it.id) + '">' + C.escapeHtml(it.region.sigungu + " " + it.usage + " · " + it.caseNo) + "</option>";
        }).join("");
      });
      itemSel.addEventListener("change", function () {
        var id = itemSel.value;
        var it = null;
        for (var i = 0; i < state.items.length; i++) if (state.items[i].id === id) it = state.items[i];
        if (!it) return;
        if ($("bid-appraisal")) $("bid-appraisal").value = Math.round(it.appraisal / 10000);
        if ($("bid-target")) $("bid-target").value = Math.max(50, Math.round(it.minRate));
        if ($("bid-market")) {
          var comp = (it.market && it.market.comps && it.market.comps[0]) ? it.market.comps[0].price : it.appraisal;
          $("bid-market").value = Math.round(comp / 10000);
        }
        if ($("bid-accepted")) $("bid-accepted").value = (((it.rights || {}).accepted || []).reduce(function (s, a) { return s + (a.amount || 0); }, 0)) / 10000;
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

  /* ------------------------------------------------------------ Netlify badge shield */
  /* Netlify's free plan injects /.netlify/scripts/hud and mounts a fixed bottom-right
     iframe (#nl-badge-frame / #nl-hud-frame) that can sit on top of the bottom stay bar
     (Kakao login button and remaining-views meter). style.css hides these selectors with
     !important; this JS removes/neutralizes the nodes as soon as they appear (also for
     later DOM insertions via MutationObserver). The safe-area bottom padding on body and
     .stay-bar is a second line of defence. */
  var NL_HUD_SELECTOR = '#nl-badge-frame, #nl-hud-frame, #nl-badge, #nl-tools, #nl-mini, #nl-card, #nl-pop, ' +
    'iframe[id^="nl-"], iframe[src*="netlify"], iframe[title*="Netlify"], ' +
    'a[href*="netlify.com"], [class*="netlify"], [id*="netlify"], ' +
    'script[data-nf-variant], [data-netlify-site-id], ' +
    '#netlify-badge, .netlify-badge, [data-netlify-badge]';

  function neutralizeNetlifyNode(node) {
    if (!node || !node.style) return;
    try {
      var st = node.style;
      if (st.setProperty) {
        st.setProperty('display', 'none', 'important');
        st.setProperty('visibility', 'hidden', 'important');
        st.setProperty('pointer-events', 'none', 'important');
        st.setProperty('width', '0', 'important');
        st.setProperty('height', '0', 'important');
      } else {
        st.display = 'none';
        st.visibility = 'hidden';
        st.pointerEvents = 'none';
      }
      if (node.setAttribute) node.setAttribute('data-nf-shielded', '1');
      if (String(node.tagName || '').toUpperCase() === 'IFRAME' && node.parentNode && node.parentNode.removeChild) {
        try { node.parentNode.removeChild(node); } catch (e) {}
      }
    } catch (e2) {}
  }

  function looksLikeNetlifyHud(node) {
    if (!node || node.nodeType !== 1) return false;
    var tag = String(node.tagName || '').toUpperCase();
    var id = String(node.id || '');
    var cls = node.getAttribute ? (node.getAttribute('class') || '') : '';
    var src = node.getAttribute ? (node.getAttribute('src') || '') : '';
    var href = node.getAttribute ? (node.getAttribute('href') || '') : '';
    var title = node.getAttribute ? (node.getAttribute('title') || '') : '';
    if (node.hasAttribute && node.hasAttribute('data-nf-variant')) return true;
    if (tag === 'IFRAME' && (/^nl-/.test(id) || /netlify/i.test(src + ' ' + title))) return true;
    if (/netlify|^nl-/i.test(id + ' ' + cls + ' ' + src + ' ' + href + ' ' + title)) return true;
    if (tag === 'SCRIPT' && /\/\.netlify\//.test(src)) return true;
    if (tag === 'A' && /netlify\.com/i.test(href)) return true;
    return false;
  }

  function shieldNetlifyHud() {
    if (!document || !document.querySelectorAll) return;
    try {
      var hits = document.querySelectorAll(NL_HUD_SELECTOR);
      for (var i = 0; i < hits.length; i++) neutralizeNetlifyNode(hits[i]);
    } catch (e) {}
    if (window.MutationObserver && document.body && !window.__auctionNlObserver) {
      try {
        var obs = new window.MutationObserver(function (mutations) {
          for (var m = 0; m < mutations.length; m++) {
            var added = mutations[m].addedNodes || [];
            for (var j = 0; j < added.length; j++) {
              if (looksLikeNetlifyHud(added[j])) neutralizeNetlifyNode(added[j]);
            }
          }
        });
        obs.observe(document.body, { childList: true, subtree: true });
        window.__auctionNlObserver = obs;
      } catch (e2) {}
    }
  }

  window.AuctionApp = window.AuctionApp || {};
  window.AuctionApp.shieldNetlifyHud = shieldNetlifyHud;
  window.AuctionApp.looksLikeNetlifyHud = looksLikeNetlifyHud;
  window.AuctionApp.neutralizeNetlifyNode = neutralizeNetlifyNode;

  /* ------------------------------------------------------------ 부트 */
  /* 페이지별로 필요한 데이터가 다르다.
     · 요약 인덱스만 있으면 되는 곳: home(첫 화면)·courts·regions·calendar(달력)
     · 물건 목록까지 받는 곳: search·home(목록)·calendar(그날 물건)·courts(법원별 물건)·calculators
     · 물건 1건만 받는 곳: item
     · 아예 필요 없는 곳: guide·glossary·privacy */
  var NEEDS_DATA = { home: 1, search: 1, item: 1, calendar: 1, courts: 1, regions: 1, calculators: 1, apt: 1 };

  function finish() {
    shieldNetlifyHud();
    refreshAds();
    var y = $("year");
    if (y) y.textContent = String(new Date().getFullYear());

    // PWA: https 에서만 서비스 워커 등록(로컬 http 개발 중 캐시 방지)
    if ("serviceWorker" in navigator && window.location.protocol === "https:") {
      window.addEventListener("load", function () {
        navigator.serviceWorker.register("sw.js").catch(function () { /* 등록 실패는 무시 */ });
      });
    }
  }

  function start(page) {
    shieldNetlifyHud();
    dataNotice();
    try {
      if (page === "home") initHome();
      else if (page === "search") {
        setHtml("result-list", '<p class="empty">물건 목록을 불러오는 중…</p>');
        whenItems(initSearch);
      } else if (page === "apt") {
        setHtml("apt-list", '<p class="empty">물건 목록을 불러오는 중…</p>');
        whenItems(initApartments);
      } else if (page === "item") loadItem(qs("id"), initItem);
      else if (page === "calendar") initCalendar();
      else if (page === "courts") initCourts();
      else if (page === "regions") initRegions();
      else if (page === "calculators") initCalculators();
      else if (page === "glossary") initGlossary();
    } catch (e) {
      if (window.console && console.error) console.error("[auction] page init failed", e);
    }
    finish();
  }

  (function boot() {
    shieldNetlifyHud();
    var page = document.body.getAttribute("data-page") || "";
    if (!NEEDS_DATA[page]) { start(page); return; }
    fetchJson(INDEX_URL, { cache: "no-store" }).then(function (ix) {
      state.index = ix || {};
      state.meta = (ix && ix.meta) || {};
      start(page);
    }, function () {
      // 요약 인덱스를 받지 못해도 물건 목록·개별 물건은 시도한다
      state.index = null;
      start(page);
    });
  })();
})();
