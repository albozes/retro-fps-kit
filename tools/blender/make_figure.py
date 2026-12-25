"""Make the plain grey figure of the starter: the Quaternius base body (CC0) with the clips of `starter/data/view/rig.json`.

The body has the skeleton of the clips, so it needs no fit. Run in Blender, in an empty file, each step in its own call:
    ns = runpy.run_path("<repo>/tools/blender/make_figure.py")
    ns["body"]()   -> body, fewer triangles, one grey material
    ns["clips"]()  -> clips, hand sockets, export to starter/assets/models/characters/figure.glb
"""
import os
import runpy

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = "figure"
TRIANGLES = 6000
GREY = (0.33, 0.34, 0.36, 1.0)


def body():
    arm, mesh = runpy.run_path(os.path.join(HERE, "body_variants.py"))["import_base"]("male", NAME)
    for o in [o for o in bpy.data.objects if o not in (arm, mesh)]:
        bpy.data.objects.remove(o)
    mesh.name = NAME + "_mesh"
    material = bpy.data.materials.new(NAME)
    material.use_nodes = True
    shader = next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    shader.inputs["Base Color"].default_value = GREY
    shader.inputs["Roughness"].default_value = 0.8
    mesh.data.materials.clear()
    mesh.data.materials.append(material)
    for polygon in mesh.data.polygons:
        polygon.material_index = 0
    count = sum(len(p.vertices) - 2 for p in mesh.data.polygons)
    if count > TRIANGLES:
        cut = mesh.modifiers.new("fewer", "DECIMATE")
        cut.ratio = TRIANGLES / count
        with bpy.context.temp_override(object=mesh, active_object=mesh):
            bpy.ops.object.modifier_move_to_index(modifier="fewer", index=0)
            bpy.ops.object.modifier_apply(modifier="fewer")
    # A flat sole on the floor, and one plain UV map: the figure has no texture.
    low = [v for v in mesh.data.vertices if (mesh.matrix_world @ v.co).z < 0]
    for v in low:
        world = mesh.matrix_world @ v.co
        world.z = 0
        v.co = mesh.matrix_world.inverted() @ world
    for layer in list(mesh.data.uv_layers)[1:]:
        mesh.data.uv_layers.remove(layer)
    for point in mesh.data.uv_layers[0].data:
        point.uv = [min(1, max(0, c)) for c in point.uv]
    bpy.data.orphans_purge(do_recursive=True)
    return {"triangles_before": count, "triangles": sum(len(p.vertices) - 2 for p in mesh.data.polygons)}


def clips():
    os.environ["GAME"] = "starter"  # rig_generated.py and export_glb.py read it
    try:
        rig = runpy.run_path(os.path.join(HERE, "rig_generated.py"))
        report = {"face": rig["face_game"](NAME), "clips": rig["game_clips"](NAME)}
        report["weapon"] = rig["add_weapon_socket"](NAME)
        report["fist"] = rig["add_fist_socket"](NAME)
        rig["make_asset"](NAME)
        bpy.data.orphans_purge(do_recursive=True)
        report["export"] = runpy.run_path(os.path.join(HERE, "export_glb.py"))["run"]("characters", NAME)
        return report
    finally:
        del os.environ["GAME"]
