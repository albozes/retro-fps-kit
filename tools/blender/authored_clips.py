"""Authored clips: clips that the Quaternius library does not have.

Run in Blender with runpy.run_path(...), after rig_generated.face_game (the character looks along +Y):
  ns["build"](name, source) -> makes the action `source` on the armature `name` and returns its info
rig_generated.game_clips calls build() when a `source` of rig.json is in AUTHORED.

Each clip starts from a still stance (the first frame of a Quaternius clip). The script keys a
lean of the spine and moves the two hands with arm IK along keyed points. Then it bakes the
arms into normal keys and removes the IK. The last frame is equal to the first, so the clip loops.

The held model follows the hands. The script turns both hands in each frame so that the hole of
the right fist (the `fist` bone, rig_generated.add_fist_socket) lies along the handle. The handle turns in the y-z plane:
the script blends its angle between the keys (the short way), not the vector, so the hammer
swings over the top and the hands keep their gap.
"""
import json
import math
import os
import runpy

import bpy
from mathutils import Matrix, Quaternion, Vector

ENGINE, PROJECT, GAME = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))["PLACES"]

SPINE = ("spine_01", "spine_02", "spine_03")
ANIMATION_JSON = os.path.join(ENGINE, "packages", "client", "src", "data", "animation.json")


def _twist_share():
    """The part of a hand twist that the forearm takes: `gun.twistShare` of animation.json, as for the game arms."""
    with open(ANIMATION_JSON) as f:
        return json.load(f)["gun"]["twistShare"]
ARM_CHAIN = ("upperarm", "lowerarm", "hand")
FINGER_PREFIXES = ("index_", "middle_", "pinky_", "ring_", "thumb_")


# Two-handed overhead swing of a hammer (the hammer itself is not in the clip).
# Character space: x right, y forward, z up, origin between the feet, height about 1.85 m.
# grip: the point between the two fists (rebuild puts the fists there, build only the wrists). handle: the direction from the hands to the hammer head.
# lean: forward lean of the spine in degrees (negative leans back).
HAMMER = {
    "stance": "Idle_Loop",   # square torso, one foot a little back
    "fingers": "Punch_Cross",  # both hands make the fists of the first frame of this clip
    "length": 30,              # frames at 24 fps
    "hit": 18,                 # the frame where the hammer head strikes
    "hand_gap": 0.16,          # m between the two hands on the handle (at 0.10 the left fist sat in the right forearm)
    # The handle goes through the hole of the right fist: the `fist` bone (rig_generated.add_fist_socket),
    # along its +Y. The game holds the sledgehammer upright in that bone (levelEffects.ts).
    "held_axis": "fist",
    "socket_clip": "Pistol_Idle_Loop",   # rig_generated.add_weapon_socket: the socket is square to the armature in its first frame
    "poles": {"l": (-0.9, 0.2, 1.2), "r": (0.9, 0.2, 1.2)},   # the elbows point to these points
    "keys": [
        # frame, grip, handle, lean, ease into the next key
        # The wind-up goes up in front of the face, then above the forehead. The hammer handle stays
        # over the top of the head. The down-swing keeps the hands 25 cm or more in front of the face.
        # The old path took the hands through the head (rigQuality.test.ts: 18 cm, 2026-12-16).
        (0,  (0.03, 0.40, 1.12), (0.0, 0.55, 0.84), 8, "BEZIER"),
        (7,  (0.03, 0.46, 1.56), (0.0, -0.35, 0.94), 4, "BEZIER"),
        (12, (0.03, 0.37, 1.76), (0.0, -0.8, 0.6), 4, "EASE_IN"),
        (15, (0.03, 0.47, 1.60), (0.0, 0.15, 0.99), 12, "LINEAR"),
        (18, (0.03, 0.52, 1.36), (0.0, 0.55, 0.84), 24, "BEZIER"),
        (22, (0.03, 0.48, 1.24), (0.0, 0.65, 0.76), 20, "BEZIER"),
        (30, (0.03, 0.40, 1.12), (0.0, 0.55, 0.84), 8, "BEZIER"),
    ],
}

AUTHORED = {"Hammer_Swing": HAMMER}


def _fcurves(action):
    out = []
    for layer in action.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                out.extend(bag.fcurves)
    return out


def _bone(fcurve):
    path = fcurve.data_path
    return path.split('"')[1] if '"' in path else ""


def _set(arm, frame):
    bpy.context.scene.frame_set(frame)
    bpy.context.view_layer.update()


def _still_copy(arm, stance, name, length, fingers):
    """Copy the first frame of `stance` into a new action with keys at 0 and `length`."""
    old = bpy.data.actions.get(name)
    if old:
        bpy.data.actions.remove(old)
    src = bpy.data.actions[stance]
    act = src.copy()
    act.name = name
    start = src.frame_range[0]
    fist = {}
    if fingers:
        ref = bpy.data.actions[fingers]
        for fc in _fcurves(ref):
            b = _bone(fc)
            if b.startswith(FINGER_PREFIXES):
                fist[(b, fc.data_path.split(".")[-1], fc.array_index)] = fc.evaluate(ref.frame_range[0])
    for fc in _fcurves(act):
        key = (_bone(fc), fc.data_path.split(".")[-1], fc.array_index)
        value = fist.get(key, fc.evaluate(start))
        fc.keyframe_points.clear()
        for f in (0, length):
            fc.keyframe_points.insert(f, value)
    act.use_fake_user = True
    arm.animation_data_create()
    arm.animation_data.action = act
    if act.slots:
        arm.animation_data.action_slot = act.slots[0]
    return act


def _lean(arm, act, keys, base=0.0, bones=SPINE):
    """Key a bone chain (default: the spine) so it leans forward or back about the x axis.

    `base`: the lean (degrees) that the stance already has in its first frame. A negative lean of
    ("neck_01", "Head") lifts the face."""
    SPINE_ = bones
    curves = {(_bone(fc), fc.data_path.split(".")[-1], fc.array_index): fc for fc in _fcurves(act)}
    _set(arm, 0)
    top = arm.pose.bones[SPINE_[0]].parent.name
    still = {b: arm.pose.bones[b].matrix.copy() for b in SPINE_ + (top,)}
    for frame, _grip, _handle, lean, _ease in keys:
        part = math.radians(lean - base) / len(SPINE_)
        moved = {top: still[top]}
        carry = Matrix.Identity(4)   # the turn of the parent bones
        for b in SPINE_:   # parent first: each bone adds its part to the turn of its parent
            bone = arm.data.bones[b]
            head = carry @ still[b].translation
            carry = Matrix.Translation(head) @ Matrix.Rotation(-part, 4, "X") @ Matrix.Translation(-head) @ carry
            moved[b] = carry @ still[b]
            rest = bone.parent.matrix_local.inverted() @ bone.matrix_local
            q = (rest.inverted() @ moved[bone.parent.name].inverted() @ moved[b]).to_quaternion()
            for i in range(4):
                curves[(b, "rotation_quaternion", i)].keyframe_points.insert(frame, q[i])
    for b in SPINE_:
        for i in range(4):
            for k in curves[(b, "rotation_quaternion", i)].keyframe_points:
                k.interpolation = "BEZIER"


def _handle_angles(keys):
    """The handle angle of each key in the y-z plane (0 = forward, 90 degrees = up), unwrapped the short way."""
    out = []
    for _frame, _grip, handle, _lean, _ease in keys:
        if abs(handle[0]) > 1e-6:
            raise ValueError(f"the handle {handle} must lie in the y-z plane")
        a = math.atan2(handle[2], handle[1])
        if out:
            a += 2 * math.pi * round((out[-1] - a) / (2 * math.pi))
        out.append(a)
    return out


def _guide(spec):
    """The grip point and the handle direction in each frame: keyed on a helper empty with the eases of the keys."""
    guide = bpy.data.objects.new("AUTHORED_guide", None)
    bpy.context.scene.collection.objects.link(guide)
    for (frame, grip, _handle, _lean, _ease), angle in zip(spec["keys"], _handle_angles(spec["keys"])):
        guide.location = grip
        guide.rotation_euler = (angle, 0.0, 0.0)
        guide.keyframe_insert("location", frame=frame)
        guide.keyframe_insert("rotation_euler", index=0, frame=frame)
    curves = _fcurves(guide.animation_data.action)
    for fc in curves:
        for k, (_f, _g, _h, _l, ease) in zip(fc.keyframe_points, spec["keys"]):
            if ease == "EASE_IN":
                k.interpolation = "QUAD"
                k.easing = "EASE_IN"
            elif ease == "LINEAR":
                k.interpolation = "LINEAR"
            else:
                k.interpolation = "BEZIER"
    loc = {fc.array_index: fc for fc in curves if fc.data_path == "location"}
    rot = next(fc for fc in curves if fc.data_path == "rotation_euler")
    path = {}
    for f in range(0, spec["length"] + 1):
        a = rot.evaluate(f)
        path[f] = (Vector([loc[i].evaluate(f) for i in range(3)]), Vector((0.0, math.cos(a), math.sin(a))))
    action = guide.animation_data.action
    bpy.data.objects.remove(guide)
    if action.users == 0:
        bpy.data.actions.remove(action)
    return path


def _targets(arm, spec, path, shift=None):
    """Make IK targets and poles for both hands and key them in each frame along the guide path.

    `shift`: an optional extra move of each target in each frame, {side: {frame: Vector}} (see _fist_error)."""
    made = []
    for side in ("l", "r"):
        target = bpy.data.objects.new(f"IK_target_{side}", None)
        pole = bpy.data.objects.new(f"IK_pole_{side}", None)
        for o in (target, pole):
            bpy.context.scene.collection.objects.link(o)
            o.parent = arm
            made.append(o)
        pole.location = spec["poles"][side]
        sign = 1 if side == "r" else -1   # the right hand holds nearer to the hammer head
        for frame, (grip, handle) in path.items():
            target.location = grip + handle * (sign * spec["hand_gap"] / 2)
            if shift:
                target.location += shift[side][frame]
            target.keyframe_insert("location", frame=frame)
        for fc in _fcurves(target.animation_data.action):
            for k in fc.keyframe_points:
                k.interpolation = "LINEAR"
        c = arm.pose.bones[f"lowerarm_{side}"].constraints.new("IK")
        c.name = "AUTHORED_IK"
        c.target = target
        c.pole_target = pole
        c.pole_angle = math.radians(-90)
        c.chain_count = 2
    return made


def _socket_in_hand(arm, clip):
    """The turn of the `weapon` socket relative to hand_r: square to the armature in the first frame of `clip`."""
    keep = arm.animation_data.action, arm.animation_data.action_slot
    src = bpy.data.actions[clip]
    arm.animation_data.action = src
    if src.slots:
        arm.animation_data.action_slot = src.slots[0]
    _set(arm, int(src.frame_range[0]))
    hand = arm.pose.bones["hand_r"].matrix.to_3x3()
    arm.animation_data.action = keep[0]
    if keep[1] is not None:
        arm.animation_data.action_slot = keep[1]
    return hand.inverted()


def _socket_from_bone(arm, socket="weapon"):
    """The turn of a socket bone relative to hand_r, from its rest pose.

    Exact on each rig, also after fit_rig moved bones. The socket bones have no keys."""
    bones = arm.data.bones
    return (bones["hand_r"].matrix_local.inverted() @ bones[socket].matrix_local).to_3x3()


def _turn_hands(stored, path, socket_in_hand, held_axis, left_axis=None):
    """Turn both hands about their wrists so the held axis of the socket lies along the handle.

    Without `left_axis`, both hands get the turn of the right hand. With `left_axis` (the hole of the left
    fist in hand_l space, see _left_hole), the left hand gets its own turn, so its fist also follows the handle.
    With a `fist` axis, each hand then rolls about the handle until it points along its forearm: the roll is
    free for a fist on a round handle, and a straight wrist does not tear the skin. Returns the largest turn
    and the largest wrist bend (hand against forearm) in degrees."""
    worst, bend = 0.0, 0.0
    right_axis = socket_in_hand @ (Vector((0.0, 1.0, 0.0)) if held_axis == "fist" else Vector(held_axis))
    for f, (_grip, handle) in path.items():
        turns = {"hand_r": (stored[f]["hand_r"].to_3x3() @ right_axis).rotation_difference(handle)}
        if left_axis is None:
            turns["hand_l"] = turns["hand_r"]
        else:
            turns["hand_l"] = (stored[f]["hand_l"].to_3x3() @ left_axis).rotation_difference(handle)
        for b, q in turns.items():
            forearm = stored[f]["lowerarm_" + b[-1]].col[1].xyz.normalized()
            if held_axis == "fist":
                hand = (q.to_matrix() @ stored[f][b].to_3x3()).col[1].normalized()
                hp, fp = hand - handle * hand.dot(handle), forearm - handle * forearm.dot(handle)
                q = Quaternion(handle, math.atan2(hp.cross(fp).dot(handle), hp.dot(fp))) @ q
            worst = max(worst, math.degrees(q.angle))
            head = stored[f][b].translation.copy()
            stored[f][b] = Matrix.Translation(head) @ q.to_matrix().to_4x4() @ Matrix.Translation(-head) @ stored[f][b]
            bend = max(bend, math.degrees(stored[f][b].col[1].xyz.normalized().angle(forearm)))
    return worst, bend


def _left_hole(arm):
    """The hole axis of the left fist in hand_l space: the mirror (x) of the right fist hole in the rest pose."""
    bones = arm.data.bones
    right = bones["fist"].matrix_local.col[1].xyz.normalized()
    return (bones["hand_l"].matrix_local.to_3x3().inverted() @ Vector((-right.x, right.y, right.z))).normalized()


def _bake_arms(arm, act, length, made, path, socket_in_hand, held_axis, left_axis=None):
    bones = [f"{b}_{s}" for s in ("l", "r") for b in ARM_CHAIN]
    parents = {arm.pose.bones[b].parent.name for b in bones}
    frames = list(range(0, length + 1))
    stored = {}
    for f in frames:
        _set(arm, f)
        stored[f] = {b: arm.pose.bones[b].matrix.copy() for b in set(bones) | parents}
    hand_turn, wrist_bend = _turn_hands(stored, path, socket_in_hand, held_axis, left_axis)
    # The forearm takes a share of the hand twist about the forearm axis, so the wrist skin does not twist into a knot.
    share = _twist_share()
    for side in ("l", "r"):
        lower, hand = arm.data.bones[f"lowerarm_{side}"], arm.data.bones[f"hand_{side}"]
        rest = (lower.matrix_local.inverted() @ hand.matrix_local).to_quaternion()
        for f in frames:
            rel = (stored[f][lower.name].inverted() @ stored[f][hand.name]).to_quaternion()
            q = rest.inverted() @ rel   # the hand turn in its rest frame relative to the forearm
            twist = 2.0 * math.atan2(q.y, q.w)
            # About the forearm's own axis, so the wrist stays in place. The hand rest lies nearly on that axis.
            stored[f][lower.name] = stored[f][lower.name] @ Matrix.Rotation(share * twist, 4, "Y")
    for side in ("l", "r"):
        pb = arm.pose.bones[f"lowerarm_{side}"]
        pb.constraints.remove(pb.constraints["AUTHORED_IK"])
    for o in made:
        target_action = o.animation_data.action if o.animation_data else None
        bpy.data.objects.remove(o)
        if target_action and target_action.users == 0:
            bpy.data.actions.remove(target_action)
    curves = {(_bone(fc), fc.data_path.split(".")[-1], fc.array_index): fc for fc in _fcurves(act)}
    for b in bones:
        for i in range(4):
            curves[(b, "rotation_quaternion", i)].keyframe_points.clear()
    # Local turn = (rest offset from the parent)^-1 @ parent pose^-1 @ bone pose. Pure math: a
    # depsgraph update after a key insert evaluates the action again and would undo a pb.matrix write.
    last = {}
    for f in frames:
        for b in bones:
            bone = arm.data.bones[b]
            rest = bone.parent.matrix_local.inverted() @ bone.matrix_local
            basis = rest.inverted() @ stored[f][bone.parent.name].inverted() @ stored[f][b]
            q = basis.to_quaternion()
            if b in last and last[b].dot(q) < 0:
                q.negate()
            last[b] = q
            for i in range(4):
                curves[(b, "rotation_quaternion", i)].keyframe_points.insert(f, q[i])
    # The baked keys move the bones only by turns. The bone locations stay those of the stance.
    return hand_turn, wrist_bend


def build(name, source):
    """Make the authored action `source` on the armature `name`."""
    if source in MOVES:   # a move on game clips of the same file (see make)
        return make(name, source, source)
    spec = AUTHORED[source]
    arm = bpy.data.objects[name]
    if bpy.context.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    act = _still_copy(arm, spec["stance"], source, spec["length"], spec.get("fingers"))
    _lean(arm, act, spec["keys"])
    # A new rig has no `fist` bone yet: a rough first pass, then add_fist_socket and rebuild().
    fist = spec["held_axis"] == "fist" and "fist" in arm.data.bones
    socket = _socket_from_bone(arm, "fist") if fist else _socket_in_hand(arm, spec["socket_clip"])
    path = _guide(spec)
    made = _targets(arm, spec, path)
    hand_turn, _bend = _bake_arms(arm, act, spec["length"], made, path, socket, spec["held_axis"])
    arm.animation_data.action = None
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    fps = bpy.context.scene.render.fps
    return {"clip": source, "seconds": round(spec["length"] / fps, 3), "hit_seconds": round(spec["hit"] / fps, 3),
            "max_hand_turn_deg": round(hand_turn, 1), "rebuild_needed": spec["held_axis"] == "fist" and not fist}


def _fist_error(arm, spec, path):
    """For each hand and frame: the move that puts the fist on its point of the guide path.

    The right fist (the `fist` bone) goes to grip + handle x hand_gap/2, the left fist to grip - handle x hand_gap/2.
    The left fist is the mirror of the `fist` bone in the rest pose, carried by hand_l. The IK targets
    move the wrists, so each pass of rebuild() moves the targets by the error of the last pass."""
    bones = arm.data.bones
    rest = bones["fist"].head_local
    palm = bones["hand_l"].matrix_local.inverted() @ Vector((-rest.x, rest.y, rest.z))
    out = {"l": {}, "r": {}}
    for f, (grip, handle) in path.items():
        _set(arm, f)
        half = handle * (spec["hand_gap"] / 2)
        out["r"][f] = grip + half - arm.pose.bones["fist"].head
        out["l"][f] = grip - half - arm.pose.bones["hand_l"].matrix @ palm
    return out


FINGERS = ("index", "middle", "ring", "pinky", "thumb")
WRAP = 0.035   # m from the handle axis to the middle of a wrapped finger: handle radius 2.2 cm + half a finger


def _fist_curls(arm):
    """For each finger of each hand: the turns of its three bones that wrap it around the handle.

    The handle goes through the `fist` bone (its mirror for the left hand). A finger bends about an axis
    parallel to the handle, so it closes around the handle and not beside it. The search tries one bend
    for the base bone and one for the two outer bones, 0 to 110 degrees in 5 degree steps, only toward the
    palm (a finger cannot bend backward; the mirror turns the other way on the left hand). The thumb
    also tries its local x and z axes. The cost is the distance from WRAP of six points along the finger:
    the middle of each bone, the two outer joints and the tip. The middle of the base bone keeps the base of
    the finger out of the handle.
    Pure math on the rest bones (no depsgraph update). Returns {bone: Quaternion} and the mean miss
    in mm for each finger."""
    from mathutils import Quaternion
    bones = arm.data.bones
    point_r = bones["fist"].head_local
    axis_r = bones["fist"].matrix_local.col[1].xyz.normalized()
    lines = {"r": (point_r, axis_r), "l": (Vector((-point_r.x, point_r.y, point_r.z)), Vector((-axis_r.x, axis_r.y, axis_r.z)))}
    curls, miss = {}, {}
    for side, (p, a) in lines.items():
        knuckles = (bones[f"index_01_{side}"].head_local + bones[f"pinky_01_{side}"].head_local) / 2
        palm = p - knuckles
        palm -= a * palm.dot(a)
        for finger in FINGERS:
            chain = [bones[f"{finger}_0{i}_{side}"] for i in (1, 2, 3)]
            rest = [b.matrix_local for b in chain]
            offsets = [rest[0], rest[0].inverted() @ rest[1], rest[1].inverted() @ rest[2]]
            tip = Vector((0.0, chain[2].length, 0.0))
            mids = [Vector((0.0, b.length / 2, 0.0)) for b in chain]
            axes = [None] if finger != "thumb" else [None, Vector((1, 0, 0)), Vector((0, 0, 1))]
            if finger == "thumb":
                steps = [math.radians(d) for d in range(-120, 121, 5)]
            else:   # the sign that moves the tip toward the palm
                ax = (rest[0].to_3x3().inverted() @ a).normalized()
                tip_rest = rest[2] @ tip
                bent = offsets[0] @ Quaternion(ax, 0.2).to_matrix().to_4x4() @ offsets[1] @ offsets[2] @ tip
                sign = 1.0 if (bent - tip_rest).dot(palm) > 0 else -1.0
                steps = [sign * math.radians(d) for d in range(0, 111, 5)]
            best = None
            for local in axes:
                def turn(k, angle):
                    ax = local if local is not None else (rest[k].to_3x3().inverted() @ a).normalized()
                    return Quaternion(ax, angle)
                for base in steps:
                    q0 = turn(0, base)
                    m0 = offsets[0] @ q0.to_matrix().to_4x4()
                    for outer in steps:
                        q1, q2 = turn(1, outer), turn(2, outer)
                        m1 = m0 @ offsets[1] @ q1.to_matrix().to_4x4()
                        m2 = m1 @ offsets[2] @ q2.to_matrix().to_4x4()
                        cost = 0.0
                        for pt in (m0 @ mids[0], m1.translation, m1 @ mids[1], m2.translation, m2 @ mids[2], m2 @ tip):
                            w = pt - p
                            cost += ((w - a * w.dot(a)).length - WRAP) ** 2
                        if best is None or cost < best[0]:
                            best = (cost, (q0, q1, q2))
            for b, q in zip(chain, best[1]):
                curls[b.name] = q
            miss[f"{finger}_{side}"] = round(1000 * math.sqrt(best[0] / 6), 1)
    return curls, miss


def _key_fingers(act, curls, length):
    """Key the finger turns of `curls` in `act`, the same in each frame."""
    curves = {(_bone(fc), fc.data_path.split(".")[-1], fc.array_index): fc for fc in _fcurves(act)}
    for bone, q in curls.items():
        for i in range(4):
            fc = curves[(bone, "rotation_quaternion", i)]
            fc.keyframe_points.clear()
            for f in (0, length):
                fc.keyframe_points.insert(f, q[i])


def rebuild(name, source, clip, passes=6):
    """Make the authored action `source` again on a fitted rig, into its game clip `clip`.

    A fitted file (fit_rig, center_elbows) has no Quaternius clips. The stance and the fists come from
    the first frame of the game clip, which already holds the lean of the first key. The socket comes
    from the `weapon` bone. Only the spine lean and the arms get new keys."""
    spec = AUTHORED[source]
    arm = bpy.data.objects[name]
    if bpy.context.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    socket = _socket_from_bone(arm, "fist" if spec.get("held_axis") == "fist" else "weapon")
    curls, finger_miss = _fist_curls(arm) if spec.get("held_axis") == "fist" else ({}, {})
    path = _guide(spec)
    shift = {side: {f: Vector() for f in path} for side in ("l", "r")}
    for _ in range(passes):   # each pass moves the left target by the palm error of the last pass
        act = _still_copy(arm, clip, source, spec["length"], spec.get("grip_fingers"))
        _lean(arm, act, spec["keys"], base=spec["keys"][0][3])
        _key_fingers(act, curls, spec["length"])
        made = _targets(arm, spec, path, shift)
        hand_turn, wrist_bend = _bake_arms(arm, act, spec["length"], made, path, socket, spec["held_axis"], _left_hole(arm))
        error = _fist_error(arm, spec, path)
        for side in shift:
            for f in path:
                shift[side][f] += error[side][f]
    arm.animation_data.action = None
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    bpy.data.actions.remove(bpy.data.actions[clip])
    act.name = clip
    act.use_fake_user = True
    return {"clip": clip, "max_hand_turn_deg": round(hand_turn, 1), "max_wrist_bend_deg": round(wrist_bend, 1),
            "fist_error_cm": {side: round(100 * max(e.length for e in error[side].values()), 1) for side in error},
            "finger_miss_mm": finger_miss}



# ------------------------------------------------------------------ New moves on a finished character
#
# make(name, source) makes a clip of MOVES on a rig that already has its game clips (also a fitted rig).
# It needs no Quaternius clip: the body comes from game clips of the same file, so the clip fits the rig.
# Character space as above: x right, y forward, z up, origin between the feet. A key frame may be "end".
#
#   stance       game clip: its first frame is the still body
#   legs         game clip (optional): its full cycle moves the legs and the pelvis from frame "windup" on
#   windup       frames before the leg cycle starts (rig.json `loopFrom` x fps wins when the clip has one)
#   base_lean    the forward lean (degrees) that the stance already has
#   body         (frame, lean, drop): spine lean in degrees, pelvis drop in m (the knees bend, the feet stay)
#   carry        the hands follow this bone: a key point moves with the bone from its place in the stance
#   poles        the elbows point to these points
#   hands        per side: (frame, wrist, fingers, palm, finger state). fingers and palm are directions.
#                finger states: "open" (straight), "fist" (wrapped round a handle), "grip" (the idle grip of
#                the right hand), "stance" (as in the first frame of the stance)
#   grip_keys    instead of hands: the HAMMER form (frame, grip, handle, lean, ease) for a two-handed handle
#                in the fists. The handle runs through the `fist` bone, as in rebuild().
#   prop         keys of the `weapon` socket (a pistol in the game): (frame, mode, ...)
#                "hip": in its holster at the right hip, carried by the pelvis
#                "hand": in the right hand (the socket at rest). "hand_flip": in the right hand, upside down
#                "air": (frame, "air", point, spin degrees): free flight, carried like the hands. The side of the
#                pistol faces the viewer in front, the muzzle to +x, the spin turns it in the picture plane
#                Between two keys of one mode the socket follows that mode. Else it blends between the
#                places of the two keys (a smooth curve through the air keys).

LEG_BONES = ("pelvis", "thigh_l", "calf_l", "foot_l", "ball_l", "thigh_r", "calf_r", "foot_r", "ball_r")
RIG_JSON = os.path.join(GAME, "data", "view", "rig.json")
PALM = {"l": 1.0, "r": -1.0}   # the hand bone +x is the palm of the left hand, -x the palm of the right hand

FUMBLE = {
    "clip": "fumble",
    "stance": "hammer",
    "base_lean": 8,
    "length": 60,
    "carry": "spine_03",
    "legs": "walk",
    # He stumbles toward the player while he looks for the pistol: the walk cycle from frame 6 to 34.
    # The game moves him at walkClipSpeed in that time ("stumble" in levelEffects.json).
    "legs_window": (6, 34, 5),
    "poles": {"l": (-0.9, -0.4, 0.9), "r": (0.9, -0.4, 0.9)},
    "body": [
        (0, 8, 0.0), (4, -12, 0.0), (9, 12, 0.0), (14, 14, 0.0), (20, 2, 0.0),
        (26, -4, 0.0), (34, 2, 0.0), (40, -2, 0.14), (44, -2, 0.16), (50, 6, 0.14), (60, 6, 0.14),
    ],
    "head": [(0, 0), (9, -6), (16, -6), (22, 6), (60, 6)],
    "hands": {
        # The pistol tumbles at chest height in front of the shirt. The open hands frame it at the sides.
        "r": [
            (0, (0.06, 0.40, 1.10), (0, 1, 0.2), (-1, 0, 0), "stance"),
            (4, (0.40, 0.22, 1.58), (0.3, 0, 1), (0, 1, 0), "open"),       # startled: hands fly open
            (9, (0.38, 0.14, 1.04), (0, 0, -1), (-1, 0, 0), "open"),       # slaps the hip: misses
            (11, (0.40, 0.20, 1.14), (0, 0, -1), (-1, 0, 0), "open"),
            (14, (0.32, -0.02, 1.04), (0, 0, -1), (-1, 0, 0), "grip"),     # finds the pistol
            (20, (0.24, 0.38, 1.30), (0, 1, 0.3), (-1, 0, 0), "grip"),     # pulls it
            (23, (0.20, 0.42, 1.34), (0, 1, 0.4), (-1, 0, 0), "open"),     # it slips
            (28, (0.32, 0.38, 1.40), (0, 0.4, 1), (-1, 0.3, 0), "open"),
            (33, (0.26, 0.42, 1.26), (0, 0.5, 1), (-1, 0.2, 0), "open"),
            (38, (0.32, 0.40, 1.40), (0, 0.5, 1), (-1, 0.2, 0), "open"),
            (43, (0.32, 0.42, 1.36), (0.1, 0.5, 1), (-1, 0.2, 0), "open"),  # the freeze: open hands beside the pistol
            (48, (0.16, 0.38, 1.26), (-0.6, 0.6, 0), (0, 0, 1), "grip"),    # catches it the wrong way
            (60, (0.16, 0.38, 1.24), (-0.6, 0.6, 0), (0, 0, 1), "grip"),
        ],
        "l": [
            (0, (0.00, 0.32, 1.05), (0, 1, 0.2), (1, 0, 0), "stance"),
            (4, (-0.40, 0.22, 1.58), (-0.3, 0, 1), (0, 1, 0), "open"),
            (14, (-0.36, 0.20, 1.42), (-0.2, 0.3, 1), (0, 1, 0), "open"),
            (20, (-0.12, 0.40, 1.24), (0.3, 1, 0), (0, 0, 1), "open"),
            (28, (-0.22, 0.40, 1.36), (0, 0.4, 1), (1, 0.3, 0), "open"),
            (33, (-0.20, 0.44, 1.46), (0, 0.5, 1), (1, 0.2, 0), "open"),   # bats it up again
            (38, (-0.26, 0.40, 1.32), (0, 0.5, 1), (1, 0.2, 0), "open"),
            (43, (-0.28, 0.42, 1.36), (-0.1, 0.5, 1), (1, 0.2, 0), "open"),
            (48, (-0.08, 0.42, 1.20), (0.6, 0.6, 0), (0, 0, 1), "open"),
            (60, (-0.08, 0.42, 1.18), (0.6, 0.6, 0), (0, 0, 1), "open"),
        ],
    },
    "prop": [
        (0, "hip", (0.34, -0.04, 1.02)),
        (14, "hip", (0.34, -0.04, 1.02)),
        (15, "hand"),
        (22, "hand"),
        # free flight: (frame, "air", point, spin in the picture plane). The side of the pistol faces the player.
        # The grip is the origin and the muzzle points to +x: x -0.08 centres the pistol on the shirt.
        (25, "air", (0.00, 0.46, 1.30), 60),
        (29, "air", (-0.08, 0.48, 1.40), 160),
        (33, "air", (-0.10, 0.48, 1.18), 250),
        (37, "air", (-0.06, 0.48, 1.34), 330),
        (41, "air", (-0.08, 0.48, 1.26), 400),
        (44, "air", (-0.08, 0.48, 1.24), 430),   # the freeze: free in the air in front of the shirt
        (47, "air", (0.04, 0.44, 1.18), 480),
        (48, "hand_flip"),
        (60, "hand_flip"),
    ],
}

CHARGE = {
    "clip": "charge_hammer",
    "stance": "hammer",
    "legs": "run",
    "windup": 12,
    "base_lean": 8,
    "carry": "spine_03",
    "hand_gap": 0.16,
    "held_axis": "fist",
    "passes": 10,
    "poles": {"l": (-1.2, 0.3, 2.0), "r": (1.2, 0.3, 2.0)},
    "body": [(0, 8, 0.0), (4, 4, 0.0), (7, 4, 0.0), (12, 6, 0.0), ("end", 6, 0.0)],   # a lean back carries the fists behind the head
    "head": [(0, 0), (7, 0), (12, 12), ("end", 12)],   # he looks at the player, not at the floor
    "grip_keys": [
        # frame, grip, handle, lean (unused here), ease. The fists go up in front of the face, not through it.
        # The handle tilts back: the hammer head stays low enough for the photo and clear of the hat.
        (0, (0.03, 0.40, 1.12), (0.0, 0.55, 0.84), 0, "BEZIER"),
        (3, (0.03, 0.62, 1.55), (0.0, 0.20, 0.98), 0, "BEZIER"),
        (7, (0.03, 0.50, 1.96), (0.0, -0.70, 0.71), 0, "BEZIER"),
        (12, (0.03, 0.48, 1.92), (0.0, -0.92, 0.40), 0, "BEZIER"),
        ("end", (0.03, 0.48, 1.92), (0.0, -0.92, 0.40), 0, "BEZIER"),
    ],
}

PUSH = {
    "clip": "push",
    "stance": "hammer",
    "base_lean": 8,
    "legs": "walk",      # the walk cycle on the spot: the feet slip back, as on a heavy load
    "stride": 0.45,      # short struggling steps
    "windup": 0,
    "carry": "spine_03",
    "poles": {"l": (-0.9, -0.1, 0.7), "r": (0.9, -0.1, 0.7)},
    "body": [(0, 30, 0.0), ("end", 30, 0.0)],
    "hands": {
        # Both palms flat on the load at chest height. A short shove in the middle of the cycle.
        # Keys are in the stance before the lean: the lean of 30 degrees turns the fingers forward.
        # A wrist bend near 90 degrees tears the skin: the fingers point up and forward, not straight up.
        "r": [(0, (0.22, 0.40, 1.34), (0.1, 0.8, 0.6), (0, 1, 0), "open"), ("half", (0.22, 0.44, 1.36), (0.1, 0.8, 0.6), (0, 1, 0), "open"),
              ("end", (0.22, 0.40, 1.34), (0.1, 0.8, 0.6), (0, 1, 0), "open")],
        "l": [(0, (-0.22, 0.44, 1.36), (-0.1, 0.8, 0.6), (0, 1, 0), "open"), ("half", (-0.22, 0.40, 1.34), (-0.1, 0.8, 0.6), (0, 1, 0), "open"),
              ("end", (-0.22, 0.44, 1.36), (-0.1, 0.8, 0.6), (0, 1, 0), "open")],
    },
}

MOVES = {"Fumble": FUMBLE, "Charge_Hammer": CHARGE, "Push": PUSH}
AUTHORED.update(MOVES)


def _rig_clip(clip):
    return next((c for c in json.load(open(RIG_JSON))["clips"] if c["name"] == clip), {})


def _frames(keys, length):
    """Key frames with "end" (the last frame) and "half" (the middle frame) resolved."""
    at = {"end": length, "half": length // 2}
    return [(at.get(k[0], k[0]) if isinstance(k[0], str) else k[0],) + tuple(k[1:]) for k in keys]


def _smooth(t):
    return t * t * (3 - 2 * t)


def _curve(keys, f, pick):
    """Catmull-Rom through the points pick(key) of the keys, at frame f (clamped at the ends)."""
    frames = [k[0] for k in keys]
    if f <= frames[0]:
        return Vector(pick(keys[0]))
    if f >= frames[-1]:
        return Vector(pick(keys[-1]))
    i = max(j for j in range(len(keys) - 1) if frames[j] <= f)
    t = (f - frames[i]) / (frames[i + 1] - frames[i])
    p = [Vector(pick(keys[max(0, min(len(keys) - 1, j))])) for j in (i - 1, i, i + 1, i + 2)]
    return 0.5 * (2 * p[1] + (p[2] - p[0]) * t + (2 * p[0] - 5 * p[1] + 4 * p[2] - p[3]) * t * t
                  + (3 * p[1] - p[0] - 3 * p[2] + p[3]) * t ** 3)


def _hand_turn(side, fingers, palm):
    """The turn of a hand bone in character space from the finger direction and the palm direction."""
    y = Vector(fingers).normalized()
    p = Vector(palm)
    p = (p - y * p.dot(y)).normalized()
    x = p * PALM[side]
    z = x.cross(y)
    return Matrix((x, y, z)).transposed().to_quaternion()


def _overlay_legs(arm, act, legs, start, length, stride=1.0, window=None):
    """Copy the full cycle of the game clip `legs` onto the leg bones and the pelvis of `act`, from frame `start` on.

    `stride` below 1 blends each pose toward the stance (a slerp for turns): shorter steps on the same beat.
    Do not blend quaternion parts one by one: a sign flip between two keys then turns a leg backward.
    `window` (start, end, ramp): the cycle plays only from start to end, and fades in and out over ramp frames.
    Returns the weight of the cycle in each frame."""
    src = bpy.data.actions[legs]
    s0, s1 = src.frame_range
    cycle = int(round(s1 - s0))
    weight = {}
    for f in range(0, length + 1):
        if window is None:
            weight[f] = stride if f >= start else 0.0
        else:
            a, b, ramp = window
            w = 0.0 if f <= a or f >= b else min(1.0, (f - a) / ramp, (b - f) / ramp)
            weight[f] = stride * _smooth(w)
    curves = {(_bone(fc), fc.data_path.split(".")[-1], fc.array_index): fc for fc in _fcurves(act)}
    source = {(_bone(fc), fc.data_path.split(".")[-1], fc.array_index): fc for fc in _fcurves(src)}
    for bone in LEG_BONES:
        for prop, size in (("rotation_quaternion", 4), ("location", 3)):
            keys = [(bone, prop, i) for i in range(size)]
            if not all(k in curves and k in source for k in keys):
                continue
            still = [curves[k].evaluate(0) for k in keys]
            for k in keys:
                curves[k].keyframe_points.clear()
            for f in range(0, length + 1):
                at = s0 + (max(0, f - start) % cycle)
                value = [source[k].evaluate(at) for k in keys]
                if prop == "rotation_quaternion":
                    a, b = Quaternion(still), Quaternion(value)
                    if a.dot(b) < 0:
                        b.negate()
                    value = list(a.slerp(b, weight[f]))
                else:
                    value = [s + weight[f] * (v - s) for s, v in zip(still, value)]
                for k, v in zip(keys, value):
                    curves[k].keyframe_points.insert(f, v)
    return weight


def _drop(arm, act, body):
    """Key the pelvis down by `drop` m at each body key (armature space)."""
    pb = arm.pose.bones["pelvis"]
    root = arm.pose.bones[pb.parent.name] if pb.parent else None
    offset = (pb.parent.bone.matrix_local.inverted() @ pb.bone.matrix_local) if pb.parent else pb.bone.matrix_local
    _set(arm, 0)
    space = ((root.matrix if root else Matrix.Identity(4)) @ offset).to_3x3().inverted()
    still = pb.location.copy()
    for frame, _lean_deg, drop in body:
        pb.location = still + space @ Vector((0.0, 0.0, -drop))
        pb.keyframe_insert("location", frame=frame)


def _carry(arm, spec, length, ref):
    """The move of the carry bone from its place in the stance, in each frame."""
    out = {}
    for f in range(0, length + 1):
        _set(arm, f)
        out[f] = arm.pose.bones[spec["carry"]].matrix @ ref.inverted()
    return out


def _plant_legs(stored, feet, frames=None):
    """Two-bone leg IK in pure math: each ankle goes back to its planted place, the knee bends forward."""
    for f in (frames if frames is not None else stored):
        for s in ("l", "r"):
            th, ca, fo = f"thigh_{s}", f"calf_{s}", f"foot_{s}"
            target, foot_turn = feet[s]
            h, k, a = (stored[f][b].translation.copy() for b in (th, ca, fo))
            la, lb = (k - h).length, (a - k).length
            d = min((target - h).length, la + lb - 1e-4)
            dirn = (target - h).normalized()
            perp = (k - h) - dirn * (k - h).dot(dirn)
            if perp.length < 1e-4:
                perp = Vector((0.0, 1.0, 0.0)) - dirn * dirn.y
            perp.normalize()
            cos_h = max(-1.0, min(1.0, (la * la + d * d - lb * lb) / (2 * la * d)))
            k2 = h + la * (dirn * cos_h + perp * math.sqrt(1 - cos_h * cos_h))
            q1 = (k - h).rotation_difference(k2 - h).to_matrix().to_4x4()
            turn = Matrix.Translation(h) @ q1 @ Matrix.Translation(-h)
            for b in (th, ca, fo):
                stored[f][b] = turn @ stored[f][b]
            a1 = stored[f][fo].translation.copy()
            q2 = (a1 - k2).rotation_difference(target - k2).to_matrix().to_4x4()
            turn = Matrix.Translation(k2) @ q2 @ Matrix.Translation(-k2)
            for b in (ca, fo):
                stored[f][b] = turn @ stored[f][b]
            stored[f][fo] = Matrix.Translation(target) @ foot_turn.to_matrix().to_4x4()


def _write_keys(arm, act, stored, bones, frames):
    """Key the local turns of `bones` from their armature-space matrices in `stored`."""
    curves = {(_bone(fc), fc.data_path.split(".")[-1], fc.array_index): fc for fc in _fcurves(act)}
    last = {}
    for b in bones:
        for i in range(4):
            curves[(b, "rotation_quaternion", i)].keyframe_points.clear()
    for f in frames:
        for b in bones:
            bone = arm.data.bones[b]
            rest = bone.parent.matrix_local.inverted() @ bone.matrix_local
            q = (rest.inverted() @ stored[f][bone.parent.name].inverted() @ stored[f][b]).to_quaternion()
            if b in last and last[b].dot(q) < 0:
                q.negate()
            last[b] = q
            for i in range(4):
                curves[(b, "rotation_quaternion", i)].keyframe_points.insert(f, q[i])


def _finger_states(arm, stance):
    """The finger turns of each finger state: {state: {bone: Quaternion}}."""
    bones = [b.name for b in arm.data.bones if b.name.startswith(FINGER_PREFIXES) and "leaf" not in b.name]
    def first(action):
        out = {}
        curves = {(_bone(fc), fc.data_path.split(".")[-1], fc.array_index): fc for fc in _fcurves(action)}
        for b in bones:
            q = [curves[(b, "rotation_quaternion", i)].evaluate(action.frame_range[0]) if (b, "rotation_quaternion", i) in curves else (1, 0, 0, 0)[i] for i in range(4)]
            out[b] = Quaternion(q)
        return out
    curls, _miss = _fist_curls(arm) if "fist" in arm.data.bones else ({}, {})
    return {"open": {b: Quaternion() for b in bones}, "stance": first(bpy.data.actions[stance]),
            "grip": first(bpy.data.actions["idle"]), "fist": {b: curls.get(b, Quaternion()) for b in bones}}


def _key_finger_states(act, states, hands):
    curves = {(_bone(fc), fc.data_path.split(".")[-1], fc.array_index): fc for fc in _fcurves(act)}
    for side, keys in hands.items():
        for fc in [c for (b, _p, _i), c in curves.items() if b.endswith("_" + side) and b.startswith(FINGER_PREFIXES)]:
            fc.keyframe_points.clear()
        for k in keys:
            for b, q in states[k[4]].items():
                if not b.endswith("_" + side) or (b, "rotation_quaternion", 0) not in curves:
                    continue
                for i in range(4):
                    curves[(b, "rotation_quaternion", i)].keyframe_points.insert(k[0], q[i])


def _air(point, spin):
    """A free prop: its left side faces the viewer in front (+y), the muzzle to the right (+x), turned by spin in the picture plane."""
    return Matrix.Translation(Vector(point)) @ Matrix.Rotation(math.radians(spin), 4, "Y") @ Matrix.Rotation(-math.pi / 2, 4, "Z")


def _prop_keys(arm, act, spec, stored, frames, hip_ref, carry):
    """Key the `weapon` socket so the held model follows the prop keys (see the table above MOVES)."""
    bones = arm.data.bones
    offset = bones["hand_r"].matrix_local.inverted() @ bones["weapon"].matrix_local
    keys = spec["prop"]

    def place(key, f):
        mode = key[1]
        hand = stored[f]["hand_r"] @ offset
        if mode == "hand":
            return hand
        if mode == "hand_flip":   # upside down about the barrel (a turn about z points the barrel through the forearm)
            return hand @ Matrix.Rotation(math.pi, 4, "Y")
        if mode == "hip":
            return stored[f]["pelvis"] @ hip_ref
        return carry[f] @ _air(key[2], key[3])

    pb = arm.pose.bones["weapon"]
    pb.rotation_mode = "QUATERNION"
    last = None
    for f in frames:
        i = max(j for j in range(len(keys)) if keys[j][0] <= f) if f >= keys[0][0] else 0
        k0, k1 = keys[i], keys[min(i + 1, len(keys) - 1)]
        if k0[1] == k1[1] or k0 is k1:
            if k0[1] == "air":
                air = [k for k in keys if k[1] == "air"]
                spin = k0[3] + (k1[3] - k0[3]) * ((f - k0[0]) / max(1, k1[0] - k0[0]))
                m = carry[f] @ _air(_curve(air, f, lambda k: k[2]), spin)
            else:
                m = place(k0, f)
        else:   # blend between the places of the two keys
            t = _smooth((f - k0[0]) / (k1[0] - k0[0]))
            a, b = place(k0, k0[0]), place(k1, k1[0])
            q = a.to_quaternion().slerp(b.to_quaternion(), t)
            m = Matrix.Translation(a.translation.lerp(b.translation, t)) @ q.to_matrix().to_4x4()
        basis = offset.inverted() @ stored[f]["hand_r"].inverted() @ m
        loc, q, _scale = basis.decompose()
        if last is not None and last.dot(q) < 0:
            q.negate()
        last = q
        pb.location, pb.rotation_quaternion = loc, q
        pb.keyframe_insert("location", frame=f)
        pb.keyframe_insert("rotation_quaternion", frame=f)


def _base(arm, spec, clip, length, windup):
    """The body of a move without the arms: the stance, the leg cycle, the lean and the pelvis drop."""
    act = _still_copy(arm, spec["stance"], clip, length, None)
    weight = {f: 0.0 for f in range(0, length + 1)}
    if spec.get("legs"):
        window = spec.get("legs_window")
        weight = _overlay_legs(arm, act, spec["legs"], window[0] if window else windup, length, spec.get("stride", 1.0), window)
    body = _frames(spec["body"], length)
    _lean(arm, act, [(f, None, None, lean, "BEZIER") for f, lean, _d in body], base=spec.get("base_lean", 0))
    if spec.get("head"):   # (frame, degrees up): the face stays up while the body leans
        _lean(arm, act, [(f, None, None, -up, "BEZIER") for f, up in _frames(spec["head"], length)], bones=("neck_01", "Head"))
    act["leg_weight"] = [weight[f] for f in range(0, length + 1)]
    if any(d for _f, _l, d in body):
        _drop(arm, act, body)
    return act


def make(name, source, clip=None):
    """Make the move `source` of MOVES on the armature `name` as the action `clip` (default: the game clip name)."""
    spec = MOVES[source]
    clip = clip or spec["clip"]
    arm = bpy.data.objects[name]
    if bpy.context.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    fps = bpy.context.scene.render.fps
    loop_from = _rig_clip(spec["clip"]).get("loopFrom")
    windup = int(round(loop_from * fps)) if loop_from is not None else spec.get("windup", 0)
    if spec.get("legs") and not spec.get("legs_window"):
        s0, s1 = bpy.data.actions[spec["legs"]].frame_range
        length = windup + int(round(s1 - s0))
    else:
        length = spec["length"]
    frames = list(range(0, length + 1))
    # The stance before the lean: the reference place of the carry bone and of the feet.
    _still_copy(arm, spec["stance"], clip, length, None)
    _set(arm, 0)
    ref = arm.pose.bones[spec["carry"]].matrix.copy()
    feet = {s: (arm.pose.bones[f"foot_{s}"].head.copy(), arm.pose.bones[f"foot_{s}"].matrix.to_quaternion()) for s in ("l", "r")}
    hip_ref = None
    if spec.get("prop"):
        hip = next(k for k in spec["prop"] if k[1] == "hip")
        hip_ref = arm.pose.bones["pelvis"].matrix.inverted() @ (Matrix.Translation(Vector(hip[2])) @ Matrix.Rotation(-math.pi / 2, 4, "X"))
    act = _base(arm, spec, clip, length, windup)
    carry = _carry(arm, spec, length, ref)
    info = {"clip": clip, "frames": length, "seconds": round(length / fps, 3), "loop_from_seconds": round(windup / fps, 3)}

    if spec.get("grip_keys"):   # a two-handed handle in the fists, as rebuild()
        gspec = dict(spec, keys=_frames(spec["grip_keys"], length), length=length)
        path = {f: (carry[f] @ g, (carry[f].to_3x3() @ h).normalized()) for f, (g, h) in _guide(gspec).items()}
        socket = _socket_from_bone(arm, "fist")
        curls, _miss = _fist_curls(arm)
        shift = {side: {f: Vector() for f in path} for side in ("l", "r")}
        for _ in range(spec.get("passes", 8)):
            act = _base(arm, spec, clip, length, windup)
            _key_fingers(act, curls, length)
            made = _targets(arm, gspec, path, shift)
            hand_turn, wrist_bend = _bake_arms(arm, act, length, made, path, socket, "fist", _left_hole(arm))
            error = _fist_error(arm, gspec, path)
            for side in shift:
                for f in path:
                    shift[side][f] += error[side][f]
        info.update(max_wrist_bend_deg=round(wrist_bend, 1),
                    fist_error_cm={s: round(100 * max(e.length for e in error[s].values()), 1) for s in error})
    else:   # each hand on its own keyed path, with a keyed hand turn
        hands = {s: _frames(k, length) for s, k in spec["hands"].items()}
        made = []
        for side in ("l", "r"):
            target = bpy.data.objects.new(f"IK_target_{side}", None)
            pole = bpy.data.objects.new(f"IK_pole_{side}", None)
            for o in (target, pole):
                bpy.context.scene.collection.objects.link(o)
                o.parent = arm
                made.append(o)
            pole.location = spec["poles"][side]
            for f in frames:
                target.location = carry[f] @ _curve(hands[side], f, lambda k: k[1])
                target.keyframe_insert("location", frame=f)
            c = arm.pose.bones[f"lowerarm_{side}"].constraints.new("IK")
            c.name, c.target, c.pole_target, c.pole_angle, c.chain_count = "AUTHORED_IK", target, pole, math.radians(-90), 2
        bones = [f"{b}_{s}" for s in ("l", "r") for b in ARM_CHAIN]
        need = set(bones) | {arm.pose.bones[b].parent.name for b in bones} | set(LEG_BONES) | {"pelvis"}
        stored = {}
        for f in frames:
            _set(arm, f)
            stored[f] = {b: arm.pose.bones[b].matrix.copy() for b in need}
        for side in ("l", "r"):
            arm.pose.bones[f"lowerarm_{side}"].constraints.remove(arm.pose.bones[f"lowerarm_{side}"].constraints["AUTHORED_IK"])
        for o in made:
            a = o.animation_data.action if o.animation_data else None
            bpy.data.objects.remove(o)
            if a and a.users == 0:
                bpy.data.actions.remove(a)
        # The hand turn: blended between the keys, carried by the carry bone. The forearm takes its twist share.
        bend = {"l": 0.0, "r": 0.0}
        share = _twist_share()
        for side in ("l", "r"):
            keys = hands[side]
            turns = [_hand_turn(side, k[2], k[3]) for k in keys]
            lower, hand = f"lowerarm_{side}", f"hand_{side}"
            rest = (arm.data.bones[lower].matrix_local.inverted() @ arm.data.bones[hand].matrix_local).to_quaternion()
            for f in frames:
                i = max(j for j in range(len(keys)) if keys[j][0] <= f) if f >= keys[0][0] else 0
                j = min(i + 1, len(keys) - 1)
                t = 0.0 if i == j else _smooth((f - keys[i][0]) / (keys[j][0] - keys[i][0]))
                q = carry[f].to_quaternion() @ turns[i].slerp(turns[j], t)
                head = stored[f][hand].translation.copy()
                stored[f][hand] = Matrix.Translation(head) @ q.to_matrix().to_4x4()
                rel = (stored[f][lower].inverted() @ stored[f][hand]).to_quaternion()
                tw = rest.inverted() @ rel
                stored[f][lower] = stored[f][lower] @ Matrix.Rotation(share * 2.0 * math.atan2(tw.y, tw.w), 4, "Y")
                stored[f][hand] = Matrix.Translation(head) @ q.to_matrix().to_4x4()
                bend[side] = max(bend[side], math.degrees(stored[f][hand].col[1].xyz.angle(stored[f][lower].col[1].xyz)))
        write = list(bones)
        if any(d for _f, _l, d in spec["body"]):   # plant the feet where the leg cycle does not play
            weight = list(act["leg_weight"])
            _plant_legs(stored, feet, [f for f in frames if weight[f] == 0.0])
            write += [f"{b}_{s}" for s in ("l", "r") for b in ("thigh", "calf", "foot")]
        _write_keys(arm, act, stored, write, frames)
        _key_finger_states(act, _finger_states(arm, spec["stance"]), hands)
        if spec.get("prop"):
            arm.animation_data.action = act
            _prop_keys(arm, act, spec, stored, frames, hip_ref, carry)
        info["max_wrist_bend_deg"] = {s: round(v, 1) for s, v in bend.items()}
    arm.animation_data.action = None
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    act.use_fake_user = True
    return info
