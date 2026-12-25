"""Rig a body that is not built like a person: short legs, long arms, a large head, no neck.

rig_generated.py fits the shared skeleton to people: it moves only the wrists. Here all joints come from
a small file, art/blender/characters/<name>.fit.json, that you write once (skills/make-character/rig.md, "Another build"):
  { "height": 1.7, "joints": { "pelvis": [x, y, z], ... } }
Meters, in the A-pose of the raw mesh after load(): floor at z = 0, the character faces -Y, his left side is +X.
Optional:
  "webMeters": 0.014     thinner parts of the hand are skin between the fingers
  "turn": 180            the character came in backwards
  joint "crown"          the top of the head. Needed when something is higher than the head (a shell, horns)
  "stiff": [{ "bone": "spine_03", "from": [0, 0.3, 0.5], "to": [0.6, 1, 1.4] }]
                         boxes that follow one bone (a shell, a helmet). x counts for both sides.
                         A loose part of the mesh goes in as a whole, by its middle
Give the joints of the left side. The right side is the mirror image.

rig_character.py calls these steps when the file exists:
  repair(mesh, limit)  -> closes small holes and removes triangles above the limit
  shape(name, fit)     -> moves the joints of the skeleton, each bone keeps its rest direction, so all clips fit
  bind(name, fit)      -> weights from the shape of the mesh (bone heat), then the mesh goes to the T-pose
  ground(name)         -> after game_clips: new hip heights and flatter feet in each clip, so the feet stand on the floor
"""
import json
import os
import runpy

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
ENGINE, PROJECT, GAME = runpy.run_path(os.path.join(HERE, "..", "project.py"))["PLACES"]
JOINTS = ("pelvis", "neck", "head", "shoulder", "elbow", "wrist", "fingers", "hip", "knee", "ankle", "ball")
OPTIONAL = ("crown",)
SIDES = (("_l", 1), ("_r", -1))
HOLE_SIDES = 8        # a hole with more sides is an open sheet (a fin), not a fault


def fit_file(name):
    return os.path.join(PROJECT, "art", "blender", "characters", name + ".fit.json")


def read_fit(name):
    """The fit file, or None for a person."""
    path = fit_file(name)
    if not os.path.isfile(path):
        return None
    with open(path, encoding="utf-8") as f:
        fit = json.load(f)
    missing = [j for j in JOINTS if j not in fit["joints"]]
    unknown = [j for j in fit["joints"] if j not in JOINTS + OPTIONAL]
    if missing or unknown:
        raise RuntimeError(f"{path}: missing joints {missing}, unknown joints {unknown}. The joints are {list(JOINTS)}.")
    fit["joints"] = {k: Vector(v) for k, v in fit["joints"].items()}
    return fit


def _only(obj):
    for o in bpy.context.view_layer.objects:
        o.select_set(o == obj)
    bpy.context.view_layer.objects.active = obj


def repair(mesh, limit):
    """Join the split vertices, close small holes, and remove triangles above `limit`."""
    bm = bmesh.new()
    bm.from_mesh(mesh.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    uv = bm.loops.layers.uv.active
    filled = bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=HOLE_SIDES)["faces"]
    for face in filled:
        # One neighbor gives the texture place of the whole face, so no seam runs through it.
        near = next((f for e in face.edges for f in e.link_faces if f != face), None)
        known = {loop.vert: loop[uv].uv.copy() for loop in near.loops} if near else {}
        middle = sum(known.values(), Vector((0, 0))) / max(1, len(known))
        for loop in face.loops:
            loop[uv].uv = known.get(loop.vert, middle)
        face.smooth = near.smooth if near else True
    bmesh.ops.recalc_face_normals(bm, faces=filled)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    bm.to_mesh(mesh.data)
    before = len(bm.faces)
    bm.free()
    if before > limit:
        mod = mesh.modifiers.new("budget", "DECIMATE")
        mod.ratio = (limit - 2) / before
        _only(mesh)
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return {"holes_closed": len(filled), "triangles_before": before, "triangles": len(mesh.data.polygons)}


def _mirror(p, side):
    return Vector((p.x * side, p.y, p.z))


def shape(name, fit):
    """Move the joints of the skeleton. Each bone keeps its rest direction and roll."""
    arm, j = bpy.data.objects[name], fit["joints"]
    rest = {b.name: b.head_local.copy() for b in arm.data.bones}
    new = {"pelvis": j["pelvis"], "neck_01": j["neck"], "Head": j["head"]}
    span = rest["neck_01"].z - rest["pelvis"].z
    for b in ("spine_01", "spine_02", "spine_03"):
        new[b] = j["pelvis"].lerp(j["neck"], (rest[b].z - rest["pelvis"].z) / span)
    for s, side in SIDES:
        shoulder = _mirror(j["shoulder"], side)
        along = (rest["hand" + s] - rest["upperarm" + s]).normalized()
        elbow = shoulder + along * (j["elbow"] - j["shoulder"]).length
        new.update({"clavicle" + s: Vector((shoulder.x * 0.15, shoulder.y, shoulder.z + 0.02)),
                    "upperarm" + s: shoulder, "lowerarm" + s: elbow,
                    "hand" + s: elbow + along * (j["wrist"] - j["elbow"]).length})
        for bone, joint in (("thigh", "hip"), ("calf", "knee"), ("foot", "ankle"), ("ball", "ball")):
            new[bone + s] = _mirror(j[joint], side)
    legs = (j["hip"].z - j["ankle"].z) / (rest["thigh_l"].z - rest["foot_l"].z)
    _only(arm)
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm.data.edit_bones
    for b in eb:
        b.use_connect = False
    shift = {}
    for b in sorted(eb, key=lambda b: len(b.parent_recursive)):
        shift[b.name] = new[b.name] - rest[b.name] if b.name in new else shift.get(b.parent.name if b.parent else "", Vector())
    for b in eb:
        b.head += shift[b.name]
        b.tail += shift[b.name]
    bpy.ops.object.mode_set(mode="OBJECT")
    return {"legs": round(legs, 3), "arm_m": round((j["elbow"] - j["shoulder"]).length + (j["wrist"] - j["elbow"]).length, 3)}


def _head_bones(mesh, fit):
    """More lines in a large head, so the chin and the cheeks follow the head and not the neck."""
    start = fit["joints"]["head"]
    crown = fit["joints"].get("crown") or Vector((0, start.y, max(v.co.z for v in mesh.data.vertices)))
    middle = (start + crown) / 2
    bvh = BVHTree.FromObject(mesh, bpy.context.evaluated_depsgraph_get())
    out = [(start, start.lerp(crown, 0.85))]
    most = (crown - start).length   # not into a shell or a hump behind the head
    for way in ((0, -1, 0), (0, 1, 0), (1, 0, 0), (-1, 0, 0), (0, -0.8, -0.6), (0.7, -0.3, -0.6), (-0.7, -0.3, -0.6)):
        hit = bvh.ray_cast(middle, Vector(way).normalized(), 2.0)
        if hit[0] is not None:
            out.append((middle, middle + Vector(way).normalized() * min(0.8 * hit[3], most)))
    return out


def _heat_lines(mesh, fit):
    """[(bone, from, to)]: the lines inside the mesh that the weights come from."""
    j = fit["joints"]
    spine = [j["pelvis"].lerp(j["neck"], t) for t in (0, 0.215, 0.401, 0.634, 1)]
    lines = list(zip(("pelvis", "spine_01", "spine_02", "spine_03"), spine, spine[1:]))
    lines.append(("neck_01", j["neck"], j["head"]))
    lines += [("Head", a, b) for a, b in _head_bones(mesh, fit)]
    toe = j["ball"] + (j["ball"] - j["ankle"]) * 0.7
    toe.z = j["ball"].z
    for s, side in SIDES:
        at = {k: _mirror(v, side) for k, v in j.items()}
        inner = Vector((at["shoulder"].x * 0.15, at["shoulder"].y, at["shoulder"].z + 0.02))
        chain = (("clavicle", inner, at["shoulder"]), ("upperarm", at["shoulder"], at["elbow"]),
                 ("lowerarm", at["elbow"], at["wrist"]), ("hand", at["wrist"], at["wrist"].lerp(at["fingers"], 0.7)),
                 ("thigh", at["hip"], at["knee"]), ("calf", at["knee"], at["ankle"]), ("foot", at["ankle"], at["ball"]),
                 ("ball", at["ball"], _mirror(toe, side)))
        lines += [(b + s, p, q) for b, p, q in chain]
    return lines


def _heat_weights(mesh, fit):
    data = bpy.data.armatures.new("heat")
    helper = bpy.data.objects.new("heat", data)
    bpy.context.scene.collection.objects.link(helper)
    _only(helper)
    bpy.ops.object.mode_set(mode="EDIT")
    owner = {}
    for bone, a, b in _heat_lines(mesh, fit):
        eb = data.edit_bones.new(bone)
        eb.head, eb.tail = a, b
        owner[eb.name] = bone
    bpy.ops.object.mode_set(mode="OBJECT")
    mesh.vertex_groups.clear()
    mesh.select_set(True)
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    names = {g.index: owner[g.name] for g in mesh.vertex_groups}
    weights = []
    for v in mesh.data.vertices:
        sums = {}
        for g in v.groups:
            sums[names[g.group]] = sums.get(names[g.group], 0.0) + g.weight
        best = sorted(sums.items(), key=lambda kv: -kv[1])[:4]
        total = sum(w for _, w in best)
        weights.append({b: w / total for b, w in best} if total > 1e-6 else {})
    mesh.parent = None
    for m in [m for m in mesh.modifiers if m.type == "ARMATURE"]:
        mesh.modifiers.remove(m)
    mesh.vertex_groups.clear()
    bpy.data.objects.remove(helper)
    bpy.data.armatures.remove(data)
    return weights


def _fill_empty(mesh, weights):
    """A vertex without heat (a loose part) gets the weights of the nearest vertex that has some. Returns how many."""
    from mathutils.kdtree import KDTree
    good = [i for i, w in enumerate(weights) if w]
    empty = [i for i, w in enumerate(weights) if not w]
    if len(empty) > 0.1 * len(weights):
        raise RuntimeError(f"{len(empty)} of {len(weights)} vertices got no weight. Check the joints in the fit file: "
                           "each one must lie inside the mesh.")
    tree = KDTree(len(good))
    for i in good:
        tree.insert(mesh.data.vertices[i].co, i)
    tree.balance()
    for i in empty:
        weights[i] = dict(weights[tree.find(mesh.data.vertices[i].co)[1]])
    return len(empty)


RIGID_SHARE = 0.6     # a loose part that belongs this much to one bone follows only this bone


def _stiffen(mesh, weights, fit):
    """Loose parts (eyes, horns, a lamp) and the boxes of `stiff` follow one bone. Returns how many vertices."""
    me = mesh.data
    root = list(range(len(me.vertices)))

    def find(i):
        while root[i] != i:
            root[i] = root[root[i]]
            i = root[i]
        return i

    for e in me.edges:
        root[find(e.vertices[0])] = find(e.vertices[1])
    parts = {}
    for i in range(len(root)):
        parts.setdefault(find(i), []).append(i)
    done = 0
    *loose, body = sorted(parts.values(), key=len)
    for part in loose:
        sums = {}
        for i in part:
            for b, w in weights[i].items():
                sums[b] = sums.get(b, 0.0) + w
        bone = max(sums, key=sums.get)
        if sums[bone] >= RIGID_SHARE * len(part):
            for i in part:
                weights[i] = {bone: 1.0}
            done += len(part)
    for box in fit.get("stiff", []):
        def holds(p):
            return all(a <= c <= b for a, c, b in zip(box["from"], (abs(p.x), p.y, p.z), box["to"]))
        # A loose part goes into a box as a whole, by its middle.
        inside = [i for part in loose if holds(sum((me.vertices[i].co for i in part), Vector()) / len(part)) for i in part]
        inside += [i for i in body if holds(me.vertices[i].co)]
        if not inside:
            raise RuntimeError(f"stiff box {box}: no vertex in it")
        for i in inside:
            weights[i] = {box["bone"]: 1.0}
        done += len(inside)
    return done


def _aim(arm, bone, tip, target):
    """Turn a posed bone so that the point `tip` (armature space) looks at `target`."""
    pb = arm.pose.bones[bone]
    head = pb.head.copy()
    turn = (tip - head).rotation_difference(target - head).to_matrix().to_4x4()
    pb.matrix = Matrix.Translation(head) @ turn @ Matrix.Translation(-head) @ pb.matrix
    bpy.context.view_layer.update()


def bind(name, fit):
    arm, mesh = bpy.data.objects[name], bpy.data.objects[name + "_mesh"]
    weights = _heat_weights(mesh, fit)
    empty = _fill_empty(mesh, weights)
    stiff = _stiffen(mesh, weights, fit)
    for b in arm.data.bones:
        if b.use_deform:
            mesh.vertex_groups.new(name=b.name)
    for i, w in enumerate(weights):
        for bone, value in w.items():
            mesh.vertex_groups[bone].add([i], value, "REPLACE")
    j, pose = fit["joints"], arm.pose.bones
    for s, side in SIDES:
        _aim(arm, "upperarm" + s, pose["lowerarm" + s].head.copy(), _mirror(j["elbow"], side))
        _aim(arm, "lowerarm" + s, pose["hand" + s].head.copy(), _mirror(j["wrist"], side))
        _aim(arm, "hand" + s, pose["middle_03" + s].head.copy(), _mirror(j["fingers"], side))
    runpy.run_path(os.path.join(HERE, "rig_generated.py"))["to_rest_pose"](name)
    return {"vertices": len(weights), "without_heat": empty, "stiff": stiff}


FEET = ("foot_l", "foot_r", "ball_l", "ball_r")
IN_AIR = ("jump", "death")   # the feet hang here, so they keep the full turn


def _toe_tips(arm, mesh):
    """The front end of each foot in the rest pose, relative to the ball of the foot."""
    names = {g.index: g.name for g in mesh.vertex_groups}
    out = {}
    for b in ("ball_l", "ball_r"):
        head = arm.data.bones[b].head_local
        ahead = 1 if head.y > arm.data.bones["foot" + b[-2:]].head_local.y else -1
        tip = max((v.co for v in mesh.data.vertices if any(names[g.group] == b and g.weight > 0.5 for g in v.groups)),
                  key=lambda co: co.y * ahead, default=head)
        out[b] = Vector((tip.x, tip.y, head.z)) - head
    return out


def _lowest(arm, tips):
    """How far the lowest point of the feet is above its rest place."""
    low = []
    for b in FEET:
        pb, rest = arm.pose.bones[b], arm.data.bones[b]
        low.append(pb.head.z - rest.head_local.z)
        if b in tips:
            low.append((pb.matrix @ rest.matrix_local.inverted() @ (rest.head_local + tips[b])).z - rest.head_local.z)
    return min(low)


def _flatten_feet(arm, share):
    """Keep only a part of the up and down turn of the feet. The direction (left, right) stays."""
    for b in FEET:
        pb = arm.pose.bones[b]
        rest = pb.bone.matrix_local.to_quaternion()
        turn = pb.matrix.to_quaternion() @ rest.inverted()
        swing, twist = turn.to_swing_twist("Z")
        way = Quaternion((0, 0, 1), twist)
        less = Quaternion().slerp(swing, share)
        pb.matrix = Matrix.Translation(pb.head.copy()) @ (less @ way @ rest).to_matrix().to_4x4()
        bpy.context.view_layer.update()


def ground(name):
    """Give each clip new hip keys and flatter feet. The lowest point of the feet is as high above its rest place
    as in the clip of the shared body, times the leg length. Forward and sideways the hips move less, by the same
    factor. Feet that are long for their legs turn less, else the toes go through the floor."""
    rig = runpy.run_path(os.path.join(HERE, "rig_generated.py"))
    arm = bpy.data.objects[name]
    before = set(bpy.data.objects)
    stock, _ = runpy.run_path(os.path.join(HERE, "body_variants.py"))["import_base"]("male", name + "_stock")

    def size(who, a, b):
        return (who.data.bones[a].head_local - who.data.bones[b].head_local).length

    legs = (arm.data.bones["thigh_l"].head_local.z - arm.data.bones["foot_l"].head_local.z) / (
        stock.data.bones["thigh_l"].head_local.z - stock.data.bones["foot_l"].head_local.z)
    share = min(1.0, legs * size(stock, "foot_l", "ball_l") / size(arm, "foot_l", "ball_l"))
    tips = _toe_tips(arm, bpy.data.objects[name + "_mesh"])
    stock_tips = {b: stock.data.bones[b].tail_local - stock.data.bones[b].head_local for b in ("ball_l", "ball_r")}
    scene, moves = bpy.context.scene, {}
    try:
        for act in [a for a in bpy.data.actions if a.use_fake_user]:
            curves = {(rig["bone_of"](fc), fc.data_path.split(".")[-1], fc.array_index): fc for fc in rig["action_fcurves"](act)}
            keyed = [("pelvis", "location", i) for i in range(3)]
            flat = share < 1 and act.name not in IN_AIR
            if flat:
                keyed += [(b, "rotation_quaternion", i) for b in FEET for i in range(4)]
            missing = [k for k in keyed if k not in curves]
            if missing:
                raise RuntimeError(f"clip {act.name}: no curves for {missing}")
            rig["pose"](name + "_stock", act.name, 1)
            rig["pose"](name, act.name, 1)
            to_local = arm.data.bones["pelvis"].matrix_local.to_3x3().inverted()
            start, end = act.frame_range
            frames = [float(f) for f in range(int(start), int(end) + 1)]
            if frames[-1] < end:
                frames.append(float(end))
            values, moved, last = {k: [] for k in keyed}, 0.0, {}
            for f in frames:
                scene.frame_set(int(f), subframe=f - int(f))
                bpy.context.view_layer.update()
                hips = arm.pose.bones["pelvis"]
                hips.location = hips.location * legs
                bpy.context.view_layer.update()
                if flat:
                    _flatten_feet(arm, share)
                rise = _lowest(stock, stock_tips) * legs - _lowest(arm, tips)
                moved = max(moved, abs(rise))
                place = hips.location + to_local @ Vector((0, 0, rise))
                for i in range(3):
                    values[("pelvis", "location", i)].append(place[i])
                for b in FEET if flat else ():
                    q = arm.pose.bones[b].rotation_quaternion.copy()
                    if b in last and last[b].dot(q) < 0:
                        q.negate()   # the interpolation takes the short way
                    last[b] = q
                    for i in range(4):
                        values[(b, "rotation_quaternion", i)].append(q[i])
            for k, series in values.items():
                curves[k].keyframe_points.clear()
                for f, value in zip(frames, series):
                    curves[k].keyframe_points.insert(f, value)
            moves[act.name] = round(moved, 3)
    finally:
        for o in [o for o in bpy.data.objects if o not in before]:
            bpy.data.objects.remove(o)
        rig["pose"](name, None)
    return {"legs": round(legs, 3), "foot_turn_share": round(share, 2), "hips_moved_m": moves}
