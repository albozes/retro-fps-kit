"""Rig a generated character mesh (image-to-3D, A-pose) to the Quaternius skeleton.

Run in Blender with runpy.run_path(...), in an empty file. Call the steps in
separate MCP calls (a file reset and an import in one call fail):
  ns["load"](glb_path, name)   -> imports the mesh and the Quaternius body, aligns them
  ns["fit_forearms"](name)      -> makes the skeleton forearms as long as the mesh forearms
  ns["bind"](name)              -> poses the skeleton to the mesh, copies weights,
                                   moves the mesh to the skeleton rest pose (T-pose)
  ns["pose"](name, clip, frame) -> plays a clip for a check
Then, for the game (see the section "game asset" below and skills/make-character/rig.md):
  face_game -> game_clips -> add_weapon_socket -> save the .blend -> game_texture
  -> make_asset -> export with tools/blender/export_glb.py

No geometry is made by hand. The weights come from the Quaternius body.
Blender space: the character faces -Y, his left side is +X.
"""
import math
import os
import runpy

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ENGINE, PROJECT, GAME = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))["PLACES"]
VARIANTS = os.path.join(ENGINE, "tools", "blender", "body_variants.py")
CLIPS = os.path.join(ENGINE, "tools", "blender", "rig", "moves.glb")   # see README.md there


def tri_count(obj):
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


def apply_transform(obj):
    me = obj.data
    me.transform(obj.matrix_world)
    obj.matrix_world = Matrix.Identity(4)


def crotch_height(obj, x=0.0, y=None):
    """Lowest point of the mesh straight above (x, y) between the legs."""
    if y is None:
        ys = [v.co.y for v in obj.data.vertices]
        y = (min(ys) + max(ys)) / 2
    bvh = BVHTree.FromObject(obj, bpy.context.evaluated_depsgraph_get())
    hit = bvh.ray_cast(Vector((x, y, -1.0)), Vector((0, 0, 1)), 10.0)
    return hit[0].z if hit[0] else None


def front_widths(obj, z0, z1, step=0.01, xmax=1.0):
    """Front silhouette: for each height, the width of the solid run through x = 0."""
    bvh = BVHTree.FromObject(obj, bpy.context.evaluated_depsgraph_get())
    xs = np.arange(-xmax, xmax + step / 2, step)
    c = len(xs) // 2
    rows = []
    for z in np.arange(z0, z1 + step / 2, step):
        hit = [bvh.ray_cast(Vector((float(x), -3.0, float(z))), Vector((0, 1, 0)), 6.0)[0] is not None for x in xs]
        if not hit[c]:
            rows.append((float(z), 0.0))
            continue
        lo = c
        while lo > 0 and hit[lo - 1]:
            lo -= 1
        hi = c
        while hi < len(xs) - 1 and hit[hi + 1]:
            hi += 1
        rows.append((float(z), (hi - lo + 1) * step))
    return rows


def neck_height(obj):
    """Middle of the narrowest band above the shoulders (first local minimum of the width).

    The crotch of baggy trousers hangs low, so the neck is the better scale landmark."""
    co = np.array([v.co[:] for v in obj.data.vertices])
    top = float(co[:, 2].max())
    rows = front_widths(obj, 0.6 * top, top)
    start = max(range(len(rows)), key=lambda i: rows[i][1])   # widest row: shoulders and arms
    i = start
    while i + 1 < len(rows) and rows[i + 1][1] <= rows[i][1]:
        i += 1
    w = rows[i][1]
    band = [z for z, width in rows[start:i + 1] if abs(width - w) < 1e-6]
    j = i
    while j + 1 < len(rows) and abs(rows[j + 1][1] - w) < 1e-6:
        band.append(rows[j + 1][0])
        j += 1
    return (min(band) + max(band)) / 2


def load(glb_path, name, height=None, turn=0):
    """`height` (m) of a body that is not built like a person (fit_body.py). Without it the neck gives the scale.
    `turn` (degrees): added when the search for the front fails, for example 180 for a character with a large back."""
    variants = runpy.run_path(VARIANTS)
    arm, body = variants["import_base"]("male", name)
    for o in list(arm.children):
        if o != body:
            bpy.data.objects.remove(o)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=glb_path)
    new = [o for o in bpy.data.objects if o not in before]
    mesh = next(o for o in new if o.type == "MESH")
    for o in new:
        if o != mesh:
            bpy.data.objects.remove(o)
    mesh.parent = None
    apply_transform(mesh)
    mesh.name = name + "_mesh"
    co = np.array([v.co[:] for v in mesh.data.vertices])
    # Facing: the boot toes stick out to the front of the lower legs.
    lo, hi = co[:, 2].min(), co[:, 2].max()
    h = hi - lo
    feet = co[co[:, 2] < lo + 0.03 * h]
    shins = co[(co[:, 2] > lo + 0.15 * h) & (co[:, 2] < lo + 0.25 * h)]
    span = co.max(axis=0) - co.min(axis=0)
    depth_axis = 0 if span[0] < span[1] else 1   # the arms span the wide axis
    forward = np.sign(feet[:, depth_axis].mean() - shins[:, depth_axis].mean())
    # Turn so that forward becomes -Y.
    if depth_axis == 0:
        angle = -math.pi / 2 if forward > 0 else math.pi / 2
    else:
        angle = 0.0 if forward < 0 else math.pi
    angle += math.radians(turn)
    mesh.data.transform(Matrix.Rotation(angle, 4, "Z"))
    # Feet on the floor, centered.
    co = np.array([v.co[:] for v in mesh.data.vertices])
    mesh.data.transform(Matrix.Translation(Vector((-(co[:, 0].min() + co[:, 0].max()) / 2,
                                                    -(co[:, 1].min() + co[:, 1].max()) / 2, -co[:, 2].min()))))
    # Scale: the neck height of the mesh matches the neck height of the body.
    target = neck_height(body)
    s = height / float(np.ptp(co[:, 2])) if height else target / neck_height(mesh)
    mesh.data.transform(Matrix.Scale(s, 4))
    co = np.array([v.co[:] for v in mesh.data.vertices])
    return {"mesh": mesh.name, "triangles": tri_count(mesh), "turn_deg": round(math.degrees(angle)),
            "scale": round(s, 4), "height": round(float(co[:, 2].max()), 3),
            "width": round(float(co[:, 0].max() - co[:, 0].min()), 3), "neck_body": round(target, 3),
            "crotch_body": round(crotch_height(body), 3), "crotch_mesh": round(crotch_height(mesh), 3)}


HAND_LENGTH = 0.118     # wrist to middle finger tip, part of the body height (measured on a man with bare arms)
HAND_SHORTEST = 0.108   # a shorter hand means that the search stopped inside the palm


def mesh_wrist(mesh, shoulder, side):
    """Distance from the shoulder joint to the mesh wrist, along the line to the finger tip.

    The wrist is the last thin slice before the hand gets wider. A long sleeve is thicker than a hand, so that
    search can stop inside the palm. Then the wrist lies HAND_LENGTH of the body height behind the finger tip."""
    co = np.unique(np.round(np.array([v.co[:] for v in mesh.data.vertices]), 5), axis=0)
    s = np.array(shoulder[:])
    tip = co[np.argmax(co[:, 0] * side)]
    length = float(np.linalg.norm(tip - s))
    axis = (tip - s) / length
    rel = co - s
    t = rel @ axis
    perp = np.linalg.norm(rel - np.outer(t, axis), axis=1)
    rows = []
    for d in np.arange(0.45 * length, 0.95 * length, 0.01):
        sl = (np.abs(t - d) < 0.012) & (perp < 0.13)
        if sl.sum():
            rows.append((float(d), float(perp[sl].max())))
    # The hand is the widest part near the tip. Walk back from it to the first thin slice.
    hand = max(range(len(rows)), key=lambda i: rows[i][1] if rows[i][0] > 0.75 * length else -1)
    # Few vertices fall in some slices, so the 25th percentile stands for the forearm thickness.
    thin = float(np.percentile([r for _, r in rows[:hand]], 25))
    for i in range(hand, -1, -1):
        if rows[i][1] <= thin * 1.05:
            height = float(np.ptp(co[:, 2]))
            return rows[i][0] if length - rows[i][0] >= HAND_SHORTEST * height else length - HAND_LENGTH * height
    raise RuntimeError("no wrist found")


def fit_forearms(name):
    """Make the forearms of the skeleton and the Quaternius body as long as the mesh forearms.

    Generated characters often have longer forearms. With the Quaternius length the wrist
    bends in the middle of the mesh forearm. The elbow stays. Run after load(), before bind()."""
    arm = bpy.data.objects[name]
    body = bpy.data.objects[name + "_body"]
    mesh = bpy.data.objects[name + "_mesh"]
    bones = arm.data.bones
    deltas = {}
    for side, s in (("l", 1), ("r", -1)):
        shoulder = bones["upperarm_" + side].head_local
        have = ((bones["lowerarm_" + side].head_local - shoulder).length
                + (bones["hand_" + side].head_local - bones["lowerarm_" + side].head_local).length)
        deltas[side] = mesh_wrist(mesh, shoulder, s) - have
    # 1. Stretch the body forearms with the pose, and keep the result as the body shape.
    inherit = {side: bones["hand_" + side].inherit_scale for side in deltas}
    for side, delta in deltas.items():
        fore = (bones["hand_" + side].head_local - bones["lowerarm_" + side].head_local).length
        bones["hand_" + side].inherit_scale = "NONE"
        arm.pose.bones["lowerarm_" + side].scale = (1, (fore + delta) / fore, 1)
    bpy.context.view_layer.update()
    mod = next(m for m in body.modifiers if m.type == "ARMATURE")
    with bpy.context.temp_override(object=body, active_object=body):
        bpy.ops.object.modifier_apply(modifier=mod.name)
    for side in deltas:
        bones["hand_" + side].inherit_scale = inherit[side]
        arm.pose.bones["lowerarm_" + side].scale = (1, 1, 1)
    # 2. Move the hands and their children out along the forearm in the rest pose.
    bpy.context.view_layer.objects.active = arm
    for o in bpy.context.view_layer.objects:
        o.select_set(o == arm)
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm.data.edit_bones
    for side, delta in deltas.items():
        lower = eb["lowerarm_" + side]
        shift = (eb["hand_" + side].head - lower.head).normalized() * delta
        lower.tail = lower.tail + shift if (lower.tail - eb["hand_" + side].head).length < 1e-4 else lower.tail
        for b in [eb["hand_" + side]] + list(eb["hand_" + side].children_recursive):
            b.head += shift
            b.tail += shift
    bpy.ops.object.mode_set(mode="OBJECT")
    am = body.modifiers.new("armature", "ARMATURE")
    am.object = arm
    return {side: round(d, 3) for side, d in deltas.items()}


def center_elbows(name, apply=True):
    """Move each elbow joint to the middle of the mesh arm. Returns the move of each elbow in cm.

    fit_upper_arm aims the straight skeleton arm at the mesh wrist. The elbow then can lie near
    the edge of a bent or thick sleeve: 5 to 6 cm on the first three characters. A forearm twist then swings the sleeve around that edge.
    The middle: the middle of the extents of the mesh in a thin slice across the arm at the elbow.
    The shoulder and the wrist stay. The arm weights stay: the move is across the arm, so the
    blend between upper arm and forearm stays at the same place along the arm.
    Before you apply it, save a copy of the file. Then run fit_rig.retarget_clips(name, copy)."""
    arm = bpy.data.objects[name]
    mesh = bpy.data.objects[name + "_mesh"]
    assert arm.matrix_world == Matrix.Identity(4)
    co = np.array([(mesh.matrix_world @ v.co)[:] for v in mesh.data.vertices])
    bones = arm.data.bones
    new, moves = {}, {}
    for s in ("l", "r"):
        a = np.array(bones["upperarm_" + s].head_local[:])
        j = np.array(bones["lowerarm_" + s].head_local[:])
        c = np.array(bones["hand_" + s].head_local[:])
        axis = (c - a) / np.linalg.norm(c - a)
        u = np.cross((0.0, 0.0, 1.0), axis)
        if np.linalg.norm(u) < 0.3:
            u = np.cross((1.0, 0.0, 0.0), axis)
        u /= np.linalg.norm(u)
        w = np.cross(axis, u)
        d = co - j
        x, y = d @ u, d @ w
        cut = (np.abs(d @ axis) < 0.02) & (np.hypot(x, y) < 0.13)
        if cut.sum() < 12:
            raise RuntimeError(f"elbow {s}: only {int(cut.sum())} mesh vertices across the arm")
        mx = (x[cut].min() + x[cut].max()) / 2
        my = (y[cut].min() + y[cut].max()) / 2
        new[s] = Vector((j + mx * u + my * w).tolist())
        moves[s] = round(float(np.hypot(mx, my)) * 100, 1)
    if apply:
        bpy.context.view_layer.objects.active = arm
        for o in bpy.context.view_layer.objects:
            o.select_set(o == arm)
        bpy.ops.object.mode_set(mode="EDIT")
        eb = arm.data.edit_bones
        for s, p in new.items():
            eb["upperarm_" + s].tail = p
            eb["lowerarm_" + s].head = p
        bpy.ops.object.mode_set(mode="OBJECT")
    return moves


def arm_angle(mesh, side):
    """Angle of the arm below horizontal, from the shoulder to the hand tip."""
    co = np.array([v.co[:] for v in mesh.data.vertices])
    tip = co[np.argmax(co[:, 0] * side)]
    sh = Vector((side * 0.212, 0.065, 1.455))   # Quaternius upperarm head (rest)
    return math.degrees(math.atan2(sh.z - tip[2], abs(tip[0]) - abs(sh.x))), tip.tolist()


def set_arm_pose(arm, degrees):
    """Rotate both upper arms down by degrees (about the forward axis)."""
    for side, name in ((1, "upperarm_l"), (-1, "upperarm_r")):
        pb = arm.pose.bones[name]
        pb.rotation_mode = "QUATERNION"
        rest = arm.data.bones[name].matrix_local.to_3x3()
        world = Matrix.Rotation(math.radians(degrees) * side, 3, "Y")
        pb.rotation_quaternion = (rest.inverted() @ world @ rest).to_quaternion()
    bpy.context.view_layer.update()


FINGERS = ("thumb_", "index_", "middle_", "ring_", "pinky_")


def rigid_hands(mesh):
    """Move all finger weights to the hand bone of the same side.

    Generated hands do not line up with the body fingers, so finger weights tear them.
    The hand then moves as one piece."""
    groups = {g.name: g for g in mesh.vertex_groups}
    finger = {g.index: ("hand_l" if g.name.endswith("_l") else "hand_r")
              for g in mesh.vertex_groups if g.name.startswith(FINGERS)}
    moved = 0
    for v in mesh.data.vertices:
        add = {}
        for g in v.groups:
            if g.group in finger and g.weight > 0:
                add[finger[g.group]] = add.get(finger[g.group], 0.0) + g.weight
        for hand, w in add.items():
            groups[hand].add([v.index], w, "ADD")
            moved += 1
    for g in list(mesh.vertex_groups):
        if g.name.startswith(FINGERS):
            mesh.vertex_groups.remove(g)
    return moved


def smooth_hand_weights(mesh, rounds=3):
    """Average the hand and finger weights with the neighbor vertices.

    The copied finger weights change abruptly on generated hands, which makes spikes in a grip.
    The sum of the hand and finger weights of each vertex stays the same."""
    groups = [g for g in mesh.vertex_groups if g.name.startswith(FINGERS) or g.name in ("hand_l", "hand_r")]
    col = {g.index: i for i, g in enumerate(groups)}
    n = len(mesh.data.vertices)
    w = np.zeros((n, len(groups)))
    for v in mesh.data.vertices:
        for g in v.groups:
            if g.group in col:
                w[v.index, col[g.group]] = g.weight
    total = w.sum(axis=1)
    # UV seams split vertices. Smooth on unique positions, so both sides of a seam get the same weights.
    co = np.array([v.co[:] for v in mesh.data.vertices])
    _, first, inverse = np.unique(np.round(co / 1e-5).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    inverse = inverse.ravel()
    m = len(first)
    uw = w[first].copy()
    utotal = total[first]
    edges = inverse[np.array([e.vertices[:] for e in mesh.data.edges])]
    edges = edges[edges[:, 0] != edges[:, 1]]
    edges = np.unique(np.sort(edges, axis=1), axis=0)
    degree = np.bincount(edges.ravel(), minlength=m).astype(float)
    uregion = utotal > 0
    for _ in range(rounds):
        acc = np.zeros_like(uw)
        np.add.at(acc, edges[:, 0], uw[edges[:, 1]])
        np.add.at(acc, edges[:, 1], uw[edges[:, 0]])
        mean = acc / np.maximum(degree, 1)[:, None]
        uw[uregion] = 0.5 * uw[uregion] + 0.5 * mean[uregion]
    sums = uw.sum(axis=1)
    uw *= np.where(sums > 0, utotal / np.maximum(sums, 1e-9), 0.0)[:, None]
    w = uw[inverse]
    region = total > 0
    for g, i in zip(groups, range(len(groups))):
        idx = np.nonzero(region)[0]
        for vi in idx:
            if w[vi, i] > 1e-4:
                g.add([int(vi)], float(w[vi, i]), "REPLACE")
            else:
                g.remove([int(vi)])
    return int(region.sum())


def hand_points(points, wrist, forward, side):
    """The points of the fingers: in front of the wrist along the forearm, near it, and not inside it."""
    rel = points - wrist
    along = rel @ forward
    keep = (along > 0.06) & (np.linalg.norm(rel, axis=1) < 0.3) & (points[:, 0] * side > wrist[0] * side - 0.02)
    return points[keep]


def fit_upper_arm(arm, mesh, side):
    """Turn the upper arm so the wrist joint of the straight skeleton arm lies in the mesh wrist.

    Returns the turn in degrees."""
    assert arm.matrix_world == Matrix.Identity(4)
    suffix = "_l" if side > 0 else "_r"
    pb = arm.pose.bones["upperarm" + suffix]
    shoulder = arm.data.bones["upperarm" + suffix].head_local
    co = np.unique(np.round(np.array([v.co[:] for v in mesh.data.vertices]), 5), axis=0)
    s = np.array(shoulder[:])
    tip = co[np.argmax(co[:, 0] * side)]
    axis = (tip - s) / np.linalg.norm(tip - s)
    rel = co - s
    t = rel @ axis
    perp = np.linalg.norm(rel - np.outer(t, axis), axis=1)
    d = mesh_wrist(mesh, shoulder, side)
    centre = co[(np.abs(t - d) < 0.012) & (perp < 0.13)].mean(axis=0)
    bpy.context.view_layer.update()
    have = arm.pose.bones["hand" + suffix].head - shoulder
    turn = have.normalized().rotation_difference((Vector(centre) - shoulder).normalized())
    pb.matrix = Matrix.Translation(shoulder) @ turn.to_matrix().to_4x4() @ Matrix.Translation(-shoulder) @ pb.matrix
    bpy.context.view_layer.update()
    return math.degrees(turn.angle)


def fit_hand(arm, body, mesh, side, rounds=3):
    """Turn the hand bone so the body fingers point where the mesh fingers point.

    Generated A-pose hands often bend at the wrist. Returns the total turn in degrees."""
    assert arm.matrix_world == Matrix.Identity(4)
    suffix = "_l" if side > 0 else "_r"
    pb = arm.pose.bones["hand" + suffix]
    mesh_pts = np.array([v.co[:] for v in mesh.data.vertices])
    total = 0.0
    for _ in range(rounds):
        bpy.context.view_layer.update()
        wrist = np.array(pb.head[:])
        forward = np.array((pb.head - arm.pose.bones["lowerarm" + suffix].head).normalized()[:])
        ev = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
        body_pts = np.array([v.co[:] for v in ev.data.vertices])
        have = hand_points(body_pts, wrist, forward, side).mean(axis=0) - wrist
        want = hand_points(mesh_pts, wrist, forward, side).mean(axis=0) - wrist
        turn = Vector(have).normalized().rotation_difference(Vector(want).normalized())
        w = Vector(wrist)
        pb.matrix = Matrix.Translation(w) @ turn.to_matrix().to_4x4() @ Matrix.Translation(-w) @ pb.matrix
        total += math.degrees(turn.angle)
    return total


def to_rest_pose(name):
    """Move the weighted mesh from the current pose to the rest pose and bind it. Returns the vertices without weight."""
    arm = bpy.data.objects[name]
    mesh = bpy.data.objects[name + "_mesh"]
    # Move the mesh to the rest pose: invert the blended bone transforms per vertex.
    mats = {}
    for pb in arm.pose.bones:
        mats[pb.name] = arm.matrix_world @ pb.matrix @ pb.bone.matrix_local.inverted() @ arm.matrix_world.inverted()
    names = {g.index: g.name for g in mesh.vertex_groups}
    unweighted = 0
    for v in mesh.data.vertices:
        total = sum(g.weight for g in v.groups if g.weight > 0)
        if total <= 0:
            unweighted += 1
            continue
        m = Matrix(((0, 0, 0, 0), (0, 0, 0, 0), (0, 0, 0, 0), (0, 0, 0, 0)))
        for g in v.groups:
            if g.weight > 0:
                m += mats[names[g.group]] * (g.weight / total)
        v.co = m.inverted() @ v.co
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    mesh.parent = arm
    am = mesh.modifiers.new("armature", "ARMATURE")
    am.object = arm
    return unweighted


def bind(name, rigid=False):
    arm = bpy.data.objects[name]
    body = bpy.data.objects[name + "_body"]
    mesh = bpy.data.objects[name + "_mesh"]
    arm_turn = [round(fit_upper_arm(arm, mesh, side), 1) for side in (1, -1)]
    hand_turn = [round(fit_hand(arm, body, mesh, side), 1) for side in (1, -1)]

    # Copy the weights from the posed body.
    mesh.vertex_groups.clear()
    for g in body.vertex_groups:
        mesh.vertex_groups.new(name=g.name)
    mod = mesh.modifiers.new("weights", "DATA_TRANSFER")
    mod.object = body
    mod.use_vert_data = True
    mod.data_types_verts = {"VGROUP_WEIGHTS"}
    mod.vert_mapping = "POLYINTERP_NEAREST"
    mod.layers_vgroup_select_src = "ALL"
    mod.layers_vgroup_select_dst = "NAME"
    with bpy.context.temp_override(object=mesh, active_object=mesh):
        bpy.ops.object.modifier_apply(modifier="weights")
    if rigid:
        rigid_hands(mesh)
    else:
        smooth_hand_weights(mesh)

    unweighted = to_rest_pose(name)
    body.hide_set(True)
    body.hide_render = True
    return {"arm_turn_deg": arm_turn, "hand_turn_deg": hand_turn, "unweighted": unweighted}


def load_clips():
    if bpy.data.actions.get("Idle_Loop"):
        return
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=CLIPS)
    for o in [o for o in bpy.data.objects if o not in before]:
        bpy.data.objects.remove(o)


def pose(name, clip=None, frame=1):
    arm = bpy.data.objects[name]
    arm.animation_data_create()
    if clip is None:
        arm.animation_data.action = None
        for pb in arm.pose.bones:
            pb.matrix_basis = Matrix.Identity(4)
        return {"clip": None}
    if clip not in bpy.data.actions:
        load_clips()
    act = bpy.data.actions[clip]
    arm.animation_data.action = act
    if act.slots:
        arm.animation_data.action_slot = act.slots[0]
    bpy.context.scene.frame_set(frame)
    return {"clip": clip, "frames": [int(v) for v in act.frame_range]}


# --- game asset ---------------------------------------------------------------
# Call these after bind(), each in its own MCP call:
#   face_game(name) -> game_clips(name) -> add_weapon_socket(name) -> game_texture(name, jpg) -> make_asset(name)

import json

RIG_JSON = os.path.join(GAME, "data", "view", "rig.json")
ARM_PREFIXES = ("clavicle_", "upperarm_", "lowerarm_", "hand_") + FINGERS


def action_fcurves(action):
    out = []
    for layer in action.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                out.extend(bag.fcurves)
    return out


def bone_of(fcurve):
    path = fcurve.data_path
    return path.split('"')[1] if '"' in path else ""


def face_game(name):
    """Turn the rig and the mesh so the character looks along +Y (the glTF export makes this -Z)."""
    arm = bpy.data.objects[name]
    mesh = bpy.data.objects[name + "_mesh"]
    pose(name, None)
    arm.matrix_world = Matrix.Rotation(math.pi, 4, "Z") @ arm.matrix_world   # the glTF import uses quaternions
    bpy.context.view_layer.update()
    if bpy.context.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    for o in bpy.context.view_layer.objects:
        o.select_set(o in (arm, mesh))
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
    toe = arm.data.bones["ball_l"].head_local
    return {"ball_l": [round(c, 3) for c in toe], "mesh_matrix_identity": mesh.matrix_world == Matrix.Identity(4)}


def lock_clavicles(name, act, ref_clip):
    """Key the clavicles in each frame so they keep their direction from the first frame of ref_clip.

    The pistol pose turns the torso. A walk or a run keeps the torso square, so the same
    arm pose would aim to the side. With this, the arms aim forward while the torso moves."""
    arm = bpy.data.objects[name]
    sides = ("clavicle_l", "clavicle_r")
    pose(name, ref_clip, int(bpy.data.actions[ref_clip].frame_range[0]))
    bpy.context.view_layer.update()
    target = {b: arm.pose.bones[b].matrix.to_quaternion() for b in sides}
    pose(name, act.name, int(act.frame_range[0]))
    start, end = act.frame_range
    frames = [float(f) for f in range(int(math.ceil(start)), int(math.floor(end)) + 1)]
    if frames[-1] < end:
        frames.append(float(end))
    values = {b: [] for b in sides}
    scene = bpy.context.scene
    for f in frames:
        scene.frame_set(int(f), subframe=f - int(f))
        bpy.context.view_layer.update()
        for b in sides:
            pb = arm.pose.bones[b]
            pb.matrix = Matrix.Translation(pb.matrix.translation) @ target[b].to_matrix().to_4x4()
            bpy.context.view_layer.update()
            q = pb.rotation_quaternion.copy()
            if values[b] and values[b][-1].dot(q) < 0:
                q.negate()   # keep the keys on one side, so the interpolation takes the short way
            values[b].append(q)
    curves = {(bone_of(fc), fc.data_path.split(".")[-1], fc.array_index): fc for fc in action_fcurves(act)}
    for b in sides:
        for i in range(4):
            fc = curves[(b, "rotation_quaternion", i)]
            fc.keyframe_points.clear()
            for f, q in zip(frames, values[b]):
                fc.keyframe_points.insert(f, q[i])
    pose(name, None)


def lean_back(name, act, degrees):
    """Turn the spine back by `degrees` about the side axis (armature x) at spine_01, in each frame of act.

    A crouch clip leans the torso over the knees, so the held arms rest in the thighs. This moves the
    shoulders up and back. Run it before lock_clavicles, which keeps the arms aimed forward."""
    arm = bpy.data.objects[name]
    pose(name, act.name, int(act.frame_range[0]))
    start, end = act.frame_range
    frames = [float(f) for f in range(int(math.ceil(start)), int(math.floor(end)) + 1)]
    if frames[-1] < end:
        frames.append(float(end))
    turn = Matrix.Rotation(math.radians(degrees), 4, "X")
    values = []
    scene = bpy.context.scene
    for f in frames:
        scene.frame_set(int(f), subframe=f - int(f))
        bpy.context.view_layer.update()
        pb = arm.pose.bones["spine_01"]
        head = pb.matrix.translation.copy()
        pb.matrix = Matrix.Translation(head) @ turn @ Matrix.Translation(-head) @ pb.matrix
        bpy.context.view_layer.update()
        q = pb.rotation_quaternion.copy()
        if values and values[-1].dot(q) < 0:
            q.negate()
        values.append(q)
    curves = {(bone_of(fc), fc.data_path.split(".")[-1], fc.array_index): fc for fc in action_fcurves(act)}
    for i in range(4):
        fc = curves[("spine_01", "rotation_quaternion", i)]
        fc.keyframe_points.clear()
        for f, q in zip(frames, values):
            fc.keyframe_points.insert(f, q[i])
    pose(name, None)


AUTHORED = os.path.join(ENGINE, "tools", "blender", "authored_clips.py")


def game_clips(name, only=None):
    """Make the game clips of rig.json from the Quaternius clips and remove all other actions.

    `source` gives the Quaternius clip, or a clip of tools/blender/authored_clips.py.
    `arms`, if present, gives a clip whose first frame holds the arms and hands still
    (the weapon pose) for the whole clip. `leanBack` (degrees), if present, turns the spine back (lean_back). With `only` (a list of game clip names), make only
    these clips and keep the other game clips of the file as they are.

    A clip of `sceneClips` with a `source` is made for its own models only."""
    rig = json.load(open(RIG_JSON))
    clips = rig["clips"] + [c for c in rig["sceneClips"] if name in c["models"] and c.get("source")]
    if only is not None:
        all_names = {c["name"] for c in clips}
        unknown = set(only) - all_names
        if unknown:
            raise ValueError(f"not in rig.json: {sorted(unknown)}")
        clips = [c for c in clips if c["name"] in only]
    load_clips()
    authored = runpy.run_path(AUTHORED)
    keep = {*all_names, *(c["name"] for c in rig["sceneClips"] if name in c["models"])} if only is not None else set()
    for clip in clips:
        old = bpy.data.actions.get(clip["name"])
        if old:
            bpy.data.actions.remove(old)
        if clip["source"] in authored["AUTHORED"]:
            authored["build"](name, clip["source"])
        src = bpy.data.actions[clip["source"]]
        act = src.copy()
        act.name = clip["name"]
        if clip.get("arms"):
            ref = bpy.data.actions[clip["arms"]]
            ref_curves = {(fc.data_path, fc.array_index): fc for fc in action_fcurves(ref)}
            start, end = act.frame_range
            for fc in action_fcurves(act):
                if bone_of(fc).startswith(ARM_PREFIXES):
                    value = ref_curves[(fc.data_path, fc.array_index)].evaluate(ref.frame_range[0])
                    fc.keyframe_points.clear()
                    fc.keyframe_points.insert(start, value)
                    fc.keyframe_points.insert(end, value)
        act.use_fake_user = True
        keep.add(act.name)
        if clip.get("leanBack"):
            lean_back(name, act, clip["leanBack"])
        if clip.get("arms"):
            lock_clavicles(name, act, clip["arms"])
    for a in list(bpy.data.actions):
        if a.name not in keep:
            bpy.data.actions.remove(a)
    fps = bpy.context.scene.render.fps
    return {a: round((bpy.data.actions[a].frame_range[1] - bpy.data.actions[a].frame_range[0]) / fps, 3)
            for a in sorted(keep) if a in bpy.data.actions}


def add_weapon_socket(name, clip="idle", length=0.2):
    """Add the bone `weapon` below hand_r. In the first frame of `clip` it sits in the grip,
    points forward (+Y) and has its Z axis up."""
    arm = bpy.data.objects[name]
    pose(name, clip, int(bpy.data.actions[clip].frame_range[0]))
    hand = arm.pose.bones["hand_r"]
    grip = (hand.head + arm.pose.bones["middle_01_r"].head) / 2
    posed = Matrix.Translation(grip)   # axes: X side, Y forward, Z up
    rest = hand.bone.matrix_local @ hand.matrix.inverted() @ posed
    pose(name, None)
    bpy.context.view_layer.objects.active = arm
    for o in bpy.context.view_layer.objects:
        o.select_set(o == arm)
    bpy.ops.object.mode_set(mode="EDIT")
    bones = arm.data.edit_bones
    if "weapon" in bones:
        bones.remove(bones["weapon"])
    eb = bones.new("weapon")
    eb.head = rest.translation
    eb.tail = rest.translation + rest.col[1].xyz.normalized() * length
    eb.align_roll(rest.col[2].xyz)
    eb.parent = bones["hand_r"]
    eb.use_deform = False
    bpy.ops.object.mode_set(mode="OBJECT")
    return {"grip_posed": [round(c, 3) for c in grip]}


HANDLE_RADIUS = 0.02   # m: a held handle (the sledgehammer handle is 1.3 to 2.2 cm)
FIST_FINGER = 0.01   # m from the knuckle line along the fingers: the handle lies across the base of the fingers
PALM_MAX = 0.035   # m: the deepest palm skin that counts. Some generated hands weight the thumb pad to the hand
                   # (measured), so a deeper measure is the thumb, not the palm under the knuckles.


def _palm_skin(arm, side, knuckles, along, finger, palm):
    """How far the palm skin lies from the knuckle line, in m, measured on the mesh in the rest pose: (depth, measured).

    The skin vertices of the hand, the forearm and the finger bases within 3 cm of the middle of the knuckle line
    (across the hand) and up to 4 cm toward the wrist. The largest distance in the palm direction, so the handle
    does not enter the palm, but at most PALM_MAX."""
    mesh = next(o for o in arm.children if o.type == "MESH")
    groups = {g.index: g.name for g in mesh.vertex_groups}
    bones = {f"hand_{side}", f"lowerarm_{side}"} | {f"{n}_01_{side}" for n in ("index", "middle", "ring", "pinky")}
    to_arm = arm.matrix_world.inverted() @ mesh.matrix_world
    depth = []
    for v in mesh.data.vertices:
        if not v.groups:
            continue
        g = max(v.groups, key=lambda g: g.weight)
        if groups.get(g.group) not in bones:
            continue
        w = to_arm @ v.co - knuckles
        if abs(w.dot(along)) < 0.03 and -0.04 < w.dot(finger) < 0.0:
            depth.append(w.dot(palm))
    if len(depth) < 6:   # large flat triangles: measure on the surface between the vertices
        bvh = BVHTree.FromPolygons([to_arm @ v.co for v in mesh.data.vertices], [p.vertices[:] for p in mesh.data.polygons])
        starts = [knuckles + along * a - finger * f for a in (-0.02, 0, 0.02) for f in (0.01, 0.025, 0.04)]
        depth = [hit[3] for hit in (bvh.ray_cast(p, palm, 0.15) for p in starts) if hit[0] is not None]
        if not depth:
            raise RuntimeError(f"No palm skin found below the knuckles of hand_{side}. Check the finger bones with fit_rig.preview().")
    return min(max(depth), PALM_MAX), max(depth)


def fist_hole(arm, side="r"):
    """The hole of the closed fist of one hand, in armature rest space: (centre, along, punch, palm skin as measured in m).

    The knuckle line runs from the base of the little finger to the base of the index finger. The middle
    of the hole lies on the palm side, one handle radius out from the palm skin (_palm_skin), and FIST_FINGER
    along the fingers. `along`: the hole direction toward the thumb side. `punch`: the finger direction, square to `along`."""
    b = arm.data.bones
    index, pinky, middle, thumb = (b[f"{n}_01_{side}"].head_local for n in ("index", "pinky", "middle", "thumb"))
    along = (index - pinky).normalized()
    finger = (b[f"middle_01_{side}"].tail_local - middle).normalized()
    knuckles = (index + pinky) / 2
    to_thumb = thumb - knuckles
    palm = (to_thumb - along * to_thumb.dot(along) - finger * to_thumb.dot(finger)).normalized()
    skin, measured = _palm_skin(arm, side, knuckles, along, finger, palm)
    centre = knuckles + palm * (skin + HANDLE_RADIUS) + finger * FIST_FINGER
    punch = (finger - along * finger.dot(along)).normalized()
    return centre, along, punch, measured


def add_fist_socket(name, length=0.05):
    """Add the bone `fist` below hand_r: the hole of the closed right fist (fist_hole), where a held handle goes through.

    Measured on the rest bones of the hand, so it fits each rig. Bone +Y: along the hole, toward the
    thumb side (a hammer head). Bone +Z: the punch direction (a hammer face). A held model stands upright
    in this space: the fist holds it at the origin, the handle on +y (levelEffects.ts)."""
    arm = bpy.data.objects[name]
    centre, along, punch, measured = fist_hole(arm, "r")
    b = arm.data.bones
    knuckles = (b["index_01_r"].head_local + b["pinky_01_r"].head_local) / 2
    bpy.context.view_layer.objects.active = arm
    for o in bpy.context.view_layer.objects:
        o.select_set(o == arm)
    bpy.ops.object.mode_set(mode="EDIT")
    bones = arm.data.edit_bones
    if "fist" in bones:
        bones.remove(bones["fist"])
    eb = bones.new("fist")
    eb.head = centre
    eb.tail = centre + along * length
    eb.align_roll(punch)
    eb.parent = bones["hand_r"]
    eb.use_deform = False
    bpy.ops.object.mode_set(mode="OBJECT")
    return {"centre": [round(c, 3) for c in centre], "along": [round(c, 3) for c in along], "punch": [round(c, 3) for c in punch],
            "hole_from_knuckles_cm": round(100 * (centre - knuckles).length, 1),
            "palm_skin_cm": round(100 * measured, 1), "palm_capped": measured > PALM_MAX}


def game_texture(name, jpg):
    """Use the game-size color texture `jpg` (in art/textures) on the mesh material."""
    mesh = bpy.data.objects[name + "_mesh"]
    mat = mesh.data.materials[0]
    node = next(n for n in mat.node_tree.nodes if n.type == "TEX_IMAGE")
    old = node.image
    img = bpy.data.images.load(jpg, check_existing=True)
    img.name = name
    img.filepath = bpy.path.relpath(jpg) if bpy.data.filepath else jpg
    node.image = img
    if old and old != img and old.users == 0:
        bpy.data.images.remove(old)
    return {"image": img.name, "size": list(img.size)}


def export_source_texture(name, out_path):
    """Write the packed texture of the generated mesh to a file, unchanged."""
    mesh = bpy.data.objects[name + "_mesh"]
    mat = mesh.data.materials[0]
    node = next(n for n in mat.node_tree.nodes if n.type == "TEX_IMAGE")
    with open(out_path, "wb") as f:
        f.write(node.image.packed_file.data)
    return {"bytes": os.path.getsize(out_path), "size": list(node.image.size)}


def make_asset(name):
    """Names, collection and clean-up for export_glb.py: removes the Quaternius body."""
    arm = bpy.data.objects[name]
    mesh = bpy.data.objects[name + "_mesh"]
    body = bpy.data.objects.get(name + "_body")
    if body:
        data = body.data
        bpy.data.objects.remove(body)
        if data.users == 0:
            bpy.data.meshes.remove(data)
    mesh.data.name = name + "_mesh"
    mesh.data.materials[0].name = name
    arm.data.name = name
    coll = bpy.data.collections.get(name) or bpy.data.collections.new(name)
    if coll.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(coll)
    for o in (arm, mesh):
        for c in list(o.users_collection):
            if c != coll:
                c.objects.unlink(o)
        if o.name not in coll.objects:
            coll.objects.link(o)
    mesh.hide_set(False)
    return {"objects": [o.name for o in coll.objects]}
