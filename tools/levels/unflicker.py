"""Remove z-fighting from the boxes of a bent grey map.

Two drawn faces in one plane that face the same way flicker in the game. This module moves the smaller face of each such
pair back by STEP. It changes only the drawn shape (`corners`, `drawTop`). The collision (`min`, `max`, `yaw`) stays.
packages/client/src/view/zFighting.test.ts checks the result on the triangles that the game draws.
"""
import math

STEP = 0.006        # meters that a face moves back
GAP = 0.005         # planes closer than this flicker
SMALL = 0.0005      # a smaller overlap does not count (square meters)
PASSES = 40


def outline(box):
    """[x, z] of the north-west, north-east, south-east and south-west corner."""
    if "corners" in box:
        return [tuple(c) for c in box["corners"]]
    (x0, _, z0), (x1, _, z1) = box["min"], box["max"]
    cx, cz, hx, hz = (x0 + x1) / 2, (z0 + z1) / 2, (x1 - x0) / 2, (z1 - z0) / 2
    c, s = math.cos(box.get("yaw", 0)), math.sin(box.get("yaw", 0))
    return [(cx + x * c + z * s, cz - x * s + z * c) for x, z in ((-hx, -hz), (hx, -hz), (hx, hz), (-hx, hz))]


def area(shape):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(shape, shape[1:] + shape[:1])) / 2


def clip(shape, by):
    out = list(shape)
    for a, b in zip(by, by[1:] + by[:1]):
        side = lambda p: (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
        new = []
        for last, now in zip(out[-1:] + out[:-1], out):
            p, q = side(last), side(now)
            if (p >= 0) != (q >= 0):
                t = p / (p - q)
                new.append((last[0] + (now[0] - last[0]) * t, last[1] + (now[1] - last[1]) * t))
            if q >= 0:
                new.append(now)
        out = new
        if not out:
            break
    return out


def plane(shape, i):
    """The outward normal, the distance and the end points of one side."""
    a, b = shape[i], shape[(i + 1) % 4]
    length = math.hypot(b[0] - a[0], b[1] - a[1])
    n = ((b[1] - a[1]) / length, -(b[0] - a[0]) / length)
    return n, n[0] * a[0] + n[1] * a[1], a, b


def push(shape, i, step):
    """Move side i inward. Its corners slide along the two neighbor sides, so the slices still meet."""
    n, _, a, b = plane(shape, i)
    before, after = shape[(i - 1) % 4], shape[(i + 2) % 4]
    out = list(shape)
    for k, corner, to in ((i, a, before), ((i + 1) % 4, b, after)):
        d = (to[0] - corner[0], to[1] - corner[1])
        t = step / -(d[0] * n[0] + d[1] * n[1])
        out[k] = (corner[0] + d[0] * t, corner[1] + d[1] * t)
    return out


def unflicker(boxes):
    """Returns the boxes with changed `corners` and `drawTop`, and the number of moved faces."""
    shapes = [outline(b) for b in boxes]
    tops = [b["max"][1] for b in boxes]
    near = []
    for i in range(len(boxes)):
        for k in range(i + 1, len(boxes)):
            if all(min(p[j] for p in shapes[i]) < max(p[j] for p in shapes[k]) + GAP
                   and min(p[j] for p in shapes[k]) < max(p[j] for p in shapes[i]) + GAP for j in (0, 1)):
                near.append((i, k))
    moved = set()
    for _ in range(PASSES):
        clean = True
        for i, k in near:
            if abs(tops[i] - tops[k]) < GAP and area(clip(shapes[i], shapes[k])) > SMALL:
                low = k if area(shapes[k]) <= area(shapes[i]) else i
                tops[low] -= STEP
                moved.add((low, "t"))
                clean = False
            bottom, top = max(boxes[i]["min"][1], boxes[k]["min"][1]), min(tops[i], tops[k])
            if top <= bottom:
                continue
            for p in range(4):
                for q in range(4):
                    n, d, a, b = plane(shapes[i], p)
                    m, e, c, f = plane(shapes[k], q)
                    if n[0] * m[0] + n[1] * m[1] < 0.9999 or abs(d - e) > GAP:
                        continue
                    along = lambda point: -n[1] * point[0] + n[0] * point[1]
                    one, two = sorted((along(a), along(b))), sorted((along(c), along(f)))
                    if (min(one[1], two[1]) - max(one[0], two[0])) * (top - bottom) <= SMALL:
                        continue
                    size = lambda j, ends: (ends[1] - ends[0]) * (tops[j] - boxes[j]["min"][1])
                    j, side = (k, q) if size(k, two) <= size(i, one) else (i, p)
                    shapes[j] = push(shapes[j], side, STEP)
                    moved.add((j, side))
                    clean = False
        if clean:
            break
    else:
        raise SystemExit(f"unflicker: some faces still lie in one plane after {PASSES} passes.")
    out = []
    for index, (box, shape, top) in enumerate(zip(boxes, shapes, tops)):
        sides = {side for j, side in moved if j == index}
        box = dict(box)
        if sides - {"t"}:
            box["corners"] = [[round(x, 4), round(z, 4)] for x, z in shape]
        if "t" in sides:
            box["drawTop"] = round(top, 4)
        out.append(box)
    return out, len(moved)
