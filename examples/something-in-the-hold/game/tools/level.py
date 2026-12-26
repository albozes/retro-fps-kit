#!/usr/bin/env python3
"""Make the grey level of the ship: the layout, then the windows in the hull.

    python3 -I game/tools/level.py

A layout has windows between two rooms only. This script cuts windows to space out of the finished grey walls
(docs/levels/ship.windows.json). The glass is a box that stops bodies. Nobody sees it, and shots go through it.
"""
import json
import os
import runpy
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../.."))
TOOL = os.path.join(ROOT, "kit/tools/levels/greybox.py")
LAYOUT = os.path.join(ROOT, "docs/levels/ship.layout")
LEVEL = os.path.join(ROOT, "game/data/levels/ship.json")


def cut(box, hole):
    """The parts of a box around a hole."""
    low, high = list(box["min"]), list(box["max"])
    if any(high[a] <= hole["min"][a] or low[a] >= hole["max"][a] for a in range(3)):
        return [box], False
    parts = []
    for axis in (1, 0, 2):
        if low[axis] < hole["min"][axis]:
            parts.append({**box, "min": low[:], "max": [hole["min"][a] if a == axis else high[a] for a in range(3)]})
            low[axis] = hole["min"][axis]
        if high[axis] > hole["max"][axis]:
            parts.append({**box, "min": [hole["max"][a] if a == axis else low[a] for a in range(3)], "max": high[:]})
            high[axis] = hole["max"][axis]
    return parts, True


subprocess.run([sys.executable, "-I", TOOL, LAYOUT], check=True)
with open(LEVEL, encoding="utf-8") as f:
    level = json.load(f)
with open(os.path.splitext(LAYOUT)[0] + ".windows.json", encoding="utf-8") as f:
    plan = json.load(f)

for hole in plan["windows"]:
    boxes, found = [], False
    for box in level["boxes"]:
        parts, was_cut = cut(box, hole) if box["kind"] == "wall" else ([box], False)
        boxes += parts
        found = found or was_cut
    if not found:
        raise SystemExit(f"No wall at the window {hole['min']}. Correct docs/levels/ship.windows.json.")
    # `art`: the game does not draw this box.
    level["boxes"] = boxes + [{"kind": "border", "min": hole["min"], "max": hole["max"], "color": "#000000", "art": True}]
for lamp in level["lamps"]:
    if lamp["color"] in plan["bare"]:
        lamp["bare"] = True

text = runpy.run_path(TOOL)["text"]
with open(LEVEL + ".new", "w", encoding="utf-8") as f:
    f.write(text(level))
os.replace(LEVEL + ".new", LEVEL)
print(f"{len(plan['windows'])} windows in {len(level['boxes'])} boxes")
