"""Prepare decal textures with alpha (moss, dirt, leaves) for the game.

Needs Pillow (tested with 12.1.1) and numpy (tested with 2.4.6).

Usage:
  python3 -I tools/textures/decal.py prep <image> <out> <width> <height> [--crop x0,y0,x1,y1]
      1. Crops the image (optional, pixel box of the source).
      2. Fills the color of transparent pixels with the color of the nearest
         visible pixels ("edge bleed"). Without this step, mipmaps and linear
         filtering mix the hidden color into the decal edge as a fringe.
      3. Scales the result to <width> x <height> with a Lanczos filter.
  python3 -I tools/textures/decal.py haze <image> <out> <#rrggbb> <amount> [bottom_part]
      Blends the color toward the haze color by <amount> (0 to 1). The
      bottom <bottom_part> of the image (default 0) fades fully to the haze
      color, so a distant tree line meets the fogged ground without a line.
      Alpha does not change.
  python3 -I tools/textures/decal.py fade <image> <out> <x0,y0,x1,y1> <top|bottom|left|right> <part>
      Fades the alpha to 0 toward one side of a pixel box (one atlas cell),
      over <part> of the box size. Use it when a mark touches its cell edge:
      the cut shows as a hard straight line on the wall.
  python3 -I tools/textures/decal.py sprites <image> <out.json> <grid>
      For a grid atlas (grid x grid cells): the box of the visible pixels of
      each cell, in UV units (v up). The level tools map each card or patch
      to its box, so a grass tuft stands on its base and a patch is centered.
  python3 -I tools/textures/decal.py view <image> <out>
      Puts the decal on a magenta background, so a person can check the edge.

Use power-of-two sizes for the game files.
"""

import sys
import numpy as np
from PIL import Image

VISIBLE = 8  # alpha above this value counts as visible


def bleed(img):
    """Fill the RGB of transparent pixels from the nearest visible pixels.

    Each pass blurs the known colors and fills a ring around the visible
    area, so the nearest colors win. The alpha channel does not change.
    """
    img = img.convert("RGBA")
    a = np.asarray(img, dtype=np.float32)
    rgb, alpha = a[..., :3], a[..., 3]
    known = (alpha > VISIBLE).astype(np.float32)
    color = rgb * known[..., None]
    while known.min() == 0:
        c = _blur(color)
        k = _blur(known)
        ring = (k > 0) & (known == 0)
        color[ring] = c[ring] / k[ring][:, None]
        known[ring] = 1.0
        if not ring.any():
            break
    out = np.dstack([color, alpha]).clip(0, 255).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


def _blur(a):
    """3 x 3 box sum with edge padding."""
    pad = [(1, 1), (1, 1)] + [(0, 0)] * (a.ndim - 2)
    p = np.pad(a, pad, mode="edge")
    h, w = a.shape[:2]
    return sum(p[y:y + h, x:x + w] for y in range(3) for x in range(3))


def prep(path, out, width, height, crop=None):
    img = Image.open(path).convert("RGBA")
    if crop:
        img = img.crop(crop)
    img = bleed(img)
    # Scale color and alpha apart. A plain RGBA resize premultiplies the
    # alpha and sets the color of transparent pixels back to black.
    size = (width, height)
    rgb = img.convert("RGB").resize(size, Image.Resampling.LANCZOS)
    alpha = img.getchannel("A").resize(size, Image.Resampling.LANCZOS)
    rgb.putalpha(alpha)
    rgb.save(out)
    print(f"{out}: {width} x {height}")


def haze(path, out, color, amount, bottom=0.0):
    img = Image.open(path).convert("RGBA")
    a = np.asarray(img, dtype=np.float32)
    c = np.array([int(color.lstrip("#")[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32)
    h = a.shape[0]
    t = np.full((h, 1), amount, dtype=np.float32)
    if bottom > 0:
        y = np.arange(h, dtype=np.float32)[:, None]
        start = h * (1 - bottom)
        ramp = np.clip((y - start) / (h - start), 0, 1)
        t = t + (1 - t) * ramp ** 1.5
    a[..., :3] = a[..., :3] * (1 - t[..., None]) + c * t[..., None]
    Image.fromarray(a.clip(0, 255).astype(np.uint8), "RGBA").save(out)
    print(f"{out}: haze {color} {amount}, bottom {bottom}")


def fade(path, out, box, side, part):
    img = Image.open(path).convert("RGBA")
    a = np.asarray(img, dtype=np.float32).copy()
    x0, y0, x1, y1 = box
    n = (y1 - y0) if side in ("top", "bottom") else (x1 - x0)
    d = np.arange(n, dtype=np.float32)
    if side in ("bottom", "right"):
        d = d[::-1]
    ramp = np.clip(d / (n * part), 0, 1)
    ramp = ramp * ramp * (3 - 2 * ramp)   # smoothstep
    if side in ("top", "bottom"):
        a[y0:y1, x0:x1, 3] *= ramp[:, None]
    else:
        a[y0:y1, x0:x1, 3] *= ramp[None, :]
    Image.fromarray(a.clip(0, 255).astype(np.uint8), "RGBA").save(out)
    print(f"{out}: fade {side} {part} in {box}")


def sprites(path, out, grid):
    import json
    a = np.asarray(Image.open(path).convert("RGBA"))[..., 3]
    h, w = a.shape
    cells = []
    for row in range(grid):
        for col in range(grid):
            y0, y1 = row * h // grid, (row + 1) * h // grid
            x0, x1 = col * w // grid, (col + 1) * w // grid
            ys, xs = np.nonzero(a[y0:y1, x0:x1] > VISIBLE)
            if len(xs) == 0:
                raise ValueError(f"cell {row},{col} is empty")
            bx0, bx1 = x0 + xs.min(), x0 + xs.max() + 1
            by0, by1 = y0 + ys.min(), y0 + ys.max() + 1
            cells.append({"u0": round(bx0 / w, 4), "u1": round(bx1 / w, 4),
                          "v0": round(1 - by1 / h, 4), "v1": round(1 - by0 / h, 4),
                          "aspect": round((bx1 - bx0) / (by1 - by0), 3)})
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"image": path, "grid": grid, "cells": cells}, f, indent=1)
    print(f"{out}: {len(cells)} cells")


def view(path, out):
    img = Image.open(path).convert("RGBA")
    bg = Image.new("RGBA", img.size, (255, 0, 255, 255))
    bg.alpha_composite(img)
    bg.convert("RGB").save(out)


def main(argv):
    if len(argv) >= 6 and argv[1] == "prep":
        crop = None
        if "--crop" in argv:
            crop = tuple(int(v) for v in argv[argv.index("--crop") + 1].split(","))
        prep(argv[2], argv[3], int(argv[4]), int(argv[5]), crop)
        return 0
    if len(argv) in (6, 7) and argv[1] == "haze":
        haze(argv[2], argv[3], argv[4], float(argv[5]), float(argv[6]) if len(argv) == 7 else 0.0)
        return 0
    if len(argv) == 7 and argv[1] == "fade":
        fade(argv[2], argv[3], tuple(int(v) for v in argv[4].split(",")), argv[5], float(argv[6]))
        return 0
    if len(argv) == 5 and argv[1] == "sprites":
        sprites(argv[2], argv[3], int(argv[4]))
        return 0
    if len(argv) == 4 and argv[1] == "view":
        view(argv[2], argv[3])
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
