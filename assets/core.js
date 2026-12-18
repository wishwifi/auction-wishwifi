/* =========================================================================
   assets/core.js — 경매온 공통 로직
   · 화면과 무관한 순수 함수(포맷·필터·통계·계산기) + HTML 문자열 렌더러
   · 브라우저에서는 window.AuctionCore, Node/테스트에서는 module.exports
   ========================================================================= */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.AuctionCore = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /* ---------------------------------------------------------------- 숫자·날짜 */
  var WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

  function comma(n) {
    var s = String(Math.round(Math.abs(n)));
    return s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  function fmtWon(n) {
    if (n === null || n === undefined || isNaN(n)) return "-";
    var num = Math.round(Number(n));
    var sign = num < 0 ? "-" : "";
    num = Math.abs(num);
    var eok = Math.floor(num / 100000000);
    var man = Math.round((num - eok * 100000000) / 10000);
    if (eok && man) return sign + comma(eok) + "억 " + comma(man) + "만원";
    if (eok) return sign + comma(eok) + "억원";
    return sign + comma(man) + "만원";
  }

  function fmtWonShort(n) {
    if (!n) return "0";
    var eok = Number(n) / 100000000;
    if (eok >= 1) return (Math.round(eok * 10) / 10) + "억";
    return comma(Number(n) / 10000) + "만";
  }

  function fmtPct(x, digits) {
    if (x === null || x === undefined || isNaN(x)) return "-";
    var d = digits === undefined ? 1 : digits;
    return (Math.round(Number(x) * Math.pow(10, d)) / Math.pow(10, d)).toFixed(d) + "%";
  }

  function fmtNum(n) {
    return comma(n);
  }

  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
  }

  /** Date -> "YYYY-MM-DD" (로컬 기준) */
  function isoDate(d) {
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function parseIso(iso) {
    if (!iso) return null;
    var p = String(iso).slice(0, 10).split("-");
    if (p.length !== 3) return null;
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  }

  function todayIso(now) {
    return isoDate(now || new Date());
  }

  function addDays(iso, days) {
    var d = parseIso(iso);
    if (!d) return iso;
    d.setDate(d.getDate() + days);
    return isoDate(d);
  }

  function weekday(iso) {
    var d = parseIso(iso);
    return d ? WEEKDAYS[d.getDay()] : "";
  }

  function fmtDate(iso) {
    if (!iso) return "-";
    var d = parseIso(iso);
    if (!d) return iso;
    return d.getFullYear() + "." + pad2(d.getMonth() + 1) + "." + pad2(d.getDate()) + "(" + WEEKDAYS[d.getDay()] + ")";
  }

  function fmtDateShort(iso) {
    if (!iso) return "-";
    var d = parseIso(iso);
    if (!d) return iso;
    return (d.getMonth() + 1) + "/" + d.getDate();
  }

  function daysBetween(fromIso, toIso) {
    var a = parseIso(fromIso), b = parseIso(toIso);
    if (!a || !b) return null;
    var ms = new Date(b.getFullYear(), b.getMonth(), b.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate());
    return Math.round(ms / 86400000);
  }

  function dday(iso, today) {
    var n = daysBetween(today || todayIso(), iso);
    if (n === null) return "";
    if (n === 0) return "오늘";
    if (n > 0) return "D-" + n;
    return "D+" + Math.abs(n);
  }

  function escapeHtml(s) {
    return String(s === null || s === undefined ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /* ---------------------------------------------------------------- 권리·특수조건
     온비드 목록 API 처럼 등기 권리정보가 내려오지 않는 출처가 있습니다.
     그런 물건은 '없음'으로 단정하지 않고 null(미확인) 로 돌려줍니다.
     화면은 미확인 물건을 '권리정보 미확인' 배지와 함께 별도로 세어 보여 줍니다. */
  var RIGHTS_CONDS = [
    { key: "mortgage", label: "근저당", kw: ["근저당", "저당권"] },
    { key: "tenant", label: "선순위 임차인(대항력)", kw: ["대항력", "선순위 임차", "인수 권리"] },
    { key: "lien", label: "유치권", kw: ["유치권"] },
    { key: "superficies", label: "법정지상권", kw: ["법정지상권"] },
    { key: "grave", label: "분묘기지권", kw: ["분묘기지권", "분묘"] },
    { key: "share", label: "지분매각", kw: ["지분매각", "지분 매각", "지분"] },
    { key: "resale", label: "재매각", kw: ["재매각"] },
    { key: "illegal", label: "위반건축물", kw: ["위반건축물", "위반 건축물"] },
    { key: "farmland", label: "농지취득자격증명", kw: ["농지취득자격증명", "농지 취득"], derive: farmUsage }
  ];

  var FARM_USAGES = ["전", "답", "과수원"];

  function farmUsage(it) {
    return FARM_USAGES.indexOf(String(it.usage || "")) >= 0;
  }

  function condSpec(key) {
    for (var i = 0; i < RIGHTS_CONDS.length; i++) if (RIGHTS_CONDS[i].key === key) return RIGHTS_CONDS[i];
    return null;
  }

  /** 권리 관련 텍스트(등기·임차인·인수권리·체크포인트·태그·주소)를 한 문자열로 */
  function rightsText(it) {
    var r = it.rights || {};
    var parts = [r.baseRight, r.summary, it.address, it.usage, (it.tags || []).join(" ")];
    (r.registry || []).forEach(function (g) { parts.push(g.type, g.detail); });
    (r.accepted || []).forEach(function (a) { parts.push(a.type, a.detail); });
    (r.tenants || []).forEach(function (t) { parts.push(t.name, t.power, t.note); });
    (r.points || []).forEach(function (p) { parts.push(p); });
    return parts.join(" ").toLowerCase();
  }

  /** 등기·임차인 등 구조화된 권리정보가 실제로 있는가 */
  function rightsKnown(it) {
    var r = it.rights || {};
    if (r.verified === false) return false;
    if (r.verified === true) return true;
    if ((r.registry || []).length) return true;
    if ((r.tenants || []).length) return true;
    if ((r.accepted || []).length) return true;
    return false;
  }

  /** 조건값: true(있음) / false(없음) / null(권리정보 미확인) */
  function conditionValue(it, key) {
    var spec = condSpec(key);
    if (!spec) return null;
    if (spec.derive) return !!spec.derive(it);
    var text = rightsText(it);
    for (var i = 0; i < spec.kw.length; i++) {
      if (text.indexOf(spec.kw[i].toLowerCase()) >= 0) return true;
    }
    return rightsKnown(it) ? false : null;
  }

  function conditionKeys(conds) {
    conds = conds || {};
    return Object.keys(conds).filter(function (k) {
      return (conds[k] === "y" || conds[k] === "n") && !!condSpec(k);
    });
  }

  /** 이 물건이 적용된 조건들에서 '미확인'인가 */
  function unknownForConditions(it, conds) {
    var keys = conditionKeys(conds);
    for (var i = 0; i < keys.length; i++) {
      if (conditionValue(it, keys[i]) === null) return true;
    }
    return false;
  }

  /** 조건별 있음/없음/미확인 건수 */
  function conditionStats(items) {
    var out = {};
    RIGHTS_CONDS.forEach(function (spec) {
      var row = { label: spec.label, yes: 0, no: 0, unknown: 0 };
      (items || []).forEach(function (it) {
        var v = conditionValue(it, spec.key);
        if (v === true) row.yes += 1;
        else if (v === false) row.no += 1;
        else row.unknown += 1;
      });
      out[spec.key] = row;
    });
    return out;
  }

  /* 자산구분(온비드 재산유형) — 태그·소유자 표기에서 읽는다. 없으면 "" */
  var ASSET_TYPES = ["압류재산", "기타일반재산", "금융권담보재산", "국유재산", "수탁재산", "일반재산"];

  function assetType(it) {
    var tags = it.tags || [];
    for (var i = 0; i < tags.length; i++) {
      if (ASSET_TYPES.indexOf(tags[i]) >= 0) return tags[i];
    }
    var owner = String(it.owner || "");
    for (var j = 0; j < ASSET_TYPES.length; j++) {
      if (owner.indexOf(ASSET_TYPES[j]) >= 0) return ASSET_TYPES[j];
    }
    return "";
  }

  /** 처분방식: 물건에 값이 있으면 그것, 온비드 공매는 수집기가 매각만 받으므로 '매각' */
  function disposalType(it) {
    if (it.disposal) return String(it.disposal);
    if (it.kind === "onbid") return "매각";
    return "";
  }

  /* ---------------------------------------------------------------- 필터·정렬 */
  function includesText(hay, needle) {
    return String(hay || "").toLowerCase().indexOf(String(needle || "").toLowerCase()) >= 0;
  }

  function bound(v) {
    if (v === undefined || v === null || v === "") return null;
    var n = Number(v);
    return isNaN(n) ? null : n;
  }

  function filterItems(items, f) {
    f = f || {};
    var aMin = bound(f.appraisalMin), aMax = bound(f.appraisalMax);
    var pMin = bound(f.minPriceMin), pMax = bound(f.minPriceMax);
    var lMin = bound(f.landMin), lMax = bound(f.landMax);
    var bMin = bound(f.buildingMin), bMax = bound(f.buildingMax);
    var failMin = bound(f.failedMin), failMax = bound(f.failedMax);
    var from = f.dateFrom || f.from, to = f.dateTo || f.to;
    var conds = f.conds || {};
    var keys = conditionKeys(conds);
    var includeUnknown = f.includeUnknown !== false;

    var out = (items || []).filter(function (it) {
      var i, area;
      if (f.kind && it.kind !== f.kind) return false;
      if (f.sido && it.region.sido !== f.sido) return false;
      if (f.sigungu && it.region.sigungu !== f.sigungu) return false;
      if (f.usage && it.usage !== f.usage) return false;
      if (f.court && it.court !== f.court) return false;
      if (f.status && it.status !== f.status) return false;
      if (f.maxRate !== undefined && f.maxRate !== null && f.maxRate !== "" && it.minRate > Number(f.maxRate)) return false;
      if (aMin !== null && Number(it.appraisal) < aMin) return false;
      if (aMax !== null && Number(it.appraisal) > aMax) return false;
      if (pMin !== null && Number(it.minPrice) < pMin) return false;
      if (pMax !== null && Number(it.minPrice) > pMax) return false;
      if (failMin !== null && Number(it.failedCount) < failMin) return false;
      if (failMax !== null && Number(it.failedCount) > failMax) return false;

      /* 면적: 한쪽이라도 범위를 걸면 면적이 없는 물건은 제외한다(0㎡ 를 '범위 안'으로 오해하지 않도록) */
      area = it.area || {};
      if (lMin !== null || lMax !== null) {
        if (!(Number(area.land) > 0)) return false;
        if (lMin !== null && Number(area.land) < lMin) return false;
        if (lMax !== null && Number(area.land) > lMax) return false;
      }
      if (bMin !== null || bMax !== null) {
        if (!(Number(area.building) > 0)) return false;
        if (bMin !== null && Number(area.building) < bMin) return false;
        if (bMax !== null && Number(area.building) > bMax) return false;
      }

      if (f.asset && assetType(it) !== f.asset) return false;
      if (f.disposal && disposalType(it) !== f.disposal) return false;
      if (f.minPriceMax && it.minPrice > Number(f.minPriceMax)) return false;
      if (from && it.auctionDate < from) return false;
      if (to && it.auctionDate > to) return false;

      for (i = 0; i < keys.length; i++) {
        var v = conditionValue(it, keys[i]);
        if (v === null) {
          if (!includeUnknown) return false;
          continue;
        }
        if (conds[keys[i]] === "y" ? !v : v) return false;
      }

      if (f.q) {
        var hay = [it.caseNo, it.address, it.court, it.usage, it.region.sido, it.region.sigungu, it.region.dong, it.owner, (it.tags || []).join(" ")].join(" ");
        if (!includesText(hay, f.q)) return false;
      }
      return true;
    });
    return out;
  }

  var SORTS = {
    date: function (a, b) { return a.auctionDate < b.auctionDate ? -1 : a.auctionDate > b.auctionDate ? 1 : 0; },
    dateDesc: function (a, b) { return a.auctionDate > b.auctionDate ? -1 : a.auctionDate < b.auctionDate ? 1 : 0; },
    rate: function (a, b) { return a.minRate - b.minRate; },
    rateDesc: function (a, b) { return b.minRate - a.minRate; },
    price: function (a, b) { return b.minPrice - a.minPrice; },
    priceAsc: function (a, b) { return a.minPrice - b.minPrice; },
    views: function (a, b) { return b.views - a.views; }
  };

  function sortItems(items, key) {
    var fn = SORTS[key] || SORTS.date;
    return (items || []).slice().sort(fn);
  }

  /* ---------------------------------------------------------------- 통계 */
  function avg(arr) {
    if (!arr.length) return 0;
    var s = 0;
    for (var i = 0; i < arr.length; i++) s += arr[i];
    return s / arr.length;
  }

  function groupBy(items, keyFn) {
    var map = {};
    (items || []).forEach(function (it) {
      var k = keyFn(it);
      if (!map[k]) map[k] = [];
      map[k].push(it);
    });
    return map;
  }

  function stats(items, today) {
    items = items || [];
    var t = today || todayIso();
    var rates = items.map(function (i) { return i.minRate; });
    var in7 = items.filter(function (i) {
      var d = daysBetween(t, i.auctionDate);
      return d !== null && d >= 0 && d <= 7;
    });
    var todayItems = items.filter(function (i) { return i.auctionDate === t; });
    var bySido = Object.keys(groupBy(items, function (i) { return i.region.sido; })).map(function (sido) {
      var list = items.filter(function (i) { return i.region.sido === sido; });
      return {
        key: sido,
        count: list.length,
        avgRate: Math.round(avg(list.map(function (i) { return i.minRate; })) * 10) / 10,
        minPriceSum: list.reduce(function (s, i) { return s + i.minPrice; }, 0),
        nextDate: list.map(function (i) { return i.auctionDate; }).sort()[0],
        items: list
      };
    }).sort(function (a, b) { return b.count - a.count; });

    var byCourt = Object.keys(groupBy(items, function (i) { return i.court; })).map(function (court) {
      var list = items.filter(function (i) { return i.court === court; });
      return {
        key: court,
        count: list.length,
        avgRate: Math.round(avg(list.map(function (i) { return i.minRate; })) * 10) / 10,
        failed: list.filter(function (i) { return i.failedCount > 0; }).length,
        nextDate: list.map(function (i) { return i.auctionDate; }).sort()[0],
        sum: list.reduce(function (s, i) { return s + i.minPrice; }, 0)
      };
    }).sort(function (a, b) { return b.count - a.count; });

    var byUsage = Object.keys(groupBy(items, function (i) { return i.usage; })).map(function (u) {
      var list = items.filter(function (i) { return i.usage === u; });
      return { key: u, count: list.length, avgRate: Math.round(avg(list.map(function (i) { return i.minRate; })) * 10) / 10 };
    }).sort(function (a, b) { return b.count - a.count; });

    return {
      total: items.length,
      today: todayItems.length,
      week: in7.length,
      newCount: items.filter(function (i) { return i.failedCount === 0; }).length,
      failed: items.filter(function (i) { return i.failedCount > 0; }).length,
      onbid: items.filter(function (i) { return i.kind === "onbid"; }).length,
      court: items.filter(function (i) { return i.kind !== "onbid"; }).length,
      avgRate: Math.round(avg(rates) * 10) / 10,
      avgDiscount: Math.round((100 - avg(rates)) * 10) / 10,
      minPriceSum: items.reduce(function (s, i) { return s + i.minPrice; }, 0),
      bySido: bySido,
      byCourt: byCourt,
      byUsage: byUsage,
      upcoming: in7
    };
  }

  /* ---------------------------------------------------------------- 요약 인덱스
     data/index.json(요약 인덱스)만으로 화면 첫 부분을 그릴 수 있게,
     stats()·calendar() 와 똑같은 모양의 값을 만들어 준다.
     (오늘 날짜에 따라 달라지는 오늘·7일 내 건수는 날짜별 건수로 계산한다.) */
  function statsFromIndex(ix, today) {
    ix = ix || {};
    var t = today || todayIso();
    var byDate = ix.byDate || {};
    var week = 0;
    var dates = Object.keys(byDate);
    for (var i = 0; i < dates.length; i++) {
      var d = daysBetween(t, dates[i]);
      if (d !== null && d >= 0 && d <= 7) week += byDate[dates[i]];
    }
    var sum = ix.totals || {};
    return {
      total: sum.total || 0,
      today: byDate[t] || 0,
      week: week,
      newCount: sum.newCount || 0,
      failed: sum.failed || 0,
      onbid: sum.onbid || 0,
      court: sum.court || 0,
      avgRate: sum.avgRate || 0,
      avgDiscount: sum.avgDiscount || 0,
      minPriceSum: sum.minPriceSum || 0,
      bySido: ix.bySido || [],
      byCourt: ix.byCourt || [],
      byUsage: ix.byUsage || [],
      bySigungu: ix.bySigungu || [],
      upcoming: []
    };
  }

  /* ---------------------------------------------------------------- 캘린더 */
  /** 날짜별 건수만으로 만드는 달력 (요약 인덱스로 첫 화면을 그릴 때) */
  function calendarFromCounts(counts, year, month) {
    counts = counts || {};
    var first = new Date(year, month - 1, 1);
    var startPad = first.getDay();
    var daysInMonth = new Date(year, month, 0).getDate();
    var prevMonthDays = new Date(year, month - 1, 0).getDate();
    var cells = [];
    var i;
    for (i = startPad - 1; i >= 0; i--) {
      var pd = new Date(year, month - 2, prevMonthDays - i);
      cells.push({ iso: isoDate(pd), day: pd.getDate(), count: counts[isoDate(pd)] || 0, inMonth: false });
    }
    for (i = 1; i <= daysInMonth; i++) {
      var d = new Date(year, month - 1, i);
      cells.push({ iso: isoDate(d), day: i, count: counts[isoDate(d)] || 0, inMonth: true });
    }
    while (cells.length % 7 !== 0) {
      var nd = new Date(year, month - 1, cells.length - startPad + 1);
      cells.push({ iso: isoDate(nd), day: nd.getDate(), count: counts[isoDate(nd)] || 0, inMonth: false });
    }
    var weeks = [];
    for (i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
    var prefix = year + "-" + pad2(month);
    var total = 0;
    var keys = Object.keys(counts);
    for (i = 0; i < keys.length; i++) if (keys[i].slice(0, 7) === prefix) total += counts[keys[i]];
    return { year: year, month: month, weeks: weeks, total: total, counts: counts };
  }

  /** 해당 월의 주 단위 배열. 각 셀: {iso, day, count, inMonth} */
  function calendar(items, year, month) {
    var counts = {};
    (items || []).forEach(function (it) {
      counts[it.auctionDate] = (counts[it.auctionDate] || 0) + 1;
    });
    return calendarFromCounts(counts, year, month);
  }

  /** 물건 id -> 상세 JSON 파일 이름 (scripts/build_web_data.py 의 safe_name 과 같은 규칙)
     A-Z a-z 0-9 - _ . ~ 만 그대로 두고 나머지는 UTF-8 바이트의 %XX 로 적는다. */
  function itemFileName(id) {
    var s = String(id === null || id === undefined ? "" : id);
    var out = "";
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      var code = s.charCodeAt(i);
      if (code < 128 && /[A-Za-z0-9\-_.~]/.test(ch)) {
        out += ch;
        continue;
      }
      var cp = code;
      if (code >= 0xD800 && code <= 0xDBFF && i + 1 < s.length) {
        cp = 0x10000 + ((code - 0xD800) << 10) + (s.charCodeAt(i + 1) - 0xDC00);
        i += 1;
      }
      var bytes = [];
      if (cp < 0x80) bytes = [cp];
      else if (cp < 0x800) bytes = [0xC0 | (cp >> 6), 0x80 | (cp & 63)];
      else if (cp < 0x10000) bytes = [0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63)];
      else bytes = [0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63)];
      for (var b = 0; b < bytes.length; b++) {
        out += "%" + (bytes[b] < 16 ? "0" : "") + bytes[b].toString(16).toUpperCase();
      }
    }
    return out || "_";
  }

  function shiftMonth(year, month, delta) {
    var d = new Date(year, month - 1 + delta, 1);
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  }

  /* ---------------------------------------------------------------- 열람 게이트 */
  /** 관리자 배지 문구 */
  var ADMIN_LABEL = "관리자 · 무제한 열람";

  function adminLabel(cfg) {
    cfg = cfg || {};
    if (cfg.adminLabel) return cfg.adminLabel;
    if (cfg.admin && cfg.admin.label) return cfg.admin.label;
    return ADMIN_LABEL;
  }

  /**
   * cfg: {guestDailyViews, memberDailyViews, maxDailyViews, milestones, rewardPerMilestone, adminLabel}
   * st : {member:bool, admin:bool, used:int, claimed:[sec,...]}
   *
   * st.admin === true 이면 관리자 무제한: limit·remaining 은 null(제한 없음).
   * 숫자 한도가 필요한 코드는 반드시 q.admin 을 먼저 확인해야 합니다.
   */
  function computeQuota(cfg, st) {
    cfg = cfg || {};
    st = st || {};
    var guest = cfg.guestDailyViews === undefined ? 3 : cfg.guestDailyViews;
    var memberBase = cfg.memberDailyViews === undefined ? 6 : cfg.memberDailyViews;
    var cap = cfg.maxDailyViews === undefined ? 15 : cfg.maxDailyViews;
    var milestones = cfg.milestones || [60, 180, 300];
    var reward = cfg.rewardPerMilestone === undefined ? 3 : cfg.rewardPerMilestone;
    var member = !!st.member;
    var admin = !!st.admin;
    var claimed = st.claimed || [];
    var used = Math.max(0, st.used || 0);
    if (admin) {
      return {
        admin: true,
        unlimited: true,
        member: true,
        base: memberBase,
        bonusRaw: 0,
        bonus: 0,
        limit: null,
        cap: null,
        hardCap: cap,
        used: used,
        viewUsed: used,
        remaining: null,
        capReached: false,
        maxReached: false,
        nextMilestone: null,
        claimed: claimed.slice(),
        milestones: milestones.slice(),
        label: adminLabel(cfg)
      };
    }
    var bonusRaw = member ? claimed.length * reward : 0;
    var base = member ? memberBase : guest;
    var limit = Math.min(cap, base + bonusRaw);
    var remaining = Math.max(0, limit - used);
    var next = null;
    var i;
    for (i = 0; i < milestones.length; i++) {
      if (claimed.indexOf(milestones[i]) === -1) { next = milestones[i]; break; }
    }
    return {
      admin: false,
      unlimited: false,
      member: member,
      base: base,
      bonusRaw: bonusRaw,
      bonus: limit - base,
      limit: limit,
      cap: cap,
      used: used,
      viewUsed: Math.min(used, limit),
      remaining: remaining,
      capReached: limit >= cap,
      maxReached: limit >= cap && remaining === 0,
      nextMilestone: next,
      claimed: claimed.slice(),
      milestones: milestones.slice()
    };
  }

  /** 체류 초 → 아직 받지 않은 마일스톤 중 달성한 것 */
  function reachedMilestones(seconds, claimed, milestones) {
    var out = [];
    (milestones || []).forEach(function (m) {
      if (seconds >= m && (claimed || []).indexOf(m) === -1) out.push(m);
    });
    return out;
  }

  /* ---------------------------------------------------------------- 계산기 */
  function toNum(v, fallback) {
    var n = Number(String(v === null || v === undefined ? "" : v).replace(/[^0-9.\-]/g, ""));
    if (isNaN(n)) return fallback === undefined ? 0 : fallback;
    return n;
  }

  /** 입찰가·총투자원가·마진 */
  function calcBid(input) {
    var p = input || {};
    var appraisal = toNum(p.appraisal);
    var targetRate = toNum(p.targetRate);
    var transferRate = p.transferRate === undefined ? 4.6 : toNum(p.transferRate);
    var legalRate = p.legalRate === undefined ? 0.35 : toNum(p.legalRate);
    var accepted = toNum(p.accepted);
    var repair = toNum(p.repair);
    var eviction = toNum(p.eviction);
    var marketPrice = toNum(p.marketPrice);
    var minPrice = toNum(p.minPrice);

    var bid = Math.round(appraisal * targetRate / 100);
    var transferTax = Math.round(bid * transferRate / 100);
    var legalFee = Math.round(bid * legalRate / 100);
    var total = bid + transferTax + legalFee + accepted + repair + eviction;
    var margin = marketPrice - total;
    var marginRate = marketPrice > 0 ? margin / marketPrice * 100 : 0;
    var belowMin = minPrice > 0 && bid < minPrice;

    return {
      bid: bid,
      transferTax: transferTax,
      legalFee: legalFee,
      accepted: accepted,
      repair: repair,
      eviction: eviction,
      total: total,
      marketPrice: marketPrice,
      margin: margin,
      marginRate: Math.round(marginRate * 10) / 10,
      belowMin: belowMin,
      minPrice: minPrice
    };
  }

  /** 목표 마진율을 지키는 최대 입찰가 */
  function calcMaxBid(input) {
    var p = input || {};
    var marketPrice = toNum(p.marketPrice);
    var targetMargin = toNum(p.targetMarginRate);
    var transferRate = p.transferRate === undefined ? 4.6 : toNum(p.transferRate);
    var legalRate = p.legalRate === undefined ? 0.35 : toNum(p.legalRate);
    var cost = toNum(p.accepted) + toNum(p.repair) + toNum(p.eviction);
    if (marketPrice <= 0) return 0;
    var allowedTotal = marketPrice * (1 - targetMargin / 100);
    var maxBid = (allowedTotal - cost) / (1 + (transferRate + legalRate) / 100);
    if (maxBid < 0) return 0;
    return Math.floor(maxBid / 10000) * 10000;
  }

  /** 배당 계산 (순위대로 배분) */
  function calcDist(input) {
    var p = input || {};
    var salePrice = toNum(p.salePrice);
    var cost = toNum(p.cost);
    var claims = (p.claims || []).map(function (c, idx) {
      return { name: c.name || ("채권 " + (idx + 1)), amount: toNum(c.amount), rank: c.rank === undefined ? idx + 1 : toNum(c.rank, idx + 1) };
    }).slice().sort(function (a, b) { return a.rank - b.rank; });

    var remain = salePrice - cost;
    var rows = claims.map(function (c) {
      var paid = Math.max(0, Math.min(remain, c.amount));
      remain = remain - paid;
      return {
        name: c.name,
        rank: c.rank,
        amount: c.amount,
        paid: paid,
        short: c.amount - paid,
        full: c.amount > 0 && paid >= c.amount
      };
    });
    var totalClaims = claims.reduce(function (s, c) { return s + c.amount; }, 0);
    var totalPaid = rows.reduce(function (s, r) { return s + r.paid; }, 0);
    return {
      salePrice: salePrice,
      cost: cost,
      rows: rows,
      totalClaims: totalClaims,
      totalPaid: totalPaid,
      surplus: Math.max(0, remain),
      coverage: totalClaims > 0 ? Math.round(totalPaid / totalClaims * 1000) / 10 : 0
    };
  }

  /** 대출 수익률 (이자만 / 원리금균등) */
  function calcLoan(input) {
    var p = input || {};
    var investment = toNum(p.investment);
    var loan = toNum(p.loan);
    var rate = toNum(p.rate);
    var years = p.years === undefined ? 20 : toNum(p.years);
    var rent = toNum(p.monthlyRent);
    var vacancyRate = toNum(p.vacancyRate);
    var opex = toNum(p.monthlyOpex);
    var repayment = p.repayment === "amortizing" ? "amortizing" : "interest";

    var equity = investment - loan;
    var mr = rate / 100 / 12;
    var debtService;
    if (loan <= 0) {
      debtService = 0;
    } else if (repayment === "amortizing" && years > 0 && mr > 0) {
      debtService = loan * mr / (1 - Math.pow(1 + mr, -years * 12));
    } else {
      debtService = loan * mr;
    }
    var effRent = rent * (1 - vacancyRate / 100);
    var noi = effRent - opex;
    var cashflow = noi - debtService;
    return {
      equity: equity,
      debtService: debtService,
      effRent: effRent,
      noi: noi,
      cashflow: cashflow,
      annualCashflow: cashflow * 12,
      cashOnCash: equity > 0 ? Math.round(cashflow * 12 / equity * 1000) / 10 : null,
      capRate: investment > 0 ? Math.round(noi * 12 / investment * 1000) / 10 : 0,
      dscr: debtService > 0 ? Math.round(noi / debtService * 100) / 100 : null,
      leveraged: loan > 0
    };
  }

  /* ---------------------------------------------------------------- 렌더러 */
  function badgeFor(it, today) {
    var out = [];
    if (it.kind === "onbid") out.push('<span class="badge badge--onbid">공매</span>');
    if (it.failedCount === 0) out.push('<span class="badge badge--new">신건</span>');
    else out.push('<span class="badge badge--fail">' + it.failedCount + "회 유찰</span>");
    var d = daysBetween(today || todayIso(), it.auctionDate);
    if (d !== null && d >= 0 && d <= 7) out.push('<span class="badge badge--hot">' + (d === 0 ? "오늘" : "D-" + d) + "</span>");
    return out.join("");
  }

  function renderItemCard(it, opts) {
    opts = opts || {};
    var today = opts.today || todayIso();
    var href = "item.html?id=" + encodeURIComponent(it.id);
    var unknown = (opts.unknownIds && opts.unknownIds[it.id]) ? '<span class="badge badge--unknown">권리 미확인</span>' : "";
    return '' +
      '<article class="item-card">' +
        '<a class="item-card__link" href="' + href + '">' +
          '<div class="item-card__top">' +
            '<span class="item-card__local">' + escapeHtml(it.region.sido + " " + it.region.sigungu) + "</span>" +
            '<span class="badges">' + badgeFor(it, today) + unknown + "</span>" +
          "</div>" +
          '<h3 class="item-card__title">' + escapeHtml(it.usage) + " " + escapeHtml(it.area.building || it.area.land) + "㎡" +
            (it.area.building && it.area.land ? '<span class="dim"> 대지 ' + it.area.land + "㎡</span>" : "") +
          "</h3>" +
          '<p class="item-card__addr">' + escapeHtml(it.address) + "</p>" +
          '<div class="item-card__prices">' +
            '<div><span class="lbl">감정가</span><b>' + fmtWon(it.appraisal) + "</b></div>" +
            '<div><span class="lbl">최저가</span><b class="price">' + fmtWon(it.minPrice) + "</b></div>" +
          "</div>" +
          '<div class="rate"><span class="rate__track"><span class="rate__fill" style="width:' + Math.max(2, Math.min(100, it.minRate)) + '%"></span></span>' +
            '<span class="rate__text">최저가율 ' + fmtPct(it.minRate) + "</span></div>" +
          '<dl class="item-card__meta">' +
            "<div><dt>매각기일</dt><dd>" + fmtDate(it.auctionDate) + "</dd></div>" +
            "<div><dt>법원</dt><dd>" + escapeHtml(it.court) + "</dd></div>" +
            "<div><dt>사건번호</dt><dd>" + escapeHtml(it.caseNo) + "</dd></div>" +
            "<div><dt>보증금</dt><dd>" + fmtWon(it.deposit) + "</dd></div>" +
          "</dl>" +
        "</a>" +
      "</article>";
  }

  function renderItemCards(items, opts) {
    opts = opts || {};
    if (!items || !items.length) {
      return '<p class="empty">' + escapeHtml(opts.emptyMessage || "조건에 맞는 물건이 없습니다. 필터를 바꿔 보세요.") + "</p>";
    }
    return '<div class="cards">' + items.map(function (it) { return renderItemCard(it, opts); }).join("") + "</div>";
  }

  function renderCompactRow(it, today) {
    var d = daysBetween(today || todayIso(), it.auctionDate);
    var cls = d !== null && d >= 0 && d <= 7 ? " hot" : "";
    return '<a class="crow' + cls + '" href="item.html?id=' + encodeURIComponent(it.id) + '">' +
      '<span class="crow__date">' + fmtDateShort(it.auctionDate) + "</span>" +
      '<span class="crow__info"><b>' + escapeHtml(it.region.sigungu + " " + it.region.dong) + "</b> " +
        escapeHtml(it.usage) + " · " + escapeHtml(it.court) + "</span>" +
      '<span class="crow__price">' + fmtWon(it.minPrice) + "</span>" +
      "</a>";
  }

  function renderStats(s, today) {
    return '<div class="stats">' +
      '<div class="stat"><b>' + fmtNum(s.total) + "</b><span>진행 물건</span></div>" +
      '<div class="stat"><b>' + fmtNum(s.week) + "</b><span>7일 내 매각기일</span></div>" +
      '<div class="stat"><b>' + fmtPct(s.avgRate) + "</b><span>평균 최저가율</span></div>" +
      '<div class="stat"><b>' + fmtNum(s.newCount) + "</b><span>신건</span></div>" +
      "</div>";
  }

  function renderCalendar(cal, opts) {
    opts = opts || {};
    var counts = cal.counts;
    var dow = ["일", "월", "화", "수", "목", "금", "토"].map(function (w, i) {
      return '<div class="cal__dow' + (i === 0 ? " sun" : i === 6 ? " sat" : "") + '">' + w + "</div>";
    }).join("");
    var cells = cal.weeks.map(function (week) {
      return week.map(function (c) {
        var max = opts.max || 3;
        var lvl = c.count === 0 ? 0 : c.count >= max ? 3 : c.count >= max - 1 ? 2 : 1;
        return '<button type="button" class="cal__day' + (c.inMonth ? "" : " out") + (c.count ? " has" : "") + '" data-date="' + c.iso + '" data-count="' + c.count + '">' +
          '<span class="cal__num">' + c.day + "</span>" +
          (c.count ? '<span class="cal__count lvl' + lvl + '">' + c.count + "</span>" : "") +
          "</button>";
      }).join("");
    }).join("");
    return '<div class="cal__head">' + dow + "</div><div class=\"cal__grid\">" + cells + "</div>";
  }

  function renderBars(rows, opts) {
    opts = opts || {};
    var max = 0;
    rows.forEach(function (r) { if (r.count > max) max = r.count; });
    return '<ul class="bars">' + rows.map(function (r) {
      var pct = max ? Math.max(4, Math.round(r.count / max * 100)) : 0;
      var label = opts.href ? '<a href="' + opts.href + "?sido=" + encodeURIComponent(r.key) + '">' + escapeHtml(r.key) + "</a>" : escapeHtml(r.key);
      return '<li class="bar-row"><span class="bar-row__label">' + label + "</span>" +
        '<span class="bar-track"><span class="bar-fill" style="width:' + pct + '%"></span></span>' +
        '<span class="bar-row__value"><b>' + fmtNum(r.count) + "</b>건 <em>" + fmtPct(r.avgRate) + "</em></span></li>";
    }).join("") + "</ul>";
  }

  function renderCourtTable(rows) {
    return '<div class="table-wrap"><table class="table"><thead><tr><th>법원</th><th>진행</th><th>평균 최저가율</th><th>유찰 진행</th><th>최저가 합계</th><th>다음 매각기일</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return "<tr>" +
          '<th scope="row"><a href="search.html?court=' + encodeURIComponent(r.key) + '">' + escapeHtml(r.key) + "</a></th>" +
          "<td>" + fmtNum(r.count) + "건</td>" +
          "<td>" + fmtPct(r.avgRate) + "</td>" +
          "<td>" + fmtNum(r.failed) + "건</td>" +
          "<td>" + fmtWon(r.sum) + "</td>" +
          "<td>" + fmtDate(r.nextDate) + "</td>" +
          "</tr>";
      }).join("") + "</tbody></table></div>";
  }

  function rightsRows(it) {
    var r = it.rights || {};
    return {
      baseRight: r.baseRight || "-",
      malsoDate: r.malsoDate || "-",
      summary: r.summary || "",
      accepted: r.accepted || [],
      tenants: r.tenants || [],
      registry: r.registry || [],
      points: r.points || []
    };
  }

  function renderRights(it) {
    var r = rightsRows(it);
    var known = rightsKnown(it);
    var acceptedTotal = r.accepted.reduce(function (s, a) { return s + (a.amount || 0); }, 0);
    var tenantHtml = r.tenants.length ? r.tenants.map(function (t) {
      return '<li class="tenant"><div class="tenant__head"><b>' + escapeHtml(t.name) + "</b>" +
        '<span class="tag ' + (t.power.indexOf("없음") >= 0 ? "tag--ok" : "tag--warn") + '">' + escapeHtml(t.power) + "</span></div>" +
        '<p class="tenant__line">보증금 ' + fmtWon(t.deposit) + " · 전입 " + fmtDate(t.moveIn) + "</p>" +
        '<p class="tenant__note">' + escapeHtml(t.note) + "</p></li>";
    }).join("") : (known
      ? '<li class="tenant tenant--none">전입세대·임차인 없음(공실) — 명도 부담이 없습니다.</li>'
      : '<li class="tenant tenant--none">임차인·점유 현황이 제공되지 않는 물건입니다. 현황조사서·매각물건명세서로 직접 확인하세요.</li>');

    var acceptedHtml;
    if (r.accepted.length) {
      acceptedHtml = '<ul class="accepted">' + r.accepted.map(function (a) {
        return "<li><b>" + escapeHtml(a.type) + "</b> " + fmtWon(a.amount) + '<span class="dim"> ' + escapeHtml(a.detail || "") + "</span></li>";
      }).join("") + "</ul>";
    } else if (known) {
      acceptedHtml = '<p class="ok-line">낙찰자가 인수하는 권리가 없습니다.</p>';
    } else {
      acceptedHtml = '<p class="warn-line">인수 권리 정보가 제공되지 않았습니다. “없음”으로 단정할 수 없으니 등기부등본(말소사항 포함)으로 직접 확인하세요.</p>';
    }

    return '<div class="rights">' +
      '<div class="rights__base"><span class="lbl">말소기준권리</span><b>' + escapeHtml(r.baseRight) + "</b>" +
        '<span class="dim">기준일 ' + fmtDate(r.malsoDate) + "</span></div>" +
      '<p class="rights__summary">' + escapeHtml(r.summary) + "</p>" +
      '<h3 class="h3">인수되는 권리' + (acceptedTotal ? ' <span class="dim">(합계 ' + fmtWon(acceptedTotal) + ")</span>" : "") + "</h3>" + acceptedHtml +
      '<h3 class="h3">임차인·점유 현황</h3><ul class="tenants">' + tenantHtml + "</ul>" +
      '<h3 class="h3">등기부 요약</h3>' + (r.registry.length
        ? '<div class="table-wrap"><table class="table table--sm"><thead><tr><th>접수일</th><th>권리</th><th>내용</th></tr></thead><tbody>' +
          r.registry.map(function (g) {
            return "<tr><td>" + escapeHtml(g.date) + "</td><td>" + escapeHtml(g.type) + "</td><td>" + escapeHtml(g.detail) + "</td></tr>";
          }).join("") + "</tbody></table></div>"
        : '<p class="empty">등기부 요약이 제공되지 않는 물건입니다. 등기사항전부증명서(말소사항 포함)를 직접 발급해 확인하세요.</p>') +
      '<h3 class="h3">입찰 전 체크포인트</h3><ul class="checks">' + r.points.map(function (p) { return "<li>" + escapeHtml(p) + "</li>"; }).join("") + "</ul>" +
      "</div>";
  }

  function renderMarket(it) {
    var m = it.market || { comps: [], note: "" };
    var comps = m.comps || [];
    if (!comps.length) {
      return '<div class="market"><p class="empty">' + escapeHtml(m.note || "이 물건의 실거래 비교 자료가 없습니다.") + "</p></div>";
    }
    var rows = comps.map(function (c) {
      return "<tr><td>" + escapeHtml(c.name) + "</td><td>" + escapeHtml(c.area) + "㎡</td><td>" + fmtWon(c.price) + "</td><td>" + escapeHtml(c.when || c.date || "") + "</td><td>" + escapeHtml(c.gap || "") + "</td></tr>";
    }).join("");
    return '<div class="market">' +
      '<div class="table-wrap"><table class="table table--sm"><thead><tr><th>비교 물건</th><th>면적</th><th>거래가</th><th>시점</th><th>대비</th></tr></thead><tbody>' + rows + "</tbody></table></div>" +
      (m.note ? '<p class="small mt-8">' + escapeHtml(m.note) + "</p>" : "") +
      "</div>";
  }

  function renderDistributionMini(it) {
    var rent = it.rent || { monthly: 0, vacancy: 0 };
    if (!rent.monthly) return '<p class="small">월 임대료 자료가 없습니다(공실이거나 임대 자료 미제공). 수익률은 <a href="calculators.html">계산기</a>에서 직접 입력해 보세요.</p>';
    var inv = it.minPrice * 1.05;
    var y = calcLoan({ investment: inv, loan: inv * 0.6, rate: 4.6, monthlyRent: rent.monthly, vacancyRate: (rent.vacancy || 0) * 100, monthlyOpex: rent.monthly * 0.12 });
    return '<div class="mini-kv">' +
      '<div><span>월 임대료</span><b>' + fmtWon(rent.monthly) + "</b></div>" +
      '<div><span>공실 반영</span><b>' + fmtWon(y.effRent) + "</b></div>" +
      '<div><span>월 이자(대출 60%)</span><b>' + fmtWon(y.debtService) + "</b></div>" +
      '<div><span>월 현금흐름</span><b class="' + (y.cashflow >= 0 ? "pos" : "neg") + '">' + fmtWon(y.cashflow) + "</b></div>" +
      '<div><span>자기자본 수익률</span><b>' + (y.cashOnCash === null ? "-" : fmtPct(y.cashOnCash)) + "</b></div>" +
      "</div>";
  }

  function renderGateLock(q, opts) {
    opts = opts || {};
    if (q && q.admin) {
      return '<div class="gate-lock gate-lock--admin">' +
        '<div class="gate-lock__icon" aria-hidden="true">🔓</div>' +
        "<h3>" + escapeHtml(adminLabel(opts)) + "</h3>" +
        '<p>관리자 계정은 오늘 열람 한도와 열람 횟수 차감 없이 모든 권리분석을 볼 수 있습니다.</p>' +
        '<div class="gate-lock__stats"><span>오늘 확인 <b>' + q.used + "건</b></span><span>한도 <b>없음</b></span></div>" +
        "</div>";
    }
    return '<div class="gate-lock">' +
      '<div class="gate-lock__icon" aria-hidden="true">🔒</div>' +
      "<h3>오늘 열람 한도를 다 썼습니다</h3>" +
      '<p>권리분석·실거래 비교·배당 분석은 열람 게이트 안에 있습니다. ' +
        (q.member ? "체류시간 보상을 더 받으면 바로 열립니다." : "카카오로 로그인하면 기본 6건으로 늘어납니다.") + "</p>" +
      '<div class="gate-lock__stats">' +
        "<span>오늘 사용 <b>" + q.used + "건</b></span>" +
        "<span>한도 <b>" + q.limit + "건</b> / 최대 " + q.cap + "건</span>" +
      "</div>" +
      (q.member
        ? (q.limit >= q.cap
            ? '<p class="gate-lock__cap">오늘 한도 ' + q.cap + "건을 모두 채웠습니다. 내일 0시에 다시 채워집니다.</p>"
            : '<p class="small">60초·180초·300초 체류할 때마다 +3건(최대 ' + q.cap + '건)이 열립니다.</p>')
        : '<button type="button" class="btn btn-kakao" data-login>카카오로 로그인하고 6건 열람하기</button>') +
      '<p class="small dim">열람 한도는 매일 0시(한국시간)에 초기화됩니다.</p>' +
      "</div>";
  }

  function renderStayBar(q, seconds, cfg) {
    if (q && q.admin) {
      return '<div class="stay-bar__inner stay-bar__inner--admin">' +
        '<div class="stay-bar__meter stay-bar__meter--admin"><div class="stay-bar__fill" style="width:100%"></div>' +
          '<span class="stay-bar__count">무제한</span></div>' +
        '<div class="stay-bar__text"><span class="stay-bar__label">' + escapeHtml(adminLabel(cfg)) + "</span>" +
          '<span class="stay-bar__sub">오늘 ' + q.used + "건 열람 · 잔여 한도 없음</span></div>" +
        '<span class="stay-bar__cap stay-bar__cap--admin">ADMIN</span>' +
        "</div>";
    }
    var cap = q.cap, limit = q.limit;
    var pct = Math.min(100, Math.round(limit / cap * 100));
    var nextSec = q.nextMilestone;
    var remain = nextSec === null ? 0 : Math.max(0, nextSec - seconds);
    var label;
    if (q.member) {
      if (q.nextMilestone === null) label = "오늘 추가 해금 완료 · " + limit + "/" + cap + "건";
      else label = "체류 " + remain + "초 더 → +" + (cfg && cfg.rewardPerMilestone !== undefined ? cfg.rewardPerMilestone : 3) + "건 (" + limit + "/" + cap + ")";
    } else {
      label = "카카오 로그인으로 더 보기";
    }
    var reached = q.member && q.limit >= cap;
    return '<div class="stay-bar__inner">' +
      '<div class="stay-bar__meter"><div class="stay-bar__fill" style="width:' + pct + '%"></div>' +
        '<span class="stay-bar__count">' + q.remaining + "건 남음</span></div>" +
      '<div class="stay-bar__text"><span class="stay-bar__label">' + escapeHtml(label) + "</span>" +
        '<span class="stay-bar__sub">' + (q.member ? "오늘 " + q.used + "건 열람 · 한도 " + limit + "건" : "비로그인 하루 " + q.base + "건") + "</span></div>" +
      (reached ? '<span class="stay-bar__cap">' + cap + "/" + cap + " 최대치 달성</span>" : "") +
      (q.member ? "" : '<button type="button" class="btn btn-kakao btn-sm" data-login>카카오 로그인</button>') +
      "</div>";
  }

  function renderDetail(it, opts) {
    opts = opts || {};
    var r = rightsRows(it);
    var acceptedTotal = r.accepted.reduce(function (s, a) { return s + (a.amount || 0); }, 0);
    var isAdmin = !!opts.admin;
    var allowed = !!opts.allowed || isAdmin;
    var adminBadge = isAdmin ? '<span class="badge badge--admin">' + escapeHtml(adminLabel(opts)) + "</span>" : "";
    var head = '<div class="detail-head">' +
      '<div class="detail-head__nav"><a href="search.html">물건 검색</a> <span aria-hidden="true">›</span> <span>' + escapeHtml(it.region.sido + " " + it.region.sigungu) + "</span></div>" +
      '<div class="badges">' + adminBadge + badgeFor(it, opts.today) + '<span class="badge badge--kind">' + escapeHtml(it.kind === "onbid" ? "온비드 공매" : "법원경매") + "</span></div>" +
      "<h1>" + escapeHtml(it.region.sigungu) + " " + escapeHtml(it.usage) + " " + (it.area.building || it.area.land) + "㎡</h1>" +
      '<p class="detail-head__addr">' + escapeHtml(it.address) + "</p>" +
      '<div class="detail-head__price">' +
        '<div><span class="lbl">감정가</span><b>' + fmtWon(it.appraisal) + "</b></div>" +
        '<div><span class="lbl">최저가</span><b class="price">' + fmtWon(it.minPrice) + "</b></div>" +
        '<div><span class="lbl">최저가율</span><b>' + fmtPct(it.minRate) + "</b></div>" +
        '<div><span class="lbl">매각기일</span><b>' + fmtDate(it.auctionDate) + " " + escapeHtml(it.auctionTime || "") + "</b></div>" +
      "</div></div>";

    var facts = '<div class="panel"><h2 class="h2">물건 기본정보</h2>' +
      '<div class="table-wrap"><table class="table table--kv"><tbody>' +
        ["법원|" + it.court, "사건번호|" + it.caseNo, "접수일|" + fmtDate(it.filedAt), "용도|" + it.usage,
         "면적|" + (it.area.building ? "건물 " + it.area.building + "㎡" : "") + (it.area.land ? " 대지 " + it.area.land + "㎡" : ""),
         "감정가|" + fmtWon(it.appraisal), "최저가|" + fmtWon(it.minPrice) + " (" + fmtPct(it.minRate) + ")",
         "유찰 횟수|" + it.failedCount + "회", "매각기일|" + fmtDate(it.auctionDate) + " " + (it.auctionTime || ""),
         "법정|" + (it.courtRoom || "-"), "입찰보증금|" + fmtWon(it.deposit) + " (최저가의 10%)",
         "소유자|" + it.owner, "채권자|" + it.creditor
        ].map(function (row) {
          var p = row.split("|");
          return '<tr><th scope="row">' + escapeHtml(p[0]) + "</th><td>" + escapeHtml(p[1]) + "</td></tr>";
        }).join("") +
      "</tbody></table></div></div>";

    var summary = '<div class="panel">' +
      '<div class="panel__head"><h2 class="h2">권리분석 요약</h2><span class="tag">말소기준권리 ' + fmtDate(r.malsoDate) + "</span></div>" +
      '<div class="rights">' +
        '<div class="rights__base"><span class="lbl">말소기준권리</span><b>' + escapeHtml(r.baseRight) + "</b></div>" +
        '<p class="rights__summary">' + escapeHtml(r.summary) + "</p>" +
      "</div>" +
      '<div class="kv-grid">' +
        '<div><span>인수되는 권리</span><b>' + (r.accepted.length ? fmtWon(acceptedTotal) : (rightsKnown(it) ? "없음" : "미확인")) + "</b></div>" +
        '<div><span>임차인</span><b>' + (r.tenants.length ? r.tenants.length + "명" : (rightsKnown(it) ? "없음" : "미확인")) + "</b></div>" +
        '<div><span>명도 난이도</span><b>' + escapeHtml(evictionLevel(it)) + "</b></div>" +
        '<div><span>예상 임대료</span><b>' + ((it.rent && it.rent.monthly) ? fmtWon(it.rent.monthly) + "/월" : "-") + "</b></div>" +
      "</div></div>";

    var gated = '<div class="panel panel--gated" id="gated-panel">' +
      (isAdmin
        ? '<div class="admin-note"><span class="badge badge--admin">' + escapeHtml(adminLabel(opts)) + '</span>' +
          '<span class="small dim">관리자 계정 — 한도·차감 없이 모든 권리분석을 보고 있습니다.</span></div>'
        : "") +
      (allowed
      ? renderRights(it) + '<h2 class="h2 mt-24">실거래 비교</h2>' + renderMarket(it) +
        '<h2 class="h2 mt-24">임대 수익 시뮬레이션 <span class="dim">(대출 60%·금리 4.6% 가정)</span></h2>' + renderDistributionMini(it)
      : renderGateLock(opts.quota || computeQuota({}, {}), {})) + "</div>";

    return { head: head, facts: facts, summary: summary, gated: gated };
  }

  function evictionLevel(it) {
    var t = (it.tags || []).join(" ");
    if (t.indexOf("명도 난이도 높음") >= 0) return "높음(소유자 점유)";
    if (t.indexOf("인수 권리") >= 0) return "보통(임차인 협의)";
    if (it.rights && it.rights.tenants && it.rights.tenants.length) return "보통(배당 후 이사)";
    if (rightsKnown(it)) return "낮음(공실)";
    return "미확인(권리정보 없음)";
  }

  /* ================================================================
     🏢 아파트 저위험·고수익 추천
     ----------------------------------------------------------------
     온비드 목록 API에는 등기부 권리정보가 없다. 그래서 위험 판정은
     '권리 확인'이 아니라 주소·권리요약·태그 텍스트에 주의 키워드가
     보이는지 여부로만 1차로 거른다. 추천 카드는 항상 '권리 미확인'이며
     온비드 원문·등기부 권리 직접 확인을 안내한다.

     추천 점수(100점) = ① 할인 점수 60 + ② 저위험 점수 20 + ③ 유찰 메리트 20
       · 할인율(%) = 100 − 최저가율. 할인율 90% = 만점, 100% 초과(감정가 상회) = 0점
       · 주의 키워드 없음 = 20점, 하나라도 있으면 0점(기본 추천 목록에서 제외)
       · 유찰 횟수 × 2점 (10회 이상 만점)
     ================================================================ */
  var APT_RISK_KEYWORDS = ["지분", "공유지분", "법정지상권", "유치권", "선순위", "대항력", "임차인"];
  var APT_ASSUME_TRANSFER_RATE = 4.6;  /* 취득세 등 — 계산기와 동일 가정 */
  var APT_ASSUME_LEGAL_RATE = 0.35;    /* 법무·기타 — 계산기와 동일 가정 */

  function isApartment(it) {
    if (!it) return false;
    var u = String(it.usage || "");
    return u === "아파트" || u === "공동주택" || u.indexOf("아파트") >= 0;
  }

  function isCapitalArea(it) {
    var sido = String((it && it.region && it.region.sido) || "");
    return sido === "서울" || sido === "경기" || sido === "인천";
  }

  /** 위험 키워드 검사에 쓰는 텍스트(주소·권리 요약·권리 목록·태그) */
  function aptText(it) {
    if (!it) return "";
    var parts = [it.address || ""];
    var r = it.rights || {};
    if (r.baseRight) parts.push(r.baseRight);
    if (r.summary) parts.push(r.summary);
    ["accepted", "tenants", "registry"].forEach(function (k) {
      (r[k] || []).forEach(function (x) { parts.push(typeof x === "string" ? x : JSON.stringify(x)); });
    });
    (r.points || []).forEach(function (p) { parts.push(String(p)); });
    (it.tags || []).forEach(function (t) { parts.push(String(t)); });
    return parts.join(" ");
  }

  /** 텍스트에서 걸리는 주의 키워드 목록 (없으면 빈 배열) */
  function aptRiskFlags(it) {
    var text = aptText(it);
    var out = [];
    APT_RISK_KEYWORDS.forEach(function (k) { if (text.indexOf(k) >= 0) out.push(k); });
    return out;
  }

  /** 감정가 대비 할인율(%) = 100 − 최저가율. 최저가율이 100을 넘으면 음수. */
  function aptDiscount(it) {
    var rate = toNum(it && it.minRate);
    return Math.round((100 - rate) * 10) / 10;
  }

  /** 추천 점수 구성(투명 공개): 할인 60 + 저위험 20 + 유찰 메리트 20 = 100 */
  function aptScoreParts(it) {
    var discount = aptDiscount(it);
    var discountPts = Math.round(Math.max(0, Math.min(60, discount * 60 / 90)) * 10) / 10;
    var flags = aptRiskFlags(it);
    var riskPts = flags.length ? 0 : 20;
    var failedCount = toNum(it && it.failedCount);
    var failedPts = Math.max(0, Math.min(10, failedCount)) * 2;
    var total = Math.round((discountPts + riskPts + failedPts) * 10) / 10;
    return {
      discount: discount,
      discountPts: discountPts,
      riskPts: riskPts,
      failedPts: failedPts,
      failedCount: failedCount,
      flags: flags,
      total: total
    };
  }

  function aptScore(it) { return aptScoreParts(it).total; }

  /**
   * 추천 목록 계산
   *   opts.capitalOnly  수도권(서울·경기·인천)만
   *   opts.sort         'score'(기본) | 'discount'(할인율 높은 순) | 'minPrice'(최저가 낮은 순)
   *   opts.includeRisk  주의 키워드 물건도 포함할지(기본 제외)
   */
  function aptRecommend(items, opts) {
    opts = opts || {};
    var all = (items || []).filter(isApartment);
    var excluded = [];
    var eligible = [];
    all.forEach(function (it) {
      if (aptRiskFlags(it).length && !opts.includeRisk) excluded.push(it);
      else eligible.push(it);
    });
    var stats = {
      total: all.length,
      excludedRisk: excluded.length,
      eligible: eligible.length,
      capital: eligible.filter(isCapitalArea).length,
      avgDiscount: 0,
      shown: 0
    };
    if (eligible.length) {
      var sum = 0;
      eligible.forEach(function (it) { sum += Math.max(0, aptDiscount(it)); });
      stats.avgDiscount = Math.round(sum / eligible.length * 10) / 10;
    }
    var list = opts.capitalOnly ? eligible.filter(isCapitalArea) : eligible.slice();
    var sort = opts.sort || "score";
    list.sort(function (a, b) {
      if (sort === "discount") {
        var d = aptDiscount(b) - aptDiscount(a);
        return d !== 0 ? d : aptScore(b) - aptScore(a);
      }
      if (sort === "minPrice") {
        var p = toNum(a.minPrice) - toNum(b.minPrice);
        return p !== 0 ? p : aptScore(b) - aptScore(a);
      }
      var s = aptScore(b) - aptScore(a);
      if (s !== 0) return s;
      var d2 = aptDiscount(b) - aptDiscount(a);
      if (d2 !== 0) return d2;
      return toNum(a.minPrice) - toNum(b.minPrice);
    });
    stats.shown = list.length;
    return { list: list, excluded: excluded, stats: stats };
  }

  /** 주소에서 아파트 단지명 추출(없으면 빈 문자열) */
  function aptComplexName(it) {
    var addr = String((it && it.address) || "");
    var m = addr.match(/([^\s]+아파트[0-9]*)/);
    if (m) {
      var name = m[1];
      var at = addr.indexOf(name) + name.length;
      if (addr.slice(at, at + 2) === "단지") name += "단지";
      return name;
    }
    var m2 = addr.match(/([^\s]+(?:단지|자이|힐스|파크|타워|하이츠|빌|라피네|파라곤|팰리스|센트럴))\s*(?:제)?\d+동/);
    return m2 ? m2[1] : "";
  }

  /** 네이버 부동산 시세 검색어 */
  function aptPriceQuery(it) {
    var r = (it && it.region) || {};
    var parts = [];
    var sido = String(r.sido || "");
    var sigungu = String(r.sigungu || "");
    if (sigungu === "전남광주통합특별시") {
      /* 통합특별시 표기만 있는 주소는 주소 앞부분에서 시·군·구를 보완 */
      var addr = String((it && it.address) || "").replace("전남광주통합특별시", "").trim();
      var am = addr.match(/^([가-힣]+(?:시|군|구))/);
      parts.push("광주 전남");
      if (am) parts.push(am[1]);
    } else {
      if (sido) parts.push(sido);
      if (sigungu) parts.push(sigungu);
    }
    if (r.dong) parts.push(r.dong);
    var name = aptComplexName(it);
    if (name) parts.push(name);
    parts.push("아파트 시세");
    return parts.join(" ").replace(/\s+/g, " ").trim();
  }

  /** 네이버 부동산 검색 바로가기(스크래핑하지 않고 사용자가 직접 시세를 확인) */
  function naverPriceUrl(it) {
    return "https://search.naver.com/search.naver?where=realestate&query=" + encodeURIComponent(aptPriceQuery(it));
  }

  /** 국토교통부 실거래가 공개시스템 */
  function molitPriceUrl() { return "https://rt.molit.go.kr/"; }

  /**
   * 네이버 시세 입력값으로 시세차익·수익률·안전마진 계산
   *   취득가 = 최저입찰가, 취득비용 = 취득세 4.6% + 법무·기타 0.35% (calcBid 와 같은 가정)
   */
  function aptMarketCalc(it, marketPrice, opts) {
    opts = opts || {};
    var mp = toNum(marketPrice);
    var bid = toNum(it && it.minPrice);
    var transferRate = opts.transferRate === undefined ? APT_ASSUME_TRANSFER_RATE : toNum(opts.transferRate);
    var legalRate = opts.legalRate === undefined ? APT_ASSUME_LEGAL_RATE : toNum(opts.legalRate);
    var transferTax = Math.round(bid * transferRate / 100);
    var legalFee = Math.round(bid * legalRate / 100);
    var cost = transferTax + legalFee;
    var totalCost = bid + cost;
    var grossProfit = mp - bid;
    var profit = mp - totalCost;
    var ok = mp > 0 && bid > 0;
    return {
      ok: ok,
      marketPrice: mp,
      bid: bid,
      transferTax: transferTax,
      legalFee: legalFee,
      cost: cost,
      totalCost: totalCost,
      grossProfit: grossProfit,
      profit: profit,
      profitRate: ok && totalCost > 0 ? Math.round(profit / totalCost * 1000) / 10 : 0,
      safetyMargin: ok && mp > 0 ? Math.round((mp - totalCost) / mp * 1000) / 10 : 0,
      discountVsMarket: ok && mp > 0 ? Math.round((mp - bid) / mp * 1000) / 10 : 0
    };
  }

  /** 인라인 계산기 결과 HTML */
  function renderAptCalcResult(it, marketPrice) {
    var c = aptMarketCalc(it, marketPrice);
    if (!c.ok) {
      return '<p class="apt-calc__hint">네이버 부동산에서 시세를 확인한 뒤 <b>만원</b> 단위로 입력하면 <b>예상 시세차익·수익률·안전마진</b>이 바로 계산됩니다.</p>';
    }
    var cls = function (v) { return v >= 0 ? "pos" : "neg"; };
    return '<div class="kv-grid apt-calc__grid">' +
      '<div><span>예상 시세차익</span><b class="' + cls(c.profit) + '">' + fmtWon(c.profit) + "</b></div>" +
      '<div><span>수익률</span><b class="' + cls(c.profitRate) + '">' + fmtPct(c.profitRate) + "</b></div>" +
      '<div><span>안전마진</span><b class="' + cls(c.safetyMargin) + '">' + fmtPct(c.safetyMargin) + "</b></div>" +
      '<div><span>총투자원가</span><b>' + fmtWon(c.totalCost) + "</b></div>" +
      "</div>" +
      '<p class="apt-calc__detail">시세 ' + fmtWon(c.marketPrice) + " − 최저입찰가 " + fmtWon(c.bid) +
        " − 취득비용 " + fmtWon(c.cost) + " (" + (Math.round((APT_ASSUME_TRANSFER_RATE + APT_ASSUME_LEGAL_RATE) * 100) / 100) + "% 가정) · 시세 대비 최저가 할인 " + fmtPct(c.discountVsMarket) + "</p>";
  }

  /** 아파트 추천 카드 1장 */
  function renderAptCard(it, opts) {
    opts = opts || {};
    var today = opts.today || todayIso();
    var p = aptScoreParts(it);
    var id = String(it.id || "");
    var flags = p.flags;
    var href = "item.html?id=" + encodeURIComponent(id);
    var d = daysBetween(today, it.auctionDate);
    var area = (it.area && (it.area.building || it.area.land)) || "-";
    var land = it.area && it.area.building && it.area.land ? '<span class="dim"> 대지 ' + it.area.land + "㎡</span>" : "";
    var local = (it.region.sido ? it.region.sido + " " : "") + it.region.sigungu + (it.region.dong ? " · " + it.region.dong : "");
    var riskText = flags.length ? "주의 키워드 " + flags.join(", ") : "주의 키워드 없음(텍스트 기준)";
    var grade = p.total >= 80 ? "최상위" : p.total >= 70 ? "높음" : p.total >= 60 ? "보통" : "낮음";
    var extraBadge = p.discount < 0 ? '<span class="badge badge--hot">최저가율 100% 초과</span>' : "";
    var riskBadge = flags.length ? '<span class="badge badge--hot">주의: ' + escapeHtml(flags.join(", ")) + "</span>" : "";
    var deadline = d !== null && d >= 0 && d <= 7 ? " D-" + d : "";
    return '' +
      '<article class="apt-card" data-apt-id="' + escapeHtml(id) + '">' +
        '<div class="apt-card__head">' +
          '<div class="apt-card__title-wrap">' +
            '<span class="item-card__local">' + escapeHtml(local) + "</span>" +
            '<h3 class="apt-card__title">' + escapeHtml(it.usage || "아파트") + " " + escapeHtml(area) + "㎡" + land + "</h3>" +
          "</div>" +
          '<div class="apt-score" aria-label="추천 점수"><b>' + p.total.toFixed(1) + '</b><span>추천점수 · ' + grade + "</span></div>" +
        "</div>" +
        '<p class="item-card__addr">' + escapeHtml(it.address) + "</p>" +
        '<div class="badges apt-card__badges">' + badgeFor(it, today) +
          '<span class="badge badge--unknown">권리 미확인</span>' + extraBadge + riskBadge + "</div>" +
        '<div class="item-card__prices apt-prices">' +
          '<div><span class="lbl">감정가</span><b>' + fmtWon(it.appraisal) + "</b></div>" +
          '<div><span class="lbl">최저입찰가</span><b class="price">' + fmtWon(it.minPrice) + "</b></div>" +
          '<div><span class="lbl">최저가율</span><b>' + fmtPct(it.minRate) + "</b></div>" +
          '<div><span class="lbl">할인율</span><b class="' + (p.discount >= 0 ? "pos" : "neg") + '">' + fmtPct(p.discount) + "</b></div>" +
        "</div>" +
        '<div class="rate"><span class="rate__track"><span class="rate__fill" style="width:' + Math.max(2, Math.min(100, toNum(it.minRate))) + '%"></span></span>' +
          '<span class="rate__text">최저가율 ' + fmtPct(it.minRate) + "</span></div>" +
        '<ul class="apt-breakdown">' +
          '<li><span>① 할인 점수 <em>할인율 90% = 만점</em></span><b>' + p.discountPts.toFixed(1) + " / 60</b></li>" +
          '<li><span>② 저위험 점수 <em>' + escapeHtml(riskText) + "</em></span><b>" + p.riskPts + " / 20</b></li>" +
          '<li><span>③ 유찰 메리트 <em>유찰 ' + p.failedCount + "회 × 2점</em></span><b>" + p.failedPts + " / 20</b></li>" +
          '<li class="total"><span>추천 점수 합계</span><b>' + p.total.toFixed(1) + " / 100</b></li>" +
        "</ul>" +
        '<dl class="item-card__meta">' +
          "<div><dt>매각기일</dt><dd>" + fmtDate(it.auctionDate) + deadline + "</dd></div>" +
          "<div><dt>사건번호</dt><dd>" + escapeHtml(it.caseNo) + "</dd></div>" +
          "<div><dt>입찰보증금</dt><dd>" + fmtWon(it.deposit) + "</dd></div>" +
          "<div><dt>채권자</dt><dd>" + escapeHtml(it.creditor) + "</dd></div>" +
        "</dl>" +
        '<div class="apt-links">' +
          '<a class="btn btn-ghost btn-sm" href="' + escapeHtml(naverPriceUrl(it)) + '" target="_blank" rel="noopener">네이버 부동산 시세 검색 ↗</a>' +
          '<a class="btn btn-ghost btn-sm" href="' + molitPriceUrl() + '" target="_blank" rel="noopener">국토부 실거래가 ↗</a>' +
          '<a class="btn btn-ghost btn-sm" href="' + href + '">물건 상세 →</a>' +
        "</div>" +
        '<div class="apt-calc">' +
          '<label class="apt-calc__label" for="apt-market-' + escapeHtml(id) + '">네이버 시세 입력 <span class="dim">(만원)</span></label>' +
          '<div class="apt-calc__row">' +
            '<input id="apt-market-' + escapeHtml(id) + '" data-apt-id="' + escapeHtml(id) + '" type="number" inputmode="numeric" min="0" step="100" placeholder="예: 40000">' +
            '<span class="apt-calc__unit">만원</span>' +
            '<button type="button" class="btn btn-primary btn-sm" data-apt-calc="' + escapeHtml(id) + '">계산</button>' +
          "</div>" +
          '<div class="apt-calc__result" id="apt-res-' + escapeHtml(id) + '" aria-live="polite">' + renderAptCalcResult(it, 0) + "</div>" +
          '<p class="apt-calc__note">최저입찰가 기준 · 취득세 ' + APT_ASSUME_TRANSFER_RATE + "% + 법무·기타 " + APT_ASSUME_LEGAL_RATE + "% 가정 · 참고용</p>" +
        "</div>" +
        '<p class="apt-warn">⚠ <b>온비드 원문·등기부 권리 직접 확인 필수</b> — 이 물건은 <b>권리 미확인</b>입니다. 입찰 전 재산명세서·등기부등본(말소사항 포함)을 직접 확인하세요.</p>' +
      "</article>";
  }

  function renderAptCards(list, opts) {
    opts = opts || {};
    if (!list || !list.length) {
      return '<p class="empty">' + escapeHtml(opts.emptyMessage || "조건에 맞는 아파트 추천 물건이 없습니다. 필터를 바꿔 보세요.") + "</p>";
    }
    return '<div class="apt-grid">' + list.map(function (it) { return renderAptCard(it, opts); }).join("") + "</div>";
  }

  function renderAptStats(s) {
    s = s || {};
    return '<div class="stats">' +
      '<div class="stat"><b>' + fmtNum(s.total || 0) + "</b><span>수집 아파트</span></div>" +
      '<div class="stat"><b>' + fmtNum(s.excludedRisk || 0) + "</b><span>주의 키워드 제외</span></div>" +
      '<div class="stat"><b>' + fmtNum(s.eligible || 0) + "</b><span>추천 대상(권리 미확인)</span></div>" +
      '<div class="stat"><b>' + fmtNum(s.capital || 0) + "</b><span>수도권 추천 대상</span></div>" +
      "</div>";
  }

  return {
    WEEKDAYS: WEEKDAYS,
    comma: comma,
    fmtWon: fmtWon,
    fmtWonShort: fmtWonShort,
    fmtPct: fmtPct,
    fmtNum: fmtNum,
    isoDate: isoDate,
    parseIso: parseIso,
    todayIso: todayIso,
    addDays: addDays,
    weekday: weekday,
    fmtDate: fmtDate,
    fmtDateShort: fmtDateShort,
    daysBetween: daysBetween,
    dday: dday,
    escapeHtml: escapeHtml,
    filterItems: filterItems,
    RIGHTS_CONDS: RIGHTS_CONDS,
    ASSET_TYPES: ASSET_TYPES,
    conditionValue: conditionValue,
    conditionKeys: conditionKeys,
    conditionStats: conditionStats,
    unknownForConditions: unknownForConditions,
    rightsKnown: rightsKnown,
    rightsText: rightsText,
    assetType: assetType,
    disposalType: disposalType,
    sortItems: sortItems,
    SORTS: SORTS,
    groupBy: groupBy,
    avg: avg,
    stats: stats,
    statsFromIndex: statsFromIndex,
    calendar: calendar,
    calendarFromCounts: calendarFromCounts,
    itemFileName: itemFileName,
    shiftMonth: shiftMonth,
    computeQuota: computeQuota,
    adminLabel: adminLabel,
    ADMIN_LABEL: ADMIN_LABEL,
    reachedMilestones: reachedMilestones,
    toNum: toNum,
    calcBid: calcBid,
    calcMaxBid: calcMaxBid,
    calcDist: calcDist,
    calcLoan: calcLoan,
    badgeFor: badgeFor,
    renderItemCard: renderItemCard,
    renderItemCards: renderItemCards,
    renderCompactRow: renderCompactRow,
    renderStats: renderStats,
    renderCalendar: renderCalendar,
    renderBars: renderBars,
    renderCourtTable: renderCourtTable,
    renderRights: renderRights,
    renderMarket: renderMarket,
    renderDistributionMini: renderDistributionMini,
    renderGateLock: renderGateLock,
    renderStayBar: renderStayBar,
    renderDetail: renderDetail,
    evictionLevel: evictionLevel,
    APT_RISK_KEYWORDS: APT_RISK_KEYWORDS,
    isApartment: isApartment,
    isCapitalArea: isCapitalArea,
    aptRiskFlags: aptRiskFlags,
    aptDiscount: aptDiscount,
    aptScoreParts: aptScoreParts,
    aptScore: aptScore,
    aptRecommend: aptRecommend,
    aptComplexName: aptComplexName,
    aptPriceQuery: aptPriceQuery,
    naverPriceUrl: naverPriceUrl,
    molitPriceUrl: molitPriceUrl,
    aptMarketCalc: aptMarketCalc,
    renderAptCalcResult: renderAptCalcResult,
    renderAptCard: renderAptCard,
    renderAptCards: renderAptCards,
    renderAptStats: renderAptStats
  };
});
