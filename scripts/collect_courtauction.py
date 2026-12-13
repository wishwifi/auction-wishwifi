#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
scripts/collect_courtauction.py — 법원경매정보 저부하 수집기
====================================================================
중요
  · 법원경매정보(courtauction.go.kr)는 공식 오픈API가 없고, 대량 수집을 허용하지 않습니다.
  · 이 스크립트는 **2~3초 간격**으로 소량만 요청하고, robots.txt 의 Crawl-delay 를 지킵니다.
  · 로그인·캡차를 우회하지 않습니다. 막히면 멈추고 사람이 확인하도록 설계했습니다.
  · 개인정보 보호를 위해 소유자·임차인 이름은 저장 전에 비식별화(김○○)합니다.

두 가지 사용법
  1) 목록 페이지 파싱 (기본)
       export COURT_LIST_URL="https://www.courtauction.go.kr/...검색결과URL..."
       python3 scripts/collect_courtauction.py --max-pages 2
     · 페이지 구조가 바뀌면 0건이 나올 수 있습니다. 그때는 --input 을 쓰세요.

  2) 직접 만든 목록 가져오기 (권장)
       python3 scripts/collect_courtauction.py --input my_cases.json
     · 형식: [{"court":"서울중앙지방법원","caseNo":"2025타경12345","address":"...",
                "appraisal":"1420000000","minPrice":"994000000","failedCount":1,
                "auctionDate":"2026-12-18","usage":"아파트","owner":"김철수"}]
     · CSV(헤더 포함)도 됩니다.

실행 옵션
  --max-pages N   최대 페이지 수(기본 1)
  --delay SEC     요청 간격(기본 2.5초, 최소 2.0)
  --dry-run       저장하지 않고 미리보기
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

UA = "auction-wishwifi-collector/1.0 (+https://auction.wishwifi.com)"
TIMEOUT = 25

CASE_RE = re.compile(r"\d{4}\s*타경\s*\d+")
MONEY_RE = re.compile(r"([\d,]{6,})\s*원?")
DATE_RE = re.compile(r"(20\d{2})[.\-/년]\s*(\d{1,2})[.\-/월]\s*(\d{1,2})")


def fetch(url: str, delay: float) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9"})
    time.sleep(delay)
    with urllib.request.urlopen(req, timeout=TIMEOUT) as res:
        charset = res.headers.get_content_charset() or "utf-8"
        return res.read().decode(charset, "replace")


def check_robots(base: str, delay: float) -> float:
    """robots.txt 의 Crawl-delay 를 읽어 요청 간격을 보수적으로 조정."""
    try:
        txt = fetch(urllib.parse.urljoin(base, "/robots.txt"), delay)
    except Exception:  # noqa: BLE001
        return delay
    if re.search(r"^Disallow:\s*/\s*$", txt, re.M):
        raise SystemExit("robots.txt 가 전체 수집을 금지하고 있습니다. 수집을 중단합니다.")
    m = re.search(r"Crawl-delay:\s*([\d.]+)", txt, re.I)
    if m:
        cd = float(m.group(1))
        if cd > delay:
            common.log(f"robots.txt Crawl-delay {cd}s 적용")
            return cd
    return delay


def clean(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", text or "")).strip()


def parse_listing(html: str, court_hint: str = "") -> list[dict]:
    """목록 HTML 에서 사건번호 기준으로 행을 잘라 최소 필드를 뽑는다.
    사이트 개편으로 구조가 바뀌면 0건이 반환될 수 있다(이때 --input 사용)."""
    rows: list[dict] = []
    # 사건번호 앞뒤 1,500자 창을 한 행으로 간주
    for m in CASE_RE.finditer(html):
        start = max(0, m.start() - 600)
        end = min(len(html), m.end() + 900)
        chunk = html[start:end]
        text = clean(chunk)
        case_no = re.sub(r"\s+", "", m.group(0))
        money = [common.to_int(x) for x in MONEY_RE.findall(text)]
        money = [x for x in money if x >= 1_000_000]
        dates = ["-".join([g[0], g[1].zfill(2), g[2].zfill(2)]) for g in DATE_RE.findall(text)]
        court = court_hint
        cm = re.search(r"([가-힣]{2,10}(?:지방법원|지원|법원))", text)
        if cm:
            court = cm.group(1)
        if not money or not dates:
            continue
        appraisal = max(money)
        cheaper = [x for x in money if x < appraisal]
        min_price = max(cheaper) if cheaper else appraisal
        rows.append({
            "court": court or "법원 미상",
            "caseNo": case_no,
            "address": text[:180],
            "appraisal": appraisal,
            "minPrice": min_price,
            "auctionDate": dates[-1],
            "usage": common.guess_usage(text),
        })
    # 중복 제거
    seen, out = set(), []
    for r in rows:
        if r["caseNo"] in seen:
            continue
        seen.add(r["caseNo"])
        out.append(r)
    return out


def load_input(path: str) -> list[dict]:
    if path.lower().endswith(".csv"):
        with open(path, encoding="utf-8-sig") as f:
            return list(csv.DictReader(f))
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    return data.get("items", []) if isinstance(data, dict) else data


def map_item(raw: dict) -> dict | None:
    case_no = re.sub(r"\s+", "", str(raw.get("caseNo") or raw.get("사건번호") or ""))
    if not case_no:
        return None
    appraisal = common.to_int(raw.get("appraisal") or raw.get("감정가"))
    min_price = common.to_int(raw.get("minPrice") or raw.get("최저가"))
    failed = common.to_int(raw.get("failedCount") or raw.get("유찰"))
    if not appraisal:
        return None
    if not min_price:
        min_price, _ = common.lowest_price(appraisal, failed)
    auction_date = common.normalize_date(raw.get("auctionDate") or raw.get("매각기일"))
    if not auction_date:
        return None

    address = common.strip_personal(str(raw.get("address") or raw.get("주소") or ""))
    usage = str(raw.get("usage") or "") or common.guess_usage(address)
    court = str(raw.get("court") or raw.get("법원") or "법원 미상")
    owner = common.mask_name(str(raw.get("owner") or ""))

    return {
        "id": case_no,
        "kind": "court",
        "court": court,
        "caseNo": case_no,
        "filedAt": auction_date,
        "address": address,
        "region": common.split_address(address),
        "usage": usage,
        "area": {"land": common.to_float(raw.get("land")), "building": common.to_float(raw.get("building"))},
        "appraisal": appraisal,
        "minPrice": min_price,
        "minRate": round(min_price / appraisal * 100, 1),
        "failedCount": failed,
        "status": "유찰" if failed else "신건",
        "auctionDate": auction_date,
        "auctionTime": str(raw.get("auctionTime") or "10:00"),
        "courtRoom": str(raw.get("courtRoom") or "-"),
        "deposit": int(round(min_price * 0.1, -4)),
        "owner": owner or "비식별",
        "creditor": common.mask_name(str(raw.get("creditor") or "")) or "확인 필요",
        "rights": {
            "baseRight": str(raw.get("baseRight") or "매각물건명세서 확인 필요"),
            "malsoDate": common.normalize_date(raw.get("malsoDate"), auction_date),
            "summary": (
                f"{court} {case_no} 사건입니다. 자동 수집 단계에서는 등기 권리관계를 모두 담지 못하므로, "
                f"매각물건명세서·현황조사서·등기부등본으로 인수되는 권리를 직접 확인해야 합니다."
            ),
            "accepted": [],
            "tenants": [],
            "registry": [],
            "points": [
                "매각물건명세서에서 '인수되는 권리' 확인",
                "전입세대열람원으로 숨은 임차인 확인",
                "관리비 체납 여부 확인",
                "현장 방문으로 점유 상태 확인",
            ],
        },
        "market": {"comps": [], "note": "주변 실거래가는 국토교통부 실거래가 공개시스템에서 확인하세요."},
        "rent": {"monthly": 0, "vacancy": 0},
        "tags": [usage, "법원경매"],
        "views": 0,
        "sourceLabel": "법원경매정보",
        "sourceUrl": "https://www.courtauction.go.kr/",
        "updatedAt": common.today_kst(),
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="법원경매정보 저부하 수집기")
    ap.add_argument("--input", help="직접 준비한 JSON/CSV 목록 파일")
    ap.add_argument("--url", default=os.environ.get("COURT_LIST_URL", ""), help="목록 페이지 URL(또는 COURT_LIST_URL)")
    ap.add_argument("--max-pages", type=int, default=1, help="최대 페이지 수(기본 1)")
    ap.add_argument("--delay", type=float, default=2.5, help="요청 간격 초(최소 2.0)")
    ap.add_argument("--court", default="", help="법원명 힌트(예: 서울중앙지방법원)")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    delay = max(2.0, args.delay)
    raws: list[dict] = []

    if args.input:
        raws = load_input(args.input)
        common.log(f"입력 파일에서 {len(raws):,}건 읽음")
    elif args.url:
        delay = check_robots(args.url, delay)
        for page in range(1, args.max_pages + 1):
            url = args.url
            if page > 1:
                sep = "&" if "?" in url else "?"
                url = f"{url}{sep}page={page}"
            try:
                html = fetch(url, delay)
            except Exception as e:  # noqa: BLE001
                common.log(f"요청 실패(page {page}): {e} — 중단합니다.")
                break
            rows = parse_listing(html, args.court)
            common.log(f"page {page}: {len(rows)}건 파싱")
            if not rows:
                common.log("파싱 0건. 사이트 구조가 바뀌었을 수 있습니다. --input 으로 목록을 준비하세요.")
                common.log("응답 앞부분: " + clean(html[:400]))
                break
            raws.extend(rows)
    else:
        raise SystemExit(
            "--url 또는 --input 이 필요합니다.\n"
            "  예) python3 scripts/collect_courtauction.py --input cases.json\n"
            "  법원경매정보는 공식 API가 없어, 검색결과 URL을 직접 지정하거나 목록을 준비해야 합니다."
        )

    items = {}
    for raw in raws:
        it = map_item(raw)
        if it:
            items[it["id"]] = it
    common.log(f"변환 완료: {len(items):,}건")

    if args.dry_run:
        print(json.dumps(list(items.values())[:2], ensure_ascii=False, indent=1))
        return 0
    if not items:
        common.log("저장할 물건이 없습니다. 파일은 변경하지 않았습니다.")
        return 1

    data = common.load_data()
    merged = common.merge_items(data, list(items.values()), "court")
    common.save_data({"meta": merged["meta"], "items": merged["items"]})
    common.log(f"저장 완료: 신규 {merged['added']:,}건 / 전체 {merged['total']:,}건")

    try:
        import build_web_data
        build_web_data.main()
    except Exception as e:  # noqa: BLE001
        common.log(f"assets/auctions-data.js 갱신 실패(무시): {e}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
