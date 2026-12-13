#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
scripts/common.py — 수집기 공용 도구
--------------------------------------------------------------------
· data/auctions.json 읽기/쓰기(원자적 저장)
· 사이트 스키마로 변환할 때 쓰는 정규화 함수
· 소유자·임차인 이름 비식별화(김철수 -> 김○○)
· 수집 결과 병합(같은 출처는 교체, 샘플 데이터는 실제 수집 시 제거)
"""
from __future__ import annotations

import json
import os
import re
import statistics
import tempfile
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_PATH = os.path.join(ROOT, "data", "auctions.json")
KST = timezone(timedelta(hours=9))

RATE_BY_FAIL = {0: 100.0, 1: 70.0, 2: 49.0, 3: 34.3, 4: 24.0}

SIDO_LIST = [
    "서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종",
    "경기", "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주",
]
SIDO_ALIASES = {
    "서울특별시": "서울", "부산광역시": "부산", "대구광역시": "대구", "인천광역시": "인천",
    "광주광역시": "광주", "대전광역시": "대전", "울산광역시": "울산", "세종특별자치시": "세종",
    "경기도": "경기", "강원도": "강원", "강원특별자치도": "강원",
    "충청북도": "충북", "충청남도": "충남", "전라북도": "전북", "전북특별자치도": "전북",
    "전라남도": "전남", "경상북도": "경북", "경상남도": "경남", "제주특별자치도": "제주",
}


def now_kst() -> datetime:
    return datetime.now(KST)


def today_kst() -> str:
    return now_kst().strftime("%Y-%m-%d")


def log(msg: str) -> None:
    print(f"[{now_kst().strftime('%H:%M:%S')}] {msg}", flush=True)


# ---------------------------------------------------------------- 데이터 입출력
def load_data(path: str = DATA_PATH) -> dict:
    if not os.path.exists(path):
        return {"meta": {}, "items": []}
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    data.setdefault("meta", {})
    data.setdefault("items", [])
    return data


def save_data(data: dict, path: str = DATA_PATH) -> None:
    """임시 파일에 쓴 뒤 교체 — 중간에 죽어도 원본이 깨지지 않는다."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    data.setdefault("meta", {})
    data["meta"]["count"] = len(data["items"])
    data["meta"]["updatedAt"] = now_kst().isoformat(timespec="seconds")
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=1)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


# ---------------------------------------------------------------- 금액·날짜
def to_int(value) -> int:
    """'953,089,200' / '953089200' / '953089200.0' / 953089200 -> int"""
    if value is None:
        return 0
    if isinstance(value, (int, float)):
        return int(value)
    s = re.sub(r"[^0-9]", "", str(value))
    return int(s) if s else 0


def to_float(value) -> float:
    if value is None:
        return 0.0
    try:
        return float(str(value).replace(",", "").strip())
    except ValueError:
        return 0.0


def normalize_date(value, fallback: str = "") -> str:
    """'202612181600' / '2026-12-18 16:00' / '2026.12.18' -> '2026-12-18'"""
    if value is None:
        return fallback
    digits = re.sub(r"[^0-9]", "", str(value))
    if len(digits) < 8:
        return fallback
    y, m, d = digits[0:4], digits[4:6], digits[6:8]
    if not (1900 <= int(y) <= 2100):
        return fallback
    return f"{y}-{m}-{d}"


def normalize_time(value) -> str:
    digits = re.sub(r"[^0-9]", "", str(value or ""))
    if len(digits) >= 12:
        return f"{digits[8:10]}:{digits[10:12]}"
    return "10:00"


# ---------------------------------------------------------------- 텍스트
def mask_name(name: str | None) -> str:
    """소유자·임차인 이름 비식별화.

    김철수 -> 김○○ / 이영 -> 이○ / (주)대한상사 -> (주)대한○○
    이미 마스킹된 값은 그대로 둔다.
    """
    if not name:
        return ""
    s = str(name).strip()
    if not s:
        return ""
    if "○" in s:
        return s
    # 법인
    if s.startswith("(") or "주식회사" in s or "유한회사" in s:
        core = re.sub(r"[()]", "", s.replace("주식회사", "").replace("유한회사", "")).strip()
        if len(core) <= 2:
            return core[:1] + "○"
        keep = max(2, len(core) - 2)
        return s[:1] if s.startswith("(") else core[:keep] + "○" * (len(core) - keep)
    # 개인: 성 1자 + 이름 마스킹
    if len(s) == 1:
        return s
    return s[0] + "○" * (len(s) - 1)


def strip_personal(text: str) -> str:
    """주민등록번호·전화번호 같은 민감 패턴 제거."""
    if not text:
        return ""
    s = str(text)
    s = re.sub(r"\d{6}[- ]?\d{7}", "○○○○○○-○○○○○○○", s)
    s = re.sub(r"01[016789][- ]?\d{3,4}[- ]?\d{4}", "010-○○○○-○○○○", s)
    return s


def split_address(addr: str) -> dict:
    """'서울특별시 서초구 반포동 20-1' -> {sido, sigungu, dong}"""
    out = {"sido": "", "sigungu": "", "dong": ""}
    if not addr:
        return out
    tokens = str(addr).strip().split()
    if not tokens:
        return out
    sido = SIDO_ALIASES.get(tokens[0], tokens[0] if tokens[0] in SIDO_LIST else "")
    if sido:
        out["sido"] = sido
        rest = tokens[1:]
    else:
        rest = tokens
    if rest:
        out["sigungu"] = rest[0]
    for t in rest[1:]:
        if t.endswith(("동", "가", "읍", "면", "리")):
            out["dong"] = t
            break
    return out


def guess_usage(text: str) -> str:
    t = str(text or "")
    table = [
        ("아파트", ["아파트"]),
        ("오피스텔", ["오피스텔"]),
        ("근린상가", ["근린상가", "근린생활시설", "상가", "점포"]),
        ("근린주택", ["근린주택", "상가주택"]),
        ("다세대", ["다세대", "빌라", "연립"]),
        ("다가구", ["다가구"]),
        ("주택", ["단독주택", "주택"]),
        ("대지", ["대지", "나대지"]),
        ("임야", ["임야"]),
        ("전답", ["전", "답", "농지"]),
        ("공장", ["공장"]),
        ("창고", ["창고"]),
    ]
    for name, keys in table:
        for k in keys:
            if k in t:
                return name
    return "기타"


def lowest_price(appraisal: int, failed: int) -> tuple[int, float]:
    rate = RATE_BY_FAIL.get(failed, 24.0)
    price = int(round(appraisal * rate / 100.0, -4))
    return price, round(price / appraisal * 100, 1) if appraisal else 0.0


def auto_min_rate(prices: list[float]) -> float | None:
    return round(statistics.mean(prices), 1) if prices else None


# ---------------------------------------------------------------- 병합
def merge_items(existing: dict, new_items: list[dict], source: str) -> dict:
    """같은 출처(kind) 항목은 새 데이터로 교체하고, 샘플은 실제 수집 시 제거."""
    targets = {"onbid": ("onbid",), "court": ("court",)}.get(source, (source,))
    kept = [
        it for it in existing.get("items", [])
        if it.get("kind") not in targets and it.get("sourceLabel") != "샘플(예시) 데이터"
    ]
    by_id = {it["id"]: it for it in kept}
    added = 0
    for it in new_items:
        if not it.get("id"):
            continue
        if it["id"] in by_id:
            by_id[it["id"]] = {**by_id[it["id"]], **it}
        else:
            by_id[it["id"]] = it
            added += 1

    items = sorted(by_id.values(), key=lambda x: x.get("auctionDate", "9999-12-31"))
    meta = existing.get("meta", {})
    kinds = {it.get("kind") for it in items}
    meta["source"] = "sample" if not kinds - {"sample"} else ("mixed" if len(kinds) > 1 else next(iter(kinds)))
    meta["sourceLabel"] = {"court": "법원경매", "onbid": "온비드 공매", "mixed": "법원경매+공매"}.get(meta["source"], "예시 데이터")
    meta["sampleCount"] = sum(1 for it in items if it.get("sourceLabel") == "샘플(예시) 데이터")
    if meta["sampleCount"] == 0:
        meta.pop("notice", None)
    return {"meta": meta, "items": items, "added": added, "total": len(items)}
