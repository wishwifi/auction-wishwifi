/* =========================================================================
   assets/gate.js — 열람 게이트 · 카카오 로그인 · 체류시간 보상 · 관리자 무제한
   -------------------------------------------------------------------------
   · 비로그인: 하루 3건
   · 카카오 로그인: 기본 6건 + 체류 60/180/300초마다 +3건
   · 어떤 경우에도 하루 최대 15건(MAX_DAILY_VIEWS)을 넘지 않습니다.
   · 관리자(profiles.role = 'admin'): 한도·차감 없이 무제한 열람
       - 서버 gate_status/gate_view 가 내려준 is_admin 으로만 판정한다.
         (config 의 adminEmails 는 기록용. 클라이언트 값은 권한이 되지 못한다.)
       - 화면에는 관리자 전환 UI 를 두지 않는다. config.admin.demoAdmin 을 true 로 켜고
         개발자가 직접 localStorage 에 플래그를 넣은 경우에만 로컬 시험이 된다(기본 꺼짐).
   · Supabase URL/Key 가 config.js 에 없으면 열람 기록을 이 기기에만 저장하는 로컬 모드로 동작.
   ========================================================================= */
(function () {
  "use strict";

  var C = window.AuctionCore;
  var CFG = window.AUCTION_CONFIG || {};
  var GATE = CFG.gate || {};
  var MAX = GATE.maxDailyViews === undefined ? 15 : GATE.maxDailyViews;
  var REWARD = GATE.rewardPerMilestone === undefined ? 3 : GATE.rewardPerMilestone;
  var MILESTONES = GATE.milestones || [60, 180, 300];
  var ADMIN = CFG.admin || {};
  var ADMIN_LABEL = ADMIN.label || "관리자 · 무제한 열람";
  var ADMIN_DEMO = ADMIN.demoAdmin !== false;

  var KEY_DEVICE = "auction.device.v1";
  var KEY_DEMO = "auction.gate.demo.v1";
  var KEY_STAY = "auction.stay.v1";
  var KEY_ADMIN = "auction.admin.local.v1";

  var ls = (function () {
    try {
      var k = "__auction_test__";
      window.localStorage.setItem(k, "1");
      window.localStorage.removeItem(k);
      return window.localStorage;
    } catch (e) {
      var mem = {};
      return {
        getItem: function (k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; },
        setItem: function (k, v) { mem[k] = String(v); },
        removeItem: function (k) { delete mem[k]; }
      };
    }
  })();

  function readJson(key, fallback) {
    try {
      var raw = ls.getItem(key);
      if (!raw) return fallback;
      var v = JSON.parse(raw);
      return v && typeof v === "object" ? v : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try { ls.setItem(key, JSON.stringify(value)); } catch (e) { /* 저장 실패는 무시 */ }
  }

  function uuid() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  function deviceId() {
    var id = ls.getItem(KEY_DEVICE);
    if (!id || id.length < 8) {
      id = uuid();
      ls.setItem(KEY_DEVICE, id);
    }
    return id;
  }

  var supabaseCfg = CFG.supabase || {};
  var configured = !!(supabaseCfg.url && supabaseCfg.anonKey);
  var mode = configured ? "supabase" : "demo";

  /* ------------------------------------------------------------ 상태 */
  var state = {
    ready: false,
    mode: mode,
    member: false,
    admin: false,
    nickname: "",
    used: 0,
    claimed: [],
    serverLimit: null,
    error: ""
  };

  var listeners = [];
  var sb = null;
  var clientReady = false;

  function quota() {
    var q = C.computeQuota({
      guestDailyViews: GATE.guestDailyViews === undefined ? 3 : GATE.guestDailyViews,
      memberDailyViews: GATE.memberDailyViews === undefined ? 6 : GATE.memberDailyViews,
      maxDailyViews: MAX,
      milestones: MILESTONES,
      rewardPerMilestone: REWARD,
      adminLabel: ADMIN_LABEL
    }, { member: state.member, admin: state.admin, used: state.used, claimed: state.claimed });
    if (!q.admin && state.serverLimit !== null) {
      var limit = Math.min(MAX, Math.max(0, state.serverLimit));
      q.limit = limit;
      q.bonus = limit - q.base;
      q.remaining = Math.max(0, limit - q.used);
      q.viewUsed = Math.min(q.used, limit);
      q.capReached = limit >= MAX;
      q.maxReached = limit >= MAX && q.remaining === 0;
    }
    return q;
  }

  function emit() {
    state.ready = true;
    var q = quota();
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](q); } catch (e) { /* 리스너 오류가 페이지를 막지 않게 */ }
    }
    try {
      document.dispatchEvent(new CustomEvent("auction:gate", { detail: q }));
    } catch (e) { /* 구형 브라우저 */ }
  }

  /* ------------------------------------------------------------ 로컬 저장소 */
  function demoLoad() {
    var d = readJson(KEY_DEMO, null);
    var today = C.todayIso();
    if (!d || d.day !== today) {
      d = { day: today, member: false, nickname: "", used: [], claimed: [] };
      writeJson(KEY_DEMO, d);
    }
    if (!Array.isArray(d.used)) d.used = [];
    if (!Array.isArray(d.claimed)) d.claimed = [];
    return d;
  }

  function demoSave(d) {
    writeJson(KEY_DEMO, d);
  }

  /** 화면에 노출되지 않는 로컬 시험 경로. config 에서 허용했을 때만 동작한다(기본 꺼짐). */
  function localAdminOn() {
    return mode === "demo" && ADMIN_DEMO && ls.getItem(KEY_ADMIN) === "1";
  }

  function syncFromDemo() {
    var d = demoLoad();
    state.admin = localAdminOn();
    state.member = !!d.member || state.admin;
    state.nickname = state.admin
      ? ADMIN_LABEL
      : (d.nickname || (d.member ? "카카오 사용자" : ""));
    state.used = d.used.length;
    state.claimed = d.claimed.slice();
    state.serverLimit = null;
  }

  /* ------------------------------------------------------------ Supabase */
  function loadClient() {
    if (clientReady) return Promise.resolve(sb);
    if (!configured) return Promise.resolve(null);
    return import("https://esm.sh/@supabase/supabase-js@2")
      .then(function (mod) {
        sb = mod.createClient(supabaseCfg.url, supabaseCfg.anonKey, {
          auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
        });
        clientReady = true;
        return sb;
      })
      .catch(function (e) {
        state.error = "Supabase 라이브러리를 불러오지 못했습니다. 네트워크를 확인하세요.";
        return null;
      });
  }

  function applySession(session) {
    if (session && session.user) {
      var u = session.user;
      state.member = true;
      var meta = u.user_metadata || {};
      state.nickname = meta.nickname || meta.name || meta.preferred_username || (u.email || "회원");
    } else {
      state.member = false;
      state.admin = false;
      state.nickname = "";
      state.used = 0;
      state.claimed = [];
      state.serverLimit = null;
    }
  }

  function rpc(fn, args) {
    return loadClient().then(function (client) {
      if (!client) throw new Error("no-client");
      return client.rpc(fn, args).then(function (res) {
        if (res.error) throw res.error;
        return res.data;
      });
    });
  }

  function applyStatus(s) {
    if (!s) return;
    state.admin = !!(s.is_admin || s.unlimited);
    state.member = !!s.member || state.admin;
    state.used = Number(s.used || 0);
    var bonus = Number(s.bonus || 0);
    var count = Math.round(bonus / REWARD);
    state.claimed = MILESTONES.slice(0, Math.max(0, Math.min(MILESTONES.length, count)));
    state.serverLimit = s.limit === undefined || s.limit === null ? null : Number(s.limit);
  }

  function refreshStatus() {
    if (!configured) { syncFromDemo(); return Promise.resolve(); }
    return rpc("gate_status", { p_device: deviceId() })
      .then(function (s) { applyStatus(s); })
      .catch(function () { state.error = "열람 한도를 불러오지 못했습니다."; });
  }

  /* ------------------------------------------------------------ 체류시간 */
  function loadStay() {
    var d = readJson(KEY_STAY, null);
    var today = C.todayIso();
    if (!d || d.day !== today) d = { day: today, seconds: 0 };
    return d;
  }

  var stay = loadStay();
  var stayTimer = null;
  var lastSave = 0;

  function saveStay(force) {
    var now = Date.now();
    if (!force && now - lastSave < 4000) return;
    lastSave = now;
    stay.day = C.todayIso();
    writeJson(KEY_STAY, stay);
  }

  function claimMilestone(seconds) {
    if (!state.member || state.admin) return Promise.resolve(false);
    var q = quota();
    if (q.admin || q.limit >= MAX) return Promise.resolve(false);
    var reached = C.reachedMilestones(seconds, state.claimed, MILESTONES);
    if (!reached.length) return Promise.resolve(false);
    var target = reached[0];

    if (!configured) {
      var d = demoLoad();
      if (d.claimed.indexOf(target) === -1 && C.computeQuota({ maxDailyViews: MAX, memberDailyViews: GATE.memberDailyViews || 6, rewardPerMilestone: REWARD }, { member: true, used: d.used.length, claimed: d.claimed }).limit < MAX) {
        d.claimed.push(target);
        d.claimed.sort(function (a, b) { return a - b; });
        demoSave(d);
        syncFromDemo();
        emit();
        return Promise.resolve(true);
      }
      return Promise.resolve(false);
    }

    return rpc("gate_claim", { p_seconds: Math.floor(seconds) })
      .then(function (res) {
        if (res && res.status) applyStatus(res.status);
        else if (res) applyStatus(res);
        emit();
        return !!(res && res.granted);
      })
      .catch(function () { return false; });
  }

  function startTimer() {
    if (stayTimer) return;
    stayTimer = window.setInterval(function () {
      if (GATE.countOnlyWhenVisible && document.visibilityState === "hidden") return;
      stay.seconds += 1;
      saveStay(false);
      var q = quota();
      if (state.member && !state.admin && q.limit < MAX) {
        var reached = C.reachedMilestones(stay.seconds, state.claimed, MILESTONES);
        if (reached.length) claimMilestone(stay.seconds);
      }
      paintStay();
    }, 1000);
  }

  /* ------------------------------------------------------------ UI */
  function paintAuth() {
    var slot = document.getElementById("auth-slot");
    if (!slot) return;
    var html;
    if (state.member) {
      html = '<span class="who' + (state.admin ? " who--admin" : "") + '" title="' +
        C.escapeHtml(state.admin ? ADMIN_LABEL : "카카오 로그인") + '">' +
        '<span class="who__dot" aria-hidden="true"></span>' + C.escapeHtml(state.nickname) + "</span>" +
        (state.admin ? '<span class="admin-chip">' + C.escapeHtml(ADMIN_LABEL) + "</span>" : "") +
        '<button type="button" class="btn btn-ghost btn-sm" data-logout>로그아웃</button>';
    } else {
      html = '<button type="button" class="btn btn-kakao btn-sm" data-login>카카오 로그인</button>';
    }
    slot.innerHTML = html;
  }

  function paintStay() {
    var q = quota();
    var bar = document.getElementById("stay-bar");
    if (bar) {
      bar.innerHTML = C.renderStayBar(q, stay.seconds, { rewardPerMilestone: REWARD, maxDailyViews: MAX, adminLabel: ADMIN_LABEL });
      bar.setAttribute("data-limit", q.admin ? "admin" : String(q.limit));
      bar.setAttribute("data-remaining", q.admin ? "-1" : String(q.remaining));
    }
    var strip = document.getElementById("stay-strip");
    if (strip) {
      var pct = q.admin ? 100 : Math.min(100, Math.round(q.limit / MAX * 100));
      strip.style.width = pct + "%";
      strip.setAttribute("aria-valuenow", q.admin ? String(MAX) : String(q.limit));
    }
    var counters = document.querySelectorAll("[data-gatelimit]");
    for (var i = 0; i < counters.length; i++) counters[i].textContent = q.admin ? "무제한" : q.remaining + "건";
  }

  function paint() {
    paintAuth();
    paintStay();
  }

  function onLoginClick() {
    if (!configured) {
      var d = demoLoad();
      d.member = true;
      d.nickname = "카카오 사용자";
      demoSave(d);
      syncFromDemo();
      emit();
      return;
    }
    loadClient().then(function (client) {
      if (!client) return;
      return client.auth.signInWithOAuth({
        provider: "kakao",
        options: { redirectTo: window.location.href.split("#")[0] }
      });
    });
  }

  function onLogoutClick() {
    if (!configured) {
      var d = demoLoad();
      d.member = false;
      d.nickname = "";
      demoSave(d);
      if (state.admin) ls.setItem(KEY_ADMIN, "0");
      syncFromDemo();
      emit();
      paint();
      return;
    }
    loadClient().then(function (client) {
      if (client) client.auth.signOut().then(function () { refreshStatus().then(function () { emit(); paint(); }); });
    });
  }

  document.addEventListener("click", function (ev) {
    var t = ev.target;
    while (t && t !== document) {
      if (t.hasAttribute && t.hasAttribute("data-login")) { ev.preventDefault(); onLoginClick(); return; }
      if (t.hasAttribute && t.hasAttribute("data-logout")) { ev.preventDefault(); onLogoutClick(); return; }
      t = t.parentNode;
    }
  });

  /* ------------------------------------------------------------ 공개 API */
  var api = {
    MAX: MAX,
    mode: function () { return state.mode; },
    isConfigured: function () { return configured; },
    isMember: function () { return state.member; },
    isAdmin: function () { return state.admin; },
    adminLabel: function () { return ADMIN_LABEL; },
    nickname: function () { return state.nickname; },
    quota: quota,
    staySeconds: function () { return stay.seconds; },
    subscribe: function (fn) { listeners.push(fn); return function () { var i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; },
    /** 상세 페이지 진입 시 호출. 이미 본 물건이면 차감하지 않습니다. 관리자는 항상 허용·무차감. */
    view: function (itemId) {
      if (!configured) {
        if (state.admin) return Promise.resolve({ allowed: true, counted: false, unlimited: true, quota: quota() });
        var d = demoLoad();
        var q = quota();
        if (d.used.indexOf(itemId) >= 0) return Promise.resolve({ allowed: true, counted: false, quota: q });
        if (q.remaining <= 0) return Promise.resolve({ allowed: false, counted: false, quota: q });
        d.used.push(itemId);
        demoSave(d);
        syncFromDemo();
        emit();
        return Promise.resolve({ allowed: true, counted: true, quota: quota() });
      }
      return rpc("gate_view", { p_device: deviceId(), p_item: String(itemId) })
        .then(function (res) {
          if (res && res.unlimited) state.admin = true;
          applyStatus(res && res.status ? res.status : res);
          emit();
          return { allowed: !!(res && res.allowed), counted: !!(res && res.counted), unlimited: !!(res && res.unlimited), quota: quota() };
        })
        .catch(function () {
          state.error = "열람 한도를 확인하지 못했습니다.";
          return { allowed: false, counted: false, quota: quota() };
        });
    },
    refresh: function () { return refreshStatus().then(function () { emit(); paint(); }); }
  };

  window.AuctionGate = api;

  /* ------------------------------------------------------------ 초기화 */
  function boot() {
    if (!configured) {
      syncFromDemo();
      emit();
      paint();
      startTimer();
      return;
    }
    loadClient().then(function (client) {
      if (!client) { syncFromDemo(); emit(); paint(); startTimer(); return; }
      client.auth.getSession()
        .then(function (res) {
          applySession(res && res.data ? res.data.session : null);
        })
        .catch(function () { applySession(null); })
        .then(function () { return refreshStatus(); })
        .then(function () {
          // 체류 세션 시작 실패가 전체 초기화를 망가뜨리지 않게 따로 처리
          return rpc("gate_start", {}).catch(function () { return null; });
        })
        .then(function () {
          emit();
          paint();
          startTimer();
          try {
            client.auth.onAuthStateChange(function (_evt, session) {
              applySession(session);
              refreshStatus().then(function () { emit(); paint(); });
            });
          } catch (e) { /* 구버전 클라이언트 */ }
        })
        .catch(function () {
          // Supabase 가 설정돼 있어도 통신이 안 되면 로컬 저장소로 계속 쓸 수 있게 한다.
          syncFromDemo();
          emit();
          paint();
          startTimer();
        });
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  window.addEventListener("pagehide", function () { saveStay(true); });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") saveStay(true);
  });
})();
