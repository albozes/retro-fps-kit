"""Author and check the weapon grip points of the character rig.

The game puts the hands on the weapon with two-bone IK
(packages/client/src/view/armIk.ts). This file has the same IK in Blender,
so you can see a grip before you write it into
packages/client/src/data/animation.json ("gun.grips").

A grip is a hand transform in the space of the `weapon` socket bone:
x right, y forward (muzzle), z up. The position is the wrist (hand bone head).
The rotation is the hand bone frame (y to the fingers, z to the thumb side).

Run in Blender with runpy.run_path(...), on art/blender/characters/<name>.blend:
  ns["pose"]("<name>", "idle", 0)          (from rig_generated.py)
  ns["show_grip"]("<name>", "l", grip)     -> poses the left arm onto the grip, returns checks
  ns["read_grip"]("<name>", "l")           -> the current hand in weapon space
Do not save the .blend after a check: the IK changes the pose bones.
"""
import math

import bpy
from mathutils import Matrix, Quaternion, Vector


def _rotate_about(point, turn, matrix):
    return Matrix.Translation(point) @ turn.to_matrix().to_4x4() @ Matrix.Translation(-point) @ matrix


def twist_angle(parent_q, child_q):
    """The roll of child around its own y axis, relative to parent, in radians."""
    rel = parent_q.inverted() @ child_q
    sign = -1 if rel.w < 0 else 1
    return 2 * math.atan2(sign * rel.y, sign * rel.w)


def reach_with_clavicle(arm, side, target, arm_length, reach_arm, clavicle_degrees):
    """Turns the clavicle so that the shoulder comes nearer to the target. Same as armIk.ts."""
    pb = arm.pose.bones
    clav, upper = pb["clavicle_" + side], pb["upperarm_" + side]
    c, s, t = clav.head.copy(), upper.head.copy(), target.translation
    limit = arm_length * reach_arm
    if (s - t).length <= limit:
        return 0.0
    to_s, to_t = s - c, t - c
    axis = to_s.cross(to_t)
    if axis.length < 1e-6:
        return 0.0
    axis.normalize()

    def after(angle):
        return ((Quaternion(axis, angle) @ to_s) + c - t).length

    low, high = 0.0, min(math.radians(clavicle_degrees), to_s.angle(to_t))
    if after(high) > limit:
        low = high
    for _ in range(12):
        if high - low <= 1e-4:
            break
        mid = (low + high) / 2
        if after(mid) > limit:
            low = mid
        else:
            high = mid
    clav.matrix = _rotate_about(c, Quaternion(axis, high), clav.matrix)
    bpy.context.view_layer.update()
    return math.degrees(high)


def solve_arm(arm, side, target, twist_share=0.0, reach=None):
    """Two-bone IK in armature space. Same steps as armIk.ts.

    0. With `reach`, a target near the end of the reach turns the clavicle forward.
    1. The elbow stays in the plane of shoulder, target and the clip elbow.
    2. The elbow angle comes from the law of cosines.
    3. Upper arm and forearm turn by the smallest rotation.
    4. The hand takes the rotation of the target.
    5. The forearm rolls by twist_share of the wrist roll. The mesh has no
       twist bones, so this spreads the roll over elbow and wrist.
    """
    pb = arm.pose.bones
    upper, lower, hand = pb["upperarm_" + side], pb["lowerarm_" + side], pb["hand_" + side]
    layer = bpy.context.view_layer
    s, e, w = upper.head.copy(), lower.head.copy(), hand.head.copy()
    a, b = (e - s).length, (w - e).length
    clavicle_turn = 0.0
    if reach:
        clavicle_turn = reach_with_clavicle(arm, side, target, a + b, reach["arm"], reach["clavicleDegrees"])
        s, e = upper.head.copy(), lower.head.copy()
    t = target.translation
    to_t = t - s
    d = min(max(to_t.length, abs(a - b) + 1e-4), a + b - 1e-4)
    u = to_t.normalized()
    side_dir = (e - s) - u * (e - s).dot(u)
    v = side_dir.normalized() if side_dir.length > 1e-6 else Vector((0, 0, -1))
    cos_a = (a * a + d * d - b * b) / (2 * a * d)
    elbow = s + a * (cos_a * u + math.sqrt(max(0.0, 1 - cos_a * cos_a)) * v)
    upper.matrix = _rotate_about(s, (e - s).normalized().rotation_difference((elbow - s).normalized()), upper.matrix)
    layer.update()
    e2, w2 = lower.head.copy(), hand.head.copy()
    lower.matrix = _rotate_about(e2, (w2 - e2).normalized().rotation_difference((t - e2).normalized()), lower.matrix)
    layer.update()
    turn = target.to_quaternion()
    roll = twist_angle(lower.matrix.to_quaternion(), turn) * twist_share
    lower.matrix = lower.matrix @ Matrix.Rotation(roll, 4, "Y")
    layer.update()
    hand.matrix = Matrix.Translation(hand.head) @ turn.to_matrix().to_4x4()
    layer.update()
    return {"reach": round(to_t.length / (a + b), 3), "clavicle_turn": round(clavicle_turn, 1)}


def grip_matrix(grip):
    """grip = {"position": [x, y, z], "rotation": [x, y, z, w]} (the three.js order)."""
    x, y, z, w = grip["rotation"]
    return Matrix.Translation(Vector(grip["position"])) @ Quaternion((w, x, y, z)).to_matrix().to_4x4()


def from_axes(position, fingers, thumb):
    """A grip from a wrist position and two directions in weapon space."""
    y = Vector(fingers).normalized()
    z = Vector(thumb)
    z = (z - y * z.dot(y)).normalized()
    x = y.cross(z)
    q = Matrix((x, y, z)).transposed().to_quaternion()
    return {"position": [round(c, 4) for c in position], "rotation": [round(q.x, 4), round(q.y, 4), round(q.z, 4), round(q.w, 4)]}


def read_grip(name, side):
    pb = bpy.data.objects[name].pose.bones
    rel = pb["weapon"].matrix.inverted() @ pb["hand_" + side].matrix
    q = rel.to_quaternion()
    return {"position": [round(c, 4) for c in rel.translation], "rotation": [round(q.x, 4), round(q.y, 4), round(q.z, 4), round(q.w, 4)]}


def wrist_bend(arm, side):
    """Angle between the forearm and the hand direction, in degrees."""
    pb = arm.pose.bones
    fore = (pb["hand_" + side].head - pb["lowerarm_" + side].head).normalized()
    hand = pb["hand_" + side].matrix.to_3x3().normalized().col[1]
    return round(math.degrees(fore.angle(hand)), 1)


def wrist_twist(arm, side):
    """Roll of the hand around its own axis, relative to the forearm bone, in degrees."""
    pb = arm.pose.bones
    return round(math.degrees(twist_angle(pb["lowerarm_" + side].matrix.to_quaternion(), pb["hand_" + side].matrix.to_quaternion())), 1)


def elbow_twist(arm, side):
    """Roll of the forearm around its own axis, relative to the upper arm, in degrees."""
    pb = arm.pose.bones
    return round(math.degrees(twist_angle(pb["upperarm_" + side].matrix.to_quaternion(), pb["lowerarm_" + side].matrix.to_quaternion())), 1)


def show_grip(name, side, grip, twist_share=0.0, reach=None):
    arm = bpy.data.objects[name]
    pb = arm.pose.bones
    target = pb["weapon"].matrix @ grip_matrix(grip)
    out = solve_arm(arm, side, target, twist_share, reach)
    out["elbow_twist"] = elbow_twist(arm, side)
    out["error_mm"] = round((pb["hand_" + side].head - target.translation).length * 1000, 1)
    out["wrist_bend"] = wrist_bend(arm, side)
    out["wrist_twist"] = wrist_twist(arm, side)
    out["wrist_gap"] = round((pb["hand_l"].head - pb["hand_r"].head).length, 3)
    return out
