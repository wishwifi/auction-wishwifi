#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
data/auctions.json -> 웹이 실제로 내려받는 분할 데이터
--------------------------------------------------------------------
예전에는 물건 2,700여 건 전체를 `assets/auctions-data.js`(4.8MB) 한 파일로
만들어 모든 페이지가 <script> 로 먼저 받았다. 그래서 첫 화면이 뜨기도 전에
4.8MB JS 를 내려받아 파싱하고, 앱이 다시 data/auctions.json(5.7MB)을 fetch 해
같은 데이터를 두 번 받고 두 번 파싱했다.

이제는 세 가지로 나눠 내보낸다.

  data/index.json        첫 화면에 필요한 요약(집계)만 — 수십 KB
                         · meta, 건수, 시·도/법원/용도/시·군·구 집계, 날짜별 건수
  data/items-<n>.json    물건 목록(청크). 검색·캘린더·홈 목록은 이 청크를
                         비동기로 받아 쓴다. 각 항목은 기존과 완전히 같은 필드.
  data/item/<id>.json    물건 상세 1건. 상세 페이지는 자기 물건 하나만 받는다.

실행: python3 scripts/build_web_data.py
"""
from __future__ import annotations

import json
import math
import os
import shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data", "auctions.json")
DATA_DIR = os.path.join(ROOT, "data")
ITEM_DIR = os.path.join(DATA_DIR, "item")

CHUNK_COUNT = 4          # 목록 청크 수 (검색 페이지가 병렬로 받는다)
CHUNK_PREFIX = "items-"


# ------------------------------------------------------------------ 도우미
def is_sample(it) -> bool:
    """화면과 같은 규칙: 예시·더미 물건은 웹 데이터에 넣지 않는다."""
    if not isinstance(it, dict):
        return True
    if it.get("kind") == "sample":
        return True
    label = str(it.get("sourceLabel") or "")
    return ("샘플" in label) or ("예시" in label)


def safe_name(item_id: str) -> str:
    """물건 id -> 파일 이름. 앱(core.js itemFileName)과 같은 규칙이어야 한다.

    A-Z a-z 0-9 - _ . ~ 만 그대로 두고, 나머지는 UTF-8 바이트의 %XX 로 적는다.
    """
    out = []
    for ch in str(item_id):
        if ch.isascii() and (ch.isalnum() or ch in "-_.~"):
            out.append(ch)
        else:
            out.extend("%%%02X" % b for b in ch.encode("utf-8"))
    return "".join(out) or "_"


def js_round(x: float) -> int:
    """자바스크립트 Math.round 와 같은 반올림(.5 는 위로)."""
    return int(math.floor(float(x) + 0.5))


def avg(nums) -> float:
    """자바스크립트와 같은 순서로 더한다.

    파이썬 3.12 의 sum() 은 보정 합산(compensated)을 써서 자바스크립트의 단순 합산과
    마지막 자리가 달라질 수 있다. 그 차이가 평균 최저가율 반올림(61.9 ↔ 62.0)을
    바꾸므로, 여기서는 왼쪽에서 오른쪽으로 그대로 더한다.
    """
    if not nums:
        return 0.0
    total = 0.0
    for n in nums:
        total += float(n)
    return total / len(nums)


def rate1(x: float) -> float:
    """평균 최저가율 표기: Math.round(x*10)/10"""
    return js_round(float(x) * 10) / 10.0


def dumps(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def write_json(path: str, obj) -> int:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    body = dumps(obj)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(body)
    os.replace(tmp, path)
    return len(body.encode("utf-8"))


def first_order_group(items, key_fn):
    """처음 나온 순서를 유지한 그룹 목록 [(key, [items...])]"""
    order, groups = [], {}
    for it in items:
        k = key_fn(it)
        if k not in groups:
            groups[k] = []
            order.append(k)
        groups[k].append(it)
    return [(k, groups[k]) for k in order]


# ------------------------------------------------------------------ 집계
def aggregates(items):
    """core.js 의 stats() 와 같은 값을 미리 계산한다(오늘 날짜와 무관한 값만).

    · byDate  : 날짜별 건수 (오늘·7일 내 건수는 앱이 이 값으로 계산)
    · bySido / byCourt / byUsage / bySigungu : 화면 표와 막대그래프용 집계
    """
    totals = {
        "total": len(items),
        "newCount": sum(1 for i in items if i.get("failedCount") == 0),
        "failed": sum(1 for i in items if (i.get("failedCount") or 0) > 0),
        "onbid": sum(1 for i in items if i.get("kind") == "onbid"),
        "court": sum(1 for i in items if i.get("kind") != "onbid"),
        "avgRate": rate1(avg([i.get("minRate") or 0 for i in items])),
        "minPriceSum": sum(int(i.get("minPrice") or 0) for i in items),
    }
    totals["avgDiscount"] = rate1(100 - avg([i.get("minRate") or 0 for i in items]))

    by_date = {}
    for it in items:
        d = it.get("auctionDate")
        if d:
            by_date[d] = by_date.get(d, 0) + 1

    by_sido = []
    for sido, group in first_order_group(items, lambda i: i["region"]["sido"]):
        by_sido.append({
            "key": sido,
            "count": len(group),
            "avgRate": rate1(avg([i.get("minRate") or 0 for i in group])),
            "minPriceSum": sum(int(i.get("minPrice") or 0) for i in group),
            "nextDate": min([i.get("auctionDate") or "" for i in group]),
        })
    by_sido.sort(key=lambda r: -r["count"])

    by_court = []
    for court, group in first_order_group(items, lambda i: i["court"]):
        by_court.append({
            "key": court,
            "count": len(group),
            "avgRate": rate1(avg([i.get("minRate") or 0 for i in group])),
            "failed": sum(1 for i in group if (i.get("failedCount") or 0) > 0),
            "nextDate": min([i.get("auctionDate") or "" for i in group]),
            "sum": sum(int(i.get("minPrice") or 0) for i in group),
        })
    by_court.sort(key=lambda r: -r["count"])

    by_usage = []
    for usage, group in first_order_group(items, lambda i: i["usage"]):
        by_usage.append({
            "key": usage,
            "count": len(group),
            "avgRate": rate1(avg([i.get("minRate") or 0 for i in group])),
        })
    by_usage.sort(key=lambda r: -r["count"])

    by_sigungu = []
    for _, group in first_order_group(items, lambda i: i["region"]["sido"] + " " + i["region"]["sigungu"]):
        first = group[0]["region"]
        by_sigungu.append({
            "key": first["sido"] + " " + first["sigungu"],
            "sido": first["sido"],
            "sigungu": first["sigungu"],
            "count": len(group),
            "avgRate": rate1(avg([i.get("minRate") or 0 for i in group])),
            "minPriceSum": sum(int(i.get("minPrice") or 0) for i in group),
            "nextDate": min([i.get("auctionDate") or "" for i in group]),
        })
    by_sigungu.sort(key=lambda r: (-r["count"], r["avgRate"]))

    return {
        "totals": totals,
        "byDate": by_date,
        "bySido": by_sido,
        "byCourt": by_court,
        "byUsage": by_usage,
        "bySigungu": by_sigungu,
    }


def build_version(meta) -> str:
    stamp = str(meta.get("updatedAt") or meta.get("generatedAt") or "")
    digits = "".join(c for c in stamp if c.isdigit())
    return digits[:14] or "0"


# ------------------------------------------------------------------ 본체
def main():
    with open(SRC, encoding="utf-8") as f:
        raw = json.load(f)

    meta = dict(raw.get("meta") or {})
    items = [it for it in (raw.get("items") or []) if not is_sample(it)]
    meta["count"] = len(items)

    version = build_version(meta)
    agg = aggregates(items)

    # 1) 목록 청크 — 항상 CHUNK_COUNT 개(앱은 index.json 의 목록을 쓰고, 인덱스를 못 받으면
    #    config.js 의 기본 목록을 쓴다. 두 목록이 같도록 개수를 고정한다.)
    chunk_count = CHUNK_COUNT
    size = int(math.ceil(len(items) / float(chunk_count))) if items else 0
    chunk_files = []
    for n in range(chunk_count):
        part = items[n * size:(n + 1) * size] if size else []
        name = "%s%s.json" % (CHUNK_PREFIX, n + 1)
        write_json(os.path.join(DATA_DIR, name), {"meta": meta, "items": part})
        chunk_files.append("data/" + name)
    # 남은 옛 청크 정리
    keep = set(os.path.basename(p) for p in chunk_files)
    for fn in os.listdir(DATA_DIR):
        if fn.startswith(CHUNK_PREFIX) and fn.endswith(".json") and fn not in keep:
            os.remove(os.path.join(DATA_DIR, fn))

    # 2) 물건 상세 1건 파일
    os.makedirs(ITEM_DIR, exist_ok=True)
    keep_items, detail_bytes = set(), 0
    for it in items:
        name = safe_name(it["id"]) + ".json"
        keep_items.add(name)
        detail_bytes += write_json(os.path.join(ITEM_DIR, name), it)
    for fn in os.listdir(ITEM_DIR):
        if fn.endswith(".json") and fn not in keep_items:
            os.remove(os.path.join(ITEM_DIR, fn))

    # 3) 첫 화면용 요약 인덱스
    index = {
        "meta": meta,
        "build": {
            "version": version,
            "count": len(items),
            "chunkCount": len(chunk_files),
            "chunks": chunk_files,
            "itemDir": "data/item/",
        },
        "totals": agg["totals"],
        "byDate": agg["byDate"],
        "bySido": agg["bySido"],
        "byCourt": agg["byCourt"],
        "byUsage": agg["byUsage"],
        "bySigungu": agg["bySigungu"],
    }
    index_bytes = write_json(os.path.join(DATA_DIR, "index.json"), index)

    # 4) 예전 단일 JS 사본은 더 이상 만들지 않는다(있으면 지운다)
    legacy = os.path.join(ROOT, "assets", "auctions-data.js")
    if os.path.exists(legacy):
        os.remove(legacy)
    legacy_tmp = os.path.join(DATA_DIR, "auctions.json.tmp")
    if os.path.exists(legacy_tmp):
        os.remove(legacy_tmp)

    chunk_bytes = sum(os.path.getsize(os.path.join(ROOT, p)) for p in chunk_files)
    print("물건 %d건 (요약 인덱스 %s B · 목록 청크 %d개 %s B · 상세 %d개 %s B)" % (
        len(items), format(index_bytes, ","), len(chunk_files),
        format(chunk_bytes, ","), len(keep_items), format(detail_bytes, ",")))
    print("wrote data/index.json, %s, data/item/*.json (version %s)" % (", ".join(chunk_files), version))


if __name__ == "__main__":
    main()
