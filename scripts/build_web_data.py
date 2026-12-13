#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
data/auctions.json -> assets/auctions-data.js
--------------------------------------------------------------------
정적 호스팅에서 fetch('data/auctions.json') 이 막히거나(file:// 로 열었을 때 등)
네트워크가 없을 때도 사이트가 동작하도록, 같은 데이터를 JS 전역으로도 내보낸다.

실행: python3 scripts/build_web_data.py
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data", "auctions.json")
OUT = os.path.join(ROOT, "assets", "auctions-data.js")


def main():
    with open(SRC, encoding="utf-8") as f:
        data = json.load(f)
    data.setdefault("meta", {})["count"] = len(data.get("items", []))
    body = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    js = (
        "/* 자동 생성 파일 — 직접 고치지 말고 data/auctions.json 을 고친 뒤\n"
        "   python3 scripts/build_web_data.py 를 실행하세요. */\n"
        "window.AUCTION_DATA = " + body + ";\n"
    )
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(js)
    print("wrote", OUT, len(body), "bytes,", len(data["items"]), "items")


if __name__ == "__main__":
    main()
