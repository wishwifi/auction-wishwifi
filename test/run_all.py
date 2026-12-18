#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
test/run_all.py — auction.wishwifi.com 로컬 검증
====================================================================
1) 정적 서버 기동 후 모든 페이지 HTTP 200 확인
2) HTML 구조 검사 (태그 균형, 중복 id, 메타태그)
3) 내부 링크·스크립트·이미지 경로 존재 확인
4) JS 문법 검사 (실제 JS 엔진 quickjs 로 컴파일)
5) core.js 로직 테스트 (포맷·필터·통계·캘린더·계산기·게이트 15건 상한)
6) gate.js 데모 모드 동작 테스트 (비로그인 3건, 로그인 6건, 체류 보상 15건)
7) 데이터 정합성 / sitemap·robots·manifest·ads.txt

실행: python3 test/run_all.py
종료 코드: 0 = 모두 통과
"""
from __future__ import annotations

import http.server
import json
import os
import re
import socketserver
import sys
import threading
import urllib.parse
import urllib.request
from html.parser import HTMLParser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import quickjs  # noqa: E402

PASS, FAIL, WARN = [], [], []


def ok(name, detail=""):
    PASS.append((name, detail))


def bad(name, detail=""):
    FAIL.append((name, detail))


def warn(name, detail=""):
    WARN.append((name, detail))


# ---------------------------------------------------------------- 서버
PORT = 8123


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, *a):
        pass


def serve():
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(("127.0.0.1", PORT), Handler)
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd


def get(path):
    url = f"http://127.0.0.1:{PORT}/{path.lstrip('/')}"
    with urllib.request.urlopen(url, timeout=10) as r:
        return r.status, r.headers.get("Content-Type", ""), r.read().decode("utf-8", "replace")


# ---------------------------------------------------------------- HTML 검사
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta",
        "param", "source", "track", "wbr"}


class Checker(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.errors = []
        self.ids = {}
        self.dup = []
        self.links = []
        self.scripts = []
        self.imgs = []
        self.metas = {}
        self.title = ""
        self._in_title = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if "id" in a:
            if a["id"] in self.ids:
                self.dup.append(a["id"])
            self.ids[a["id"]] = True
        if tag == "a" and "href" in a:
            self.links.append(a["href"])
        if tag == "script" and "src" in a:
            self.scripts.append(a["src"])
        if tag == "link" and "href" in a:
            self.links.append(a["href"])
        if tag == "img" and "src" in a:
            self.imgs.append(a["src"])
        if tag == "meta" and "name" in a:
            self.metas[a["name"]] = a.get("content", "")
        if tag == "title":
            self._in_title = True
        if tag not in VOID:
            self.stack.append(tag)

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False
        if tag in VOID:
            return
        if not self.stack:
            self.errors.append(f"닫는 태그 </{tag}> 가 짝 없음")
            return
        if self.stack[-1] == tag:
            self.stack.pop()
        else:
            # 상위에 있으면 그 위까지 닫힘 처리(관용)
            if tag in self.stack:
                while self.stack and self.stack[-1] != tag:
                    self.errors.append(f"<{self.stack[-1]}> 가 닫히지 않음(</{tag}> 전)")
                    self.stack.pop()
                self.stack.pop()
            else:
                self.errors.append(f"짝 없는 닫는 태그 </{tag}>")

    def handle_data(self, data):
        if self._in_title:
            self.title += data


PAGES = ["index.html", "search.html", "apt.html", "item.html", "calendar.html", "courts.html",
         "regions.html", "guide.html", "glossary.html", "calculators.html",
         "privacy.html", "404.html"]

# ---------------------------------------------------------------- JS 하네스
FAKE_DOM = r"""
var __store = {};
var __listeners = {};
var __els = {};
function __mkEl(id) {
  return { id: id, innerHTML: '', style: {}, hidden: false, textContent: '',
    setAttribute: function (k, v) { this['attr_' + k] = String(v); },
    getAttribute: function (k) { return this['attr_' + k]; },
    hasAttribute: function (k) { return this['attr_' + k] !== undefined; },
    addEventListener: function () {}, removeEventListener: function () {},
    classList: { toggle: function () {}, add: function () {}, remove: function () {} },
    querySelector: function () { return null; }, querySelectorAll: function () { return []; },
    appendChild: function () {}, children: [], files: [] };
}
globalThis.window = globalThis;
globalThis.self = globalThis;
globalThis.localStorage = {
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(__store, k) ? __store[k] : null; },
  setItem: function (k, v) { __store[k] = String(v); },
  removeItem: function (k) { delete __store[k]; }
};
globalThis.document = {
  readyState: 'complete',
  visibilityState: 'visible',
  hidden: false,
  body: { getAttribute: function () { return 'home'; } },
  getElementById: function (id) { if (!__els[id]) __els[id] = __mkEl(id); return __els[id]; },
  querySelectorAll: function () { return []; },
  querySelector: function () { return null; },
  addEventListener: function (t, fn) { (__listeners[t] = __listeners[t] || []).push(fn); },
  dispatchEvent: function (ev) { var l = __listeners[ev.type] || []; for (var i = 0; i < l.length; i++) l[i](ev); return true; }
};
globalThis.addEventListener = function () {};
globalThis.removeEventListener = function () {};
globalThis.CustomEvent = function (type, opts) { this.type = type; this.detail = opts && opts.detail; };
globalThis.setInterval = function () { return 0; };
globalThis.clearInterval = function () {};
globalThis.navigator = { serviceWorker: { register: function () { return { catch: function () {} }; } } };
globalThis.fetch = function () { return Promise.reject(new Error('no network')); };
globalThis.__click = function (attr) {
  var el = { hasAttribute: function (a) { return a === attr; }, getAttribute: function () { return ''; }, parentNode: null };
  var ev = { type: 'click', target: el, preventDefault: function () {} };
  var l = __listeners['click'] || [];
  for (var i = 0; i < l.length; i++) l[i](ev);
};
globalThis.__store = __store;
"""


def read(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return f.read()


def run_js(source, timeout=20):
    ctx = quickjs.Context()
    ctx.set_memory_limit(256 * 1024 * 1024)
    ctx.set_time_limit(timeout)
    return ctx.eval(source)


def check_js_syntax():
    files = []
    for base, _, names in os.walk(os.path.join(ROOT, "assets")):
        for n in names:
            if n.endswith(".js"):
                files.append(os.path.relpath(os.path.join(base, n), ROOT))
    files += ["config.js", "sw.js"]
    for rel in sorted(files):
        src = read(rel)
        js = "(function(){\n" + src + "\n});"
        try:
            run_js("new Function(" + json.dumps(js) + ");")
            ok("JS 문법 " + rel)
        except Exception as e:  # noqa: BLE001
            bad("JS 문법 " + rel, str(e)[:300])


def check_core_logic():
    core = read("assets/core.js")
    harness = FAKE_DOM + r"""
;(function(){
  var mod = { exports: {} };
  (function (module) {
    var root = {};
    (function (root, factory) {
      module.exports = factory();
    })(root, function () { return null; });
  })(mod);
})();
"""
    # UMD: module 이 있으면 module.exports 로 내보낸다 → 간단히 module 래퍼로 로드
    src = "var module = { exports: {} };\n" + core + "\nvar C = module.exports;\n"
    tests = r"""
var __results = {};
function t(name, cond, extra) { __results[name] = cond ? 'ok' : ('FAIL ' + (extra === undefined ? '' : extra)); }

t('fmtWon 14.2억', C.fmtWon(1420000000) === '14억 2,000만원', C.fmtWon(1420000000));
t('fmtWon 9.94억', C.fmtWon(994000000) === '9억 9,400만원', C.fmtWon(994000000));
t('fmtWon 5180만', C.fmtWon(51800000) === '5,180만원', C.fmtWon(51800000));
t('fmtWon 1억', C.fmtWon(100000000) === '1억원', C.fmtWon(100000000));
t('fmtPct', C.fmtPct(69.94) === '69.9%', C.fmtPct(69.94));
t('fmtDate 요일', C.fmtDate('2026-12-18') === '2026.12.18(금)', C.fmtDate('2026-12-18'));
t('dday', C.dday('2026-12-18', '2026-12-14') === 'D-4', C.dday('2026-12-18', '2026-12-14'));

var q = C.computeQuota({guestDailyViews:3, memberDailyViews:6, maxDailyViews:15, milestones:[60,180,300], rewardPerMilestone:3}, {member:false, used:0, claimed:[]});t('게스트 3건', q.limit === 3 && q.remaining === 3, JSON.stringify(q));
var q2 = C.computeQuota({guestDailyViews:3, memberDailyViews:6, maxDailyViews:15, milestones:[60,180,300], rewardPerMilestone:3}, {member:true, used:0, claimed:[]});
t('로그인 6건', q2.limit === 6, q2.limit);
var q3 = C.computeQuota({guestDailyViews:3, memberDailyViews:6, maxDailyViews:15, milestones:[60,180,300], rewardPerMilestone:3}, {member:true, used:0, claimed:[60,180,300]});
t('체류 보상 15건', q3.limit === 15 && q3.cap === 15 && q3.capReached === true, JSON.stringify(q3));
var q4 = C.computeQuota({guestDailyViews:3, memberDailyViews:6, maxDailyViews:15, milestones:[60,180,300], rewardPerMilestone:3}, {member:true, used:0, claimed:[60,180,300,600,900]});
t('상한 초과 불가', q4.limit === 15, q4.limit);
var q5 = C.computeQuota({guestDailyViews:3, memberDailyViews:6, maxDailyViews:15, milestones:[60,180,300], rewardPerMilestone:3}, {member:true, used:15, claimed:[60,180,300]});
t('15건 소진', q5.remaining === 0 && q5.maxReached === true, JSON.stringify(q5));
var q6 = C.computeQuota({guestDailyViews:3, memberDailyViews:6, maxDailyViews:15}, {member:false, used:3, claimed:[]});
t('게스트 소진', q6.remaining === 0, q6.remaining);

var bid = C.calcBid({appraisal:500000000, targetRate:70, accepted:0, repair:0, eviction:0, marketPrice:600000000});
t('입찰가', bid.bid === 350000000, bid.bid);
t('취득세 4.6%', bid.transferTax === 16100000, bid.transferTax);
t('총투자원가', bid.total === 367325000, bid.total);
t('마진율', bid.marginRate === 38.8, bid.marginRate);
var maxb = C.calcMaxBid({marketPrice:600000000, targetMarginRate:15});
t('최대입찰가', maxb === 485940000, maxb);

var dist = C.calcDist({salePrice:700000000, cost:5000000, claims:[{name:'은행', amount:650000000, rank:1},{name:'임차인', amount:300000000, rank:2}]});
t('배당 1순위', dist.rows[0].paid === 650000000, dist.rows[0].paid);
t('배당 2순위', dist.rows[1].paid === 45000000, dist.rows[1].paid);
t('배당 부족액', dist.rows[1].short === 255000000, dist.rows[1].short);
t('충족률', dist.coverage === 73.2, dist.coverage);

var loan = C.calcLoan({investment:700000000, loan:420000000, rate:4.6, monthlyRent:2500000, vacancyRate:5, monthlyOpex:250000, repayment:'interest'});
t('월 이자', loan.debtService === 1610000, Math.round(loan.debtService));
t('월 현금흐름', Math.round(loan.cashflow) === 515000, Math.round(loan.cashflow));
t('자기자본수익률', loan.cashOnCash === 2.2, loan.cashOnCash);
t('Cap Rate', loan.capRate === 3.6, loan.capRate);
t('DSCR', loan.dscr === 1.32, loan.dscr);

var rows = [
 {id:'a', kind:'court', court:'서울중앙지방법원', caseNo:'2025타경12345', address:'서울 서초구 반포동', region:{sido:'서울',sigungu:'서초구',dong:'반포동'}, usage:'아파트', area:{land:50,building:84.9}, appraisal:1420000000, minPrice:994000000, minRate:70, failedCount:1, status:'유찰', auctionDate:'2026-12-18', auctionTime:'10:00', courtRoom:'1', deposit:99400000, owner:'김○○', creditor:'은행', rights:{baseRight:'근저당', malsoDate:'2022-09-05', summary:'요약', accepted:[], tenants:[], registry:[], points:[]}, market:{comps:[],note:''}, rent:{monthly:0,vacancy:0}, tags:[], views:3},
 {id:'b', kind:'onbid', court:'온비드', caseNo:'2026-1204-01', address:'부산 해운대구 우동', region:{sido:'부산',sigungu:'해운대구',dong:'우동'}, usage:'오피스텔', area:{land:10,building:40}, appraisal:300000000, minPrice:147000000, minRate:49, failedCount:2, status:'유찰', auctionDate:'2026-12-15', auctionTime:'16:00', courtRoom:'-', deposit:14700000, owner:'이○○', creditor:'세무서', rights:{baseRight:'근저당', malsoDate:'2021-01-01', summary:'요약', accepted:[], tenants:[], registry:[], points:[]}, market:{comps:[],note:''}, rent:{monthly:0,vacancy:0}, tags:[], views:1}
];
/* ---- 상세 조건(금액·면적·유찰·기일·권리) ---- */
var rr = [
 {id:'k1', kind:'court', court:'서울중앙지방법원', caseNo:'2025타경1', address:'서울 서초구 반포동', region:{sido:'서울',sigungu:'서초구',dong:'반포동'}, usage:'아파트', area:{land:50,building:84.9}, appraisal:1420000000, minPrice:994000000, minRate:70, failedCount:1, auctionDate:'2026-12-18', rights:{baseRight:'근저당권', malsoDate:'2022-09-05', summary:'근저당권 설정', accepted:[], tenants:[], registry:[{date:'2022-09-05',type:'근저당권',detail:'채권최고액 6억'}], points:[]}, tags:[], view:0},
 {id:'o1', kind:'onbid', court:'한국자산관리공사(온비드)', caseNo:'2026-1000-1', address:'경기도 화성시 목동 근린생활시설', region:{sido:'경기',sigungu:'화성시',dong:'목동'}, usage:'근린생활시설', area:{land:0,building:487.8}, appraisal:2700000000, minPrice:1800000000, minRate:66.7, failedCount:6, auctionDate:'2026-12-20', rights:{baseRight:'온비드 공고문·등기부등본 확인 필요', malsoDate:'2026-12-20', summary:'온비드 목록 API는 등기 권리관계를 제공하지 않으므로 직접 확인해야 합니다.', accepted:[], tenants:[], registry:[], points:[]}, tags:['기타일반재산','근린생활시설','온비드']}
];
t('권리 필터: 근저당 있음(판정)', C.conditionValue(rr[0], 'mortgage') === true, String(C.conditionValue(rr[0], 'mortgage')));
t('권리 필터: 온비드는 미확인', C.conditionValue(rr[1], 'mortgage') === null, String(C.conditionValue(rr[1], 'mortgage')));
t('권리 필터: 미확인 기본 포함', C.filterItems(rr, {conds:{mortgage:'y'}, includeUnknown:true}).length === 2, C.filterItems(rr, {conds:{mortgage:'y'}, includeUnknown:true}).length);
t('권리 필터: 미확인 제외', C.filterItems(rr, {conds:{mortgage:'y'}, includeUnknown:false}).length === 1, C.filterItems(rr, {conds:{mortgage:'y'}, includeUnknown:false}).length);
t('권리 필터: 없음은 확인된 물건만', C.filterItems(rr, {conds:{mortgage:'n'}, includeUnknown:false}).length === 0, C.filterItems(rr, {conds:{mortgage:'n'}, includeUnknown:false}).length);
t('금액 범위(감정가)', C.filterItems(rr, {appraisalMin:2000000000}).length === 1, C.filterItems(rr, {appraisalMin:2000000000}).length);
t('금액 범위(최저가)', C.filterItems(rr, {minPriceMax:1000000000}).length === 1, C.filterItems(rr, {minPriceMax:1000000000}).length);
t('면적 범위: 면적 없는 물건 제외', C.filterItems(rr, {landMax:1000}).length === 1, C.filterItems(rr, {landMax:1000}).length);
t('건물면적 범위', C.filterItems(rr, {buildingMin:50}).length === 2, C.filterItems(rr, {buildingMin:50}).length);
t('유찰 횟수 범위', C.filterItems(rr, {failedMin:2}).length === 1, C.filterItems(rr, {failedMin:2}).length);
t('매각기일 범위', C.filterItems(rr, {dateFrom:'2026-12-19'}).length === 1, C.filterItems(rr, {dateFrom:'2026-12-19'}).length);
t('자산구분 필터', C.filterItems(rr, {asset:'기타일반재산'}).length === 1, C.filterItems(rr, {asset:'기타일반재산'}).length);
t('처분방식 필터', C.filterItems(rr, {disposal:'매각'}).length === 1, C.filterItems(rr, {disposal:'매각'}).length);
t('농지취득자격증명(용도 파생)', C.conditionValue({usage:'답', rights:{}}, 'farmland') === true);
t('조건 통계', C.conditionStats(rr).mortgage.yes === 1 && C.conditionStats(rr).mortgage.unknown === 1, JSON.stringify(C.conditionStats(rr).mortgage));
t('미확인 배지 렌더', C.renderItemCard(rr[1], {unknownIds:{o1:1}}).indexOf('권리 미확인') >= 0);
t('미확인 상세는 “없음” 단정 안함', C.renderDetail(rr[1], {allowed:true, today:'2026-12-14', quota:C.computeQuota({}, {})}).gated.indexOf('인수하는 권리가 없습니다') === -1);
t('확인된 물건은 “없음” 표시', C.renderDetail(rr[0], {allowed:true, today:'2026-12-14', quota:C.computeQuota({}, {})}).gated.indexOf('낙찰자가 인수하는 권리가 없습니다') >= 0);

t('필터 건수', C.filterItems(rows, {sido:'서울'}).length === 1);
t('필터 검색', C.filterItems(rows, {q:'12345'}).length === 1);
t('필터 용도', C.filterItems(rows, {usage:'오피스텔'}).length === 1);
t('필터 최저가율', C.filterItems(rows, {maxRate:50}).length === 1);
t('정렬', C.sortItems(rows, 'date')[0].id === 'b', C.sortItems(rows,'date')[0].id);

var s = C.stats(rows, '2026-12-14');t('통계 total', s.total === 2);
t('통계 7일', s.week === 2, s.week);
t('통계 평균율', s.avgRate === 59.5, s.avgRate);
t('통계 시도', s.bySido.length === 2, s.bySido.length);

var cal = C.calendar(rows, 2026, 12);
t('캘린더 주수', cal.weeks.length === 5, cal.weeks.length);
t('캘린더 12/15', cal.counts['2026-12-15'] === 1, cal.counts['2026-12-15']);
var cal2 = C.calendar(rows, 2026, 1);
t('1월 1일 목요일', cal2.weeks[0][4].iso === '2026-01-01', cal2.weeks[0][4].iso);

var html = C.renderItemCard(rows[0]);
t('카드 렌더', html.indexOf('item-card') >= 0 && html.indexOf('9억 9,400만원') >= 0);
t('카드 링크', html.indexOf('item.html?id=a') >= 0, html.slice(0, 160));

var stay = C.renderStayBar({member:true, remaining:12, limit:12, cap:15, used:0, base:6, nextMilestone:180, milestones:[], claimed:[60]}, 120, {rewardPerMilestone:3});
t('게이지 렌더', stay.indexOf('12건 남음') >= 0 && stay.indexOf('+3건') >= 0);var stayMax = C.renderStayBar({member:true, remaining:0, limit:15, cap:15, used:15, base:6, nextMilestone:null, milestones:[], claimed:[60,180,300]}, 400, {rewardPerMilestone:3});
t('15/15 표시', stayMax.indexOf('15/15 최대치 달성') >= 0, stayMax);

var lock = C.renderGateLock(C.computeQuota({guestDailyViews:3, memberDailyViews:6, maxDailyViews:15}, {member:false, used:3, claimed:[]}));
t('잠금 화면', lock.indexOf('gate-lock') >= 0 && lock.indexOf('카카오로 로그인') >= 0, lock.slice(0, 200));

var detail = C.renderDetail(rows[0], {allowed:true, today:'2026-12-14', quota:C.computeQuota({maxDailyViews:15}, {})});
t('상세 렌더', detail.head.indexOf('권리분석') < 0 && detail.gated.indexOf('말소기준권리') >= 0);
var detailLocked = C.renderDetail(rows[0], {allowed:false, today:'2026-12-14', quota:C.computeQuota({}, {used:3})});
t('상세 잠금', detailLocked.gated.indexOf('gate-lock') >= 0);

/* ---- 관리자 무제한 ---- */
var qa = C.computeQuota({guestDailyViews:3, memberDailyViews:6, maxDailyViews:15, milestones:[60,180,300], rewardPerMilestone:3}, {member:true, admin:true, used:20, claimed:[]});
t('관리자 quota 무제한', qa.admin === true && qa.unlimited === true && qa.limit === null && qa.remaining === null && qa.cap === null, JSON.stringify(qa));
t('관리자 사용량은 그대로 표시', qa.used === 20 && qa.viewUsed === 20, qa.used);
var qa0 = C.computeQuota({maxDailyViews:15}, {admin:true, used:0});
t('관리자 비로그인 플래그 방어', qa0.member === true && qa0.admin === true, JSON.stringify(qa0));
var adminBar = C.renderStayBar(qa, 70, {rewardPerMilestone:3});
t('관리자 하단 바', adminBar.indexOf('관리자 · 무제한 열람') >= 0 && adminBar.indexOf('무제한') >= 0 && adminBar.indexOf('건 남음') === -1, adminBar.slice(0,200));
var adminDetail = C.renderDetail(rows[0], {allowed:false, admin:true, today:'2026-12-14', quota:qa});
t('관리자 상세 무제한 열람', adminDetail.gated.indexOf('말소기준권리') >= 0 && adminDetail.gated.indexOf('gate-lock') === -1, adminDetail.gated.slice(0,120));
t('관리자 상세 배지', adminDetail.head.indexOf('badge--admin') >= 0 && adminDetail.gated.indexOf('관리자 · 무제한 열람') >= 0, adminDetail.gated.slice(0,160));
var adminLock = C.renderGateLock(qa);
t('관리자 잠금화면 없음', adminLock.indexOf('gate-lock--admin') >= 0 && adminLock.indexOf('카카오로 로그인') === -1, adminLock.slice(0,160));
t('관리자 라벨', C.adminLabel() === '관리자 · 무제한 열람', C.adminLabel());
var normalDetail = C.renderDetail(rows[0], {allowed:true, today:'2026-12-14', quota:q2});
t('일반 사용자 배지 없음', normalDetail.head.indexOf('badge--admin') === -1, 'admin 배지가 붙음');
"""
    try:
        out = run_js(src + tests + "\nJSON.stringify(__results)")
    except Exception as e:  # noqa: BLE001
        bad("core 로직 실행", str(e)[:500])
        return
    res = json.loads(out) if isinstance(out, (str, bytes)) else dict(out)
    for k, v in res.items():
        if v == "ok":
            ok("로직: " + k)
        else:
            bad("로직: " + k, str(v))


GATE_CONFIG = r"""
window.AUCTION_CONFIG = {
  siteName: '경매온', siteUrl: 'https://auction.wishwifi.com',
  adsense: {}, supabase: { url: '', anonKey: '' },
  gate: { guestDailyViews: 3, memberDailyViews: 6, maxDailyViews: 15, milestones: [60,180,300], rewardPerMilestone: 3, countOnlyWhenVisible: true, demoAutoMember: true },
  adminEmails: ['official.needpress@gmail.com', 'youarevoters@gmail.com'],
  admin: { demoAdmin: true, label: '관리자 · 무제한 열람' },
  data: { url: 'data/auctions.json' }
};
"""


def gate_ctx(seed, admin=False):
    """데모 저장소를 seed 로 채운 새 컨텍스트에서 gate.js 를 부팅."""
    ctx = quickjs.Context()
    ctx.set_time_limit(20)
    pre = FAKE_DOM + "\nlocalStorage.setItem('auction.gate.demo.v1', %s);\n" % json.dumps(json.dumps(seed))
    if admin:
        pre += "localStorage.setItem('auction.admin.local.v1', '1');\n"
    ctx.eval(pre + GATE_CONFIG + read("assets/core.js") + "\n" + read("assets/gate.js"))
    return ctx


def pump(ctx, limit=200):
    for _ in range(limit):
        if not ctx.execute_pending_job():
            break


def check_gate():
    from datetime import datetime, timedelta, timezone
    today = datetime.now(timezone(timedelta(hours=9))).strftime("%Y-%m-%d")

    scenarios = [
        ("비로그인", {"day": today, "member": False, "nickname": "", "used": [], "claimed": []}, 3, 15),
        ("로그인 기본", {"day": today, "member": True, "nickname": "데모", "used": [], "claimed": []}, 6, 15),
        ("60초 달성", {"day": today, "member": True, "nickname": "데모", "used": [], "claimed": [60]}, 9, 15),
        ("180초 달성", {"day": today, "member": True, "nickname": "데모", "used": [], "claimed": [60, 180]}, 12, 15),
        ("300초 달성", {"day": today, "member": True, "nickname": "데모", "used": [], "claimed": [60, 180, 300]}, 15, 15),
        ("이상한 값 방어", {"day": today, "member": True, "nickname": "데모", "used": [], "claimed": [60, 180, 300, 600, 900]}, 15, 15),
    ]
    for name, seed, limit, cap in scenarios:
        try:
            ctx = gate_ctx(seed)
            raw = ctx.eval("JSON.stringify(AuctionGate.quota())")
            q = json.loads(raw)
            if q["limit"] != limit or q["cap"] != cap:
                bad(f"gate {name}", f"한도 {q['limit']} (기대 {limit}), 상한 {q['cap']}")
            else:
                ok(f"gate {name} → {limit}건 (상한 {cap})")
        except Exception as e:  # noqa: BLE001
            bad(f"gate {name}", str(e)[:300])

    # --- 비로그인 열람 흐름: 3건 허용, 재열람 무차감, 4번째 거부
    try:
        ctx = gate_ctx({"day": today, "member": False, "nickname": "", "used": [], "claimed": []})
        ctx.eval("""
        globalThis.__R = null;
        (function () {
          var seq = ['item-1', 'item-2', 'item-3', 'item-1', 'item-4'];
          var out = [];
          var i = 0;
          function step() {
            if (i >= seq.length) { globalThis.__R = JSON.stringify({ allowed: out, q: AuctionGate.quota() }); return; }
            var id = seq[i];
            AuctionGate.view(id).then(function (r) {
              out.push({ id: id, allowed: r.allowed, counted: r.counted });
              i += 1;
              step();
            });
          }
          step();
        })();
        """)
        pump(ctx)
        res = json.loads(ctx.eval("globalThis.__R"))
        allowed = [x["allowed"] for x in res["allowed"]]
        counted = [x["counted"] for x in res["allowed"]]
        if allowed != [True, True, True, True, False]:
            bad("비로그인 열람 흐름", str(res["allowed"]))
        elif counted != [True, True, True, False, False]:
            bad("중복 열람 무차감", str(counted))
        elif res["q"]["remaining"] != 0:
            bad("비로그인 잔여", str(res["q"]))
        else:
            ok("비로그인 3건 허용 · 재열람 무차감 · 4번째 거부")
    except Exception as e:  # noqa: BLE001
        bad("비로그인 열람 흐름", str(e)[:300])

    # --- 로그인 + 최대치: 15건 허용, 16번째 거부 (하드 캡)
    try:
        ctx = gate_ctx({"day": today, "member": True, "nickname": "데모", "used": [], "claimed": [60, 180, 300]})
        ctx.eval("""
        globalThis.__R2 = null;
        (function () {
          var out = [];
          var i = 1;
          function step() {
            if (i > 17) { globalThis.__R2 = JSON.stringify({ allowed: out, q: AuctionGate.quota() }); return; }
            AuctionGate.view('item-' + i).then(function (r) {
              out.push(r.allowed);
              i += 1;
              step();
            });
          }
          step();
        })();
        """)
        pump(ctx, 400)
        res = json.loads(ctx.eval("globalThis.__R2"))
        allowed = res["allowed"]
        if len(allowed) != 17:
            bad("15건 상한 흐름", f"{len(allowed)}회 결과")
        elif allowed.count(True) != 15 or allowed[15] is not False or allowed[16] is not False:
            bad("15건 상한 흐름", str(allowed))
        elif res["q"]["remaining"] != 0 or res["q"]["limit"] != 15:
            bad("15건 상한 잔여", str(res["q"]))
        else:
            ok("로그인 최대 15건 · 16·17번째 거부 (하드 캡)")
    except Exception as e:  # noqa: BLE001
        bad("15건 상한 흐름", str(e)[:300])

    # --- 관리자(데모): 한도·차감 없이 20건 연속 열람
    try:
        ctx = gate_ctx({"day": today, "member": False, "nickname": "", "used": [], "claimed": []}, admin=True)
        q = json.loads(ctx.eval("JSON.stringify(AuctionGate.quota())"))
        if q.get("admin") is not True or q.get("limit") is not None:
            bad("관리자 quota", json.dumps(q, ensure_ascii=False)[:300])
        else:
            ok("관리자 quota → 무제한(limit null)")
        ctx.eval("""
        globalThis.__RA = null;
        (function () {
          var out = [];
          function step(n) {
            if (n > 20) {
              globalThis.__RA = JSON.stringify({
                allowed: out.map(function (x) { return x.a; }),
                counted: out.map(function (x) { return x.c; }),
                unlimited: out.map(function (x) { return x.u; }),
                admin: AuctionGate.isAdmin(),
                q: AuctionGate.quota()
              });
              return;
            }
            AuctionGate.view('admin-item-' + n).then(function (r) {
              out.push({ a: r.allowed, c: r.counted, u: r.unlimited });
              step(n + 1);
            });
          }
          step(1);
        })();
        """)
        pump(ctx, 600)
        res = json.loads(ctx.eval("globalThis.__RA"))
        if len(res["allowed"]) != 20:
            bad("관리자 무제한 열람", f"{len(res['allowed'])}회 결과")
        elif not all(res["allowed"]):
            bad("관리자 무제한 열람", "거부된 열람이 있음: " + str(res["allowed"]))
        elif any(res["counted"]):
            bad("관리자 무차감", "차감된 열람이 있음: " + str(res["counted"]))
        elif res["q"].get("used") != 0:
            bad("관리자 사용량", str(res["q"]))
        elif res["admin"] is not True:
            bad("관리자 플래그", str(res["admin"]))
        else:
            ok("관리자 20건 열람 모두 허용 · 차감 없음 · 15건 상한 미적용")
    except Exception as e:  # noqa: BLE001
        bad("관리자 무제한 열람", str(e)[:300])

    # --- 헤더에 데모 표기·관리자 전환 버튼이 없어야 한다(관리자는 DB role 전용)
    try:
        for admin_seed in (False, True):
            ctx = gate_ctx({"day": today, "member": False, "nickname": "", "used": [], "claimed": []}, admin=admin_seed)
            header = ctx.eval("__els['auth-slot'] ? __els['auth-slot'].innerHTML : ''")
            leaks = [w for w in ("데모", "data-admin-toggle", "mode-chip") if w in header]
            if leaks:
                bad("데모 UI 잔존", "헤더에 " + ", ".join(leaks) + " / " + header[:200])
                break
        else:
            ok("헤더에 데모 칩·관리자 데모 버튼 없음")
    except Exception as e:  # noqa: BLE001
        bad("데모 UI 잔존", str(e)[:300])

    # --- 현장(화면)에서는 관리자로 바뀌지 않는다: 기본 설정(config.js)에서 demoAdmin 은 꺼져 있다
    try:
        cfg_src = read("config.js")
        if re.search(r"demoAdmin\s*:\s*true", cfg_src):
            bad("config.demoAdmin", "화면 밖 로컬 시험 경로가 켜져 있음")
        else:
            ok("config.demoAdmin=false (관리자 판정은 DB role='admin' 전용)")
        if "관리자 데모" in read("assets/gate.js"):
            bad("gate.js 관리자 데모 문구", "화면 문구가 남아 있음")
        else:
            ok("gate.js 에 '관리자 데모' 화면 문구 없음")
    except Exception as e:  # noqa: BLE001
        bad("관리자 데모 문구", str(e)[:300])


def check_page_init():
    """각 페이지를 실제 DOM 흉내로 부팅해 (1) 없는 id 참조, (2) 런타임 예외, (3) 실제 렌더 내용을 찾는다.

    분할 데이터 구조를 그대로 흉내 낸다: fetch(url) 은 data/index.json·목록 청크·
    개별 물건 파일을 각각 돌려준다(없는 경로는 404).
    """
    import build_web_data  # scripts/ 의 파일 이름 규칙(safe_name)을 같이 쓴다

    with open(os.path.join(ROOT, "data", "auctions.json"), encoding="utf-8") as f:
        data_json = f.read()
    raw = json.loads(data_json)
    index = json.loads(read("data/index.json"))
    first_item = raw["items"][0]
    files = {"data/index.json": index}
    for path in index["build"]["chunks"]:
        files[path] = json.loads(read(path))
    files["data/item/%s.json" % build_web_data.safe_name(first_item["id"])] = first_item
    served = [it for it in raw["items"] if not build_web_data.is_sample(it)]
    C_fmt_num_total = format(len(served), ",")
    app = read("assets/app.js")
    core = read("assets/core.js")

    shim = r"""
var __missing = [];
var __errors = [];
var __ids = {};
var __els = {};
function __mkEl(id) {
  var el = { id: id, innerHTML: '', value: (__DEFAULTS[id] !== undefined ? __DEFAULTS[id] : ''), hidden: false, textContent: '', children: [],
    style: {}, dataset: {},
    setAttribute: function (k, v) { this['attr_' + k] = String(v); },
    getAttribute: function (k) { return this['attr_' + k]; },
    hasAttribute: function (k) { return this['attr_' + k] !== undefined; },
    addEventListener: function () {}, removeEventListener: function () {},
    classList: { toggle: function () {}, add: function () {}, remove: function () {} },
    querySelector: function () { return __mkEl('row'); },
    querySelectorAll: function () { return []; },
    appendChild: function (c) { this.children.push(c); },
    remove: function () {},
    setAttributeNS: function () {} };
  return el;
}
globalThis.window = globalThis;
globalThis.self = globalThis;
globalThis.localStorage = { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} };
globalThis.document = {
  readyState: 'complete', visibilityState: 'visible', hidden: false,
  body: { getAttribute: function () { return PAGE; } },
  getElementById: function (id) {
    if (!__ids[id]) { __missing.push(id); return null; }
    if (!__els[id]) __els[id] = __mkEl(id);
    return __els[id];
  },
  querySelectorAll: function () { return []; },
  querySelector: function () { return null; },
  createElement: function (t) { var e = __mkEl(t); return e; },
  addEventListener: function () {},
  dispatchEvent: function () { return true; }
};
globalThis.addEventListener = function () {};
globalThis.CustomEvent = function (t, o) { this.type = t; this.detail = o && o.detail; };
globalThis.setInterval = function () { return 0; };
globalThis.clearInterval = function () {};
globalThis.URLSearchParams = function (q) {
  this._q = q || '';
  this.set = function () {}; this.delete = function () {};
  this.toString = function () { return ''; };
};
globalThis.location = { search: SEARCH, pathname: '/', href: 'http://localhost/' };
globalThis.history = { replaceState: function () {} };
globalThis.navigator = { serviceWorker: { register: function () {} } };
globalThis.console = { error: function () { __errors.push(Array.prototype.slice.call(arguments).join(' ')); },
                       warn: function () {}, log: function () {} };
// 동기 thenable: quickjs 마이크로태스크 펌프 없이도 앱 초기화를 그대로 실행한다.
function __T(v, err) {
  return {
    then: function (cb, eb) {
      if (err) {
        if (!eb) return __T(null, err);
        try { var r2 = eb(err); return (r2 && typeof r2.then === 'function') ? r2 : __T(r2); }
        catch (e2) { return __T(null, e2); }
      }
      try {
        var r3 = cb ? cb(v) : v;
        return (r3 && typeof r3.then === 'function') ? r3 : __T(r3);
      } catch (e3) { return __T(null, e3); }
    },
    catch: function (cb) {
      if (!err) return this;
      try { var r = cb(err); return (r && typeof r.then === 'function') ? r : __T(r); }
      catch (e) { return __T(null, e); }
    }
  };
}
globalThis.fetch = function (url) {
  var key = String(url).split('?')[0];
  if (!__FILES.hasOwnProperty(key)) {
    return __T({ ok: false, status: 404, json: function () { return __T(null); } });
  }
  return __T({ ok: true, status: 200, json: function () { return __T(__FILES[key]); } });
};
"""

    scenarios = [
        ("index.html", "home", "?"),
        ("search.html", "search", "?sido=%EC%84%9C%EC%9A%B8"),
        ("apt.html", "apt", "?"),
        ("item.html", "item", "?id=" + urllib.parse.quote(str(json.loads(data_json)["items"][0]["id"]))),
        ("calendar.html", "calendar", "?date=2026-12-18"),
        ("courts.html", "courts", "?"),
        ("regions.html", "regions", "?"),
        ("calculators.html", "calculators", "?appraisal=142000&minPrice=99400&market=179000"),
        ("glossary.html", "glossary", "?"),
    ]
    for page, name, search in scenarios:
        html = read(page)
        ids = sorted(set(re.findall(r'id="([^"]+)"', html)))
        # HTML 에 적힌 input 기본값을 흉내 낸다(계산기가 실제 값으로 도는지 확인)
        defaults = {}
        for tag in re.findall(r"<input[^>]*>", html):
            mid = re.search(r'id="([^"]+)"', tag)
            mval = re.search(r'value="([^"]*)"', tag)
            if mid:
                defaults[mid.group(1)] = mval.group(1) if mval else ""
        for tag in re.findall(r"<select[^>]*>", html):
            mid = re.search(r'id="([^"]+)"', tag)
            if mid:
                defaults[mid.group(1)] = ""
        js_a = (
            "var PAGE = " + json.dumps(name) + ";"
            + "var SEARCH = " + json.dumps(search) + ";"
            + "var DATA = " + data_json + ";"
            + "var __FILES = " + json.dumps(files, ensure_ascii=False) + ";"
            + "var __DEFAULTS = " + json.dumps(defaults) + ";" + shim
            + "var __IDLIST = " + json.dumps(ids) + ";"
            + "for (var i2 = 0; i2 < __IDLIST.length; i2++) __ids[__IDLIST[i2]] = true;"
        )
        js_b = read("config.js") + core
        js_c = app

        try:
            ctx = quickjs.Context()
            ctx.set_time_limit(20)
            ctx.eval(js_a)
            ctx.eval(js_b)
            ctx.eval(js_c)
            pump(ctx)
            missing = ctx.eval("JSON.stringify(__missing)")
            errors = ctx.eval("JSON.stringify(__errors)")
            miss = json.loads(missing)
            errs = json.loads(errors)
            expect = {
                "index.html": ["home-stats", "home-upcoming", "home-popular", "home-new", "home-regions", "home-courts", "home-calendar", "home-apt"],
                "search.html": ["result-list", "result-count"],
                "apt.html": ["apt-list", "apt-stats", "apt-count"],
                "item.html": ["item-head", "item-facts", "item-summary", "item-gated"],
                "calendar.html": ["cal-grid", "cal-day-list", "cal-month"],
                "courts.html": ["court-table", "court-cards", "court-bars"],
                "regions.html": ["region-table", "region-gugun", "region-bars"],
                "calculators.html": ["bid-result", "dist-result", "loan-result"],
            }.get(page, [])
            empty = [eid for eid in expect if not json.loads(ctx.eval(
                "JSON.stringify((__els[%s] && __els[%s].innerHTML || '').length)" % (json.dumps(eid), json.dumps(eid))))]
            # 데이터가 실제로 도착해 그려졌는지 — '불러오는 중' 자리표시자가 남아 있으면 실패
            rendered = json.loads(ctx.eval(
                "JSON.stringify(Object.keys(__els).map(function(k){return __els[k].innerHTML;}).join('\\n'))"))
            still_loading = "불러오는 중" in rendered
            content = {
                "index.html": [("home-stats", C_fmt_num_total), ("home-popular", "item-card"), ("home-day-title", "건"), ("home-courts", "온비드"), ("home-apt", "apt-card")],
                "search.html": [("result-count", "건"), ("result-list", "item-card")],
                "apt.html": [("apt-stats", "151"), ("apt-list", "apt-card"), ("apt-list", "네이버 부동산 시세 검색"),
                             ("apt-list", "온비드 원문·등기부 권리 직접 확인 필수"), ("apt-list", "권리 미확인"),
                             ("apt-list", "더 보기"), ("apt-count", "추천"), ("apt-stats", "주의 키워드 제외")],
                "item.html": [("item-head", first_item["region"]["sigungu"]), ("item-facts", "감정가")],
                "calendar.html": [("cal-total", "건"), ("cal-grid", "cal__day"), ("cal-day-count", "건")],
                "courts.html": [("court-table", "온비드"), ("court-cards", "이 법원 물건 보기")],
                "regions.html": [("region-table", "<table"), ("region-gugun", "<table")],
            }.get(page, [])
            missing_text = []
            for eid, needle in content:
                got = json.loads(ctx.eval(
                    "JSON.stringify((__els[%s] && __els[%s].innerHTML || ''))" % (json.dumps(eid), json.dumps(eid))))
                if needle not in got:
                    missing_text.append("%s:%s" % (eid, needle))
            if errs:
                bad(f"페이지 초기화 {page}", " / ".join(errs)[:300])
            elif empty:
                bad(f"렌더 결과 비어 있음 {page}", ",".join(empty))
            elif still_loading:
                bad(f"데이터 미도착 {page}", "'불러오는 중' 자리표시자가 남아 있음")
            elif missing_text:
                bad(f"렌더 내용 불일치 {page}", ",".join(missing_text)[:200])
            elif miss:
                bad(f"없는 id 참조 {page}", ",".join(sorted(set(miss))))
            elif page == "calculators.html" and "0만원 시세" in json.loads(ctx.eval("JSON.stringify((__els['bid-result']||{}).innerHTML||'')")):
                bad("계산기 입찰가 결과", "입찰가가 0으로 계산됨")
            else:
                ok(f"페이지 초기화 {page} (id 참조 정상)")
        except Exception as e:  # noqa: BLE001
            bad(f"페이지 초기화 {page}", str(e)[:400])


def check_css_coverage():
    """렌더러가 실제로 만들어 내는 클래스가 CSS에 정의되어 있는지 확인."""
    css = read("assets/style.css")
    defined = set(re.findall(r"\.([a-zA-Z][\w-]*)", css))
    with open(os.path.join(ROOT, "data", "auctions.json"), encoding="utf-8") as f:
        data_json = f.read()

    js = (
        "globalThis.window = globalThis;\n"
        "var module = { exports: {} };\n"
        + read("assets/core.js")
        + "\nvar C = module.exports;\nvar D = " + data_json + ";\n"
        + "var it = D.items[0];\n"
        + "var q = C.computeQuota({guestDailyViews:3,memberDailyViews:6,maxDailyViews:15,milestones:[60,180,300],rewardPerMilestone:3},{member:true,used:4,claimed:[60]});\n"
        + "var out = [C.renderItemCard(it), C.renderItemCards([it]), C.renderCompactRow(it),\n"
        + "  C.renderStats(C.stats(D.items, '2026-12-14')), C.renderCalendar(C.calendar(D.items,2026,12),{}),\n"
        + "  C.renderBars(C.stats(D.items).bySido, {}), C.renderCourtTable(C.stats(D.items).byCourt),\n"
        + "  C.renderRights(it), C.renderMarket(it), C.renderDistributionMini(it),\n"
        + "  C.renderGateLock(q), C.renderStayBar(q, 70, {rewardPerMilestone:3}),\n"
        + "  C.renderDetail(it, {allowed:true, today:'2026-12-14', quota:q}).head,\n"
        + "  C.renderDetail(it, {allowed:true, today:'2026-12-14', quota:q}).gated].join('');\n"
        + "globalThis.__HTML = out;"
    )
    try:
        ctx = quickjs.Context()
        ctx.set_time_limit(20)
        ctx.eval(js)
        rendered = ctx.eval("globalThis.__HTML")
    except Exception as e:  # noqa: BLE001
        bad("CSS 커버리지(렌더)", str(e)[:300])
        return

    classes = set()
    for chunk in re.findall(r'class="([^"]+)"', rendered):
        for c in chunk.split():
            c = c.strip()
            if c and re.match(r"^[a-zA-Z][\w-]*$", c):
                classes.add(c)
    for page in PAGES:
        for chunk in re.findall(r'class="([^"]+)"', read(page)):
            for c in chunk.split():
                if c and re.match(r"^[a-zA-Z][\w-]*$", c):
                    classes.add(c)

    missing = sorted(c for c in classes if c not in defined)
    if missing:
        warn("CSS 미정의 클래스", ",".join(missing[:15]))
    else:
        ok(f"CSS 클래스 커버리지 ({len(classes)}개 클래스 모두 정의됨)")


def check_responsive():
    """실제 렌더러가 없으므로, 모바일(390px) 넘침을 일으키는 구조를 정적으로 점검한다."""
    problems = []
    for page in PAGES:
        html = read(page)
        if 'name="viewport"' not in html:
            problems.append(f"{page}: viewport 메타 없음")
        # 표는 반드시 스크롤 래퍼 안에
        for m in re.finditer(r"<table", html):
            window = html[max(0, m.start() - 400): m.start()]
            if "table-wrap" not in window:
                problems.append(f"{page}: <table> 이 .table-wrap 밖")
        # 인라인 고정 폭이 390px 를 넘으면 모바일에서 넘침
        for m in re.finditer(r'style="[^"]*width:\s*(\d{3,4})px', html):
            if int(m.group(1)) > 360:
                problems.append(f"{page}: 인라인 폭 {m.group(1)}px")
    css = read("assets/style.css")
    for bp in ("max-width: 980px", "max-width: 720px", "max-width: 420px"):
        if bp not in css:
            problems.append(f"CSS 브레이크포인트 누락: {bp}")
    if "overflow-x: auto" not in css:
        problems.append("CSS 표 가로 스크롤 규칙 없음")
    if "grid-template-columns: repeat(3, 1fr)" not in css:
        problems.append("카드 3열 그리드 없음(데스크톱)")
    # 가로 흔들림(문서 폭 > 뷰포트) 차단
    if "overflow-x: clip" not in css:
        problems.append("CSS 가로 넘침 차단(overflow-x: clip) 없음")
    if ".claim-row input { min-width: 0; }" not in css:
        problems.append("CSS 입력 요소 min-width:0 규칙 없음")
    for page in PAGES:
        html = read(page)
        if re.search(r'style="[^"]*grid-template-columns', html):
            problems.append(f"{page}: 인라인 grid-template-columns (미디어쿼리를 무력화)")
        if re.search(r'style="[^"]*min-width:\s*(?:[3-9]\d{2}|\d{4,})px', html):
            problems.append(f"{page}: 인라인 min-width 320px 이상")
    if problems:
        for p in problems[:8]:
            bad("반응형 구조", p)
    else:
        ok("반응형 구조(뷰포트·표 스크롤·브레이크포인트 980/720/420)")


def _media_block(css, query):
    """같은 query의 @media 블록이 여러 개면 모두 이어 붙여 돌려준다."""
    out = []
    for m in re.finditer(r'@media\s*\(\s*' + re.escape(query) + r'\s*\)\s*\{', css):
        start = m.end() - 1
        depth = 0
        for i in range(start, len(css)):
            if css[i] == "{":
                depth += 1
            elif css[i] == "}":
                depth -= 1
                if depth == 0:
                    out.append(css[start + 1:i])
                    break
    return "\n".join(out)


def check_mobile_calendar_and_netlify_badge():
    """모바일 375/390px 캘린더 1열·가로 잘림 방지와 Netlify 배지 차단 정적 검증."""
    idx = read("index.html")
    css = re.sub(r'/\*.*?\*/', '', read("assets/style.css"), flags=re.S)
    app_js = read("assets/app.js")
    sw_js = read("sw.js")

    # 1) 홈 캘린더 2단 마크업 + 모바일(<=980px, 375/390 포함)에서 세로 1열 전환
    if 'class="calc-grid split-cal"' in idx and not re.search(r'style="[^"]*grid-template-columns', idx):
        ok("홈 캘린더 2단 마크업(.split-cal, 인라인 그리드 없음)")
    else:
        bad("홈 캘린더 2단 마크업", ".split-cal 클래스가 없거나 인라인 grid-template-columns가 남아 있음")

    base = re.search(r'\.split-cal\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1\.55fr\)\s+minmax\(0,\s*1fr\)', css)
    m980 = _media_block(css, "max-width: 980px")
    m720 = _media_block(css, "max-width: 720px")
    collapses = bool(re.search(r'\.split-cal[^{]*\{[^}]*grid-template-columns:\s*(?:minmax\(0,\s*1fr\)|1fr)', m980))
    if base and collapses:
        ok("캘린더 반응형 그리드(데스크톱 2열 · 980/720/420 이하 1열)")
    else:
        bad("캘린더 반응형 그리드", "데스크톱 2열 규칙 또는 980px 이하 1열 전환 규칙 누락")

    one_col_guard = (
        re.search(r'\.split-cal\s*>\s*\*\s*\{[^}]*min-width:\s*0', css) is not None
        and re.search(r'\.split-cal\s*>\s*\*\s*\{[^}]*width:\s*100%', m980) is not None
    )
    wrap_guard = "overflow-wrap: anywhere" in m980 and ".split-cal .crow__info" in m980 and ".split-cal .crow__price" in m980
    if one_col_guard and wrap_guard:
        ok("모바일 캘린더·리스트 폭 100%·min-width:0·텍스트/가격 줄바꿈")
    else:
        bad("모바일 캘린더·리스트 넘침 가드", "min-width:0/width:100%/overflow-wrap 규칙 누락")

    # 2) 가로 흔들림 차단 (overflow-x: hidden 폴백 + clip)
    if ("html { overflow-x: hidden; overflow-x: clip; }" in css
            and "body { overflow-x: hidden; overflow-x: clip; }" in css):
        ok("가로 넘침 차단(overflow-x: hidden + clip)")
    else:
        bad("가로 넘침 차단", "html/body overflow-x: hidden·clip 규칙 누락")

    # 3) Netlify 배지 CSS 차단 + 하단 safe-area 여백
    css_badge = all(s in css for s in (
        "#nl-badge-frame", "#nl-hud-frame", 'iframe[id^="nl-"]', 'iframe[src*="netlify"]',
        "[data-netlify-site-id]", "display: none !important", "bottom: -9999px !important"))
    safe_body = bool(re.search(r'body\s*\{[^}]*padding-bottom:\s*calc\(76px \+ env\(safe-area-inset-bottom', css)) and bool(
        re.search(r'padding-bottom:\s*calc\(92px \+ env\(safe-area-inset-bottom', m720))
    safe_bar = bool(re.search(r'\.stay-bar\s*\{[^}]*padding-bottom:\s*env\(safe-area-inset-bottom', css))
    if css_badge and safe_body and safe_bar:
        ok("Netlify 배지 CSS 차단 · 하단 바/본문 safe-area 여백")
    else:
        bad("Netlify 배지 CSS·safe-area", f"badge={css_badge} body={safe_body} bar={safe_bar}")

    # 4) JS MutationObserver 차단(동적으로 삽입되는 배지 iframe까지 처리)
    js_badge = all(s in app_js for s in (
        'NL_HUD_SELECTOR', '#nl-badge-frame', 'iframe[src*="netlify"]',
        "function shieldNetlifyHud", "new window.MutationObserver", "obs.observe(document.body",
        "window.AuctionApp.shieldNetlifyHud = shieldNetlifyHud"))
    calls = app_js.count("shieldNetlifyHud();") >= 3
    if js_badge and calls:
        ok("Netlify 배지 JS 차단(MutationObserver · 초기/부트 호출)")
    else:
        bad("Netlify 배지 JS 차단", f"badge_js={js_badge} calls={calls}")

    # 5) 낡은 서비스 워커 캐시로 옛 2열 레이아웃이 남지 않도록 버전 갱신 + network-first
    version = "20261219b"
    stale = []
    for page in PAGES:
        for m in re.finditer(r'\?v=([0-9a-zA-Z]+)', read(page)):
            if m.group(1) != version:
                stale.append(f"{page}:{m.group(1)}")
    sw_ok = ('CACHE = "auction-v%s"' % version) in sw_js and "ev.respondWith(networkFirst(req));" in sw_js
    if sw_ok and not stale:
        ok(f"캐시 버전 {version} 통일 · 서비스 워커 network-first")
    else:
        bad("캐시 버전·서비스 워커", f"sw={sw_ok} stale={','.join(sorted(set(stale))[:5])}")

    # 6) CSS 문법(중괄호 짝) — 미디어쿼리 규칙이 잘리지 않았는지 확인
    if css.count("{") == css.count("}"):
        ok("CSS 중괄호 짝 균형(미디어쿼리 온전)")
    else:
        bad("CSS 중괄호 짝", f"{{={css.count('{')} }}={css.count('}')}")


def check_html():
    for page in PAGES:
        try:
            status, ctype, body = get(page)
        except Exception as e:  # noqa: BLE001
            bad("HTTP " + page, str(e)[:200])
            continue
        if status != 200:
            bad("HTTP " + page, str(status))
            continue
        ok("HTTP 200 " + page)
        c = Checker()
        c.feed(body)
        if c.errors:
            bad("태그 균형 " + page, "; ".join(c.errors[:5]))
        else:
            ok("태그 균형 " + page)
        if c.stack:
            bad("미닫힌 태그 " + page, ",".join(c.stack[:6]))
        if c.dup:
            bad("중복 id " + page, ",".join(sorted(set(c.dup))[:6]))
        else:
            ok("중복 id 없음 " + page)
        if not c.title.strip():
            bad("title " + page)
        if page != "404.html" and not c.metas.get("description"):
            bad("description " + page)
        if page not in ("404.html",) and not any("canonical" in l for l in []):
            pass
        # 로컬 자원 존재 확인
        for url in c.links + c.scripts + c.imgs:
            if not url or url.startswith(("http", "data:", "mailto:", "#", "//")):
                continue
            path = urllib.parse.urlsplit(url).path.lstrip("/")
            if not path:
                continue
            target = os.path.join(ROOT, path)
            if not os.path.exists(target):
                bad(f"깨진 경로 {page}", url)
        for need in ("config.js", "assets/core.js", "assets/gate.js", "assets/app.js"):
            if page not in ("404.html",) and need not in " ".join(c.scripts):
                bad(f"필수 스크립트 누락 {page}", need)
    ok("HTML/경로 검사 완료")


def check_sql():
    """supabase/schema.sql 문법 검증(pglast 가 있으면). PL/pgSQL 본문은 서버 실행으로만 확인 가능."""
    try:
        import pglast  # noqa: F401
    except Exception:  # noqa: BLE001
        warn("SQL 검증", "pglast 없음 — pip install pglast 후 재실행하면 문법 검사됨")
        return
    sql = read("supabase/schema.sql")
    try:
        trees = pglast.parse_sql(sql)
        ok(f"schema.sql SQL 파싱 ({len(trees)}개 문장)")
    except Exception as e:  # noqa: BLE001
        bad("schema.sql SQL 파싱", str(e)[:300])
    for need in ("max_daily_views between 0 and 15", "least(", "security definer", "enable row level security",
                 "role in ('user', 'admin')", "public.is_admin()", "'unlimited'"):
        if need not in sql:
            bad("schema.sql 필수 조항", need)
    # PL/pgSQL 함수 본문 문법(파서 수준). 실제 동작은 Supabase 에서만 확인 가능.
    try:
        from pglast import parser as pgparser
        if hasattr(pgparser, "parse_plpgsql_json"):
            pgparser.parse_plpgsql_json(sql)
            ok("schema.sql PL/pgSQL 본문 파싱")
        else:
            warn("PL/pgSQL 본문 검증", "pglast parse_plpgsql_json 미지원")
    except Exception as e:  # noqa: BLE001
        bad("schema.sql PL/pgSQL 본문", str(e)[:300])


def check_data():
    with open(os.path.join(ROOT, "data", "auctions.json"), encoding="utf-8") as f:
        d = json.load(f)
    items = d["items"]
    if len(items) < 20:
        bad("물건 건수", f"{len(items)}건 (20건 이상 필요)")
    else:
        ok(f"물건 건수 {len(items)}건")
    sample_items = [i.get("id") for i in items
                    if i.get("kind") == "sample"
                    or "샘플" in str(i.get("sourceLabel", "")) or "예시" in str(i.get("sourceLabel", ""))]
    if sample_items:
        bad("예시·더미 물건 잔존", str(sample_items[:5]))
    else:
        ok("예시·더미 물건 없음(전부 실데이터)")
    ids = [i["id"] for i in items]
    if len(ids) != len(set(ids)):
        bad("중복 id", str([x for x in ids if ids.count(x) > 1][:5]))
    else:
        ok("물건 id 유일")
    required = ["id", "kind", "court", "caseNo", "address", "region", "usage", "appraisal",
                "minPrice", "minRate", "failedCount", "auctionDate", "deposit", "rights"]
    missing = [(i.get("id"), k) for i in items for k in required if k not in i or i[k] in (None, "")]
    if missing:
        bad("필수 필드 누락", str(missing[:6]))
    else:
        ok("필수 필드 완비")
    bad_math = []
    for i in items:
        calc = round(i["minPrice"] / i["appraisal"] * 100, 1) if i["appraisal"] else 0
        if abs(calc - i["minRate"]) > 0.15:
            bad_math.append((i["id"], calc, i["minRate"]))
        if not (1900 <= int(i["auctionDate"][:4]) <= 2100):
            bad_math.append((i["id"], "date", i["auctionDate"]))
        if (i.get("rights") or {}).get("summary") is None:
            bad_math.append((i["id"], "rights.summary"))
    if bad_math:
        bad("데이터 정합성", str(bad_math[:5]))
    else:
        ok("최저가율·날짜 정합성")
    sido = {i["region"]["sido"] for i in items}
    if len(sido) < 10:
        warn("지역 다양성", f"{len(sido)}개 시도")
    else:
        ok(f"지역 {len(sido)}개 시도")
    if d["meta"].get("source") == "sample":
        bad("meta.source", "sample — 예시 데이터 표기가 남아 있음")
    else:
        ok("meta.source 실데이터 표기 (" + str(d["meta"].get("source")) + ")")

    # 웹용 분할 데이터 동기화 — data/index.json · data/items-N.json · data/item/<id>.json
    check_split_data(items, d["meta"])


def read_json(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return json.load(f)


def _safe(name, value):
    """자바스크립트 문자열 리터럴로 안전하게 넣기"""
    return json.dumps(value).replace("</", "<\\/")


def check_split_data(items, src_meta):
    """build_web_data.py 가 만든 분할 데이터가 원본과 같은지, 크기가 예산 안인지 확인한다."""
    import build_web_data

    if os.path.exists(os.path.join(ROOT, "assets", "auctions-data.js")):
        bad("옛 단일 데이터 파일", "assets/auctions-data.js 가 남아 있음")
    else:
        ok("옛 단일 JS 데이터 없음(초기 로딩 4.8MB 제거)")

    try:
        index = read_json("data/index.json")
    except Exception as e:  # noqa: BLE001
        bad("data/index.json", str(e)[:200])
        return

    if index.get("meta", {}).get("count") != len(items):
        bad("index 건수", "%s vs %s" % (index.get("meta", {}).get("count"), len(items)))
    elif index.get("totals", {}).get("total") != len(items):
        bad("index totals.total", str(index.get("totals", {}).get("total")))
    else:
        ok("요약 인덱스 건수 일치")

    by_date_sum = sum((index.get("byDate") or {}).values())
    by_sido = index.get("bySido") or []
    sido_sum = sum(r.get("count", 0) for r in by_sido)
    if by_date_sum != len(items):
        bad("index byDate 합계", "%s vs %s" % (by_date_sum, len(items)))
    elif sido_sum != len(items):
        bad("index bySido 합계", "%s vs %s" % (sido_sum, len(items)))
    else:
        ok("요약 인덱스 집계 합계 일치")

    # 목록 청크: 합치면 원본과 완전히 같아야 한다(필드 하나도 빠지면 안 됨)
    chunks = (index.get("build") or {}).get("chunks") or []
    if len(chunks) < 2:
        bad("목록 청크 수", str(len(chunks)))
    got = []
    for path in chunks:
        try:
            got.extend(read_json(path)["items"])
        except Exception as e:  # noqa: BLE001
            bad("목록 청크 읽기", "%s: %s" % (path, str(e)[:120]))
            return
    got_ids = [i["id"] for i in got]
    dup = len(got_ids) - len(set(got_ids))
    src = {i["id"]: i for i in items}
    mismatch = sum(1 for it in got if src.get(it["id"]) != it)
    if dup:
        bad("목록 청크 중복", str(dup))
    elif len(got) != len(items):
        bad("목록 청크 건수", "%s vs %s" % (len(got), len(items)))
    elif mismatch or (set(got_ids) ^ set(src)):
        bad("목록 청크 내용 불일치", str(mismatch))
    else:
        ok("목록 청크 %d개 = 원본 %d건 (필드 손실 없음)" % (len(chunks), len(items)))

    # 개별 물건 파일: 모든 물건에 대해 원본과 같아야 하고, 남는 파일이 없어야 한다
    item_dir = os.path.join(ROOT, "data", "item")
    names = set(os.listdir(item_dir)) if os.path.isdir(item_dir) else set()
    expect = set(build_web_data.safe_name(i["id"]) + ".json" for i in items)
    if names != expect:
        bad("물건 상세 파일 목록", "있어야 %d · 실제 %d · 차이 %d" % (len(expect), len(names), len(expect ^ names)))
    else:
        ok("물건 상세 파일 %d개 = 물건 수" % len(expect))
    bad_detail = []
    for it in items[:400]:
        try:
            if read_json("data/item/%s.json" % build_web_data.safe_name(it["id"])) != it:
                bad_detail.append(it["id"])
        except Exception:  # noqa: BLE001
            bad_detail.append(it["id"])
    if bad_detail:
        bad("물건 상세 내용", str(bad_detail[:5]))
    else:
        ok("물건 상세 파일 내용 = 원본(표본 400건)")

    # 크기 예산 — 첫 화면이 무거워지지 않도록
    def size(rel):
        return os.path.getsize(os.path.join(ROOT, rel))

    ix_size = size("data/index.json")
    if ix_size > 120 * 1024:
        bad("요약 인덱스 크기", "%s B (120KB 초과)" % format(ix_size, ","))
    else:
        ok("요약 인덱스 %s B (첫 화면용)" % format(ix_size, ","))
    big = [(p, size(p)) for p in chunks if size(p) > 1800 * 1024]
    if big:
        bad("목록 청크 크기", str(big))
    elif chunks:
        ok("목록 청크 최대 %s B" % format(max(size(p) for p in chunks), ","))
    biggest = max([os.path.getsize(os.path.join(item_dir, n)) for n in names] or [0])
    if biggest > 64 * 1024:
        bad("물건 상세 파일 크기", "%s B" % format(biggest, ","))
    else:
        ok("물건 상세 최대 %s B (상세 페이지는 1건만 받음)" % format(biggest, ","))

    # 앱이 물건 파일 이름을 같은 규칙으로 찾는지(core.js itemFileName)
    first_id = items[0]["id"]
    try:
        js = (
            "globalThis.window = globalThis;\n var module = { exports: {} };\n"
            + read("assets/core.js")
            + "\nvar C = module.exports;\nglobalThis.__OUT = C.itemFileName(" + _safe("id", first_id) + ");"
        )
        ctx = quickjs.Context()
        ctx.eval(js)
        js_name = ctx.eval("globalThis.__OUT")
        py_name = build_web_data.safe_name(first_id)
        if js_name != py_name:
            bad("itemFileName 규칙", "%s vs %s" % (js_name, py_name))
        else:
            ok("물건 파일 이름 규칙 일치(core.js = build 스크립트)")
        # 특수 문자 id 도 같은 이름이 되는지
        weird = ["A B/한글#1", "a%20b", "../../etc/passwd", "ONBID-x_y.z~1"]
        pairs = [(w, build_web_data.safe_name(w)) for w in weird]
        pairs_js = "[" + ",".join("[%s, C.itemFileName(%s)]" % (_safe("w", a), _safe("c", a)) for a, _ in pairs) + "]"
        ctx.eval("globalThis.__PAIRS = JSON.stringify((function(){var out=[];"
                 "var list=" + pairs_js + ";for(var i=0;i<list.length;i++){out.push([list[i][0],list[i][1]]);}return out;})());")
        bad_pairs = [(a, b, jsb) for (a, b), (_, jsb) in zip(pairs, json.loads(ctx.eval("globalThis.__PAIRS"))) if b != jsb]
        if bad_pairs:
            bad("itemFileName 특수문자", str(bad_pairs[:3]))
        else:
            ok("itemFileName 특수문자·경로문자 처리 일치")
    except Exception as e:  # noqa: BLE001
        bad("itemFileName 규칙", str(e)[:200])


def check_index_parity():
    """요약 인덱스(data/index.json)만으로 그린 값이 전체 목록으로 계산한 값과 같은지.

    core.js 의 statsFromIndex / calendarFromCounts 가 stats / calendar 와
    어긋나면 첫 화면 숫자가 틀어진다. 그래서 전 월·전 집계를 직접 비교한다.
    """
    index = read_json("data/index.json")
    raw = read_json("data/auctions.json")
    js = (
        "globalThis.window = globalThis; var module = { exports: {} };"
        + read("assets/core.js")
        + ";var C = module.exports; var D = " + json.dumps(raw, ensure_ascii=False)
        + ";var IX = " + json.dumps(index, ensure_ascii=False) + ";"
        + "var t = '2026-12-17';"
        + "var a = C.stats(D.items, t), b = C.statsFromIndex(IX, t);"
        + "function pick(s) { return { total:s.total, today:s.today, week:s.week, newCount:s.newCount,"
        + " failed:s.failed, onbid:s.onbid, court:s.court, avgRate:s.avgRate, avgDiscount:s.avgDiscount,"
        + " minPriceSum:s.minPriceSum,"
        + " bySido:s.bySido.map(function(r){return {key:r.key,count:r.count,avgRate:r.avgRate,minPriceSum:r.minPriceSum,nextDate:r.nextDate};}),"
        + " byCourt:s.byCourt.map(function(r){return {key:r.key,count:r.count,avgRate:r.avgRate,failed:r.failed,nextDate:r.nextDate,sum:r.sum};}),"
        + " byUsage:s.byUsage.map(function(r){return {key:r.key,count:r.count,avgRate:r.avgRate};}) }; }"
        + "globalThis.__A = JSON.stringify(pick(a));"
        + "globalThis.__B = JSON.stringify(pick(b));"
        + "var months = {}; D.items.forEach(function(i){ months[i.auctionDate.slice(0,7)] = 1; });"
        + "globalThis.__CAL = [];"
        + "Object.keys(months).forEach(function(k){ var p = k.split('-'); var y = +p[0], m = +p[1];"
        + " if (JSON.stringify(C.calendar(D.items,y,m)) !== JSON.stringify(C.calendarFromCounts(IX.byDate,y,m))) globalThis.__CAL.push(k); });"
        + "globalThis.__CAL = JSON.stringify(globalThis.__CAL);"
    )
    try:
        ctx = quickjs.Context()
        ctx.set_time_limit(30)
        ctx.eval(js)
        a = json.loads(ctx.eval("globalThis.__A"))
        b = json.loads(ctx.eval("globalThis.__B"))
        diff = [k for k in a if a[k] != b.get(k)]
        if diff:
            bad("요약 인덱스 = 전체 집계", ",".join(diff) + " 값이 다름")
        else:
            ok("요약 인덱스 = 전체 목록 집계 (통계 10항목·시도·법원·용도·오늘·7일)")
        cal_bad = json.loads(ctx.eval("globalThis.__CAL"))
        if cal_bad:
            bad("요약 인덱스 달력", ",".join(cal_bad) + " 월이 다름")
        else:
            ok("요약 인덱스 달력 = 전체 달력 (모든 월)")
    except Exception as e:  # noqa: BLE001
        bad("요약 인덱스 비교", str(e)[:300])


def check_initial_payload():
    """첫 화면이 받는 JS 크기 — 물건 데이터 4.8MB 가 다시 <script> 로 돌아오지 않게 한다."""
    data_pages = 0
    total_by_page = {}
    for page in PAGES:
        body = read(page)
        srcs = re.findall(r'<script[^>]+src="([^"]+)"', body)
        local = [s for s in srcs if not s.startswith(("http", "//"))]
        if any("auctions-data" in s for s in local):
            bad("초기 데이터 스크립트 " + page, "auctions-data.js 가 다시 들어옴")
            continue
        total = 0
        for s in local:
            path = urllib.parse.urlsplit(s).path.lstrip("/")
            if path and os.path.exists(os.path.join(ROOT, path)):
                total += os.path.getsize(os.path.join(ROOT, path))
        total_by_page[page] = total
        data_pages += 1
    if not total_by_page:
        bad("초기 스크립트 크기", "측정할 페이지 없음")
        return
    biggest = max(total_by_page.items(), key=lambda kv: kv[1])
    if biggest[1] > 260 * 1024:
        bad("초기 스크립트 크기", "%s %s B (260KB 초과)" % (biggest[0], format(biggest[1], ",")))
    else:
        ok("초기 스크립트 최대 %s B (%s) · 물건 데이터 스크립트 없음" % (format(biggest[1], ","), biggest[0]))
    if "assets/app.js" not in read("index.html"):
        bad("index.html app.js", "로더가 없음")
    # 목록 청크·개별 물건 파일 경로가 index.json 안내와 실제 파일이 맞는지
    index = read_json("data/index.json")
    chunks = (index.get("build") or {}).get("chunks") or []
    for path in chunks:
        if not os.path.exists(os.path.join(ROOT, path)):
            bad("청크 경로", path)
    ok("data/index.json 의 청크 경로 %d개 확인" % len(chunks))

    # 인덱스를 못 받았을 때 쓰는 config.js 기본 청크 목록이 실제와 같아야 한다
    cfg = read("config.js")
    m = re.search(r'chunks:\s*\[([^\]]*)\]', cfg)
    cfg_chunks = re.findall(r'"([^"]+)"', m.group(1)) if m else []
    if cfg_chunks != chunks:
        bad("config 기본 청크 목록", "%s vs %s" % (cfg_chunks, chunks))
    else:
        ok("config 기본 청크 목록 = index.build.chunks (%d개)" % len(cfg_chunks))


def check_site_files():
    # sitemap
    sm = read("sitemap.xml")
    locs = re.findall(r"<loc>([^<]+)</loc>", sm)
    if len(locs) < 8:
        bad("sitemap URL 수", str(len(locs)))
    else:
        ok(f"sitemap {len(locs)}개 URL")
    for loc in locs:
        path = urllib.parse.urlsplit(loc).path.lstrip("/") or "index.html"
        if path != "index.html" and not os.path.exists(os.path.join(ROOT, path)):
            bad("sitemap 대상 없음", loc)
    for page in PAGES:
        if page in ("item.html", "404.html"):
            continue
        if f"auction.wishwifi.com/{'' if page == 'index.html' else page}" not in sm:
            warn("sitemap 누락", page)

    # robots
    rb = read("robots.txt")
    if "Sitemap: https://auction.wishwifi.com/sitemap.xml" not in rb:
        bad("robots.txt sitemap")
    else:
        ok("robots.txt")

    # ads.txt
    ads = read("ads.txt")
    if "pub-8530756154544319" not in ads or "f08c47fec0942fa0" not in ads:
        bad("ads.txt", ads)
    else:
        ok("ads.txt")

    # manifest
    mf = json.loads(read("manifest.webmanifest"))
    for key in ("name", "short_name", "start_url", "display", "icons", "theme_color"):
        if key not in mf:
            bad("manifest 키", key)
    for icon in mf["icons"]:
        if not os.path.exists(os.path.join(ROOT, icon["src"])):
            bad("manifest 아이콘 없음", icon["src"])
    if mf.get("display") != "standalone":
        warn("manifest display", mf.get("display"))
    else:
        ok("manifest")

    # 애드센스 코드
    for page in ("index.html", "search.html", "apt.html", "item.html", "calculators.html"):
        body = read(page)
        if "ca-pub-8530756154544319" not in body:
            bad("애드센스 코드 " + page)
        if "adsbygoogle" not in body:
            bad("광고 슬롯 " + page)
    ok("애드센스 코드 확인")

    # 15건 상한이 UI·설정·스키마에 모두 있는지
    cfg = read("config.js")
    schema = read("supabase/schema.sql")
    if "maxDailyViews: 15" not in cfg:
        bad("config maxDailyViews", "15 미설정")
    else:
        ok("config maxDailyViews=15")
    if "between 0 and 15" not in schema or "least(cfg.max_daily_views" not in schema:
        bad("schema 15건 상한", "제약/최소값 표현 확인 필요")
    else:
        ok("schema 15건 상한")

    # 관리자 무제한 열람: 설정·스키마·안내 문서
    missing_admin = []
    if "adminEmails" not in cfg or "official.needpress@gmail.com" not in cfg:
        missing_admin.append("config.adminEmails")
    if "demoAdmin" not in cfg:
        missing_admin.append("config.admin.demoAdmin")
    if "add column if not exists role" not in schema and "role       text not null default 'user'" not in schema:
        missing_admin.append("schema profiles.role")
    if "if public.is_admin() then" not in schema:
        missing_admin.append("schema gate_status/view 관리자 분기")
    setup = read("SETUP.md")
    if "set role = 'admin'" not in setup:
        missing_admin.append("SETUP.md 관리자 지정 SQL")
    if missing_admin:
        bad("관리자 무제한 설정", ",".join(missing_admin))
    else:
        ok("관리자 무제한 열람 설정(config·schema·SETUP)")

    # 금지 도구(브라우저 자동화) 흔적 없음 — 정적 사이트여야 함
    if os.path.exists(os.path.join(ROOT, "package.json")):
        warn("package.json", "빌드 단계 없는 정적 사이트여야 함")


def check_search_filters():
    """상세 조건 검색 UI·예시 문구 제거 확인"""
    html = read("search.html")
    need_ids = ["adv-panel", "adv-badge", "filter-summary", "cond-hint",
                "f-appraisal-min", "f-appraisal-max", "f-minprice-min", "f-minprice-max",
                "f-land-min", "f-land-max", "f-building-min", "f-building-max",
                "f-failed-min", "f-failed-max", "f-date-from", "f-date-to",
                "f-asset", "f-disposal", "f-include-unknown", "filter-note"]
    conds = ["mortgage", "tenant", "lien", "superficies", "grave", "share", "resale", "illegal", "farmland"]
    need_ids += ["f-cond-" + c for c in conds]
    missing = [i for i in need_ids if f'id="{i}"' not in html]
    if missing:
        bad("상세 조건 필터 입력", ",".join(missing))
    else:
        ok(f"상세 조건 필터 입력 {len(need_ids)}개 존재")

    for label in ("감정가", "최저가", "토지(대지)", "건물", "유찰 횟수", "입찰·매각기일",
                  "자산구분", "처분방식", "권리 · 특수조건", "근저당", "유치권", "법정지상권",
                  "분묘기지권", "지분매각", "재매각", "위반건축물", "농지취득자격증명",
                  "권리정보 미확인 물건 포함"):
        if label not in html:
            bad("상세 조건 항목 누락", label)
    ok("상세 조건 항목(금액·면적·유찰·기일·자산·권리) 확인")

    # 예시·더미 관련 문구·스크립트가 남아 있지 않아야 한다
    banned = ["예시 물건이 보인다면", "사이트 동작 확인용 예시", "예시 데이터"]
    leaks = []
    for page in PAGES:
        body = read(page)
        for b in banned:
            if b in body:
                leaks.append(f"{page}:{b}")
    for rel in ("assets/app.js", "assets/core.js", "config.js"):
        body = read(rel)
        for b in banned:
            if b in body:
                leaks.append(f"{rel}:{b}")
    if leaks:
        bad("예시 문구 잔존", ", ".join(leaks[:5]))
    else:
        ok("예시·더미 문구 0건(HTML·JS)")
    if os.path.exists(os.path.join(ROOT, "scripts", "make_sample_data.py")):
        bad("예시 데이터 생성기", "scripts/make_sample_data.py 가 남아 있음")
    else:
        ok("예시 데이터 생성기 삭제됨")
    if "sampleBanner" in read("assets/app.js"):
        bad("예시 배너 경로", "app.js 에 sampleBanner 가 남아 있음")
    else:
        ok("예시 배너 렌더 경로 없음")


# ---------------------------------------------------------------- 🏢 아파트 저위험·고수익 추천
APT_RISK_KEYWORDS = ["지분", "공유지분", "법정지상권", "유치권", "선순위", "대항력", "임차인"]


def _apt_text(it):
    r = it.get("rights") or {}
    parts = [it.get("address") or ""]
    for k in ("baseRight", "summary"):
        if r.get(k):
            parts.append(str(r[k]))
    for k in ("accepted", "tenants", "registry"):
        for x in (r.get(k) or []):
            parts.append(x if isinstance(x, str) else json.dumps(x, ensure_ascii=False, separators=(",", ":")))
    for p in (r.get("points") or []):
        parts.append(str(p))
    for t in (it.get("tags") or []):
        parts.append(str(t))
    return " ".join(parts)


def _apt_flags(it):
    text = _apt_text(it)
    return [k for k in APT_RISK_KEYWORDS if k in text]


def _round1(x):
    import math
    return math.floor(x * 10 + 0.5) / 10 if x >= 0 else -math.floor(-x * 10 + 0.5) / 10


def _apt_score_py(it):
    discount = _round1(100 - float(it.get("minRate") or 0))
    dp = _round1(max(0.0, min(60.0, discount * 60 / 90)))
    rp = 0 if _apt_flags(it) else 20
    fp = max(0, min(10, int(it.get("failedCount") or 0))) * 2
    return {"discount": discount, "discountPts": dp, "riskPts": rp, "failedPts": fp, "total": _round1(dp + rp + fp)}


def check_apartment_recommendations():
    """🏢 아파트 저위험·고수익 추천 — 위험 키워드 제외·점수 산정·필터·시세차익 계산·UI·안내문."""
    import build_web_data
    raw = json.loads(read("data/auctions.json"))
    items = [it for it in raw["items"] if not build_web_data.is_sample(it)]
    apts = [it for it in items if str(it.get("usage") or "") == "아파트"]
    flagged = [it for it in apts if _apt_flags(it)]
    eligible = [it for it in apts if not _apt_flags(it)]
    capital = [it for it in eligible if (it.get("region") or {}).get("sido") in ("서울", "경기", "인천")]
    ordered = sorted(eligible, key=lambda i: (-_apt_score_py(i)["total"], -_apt_score_py(i)["discount"], i["minPrice"]))
    top = ordered[0] if ordered else {"id": "", "minRate": 0, "failedCount": 0}
    top_score = _apt_score_py(top)["total"] if ordered else 0
    max_disc = max([_apt_score_py(i)["discount"] for i in eligible] or [0])

    if apts:
        ok("아파트 추천 데이터: 아파트 %d건 (전체 %d건 중)" % (len(apts), len(items)))
    else:
        bad("아파트 추천 데이터", "아파트 물건이 0건")
    if flagged and all("공유지분" in (it.get("address") or "") for it in flagged):
        ok("아파트 추천 데이터: 위험 키워드 물건 %d건은 공유지분 주소" % len(flagged))
    else:
        bad("아파트 추천 데이터", "위험 키워드 물건 판별이 예상과 다름")

    # 핵심 로직은 실제 core.js 를 quickjs 로 돌려 수집 데이터 전체로 검증한다
    js = (
        "var module = { exports: {} };\n" + read("assets/core.js") + "\nvar C = module.exports;\n"
        + "var APTS = " + json.dumps(apts, ensure_ascii=False) + ";\n"
        + "var __r = {};\n"
        + "function t(n, c, e) { __r[n] = c ? 'ok' : ('FAIL ' + (e === undefined ? '' : e)); }\n"
    )
    tests = r"""
function mk(o) {
  var x = { id: 'syn-1', usage: '아파트', address: '서울시 강남구 역삼동 1 아파트', minRate: 40, failedCount: 3,
    appraisal: 1000000000, minPrice: 400000000, deposit: 40000000, auctionDate: '2026-12-28', caseNo: '2026-1000-1',
    creditor: '테스트채권자', region: { sido: '서울', sigungu: '강남구', dong: '역삼동' }, area: { land: 30, building: 84 },
    rights: { baseRight: '온비드 공고문·등기부등본 확인 필요', summary: '온비드 목록 API는 권리정보 없음', accepted: [], tenants: [], registry: [], points: [] },
    tags: ['아파트', '온비드'] };
  for (var k in o) { if (o.hasOwnProperty(k)) x[k] = o[k]; }
  return x;
}

/* 1) 위험 키워드 제외 */
var flagged = APTS.filter(function (it) { return C.aptRiskFlags(it).length > 0; });
t('아파트: 주의 키워드 물건 __NFLAG__건 검출', flagged.length === __NFLAG__, flagged.length);
t('아파트: 검출 물건은 공유지분 주소', flagged.length > 0 && flagged.every(function (it) { return it.address.indexOf('공유지분') >= 0; }));
var rec = C.aptRecommend(APTS, {});
t('아파트: 통계(전체/제외/대상)', rec.stats.total === __NAPT__ && rec.stats.excludedRisk === __NFLAG__ && rec.stats.eligible === __NELI__, JSON.stringify(rec.stats));
t('아파트: 추천 목록에서 위험 키워드 제외', rec.list.length === __NELI__ && rec.list.every(function (it) { return C.aptRiskFlags(it).length === 0; }), rec.list.length);
t('아파트: 제외 목록에 위험 키워드 물건', rec.excluded.length === __NFLAG__ && rec.excluded.every(function (it) { return C.aptRiskFlags(it).length > 0; }));
t('아파트: 제외 물건은 추천 목록에 없음', rec.excluded.every(function (ex) { return !rec.list.some(function (it) { return it.id === ex.id; }); }));
t('아파트: 추천 최고점 물건 일치', rec.list[0].id === '__TOPID__', rec.list[0].id);
t('아파트: 추천 최고점 __TOPSCORE__점', C.aptScore(rec.list[0]) === __TOPSCORE__, C.aptScore(rec.list[0]));

/* 2) 점수 산정 공식 (할인 60 + 저위험 20 + 유찰 20 = 100) */
var sp = C.aptScoreParts(mk({ minRate: 40, failedCount: 3 }));
t('점수: 할인율 60% → 40 + 저위험 20 + 유찰 6 = 66', sp.discount === 60 && sp.discountPts === 40 && sp.riskPts === 20 && sp.failedPts === 6 && sp.total === 66, JSON.stringify(sp));
t('점수: 할인율 90%는 60점 만점 · 80%는 53.3점', C.aptScoreParts(mk({ minRate: 10 })).discountPts === 60 && C.aptScoreParts(mk({ minRate: 20 })).discountPts === 53.3, C.aptScoreParts(mk({ minRate: 20 })).discountPts);
var over = C.aptScoreParts(mk({ minRate: 120, failedCount: 15 }));
t('점수: 최저가율 100% 초과는 할인 0점', over.discount === -20 && over.discountPts === 0, JSON.stringify(over));
t('점수: 유찰 10회 이상은 20점 만점', over.failedPts === 20 && C.aptScoreParts(mk({ failedCount: 9 })).failedPts === 18 && C.aptScoreParts(mk({ failedCount: 0 })).failedPts === 0);
var risk = C.aptScoreParts(mk({ address: '서울시 강남구 역삼동 1 (공유지분 1/2) 아파트' }));
t('점수: 주의 키워드 있으면 저위험 0점', risk.riskPts === 0 && risk.flags.indexOf('지분') >= 0 && risk.total === 46, JSON.stringify(risk));
var rtext = C.aptScoreParts(mk({ rights: { summary: '임차인 대항력 있는 물건', accepted: [], tenants: [], registry: [], points: ['유치권 주의'] } }));
t('점수: 권리 요약·체크포인트 텍스트 키워드도 검출', rtext.riskPts === 0 && rtext.flags.indexOf('임차인') >= 0 && rtext.flags.indexOf('대항력') >= 0 && rtext.flags.indexOf('유치권') >= 0, JSON.stringify(rtext.flags));
t('점수: 합계는 0~100 범위', rec.list.every(function (it) { var s = C.aptScore(it); return s >= 0 && s <= 100; }));

/* 3) 필터·정렬 */
var byScore = rec.list;
t('아파트: 기본 정렬 = 추천 점수 내림차순', byScore.every(function (it, i) { return i === 0 || C.aptScore(byScore[i - 1]) >= C.aptScore(it); }));
var disc = C.aptRecommend(APTS, { sort: 'discount' }).list;
t('아파트: 할인율 높은 순 정렬', disc.length === __NELI__ && disc.every(function (it, i) { return i === 0 || C.aptDiscount(disc[i - 1]) >= C.aptDiscount(it); }));
t('아파트: 할인율 정렬 첫 물건 = 최대 할인율', C.aptDiscount(disc[0]) === __MAXDISC__, C.aptDiscount(disc[0]));
var cheap = C.aptRecommend(APTS, { sort: 'minPrice' }).list;
t('아파트: 최저가 낮은 순 정렬', cheap.length === __NELI__ && cheap.every(function (it, i) { return i === 0 || cheap[i - 1].minPrice <= it.minPrice; }));
var capOnly = C.aptRecommend(APTS, { capitalOnly: true }).list;
t('아파트: 수도권만 필터(서울·경기·인천)', capOnly.length === __NCAP__ && capOnly.every(function (it) { return ['서울', '경기', '인천'].indexOf(it.region.sido) >= 0; }), capOnly.length);
t('아파트: 수도권만 + 점수순 유지', capOnly.every(function (it, i) { return i === 0 || C.aptScore(capOnly[i - 1]) >= C.aptScore(it); }));
var withRisk = C.aptRecommend(APTS, { includeRisk: true });
t('아파트: 위험 키워드 포함 옵션은 전체 반환', withRisk.list.length === __NAPT__ && withRisk.excluded.length === 0, withRisk.list.length);
t('아파트: 0건/빈 목록 안전', C.aptRecommend([], {}).list.length === 0 && C.aptRecommend(null, {}).stats.total === 0);

/* 4) 네이버 시세 입력 → 시세차익·수익률·안전마진 */
var c = C.aptMarketCalc({ minPrice: 316000000 }, 400000000);
t('시세차익: 취득세 4.6% = 14,536,000원', c.transferTax === 14536000, c.transferTax);
t('시세차익: 법무·기타 0.35% = 1,106,000원', c.legalFee === 1106000, c.legalFee);
t('시세차익: 총투자원가 = 331,642,000원', c.totalCost === 331642000, c.totalCost);
t('시세차익: 예상 시세차익 = 68,358,000원', c.profit === 68358000 && c.grossProfit === 84000000, c.profit);
t('시세차익: 수익률 = 20.6%', c.profitRate === 20.6, c.profitRate);
t('시세차익: 안전마진 = 17.1%', c.safetyMargin === 17.1, c.safetyMargin);
t('시세차익: 시세 대비 최저가 할인 = 21%', c.discountVsMarket === 21, c.discountVsMarket);
t('시세차익: 만원 입력 40000 → 4억', C.aptMarketCalc({ minPrice: 316000000 }, 40000 * 10000).marketPrice === 400000000);
t('시세차익: 시세 0이면 미계산', C.aptMarketCalc({ minPrice: 316000000 }, 0).ok === false && C.aptMarketCalc({ minPrice: 316000000 }, '').ok === false);
var neg = C.aptMarketCalc({ minPrice: 316000000 }, 300000000);
t('시세차익: 시세가 최저가보다 낮으면 음수', neg.ok && neg.profit < 0 && neg.profitRate < 0 && neg.safetyMargin < 0, JSON.stringify(neg));

/* 5) 네이버·국토부 링크와 카드 렌더 */
var sample = byScore[0];
var nurl = C.naverPriceUrl(sample);
t('네이버 부동산 시세 링크', nurl.indexOf('https://search.naver.com/search.naver?where=realestate&query=') === 0 && nurl.indexOf('%') > 0, nurl);
t('국토부 실거래가 링크', C.molitPriceUrl().indexOf('https://rt.molit.go.kr/') === 0);
var htmlCard = C.renderAptCard(sample, { today: '2026-12-19' });
t('카드: 권리 미확인 배지', htmlCard.indexOf('권리 미확인') >= 0);
t('카드: 온비드 원문·등기부 권리 직접 확인 필수 안내', htmlCard.indexOf('온비드 원문·등기부 권리 직접 확인 필수') >= 0);
t('카드: 네이버 부동산 시세 검색 링크', htmlCard.indexOf('네이버 부동산 시세 검색') >= 0 && htmlCard.indexOf('search.naver.com/search.naver') >= 0);
t('카드: 인라인 시세 계산기 입력·버튼', htmlCard.indexOf('apt-market-' + sample.id) >= 0 && htmlCard.indexOf('data-apt-calc="' + sample.id + '"') >= 0 && htmlCard.indexOf('네이버 시세 입력') >= 0);
t('카드: 점수 산정 내역 공개', htmlCard.indexOf('① 할인 점수') >= 0 && htmlCard.indexOf('② 저위험 점수') >= 0 && htmlCard.indexOf('③ 유찰 메리트') >= 0 && htmlCard.indexOf('추천 점수 합계') >= 0);
t('카드: 물건 상세 링크', htmlCard.indexOf('item.html?id=' + encodeURIComponent(sample.id)) >= 0);
var xss = C.renderAptCard(mk({ id: 'x"><script>alert(1)</script>', address: '<b>주소</b><script>x</script>' }), { today: '2026-12-19' });
t('카드: HTML 이스케이프', xss.indexOf('<script>') === -1 && xss.indexOf('&lt;script&gt;') >= 0);
var calcHtml = C.renderAptCalcResult(sample, 40000 * 10000);
t('계산 결과 렌더: 시세차익·수익률·안전마진', calcHtml.indexOf('예상 시세차익') >= 0 && calcHtml.indexOf('수익률') >= 0 && calcHtml.indexOf('안전마진') >= 0);
t('계산 결과 렌더: 빈 입력 안내', C.renderAptCalcResult(sample, 0).indexOf('네이버 부동산에서 시세를 확인한 뒤') >= 0);
var statsHtml = C.renderAptStats(rec.stats);
t('통계 렌더', statsHtml.indexOf('__NAPT__') >= 0 && statsHtml.indexOf('추천 대상') >= 0 && statsHtml.indexOf('주의 키워드 제외') >= 0);
t('목록 렌더', C.renderAptCards(rec.list).indexOf('apt-card') >= 0 && C.renderAptCards([]).indexOf('empty') >= 0);
t('아파트 판별: 아파트만', C.isApartment(mk({})) === true && C.isApartment(mk({ usage: '오피스텔' })) === false && C.isApartment(null) === false);
t('단지명 추출: 아파트·단지 포함', C.aptComplexName(mk({ address: '경기도 시흥시 신천동 955 엠에스스타리움아파트2단지 제201동 604호 아파트' })) === '엠에스스타리움아파트2단지' && C.aptComplexName(mk({ address: '경기도 의정부시 호원동 347-5, 604호 아파트' })) === '', C.aptComplexName(mk({ address: '경기도 시흥시 신천동 955 엠에스스타리움아파트2단지 제201동 604호 아파트' })));
t('네이버 검색어: 지역·동·단지명 포함', C.aptPriceQuery(mk({ address: '경기도 시흥시 신천동 955 엠에스스타리움아파트2단지 제201동 604호 아파트', region: { sido: '경기', sigungu: '시흥시', dong: '신천동' } })) === '경기 시흥시 신천동 엠에스스타리움아파트2단지 아파트 시세', C.aptPriceQuery(mk({ address: '경기도 시흥시 신천동 955 엠에스스타리움아파트2단지 제201동 604호 아파트', region: { sido: '경기', sigungu: '시흥시', dong: '신천동' } })));
t('네이버 검색어: 전남광주통합특별시 주소 보완', C.aptPriceQuery(mk({ address: '전남광주통합특별시 순천시 해룡면 상삼리 691 청솔아파트 103동 901호', region: { sido: '', sigungu: '전남광주통합특별시', dong: '해룡면' } })).indexOf('광주 전남 순천시 해룡면 청솔아파트') === 0);
"""
    filled = (tests.replace("__NAPT__", str(len(apts))).replace("__NFLAG__", str(len(flagged)))
              .replace("__NELI__", str(len(eligible))).replace("__NCAP__", str(len(capital)))
              .replace("__TOPID__", str(top.get("id", ""))).replace("__TOPSCORE__", str(top_score))
              .replace("__MAXDISC__", str(max_disc)))
    try:
        out = run_js(js + filled + "\nJSON.stringify(__r)")
    except Exception as e:  # noqa: BLE001
        bad("아파트 추천 로직 실행", str(e)[:500])
        return
    res = json.loads(out) if isinstance(out, (str, bytes)) else dict(out)
    for k, v in res.items():
        if v == "ok":
            ok("아파트 로직: " + k)
        else:
            bad("아파트 로직: " + k, str(v))

    # --- 페이지 UI·안내문 정적 점검 ---
    apt_html = read("apt.html")
    must = ['data-page="apt"', 'id="apt-list"', 'id="apt-stats"', 'id="apt-count"',
            'id="apt-sort"', 'id="apt-capital"', 'id="apt-summary"',
            "🏢 아파트 추천", "추천 점수 높은 순", "할인율 높은 순", "최저가 낮은 순", "수도권만",
            "온비드 원문·등기부 권리 직접 확인 필수", "권리 미확인", "등기부 권리정보가 없습니다",
            "네이버 부동산 시세 검색", "국토부 실거래가", "추천 점수는 이렇게 매깁니다",
            "① 할인 점수", "② 저위험 점수", "③ 유찰 메리트", "외부 사이트를 무단으로 긁어오지 않습니다"]
    missing = [m for m in must if m not in apt_html]
    if missing:
        bad("아파트 추천 페이지(apt.html)", ", ".join(missing)[:200])
    else:
        ok("아파트 추천 페이지(apt.html): 필터·점수 기준·정직 안내·네이버 링크")
    if "샘플" in apt_html or "이안모란센트럴파크" in apt_html:
        bad("아파트 추천 페이지: 더미·하드코딩 물건", "가짜/하드코딩 물건 흔적")
    else:
        ok("아파트 추천 페이지: 하드코딩·더미 물건 없음(실데이터 렌더)")

    nav_missing = [p for p in PAGES if 'href="apt.html"' not in read(p) or "🏢 아파트 추천" not in read(p)]
    if nav_missing:
        bad("아파트 추천 내비게이션", ",".join(nav_missing))
    else:
        ok("아파트 추천 내비게이션: 모든 페이지 상단에 '🏢 아파트 추천'")
    idx = read("index.html")
    if 'id="home-apt"' in idx and 'href="apt.html"' in idx:
        ok("홈(index.html): 아파트 저위험·고수익 추천 섹션")
    else:
        bad("홈 아파트 추천 섹션", "home-apt 또는 apt.html 링크 누락")

    app_js = read("assets/app.js")
    core_js = read("assets/core.js")
    hooks = ["function initApartments", "page === \"apt\"", "C.aptRecommend", "C.renderAptCalcResult",
             "C.renderAptCards", "apt-sort", "apt-capital", "home-apt", "data-apt-more"]
    no_hooks = [h for h in hooks if h not in app_js]
    if no_hooks:
        bad("아파트 추천 app.js 연결", ", ".join(no_hooks))
    else:
        ok("아파트 추천 app.js 연결(페이지 초기화·필터·인라인 계산기·홈 섹션)")
    if "land.naver.com" in app_js + core_js or "fetch(" in core_js:
        bad("아파트 시세: 외부 스크래핑 없음", "외부 시세 API 직접 호출 흔적")
    else:
        ok("아파트 시세: 스크래핑 없이 네이버 검색 링크 + 인라인 계산기")

    css = read("assets/style.css")
    m980_block = _media_block(css, "max-width: 980px")
    css_ok = (".apt-card" in css and ".apt-grid" in css and ".apt-calc" in css
              and re.search(r'\.apt-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)', m980_block) is not None)
    if css_ok:
        ok("아파트 추천 CSS: 카드·그리드·인라인 계산기 + 980px 이하 1열")
    else:
        bad("아파트 추천 CSS", ".apt-card/.apt-grid/.apt-calc 또는 980px 1열 규칙 누락")


def main():
    print("▶ 로컬 정적 서버 기동")
    httpd = serve()
    try:
        print("▶ HTML / 경로 검사")
        check_html()
        print("▶ JS 문법 검사")
        check_js_syntax()
        print("▶ core.js 로직 테스트")
        check_core_logic()
        print("▶ gate.js 한도 테스트")
        check_gate()
        print("▶ 반응형 구조 점검")
        check_responsive()
        print("▶ 모바일 캘린더·Netlify 배지 점검")
        check_mobile_calendar_and_netlify_badge()
        print("▶ 상세 조건 검색·예시 문구 점검")
        check_search_filters()
        print("▶ 🏢 아파트 저위험·고수익 추천")
        check_apartment_recommendations()
        print("▶ 페이지 초기화 시뮬레이션")
        check_page_init()
        check_css_coverage()
        print("▶ SQL 문법")
        check_sql()
        print("▶ 데이터 정합성")
        check_data()
        print("▶ 요약 인덱스 정합성")
        check_index_parity()
        print("▶ 초기 로딩 크기")
        check_initial_payload()
        print("▶ 사이트 구성 파일")
        check_site_files()
    finally:
        httpd.shutdown()

    print("\n" + "=" * 60)
    print(f"통과 {len(PASS)} · 실패 {len(FAIL)} · 경고 {len(WARN)}")
    if WARN:
        print("\n[경고]")
        for n, d in WARN:
            print(f"  · {n} {d}")
    if FAIL:
        print("\n[실패]")
        for n, d in FAIL:
            print(f"  ✗ {n} {d}")
        print("=" * 60)
        return 1
    print("모든 검사 통과 ✅")
    print("=" * 60)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
