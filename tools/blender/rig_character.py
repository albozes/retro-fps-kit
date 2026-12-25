"""Rig a generated character from the raw mesh to the finished .blend, in the order of skills/make-character/rig.md.

Run in Blender with runpy.run_path(...), each step in its own MCP call:
  0. bpy.ops.wm.read_homefile(use_empty=True, use_factory_startup=True)   (a file load needs its own call)
  1. ns["start"](name): load, forearms, bind. Writes the source texture to `texture_out`.
     Then make the game texture: tools/textures/tile.py resize <texture_out> art/textures/characters/<name>/<name>_1k.jpg 1024
  2. ns["finish"](name): clips, sockets, texture, asset, fit to the mesh, authored moves. Saves the file and the
     copy before the fit (archive/<name>_prefit.blend).
Then look at the clips (char_views.py) and export (export_glb.py).
"""
import json
import os
import runpy

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
_project = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))
ENGINE, PROJECT, GAME = _project["PLACES"]


def _tool(name):
    return runpy.run_path(os.path.join(HERE, name + ".py"))


def start(name, texture_out):
    rig = _tool("rig_generated")
    report = {"load": rig["load"](_project["raw_model"]("characters", name), name)}
    report["forearms_m"] = rig["fit_forearms"](name)
    report["bind"] = rig["bind"](name)
    rig["export_source_texture"](name, texture_out)
    return report


def finish(name):
    rig, fit, moves = _tool("rig_generated"), _tool("fit_rig"), _tool("authored_clips")
    files = os.path.join(PROJECT, "art", "blender", "characters")
    with open(os.path.join(GAME, "data", "view", "rig.json"), encoding="utf-8") as f:
        data = json.load(f)
    # The clips for all people, and the scene clips of this one (`sceneClips`, for example stand and talk).
    clips = data["clips"] + [c for c in data["sceneClips"] if name in c["models"] and c.get("source")]
    rig["face_game"](name)
    # The authored moves need the sockets, and the sockets need the idle clip.
    rig["game_clips"](name, only=[c["name"] for c in clips if c["source"] not in moves["AUTHORED"]])
    report = {"weapon": str(rig["add_weapon_socket"](name)), "fist": str(rig["add_fist_socket"](name))}
    # A game has only the authored moves that its rig.json lists.
    hammer = [c["name"] for c in clips if c["source"] == "Hammer_Swing"]
    if hammer:
        rig["game_clips"](name, only=hammer)
    rig["game_texture"](name, os.path.join(PROJECT, "art", "textures", "characters", name, name + "_1k.jpg"))
    rig["make_asset"](name)
    bpy.data.orphans_purge(do_recursive=True)
    prefit = os.path.join(files, "archive", name + "_prefit.blend")
    os.makedirs(os.path.dirname(prefit), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=prefit, copy=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(files, name + ".blend"))
    report["elbows_cm"] = rig["center_elbows"](name)
    report["free_fingers_mm"] = {side: {k: round(float(v["free_mm"]), 1) for k, v in fingers.items() if isinstance(v, dict) and "free_mm" in v}
                                 for side, fingers in fit["fit"](name).items()}
    report["legs_cm"] = fit["fit_legs"](name)
    fit["connect_legs"](name)
    fit["reweight"](name)
    fit["reweight_legs"](name)
    report["clip_error"] = max(c["worst_turn_error"] for c in fit["retarget_clips"](name, prefit)["clips"].values())
    for clip in hammer:
        report[clip] = moves["rebuild"](name, "Hammer_Swing", clip, passes=10)
    for source in [c["source"] for c in clips if c["source"] in moves["MOVES"]]:
        report[source] = moves["make"](name, source)
    bpy.data.orphans_purge(do_recursive=True)
    bpy.ops.wm.save_mainfile()
    missing = {c["name"] for c in clips} - {a.name for a in bpy.data.actions}
    if missing:
        raise RuntimeError(f"clips missing: {sorted(missing)}")
    return json.loads(json.dumps(report, default=str))
