"""Build a low-poly relief mesh (a statue on a wall) from a front image and a depth map.

Through the Blender MCP:

    import runpy
    ns = runpy.run_path("<repo>/tools/blender/relief_from_depth.py")
    result = ns["build"]("statue_head_b",
        front="art/textures/props/statue-head-b/statue-head-b_512.png",
        depth="art/textures/props/statue-head-b/statue-head-b_depth_raw_2k.png",
        side="art/textures/environment/<wall>/<wall>_512.png")

Method:
1. The front image: straight-on, orthographic, flat light, plain #808080 background.
2. The depth map of that image (Magnific images_depth_map): near is bright.
3. A grid of `grid` x `grid` points is pushed toward -y by the depth. Points
   darker than `cut` (the background) are cut away.
4. The open edge gets side walls back to the wall plane (y = 0). The side walls
   use a tiling stone texture, because the front image has no side view.
5. The front gets planar UVs from the front view. Decimate to `tris`.

Options:
- `front_steep`: a blurred copy of the front image for faces steeper than `steep`.
- `normal`: a normal map (tools/textures/normal.py fromdepth) on the front.
- `hole`: a mask (tools/textures/relief.py hole) of a walk-through opening.
  The opening gets side walls back to the wall plane, like the outline.
- `edge_smooth`: passes that relax the stair-steps of the open edges.
- `flare`: the side walls of the outline slope outward by this many meters
  where they meet the wall plane, so the statue grows out of the wall and
  does not stand on it at a right angle. Holes get no flare.
- `side_slot`: the side walls use this kit slot material. In a level the
  theme gives it the texture of the walls (level_kit.realize_and_theme), so
  the flare continues the wall stone.
- `halo`: a contact decal (tools/textures/relief.py halo) on the wall plane
  behind the relief. It joins the statue to the wall it stands against.

Axes: the relief faces -y. The wall plane is y = 0. The origin is at the bottom
center on the wall plane. `size` is the width and height of the image frame, m.
"""
import os
import runpy

import bmesh
import bpy
import numpy as np

ENGINE, PROJECT, GAME = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))["PLACES"]


def _load(rel):
    path = os.path.join(PROJECT, rel)
    img = bpy.data.images.load(path, check_existing=True)
    if bpy.data.filepath:
        img.filepath = bpy.path.relpath(path)
    return img


def _grid(depth_img, n, cut):
    w, h = depth_img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    depth_img.pixels.foreach_get(px)
    a = px.reshape(h, w, 4)[::-1, :, 0] * 255.0  # rows top to bottom, 0..255
    # Block means: a soft downsample that removes the noise of single pixels
    ys = np.linspace(0, h, n + 1).astype(int)
    xs = np.linspace(0, w, n + 1).astype(int)
    g = np.zeros((n, n))
    for j in range(n):
        for i in range(n):
            block = a[ys[j]:ys[j + 1], xs[i]:xs[i + 1]]
            head = block[block > cut]
            # Mean of the head pixels only: background pixels in a block on the
            # outline would pull the edge back and make it steep.
            if head.size * 2 > block.size:
                g[j, i] = head.mean()
    return g


def _project(co, n, tile=3.0):
    """Planar UVs from the main axis of the normal (meters / tile)."""
    ax = max(range(3), key=lambda i: abs(n[i]))
    if ax == 0:
        return (co.y / tile, co.z / tile)
    if ax == 1:
        return (co.x / tile, co.z / tile)
    return (co.x / tile, co.y / tile)


def _material(name, img, extension="REPEAT"):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 1.0
    t = nt.nodes.new("ShaderNodeTexImage")
    t.image = img
    t.extension = extension
    nt.links.new(t.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return m


def build(name, front, depth, side, size=5.0, relief=1.5, base=0.2, cut=60.0,
          low=85.0, high=255.0, grid=160, tris=2500, steep=70.0, front_steep=None,
          smooth=1, hole=None, normal=None, edge_smooth=4, halo=None, flare=0.3,
          side_slot="slot_wall", side_normal=None, collection=None):
    g = _grid(_load(depth), grid, cut)
    if hole:
        # Walk-through opening: cells that are mostly hole become background
        hg = _grid(_load(hole), grid, 127)
        g = np.where(hg > 127, 0.0, g)
    for _ in range(smooth):
        # 3 x 3 mean inside the head only: removes small false ridges
        inside0 = g > cut
        pad = np.pad(np.where(inside0, g, 0), 1)
        cnt = np.pad(inside0.astype(float), 1)
        acc = sum(pad[1 + dy:1 + dy + g.shape[0], 1 + dx:1 + dx + g.shape[1]]
                  for dy in (-1, 0, 1) for dx in (-1, 0, 1))
        num = sum(cnt[1 + dy:1 + dy + g.shape[0], 1 + dx:1 + dx + g.shape[1]]
                  for dy in (-1, 0, 1) for dx in (-1, 0, 1))
        g = np.where(inside0, acc / np.maximum(num, 1), 0)
    n = grid
    inside = g > cut
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    verts = {}

    def vert(i, j):
        if (i, j) not in verts:
            t = float(np.clip((g[j, i] - low) / (high - low), 0, 1))
            verts[(i, j)] = bm.verts.new(((i / (n - 1) - 0.5) * size, -(base + t * relief),
                                          (1 - j / (n - 1)) * size))
        return verts[(i, j)]

    for j in range(n - 1):
        for i in range(n - 1):
            if inside[j, i] and inside[j, i + 1] and inside[j + 1, i] and inside[j + 1, i + 1]:
                q = [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)]
                f = bm.faces.new([vert(*p) for p in q])
                f.material_index = 0
                for loop, p in zip(f.loops, q):
                    loop[uv].uv = (p[0] / (n - 1), 1 - p[1] / (n - 1))

    # Relax the open edges (the outline and the hole) along themselves: the
    # grid makes them stair-steps, which show most on a walk-through hole.
    for _ in range(edge_smooth):
        nb = {}
        for e in bm.edges:
            if len(e.link_faces) == 1:
                a, b = e.verts
                nb.setdefault(a, []).append(b)
                nb.setdefault(b, []).append(a)
        new = {}
        for v, ns in nb.items():
            if len(ns) == 2:  # not at a pinch point
                mx = sum(o.co.x for o in ns) / 2
                mz = sum(o.co.z for o in ns) / 2
                new[v] = (0.5 * v.co.x + 0.5 * mx, 0.5 * v.co.z + 0.5 * mz)
        for v, (x, z) in new.items():
            v.co.x, v.co.z = x, z
    # Planar front UVs from the final positions
    for f in bm.faces:
        for loop in f.loops:
            loop[uv].uv = (loop.vert.co.x / size + 0.5, loop.vert.co.z / size)

    # The origin goes to the lowest point of the front. The flare below it
    # goes into the ground.
    lowest = min(v.co.z for v in bm.verts)
    # Side walls from the open edge back to the wall plane
    edges = [e for e in bm.edges if len(e.link_faces) == 1]
    # Outward direction of the outline at each open-edge vertex (in x, z)
    bm.normal_update()
    out = {}
    for e in edges:
        f0 = e.link_faces[0]
        loop = [lp for lp in f0.loops if lp.edge == e][0]
        d = loop.link_loop_next.vert.co - loop.vert.co
        n = d.cross(f0.normal)
        n.y = 0.0
        mid = (e.verts[0].co + e.verts[1].co) / 2
        if n.dot(mid - f0.calc_center_median()) < 0:  # point away from the face
            n = -n
        if n.length > 1e-9:
            n.normalize()
            for v in e.verts:
                out[v] = out.get(v, n * 0) + n
    # The outer outline is the loop with the vertex at the lowest x; holes get no flare
    nbr = {}
    for e in edges:
        a, b = e.verts
        nbr.setdefault(a, []).append(b)
        nbr.setdefault(b, []).append(a)
    start = min(nbr, key=lambda v: v.co.x)
    outer, stack = {start}, [start]
    while stack:
        for w in nbr[stack.pop()]:
            if w not in outer:
                outer.add(w)
                stack.append(w)
    # Smooth the directions along the outline: at inner corners (notches)
    # raw directions cross and make spikes.
    for _ in range(6):
        out = {v: (o + sum((out[w] for w in nbr[v] if w in out), o * 0)).normalized()
               if o.length > 1e-9 else o for v, o in out.items()}
    back = {}
    for e in edges:
        loop = [lp for lp in e.link_faces[0].loops if lp.edge == e][0]
        a, b = loop.vert, loop.link_loop_next.vert
        for v in (a, b):
            if v not in back:
                o = out.get(v)
                k = flare if (v in outer and o is not None and o.length > 1e-9) else 0.0
                o = o.normalized() if k else o
                back[v] = bm.verts.new((v.co.x + (o.x * k if k else 0.0), 0.0,
                                        v.co.z + (o.z * k if k else 0.0)))
        f = bm.faces.new([b, a, back[a], back[b]])
        f.material_index = 1

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bmesh.ops.translate(bm, vec=(0, 0, -lowest), verts=bm.verts)

    old = bpy.data.objects.get(name)
    if old is not None:
        bpy.data.objects.remove(old)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(_material("M_" + name, _load(front), extension="EXTEND"))
    me.materials.append(_material(side_slot, _load(side)))
    if front_steep:
        me.materials.append(_material("M_" + name + "_steep", _load(front_steep), extension="EXTEND"))
    if normal:
        import runpy
        lk = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "level_kit.py"))
        lk["add_normal_map"](me.materials[0], normal)
        if front_steep:
            lk["add_normal_map"](me.materials[2], normal)
    if side_normal:
        import runpy
        lk = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "level_kit.py"))
        lk["add_normal_map"](me.materials[1], side_normal)
    ob = bpy.data.objects.new(name, me)
    col = collection or bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(col)
    col.objects.link(ob)
    hi = sum(len(p.vertices) - 2 for p in me.polygons)
    mod = ob.modifiers.new("decimate", "DECIMATE")
    mod.ratio = min(1.0, tris / hi)
    mod.use_collapse_triangulate = True
    bpy.context.view_layer.objects.active = ob
    for o in bpy.context.view_layer.objects:
        o.select_set(o == ob)
    bpy.ops.object.modifier_apply(modifier=mod.name)
    # Faces that turn away from the front more than `steep` degrees: the front
    # image has too few pixels for them. With `front_steep` (a blurred copy of
    # the front image) they keep their UVs and get the blurred colors, so a
    # stretch reads as soft shading. Without it they get the tiling stone.
    import math
    limit = math.cos(math.radians(steep))
    bm = bmesh.new()
    bm.from_mesh(me)
    uvl = bm.loops.layers.uv.active
    moved = 0
    for f in bm.faces:
        if f.material_index == 0 and -f.normal.y < limit:
            f.material_index = 2 if front_steep else 1
            moved += 1
        if f.material_index == 1:
            for lp in f.loops:
                lp[uvl].uv = _project(lp.vert.co, f.normal)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = False
    if halo:
        import runpy
        lk = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "level_kit.py"))
        hname = name + "_halo"
        old = bpy.data.objects.get(hname)
        if old is not None:
            bpy.data.objects.remove(old)
        y, z0 = -0.012, -lowest
        hb = bmesh.new()
        huv = hb.loops.layers.uv.new("UVMap")
        f = hb.faces.new([hb.verts.new(p) for p in ((-size / 2, y, z0), (size / 2, y, z0),
                                                     (size / 2, y, z0 + size), (-size / 2, y, z0 + size))])
        for loop, t in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
            loop[huv].uv = t
        hme = bpy.data.meshes.new(hname)
        hb.to_mesh(hme)
        hb.free()
        hme.materials.append(lk["decal_material"](halo))
        hob = bpy.data.objects.new(hname, hme)
        col.objects.link(hob)
    return {"steep_faces_to_stone": moved, "name": name, "triangles_before": hi,
            "triangles": sum(len(p.vertices) - 2 for p in me.polygons),
            "size": [round(x, 2) for x in ob.dimensions]}
