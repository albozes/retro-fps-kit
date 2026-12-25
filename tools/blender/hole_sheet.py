"""Count the hole pixels of the renders of hole_view.py and make one sheet per weapon.

Usage (system Python with Pillow and NumPy, not Blender):
  python3 -I tools/blender/hole_sheet.py <folder> <name> [<name> ...]
Reads <folder>/<name>-holes-<view>.png, writes <folder>/<name>-holes.png and prints
the red pixels of each view. Red pixels are back faces seen through holes.
"""
import sys

import numpy as np
from PIL import Image

VIEWS = ["right", "left", "top", "front-left", "first-person", "bottom"]
TILE_W, TILE_H = 700, 420


def red_mask(rgb):
    r, g, b = (rgb[..., i].astype(int) for i in range(3))
    return (r > 140) & (g < 70) & (b < 70)


def sheet(folder, name):
    tiles, counts = [], {}
    for view in VIEWS:
        image = Image.open(f"{folder}/{name}-holes-{view}.png").convert("RGB")
        rgb = np.asarray(image)
        background = (np.abs(rgb.astype(int) - rgb[0, 0].astype(int)).sum(axis=2) < 12)
        counts[view] = int(red_mask(rgb).sum())
        ys, xs = np.where(~background)
        box = (max(xs.min() - 10, 0), max(ys.min() - 10, 0), min(xs.max() + 10, image.width), min(ys.max() + 10, image.height))
        tile = image.crop(box)
        scale = min(TILE_W / tile.width, TILE_H / tile.height)
        tiles.append(tile.resize((int(tile.width * scale), int(tile.height * scale))))
    out = Image.new("RGB", (2 * TILE_W + 30, 3 * TILE_H + 40), (90, 94, 102))
    for i, tile in enumerate(tiles):
        out.paste(tile, ((i % 2) * (TILE_W + 10) + 10, (i // 2) * (TILE_H + 10) + 10))
    out.save(f"{folder}/{name}-holes.png")
    return counts


if __name__ == "__main__":
    for weapon in sys.argv[2:]:
        print(weapon, sheet(sys.argv[1], weapon))
