"""Find faces that the player sees from behind (flipped normals or holes) in the game files of a stage.

From each eye point, rays go out in all directions. A ray whose first hit is a face that looks away from the eye
counts as a back face. The game does not draw single-sided back faces, so the player sees through them.

Use: python3 -I tools/levels/backfaces.py <stage>_instances.json [--file extra.glb ...] --eyes eyes.json [--rays 600]
     [--json out.json]
eyes.json: a list of [x, y, z] in game coordinates.
"""
import argparse
import json
import math
import os
import sys
from collections import defaultdict

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import zfight_glb as zf  # noqa: E402


def double_sided(paths):
    out = set()
    for path in paths:
        doc, _ = zf.read_glb(path)
        out |= {m.get("name") for m in doc.get("materials", []) if m.get("doubleSided")}
    return out


def directions(count):
    golden = math.pi * (3 - math.sqrt(5))
    out = []
    for i in range(count):
        y = 1 - 2 * (i + 0.5) / count
        r = math.sqrt(1 - y * y)
        out.append((math.cos(golden * i) * r, y, math.sin(golden * i) * r))
    return np.array(out)


def main(argv):
    ap = argparse.ArgumentParser()
    ap.add_argument("instances")
    ap.add_argument("--file", action="append", default=[])
    ap.add_argument("--eyes", required=True)
    ap.add_argument("--rays", type=int, default=600)
    ap.add_argument("--json")
    ap.add_argument("--inside", type=float, default=0.15,
                    help="an eye with more back-face hits than this share stands inside a closed mesh and is ignored")
    args = ap.parse_args(argv)
    faces = zf.instance_triangles(args.instances)
    for path in args.file:
        faces += zf.triangles(path)
    base = os.path.dirname(args.instances)
    files = {os.path.join(base, g["file"]) for g in json.load(open(args.instances))["groups"]} | set(args.file)
    both = double_sided(files)
    names = [f"{m}/{mat}" for m, mat, _ in faces]
    two = np.array([mat in both for _, mat, _ in faces])
    p = np.array([pts for _, _, pts in faces], dtype=np.float64)
    v0, e1, e2 = p[:, 0], p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]
    normal = np.cross(e1, e2)
    normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-12)
    dirs = directions(args.rays)
    eyes = json.load(open(args.eyes))
    seen = defaultdict(lambda: [0, 0, None])   # triangle -> [back hits, eyes, nearest eye]
    rays = 0
    ignored = []
    for eye in eyes:
        o = np.array(eye, dtype=np.float64)
        s = o - v0
        found = []
        for d in dirs:
            h = np.cross(d, e2)
            a = np.einsum("ij,ij->i", e1, h)
            ok = np.abs(a) > 1e-12
            f = np.where(ok, 1.0 / np.where(ok, a, 1.0), 0.0)
            u = f * np.einsum("ij,ij->i", s, h)
            q = np.cross(s, e1)
            v = f * (q @ d)
            t = f * np.einsum("ij,ij->i", e2, q)
            hit = ok & (u >= 0) & (v >= 0) & (u + v <= 1) & (t > 1e-4)
            rays += 1
            if not hit.any():
                continue
            i = int(np.argmin(np.where(hit, t, np.inf)))
            if two[i] or normal[i] @ d <= 0:
                continue
            found.append((i, float(t[i]), d))
        if len(found) > args.inside * len(dirs):
            ignored.append(eye)
            continue
        for i, dist, d in found:
            rec = seen[i]
            rec[0] += 1
            if rec[2] is None or dist < rec[2][0]:
                rec[2] = (dist, eye, (o + d * dist).tolist())
    groups = defaultdict(lambda: {"hits": 0, "triangles": 0, "nearest": None})
    for i, (count, _, near) in seen.items():
        g = groups[names[i]]
        g["hits"] += count
        g["triangles"] += 1
        if g["nearest"] is None or near[0] < g["nearest"][0]:
            g["nearest"] = near
    print(f"{len(faces)} triangles, {len(eyes)} eyes, {rays} rays, {sum(g['hits'] for g in groups.values())} back-face hits "
          f"({100 * sum(g['hits'] for g in groups.values()) / max(rays, 1):.2f} %), {len(ignored)} eyes inside a mesh: "
          f"{[[round(v, 1) for v in e] for e in ignored]}")
    for name, g in sorted(groups.items(), key=lambda kv: -kv[1]["hits"]):
        d, eye, at = g["nearest"]
        print(f"{g['hits']:6d} hits {g['triangles']:5d} tris  {name}  nearest {d:.1f} m at "
              f"{','.join(f'{x:.2f}' for x in at)} from {','.join(f'{x:.2f}' for x in eye)}")
    if args.json:
        json.dump([{"triangle": i, "name": names[i], "hits": c, "at": near[2], "eye": near[1], "distance": near[0],
                    "points": p[i].tolist()} for i, (c, _, near) in seen.items()], open(args.json, "w"))


if __name__ == "__main__":
    main(sys.argv[1:])
