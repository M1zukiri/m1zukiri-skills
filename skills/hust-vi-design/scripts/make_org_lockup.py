# created: 2026-11-29 19:52:08
"""生成二级机构标识组合（校徽 + 校名标准字 + 机构名称）。

排版依据《华中科技大学视觉标识使用规范》A-4-2：
中文名称用思源宋体 Heavy；英文名称全大写、Spectral Bold、字间距 -60/1000 em、
水平压缩 90%；色彩优先取规范中的红、蓝、灰、黑、白。

三种组合：
  horizontal  校徽 | 校名标准字 | 竖线 | 机构名称       （名称较短）
  two-line    校徽 | 上：校名标准字 / 下：机构名称     （名称较长）
  stacked     校徽居中，校名、机构名依次居中堆叠       （竖式场景）

用法：
  python make_org_lockup.py --zh "人工智能与自动化学院" \
      --en "School of Artificial Intelligence and Automation" \
      --mode two-line --color color --width 4000 --out out/ai.png
"""

import argparse
import os
import sys

from PIL import Image, ImageDraw, ImageFont

sys.stdout.reconfigure(encoding="utf-8")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")
FONT_DIR = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Microsoft", "Windows", "Fonts")

SERIF_HEAVY = os.path.join(FONT_DIR, "SourceHanSerifCN-Heavy.otf")
SPECTRAL_BOLD = os.path.join(FONT_DIR, "Spectral-Bold.ttf")

COLORS = {
    "color": None,
    "red": (0xD2, 0x0B, 0x17),
    "blue": (0x00, 0x4B, 0x84),
    "black": (0x21, 0x21, 0x21),
    "gray": (0x57, 0x57, 0x57),
    "white": (0xFF, 0xFF, 0xFF),
}

# 全部以校徽高为 1.0 的相对量
ZH_H = 0.60        # 机构名中文字面高（毛体校名字面视觉高度约为此值）
EN_H = 0.082       # 机构名英文高度
EN_GAP = 0.030     # 中英文行距
GAP_EMBLEM = 0.22  # 校徽与文字间距
GAP_RULE = 0.30    # 竖线两侧间距
RULE_W = 0.014
RULE_H = 0.52
TRACKING_EN = -0.06
SQUEEZE_EN = 0.90


def load_asset(rel):
    return Image.open(os.path.join(ASSETS, rel)).convert("RGBA")


def crop_alpha(im):
    box = im.split()[-1].getbbox()
    return im.crop(box)


def recolor(im, rgb):
    r, g, b = rgb
    solid = Image.new("RGBA", im.size, (r, g, b, 255))
    solid.putalpha(im.split()[-1])
    return solid


def render_text(text, font_path, tracking=0.0, squeeze=1.0):
    probe = 360
    font = ImageFont.truetype(font_path, probe)
    adv = [font.getlength(ch) + tracking * probe for ch in text]
    canvas = Image.new("RGBA", (int(sum(adv)) + probe, probe * 2), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)
    x = 0.0
    for ch, a in zip(text, adv):
        draw.text((x, probe * 0.4), ch, font=font, fill=(0, 0, 0, 255))
        x += a
    box = canvas.split()[-1].getbbox()
    if box is None:
        raise ValueError("空文本：%r" % text)
    out = canvas.crop(box)
    if squeeze != 1.0:
        out = out.resize((max(1, int(out.width * squeeze)), out.height), Image.LANCZOS)
    return out


def fit_height(im, target_h):
    scale = target_h / im.height
    return im.resize((max(1, int(round(im.width * scale))), int(round(target_h))), Image.LANCZOS)


def stack_pair(zh_img, en_img, gap):
    w = max(zh_img.width, en_img.width if en_img else 0)
    h = zh_img.height + (gap + en_img.height if en_img else 0)
    canvas = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    canvas.alpha_composite(zh_img, ((w - zh_img.width) // 2, 0))
    if en_img:
        canvas.alpha_composite(en_img, ((w - en_img.width) // 2, zh_img.height + gap))
    return canvas


def build(zh, en, mode, variant, width_px):
    H0 = 1000
    emblem = fit_height(crop_alpha(load_asset("emblem/emblem-color.png")), H0)
    H = emblem.height

    zh_h = int(H * ZH_H)
    en_h = max(12, int(H * EN_H))
    gap_en = int(H * EN_GAP)

    wm_zh = fit_height(crop_alpha(load_asset("wordmark/cn-horizontal-color.png")), zh_h)
    wm_en = fit_height(crop_alpha(load_asset("wordmark/en-horizontal-color.png")), en_h)
    wordmark = stack_pair(wm_zh, wm_en, gap_en)

    org_zh = fit_height(render_text(zh, SERIF_HEAVY), zh_h)
    org_en = fit_height(render_text(en.upper(), SPECTRAL_BOLD, TRACKING_EN, SQUEEZE_EN), en_h) if en else None
    org = stack_pair(org_zh, org_en, gap_en)

    if variant != "color":
        rgb = COLORS[variant]
        emblem = recolor(emblem, rgb)
        wordmark = recolor(wordmark, rgb)
        org = recolor(org, rgb)

    gap_e = int(H * GAP_EMBLEM)
    gap_r = int(H * GAP_RULE)

    if mode == "horizontal":
        rule_w = max(2, int(H * RULE_W))
        rule_h = int(H * RULE_H)
        total_w = emblem.width + gap_e + wordmark.width + gap_r + rule_w + gap_r + org.width
        total_h = max(H, wordmark.height, org.height)
        canvas = Image.new("RGBA", (total_w, total_h), (0, 0, 0, 0))
        x = 0
        canvas.alpha_composite(emblem, (x, (total_h - emblem.height) // 2))
        x += emblem.width + gap_e
        canvas.alpha_composite(wordmark, (x, (total_h - wordmark.height) // 2))
        x += wordmark.width + gap_r
        rgb = COLORS[variant] if variant != "color" else (0xD2, 0x0B, 0x17)
        canvas.alpha_composite(Image.new("RGBA", (rule_w, rule_h), rgb + (255,)),
                               (x, (total_h - rule_h) // 2))
        x += rule_w + gap_r
        canvas.alpha_composite(org, (x, (total_h - org.height) // 2))
    elif mode == "two-line":
        text_w = max(wordmark.width, org.width)
        top = wordmark
        bottom = org
        total_w = emblem.width + gap_e + text_w
        total_h = max(H, top.height + gap_e + bottom.height)
        canvas = Image.new("RGBA", (total_w, total_h), (0, 0, 0, 0))
        canvas.alpha_composite(emblem, (0, (total_h - emblem.height) // 2))
        ty = (total_h - (top.height + gap_e + bottom.height)) // 2
        canvas.alpha_composite(top, (emblem.width + gap_e, ty))
        canvas.alpha_composite(bottom, (emblem.width + gap_e, ty + top.height + gap_e))
    else:
        raise ValueError(mode)

    pad = int(H * 0.06)
    padded = Image.new("RGBA", (canvas.width + pad * 2, canvas.height + pad * 2), (0, 0, 0, 0))
    padded.alpha_composite(canvas, (pad, pad))
    canvas = padded

    if width_px:
        scale = width_px / canvas.width
        canvas = canvas.resize((width_px, max(1, int(canvas.height * scale))), Image.LANCZOS)
    return canvas


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--zh", required=True)
    ap.add_argument("--en", default="")
    ap.add_argument("--mode", default="horizontal", choices=["horizontal", "two-line", "stacked"])
    ap.add_argument("--color", default="color",
                    choices=["color", "red", "blue", "black", "gray", "white"])
    ap.add_argument("--width", type=int, default=4000)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    img = build(args.zh, args.en, args.mode, args.color, args.width)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    img.save(args.out)
    print("saved", args.out, img.size)


if __name__ == "__main__":
    main()
