"""Show the holes of a weapon mesh: four views, the inside faces in red.

Run in Blender with runpy.run_path(...), on an open art/blender/weapons/<name>.blend:
  ns["prepare"](name, game=False) -> in one MCP call: camera, light and the red back-face material
  ns["render"](name, folder, tag="holes") -> in a separate MCP call: writes <folder>/<name>-<tag>-<view>.png
A red area is a back face, seen through an open hole of the mesh, or a face with a flipped normal.
game=True draws the mesh as the game does: back faces are not drawn, and a hole shows the
magenta background. The script
changes only the open file in memory. Do not save the file after it.
"""
import os

import bpy
from mathutils import Vector

VIEWS = {
    # name: camera direction from the weapon centre (Blender weapon space: muzzle +Y, top +Z, right +X)
    "right": Vector((1, 0, 0)),
    "left": Vector((-1, 0, 0)),
    "top": Vector((0, 0, 1)),
    "front-left": Vector((-0.6, 0.6, 0.35)),
    # As the first-person camera sees it: from behind, above and a little to the left.
    "first-person": Vector((-0.35, -1, 0.55)),
    "bottom": Vector((0.3, 0.2, -1)),
}


def mesh_obj(name):
    return bpy.data.objects[f"{name}_mesh"]


def prepare(name, game=False):
    obj = mesh_obj(name)
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items] else "BLENDER_EEVEE"
    sc.render.resolution_x = sc.render.resolution_y = 700
    sc.render.film_transparent = False
    if sc.world is None:
        sc.world = bpy.data.worlds.new("hole_world")
    sc.world.use_nodes = True
    bg = sc.world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (1, 0, 1, 1) if game else (0.35, 0.37, 0.4, 1)
    bg.inputs[1].default_value = 1.0
    # Each material shows its texture on front faces and flat red on back faces.
    for slot in obj.material_slots:
        mat = slot.material
        mat.use_backface_culling = game
        nt = mat.node_tree
        out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
        surface = out.inputs["Surface"].links[0].from_socket if out.inputs["Surface"].links else None
        if nt.nodes.get("hole_mix"):
            continue
        geo = nt.nodes.new("ShaderNodeNewGeometry")
        red = nt.nodes.new("ShaderNodeEmission")
        red.inputs["Color"].default_value = (1, 0, 0, 1)
        red.inputs["Strength"].default_value = 1.0
        mix = nt.nodes.new("ShaderNodeMixShader")
        mix.name = "hole_mix"
        nt.links.new(geo.outputs["Backfacing"], mix.inputs["Fac"])
        if surface:
            nt.links.new(surface, mix.inputs[1])
        nt.links.new(red.outputs["Emission"], mix.inputs[2])
        nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    vs = [obj.matrix_world @ v.co for v in obj.data.vertices]
    lo = Vector((min(v.x for v in vs), min(v.y for v in vs), min(v.z for v in vs)))
    hi = Vector((max(v.x for v in vs), max(v.y for v in vs), max(v.z for v in vs)))
    centre = (lo + hi) / 2
    span = max(hi - lo) * 1.15
    cam = bpy.data.objects.get("hole_cam") or bpy.data.objects.new("hole_cam", bpy.data.cameras.new("hole_cam"))
    if cam.name not in sc.collection.objects:
        sc.collection.objects.link(cam)
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = span
    cam["centre"] = list(centre)
    cam["span"] = span
    sc.camera = cam
    sun = bpy.data.objects.get("hole_sun") or bpy.data.objects.new("hole_sun", bpy.data.lights.new("hole_sun", "SUN"))
    if sun.name not in sc.collection.objects:
        sc.collection.objects.link(sun)
    sun.data.energy = 3
    return {"centre": list(centre), "span": span, "materials": len(obj.material_slots)}


def render(name, folder, tag="holes"):
    sc = bpy.context.scene
    cam = bpy.data.objects["hole_cam"]
    sun = bpy.data.objects["hole_sun"]
    centre = Vector(cam["centre"])
    files = []
    for view, direction in VIEWS.items():
        d = direction.normalized()
        cam.location = centre + d * 3
        cam.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
        if d.z > 0.9:
            # Top view: muzzle to the right of the picture.
            cam.rotation_euler = (0, 0, 1.5708)
        sun.rotation_euler = cam.rotation_euler
        path = os.path.join(folder, f"{name}-{tag}-{view}.png")
        sc.render.filepath = path
        bpy.ops.render.render(write_still=True)
        files.append(path)
    return files
