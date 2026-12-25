"""Prepare a 360-degree equirectangular sky for the game.

Needs Pillow (tested with 12.1.1) and numpy (tested with 2.4.6).

Usage:
  python3 -I tools/textures/sky.py horizon <image>
      Prints the row of the horizon: the strongest change from bright sky
      to dark ground, searched in the middle 20 % of the image.
  python3 -I tools/textures/sky.py fit <image> <out> <width> [horizon_row]
      Scales the image to <width> x <width>/2 (2:1). The horizon row goes to
      the exact vertical center: the part above it and the part below it
      are scaled apart. Without [horizon_row], the row comes from `horizon`.
  python3 -I tools/textures/sky.py pole <image> <out> [part]
      Fades the top and the bottom <part> of the image (default 0.04) to the
      mean color of the first and last row. Without this step, the sky
      dome shows a pinch at each pole.

Seam: check the left-right seam with `tile.py check <image> --axis x`.
Fix it with `tile.py offset <image> <out> x`, a repaint of the middle
strip, and `tile.py offset` again.
"""

import sys

import numpy as np
from PIL import Image


def horizon(path):
    a = np.asarray(Image.open(path).convert("L"), dtype=np.float32)
    row = a.mean(axis=1)
    step = row[:-6] - row[6:]  # bright above, dark below
    h = a.shape[0]
    lo, hi = int(h * 0.4), int(h * 0.6)
    return lo + int(np.argmax(step[lo:hi])) + 3


def fit(path, out, width, row=None):
    img = Image.open(path).convert("RGB")
    w, h = img.size
    row = horizon(path) if row is None else row
    half = width // 2 // 2
    top = img.crop((0, 0, w, row)).resize((width, half), Image.Resampling.LANCZOS)
    bottom = img.crop((0, row, w, h)).resize((width, half), Image.Resampling.LANCZOS)
    result = Image.new("RGB", (width, half * 2))
    result.paste(top, (0, 0))
    result.paste(bottom, (0, half))
    result.save(out)
    print(f"{out}: {width} x {half * 2}, horizon row {row} of {h} -> {half}")


def pole(path, out, part=0.04):
    a = np.asarray(Image.open(path).convert("RGB"), dtype=np.float32)
    h = a.shape[0]
    n = max(2, int(h * part))
    for rows, edge in ((range(n), 0), (range(h - 1, h - 1 - n, -1), h - 1)):
        flat = a[edge].mean(axis=0)
        for k, y in enumerate(rows):
            t = (1 - k / n) ** 2  # 1 at the pole, 0 at the end of the band
            a[y] = a[y] * (1 - t) + flat * t
    Image.fromarray(a.clip(0, 255).astype(np.uint8), "RGB").save(out)
    print(f"{out}: poles faded over {n} rows")


def main(argv):
    if len(argv) == 3 and argv[1] == "horizon":
        print(horizon(argv[2]))
        return 0
    if len(argv) in (5, 6) and argv[1] == "fit":
        fit(argv[2], argv[3], int(argv[4]), int(argv[5]) if len(argv) == 6 else None)
        return 0
    if len(argv) in (4, 5) and argv[1] == "pole":
        pole(argv[2], argv[3], float(argv[4]) if len(argv) == 5 else 0.04)
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
