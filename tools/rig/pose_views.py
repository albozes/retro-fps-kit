"""Draws a pose dump of the pose check as flat-shaded views, for a close look at a reported hit.

Usage: /usr/local/bin/python3 -I tools/rig/pose_views.py <dump.json> <out.png> [radius] [bone]

The dump comes from tools/rig/pose_dump.ts. The sheet has 4 views (front, right, back, top) of the full figure
and 4 views close to the deepest hit, with a radius of `radius` meters (default 0.25). Each part has its own
color. Vertices of the deepest hit pair are red dots. Optional "lines" ([[a, b], ...]) are magenta, for bones.
Optional "focus" sets the centre of the close views. With `bone`, the close views center on that bone of "bones". The camera looks along -z for the front (the game forward).
"""
import json
import sys

import numpy as np
from PIL import Image, ImageDraw

PART_COLORS = [
    (220, 190, 160),  # head
    (120, 130, 150),  # torso
    (90, 160, 90), (60, 120, 200), (230, 200, 60),  # upperarm_l, forearm_l, hand_l
    (90, 160, 90), (60, 120, 200), (230, 200, 60),  # upperarm_r, forearm_r, hand_r
    (170, 110, 80), (140, 90, 160), (100, 100, 100),  # thigh_l, calf_l, foot_l
    (170, 110, 80), (140, 90, 160), (100, 100, 100),  # thigh_r, calf_r, foot_r
]
PROP_COLOR = (40, 40, 40)
SIZE = 360

# View rotations: each maps world xyz to screen x (right), screen y (up) and depth (toward the camera).
VIEWS = {
    "front": np.array([[1, 0, 0], [0, 1, 0], [0, 0, -1]]),
    "right": np.array([[0, 0, -1], [0, 1, 0], [-1, 0, 0]]),
    "back": np.array([[-1, 0, 0], [0, 1, 0], [0, 0, 1]]),
    "top": np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]]),
}


def draw(tris, colors, view, centre, radius, marks, lines=()):
    image = Image.new("RGB", (SIZE, SIZE), (245, 242, 235))
    pen = ImageDraw.Draw(image)
    turn = VIEWS[view]
    p = (tris - centre) @ turn.T  # (n, 3, 3)
    scale = SIZE / (2 * radius)
    normal = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    length = np.linalg.norm(normal, axis=1) + 1e-12
    light = np.abs(normal[:, 2]) / length
    order = np.argsort(p[:, :, 2].mean(axis=1))
    for t in order:
        if np.abs(p[t, :, :2]).min() > radius * 1.5:
            continue
        shade = 0.45 + 0.55 * light[t]
        color = tuple(int(c * shade) for c in colors[t])
        points = [(SIZE / 2 + x * scale, SIZE / 2 - y * scale) for x, y, _ in p[t]]
        pen.polygon(points, fill=color)
    for a, b in lines:
        ends = [(np.array(end) - centre) @ turn.T for end in (a, b)]
        pen.line([(SIZE / 2 + e[0] * scale, SIZE / 2 - e[1] * scale) for e in ends], fill=(255, 0, 255), width=3)
    for mark in marks:
        x, y, _ = (np.array(mark) - centre) @ turn.T
        sx, sy = SIZE / 2 + x * scale, SIZE / 2 - y * scale
        pen.ellipse([sx - 3, sy - 3, sx + 3, sy + 3], fill=(230, 30, 30))
    pen.text((6, 6), view, fill=(0, 0, 0))
    return image


def main():
    dump = json.load(open(sys.argv[1]))
    out = sys.argv[2]
    radius = float(sys.argv[3]) if len(sys.argv) > 3 else 0.25
    posed = np.array(dump["posed"]).reshape(-1, 3)
    index = np.array(dump["index"]).reshape(-1, 3)
    part = np.array(dump["part"])
    tris = posed[index]
    colors = [PART_COLORS[part[a]] for a, _, _ in index]
    for prop in dump["props"]:
        positions = np.array(prop["positions"]).reshape(-1, 3)
        prop_index = np.array(prop["index"]).reshape(-1, 3)
        tris = np.concatenate([tris, positions[prop_index]])
        colors += [PROP_COLOR] * len(prop_index)
    pen = dump["pen"]
    marks = [pen[0]["at"]] if pen and "at" in pen[0] else []
    full_centre = (posed.max(axis=0) + posed.min(axis=0)) / 2
    full_radius = float((posed.max(axis=0) - posed.min(axis=0)).max()) / 2 * 1.1
    if len(sys.argv) > 4:
        focus = np.array(dump["bones"][sys.argv[4]]["position"])
    elif "focus" in dump:
        focus = np.array(dump["focus"])
    else:
        focus = np.array(marks[0]) if marks else full_centre
    lines = dump.get("lines", [])
    sheet = Image.new("RGB", (SIZE * 4, SIZE * 2 + 24), (255, 255, 255))
    for i, view in enumerate(VIEWS):
        sheet.paste(draw(tris, colors, view, full_centre, full_radius, marks, lines), (i * SIZE, 24))
        sheet.paste(draw(tris, colors, view, focus, radius, marks, lines), (i * SIZE, SIZE + 24))
    title = dump["name"] + (f"   deepest: {pen[0]['pair']} {pen[0]['maxDepth'] * 100:.1f} cm" if pen else "   no hit")
    ImageDraw.Draw(sheet).text((6, 6), title, fill=(0, 0, 0))
    sheet.save(out)


if __name__ == "__main__":
    main()
