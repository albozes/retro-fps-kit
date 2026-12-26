"""Builds one finished thing of the ship again: a new file, the shape, soft shadows, the .blend. Then export it in the next call.

    ns = runpy.run_path("<game>/tools/blender/make.py")
    ns["make"]("level_parts", "ship_cabin", "ship_cabin", "cabin")     # type, name, script, function
    ns["shade"]()                                                       # each in its own call: Blender needs a moment between them
    ns["export"]("level_parts", "ship_cabin")
"""
import os
import runpy

import bpy

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../.."))
KIT = os.path.join(ROOT, "kit/tools/blender")
os.environ["GAME"] = os.path.join(ROOT, "game")


def make(kind, name, script, function):
    if bpy.data.is_dirty and bpy.data.filepath:
        return {"error": f"{bpy.data.filepath} has changes that are not saved"}
    bpy.ops.wm.read_homefile(use_empty=True, use_factory_startup=True)
    runpy.run_path(os.path.join(ROOT, "game/tools/blender", script + ".py"))[function]()
    folder = os.path.join(ROOT, "art/blender", kind)
    os.makedirs(folder, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(folder, name + ".blend"))
    return {"triangles": sum(len(p.vertices) - 2 for o in bpy.data.objects if o.type == "MESH" for p in o.data.polygons)}


def shade():
    dark = runpy.run_path(os.path.join(KIT, "level_kit.py"))["bake_contact"](distance=.9, samples=24, strength=.75, floor=.35)
    bpy.ops.wm.save_mainfile()
    return dark


def export(kind, name):
    result = runpy.run_path(os.path.join(KIT, "export_glb.py"))["run"](kind, name)
    return {**result, "checks": [line for line in result.get("checks", []) if "FAIL" in line]}
