#!/usr/bin/env python3
"""Write a plain grey, playable level from a layout file. No Blender is needed.

The game draws a level without a model from its collision boxes (levelView.ts).
This tool gives each box a plain color: grey for the building, the layout color
for each `block`. The level file has the same form as `write_collision` in
tools/blender/level_kit.py, so a later Blender build replaces it.

    python3 -I tools/levels/greybox.py docs/levels/<id>.layout            # writes game/data/levels/<id>.json
    python3 -I tools/levels/greybox.py docs/levels/<id>.layout --check    # fails when the file is older than the layout

Add a new level to the list in game/data/levels.ts.

When one area after the other gets its art, the optional file docs/levels/<id>.art.json
names the model of each finished area and the sky. The collision stays the same. The game
hides the grey boxes inside a finished area (`art` on a box) and draws the model there.
"""
import argparse
import importlib.util
import json
import math
import os
import runpy
import sys

ENGINE, PROJECT, GAME = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))["PLACES"]

HERE = os.path.dirname(os.path.abspath(__file__))
LEVELS = os.path.join(GAME, "data", "levels")

# Plain greys. The floor has two close greys, one for each cell, so the speed and the distance are visible.
FLOORS = ("#6c6f73", "#75787c")
PIECE_COLORS = {"floor": None, "wall": "#a5a8a8", "stairs": "#8d8f8a", "steps": "#8d8f8a", "terrace": "#7f8785"}
OTHER_PIECE = "#b4b4ac"
# The far edge of an area that the player only looks at. It stands for darkness until the map has fog.
DARK_AREAS = {"Dark road"}
DARK = "#15171b"
# A plain night sky. A painted sky and its trees belong to one theme, so a grey level does not show them.
SKY = "#1c2740"
# Blocks with these names are bars with gaps (a railing, a fence): solid for bodies. Players see and shoot through.
BARS = ("fence_", "gate_locked")
# Collision without a shape of its own (a block with `invisible`).
PLAIN = "#a5a8a8"


def unflicker(boxes):
    spec = importlib.util.spec_from_file_location("kit_unflicker", os.path.join(HERE, "unflicker.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.unflicker(boxes)[0]


def load_layout():
    spec = importlib.util.spec_from_file_location("kit_layout", os.path.join(HERE, "layout.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def piece_color(placement, names):
    piece = placement["piece"]
    if piece.startswith("floor"):
        return FLOORS[(round(placement["x"] / 3) + round(placement["y"] / 3)) % 2]
    if names.get(placement["area"]) in DARK_AREAS:
        return DARK
    return next((color for key, color in PIECE_COLORS.items() if color and piece.startswith(key)), OTHER_PIECE)


def zone(L, marker):
    a, b = L.to_sim(*marker["world"]["min"]), L.to_sim(*marker["world"]["max"])
    return {"min": [min(p, q) for p, q in zip(a, b)], "max": [max(p, q) for p, q in zip(a, b)]}


def load_art(layout_path):
    path = os.path.splitext(layout_path)[0] + ".art.json"
    if not os.path.exists(path):
        return {"parts": []}
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def straight(box, bend):
    """The box on the straight layout. The spaces of a finished area are straight too, so a bent map needs no turned spaces."""
    if not bend:
        return box
    (x0, y0, z0), (x1, y1, z1) = box["min"], box["max"]
    x, y = bend.straight((x0 + x1) / 2, -(z0 + z1) / 2)
    wide = (x1 - x0) / 2 / (bend.stretch(x, y) if "corners" in box else 1)
    return {"min": [x - wide, y0, -y - (z1 - z0) / 2], "max": [x + wide, y1, -y + (z1 - z0) / 2]}


def in_part(box, parts):
    center = [(a + b) / 2 for a, b in zip(box["min"], box["max"])]
    return any(all(lo < c < hi for lo, c, hi in zip(low, center, high)) for part in parts for low, high in part["spaces"])


SIDES = (("e", 0, 1), ("w", 0, -1), ("t", 1, 1), ("b", 1, -1), ("s", 2, 1), ("n", 2, -1))
WALL_HALF = 0.3      # a finished wall stands this near to the middle of its grey wall


def covered_sides(box, parts):
    """The sides of a visible box that the walls of a finished area cover. The game does not draw them. The other sides of such a wall
    still close the unfinished hall behind it."""
    center = [(a + b) / 2 for a, b in zip(box["min"], box["max"])]
    sides = []
    for name, axis, sign in SIDES:
        point = list(center)
        point[axis] = (box["max"] if sign > 0 else box["min"])[axis] + sign * 0.02
        if any(low[1] < point[1] < high[1] and all(low[k] - WALL_HALF < point[k] < high[k] + WALL_HALF for k in (0, 2))
               for part in parts for low, high in part["spaces"]):
            sides.append(name)
    return sides


def greybox(path):
    L = load_layout()
    plan, base = L.build(path)
    kit = L.load_kit(plan["kit"])
    names = {a["letter"]: a["name"] for a in plan["areas"]}
    # collision() lists the boxes of the placements first, then the solid blocks, both in plan order.
    colors = [piece_color(p, names) for p in plan["placements"] for _ in kit["pieces"][p["piece"]]["boxes"]]
    blocks = [m for m in plan["markers"] if m["type"] == "block"]
    colors += [PLAIN if m.get("invisible") else m["color"] for m in blocks if m["collide"]]
    solid = [m for m in blocks if m["collide"]]
    kinds = [None] * (len(colors) - len(solid)) + ["bars" if m["name"].startswith(BARS) else None for m in solid]
    if base.get("source"):  # a bent map: one straight box gives some turned slices
        colors, kinds = [colors[i] for i in base["source"]], [kinds[i] for i in base["source"]]
    if len(colors) != len(base["boxes"]):
        raise SystemExit(f"{len(colors)} colors for {len(base['boxes'])} boxes: collision() in layout.py has changed.")
    for box, kind in zip(base["boxes"], kinds):
        if kind:
            box["kind"] = kind
    art = load_art(path)

    bend = L.load_bend().of_layout(L.parse(open(path, encoding="utf-8").read()), plan["grid"]["tile"])

    def shown(box):
        flat = straight(box, bend)
        if in_part(flat, art["parts"]):
            return {**box, "art": True}
        covered = covered_sides(flat, art["parts"])
        return {**box, "covered": covered} if covered else box

    look = {"sky": art["sky"]} if art.get("sky") else {"skyColor": SKY}
    if art["parts"]:
        look["parts"] = [part["model"] for part in art["parts"]]
    if art.get("actors"):          # "layout": the part models hold no actors, the game takes them from the enemies with an action
        look["actors"] = art["actors"]
    level = {"id": base["id"], **look,
             "boxes": [shown({**box, "color": color}) for box, color in zip(base["boxes"], colors)],
             "spawns": base["spawns"],
             "enemies": [], "targets": []}
    decor = [shown({"kind": "decor", **zone(L, m), "color": m["color"], **({"yaw": round(math.radians(m["turn"]), 6)} if m.get("turn") else {})}) for m in blocks if not m["collide"]]
    if base.get("source"):
        # The slices of a bent map end in the planes of their neighbors. The grid of a straight map has no such overlaps in view.
        drawn = unflicker(level["boxes"] + decor)
        level["boxes"], decor = drawn[:len(level["boxes"])], drawn[len(level["boxes"]):]
    lamps = []
    for m in plan["markers"]:
        if m["type"] == "lamp":
            lamp = {"position": L.to_sim(*m["world"]), "color": m["color"], "power": m["power"], "range": m["range"]}
            # In a finished area, the art shows the lamp (`LAMP_`). "lamps": "layout" in the art file: the game shows it.
            lamps.append({**lamp, "art": True} if art.get("lamps") != "layout" and in_part({"min": lamp["position"], "max": lamp["position"]}, art["parts"]) else lamp)
        if m["type"] == "enemy":
            enemy = {"name": m["object"], "position": L.to_sim(*m["world"]),
                     "yaw": round(math.radians(m["facing"]), 6), "character": m["character"]}
            if m.get("action"):
                enemy["action"] = m["action"]
            if m.get("style"):
                enemy["style"] = m["style"]
            level["enemies"].append(enemy)
        elif m["type"] == "target":
            level["targets"].append({"name": m["object"], **zone(L, m)})
        elif m["type"] == "weapon":
            level.setdefault("weaponSpots", []).append({"name": m["object"], "position": L.to_sim(*m["world"]),
                                                        "yaw": round(math.radians(m["facing"]), 6), "weapon": m["weapon"], **({"bare": True} if m["bare"] else {})})
        elif m["type"] == "crate":
            level.setdefault("luckyCrates", []).append({"name": m["object"], "position": L.to_sim(*m["world"]),
                                                        "yaw": round(math.radians(m["facing"]), 6)})
        elif m["type"] == "restore":
            level.setdefault("restores", []).append({"name": m["object"], "position": L.to_sim(*m["world"]),
                                                      "yaw": round(math.radians(m["facing"]), 6), "item": m["item"]})
        elif m["type"] == "ammo":
            level.setdefault("ammoBoxes", []).append({"name": m["object"], "position": L.to_sim(*m["world"]),
                                                       "yaw": round(math.radians(m["facing"]), 6), "ammo": m["ammo"]})
        elif m["type"] == "tripod":
            level["cameraTripod"] = {"name": m["object"], "position": L.to_sim(*m["world"]), "yaw": round(math.radians(m["facing"]), 6)}
    if plan.get("rocks"):
        level["rocks"] = [{"id": r["id"], "min": [round(r["min"][0], 4), round(r["min"][2], 4), round(-r["max"][1], 4)],
                           "max": [round(r["max"][0], 4), round(r["max"][2], 4), round(-r["min"][1], 4)],
                           "model": r["model"], "hinge": L.to_sim(*r["hinge"]), "turnDegrees": r["turn"]} for r in plan["rocks"]]
    level.update(L.play_parts(plan))
    for key, value in (("concealment", base["concealment"]), ("water", base.get("water")), ("decor", decor), ("lamps", lamps), ("deepWater", base.get("deepWater"))):
        if value or key == "deepWater" and value is not None:
            level[key] = value
    return level


def text(level):
    """JSON with one item on each line, so a changed layout gives a readable diff."""
    parts = []
    for key, value in level.items():
        if isinstance(value, list):
            rows = ",\n".join("  " + json.dumps(item) for item in value)
            parts.append(f' "{key}": [\n{rows}\n ]' if value else f' "{key}": []')
        else:
            parts.append(f' "{key}": {json.dumps(value)}')
    return "{\n" + ",\n".join(parts) + "\n}\n"


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("layout")
    ap.add_argument("--check", action="store_true", help="write nothing, fail when the level file is stale")
    args = ap.parse_args(argv)
    level = greybox(args.layout)
    out = os.path.normpath(os.path.join(LEVELS, f"{level['id']}.json"))
    new = text(level)
    old = open(out, encoding="utf-8").read() if os.path.exists(out) else None
    if args.check:
        if old != new:
            print(f"{out} is older than {args.layout}. Run greybox.py again.", file=sys.stderr)
            return 1
        return 0
    if old is not None and '"color"' not in old:
        print(f"{out} comes from a Blender build. Delete it first if the grey version must replace it.", file=sys.stderr)
        return 1
    with open(out + ".tmp", "w", encoding="utf-8") as f:
        f.write(new)
    os.replace(out + ".tmp", out)
    print(f"{level['id']}: {len(level['boxes'])} boxes, {len(level['enemies'])} enemies -> {os.path.relpath(out)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
