"""Write the piece table of a level kit: the grid values and the COL_ boxes of each piece.

The layout tools in tools/levels/ read the table. They compose the sim collision
of a layout without Blender, so a grid plan can be measured before the blockout.

Source of truth: the kit file art/blender/kits/<kit>_kit.blend (built by
make_kit_<kit>.py). The table records the SHA-256 of that file.
When the kit file changes after that, the table is old.
Then open the kit file and run this script again.

Through the Blender MCP, with the kit file open:

    import runpy
    ns = runpy.run_path("<repo>/tools/blender/kit_table.py")
    result = ns["write"]("<kit>")

Output: game/data/kits/<kit>.json. Coordinates are Blender coordinates
(z up) in the local space of the piece.
"""
import hashlib
import json
import os
import runpy

import bpy

ENGINE, PROJECT, GAME = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))["PLACES"]
OUT_DIR = os.path.join(GAME, "data", "kits")


def _sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _round(v):
    return round(v + 0.0, 4)


def write(kit):
    blend = os.path.join(PROJECT, "art", "blender", "kits", f"{kit}_kit.blend")
    if os.path.abspath(bpy.data.filepath) != blend:
        raise RuntimeError(f"open {os.path.relpath(blend, PROJECT)} first (the open file is {bpy.data.filepath or 'unsaved'})")
    if bpy.data.is_dirty:
        raise RuntimeError("the kit file has unsaved changes: save it or revert it first")
    script = runpy.run_path(os.path.join(GAME, "tools", "blender", f"make_kit_{kit}.py"))
    pieces = {}
    prefix = f"kit_{kit}_"
    for coll in sorted(bpy.data.collections, key=lambda c: c.name):
        if not coll.name.startswith(prefix):
            continue
        boxes = []
        lo, hi = [1e9] * 3, [-1e9] * 3
        for o in sorted(coll.all_objects, key=lambda o: o.name):
            if o.type != "MESH":
                continue
            pts = [o.matrix_world @ v.co for v in o.data.vertices]
            if not pts:
                continue
            a = [min(p[i] for p in pts) for i in range(3)]
            b = [max(p[i] for p in pts) for i in range(3)]
            if o.name.startswith("COL_"):
                boxes.append({"kind": o.get("kind", "wall"),
                              "min": [_round(x) for x in a], "max": [_round(x) for x in b]})
            else:
                lo = [min(lo[i], a[i]) for i in range(3)]
                hi = [max(hi[i], b[i]) for i in range(3)]
        pieces[coll.name[len(prefix):]] = {
            "boxes": boxes,
            "bounds": {"min": [_round(x) for x in lo], "max": [_round(x) for x in hi]} if lo[0] < 1e9 else None,
        }
    if not pieces:
        raise RuntimeError(f"no collections named {prefix}* in the open file")
    data = {
        "kit": kit,
        "source": os.path.relpath(blend, PROJECT),
        "sourceSha256": _sha256(blend),
        "grid": {"tile": script["TILE"], "sub": script["SUB"], "story": script["STORY"], "wallHalfThickness": script["HALF_T"]},
        "pieces": pieces,
    }
    os.makedirs(OUT_DIR, exist_ok=True)
    out = os.path.join(OUT_DIR, f"{kit}.json")
    tmp = out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1)
        f.write("\n")
    os.replace(tmp, out)
    return {"file": os.path.relpath(out, PROJECT), "pieces": len(pieces),
            "boxes": sum(len(p["boxes"]) for p in pieces.values())}
