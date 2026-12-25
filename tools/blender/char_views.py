"""Check renders of a rigged character: full views and close-ups of the hands and wrists.

Run in Blender with runpy.run_path(...):
  ns["shots"](name, out_dir, clip=None, frame=1, facing="-Y", tag="bind")
  -> review images <out_dir>/<name>-<tag>-<view>.png for the views front, side, hand_l, hand_r

`facing` is the direction the character looks in Blender: "-Y" after rig_generated.bind,
"+Y" after face_game. `clip` poses the rig with rig_generated.pose first (None keeps the pose).
Workbench render with the texture color: fast, no light setup. Do a file load and a render in
separate MCP calls.
"""
import json
import math
import os
import runpy

import bpy
from mathutils import Vector

ENGINE, PROJECT, GAME = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))["PLACES"]

RIG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "rig_generated.py")
CAMERA = "CHECK_cam"


def _camera():
    cam = bpy.data.objects.get(CAMERA)
    if cam is None:
        cam = bpy.data.objects.new(CAMERA, bpy.data.cameras.new(CAMERA))
        bpy.context.scene.collection.objects.link(cam)
    return cam


def _look(cam, eye, target, ortho=None, lens=50):
    cam.location = eye
    cam.rotation_euler = (Vector(target) - Vector(eye)).to_track_quat("-Z", "Y").to_euler()
    cam.data.type = "ORTHO" if ortho else "PERSP"
    if ortho:
        cam.data.ortho_scale = ortho
    cam.data.lens = lens
    cam.data.clip_start = 0.01


def _render(path, size):
    scene = bpy.context.scene
    scene.camera = _camera()
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "TEXTURE"
    scene.display.shading.show_cavity = True
    scene.render.resolution_x = scene.render.resolution_y = size
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    return path


def shots(name, out_dir, clip=None, frame=1, facing="-Y", tag="bind", size=900):
    if clip:
        runpy.run_path(RIG)["pose"](name, clip, frame)
    bpy.context.view_layer.update()
    arm = bpy.data.objects[name]
    body = bpy.data.objects.get(name + "_body")
    if body:
        body.hide_render = True
    f = Vector((0, -1, 0)) if facing == "-Y" else Vector((0, 1, 0))
    side = Vector((1, 0, 0))
    pb = arm.pose.bones
    world = arm.matrix_world
    head = world @ pb["Head"].head
    chest = Vector((0, 0, head.z * 0.55))
    os.makedirs(out_dir, exist_ok=True)
    out = {}
    cam = _camera()
    _look(cam, chest + f * 6, chest, ortho=2.2)
    out["front"] = _render(os.path.join(out_dir, f"{name}-{tag}-front.png"), size)
    _look(cam, chest + side * 6, chest, ortho=2.2)
    out["side"] = _render(os.path.join(out_dir, f"{name}-{tag}-side.png"), size)
    for s in ("l", "r"):
        wrist = world @ pb["hand_" + s].head
        elbow = world @ pb["lowerarm_" + s].head
        mid = (wrist + elbow) / 2
        # Look at the forearm and the hand from the front and a little above.
        eye = mid + (f * 0.9 + Vector((0, 0, 0.35)))
        _look(cam, eye, mid, lens=50)
        out["hand_" + s] = _render(os.path.join(out_dir, f"{name}-{tag}-hand_{s}.png"), size)
    if body:
        body.hide_render = False
    return {k: os.path.basename(v) for k, v in out.items()}


MODELS = os.path.join(GAME, "assets", "models")
MOVEMENT = os.path.join(GAME, "data", "movement.json")


def hold(name, model, bone):
    """Put a game model on a socket bone as the game does, for check renders: `fist` (a held model,
    the handle along +y) or `weapon` (a weapon model, muzzle along +y). Returns the object name.
    Remove it with drop() before you save."""
    import math as _m
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(MODELS, model + ".glb"))
    new = [o for o in bpy.data.objects if o not in before]
    if bone == "fist":   # glTF +y (the handle) is Blender +z after the import: turn it onto the bone +y
        offset = [0.0, 0.0, 0.0, -90.0]
    else:                # gun.socketOffset of animation.json, socket space
        anim = json.load(open(os.path.join(os.path.dirname(MODELS), "..", "data", "animation.json")))
        offset = list(anim["gun"]["socketOffset"]) + [0.0]
    # strip() places each top object in each frame from the pose of the bone (a bone parent did not follow).
    for o in new:
        if o.parent is None:
            o["bone"], o["armature"], o["offset"] = bone, name, offset
    return [o.name for o in new]


def _place_held():
    from mathutils import Matrix
    for o in bpy.data.objects:
        if "bone" in o and "armature" in o:
            arm = bpy.data.objects[o["armature"]]
            x, y, z, turn = o["offset"]
            o.matrix_world = (arm.matrix_world @ arm.pose.bones[o["bone"]].matrix @ Matrix.Translation((x, y, z))
                              @ Matrix.Rotation(math.radians(turn), 4, "X"))


def drop():
    """Remove the check models of hold()."""
    for o in [o for o in bpy.data.objects if "bone" in o and "armature" in o]:
        for c in list(o.children_recursive):
            bpy.data.objects.remove(c)
        data = o.data
        bpy.data.objects.remove(o)
        if data is not None and data.users == 0:
            bpy.data.meshes.remove(data)


def strip(name, clip, frames, out_path, distance=5.0, side=False, size=320, lens=60, target=None):
    """Render the frames of `clip` from the game camera of the player (eye height of movement.json,
    `distance` m in front of the character, which looks along +Y) and join them into one strip image.
    side=True looks from the right side of the character. `target`: a point to look at (default: the body)."""
    import numpy as np
    arm = bpy.data.objects[name]
    act = bpy.data.actions[clip]
    arm.animation_data_create()
    arm.animation_data.action = act
    if act.slots:
        arm.animation_data.action_slot = act.slots[0]
    eye = json.load(open(MOVEMENT))["eyeHeight"]
    cam = _camera()
    look = Vector(target) if target else Vector((0, 0, 1.15))
    where = Vector((distance, 0, eye)) if side else Vector((0, distance, eye))
    _look(cam, where, look, lens=lens)
    tiles = []
    tmp = os.path.join(os.path.dirname(out_path), "_frames")
    os.makedirs(tmp, exist_ok=True)
    for f in frames:
        bpy.context.scene.frame_set(f)
        _place_held()
        path = _render(os.path.join(tmp, f"{clip}-{f:03d}.png"), size)
        img = bpy.data.images.load(path)
        px = np.array(img.pixels[:], dtype=np.float32).reshape(size, size, 4)
        tiles.append(px)
        bpy.data.images.remove(img)
        os.remove(path)
    os.rmdir(tmp)
    joined = np.concatenate(tiles, axis=1)
    out = bpy.data.images.new("CHECK_strip", joined.shape[1], joined.shape[0], alpha=True)
    out.pixels[:] = joined.ravel()
    out.filepath_raw = out_path
    out.file_format = "PNG"
    out.save()
    bpy.data.images.remove(out)
    arm.animation_data.action = None
    return out_path
