#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
scripts/collect_onbid.py — 온비드(한국자산관리공사) 부동산 공매 수집기
====================================================================
공공데이터포털 오픈API
  · 서비스: 한국자산관리공사_온비드 부동산 물건목록 조회서비스
  · Base   : https://apis.data.go.kr/B010003/OnbidRlstListSrvc2
  · 오퍼레이션: getRlstCltrList2   ← 접미사 2 필수 (가이드 본문의 getRlstCltrList 는 400)
  · 필수 파라미터: prptDivCd(재산유형), pvctTrgtYn(수의계약 가능여부 Y/N)

준비
  1) data.go.kr 에서 위 API 활용신청 (자동승인, 개발계정 1,000회/일)
  2) export DATA_GO_KR_API_KEY="발급받은 인증키"
     (Encoding/Decoding 어느 쪽이든 스크립트가 알아서 처리합니다)

실행
  python3 scripts/collect_onbid.py                # 전체 수집 후 data/auctions.json 병합
  python3 scripts/collect_onbid.py --sido 서울     # 특정 시도만
  python3 scripts/collect_onbid.py --dry-run      # 저장 없이 결과만 확인
  python3 scripts/collect_onbid.py --probe        # 응답 필드/건수만 확인
  python3 scripts/collect_onbid.py --pages 2      # 페이지 수 제한(테스트)
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.parse
import urllib.request
from typing import Iterator

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

BASE = "https://apis.data.go.kr/B010003/OnbidRlstListSrvc2"
OPERATION = "getRlstCltrList2"
TIMEOUT = 25
DELAY = 0.5  # 요청 간 간격(초). 공공데이터포털 10 TPS 제한보다 훨씬 보수적으로.
PRPT_DIVS = ["0007", "0005", "0003"]  # 압류재산, 기타일반재산, 금융권담보재산
PVCT = ["N", "Y"]                      # 수의계약 불가 / 가능


class ApiError(RuntimeError):
    pass


def api_key() -> str:
    raw = os.environ.get("DATA_GO_KR_API_KEY", "").strip()
    if not raw:
        raise SystemExit(
            "DATA_GO_KR_API_KEY 가 없습니다.\n"
            "  export DATA_GO_KR_API_KEY='발급받은 인증키'  후 다시 실행하세요.\n"
            "  (data.go.kr > 온비드 부동산 물건목록 조회서비스 > 활용신청)"
        )
    return urllib.parse.unquote(raw)


def fetch_page(key: str, page: int, rows: int, prpt_div: str, pvct: str, extra: dict | None = None) -> dict:
    params = {
        "serviceKey": key,
        "pageNo": str(page),
        "numOfRows": str(rows),
        "resultType": "json",
        "prptDivCd": prpt_div,
        "pvctTrgtYn": pvct,
        "dspsMthodCd": "0001",  # 매각(임대 제외)
    }
    if extra:
        params.update({k: v for k, v in extra.items() if v})
    url = f"{BASE}/{OPERATION}?" + urllib.parse.urlencode(params, safe="%")
    req = urllib.request.Request(url, headers={"User-Agent": "auction-wishwifi-collector/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as res:
            raw = res.read().decode("utf-8", "replace")
            status = res.status
    except urllib.error.HTTPError as e:  # 게이트웨이 레벨 오류(400 등)
        raw = e.read().decode("utf-8", "replace")
        raise ApiError(f"HTTP {e.code}: {raw[:300]}") from e
    except Exception as e:
        raise ApiError(f"요청 실패: {e}") from e

    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        raise ApiError(f"JSON 아님(HTTP {status}): {raw[:300]}")

    # 게이트웨이 레벨 오류 봉투
    if isinstance(data, dict) and "OpenAPI_ServiceResponse" in data:
        head = data["OpenAPI_ServiceResponse"].get("cmmMsgHeader", {})
        raise ApiError(f"게이트웨이 오류: {head.get('errMsg')} ({head.get('returnReasonCode')}) "
                       f"{head.get('returnAuthMsg', '')}")

    # 데이터 없음(NODATA_ERROR) 응답 처리
    if isinstance(data, dict) and "result" in data and "header" not in data:
        res_obj = data.get("result") or {}
        if str(res_obj.get("resultCode")) == "03":
            return {"header": {"resultCode": "00", "resultMsg": "NODATA_ERROR"}, "body": {"totalCount": 0, "items": []}}
        raise ApiError(f"서비스 오류: {res_obj.get('resultCode')} {res_obj.get('resultMsg')}")

    header = (data.get("header") or {}) if isinstance(data, dict) else {}
    if str(header.get("resultCode")) not in ("00", "0"):
        raise ApiError(f"서비스 오류: {header.get('resultCode')} {header.get('resultMsg')}")
    return data


def iter_items(key: str, rows: int, max_pages: int | None, sido: str | None) -> Iterator[dict]:
    for prpt in PRPT_DIVS:
        for pvct in PVCT:
            page = 1
            total = None
            while True:
                extra = {"lctnSdnm": sido} if sido else None
                data = fetch_page(key, page, rows, prpt, pvct, extra)
                body = data.get("body") or {}
                if total is None:
                    total = int(body.get("totalCount") or 0)
                    common.log(f"재산유형 {prpt} / 수의계약 {pvct} → {total:,}건")
                items = body.get("items") or {}
                if isinstance(items, dict):
                    items = items.get("item") or []
                if isinstance(items, dict):
                    items = [items]
                if not items:
                    break
                for it in items:
                    yield it
                if page * rows >= total:
                    break
                if max_pages and page >= max_pages:
                    break
                page += 1
                time.sleep(DELAY)


def map_item(raw: dict) -> dict | None:
    """온비드 응답 1건 -> 사이트 스키마"""
    cltr = str(raw.get("cltrMngNo") or "").strip()
    pbct = str(raw.get("pbctCdtnNo") or "").strip()
    name = str(raw.get("onbidCltrNm") or "").strip()
    if not cltr or not name:
        return None

    end_dt = str(raw.get("cltrBidEndDt") or "")
    begin_dt = str(raw.get("cltrBidBgngDt") or "")
    # 2999 sentinel 은 '미정'을 뜻한다
    auction_date = common.normalize_date(end_dt)
    if not auction_date or auction_date.startswith("2999"):
        auction_date = common.normalize_date(begin_dt)
    if not auction_date:
        return None

    appraisal = common.to_int(raw.get("apslEvlAmt"))
    failed = common.to_int(raw.get("usbdNft"))
    min_price = common.to_int(raw.get("lowstBidPrcIndctCont")) or common.to_int(raw.get("frstBidPrc"))
    if not min_price and appraisal:
        min_price, _ = common.lowest_price(appraisal, failed)
    if not appraisal or not min_price:
        return None
    min_rate = round(min_price / appraisal * 100, 1) if appraisal else 0.0

    address = name
    region = common.split_address(name)
    usage = str(raw.get("cltrUsgSclsCtgrNm") or raw.get("cltrUsgMclsCtgrNm") or "") or common.guess_usage(name)
    land = common.to_float(raw.get("landSqms"))
    bld = common.to_float(raw.get("bldSqms"))
    if not land and not bld:
        m = None
        if m:
            land = common.to_float(m.group(1))

    prpt_nm = str(raw.get("prptDivNm") or "공매")
    org = str(raw.get("orgNm") or "한국자산관리공사")

    return {
        "id": f"ONBID-{cltr}-{pbct}" if pbct else f"ONBID-{cltr}",
        "kind": "onbid",
        "court": "한국자산관리공사(온비드)",
        "caseNo": cltr,
        "filedAt": auction_date,
        "address": common.strip_personal(address),
        "region": region,
        "usage": usage,
        "area": {"land": round(land, 1), "building": round(bld, 1)},
        "appraisal": appraisal,
        "minPrice": min_price,
        "minRate": min_rate,
        "failedCount": failed,
        "status": "공매진행",
        "auctionDate": auction_date,
        "auctionTime": "10:00~" + common.normalize_time(end_dt),
        "courtRoom": "온비드 전자입찰",
        "deposit": int(round(min_price * 0.1, -4)),
        "owner": f"{prpt_nm} (비식별)",
        "creditor": org,
        "rights": {
            "baseRight": "온비드 공고문·등기부등본 확인 필요",
            "malsoDate": auction_date,
            "summary": (
                f"{prpt_nm}으로 공매에 나온 물건입니다. 회차 {common.to_int(raw.get('pbctNsq')) or 1}, "
                f"유찰 {failed}회. 온비드 목록 API는 등기 권리관계를 제공하지 않으므로, "
                f"입찰 전 온비드 재산명세서와 등기부등본(말소사항 포함)을 직접 확인해야 합니다."
            ),
            "accepted": [],
            "tenants": [],
            "registry": [],
            "points": [
                "온비드 물건상세에서 재산명세서·감정평가서를 내려받아 확인",
                "전자입찰 마감 시각(공고 기준) 확인 — 마감 후에는 취소 불가",
                "입찰보증금 10%는 온비드에서 전자납부",
                "국세·지방세 압류 해제 및 소유권이전 등기 절차 확인",
            ],
        },
        "market": {"comps": [], "note": "온비드 목록 API는 주변 실거래가를 제공하지 않습니다. 국토교통부 실거래가 공개시스템에서 직접 확인하세요."},
        "rent": {"monthly": 0, "vacancy": 0},
        "tags": [prpt_nm, usage, "온비드"],
        "views": 0,
        "sourceLabel": "온비드 공공데이터",
        "sourceUrl": "https://www.onbid.co.kr/",
        "updatedAt": common.today_kst(),
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="온비드 부동산 공매 수집기")
    ap.add_argument("--sido", default=None, help="시도 필터 (예: 서울, 경기)")
    ap.add_argument("--rows", type=int, default=500, help="페이지당 건수 (기본 500)")
    ap.add_argument("--pages", type=int, default=None, help="재산유형별 최대 페이지 수(테스트용)")
    ap.add_argument("--dry-run", action="store_true", help="저장하지 않고 결과만 출력")
    ap.add_argument("--probe", action="store_true", help="첫 페이지 응답 필드만 확인")
    ap.add_argument("--limit", type=int, default=0, help="최대 저장 건수(0=무제한)")
    args = ap.parse_args()

    key = api_key()

    if args.probe:
        data = fetch_page(key, 1, 5, PRPT_DIVS[0], "N")
        body = data.get("body") or {}
        items = body.get("items") or {}
        if isinstance(items, dict):
            items = items.get("item") or []
        sample = items[0] if items else {}
        print("totalCount:", body.get("totalCount"))
        print("필드:", ", ".join(list(sample.keys())[:80]))
        if sample:
            print(json.dumps(sample, ensure_ascii=False, indent=1)[:2000])
        return 0

    collected: dict[str, dict] = {}
    skipped = 0
    for raw in iter_items(key, args.rows, args.pages, args.sido):
        item = map_item(raw)
        if not item:
            skipped += 1
            continue
        collected[item["id"]] = item
        if args.limit and len(collected) >= args.limit:
            break
    common.log(f"수집 완료: {len(collected):,}건 (제외 {skipped:,}건)")

    if args.dry_run:
        print(json.dumps(list(collected.values())[:3], ensure_ascii=False, indent=1))
        return 0

    if not collected:
        common.log("수집된 물건이 없습니다. 인증키·파라미터를 확인하세요. (파일은 변경하지 않음)")
        return 1

    data = common.load_data()
    merged = common.merge_items(data, list(collected.values()), "onbid")
    common.save_data({"meta": merged["meta"], "items": merged["items"]})
    common.log(f"저장 완료: 신규 {merged['added']:,}건 / 전체 {merged['total']:,}건")

    # 웹용 분할 데이터(index·청크·개별 물건)도 갱신
    try:
        import build_web_data
        build_web_data.main()
    except Exception as e:  # noqa: BLE001
        common.log(f"웹 데이터(분할) 갱신 실패(무시): {e}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
