"""Prepare the textures of a relief statue.

Needs Pillow (tested with 12.1.1) and numpy (tested with 2.4.6).

Usage:
  python3 -I tools/textures/relief.py prep <front> <depth> <out_prefix> [size] [cut] [blur_px]
      <front>: the front view on #808080. <depth>: its depth map (near is bright).
      1. Masks the head where the depth is above <cut> (default 60).
      2. Fills the background with the colors of the nearest head pixels
         (edge bleed), so no grey leaks into the edges of the model.
      3. Writes <out_prefix>_<size>.png (default 512) and
         <out_prefix>_steep_<size>.png, a blurred copy (default 6 px) for
         faces that turn away from the front.
  python3 -I tools/textures/relief.py hole <front> <out> [below]
      A walk-through opening (a mouth, a doorway) painted as a black hole:
      writes a mask (white = hole) of the largest connected area darker than
      <below> (default 25). Small dark spots (ear holes, grooves) stay solid.
  python3 -I tools/textures/relief.py halo <front> <depth> <out> [size] [spread_px] [cut] [hole_mask]
      The contact decal that goes on the wall behind a relief: a soft dark
      rim around the outline in the colors of the statue edge (moss stays
      green). It joins the statue to any wall. spread_px (default 48 at the
      front size) is the width of the rim. With a hole mask (relief.py hole)
      the opening stays clear.
  python3 -I tools/textures/relief.py patch <front> <edit> <out_front> <out_glow> [threshold] [grow_px]
      An image edit of the front view (for example glowing eyes) on the same
      mesh: copies only the parts that changed (mean color change above
      <threshold>, default 24, areas of 200 px or more, grown by <grow_px>,
      default 4) onto the original, with a soft edge. Writes the glow map
      (the changed parts, black elsewhere) for the emission of the material.
      Stops when the edit moved: the mesh comes from the old depth map.
"""
import importlib.util
import os
import sys

import numpy as np
from PIL import Image, ImageFilter

_spec = importlib.util.spec_from_file_location(
    "decal", os.path.join(os.path.dirname(os.path.abspath(__file__)), "decal.py"))
decal = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(decal)


def prep(front, depth, prefix, size=512, cut=60, blur=6):
    f = Image.open(front).convert("RGB")
    d = Image.open(depth).convert("L").resize(f.size, Image.BILINEAR)
    mask = (np.asarray(d) > cut).astype(np.uint8) * 255
    rgba = f.copy()
    rgba.putalpha(Image.fromarray(mask))
    filled = decal.bleed(rgba).convert("RGB").resize((size, size), Image.LANCZOS)
    out = f"{prefix}_{size}.png"
    filled.save(out, optimize=True)
    steep = f"{prefix}_steep_{size}.png"
    filled.filter(ImageFilter.GaussianBlur(blur)).save(steep, optimize=True)
    return out, steep


def halo(front, depth, out, size=512, spread=48, cut=60, hole_mask=None):
    f = Image.open(front).convert("RGB")
    d = Image.open(depth).convert("L").resize(f.size, Image.BILINEAR)
    mask = Image.fromarray((np.asarray(d) > cut).astype(np.uint8) * 255)
    rgba = f.copy()
    rgba.putalpha(mask)
    color = np.asarray(decal.bleed(rgba).convert("RGB").filter(ImageFilter.GaussianBlur(spread / 3)),
                      dtype=np.float32)
    color = color * 0.55  # damp, darker stone near the statue
    grown = mask.filter(ImageFilter.MaxFilter(int(spread // 2) * 2 + 1))
    a = np.asarray(grown.filter(ImageFilter.GaussianBlur(spread / 2)), dtype=np.float32) / 255.0
    a = np.clip(a * 1.15, 0, 1) ** 1.5 * 0.85
    if hole_mask:
        hm = Image.open(hole_mask).convert("L").resize(f.size, Image.BILINEAR)
        a = a * (1.0 - np.asarray(hm, dtype=np.float32) / 255.0)
    img = np.dstack([np.clip(color, 0, 255), a * 255]).astype(np.uint8)
    Image.fromarray(img, "RGBA").resize((size, size), Image.LANCZOS).save(out, optimize=True)
    return out


def hole(front, out, below=25):
    from collections import deque
    f = np.asarray(Image.open(front).convert("L"), dtype=np.float32)
    dark = f < below
    h, w = dark.shape
    lab = np.zeros(dark.shape, dtype=np.int32)
    best, best_n, k = 0, 0, 0
    for y0, x0 in zip(*np.nonzero(dark)):
        if lab[y0, x0]:
            continue
        k += 1
        lab[y0, x0] = k
        q, n = deque([(y0, x0)]), 0
        while q:
            y, x = q.popleft()
            n += 1
            for yy, xx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= yy < h and 0 <= xx < w and dark[yy, xx] and not lab[yy, xx]:
                    lab[yy, xx] = k
                    q.append((yy, xx))
        if n > best_n:
            best, best_n = k, n
    Image.fromarray(((lab == best) * 255).astype(np.uint8), "L").save(out, optimize=True)
    ys, xs = np.nonzero(lab == best)
    return {"pixels": int(best_n), "x": [int(xs.min()), int(xs.max())], "y": [int(ys.min()), int(ys.max())]}


def patch(front, edit, out_front, out_glow, threshold=24.0, grow=4, min_px=200):
    from scipy import ndimage
    a = np.asarray(Image.open(front).convert("RGB"), dtype=np.float32)
    b = np.asarray(Image.open(edit).convert("RGB").resize((a.shape[1], a.shape[0]), Image.LANCZOS), dtype=np.float32)
    diff = np.abs(a - b).mean(axis=2)
    changed = ndimage.binary_closing(diff > threshold, iterations=3)
    lab, n = ndimage.label(changed)
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1))
    keep = np.isin(lab, [i + 1 for i, s in enumerate(sizes) if s >= min_px])
    if not keep.any():
        raise SystemExit(f"relief.py patch: no change above {threshold} in an area of {min_px} px or more")
    hard = ndimage.binary_dilation(keep, iterations=grow)
    # The edit must not move: the mesh comes from the depth map of the original.
    ga, gb = a.mean(axis=2), b.mean(axis=2)
    inner = (slice(32, -32), slice(32, -32))
    err = {(dy, dx): float(np.abs(ga[inner] - np.roll(gb, (dy, dx), (0, 1))[inner])[~hard[inner]].mean())
           for dy in range(-3, 4) for dx in range(-3, 4)}
    shift = min(err, key=err.get)
    if shift != (0, 0):
        raise SystemExit(f"relief.py patch: the edit moved by {shift} px (rows, columns). Generate it again.")
    soft = np.asarray(Image.fromarray((hard * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(grow / 2)),
                      dtype=np.float32)[..., None] / 255
    Image.fromarray(np.clip(a * (1 - soft) + b * soft, 0, 255).astype(np.uint8)).save(out_front, optimize=True)
    Image.fromarray(np.clip(b * soft, 0, 255).astype(np.uint8)).save(out_glow, optimize=True)
    ys, xs = np.nonzero(keep)
    return {"areas": int(sum(1 for s in sizes if s >= min_px)), "pixels": int(keep.sum()),
            "box": [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())],
            "changeOutside": round(err[(0, 0)], 2)}


def main(argv):
    if len(argv) >= 5 and argv[1] == "prep":
        size = int(argv[5]) if len(argv) > 5 else 512
        cut = float(argv[6]) if len(argv) > 6 else 60
        blur = float(argv[7]) if len(argv) > 7 else 6
        for p in prep(argv[2], argv[3], argv[4], size, cut, blur):
            print(p)
        return 0
    if len(argv) >= 5 and argv[1] == "halo":
        a = argv[5:]
        print(halo(argv[2], argv[3], argv[4], int(a[0]) if a else 512,
                   float(a[1]) if len(a) > 1 else 48, float(a[2]) if len(a) > 2 else 60,
                   a[3] if len(a) > 3 else None))
        return 0
    if len(argv) >= 6 and argv[1] == "patch":
        a = argv[6:]
        print(patch(argv[2], argv[3], argv[4], argv[5], float(a[0]) if a else 24.0, int(a[1]) if len(a) > 1 else 4))
        return 0
    if len(argv) >= 4 and argv[1] == "hole":
        print(hole(argv[2], argv[3], float(argv[4]) if len(argv) > 4 else 25))
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
