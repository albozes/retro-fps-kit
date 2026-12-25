"""Fit the skeleton of a rigged character to its mesh: fingers, thumbs, legs, weights and clips.

Generated characters get the Quaternius skeleton (rig_generated.py). Its finger bones
do not lie in the mesh fingers: on one character the thumb bones lay in the index finger.
This script finds each mesh finger from above and moves the bone joints onto its centre line.

Run in Blender with runpy.run_path(...) on a rigged character file (after rig_generated.bind):
  ns["fit"](name)               -> moves the finger bones of both hands, connects the joints
  ns["fit"](name, apply=False)  -> only measures, changes nothing
  ns["preview"](name, path)     -> PNG: the mesh from above and the finger bones in red

The rest pose is a T-pose with palms down. The arm of the side `side` points along +x * side,
the thumb points forward. Forward is the side of the thumb, found from the mesh.
The mesh does not move. Re-weight the hands after a fit (weights follow the old bones).
"""
import os
import runpy

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

RIG_GENERATED = os.path.join(os.path.dirname(os.path.abspath(__file__)), "rig_generated.py")
STEP = 0.001          # map resolution, m
MIN_THICK = 0.002     # thinner than this is a grazing ray, not mesh
MIN_FINGER = 0.015    # a free finger part shorter than this is noise
FINGERS = ("index", "middle", "ring", "pinky")
# Joints as fractions of the length from the base knuckle to the tip (bone 01 head = 0, tip = 1).
FINGER_JOINTS = (0.0, 0.46, 0.75, 0.97)
# The web between two fingers lies this far from the base knuckle, as a fraction of the length.
FINGER_WEB = 0.225
# Thumb: joints 02, 03 and the tip as fractions of the free length from the web to the tip
# (negative: behind the web). Bone 01 (metacarpal) starts at the wrist plus THUMB_ROOT times the
# hand length (wrist to middle finger tip), in (along the arm, forward, up).
# Measured on a thumb that was placed by eye.
THUMB_JOINTS = (-0.89, 0.0, 0.94)
THUMB_ROOT = (-0.034, 0.051, -0.107)
# If that root does not lie behind joint 02 along the thumb (a thumb that starts far back),
# the root goes THUMB_BASE_LENGTH free lengths behind joint 02, along the thumb.
THUMB_BASE_LENGTH = 0.93


def _objects(name):
    return bpy.data.objects[name], bpy.data.objects[name + "_mesh"]


def hand_map(name, side):
    """Height map of one hand from above: top z, bottom z, and the grid origin.

    The grid u axis points along the arm to the fingers (x * side), the v axis is y."""
    arm, mesh = _objects(name)
    assert arm.matrix_world == Matrix.Identity(4), "apply the armature transform first"
    s = "_r" if side > 0 else "_l"
    bones = arm.data.bones
    wrist = bones["hand" + s].head_local
    tips = [bones[f + "_03" + s].tail_local for f in FINGERS + ("thumb",)]
    co = np.array([v.co[:] for v in mesh.data.vertices])
    near = co[(co[:, 0] * side > wrist.x * side - 0.01) & (np.abs(co[:, 2] - wrist.z) < 0.15)]
    # Start 3 cm behind the wrist: a low thumb can have its root behind the wrist line.
    u0, u1 = wrist.x * side - 0.03, (near[:, 0] * side).max() + 0.002
    v0, v1 = near[:, 1].min() - 0.002, near[:, 1].max() + 0.002
    zt, zb = near[:, 2].max() + 0.05, near[:, 2].min() - 0.05
    bvh = BVHTree.FromObject(mesh, bpy.context.evaluated_depsgraph_get())
    us = np.arange(u0, u1, STEP)
    vs = np.arange(v0, v1, STEP)
    top = np.full((len(vs), len(us)), np.nan)
    bot = np.full_like(top, np.nan)
    for j, v in enumerate(vs):
        for i, u in enumerate(us):
            hit = bvh.ray_cast(Vector((u * side, v, zt)), Vector((0, 0, -1)), zt - zb)[0]
            if hit is None:
                continue
            low = bvh.ray_cast(Vector((u * side, v, zb)), Vector((0, 0, 1)), zt - zb)[0]
            top[j, i] = hit.z
            bot[j, i] = low.z if low is not None else hit.z
    return {"top": top, "bot": bot, "u0": u0, "v0": v0, "wrist_u": wrist.x * side, "old_tips": tips,
            "wrist": np.array((wrist.x * side, wrist.y, wrist.z))}


def _runs(column):
    """Runs of True in a 1D mask: list of (start, end) inclusive."""
    runs, start = [], None
    for j, on in enumerate(column):
        if on and start is None:
            start = j
        if not on and start is not None:
            runs.append((start, j - 1))
            start = None
    if start is not None:
        runs.append((start, len(column) - 1))
    return runs


def free_parts(hmap, thick=MIN_THICK):
    """Sweep from the finger tips to the wrist. Each run of mesh that starts alone is a finger.

    A finger ends where it joins another run (the web). Mesh thinner than `thick` does not count:
    skin between the fingers of an animal or alien. Returns one dict per finger:
    the centre points (u, v, z) from the tip to the web, and the web column."""
    occ = np.isfinite(hmap["top"]) & ((hmap["top"] - hmap["bot"]) > thick)
    n = occ.shape[1]
    tracks, live = [], {}           # live: run -> track index
    for i in range(n - 1, -1, -1):
        runs = _runs(occ[:, i])
        new_live = {}
        claimed = {}
        for r in runs:
            owners = {t for (a, b), t in live.items() if a <= r[1] and b >= r[0]}
            claimed[r] = owners
        for r, owners in claimed.items():
            if not owners:
                tracks.append({"points": [], "web": None, "merged": False})
                new_live[r] = len(tracks) - 1
            elif len(owners) == 1:
                t = owners.pop()
                new_live[r] = t
            elif all(tracks[t]["web"] is None and not tracks[t]["merged"]
                     and len(tracks[t]["points"]) * STEP < MIN_FINGER for t in owners):
                # Bumps on one finger tip (a generated mesh) start as separate runs. They are one finger.
                t = max(owners, key=lambda t: len(tracks[t]["points"]))
                new_live[r] = t
            else:
                for t in owners:
                    if tracks[t]["web"] is None:
                        tracks[t]["web"] = i
                tracks.append({"points": [], "web": None, "merged": True})
                new_live[r] = len(tracks) - 1
        for r, t in new_live.items():
            track = tracks[t]
            if track["web"] is None and not track["merged"]:
                j = (r[0] + r[1]) / 2
                jj = int(round(j))
                z = (hmap["top"][jj, i] + hmap["bot"][jj, i]) / 2
                track["points"].append((hmap["u0"] + i * STEP, hmap["v0"] + j * STEP, z, r[1] - r[0]))
        live = new_live
    fingers = []
    for t in tracks:
        if t["merged"] or t["web"] is None or len(t["points"]) * STEP < MIN_FINGER:
            continue
        fingers.append(t)
    return fingers


def _centre_line(points, smooth=5):
    """The centre points of a free finger part from the web to the tip, smoothed.

    Returns the points (n x 3) and their arc length from the web."""
    p = np.array([q[:3] for q in points])[::-1]        # web -> tip
    k = np.ones(smooth) / smooth
    pad = np.pad(p, ((smooth // 2, smooth // 2), (0, 0)), mode="edge")
    p = np.stack([np.convolve(pad[:, c], k, mode="valid") for c in range(3)], axis=1)
    s = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    return p, s


def _at(p, s, d, length):
    """The point at arc length `length` from the web. Behind the web: straight back along `d`."""
    if length <= 0:
        return p[0] + d * length
    if length >= s[-1]:
        end = (p[-1] - p[-2]) / max(np.linalg.norm(p[-1] - p[-2]), 1e-9)
        return p[-1] + end * (length - s[-1])
    return np.array([np.interp(length, s, p[:, c]) for c in range(3)])


def _palm_height(hmap, q):
    """The point q with z in the middle between the top and the bottom of the mesh at (u, v)."""
    i = int(round((q[0] - hmap["u0"]) / STEP))
    j = int(round((q[1] - hmap["v0"]) / STEP))
    top, bot = hmap["top"], hmap["bot"]
    if 0 <= j < top.shape[0] and 0 <= i < top.shape[1] and np.isfinite(top[j, i]):
        return np.array([q[0], q[1], (top[j, i] + bot[j, i]) / 2])
    return q


THUMB_JUMP = 0.008       # m: the front edge of the hand jumps this far where a thumb ends
THUMB_HALF = 0.012       # m from the front edge to the middle of the thumb
HIDDEN_THUMB = (0.42, 0.72, 1.0)   # joints 02, 03 and the tip between the root (THUMB_ROOT) and the tip


def hidden_thumb(hmap, index):
    """The thumb of a half-closed hand lies below the index finger, so from above it is no free finger.

    Its tip is where the front edge of the hand jumps forward, seen from the finger tips. Returns the tip (u, v, z)."""
    thick = hmap["top"] - hmap["bot"]
    solid = np.isfinite(thick) & (thick > MIN_THICK)
    front = np.array([np.nonzero(c)[0].max() if c.any() else -1 for c in solid.T]) * STEP
    last = int((index["points"][0][0] - hmap["u0"] - 0.02) / STEP)
    first = int((hmap["wrist_u"] - hmap["u0"]) / STEP)
    back = 3                                      # columns: the edge is not a sharp step
    jumps = [(front[i] - front[i + back], i) for i in range(first, min(last, len(front) - back))]
    size, i = max(jumps, default=(0, 0))
    if size < THUMB_JUMP:
        return None
    i -= int(THUMB_HALF / STEP)
    v = hmap["v0"] + front[i] - THUMB_HALF
    return _palm_height(hmap, np.array((hmap["u0"] + i * STEP, v, hmap["wrist"][2])))


def measure(name, side=1, thick=MIN_THICK):
    """Joint positions (world space, T-pose) for the finger bones of one hand.

    The joints follow the curved centre line of each free finger part. Behind the web,
    the line goes straight into the palm along the direction of the finger at the web."""
    hmap = hand_map(name, side)
    found = free_parts(hmap, thick)
    hidden = None
    if len(found) == 4:
        hidden = hidden_thumb(hmap, max(found, key=lambda f: np.mean([q[1] for q in f["points"]])))
    if len(found) != 5 and hidden is None:
        raise RuntimeError(f"found {len(found)} free fingers, not 5: check the hand map with preview(). "
                           "Skin between the fingers: give its thickness as `webMeters` in the fit file (fit_body.py)")
    # The thumb is the finger whose web is nearest the wrist. The others go from index (most forward) to pinky.
    thumb = min(found, key=lambda f: f["web"]) if hidden is None else None
    rest = sorted((f for f in found if f is not thumb), key=lambda f: -np.mean([q[1] for q in f["points"]]))
    found = ([thumb] if thumb else []) + rest
    names = (("thumb",) if thumb else ()) + FINGERS
    joints, info = {}, {}
    web = min(f["points"][-1][0] for f in rest)
    for fname, f in zip(names, found):
        p, s = _centre_line(f["points"])
        ahead = min(np.searchsorted(s, 0.01), len(p) - 1)
        d = (p[ahead] - p[0]) / np.linalg.norm(p[ahead] - p[0])
        gap = p[0][0] - web
        if hidden is not None and gap > 0:
            # Half-closed fingers touch, so the free part starts too far out. All fingers start on one line.
            start = p[0] - d * gap / max(d[0], 0.5)
            p = np.vstack([start, p])
            s = np.concatenate([[0.0], s + np.linalg.norm(p[1] - start)])
        free = s[-1]
        if fname == "thumb":
            at = [free * f_ for f_ in THUMB_JOINTS]
        else:
            length = free / (1 - FINGER_WEB)
            at = [length * f_ - length * FINGER_WEB for f_ in FINGER_JOINTS]
        pts = [_at(p, s, d, a) for a in at]
        # Behind the web the straight line leaves the palm: use the middle of the palm height there.
        pts = [_palm_height(hmap, q) if a < 0 else q for q, a in zip(pts, at)]
        joints[fname] = pts
        info[fname] = {"free_mm": round(free * 1000, 1)}
    hand = joints["middle"][-1][0] - hmap["wrist"][0]
    root = hmap["wrist"] + np.array(THUMB_ROOT) * hand
    if hidden is not None:
        root = _palm_height(hmap, root)
        joints["thumb"] = [root + (hidden - root) * f for f in HIDDEN_THUMB]
        info["thumb"] = {"free_mm": 0, "root": "below the index finger"}
    j02, j03 = joints["thumb"][0], joints["thumb"][1]
    d = (j03 - j02) / np.linalg.norm(j03 - j02)
    base = j02 - root
    if hidden is None and base @ d < 0.5 * np.linalg.norm(base):     # more than 60 degrees off the thumb direction
        root = _palm_height(hmap, j02 - d * THUMB_BASE_LENGTH * info["thumb"]["free_mm"] / 1000)
        info["thumb"]["root"] = "behind joint 02"
    joints["thumb"] = [root] + joints["thumb"]
    for fname, pts in joints.items():
        info[fname]["joints"] = [[round(q[0] * side, 3), round(q[1], 3), round(q[2], 3)] for q in pts]
        joints[fname] = [Vector((q[0] * side, q[1], q[2])) for q in pts]
    return joints, info


def fit(name, apply=True, thick=MIN_THICK):
    """Move the finger bones of both hands onto the mesh fingers. Keeps each bone's curl axis.

    Connects bone 02 and 03 of each finger to its parent, so a joint moves as one point."""
    arm, _ = _objects(name)
    result = {}
    plans = {}
    for side in (1, -1):
        joints, info = measure(name, side, thick)
        plans[side] = joints
        result["right" if side > 0 else "left"] = info
    if not apply:
        return result
    for o in bpy.context.view_layer.objects:
        o.select_set(o == arm)
    bpy.context.view_layer.objects.active = arm
    mode = bpy.context.mode
    mirror = arm.data.use_mirror_x
    arm.data.use_mirror_x = False   # the data API does not mirror, but the operator flag must not act later
    if mode != "EDIT_ARMATURE":
        bpy.ops.object.mode_set(mode="EDIT")
    eb = arm.data.edit_bones
    for side, joints in plans.items():
        s = "_r" if side > 0 else "_l"
        for fname, pts in joints.items():
            for k in range(3):
                b = eb[f"{fname}_0{k + 1}{s}"]
                curl = b.z_axis.copy()
                b.use_connect = False
                b.head = pts[k]
                b.tail = pts[k + 1]
                b.align_roll(curl)
            for k in (2, 3):
                eb[f"{fname}_0{k}{s}"].use_connect = True
            # The glTF import adds an end bone after bone 03. It continues the last bone.
            leaf = eb.get(f"{fname}_04_leaf{s}")
            if leaf:
                last = eb[f"{fname}_03{s}"]
                size = leaf.length
                curl = leaf.z_axis.copy()
                leaf.use_connect = False
                leaf.head = last.tail
                leaf.tail = last.tail + (last.tail - last.head).normalized() * size
                leaf.align_roll(curl)
                leaf.use_connect = True
    if mode != "EDIT_ARMATURE":
        bpy.ops.object.mode_set(mode="OBJECT")
    arm.data.use_mirror_x = mirror
    return result


def preview(name, path, side=1):
    """Write a PNG of the hand from above: mesh thickness in gray, the finger bones in red."""
    arm, _ = _objects(name)
    hmap = hand_map(name, side)
    th = np.nan_to_num(hmap["top"] - hmap["bot"], nan=0.0)
    h, w = th.shape
    scale = 4
    img = np.zeros((h * scale, w * scale, 4), dtype=np.float32)
    g = np.clip(th / 0.05, 0, 1) * 0.6 + (th > 0) * 0.25
    big = np.kron(g, np.ones((scale, scale)))
    img[..., 0] = img[..., 1] = img[..., 2] = big
    img[..., 3] = 1.0
    s = "_r" if side > 0 else "_l"
    bones = arm.data.edit_bones if bpy.context.mode == "EDIT_ARMATURE" else arm.data.bones
    def px(p):
        return (p[0] * side - hmap["u0"]) / STEP * scale, (p[1] - hmap["v0"]) / STEP * scale
    for f in FINGERS + ("thumb",):
        for k in range(1, 4):
            b = bones[f"{f}_0{k}{s}"]
            edit = bpy.context.mode == "EDIT_ARMATURE"
            a, e = (b.head, b.tail) if edit else (b.head_local, b.tail_local)
            (x0, y0), (x1, y1) = px(a), px(e)
            n = int(max(abs(x1 - x0), abs(y1 - y0))) + 1
            for t in np.linspace(0, 1, n):
                x, y = int(x0 + (x1 - x0) * t), int(y0 + (y1 - y0) * t)
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        if 0 <= y + dy < img.shape[0] and 0 <= x + dx < img.shape[1]:
                            img[y + dy, x + dx] = (1, 0.1, 0.1, 1)
            x, y = int(x0), int(y0)
            for dx in range(-3, 4):
                for dy in range(-3, 4):
                    if abs(dx) + abs(dy) <= 4 and 0 <= y + dy < img.shape[0] and 0 <= x + dx < img.shape[1]:
                        img[y + dy, x + dx] = (1, 1, 1, 1)
    im = bpy.data.images.new("fit_fingers_preview", img.shape[1], img.shape[0], alpha=True)
    im.pixels.foreach_set(img.ravel())
    im.filepath_raw = path
    im.file_format = "PNG"
    im.save()
    bpy.data.images.remove(im)
    return {"path": path, "size": [img.shape[1], img.shape[0]]}


JOINT_BLEND = 0.006   # m: the skin bends over this distance on each side of a joint


def _segment(p, a, b):
    """Distance from p to the segment a-b, and the arc position of the nearest point from a."""
    ab = b - a
    t = np.clip(((p - a) @ ab) / (ab @ ab), 0.0, 1.0)
    q = a + np.outer(t, ab) if p.ndim == 2 else a + t * ab
    return np.linalg.norm(p - q, axis=-1), t * np.linalg.norm(ab)


def _chain_position(p, pts):
    """For points p (n x 3): distance to the bone chain through the joints pts, and the position along it.

    The position is 0 at the first joint and grows to the end. Before the first joint it is
    negative, past the last joint it grows on."""
    n = len(p)
    best = np.full(n, np.inf)
    pos = np.zeros(n)
    start = 0.0
    last = len(pts) - 2
    for k in range(len(pts) - 1):
        a, b = pts[k], pts[k + 1]
        d, s = _segment(p, a, b)
        ab = (b - a) / np.linalg.norm(b - a)
        along = (p - a) @ ab
        if k == 0:
            s = np.where(along < 0, along, s)
        if k == last:
            s = np.where(along > np.linalg.norm(b - a), along, s)
        better = d < best
        best = np.where(better, d, best)
        pos = np.where(better, start + s, pos)
        start += np.linalg.norm(b - a)
    return best, pos


def _ramp(x, width=JOINT_BLEND):
    """0 below -width, 1 above +width, linear between."""
    return np.clip(0.5 + x / (2 * width), 0.0, 1.0)


def reweight(name, smooth_rounds=3):
    """Weights of the hand and finger bones from the current bone positions.

    Each vertex that has hand or finger weight keeps its total of these weights. The total goes
    to the hand bone and the bones of the nearest finger, by the position along that finger,
    with a soft blend at each joint. Then rig_generated.smooth_hand_weights softens the result."""
    arm, mesh = _objects(name)
    edit = bpy.context.mode == "EDIT_ARMATURE"
    bones = arm.data.edit_bones if edit else arm.data.bones
    head = (lambda b: np.array(b.head[:])) if edit else (lambda b: np.array(b.head_local[:]))
    tail = (lambda b: np.array(b.tail[:])) if edit else (lambda b: np.array(b.tail_local[:]))
    groups = {g.name: g for g in mesh.vertex_groups}
    co = np.array([v.co[:] for v in mesh.data.vertices])
    report = {}
    for s in ("_r", "_l"):
        names = ["hand" + s] + [f"{f}_0{k}{s}" for f in ("thumb",) + FINGERS for k in (1, 2, 3)]
        for n in names:
            if n not in groups:
                groups[n] = mesh.vertex_groups.new(name=n)
        idx = {groups[n].index: n for n in names}
        total = np.zeros(len(co))
        for v in mesh.data.vertices:
            total[v.index] = sum(g.weight for g in v.groups if g.group in idx)
        region = np.nonzero(total > 0)[0]
        p = co[region]
        chains = {}
        for f in ("thumb",) + FINGERS:
            pts = [head(bones[f"{f}_01{s}"])] + [tail(bones[f"{f}_0{k}{s}"]) for k in (1, 2, 3)]
            chains[f] = (pts, _chain_position(p, pts))
        dist = np.stack([chains[f][1][0] for f in chains], axis=1)
        nearest = np.argmin(dist, axis=1)
        w = {n: np.zeros(len(region)) for n in names}
        for fi, f in enumerate(chains):
            pts, (_, pos) = chains[f]
            mine = nearest == fi
            j1 = np.linalg.norm(pts[1] - pts[0])
            j2 = j1 + np.linalg.norm(pts[2] - pts[1])
            b0, b1, b2 = _ramp(pos), _ramp(pos - j1), _ramp(pos - j2)
            w["hand" + s] += np.where(mine, 1 - b0, 0)
            w[f"{f}_01{s}"] += np.where(mine, b0 - b1, 0)
            w[f"{f}_02{s}"] += np.where(mine, b1 - b2, 0)
            w[f"{f}_03{s}"] += np.where(mine, b2, 0)
        for n in names:
            g = groups[n]
            vals = w[n] * total[region]
            for vi, val in zip(region, vals):
                if val > 1e-4:
                    g.add([int(vi)], float(val), "REPLACE")
                else:
                    g.remove([int(vi)])
        report[s] = {"vertices": int(len(region)),
                     "per_bone": {n: int((w[n] > 0.5).sum()) for n in names}}
    if smooth_rounds:
        rig = runpy.run_path(RIG_GENERATED)
        report["smoothed"] = rig["smooth_hand_weights"](mesh, rounds=smooth_rounds)
    return report


# Legs: the bones of one leg from the hip down, and the blend at each joint after the hip (m).
LEG = ("thigh", "calf", "foot", "ball")
LEG_BLEND = (0.05, 0.03, 0.02)   # knee, ankle, ball of the foot


def reweight_legs(name, smooth_rounds=3):
    """Weights of the leg bones from the current bone positions.

    Each vertex keeps its total weight of the leg bones of its side (so the hip blend with the
    pelvis stays). The total goes to the leg bones by the position along the leg, with a soft
    blend at the knee, the ankle and the ball of the foot. Then the leg weights are smoothed."""
    arm, mesh = _objects(name)
    edit = bpy.context.mode == "EDIT_ARMATURE"
    bones = arm.data.edit_bones if edit else arm.data.bones
    head = (lambda b: np.array(b.head[:])) if edit else (lambda b: np.array(b.head_local[:]))
    tail = (lambda b: np.array(b.tail[:])) if edit else (lambda b: np.array(b.tail_local[:]))
    groups = {g.name: g for g in mesh.vertex_groups}
    co = np.array([v.co[:] for v in mesh.data.vertices])
    report = {}
    for s in ("_r", "_l"):
        names = [b + s for b in LEG]
        idx = {groups[n].index: n for n in names}
        total = np.zeros(len(co))
        for v in mesh.data.vertices:
            total[v.index] = sum(g.weight for g in v.groups if g.group in idx)
        region = np.nonzero(total > 0)[0]
        pts = [head(bones[names[0]])] + [tail(bones[n]) for n in names]
        _, pos = _chain_position(co[region], pts)
        joints = np.cumsum([np.linalg.norm(pts[k + 1] - pts[k]) for k in range(len(names) - 1)])
        r = [_ramp(pos - j, w) for j, w in zip(joints, LEG_BLEND)]
        w = {names[0]: 1 - r[0], names[-1]: r[-1]}
        for k in range(1, len(names) - 1):
            w[names[k]] = r[k - 1] - r[k]
        for n in names:
            vals = w[n] * total[region]
            for vi, val in zip(region, vals):
                if val > 1e-4:
                    groups[n].add([int(vi)], float(val), "REPLACE")
                else:
                    groups[n].remove([int(vi)])
        report[s] = {"vertices": int(len(region)), "per_bone": {n: int((w[n] > 0.5).sum()) for n in names}}
        if smooth_rounds:
            report[s]["smoothed"] = _smooth_groups(mesh, names, smooth_rounds)
    return report


def fit_legs(name, apply=True):
    """Move the knee, ankle and ball joints sideways (x only) to the middle of the mesh leg. Returns the moves in cm.

    The stock leg bones go straight down, but a generated mesh stands with the feet apart.
    Run it before connect_legs and reweight_legs."""
    arm, mesh = _objects(name)
    co = np.array([(arm.matrix_world.inverted() @ mesh.matrix_world @ v.co)[:] for v in mesh.data.vertices])
    new, moves = {}, {}
    for s in ("l", "r"):
        for bone, parent in (("calf", "thigh"), ("foot", "calf"), ("ball", "foot")):
            j = np.array(arm.data.bones[f"{bone}_{s}"].head_local[:])
            side = np.sign(j[0])
            near = np.abs(co[:, 1] - j[1]) < 0.02 if bone == "ball" else np.abs(co[:, 2] - j[2]) < 0.02
            cut = near & (co[:, 0] * side > 0.005) & (co[:, 2] < (0.12 if bone == "ball" else 2.0))
            if cut.sum() < 8:
                raise RuntimeError(f"{bone}_{s}: only {int(cut.sum())} mesh vertices")
            x = (co[cut, 0].min() + co[cut, 0].max()) / 2
            new[(f"{bone}_{s}", f"{parent}_{s}")] = Vector((float(x), float(j[1]), float(j[2])))
            moves[f"{bone}_{s}"] = round(float((x - j[0]) * side) * 100, 1)
    if apply:
        for o in bpy.context.view_layer.objects:
            o.select_set(o == arm)
        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.mode_set(mode="EDIT")
        eb = arm.data.edit_bones
        for (bone, parent), p in new.items():
            if bone.startswith("ball"):   # the toe keeps its direction
                shift = p - eb[bone].head
                eb[bone].tail += shift
                leaf = eb.get("ball_leaf" + bone[-2:])
                if leaf:
                    leaf.head += shift
                    leaf.tail += shift
            eb[bone].head = p
            eb[parent].tail = p
        bpy.ops.object.mode_set(mode="OBJECT")
    return moves


def connect_legs(name):
    """Connect calf, foot, ball and the end bone to their parents, so a joint moves as one point."""
    arm, _ = _objects(name)
    mode = bpy.context.mode
    if mode != "EDIT_ARMATURE":
        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.mode_set(mode="EDIT")
    eb = arm.data.edit_bones
    moved = {}
    for s in ("_r", "_l"):
        for n in ("calf", "foot", "ball", "ball_leaf"):
            b = eb.get(n + s)
            if b is None:
                continue
            moved[n + s] = round((b.head - b.parent.tail).length * 1000, 1)
            b.use_connect = True
    if mode != "EDIT_ARMATURE":
        bpy.ops.object.mode_set(mode="OBJECT")
    return {"gap_mm_closed": moved}


def _smooth_groups(mesh, names, rounds):
    """Average the weights of the groups `names` with the neighbor vertices. Keeps each vertex's sum."""
    groups = [mesh.vertex_groups[n] for n in names]
    col = {g.index: i for i, g in enumerate(groups)}
    w = np.zeros((len(mesh.data.vertices), len(groups)))
    for v in mesh.data.vertices:
        for g in v.groups:
            if g.group in col:
                w[v.index, col[g.group]] = g.weight
    total = w.sum(axis=1)
    co = np.array([v.co[:] for v in mesh.data.vertices])
    _, first, inverse = np.unique(np.round(co / 1e-5).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    inverse = inverse.ravel()
    uw, ut = w[first].copy(), total[first]
    edges = inverse[np.array([e.vertices[:] for e in mesh.data.edges])]
    edges = np.unique(np.sort(edges[edges[:, 0] != edges[:, 1]], axis=1), axis=0)
    degree = np.bincount(edges.ravel(), minlength=len(first)).astype(float)
    region = ut > 0
    for _ in range(rounds):
        acc = np.zeros_like(uw)
        np.add.at(acc, edges[:, 0], uw[edges[:, 1]])
        np.add.at(acc, edges[:, 1], uw[edges[:, 0]])
        mean = acc / np.maximum(degree, 1)[:, None]
        uw[region] = 0.5 * uw[region] + 0.5 * mean[region]
    sums = uw.sum(axis=1)
    uw *= np.where(sums > 0, ut / np.maximum(sums, 1e-9), 0.0)[:, None]
    w = uw[inverse]
    idx = np.nonzero(total > 0)[0]
    for i, g in enumerate(groups):
        for vi in idx:
            if w[vi, i] > 1e-4:
                g.add([int(vi)], float(w[vi, i]), "REPLACE")
            else:
                g.remove([int(vi)])
    return int(len(idx))


def retarget_clips(name, old_blend, tol=1e-5, only=None):
    """Make the clips fit the new rest pose after bones moved in Edit Mode.

    `old_blend` is a copy of the file with the rest pose the clips were made for.
    For each moved bone (and its children), each clip frame keeps the same turn of the bone
    relative to its rest pose in armature space: the motion stays, the joint is the new one.
    Only the pelvis may have location keys. The moved bones get location 0.
    `only` (a list of clip names): retarget only these clips, for example new Quaternius clips on a
    rig that was fitted earlier. The other clips are fitted already and must not move twice."""
    arm, _ = _objects(name)
    rig = runpy.run_path(RIG_GENERATED)
    with bpy.data.libraries.load(old_blend) as (src, dst):
        dst.armatures = [arm.data.name]
    old_data = dst.armatures[0]
    old_obj = bpy.data.objects.new("retarget_old_rest", old_data)
    bpy.context.scene.collection.objects.link(old_obj)
    old_obj.animation_data_create()
    r_old = {b.name: b.matrix_local.copy() for b in old_data.bones}
    r_new = {b.name: b.matrix_local.copy() for b in arm.data.bones}
    parent = {b.name: b.parent.name if b.parent else None for b in arm.data.bones}
    moved = {n for n in r_new if n in r_old and
             max(abs(a - b) for ra, rb in zip(r_new[n], r_old[n]) for a, b in zip(ra, rb)) > tol}
    order = sorted(arm.data.bones, key=lambda b: len(b.parent_recursive))
    # A bone that the old rest pose does not have (a socket added later, such as `fist`) has no keys: skip it.
    work = [b.name for b in order if b.name in r_old and (b.name in moved or any(p.name in moved for p in b.parent_recursive))]
    report = {"moved": sorted(moved), "clips": {}}
    scene = bpy.context.scene
    try:
        acts = [a for a in bpy.data.actions if a.use_fake_user and (only is None or a.name in only)]
        if only is not None and len(acts) != len(set(only)):
            raise ValueError(f"clips not in the file: {sorted(set(only) - {a.name for a in acts})}")
        for act in acts:
            curves = {}
            for fc in rig["action_fcurves"](act):
                curves[(rig["bone_of"](fc), fc.data_path.split(".")[-1], fc.array_index)] = fc
            old_obj.animation_data.action = act
            if act.slots:
                old_obj.animation_data.action_slot = act.slots[0]
            frames = sorted({k.co[0] for b in work for i in range(4)
                             if (b, "rotation_quaternion", i) in curves
                             for k in curves[(b, "rotation_quaternion", i)].keyframe_points})
            values = {b: [] for b in work}
            worst = 0.0
            for f in frames:
                scene.frame_set(int(f), subframe=f - int(f))
                bpy.context.view_layer.update()
                p_old = {pb.name: pb.matrix.copy() for pb in old_obj.pose.bones}
                p_new = {}
                for b in work:
                    par = parent[b]
                    p_par = p_new.get(par, p_old[par])
                    turn = (p_old[b] @ r_old[b].inverted()).to_3x3()
                    frame = p_par @ r_new[par].inverted() @ r_new[b]
                    q = (frame.to_3x3().inverted() @ turn @ r_new[b].to_3x3()).to_quaternion()
                    if values[b] and values[b][-1][1].dot(q) < 0:
                        q.negate()
                    values[b].append((f, q))
                    p_new[b] = frame @ q.to_matrix().to_4x4()
                    got = (p_new[b] @ r_new[b].inverted()).to_3x3()
                    worst = max(worst, max(abs(x - y) for ra, rb in zip(got, turn) for x, y in zip(ra, rb)))
            for b in work:
                keyed = dict(values[b])
                for i in range(4):
                    fc = curves.get((b, "rotation_quaternion", i))
                    if fc is None:
                        continue
                    for k in fc.keyframe_points:
                        k.co[1] = keyed[k.co[0]][i]
                        k.handle_left[1] = k.handle_right[1] = k.co[1]
                    fc.update()
                for i in range(3):
                    fc = curves.get((b, "location", i))
                    if fc is not None:
                        for k in fc.keyframe_points:
                            k.co[1] = k.handle_left[1] = k.handle_right[1] = 0.0
                        fc.update()
            report["clips"][act.name] = {"frames": len(frames), "worst_turn_error": round(worst, 6)}
    finally:
        old_obj.animation_data.action = None
        bpy.data.objects.remove(old_obj)
        bpy.data.armatures.remove(old_data)
    return report
