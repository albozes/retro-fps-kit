"""Tools for tileable textures.

Needs Pillow (tested with 12.1.1).

Usage:
  python3 -I tools/textures/tile.py check <image> [--out <grid.png>] [--axis x|y|xy]
      Measures the edge seams and the large-scale brightness drift.
      Writes a 3 x 3 grid of the image, so a person can look for seams.
      Use --axis x for a strip that tiles only left to right (a trim band).
  python3 -I tools/textures/tile.py offset <image> <out> [x|y|xy]
      Shifts the image by half its width and height (wraps around).
      The hidden tile edges become a cross in the middle. Run it again to shift back.
      With x (or y), it shifts only along that axis (a sky or a trim band).
  python3 -I tools/textures/tile.py soften <image> <out> <x|y|xy> [band_px]
      Softens the tile edge in a narrow band (default 6 px). Use it only when
      the edge lies inside a mortar line or another soft gap. Otherwise
      repaint the cross with the offset method.
  python3 -I tools/textures/tile.py flatten <image> <out> [part]
      Removes large-scale brightness changes (high drift) and keeps the small
      detail. Divides each pixel by a wide blur (part of the shorter side,
      default 0.25). The blur wraps around the edges, so seams stay intact.
  python3 -I tools/textures/tile.py blendedges <image> <out> [part]
      Removes the wrap seams. Near each edge, fades into the half-offset copy
      of the image, where the content is continuous. part = band width as a
      part of the side (default 0.08). Use on organic textures only: hard
      shapes (bricks, tiles) show ghosts in the band.
  python3 -I tools/textures/tile.py resize <image> <out> <width> [height]
      Scales the image down with a Lanczos filter. Without <height>, the
      result is square. An alpha channel stays (decals).
  python3 -I tools/textures/tile.py split <sheet> <folder> <name> <name> ... [--size 512] [--inset 0.02]
      Cuts a sheet of 2 x 2 (4 names) or 3 x 3 (9 names) materials into tiles, row by row. One generated picture then
      gives four materials for one price. `inset` cuts the border of each cell away, because the lines between the cells
      are never exact. Each tile gets `blendedges`. For a hard pattern (a quilt), use --keep <name>: no blending.

Seam ratio: the mean color step along the tile edge line, divided by the
step of the strongest 1 % of lines inside the image (mortar lines, block
edges). At 1.0 or less, the edge is no stronger than a real line in the
texture. Above 1.5, a seam is probably visible.

Drift: the brightness range of a 4 x 4 grid of block means. A high drift
makes the repeat easy to see.
"""

import sys
from PIL import Image, ImageChops

SEAM_LIMIT = 1.5
DRIFT_LIMIT = 0.08


def _seam_ratio(img, axis):
    """Color step across the tile edge, compared with the strongest steps inside.

    For each pair of neighbor columns (axis x) or rows (axis y), take the mean
    color step along the full line. Mortar lines and block edges give strong
    lines inside the image. A seam is visible only when the edge line is
    stronger than the strong lines inside.
    """
    gray = img.convert("L")
    w, h = gray.size
    if axis == "x":
        diff = ImageChops.difference(gray, ImageChops.offset(gray, -1, 0)).convert("F")
        lines = list(diff.resize((w, 1), Image.Resampling.BOX).get_flattened_data())
    else:
        diff = ImageChops.difference(gray, ImageChops.offset(gray, 0, -1)).convert("F")
        lines = list(diff.resize((1, h), Image.Resampling.BOX).get_flattened_data())
    # Float means: whole gray levels hide the seam of a smooth image (a sky).
    edge = lines[-1]
    inside = sorted(lines[:-1])
    strong = inside[int(len(inside) * 0.99)]
    return edge / max(strong, 0.01)


def _drift(img, axes="xy"):
    """Brightness range of a grid of block means, as a fraction of 255.

    The grid has 4 blocks along each tiling axis and 1 block along an axis
    that does not tile (a sky is bright at the top and dark at the bottom).
    """
    size = (4 if "x" in axes else 1, 4 if "y" in axes else 1)
    small = img.convert("L").resize(size, Image.Resampling.BOX)
    values = list(small.tobytes())
    return (max(values) - min(values)) / 255.0


def check(path, out=None, axes="xy"):
    img = Image.open(path).convert("RGB")
    w, h = img.size
    ok = True
    for axis, name in (("x", "left-right"), ("y", "top-bottom")):
        if axis not in axes:
            continue
        ratio = _seam_ratio(img, axis)
        flag = "OK" if ratio <= SEAM_LIMIT else "SEAM"
        ok = ok and ratio <= SEAM_LIMIT
        print(f"{name} seam ratio: {ratio:.2f} ({flag})")
    drift = _drift(img, axes)
    flag = "OK" if drift <= DRIFT_LIMIT else "DRIFT"
    ok = ok and drift <= DRIFT_LIMIT
    print(f"brightness drift: {drift:.3f} ({flag})")
    if out:
        grid = Image.new("RGB", (w * 3, h * 3))
        for gx in range(3):
            for gy in range(3):
                grid.paste(img, (gx * w, gy * h))
        grid.save(out)
        print(f"grid: {out}")
    return ok


def offset(path, out, axes="xy"):
    img = Image.open(path).convert("RGB")
    w, h = img.size
    dx = w // 2 if "x" in axes else 0
    dy = h // 2 if "y" in axes else 0
    ImageChops.offset(img, dx, dy).save(out)


def soften(path, out, axes, band=6):
    """Blur a band around the tile edge, with a fade so the band has no hard border."""
    from PIL import ImageFilter

    img = Image.open(path).convert("RGB")
    w, h = img.size
    shifted = ImageChops.offset(img, w // 2, h // 2)
    blurred = shifted.filter(ImageFilter.GaussianBlur(band / 2))
    mask = Image.new("L", (w, h), 0)
    mpx = mask.load()
    for y in range(h):
        for x in range(w):
            d = w  # distance to the nearest edge line in the shifted image
            if "y" in axes:
                d = min(d, abs(y - h // 2))
            if "x" in axes:
                d = min(d, abs(x - w // 2))
            if d < band:
                mpx[x, y] = int(255 * (1 - d / band))
    result = Image.composite(blurred, shifted, mask)
    ImageChops.offset(result, w - w // 2, h - h // 2).save(out)


def flatten(path, out, part=0.25):
    from PIL import ImageFilter
    import numpy as np

    img = Image.open(path).convert("RGB")
    w, h = img.size
    tiled = Image.new("RGB", (w * 3, h * 3))
    for gx in range(3):
        for gy in range(3):
            tiled.paste(img, (gx * w, gy * h))
    radius = max(2, int(min(w, h) * part / 2))
    low = tiled.filter(ImageFilter.GaussianBlur(radius)).crop((w, h, 2 * w, 2 * h))
    a = np.asarray(img, dtype=np.float32)
    b = np.asarray(low, dtype=np.float32)
    lum = b.mean(axis=2, keepdims=True)  # brightness only, keep the local color
    res = a * (lum.mean() / np.maximum(lum, 1.0))
    Image.fromarray(res.clip(0, 255).astype(np.uint8), "RGB").save(out)


def blendedges(path, out, part=0.08):
    import numpy as np

    img = Image.open(path).convert("RGB")
    a = np.asarray(img, dtype=np.float32)
    h, w = a.shape[:2]
    b = np.roll(a, (h // 2, w // 2), axis=(0, 1))

    def ramp(n):
        band = max(2.0, n * part)
        d = np.minimum(np.arange(n) + 0.5, n - np.arange(n) - 0.5)
        t = np.clip(1.0 - d / band, 0.0, 1.0)
        return t * t * (3 - 2 * t)  # smoothstep

    mx = ramp(w)[None, :]
    my = ramp(h)[:, None]
    m = np.maximum(mx, my)[..., None]
    res = a * (1 - m) + b * m
    Image.fromarray(res.clip(0, 255).astype(np.uint8), "RGB").save(out)


def resize(path, out, width, height=None):
    img = Image.open(path)
    img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
    img.resize((width, height or width), Image.Resampling.LANCZOS).save(out)


def split(path, folder, names, size=512, inset=0.02, keep=()):
    import os

    side = {4: 2, 9: 3}.get(len(names))
    if side is None:
        raise SystemExit(f"{len(names)} names: a sheet has 4 or 9 materials.")
    img = Image.open(path).convert("RGB")
    w, h = img.width / side, img.height / side
    os.makedirs(folder, exist_ok=True)
    for i, name in enumerate(names):
        x, y = i % side, i // side
        cell = img.crop([round(v) for v in ((x + inset) * w, (y + inset) * h, (x + 1 - inset) * w, (y + 1 - inset) * h)])
        out = os.path.join(folder, name + ".png")
        cell.save(out)
        if name not in keep:
            blendedges(out, out)
        resize(out, out, size)
        print(out)


def main(argv):
    if len(argv) < 3:
        print(__doc__)
        return 2
    cmd = argv[1]
    if cmd == "check":
        out = argv[argv.index("--out") + 1] if "--out" in argv else None
        axes = argv[argv.index("--axis") + 1] if "--axis" in argv else "xy"
        if axes not in ("x", "y", "xy"):
            print("--axis must be x, y or xy")
            return 2
        return 0 if check(argv[2], out, axes) else 1
    if cmd == "offset" and len(argv) in (4, 5):
        offset(argv[2], argv[3], argv[4] if len(argv) == 5 else "xy")
        return 0
    if cmd == "soften" and len(argv) in (5, 6):
        soften(argv[2], argv[3], argv[4], int(argv[5]) if len(argv) == 6 else 6)
        return 0
    if cmd == "flatten" and len(argv) in (4, 5):
        flatten(argv[2], argv[3], float(argv[4]) if len(argv) == 5 else 0.25)
        return 0
    if cmd == "blendedges" and len(argv) in (4, 5):
        blendedges(argv[2], argv[3], float(argv[4]) if len(argv) == 5 else 0.08)
        return 0
    if cmd == "resize" and len(argv) in (5, 6):
        resize(argv[2], argv[3], int(argv[4]), int(argv[5]) if len(argv) == 6 else None)
        return 0
    if cmd == "split" and len(argv) > 4:
        import argparse

        ap = argparse.ArgumentParser(prog="tile.py split")
        ap.add_argument("sheet")
        ap.add_argument("folder")
        ap.add_argument("names", nargs="+")
        ap.add_argument("--size", type=int, default=512)
        ap.add_argument("--inset", type=float, default=0.02)
        ap.add_argument("--keep", action="append", default=[])
        a = ap.parse_args(argv[2:])
        split(a.sheet, a.folder, a.names, a.size, a.inset, a.keep)
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
