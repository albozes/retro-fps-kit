"""Rig a generated character from the raw mesh to the finished .blend, in the order of skills/make-character/rig.md.

Run in Blender with runpy.run_path(...), each step in its own MCP call:
  0. bpy.ops.wm.read_homefile(use_empty=True, use_factory_startup=True)   (a file load needs its own call)
  1. ns["start"](name): load, forearms, bind. Writes the source texture to `texture_out`.
     Then make the game texture: tools/textures/tile.py resize <texture_out> art/textures/characters/<name>/<name>_1k.jpg 1024
  2. ns["finish"](name): clips, sockets, texture, asset, fit to the mesh, authored moves. Saves the file and the
     copy before the fit (archive/<name>_prefit.blend).
A body that is not built like a person needs a fit file first: fit_body.py.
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
    body = _tool("fit_body")
    fit = body["read_fit"](name)
    report = {"load": rig["load"](_project["raw_model"]("characters", name), name, **({"height": fit["height"], "turn": fit.get("turn", 0)} if fit else {}))}
    if fit:   # another build than a person
        with open(os.path.join(GAME, "data", "budgets.json"), encoding="utf-8") as f:
            limit = json.load(f)["assets"]["characters"]["triangles"]
        report["repair"] = body["repair"](bpy.data.objects[name + "_mesh"], limit)
        report["shape"] = body["shape"](name, fit)
        report["bind"] = body["bind"](name, fit)
        rig["export_source_texture"](name, texture_out)
        return report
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
    body = _tool("fit_body")
    fitted = body["read_fit"](name)

    def sockets():
        return {"weapon": str(rig["add_weapon_socket"](name)), "fist": str(rig["add_fist_socket"](name))}

    report = {} if fitted else sockets()
    # A game has only the authored moves that its rig.json lists.
    hammer = [c["name"] for c in clips if c["source"] == "Hammer_Swing"]
    if hammer and fitted:
        raise RuntimeError(f"{name}: the clip hammer is not possible with a fit file. Remove it from rig.json.")
    if hammer:
        rig["game_clips"](name, only=hammer)
    if fitted:
        report["ground"] = body["ground"](name)
    rig["game_texture"](name, os.path.join(PROJECT, "art", "textures", "characters", name, name + "_1k.jpg"))
    rig["make_asset"](name)
    bpy.data.orphans_purge(do_recursive=True)
    prefit = os.path.join(files, "archive", name + "_prefit.blend")
    os.makedirs(os.path.dirname(prefit), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=prefit, copy=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(files, name + ".blend"))
    if not fitted:   # the fit file places the elbows and the legs
        report["elbows_cm"] = rig["center_elbows"](name)
    report["free_fingers_mm"] = {side: {k: round(float(v["free_mm"]), 1) for k, v in fingers.items() if isinstance(v, dict) and "free_mm" in v}
                                 for side, fingers in fit["fit"](name, thick=(fitted or {}).get("webMeters", fit["MIN_THICK"])).items()}
    if not fitted:
        report["legs_cm"] = fit["fit_legs"](name)
        fit["connect_legs"](name)
    fit["reweight"](name)
    if not fitted:
        fit["reweight_legs"](name)
    report["clip_error"] = max(c["worst_turn_error"] for c in fit["retarget_clips"](name, prefit)["clips"].values())
    if fitted:   # large hands: the sockets go into the fitted fingers
        report.update(sockets())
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
