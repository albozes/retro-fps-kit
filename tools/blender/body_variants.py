"""Body variations of the Quaternius base bodies.

Run in Blender with runpy.run_path(...). Then call:
  import_base("male")                 -> imports the base body into a collection
  add_variant(body, "lean", LEAN)     -> adds a shape key to the body mesh

A variation is a shape key. Each region (a set of bones) moves along the vertex
normals by an offset in meters, weighted by the skin weights of its bones. An
optional bump adds a smooth bulge (for example a belly). The skeleton does not
change, so every animation clip still fits.
"""
import os
import runpy

import bpy
from mathutils import Vector

ENGINE, PROJECT, GAME = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))["PLACES"]
BASE = os.path.join(ENGINE, "tools", "blender", "rig")   # see README.md there
FILES = {"male": "body_male.gltf", "female": "body_female.gltf"}

# Regions: bone name prefixes. A vertex belongs to a region by its skin weights.
REGIONS = {
    "upper_arms": ("upperarm_",),
    "forearms": ("lowerarm_",),
    "shoulders": ("clavicle_",),
    "chest": ("spine_03",),
    "waist": ("spine_01", "spine_02"),
    "hips": ("pelvis",),
    "thighs": ("thigh_",),
    "calves": ("calf_",),
    "neck": ("neck_01",),
}

# Offsets in meters along the normals. Negative is thinner. "height" scales the whole
# character (armature object), so the clips still fit.
LEAN = {"regions": {"upper_arms": -0.022, "forearms": -0.01, "shoulders": -0.02, "chest": -0.022,
                    "waist": -0.012, "thighs": -0.02, "calves": -0.01, "neck": -0.01},
        "height": 1.04}
HEAVY = {"regions": {"upper_arms": 0.018, "forearms": 0.008, "chest": 0.025, "waist": 0.06,
                     "hips": 0.04, "thighs": 0.03, "calves": 0.01, "neck": 0.02},
         # A belly: center (Blender space, meters), radius, height of the bulge.
         "bumps": [((0.0, -0.10, 1.03), 0.22, 0.1)]}
STOCKY = {"regions": {"upper_arms": 0.012, "forearms": 0.006, "chest": 0.015, "waist": 0.03, "hips": 0.02,
                      "thighs": 0.02, "calves": 0.01, "neck": 0.025},
          "height": 0.93}


def import_base(kind="male", name=None):
    """Import a base body. Returns (armature, body mesh)."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(BASE, FILES[kind]))
    new = [o for o in bpy.data.objects if o not in before]
    arm = next(o for o in new if o.type == "ARMATURE")
    meshes = [o for o in new if o.type == "MESH" and o.parent == arm]
    body = max(meshes, key=lambda o: len(o.data.vertices))
    # The importer adds a large helper sphere at the root. Remove it.
    for o in new:
        if o.type == "MESH" and o.parent is None:
            bpy.data.objects.remove(o)
    if name:
        arm.name = name
        body.name = name + "_body"
    return arm, body


def region_weights(body, prefixes):
    groups = [g.index for g in body.vertex_groups if g.name.startswith(prefixes)]
    out = [0.0] * len(body.data.vertices)
    for v in body.data.vertices:
        out[v.index] = min(1.0, sum(g.weight for g in v.groups if g.group in groups))
    return out


def add_variant(body, name, spec):
    """Add (or replace) the shape key `name` on the body mesh."""
    mesh = body.data
    if not mesh.shape_keys:
        body.shape_key_add(name="Basis", from_mix=False)
    old = mesh.shape_keys.key_blocks.get(name)
    if old:
        body.shape_key_remove(old)
    key = body.shape_key_add(name=name, from_mix=False)
    offsets = [0.0] * len(mesh.vertices)
    for region, amount in spec.get("regions", {}).items():
        for i, w in enumerate(region_weights(body, REGIONS[region])):
            offsets[i] += w * amount
    for v in mesh.vertices:
        co = v.co.copy()
        for center, radius, height in spec.get("bumps", []):
            d = (co - Vector(center)).length
            if d < radius:
                t = 1.0 - d / radius
                offsets[v.index] += height * t * t * (3 - 2 * t)
        key.data[v.index].co = co + v.normal * offsets[v.index]
    arm = body.parent
    if arm and "height" in spec:
        arm.scale = (spec["height"],) * 3
    return {"key": name, "max_offset": round(max(offsets), 4), "min_offset": round(min(offsets), 4)}
