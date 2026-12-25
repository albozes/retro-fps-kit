"""Show the grey level in Blender, as a guide for its finished art.

Run in Blender with runpy.run_path(...), in the file of the art (art/blender/level_parts/<name>.blend):
  ns["guide"]("<level id>")  -> the collection `guide`: one plain box for each box of game/data/levels/<level id>.json,
                                in its place. Run it again after a change of the layout. It replaces only the guide.
Model the art over the boxes, in the collection <name>, and export only that: export_glb.py, run("level_parts", "<name>").
The boxes stay the collision of the game. Blender (x, y, z) is the game (x, z, -y): north is +y.
"""
import json
import math
import os
import runpy

import bpy

GAME = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))["PLACES"][2]
GUIDE = "guide"
FACES = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]


def _material(color):
    name = "guide_" + color.lstrip("#")
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.diffuse_color = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)] + [1]
    return mat


def _box(name, box, collection):
    (x0, y0, z0), (x1, y1, z1) = box["min"], box["max"]
    middle = ((x0 + x1) / 2, -(z0 + z1) / 2, y0)
    w, d, h = (x1 - x0) / 2, (z1 - z0) / 2, y1 - y0
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([(sx * w, sy * d, z) for z in (0, h) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))], [], FACES)
    mesh.materials.append(_material(box.get("color", "#a5a8a8")))
    obj = bpy.data.objects.new(name, mesh)
    obj.location = middle
    obj.rotation_euler.z = box.get("yaw", 0)
    obj.hide_select = True
    collection.objects.link(obj)


def guide(level_id):
    with open(os.path.join(GAME, "data", "levels", level_id + ".json"), encoding="utf-8") as f:
        level = json.load(f)
    old = bpy.data.collections.get(GUIDE)
    if old:
        for obj in list(old.objects):
            bpy.data.meshes.remove(obj.data)
    collection = old or bpy.data.collections.new(GUIDE)
    if not old:
        bpy.context.scene.collection.children.link(collection)
    collection.hide_render = True
    for n, box in enumerate(level["boxes"]):
        _box(f"guide_{n}", box, collection)
    for n, thing in enumerate(level.get("objects", [])):
        _box(f"guide_{thing['kind']}_{n}", {**thing, "color": "#c08040"}, collection)
    xs, ys, zs = ([v for b in level["boxes"] for v in (b["min"][i], b["max"][i])] for i in range(3))
    # The space for docs/levels/<id>.art.json, when one model shows the whole level.
    space = [[math.floor(min(a)) - 1 for a in (xs, ys, zs)], [math.ceil(max(a)) + 1 for a in (xs, ys, zs)]]
    return {"boxes": len(level["boxes"]), "whole_level_space": space}
