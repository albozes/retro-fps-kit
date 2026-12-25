"""Draw a centimetre grid on a weapon side view from prep_weapon.side_view.

Usage: python3 -I tools/blender/side_grid.py <side.png> <out.png> [y,z ...]
The json next to <side.png> holds the pixel mapping. Optional points (metres,
mesh space) are drawn as red crosses, to check picked grip points.
Lines every 1 cm, labels every 5 cm (y along the bottom, z along the left).
"""
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont


def main():
    src, out = sys.argv[1], sys.argv[2]
    pts = [tuple(float(v) for v in p.split(",")) for p in sys.argv[3:]]
    m = json.load(open(os.path.splitext(src)[0] + ".json"))
    res, k, cy, cz = m["res"], m["k"], m["cy"], m["cz"]
    im = Image.open(src).convert("RGB")
    d = ImageDraw.Draw(im)
    font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 14)

    def px(y):
        return (y - cy) * k + res / 2

    def py(z):
        return res / 2 - (z - cz) * k

    lo_y, hi_y = cy - res / 2 / k, cy + res / 2 / k
    lo_z, hi_z = cz - res / 2 / k, cz + res / 2 / k
    for cm in range(int(lo_y * 100) - 1, int(hi_y * 100) + 2):
        x = px(cm / 100)
        strong = cm % 5 == 0
        d.line([(x, 0), (x, res)], fill=(255, 255, 255) if strong else (170, 170, 170), width=1)
        if strong:
            d.text((x + 2, res - 18), f"{cm}", fill=(255, 255, 0), font=font)
    for cm in range(int(lo_z * 100) - 1, int(hi_z * 100) + 2):
        y = py(cm / 100)
        strong = cm % 5 == 0
        d.line([(0, y), (res, y)], fill=(255, 255, 255) if strong else (170, 170, 170), width=1)
        if strong:
            d.text((2, y + 2), f"{cm}", fill=(0, 255, 255), font=font)
    for y, z in pts:
        x, yy = px(y), py(z)
        d.line([(x - 10, yy), (x + 10, yy)], fill=(255, 0, 0), width=3)
        d.line([(x, yy - 10), (x, yy + 10)], fill=(255, 0, 0), width=3)
    im.save(out)


if __name__ == "__main__":
    main()
