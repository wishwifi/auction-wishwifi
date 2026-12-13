#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
PWA / TWA(플레이스토어)용 아이콘 생성.
192x192, 512x512(any), 512x512(maskable) PNG 를 만든다.

실행: python3 scripts/make_icons.py
"""
import os
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "icons")

NAVY = (28, 63, 148)
NAVY_DARK = (13, 37, 96)
GOLD = (255, 209, 102)
WHITE = (255, 255, 255)


def draw_icon(size, padding_ratio=0.0, bg=True):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if bg:
        # 세로 그라데이션 배경
        for y in range(size):
            t = y / max(1, size - 1)
            color = tuple(int(NAVY[i] * (1 - t) + NAVY_DARK[i] * t) for i in range(3))
            d.line([(0, y), (size, y)], fill=color + (255,))
        # 둥근 모서리 (maskable 은 꽉 채움)
        if padding_ratio == 0:
            radius = int(size * 0.22)
            mask = Image.new("L", (size, size), 0)
            ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
            img.putalpha(mask)

    pad = int(size * padding_ratio)
    w = size - pad * 2
    cx = size / 2

    # 지붕(삼각형)
    roof_h = w * 0.20
    top = pad + w * 0.13
    d.polygon([(cx, top), (pad + w * 0.90, top + roof_h), (pad + w * 0.10, top + roof_h)], fill=WHITE)
    # 지붕 아래 가로 띠
    band_y = top + roof_h + w * 0.035
    d.rectangle([pad + w * 0.12, band_y, pad + w * 0.88, band_y + w * 0.055], fill=GOLD)

    # 기둥 3개
    col_top = band_y + w * 0.055 + w * 0.04
    col_h = w * 0.40
    col_w = w * 0.115
    gap = (w * 0.66 - col_w * 3) / 2
    x = pad + w * 0.17
    for _ in range(3):
        d.rectangle([x, col_top, x + col_w, col_top + col_h], fill=WHITE)
        x += col_w + gap

    # 바닥 2단
    base_y = col_top + col_h + w * 0.03
    d.rectangle([pad + w * 0.12, base_y, pad + w * 0.88, base_y + w * 0.05], fill=WHITE)
    d.rectangle([pad + w * 0.08, base_y + w * 0.05, pad + w * 0.92, base_y + w * 0.115], fill=GOLD)
    return img


def main():
    os.makedirs(OUT, exist_ok=True)
    draw_icon(192).save(os.path.join(OUT, "icon-192.png"))
    draw_icon(512).save(os.path.join(OUT, "icon-512.png"))
    draw_icon(512, padding_ratio=0.14).save(os.path.join(OUT, "maskable-512.png"))
    draw_icon(180, padding_ratio=0.04).save(os.path.join(OUT, "apple-touch-icon.png"))
    print("wrote icons to", OUT)


if __name__ == "__main__":
    main()
