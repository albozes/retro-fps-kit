"""Find the stone blocks in a tileable block-wall texture.

Needs Pillow and numpy.

Usage:
  python3 -I tools/textures/blocks.py find <image> <out.json> [--overlay <png>]
      Finds the mortar rows (dark horizontal lines) and, in each row, the
      vertical joints. Writes the block rectangles as a block map. The
      overlay shows the found blocks on the image: check it.
  python3 -I tools/textures/blocks.py fit <blocks.json> <image>
      Checks that an image has its joints where a block map says. For each
      joint segment: the darkness of the joint against the stone at 20 to
      35 px on both sides (ratio, lower is a clearer joint). A wall texture
      variant passes when its worst ratio is below 0.85. Use this test for
      variants: `find` can split a dark block at its painted shading.
  python3 -I tools/textures/blocks.py steps <image> <out.json>
      For a stair texture: each row is one step, painted with a light top
      (tread), a nose line and a darker front (riser). Finds the joints and
      the nose line of each row. The kit maps the riser below the nose and
      the tread above it, so the painted nose lies on the real step nose.
  python3 -I tools/textures/blocks.py compare <a.json> <b.json>
      Compares two block maps. A theme variant of a wall texture must keep
      the block layout of the original, because the kit pieces push single
      stones out of the wall at the block positions of the map.
  python3 -I tools/textures/blocks.py client [--check]
      Writes game/data/view/stoneBlocks.json from the block map and
      art/themes/*.json: the block rectangles and the theme materials that use
      the layout. The game mixes the block pictures with it
      (packages/client/src/view/stoneBlocks.ts). Run it after a change of the
      block map or of a wall texture in a theme. --check only compares.

Block map (JSON):
  "size": image size in px.
  "blocks": [{"u0", "u1", "v0", "v1"}] in UV units of one tile, v up
  (Blender convention). A block that crosses the left or right edge has
  u1 > 1 (it continues in the next tile). A block that crosses the top or
  bottom edge has v1 > 1. Joint centers are the block limits.

The kit script (the script of the kit) reads the map of the
preview wall texture to place the pushed-out stones.
"""

import json
import os
import runpy
import sys

import numpy as np
from PIL import Image, ImageDraw


def _smooth_wrap(p, k):
    pad = k // 2
    q = np.concatenate([p[-pad:], p, p[:pad]])
    return np.convolve(q, np.ones(k) / k, mode="valid")


def _minima(p, min_gap, depth):
    """Positions of the dark lines in a wrapping profile: local minima that
    are `depth` below the median and at least `min_gap` apart."""
    n = len(p)
    med = np.median(p)
    cand = [i for i in range(n) if p[i] <= p[i - 1] and p[i] <= p[(i + 1) % n] and p[i] < med - depth]
    cand.sort(key=lambda i: p[i])
    out = []
    for i in cand:
        if all(min(abs(i - j), n - abs(i - j)) >= min_gap for j in out):
            out.append(i)
    return sorted(out)


def find(path, min_row=0.12, min_block=0.12):
    img = Image.open(path).convert("L")
    a = np.asarray(img, dtype=float)
    h, w = a.shape
    rows = _minima(_smooth_wrap(a.mean(axis=1), 9), int(min_row * h), 20)
    blocks = []
    for k, y0 in enumerate(rows):
        y1 = rows[(k + 1) % len(rows)]
        if y1 <= y0:
            y1 += h
        band = (y1 - y0)
        # Read the joints in the middle of the band: the top and bottom of a
        # block have painted bevels that look like joints.
        # The median over the rows: a joint is dark in each row, a crack or a
        # painted shadow only in some.
        ys = [(y0 + int(band * t)) % h for t in np.linspace(0.2, 0.8, 48)]
        cols = _smooth_wrap(np.median(a[ys], axis=0), 7)
        joints = _minima(cols, int(min_block * w), 25)
        for m, x0 in enumerate(joints):
            x1 = joints[(m + 1) % len(joints)]
            if x1 <= x0:
                x1 += w
            # image y runs down, UV v runs up
            blocks.append({
                "u0": round(x0 / w, 4), "u1": round(x1 / w, 4),
                "v0": round(1 - y1 / h, 4), "v1": round(1 - y0 / h, 4),
                "px": [x0, y0, x1, y1],
            })
    # v0 < 0 for a block across the bottom edge: shift it up one tile
    for b in blocks:
        if b["v0"] < 0:
            b["v0"] = round(b["v0"] + 1, 4)
            b["v1"] = round(b["v1"] + 1, 4)
    return {"image": path, "size": [w, h], "rows": rows, "blocks": blocks}


def overlay(path, data, out):
    img = Image.open(path).convert("RGB")
    w, h = img.size
    big = Image.new("RGB", (w * 2, h * 2))
    for i in range(2):
        for j in range(2):
            big.paste(img, (i * w, j * h))
    d = ImageDraw.Draw(big)
    for n, b in enumerate(data["blocks"]):
        x0, y0, x1, y1 = b["px"]
        d.rectangle((x0 + 4, y0 + 4, x1 - 4, y1 - 4), outline=(255, 0, 255), width=4)
        d.text((x0 + 14, y0 + 12), str(n), fill=(255, 0, 255))
    big.save(out)


def steps(path, min_row=0.12):
    a = np.asarray(Image.open(path).convert("L"), dtype=float)
    h, w = a.shape
    prof = _smooth_wrap(np.median(a, axis=1), 5)
    rows = _minima(prof, int(min_row * h), 20)
    out = []
    for k, y0 in enumerate(rows):
        y1 = rows[(k + 1) % len(rows)]
        if y1 <= y0:
            y1 += h
        band = y1 - y0
        # The nose: the strongest step from light (above) to dark (below),
        # away from the joints at both ends of the row.
        ys = np.arange(y0 + int(0.15 * band), y1 - int(0.2 * band))
        d = prof[(ys + 6) % h] - prof[(ys - 6) % h]
        yn = int(ys[int(np.argmin(d))])
        # image y runs down, UV v runs up: v0 is the bottom joint of the row
        out.append({"v0": round(1 - y1 / h, 4), "v_nose": round(1 - yn / h, 4), "v1": round(1 - y0 / h, 4),
                    "px": [y0, yn, y1], "nose_part": round((y1 - yn) / band, 3)})
    for r in out:
        if r["v0"] < 0:
            for key in ("v0", "v_nose", "v1"):
                r[key] = round(r[key] + 1, 4)
    out.sort(key=lambda r: r["v0"])
    return {"image": path, "size": [w, h], "rows": out}


def _iou(a, b):
    best = 0.0
    for du in (-1, 0, 1):
        for dv in (-1, 0, 1):
            iu = max(0.0, min(a["u1"], b["u1"] + du) - max(a["u0"], b["u0"] + du))
            iv = max(0.0, min(a["v1"], b["v1"] + dv) - max(a["v0"], b["v0"] + dv))
            inter = iu * iv
            ua = (a["u1"] - a["u0"]) * (a["v1"] - a["v0"]) + (b["u1"] - b["u0"]) * (b["v1"] - b["v0"]) - inter
            best = max(best, inter / ua if ua else 0.0)
    return best


def compare(a, b):
    """For each block of a: the best overlap (intersection over union) with a block of b."""
    scores = [max(_iou(x, y) for y in b["blocks"]) for x in a["blocks"]]
    return {"blocks_a": len(a["blocks"]), "blocks_b": len(b["blocks"]),
            "min_iou": round(min(scores), 3), "mean_iou": round(sum(scores) / len(scores), 3)}


def _lum_wrap(a, ys, xs):
    h, w = a.shape
    return a[np.ix_([y % h for y in ys], [x % w for x in xs])]


def fit(data, path):
    a = np.asarray(Image.open(path).convert("L"), dtype=float)
    ratios = []
    for b in data["blocks"]:
        x0, y0, x1, y1 = b["px"]
        # vertical joint at x1, over the middle of the row
        ys = list(range(y0 + (y1 - y0) // 5, y1 - (y1 - y0) // 5))
        j = np.median(_lum_wrap(a, ys, range(x1 - 6, x1 + 7)).min(axis=1))
        side = np.median(np.concatenate([_lum_wrap(a, ys, range(x1 - 35, x1 - 19)).mean(axis=1),
                                         _lum_wrap(a, ys, range(x1 + 20, x1 + 36)).mean(axis=1)]))
        ratios.append(("v", x1, y0, round(float(j / side), 3)))
        # horizontal joint at y0, over the middle of the block
        xs = list(range(x0 + (x1 - x0) // 5, x1 - (x1 - x0) // 5))
        j = np.median(_lum_wrap(a, range(y0 - 6, y0 + 7), xs).min(axis=0))
        side = np.median(np.concatenate([_lum_wrap(a, range(y0 - 35, y0 - 19), xs).mean(axis=0),
                                         _lum_wrap(a, range(y0 + 20, y0 + 36), xs).mean(axis=0)]))
        ratios.append(("h", x0, y0, round(float(j / side), 3)))
    worst = max(ratios, key=lambda r: r[3])
    return {"joints": len(ratios), "worst": worst, "mean": round(sum(r[3] for r in ratios) / len(ratios), 3),
            "pass": worst[3] < 0.85}


ENGINE, PROJECT, GAME = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))["PLACES"]
CLIENT_FILE = os.path.join(GAME, "data", "view", "stoneBlocks.json")
BUDGETS = os.path.join(GAME, "data", "budgets.json")


def client_text():
    with open(BUDGETS, encoding="utf-8") as f:
        walls = json.load(f).get("blockWalls")
    if walls is None:
        raise SystemExit("data/budgets.json has no blockWalls: the layout (a block map) and the families (texture folders that keep it).")
    # A theme slot with a texture of a family joins on its own.
    with open(os.path.join(PROJECT, walls["layout"]), encoding="utf-8") as f:
        data = json.load(f)
    w, h = data["size"]
    rects = [[round(v / s, 5) for v, s in zip(b["px"], (w, h, w, h))] for b in data["blocks"]]
    materials = []
    folder = os.path.join(PROJECT, "art", "themes")
    for name in sorted(os.listdir(folder)):
        if not name.endswith(".json"):
            continue
        with open(os.path.join(folder, name), encoding="utf-8") as f:
            theme = json.load(f)
        for slot, entry in theme["slots"].items():
            if os.path.basename(os.path.dirname(entry["texture"])) in walls["families"]:
                materials.append(f"{slot}__{theme['name']}")
    out = {"_": "Generated by blocks.py client (tools/textures of the kit). Do not edit. Rectangles: left, top, right, bottom in parts of the texture.",
           "materials": materials, "blocks": rects}
    return json.dumps(out, indent=1) + "\n"


def main(argv):
    if argv and argv[0] == "client":
        text = client_text()
        if "--check" in argv:
            with open(CLIENT_FILE, encoding="utf-8") as f:
                same = f.read() == text
            print("stoneBlocks.json is current" if same else "stoneBlocks.json is stale: run blocks.py client")
            return 0 if same else 1
        with open(CLIENT_FILE + ".tmp", "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(CLIENT_FILE + ".tmp", CLIENT_FILE)
        print(CLIENT_FILE)
        return 0
    if len(argv) >= 3 and argv[0] == "find":
        data = find(argv[1])
        if "--overlay" in argv:
            overlay(argv[1], data, argv[argv.index("--overlay") + 1])
        with open(argv[2], "w", encoding="utf-8") as f:
            json.dump(data, f, indent=1)
        print(json.dumps({"rows": data["rows"], "blocks": len(data["blocks"])}))
        return 0
    if len(argv) == 3 and argv[0] == "steps":
        data = steps(argv[1])
        with open(argv[2], "w", encoding="utf-8") as f:
            json.dump(data, f, indent=1)
        print(json.dumps([(r["px"], r["nose_part"]) for r in data["rows"]]))
        return 0
    if len(argv) == 3 and argv[0] == "fit":
        with open(argv[1], encoding="utf-8") as f:
            data = json.load(f)
        result = fit(data, argv[2])
        print(json.dumps(result))
        return 0 if result["pass"] else 1
    if len(argv) == 3 and argv[0] == "compare":
        with open(argv[1], encoding="utf-8") as f:
            a = json.load(f)
        with open(argv[2], encoding="utf-8") as f:
            b = json.load(f)
        print(json.dumps(compare(a, b)))
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
