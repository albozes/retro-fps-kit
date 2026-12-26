"""Prepare a generated weapon mesh (image-to-3D) for the game.

Run in Blender with runpy.run_path(...). Call the steps in separate MCP calls
(a file reset and an import in one call fail):
  ns["load"](name, length_m, texture_dump, turn=0)
      Empty file. Imports art/generated/weapons/<name>_raw.glb, scales it
      to the real length, applies the transform, reduces it to the triangle budget
      and writes the packed source texture to `texture_dump`.
      turn: degrees about the vertical axis. A model from several views comes in with the
      barrel to +X and needs turn=90. The step stops when the barrel is not along Y.
  ns["turn_part"](...) -> only when a part faces the wrong way (see its docstring).
  (shell) tools/textures/tile.py resize: the 1k source and the 512 game texture
      into art/textures/weapons/<name>/.
  ns["finish"](name, game_texture, grip, grip_l, muzzle)
      Uses the game texture, moves the origin to the right-hand grip, adds the
      empties grip_l and muzzle, names everything and saves
      art/blender/weapons/<name>.blend.
  ns["side_view"](name, png) -> right-side orthographic render and the pixel
      mapping, to measure the grip points.
  ns["remove_part"](name, box_min, box_max) -> only for a stray part (see its docstring).
  ns["turn_box_part"](name, box_min, box_max, degrees_z, scale) -> a part that faces the wrong way.
  ns["close_holes"](name) -> merges cracks, fills the holes, keeps the triangle budget, saves.
      Check the result with tools/blender/hole_view.py.
  ns["split_load"](name, box_min, box_max) -> only for a gun that shoots a visible thing (harpoon, rocket).
Then export with tools/blender/export_glb.py: run("weapons", name).

Blender space of a weapon: muzzle +Y, top +Z, right side +X (the `weapon`
socket space in skills/make-character/rig.md). The origin is the right-hand grip point.
grip_l is the wrist point of the left hand, relative to the grip. muzzle is the end of the barrel.
No geometry is made by hand.
"""
import json
import math
import os
import runpy

import bpy
from mathutils import Matrix, Vector

_project = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))
ENGINE, PROJECT, GAME = _project["PLACES"]
with open(os.path.join(GAME, "data", "budgets.json"), encoding="utf-8") as _budgets:
    BUDGET = json.load(_budgets)["assets"]["weapons"]["triangles"]
TARGET_TRIS = BUDGET - 50     # margin under the budget


def tri_count(obj):
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


def mesh_obj():
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    if len(meshes) != 1:
        raise RuntimeError(f"expected one mesh, found {len(meshes)}")
    return meshes[0]


def load(name, length_m, texture_dump, turn=0):
    bpy.ops.import_scene.gltf(filepath=_project["raw_model"]("weapons", name))
    obj = mesh_obj()
    obj.data.transform(Matrix.Rotation(math.radians(turn), 4, "Z") @ obj.matrix_world)
    obj.matrix_world = Matrix.Identity(4)
    if max(v.co.x for v in obj.data.vertices) > max(v.co.y for v in obj.data.vertices):
        raise RuntimeError(f"The longest side of {name} is along X. Load it again into an empty file with turn=90, or turn=-90 when the end of the barrel is at -X.")
    # The generated mesh is 1 m long along Y. Scale it to the real length.
    ys = [v.co.y for v in obj.data.vertices]
    raw_len = max(ys) - min(ys)
    obj.data.transform(Matrix.Scale(length_m / raw_len, 4))
    before = tri_count(obj)
    if before > TARGET_TRIS:
        mod = obj.modifiers.new("decimate", "DECIMATE")
        mod.ratio = TARGET_TRIS / before
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
    mat = obj.data.materials[0]
    node = next(n for n in mat.node_tree.nodes if n.type == "TEX_IMAGE")
    with open(texture_dump, "wb") as f:
        f.write(node.image.packed_file.data)
    ys = [v.co.y for v in obj.data.vertices]
    zs = [v.co.z for v in obj.data.vertices]
    xs = [v.co.x for v in obj.data.vertices]
    return {"tris_before": before, "tris": tri_count(obj),
            "size": [round(max(a) - min(a), 3) for a in (xs, ys, zs)],
            "texture": list(node.image.size), "dump": texture_dump}


def turn_part(min_width_x, degrees_z, scale, new_center):
    """Turn one separate part of the mesh about Z (after load, before finish).

    The part is the connected piece (after a merge of the UV-seam duplicates)
    that is wider than `min_width_x` in x. `scale` is (x, y, z) after the turn.
    Use: tripo-p2 turned the drum of a submachine gun to face forward, twice.
    The fix: turn_part(0.15, 90, (1.0, 0.8, 0.8), (0.0, 0.066, 0.006)).
    The +Y face of the drum (the detailed face) goes to -X, the side the player sees.
    """
    import bmesh
    obj = mesh_obj()
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0003)
    bm.verts.ensure_lookup_table()
    seen, part = set(), None
    for v in bm.verts:
        if v.index in seen:
            continue
        stack, comp = [v], []
        seen.add(v.index)
        while stack:
            a = stack.pop()
            comp.append(a)
            for e in a.link_edges:
                b = e.other_vert(a)
                if b.index not in seen:
                    seen.add(b.index)
                    stack.append(b)
        xs = [c.co.x for c in comp]
        if max(xs) - min(xs) > min_width_x:
            if part is not None:
                raise RuntimeError("more than one part is wider than min_width_x")
            part = comp
    if part is None:
        raise RuntimeError("no part is wider than min_width_x")
    lo = [min(v.co[i] for v in part) for i in range(3)]
    hi = [max(v.co[i] for v in part) for i in range(3)]
    centre = Vector([(lo[i] + hi[i]) / 2 for i in range(3)])
    m = (Matrix.Translation(Vector(new_center)) @ Matrix.Diagonal((*scale, 1.0))
         @ Matrix.Rotation(math.radians(degrees_z), 4, "Z") @ Matrix.Translation(-centre))
    for v in part:
        v.co = m @ v.co
    count = len(part)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return {"part_verts": count, "old_centre": [round(c, 3) for c in centre]}


def side_view(name, png, px_per_m=2500):
    """Orthographic render of the right side (+X). Returns the pixel mapping."""
    obj = mesh_obj()
    vs = [obj.matrix_world @ v.co for v in obj.data.vertices]
    y0, y1 = min(v.y for v in vs), max(v.y for v in vs)
    z0, z1 = min(v.z for v in vs), max(v.z for v in vs)
    span = max(y1 - y0, z1 - z0) * 1.1
    sc = bpy.context.scene
    cam = bpy.data.objects.get("side_cam")
    if cam is None:
        cam = bpy.data.objects.new("side_cam", bpy.data.cameras.new("side_cam"))
        sc.collection.objects.link(cam)
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = span
    cy, cz = (y0 + y1) / 2, (z0 + z1) / 2
    cam.location = (2.0, cy, cz)
    cam.rotation_euler = (1.5708, 0, 1.5708)
    sc.camera = cam
    sc.render.engine = "BLENDER_WORKBENCH"
    sc.display.shading.light = "FLAT"
    sc.display.shading.color_type = "TEXTURE"
    if sc.world is None:
        sc.world = bpy.data.worlds.new("side_world")
    sc.world.color = (0.5, 0.5, 0.5)
    sc.display.shading.background_type = "WORLD"
    res = int(span * px_per_m)
    sc.render.resolution_x = sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.filepath = png
    bpy.ops.render.render(write_still=True)
    # pixel (px, py) -> y = cy + (px - res/2) / k, z = cz - (py - res/2) / k
    mapping = {"res": res, "k": res / span, "cy": cy, "cz": cz}
    with open(os.path.splitext(png)[0] + ".json", "w") as f:
        json.dump(mapping, f)
    return mapping


def finish(name, game_texture, grip, grip_l, muzzle, centre_x=None):
    """grip, muzzle: (y, z) on the centre plane (x = 0), in the loaded mesh space.
    centre_x: x of the barrel axis in the loaded mesh space. Give it when a part sticks out on one side
    (a crank, a lock), because the middle of the mesh is then not the barrel. Default: the middle of the mesh.
    grip_l: (x, y, z) of the left wrist relative to the grip (socket space)."""
    obj = mesh_obj()
    # Centre the mesh in x, then put the right-hand grip at the origin.
    xs = [v.co.x for v in obj.data.vertices]
    cx = (min(xs) + max(xs)) / 2 if centre_x is None else centre_x
    obj.data.transform(Matrix.Translation(Vector((-cx, -grip[0], -grip[1]))))
    obj.name = name + "_mesh"
    obj.data.name = name + "_mesh"
    mat = obj.data.materials[0]
    mat.name = name
    node = next(n for n in mat.node_tree.nodes if n.type == "TEX_IMAGE")
    old = node.image
    img = bpy.data.images.load(game_texture, check_existing=True)
    img.name = name
    node.image = img
    if old and old != img:
        bpy.data.images.remove(old)
    col = bpy.data.collections.get(name) or bpy.data.collections.new(name)
    if col.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(col)
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)
    points = {"grip_l": tuple(grip_l), "muzzle": (0.0, muzzle[0] - grip[0], muzzle[1] - grip[1])}
    for label, loc in points.items():
        e = bpy.data.objects.get(label) or bpy.data.objects.new(label, None)
        e.empty_display_type = "PLAIN_AXES"
        e.empty_display_size = 0.02
        e.location = loc
        for c in list(e.users_collection):
            c.objects.unlink(e)
        col.objects.link(e)
    path = os.path.join(PROJECT, "art", "blender", "weapons", f"{name}.blend")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=path, relative_remap=True)
    img.filepath = bpy.path.relpath(game_texture)
    bpy.ops.wm.save_mainfile()
    return {"blend": path, "tris": tri_count(obj), "image": [img.name, list(img.size)],
            "grip_l": [round(v, 3) for v in bpy.data.objects["grip_l"].location],
            "muzzle": [round(v, 3) for v in bpy.data.objects["muzzle"].location]}


def _parts(bm):
    """Connected parts of a bmesh, as lists of vertices."""
    seen, parts = set(), []
    for start in bm.verts:
        if start.index in seen:
            continue
        stack, part = [start], []
        while stack:
            v = stack.pop()
            if v.index in seen:
                continue
            seen.add(v.index)
            part.append(v)
            stack.extend(e.other_vert(v) for e in v.link_edges if e.other_vert(v).index not in seen)
        parts.append(part)
    return parts


def remove_part(name, box_min, box_max, merge_m=0.0005):
    """Deletes each connected part that lies fully inside the box (finished weapon space, metres).
    For a stray part of a generated mesh, for example a plate across the magazine."""
    import bmesh
    obj = bpy.data.objects[f"{name}_mesh"]
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=merge_m)
    bm.verts.ensure_lookup_table()
    lo, hi = Vector(box_min), Vector(box_max)
    doomed = [p for p in _parts(bm) if all(lo.x <= v.co.x <= hi.x and lo.y <= v.co.y <= hi.y and lo.z <= v.co.z <= hi.z for v in p)]
    removed = sum(len(p) for p in doomed)
    bmesh.ops.delete(bm, geom=[v for p in doomed for v in p], context="VERTS")
    bm.to_mesh(obj.data)
    bm.free()
    return {"parts_removed": len(doomed), "verts_removed": removed, "tris": tri_count(obj)}


def close_holes(name, merge_m=0.001, stretch_limit=4.0, all_normals=False):
    """Merges vertices closer than merge_m, fills every open hole, gives the new faces UVs and
    keeps the triangle budget. Saves the file.

    A new face takes, at each corner, the UV of that vertex in an old face. When the UV area of a
    new face is more than stretch_limit times larger than the texel density of the mesh predicts,
    the face spans two UV islands: its corners then all get one UV, so it shows one plain color."""
    import bmesh
    obj = bpy.data.objects[f"{name}_mesh"]
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    uv = bm.loops.layers.uv.active
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=merge_m)
    border = [e for e in bm.edges if e.is_boundary]
    old = set(bm.faces)
    bmesh.ops.holes_fill(bm, edges=border, sides=0)
    new = [f for f in bm.faces if f not in old]
    tri = bmesh.ops.triangulate(bm, faces=new, quad_method="BEAUTY", ngon_method="BEAUTY")
    new = tri["faces"]
    new_set = set(new)
    # all_normals: also turn old faces that point into the mesh. Off by default: on the High Society
    # the ray test failed on thin parts (grip panels) and flipped correct faces (6,905 red pixels).
    flipped = _face_out(bm, list(bm.faces) if all_normals else new)
    # Texel density of the old faces: UV area for each square metre.
    ratios = sorted(
        f.calc_area() and abs(_uv_area(f, uv)) / f.calc_area() for f in bm.faces if f not in new_set and f.calc_area() > 1e-9
    )
    density = ratios[len(ratios) // 2]
    plain = 0
    for f in new:
        for loop in f.loops:
            source = next((l for l in loop.vert.link_loops if l.face not in new_set), None)
            if source is not None:
                loop[uv].uv = source[uv].uv.copy()
        if f.calc_area() > 1e-9 and abs(_uv_area(f, uv)) > stretch_limit * density * f.calc_area():
            first = f.loops[0][uv].uv.copy()
            for loop in f.loops:
                loop[uv].uv = first
            plain += 1
    bm.to_mesh(obj.data)
    bm.free()
    filled = tri_count(obj)
    if filled > TARGET_TRIS:
        mod = obj.modifiers.new("decimate", "DECIMATE")
        mod.ratio = TARGET_TRIS / filled
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
    import bmesh as _b
    check = _b.new()
    check.from_mesh(obj.data)
    _b.ops.remove_doubles(check, verts=check.verts, dist=merge_m)
    left = sum(1 for e in check.edges if e.is_boundary)
    check.free()
    bpy.ops.wm.save_mainfile()
    return {"new_faces": len(new), "flipped": flipped, "plain_faces": plain, "tris_after_fill": filled, "tris": tri_count(obj), "open_edges_left": left}


def _uv_area(face, uv):
    pts = [l[uv].uv for l in face.loops]
    return 0.5 * sum(pts[i].x * pts[i - 1].y - pts[i - 1].x * pts[i].y for i in range(len(pts)))


def _face_out(bm, faces):
    """Turns each face so that its normal points out of the mesh. A ray from the face centre along
    the normal crosses the mesh an odd number of times when the normal points inside."""
    from mathutils.bvhtree import BVHTree
    bm.normal_update()
    tree = BVHTree.FromBMesh(bm)
    flipped = 0
    for f in faces:
        n = f.normal
        if n.length < 0.5:
            continue
        inside = 0
        # Three slightly different rays. The majority decides, so a ray along an edge does not decide alone.
        for tilt in ((0, 0, 0), (0.07, 0.03, 0), (-0.03, 0, 0.07)):
            direction = (n + Vector(tilt)).normalized()
            origin = f.calc_center_median() + direction * 1e-5
            hits = 0
            for _ in range(64):
                location, _normal, _index, _dist = tree.ray_cast(origin, direction)
                if location is None:
                    break
                hits += 1
                origin = location + direction * 1e-5
            inside += hits % 2
        if inside >= 2:
            f.normal_flip()
            flipped += 1
    return flipped


def turn_box_part(name, box_min, box_max, degrees_z, scale=1.0, merge_m=0.0005):
    """Turns each connected part fully inside the box (finished weapon space) about the Z axis
    through its own centre and scales it about that centre. For a disc that faces the wrong way,
    for example a drum magazine. List the parts first: on 2026-12-16 a box around the drum also
    held the pistol grip, and the grip turned. Saves the file."""
    import bmesh
    from math import radians
    obj = bpy.data.objects[f"{name}_mesh"]
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=merge_m)
    lo, hi = Vector(box_min), Vector(box_max)
    turned = []
    for part in _parts(bm):
        if not all(lo.x <= v.co.x <= hi.x and lo.y <= v.co.y <= hi.y and lo.z <= v.co.z <= hi.z for v in part):
            continue
        mins = Vector((min(v.co[i] for v in part) for i in range(3)))
        maxs = Vector((max(v.co[i] for v in part) for i in range(3)))
        centre = (mins + maxs) / 2
        turn = Matrix.Rotation(radians(degrees_z), 4, "Z")
        m = Matrix.Translation(centre) @ Matrix.Scale(scale, 4) @ turn @ Matrix.Translation(-centre)
        bmesh.ops.transform(bm, matrix=m, verts=part)
        turned.append(len(part))
    bm.normal_update()
    bm.to_mesh(obj.data)
    bm.free()
    bpy.ops.wm.save_mainfile()
    return {"parts_turned": turned, "tris": tri_count(obj)}


def split_load(name, box_min, box_max, merge_m=0.0005):
    """Makes the loaded part (the harpoon, the rocket tip) an own object "load": all faces with each vertex in the box
    (finished weapon space, metres). Closes the cut on the gun and on the part with the darkest color of the texture.
    The game hides "load" after the shot and shows it as the thing that flies. Run it last. Saves the file."""
    import bmesh
    obj = bpy.data.objects[f"{name}_mesh"]
    if bpy.data.objects.get("load"):
        raise RuntimeError("the load is split already")
    lo, hi = Vector(box_min), Vector(box_max)
    node = next(n for n in obj.data.materials[0].node_tree.nodes if n.type == "TEX_IMAGE")
    w, h = node.image.size
    px = node.image.pixels[:]
    dark = min(range(0, w * h, 7), key=lambda i: sum(px[4 * i:4 * i + 3]))
    dark_uv = ((dark % w + 0.5) / w, (dark // w + 0.5) / h)
    part = obj.copy()
    part.data = obj.data.copy()
    part.name = part.data.name = "load"
    for c in obj.users_collection:
        c.objects.link(part)
    counts = {}
    for o, keep_inside in ((obj, False), (part, True)):
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=merge_m)
        uv = bm.loops.layers.uv.active
        open_before = {e for e in bm.edges if e.is_boundary}
        inside = [f for f in bm.faces if all(all(lo[i] <= v.co[i] <= hi[i] for i in range(3)) for v in f.verts)]
        keep = set(inside)
        gone = [f for f in bm.faces if (f in keep) != keep_inside]
        cut = [e for e in bm.edges if e not in open_before and len({f in keep for f in e.link_faces}) == 2]
        bmesh.ops.delete(bm, geom=gone, context="FACES")
        cut = [e for e in cut if e.is_valid and e.is_boundary]
        filled = bmesh.ops.holes_fill(bm, edges=cut, sides=0)["faces"] if cut else []
        filled = bmesh.ops.triangulate(bm, faces=filled)["faces"] if filled else []
        _face_out(bm, filled)
        for f in filled:
            for loop in f.loops:
                loop[uv].uv = dark_uv
        bm.to_mesh(o.data)
        bm.free()
        counts[o.name] = [tri_count(o), len(filled)]
    bpy.ops.wm.save_mainfile()
    return counts
