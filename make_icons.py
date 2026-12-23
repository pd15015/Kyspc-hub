#!/usr/bin/env python3
"""KYSPC 교회 허브 앱 아이콘 생성 (icon-512, icon-192, apple-touch-icon, icon-96).

실행: python3 work/kyspc-hub/make_icons.py
입력: assets/kyspc-logo-gold.png (골드 로고), 시스템 NotoColorEmoji · NotoSansCJKkr
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = Path(__file__).resolve().parent
ASSETS = HERE / "assets"
ICONS = ASSETS / "icons"
LOGO = ASSETS / "kyspc-logo-gold.png"

EMOJI_FONT = "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf"
KR_FONT = "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.ttf"

GOLD = (149, 128, 64)        # #958040
GOLD_DARK = (107, 91, 42)    # #6b5b2a
INK = (17, 24, 39)           # #111827


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def make_background(size=512):
    top = (252, 251, 247)    # #fcfbf7
    mid = (246, 242, 229)
    bot = (229, 219, 184)    # #e5dbb8
    img = Image.new("RGB", (size, size), mid)
    px = img.load()
    for y in range(size):
        t = y / (size - 1)
        col = lerp(top, mid, t / 0.55) if t < 0.55 else lerp(mid, bot, (t - 0.55) / 0.45)
        for x in range(size):
            px[x, y] = col
    # 오른쪽 위 은은한 골드 빛
    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((size * 0.55, -size * 0.30, size * 1.35, size * 0.45), fill=(212, 178, 99, 70))
    glow = glow.filter(ImageFilter.GaussianBlur(size * 0.12))
    img = Image.alpha_composite(img.convert("RGBA"), glow)
    return img


def draw_rounded_shadow(img, box, radius, blur=18, offset=(0, 10), alpha=70):
    shadow = Image.new("RGBA", img.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle((box[0] + offset[0], box[1] + offset[1], box[2] + offset[0], box[3] + offset[1]),
                         radius=radius, fill=(90, 70, 25, alpha))
    shadow = shadow.filter(ImageFilter.GaussianBlur(blur))
    return Image.alpha_composite(img, shadow)


def render_emoji(char="⛪", px=109):
    f = ImageFont.truetype(EMOJI_FONT, px)
    canvas = Image.new("RGBA", (px * 2, px * 2), (0, 0, 0, 0))
    d = ImageDraw.Draw(canvas)
    d.text((px // 2, px // 2), char, font=f, embedded_color=True)
    bbox = canvas.getbbox()
    return canvas.crop(bbox) if bbox else canvas


def build_icon(size=512):
    base = make_background(512)
    d = ImageDraw.Draw(base)

    # 1) 교회 로고 (골드, 맨 위 가운데)
    logo = Image.open(LOGO).convert("RGBA")
    target_w = int(512 * 0.52)
    logo = logo.resize((target_w, int(logo.height * target_w / logo.width)), Image.LANCZOS)
    base.alpha_composite(logo, ((512 - logo.width) // 2, 40))

    # 2) 흰 둥근 사각형 타일 + 골드 테두리
    tile = (150, 136, 362, 348)
    radius = 56
    base = draw_rounded_shadow(base, tile, radius)
    d = ImageDraw.Draw(base)
    d.rounded_rectangle(tile, radius=radius, fill=(255, 255, 255, 255))
    d.rounded_rectangle(tile, radius=radius, outline=(149, 128, 64, 200), width=4)

    # 3) 교회 이모지
    em = render_emoji("⛪", 109)
    em_w = 132
    em = em.resize((em_w, int(em.height * em_w / em.width)), Image.LANCZOS)
    ex = (tile[0] + tile[2]) // 2 - em.width // 2
    ey = (tile[1] + tile[3]) // 2 - em.height // 2 + 4
    base.alpha_composite(em, (ex, ey))

    # 4) 라벨 — 교회 허브
    d = ImageDraw.Draw(base)
    label = "교회 허브"
    font = ImageFont.truetype(KR_FONT, 58)
    bbox = d.textbbox((0, 0), label, font=font, stroke_width=1)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    tx = (512 - tw) // 2 - bbox[0]
    ty = 424 - th // 2 - bbox[1]
    d.text((tx, ty), label, font=font, fill=GOLD_DARK + (255,), stroke_width=1, stroke_fill=GOLD_DARK + (255,))

    # 5) 아래 금색 포인트 라인
    line_w = int(512 * 0.17)
    lx = (512 - line_w) // 2
    d.rounded_rectangle((lx, 478, lx + line_w, 484), radius=3, fill=GOLD + (255,))

    out = base.convert("RGBA")
    if size != 512:
        out = out.resize((size, size), Image.LANCZOS)
    return out


def main():
    ICONS.mkdir(parents=True, exist_ok=True)
    big = build_icon(512)
    big.save(ICONS / "icon-512.png")
    big.resize((192, 192), Image.LANCZOS).save(ICONS / "icon-192.png")
    big.resize((180, 180), Image.LANCZOS).save(ICONS / "apple-touch-icon.png")
    big.resize((96, 96), Image.LANCZOS).save(ICONS / "icon-96.png")
    print("saved:", sorted(p.name for p in ICONS.iterdir()))


if __name__ == "__main__":
    main()
