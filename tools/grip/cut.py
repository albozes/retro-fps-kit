"""Side cuts of a weapon mesh, to place the grip targets of game/tools/grip/weapons.json by measure.

Run: python3 tools/grip/cut.py <weapon> [x ...] [--forward 0.3]
--forward moves the picture this many meters toward the muzzle, to see the fore-end (file name with "-front").
Writes review/grip/grip-cut-<weapon>.png: cuts at x = 0 (black) and the other x values (red), in weapon model space
(z to the right is back, y up), with a 1 cm grid (dark lines each 5 cm) and the origin (green ring).
Pixel to model: z = px / 6000 - 0.16, y = 0.10 - py / 6000.
"""
import json
import os
import runpy
import struct
import sys

import numpy as np
from PIL import Image, ImageDraw

ENGINE, PROJECT, GAME = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))["PLACES"]
SCALE = 6000
Z0, Z1, Y0, Y1 = -0.16, 0.10, -0.10, 0.10


def load(path):
    data = open(path, "rb").read()
    length = struct.unpack("<I", data[12:16])[0]
    gltf = json.loads(data[20:20 + length])
    binary = data[20 + length + 8:]

    def accessor(i):
        a = gltf["accessors"][i]
        view = gltf["bufferViews"][a["bufferView"]]
        offset = view.get("byteOffset", 0) + a.get("byteOffset", 0)
        kind = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}[a["componentType"]]
        width = {"VEC3": 3, "SCALAR": 1}[a["type"]]
        values = np.frombuffer(binary, dtype=kind, count=a["count"] * width, offset=offset)
        return values.reshape(-1, width) if width > 1 else values

    # A weapon can have a second mesh "load" (harpoon, rocket tip). The hands hold the gun.
    mesh = next(m for m in gltf["meshes"] if m["name"] != "load")
    primitive = mesh["primitives"][0]
    return accessor(primitive["attributes"]["POSITION"]), accessor(primitive["indices"]).reshape(-1, 3)


def main():
    weapon, *rest = sys.argv[1:]
    forward = 0.0
    if "--forward" in rest:
        at = rest.index("--forward")
        forward = float(rest[at + 1])
        del rest[at:at + 2]
    cuts = [float(v) for v in rest] or [0.012]
    points, triangles = load(os.path.join(GAME, "assets", "models", "weapons", weapon + ".glb"))
    points = points + np.array([0, 0, forward])
    width, height = int((Z1 - Z0) * SCALE), int((Y1 - Y0) * SCALE)
    image = Image.new("RGB", (width, height), "white")
    draw = ImageDraw.Draw(image)
    for cm in range(-16, 11):
        x = int((cm / 100 - Z0) * SCALE)
        draw.line([(x, 0), (x, height)], fill=(120, 120, 255) if cm % 5 == 0 else (200, 200, 255))
    for cm in range(-10, 11):
        y = int((Y1 - cm / 100) * SCALE)
        draw.line([(0, y), (width, y)], fill=(120, 120, 255) if cm % 5 == 0 else (200, 200, 255))
    for x_cut, colour in [(0.0, (0, 0, 0))] + [(c, (220, 0, 0)) for c in cuts]:
        for triangle in triangles:
            corners = points[triangle]
            side = corners[:, 0] - x_cut
            ends = []
            for i in range(3):
                u, v = corners[i], corners[(i + 1) % 3]
                su, sv = side[i], side[(i + 1) % 3]
                if su * sv < 0:
                    ends.append(u + (v - u) * (su / (su - sv)))
            if len(ends) == 2:
                draw.line([((p[2] - Z0) * SCALE, (Y1 - p[1]) * SCALE) for p in ends], fill=colour, width=2)
    ox, oy = -Z0 * SCALE, Y1 * SCALE
    draw.ellipse([ox - 6, oy - 6, ox + 6, oy + 6], outline=(0, 160, 0), width=3)
    draw.text((5, 5), f"{weapon}: side cut, x=0 black, other x red. Grid 1 cm. z right = back, y up. Green: origin.", fill=(0, 0, 0))
    out = os.path.join(PROJECT, "review", "grip", f"grip-cut-{weapon}{'-front' if forward else ''}.png")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    image.save(out)
    print(out)


if __name__ == "__main__":
    main()
