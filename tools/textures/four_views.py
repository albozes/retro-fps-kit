"""Compare the figure boxes of two 2x2 four-view sheets (front, right, back, left).

Usage: python3 -I tools/textures/four_views.py <sheet> [--ref <reference sheet>] [--tolerance 0.02]

For each quarter it finds the figure (pixels that differ from the background in the
top-left corner) and prints its top, bottom, height and width on a 1024 px grid.
With --ref it compares height and width to the reference sheet and exits with code 1
when a value differs by more than the tolerance. Use the first approved sheet of the game as the reference
for a new character, so the shared clips fit.
"""
import argparse
import sys

import numpy as np
from PIL import Image

VIEWS = [("front", 0, 0), ("right", 0, 1), ("back", 1, 0), ("left", 1, 1)]
SIZE = 1024
THRESHOLD = 40


def boxes(path):
    a = np.asarray(Image.open(path).convert("RGB").resize((SIZE, SIZE))).astype(int)
    bg = np.median(a[:20, :20].reshape(-1, 3), axis=0)
    mask = np.abs(a - bg).sum(2) > THRESHOLD
    half = SIZE // 2
    out = {}
    for name, r, c in VIEWS:
        q = mask[r * half:(r + 1) * half, c * half:(c + 1) * half]
        ys, xs = np.nonzero(q)
        if len(ys) == 0:
            sys.exit(f"{path}: no figure in the {name} quarter")
        top, bottom = int(ys.min()), int(ys.max())
        if top == 0 or bottom == half - 1 or xs.min() == 0 or xs.max() == half - 1:
            print(f"WARNING {name}: the figure touches the quarter edge, the split may cut it")
        out[name] = {"top": top, "bottom": bottom, "height": bottom - top, "width": int(xs.max() - xs.min())}
    return out


def main():
    p = argparse.ArgumentParser()
    p.add_argument("sheet")
    p.add_argument("--ref")
    p.add_argument("--tolerance", type=float, default=0.02)
    args = p.parse_args()
    b = boxes(args.sheet)
    r = boxes(args.ref) if args.ref else None
    bad = False
    for name, _, _ in VIEWS:
        v = b[name]
        line = f"{name:6} top {v['top']:3} bottom {v['bottom']:3} height {v['height']:3} width {v['width']:3}"
        if r:
            dh = v["height"] / r[name]["height"] - 1
            dw = v["width"] / r[name]["width"] - 1
            line += f"   vs ref: height {dh:+.1%} width {dw:+.1%}"
            if abs(dh) > args.tolerance or abs(dw) > args.tolerance:
                line += "  FAIL"
                bad = True
        print(line)
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
