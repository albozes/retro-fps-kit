"""Build a level blockout in the open Blender file from a layout file.

The layout tool (tools/levels/layout.py) gives the kit pieces and the markers.
This script places them with level_kit.place(), so the blockout has exactly
the pieces and the collision of the plan. Format: skills/make-level/layout.md.

Through the Blender MCP:

    # call 1: an empty file (or open art/blender/levels/<id>.blend for a rebuild)
    bpy.ops.wm.read_homefile(use_empty=True)
    # call 2: build, then save
    import runpy
    ns = runpy.run_path("<repo>/tools/blender/build_layout.py")
    result = ns["build"]("<repo>/docs/levels/<id>.layout")
    bpy.ops.wm.save_as_mainfile(filepath="<repo>/art/blender/levels/<id>.blend")

Each built object has the custom property `layout` (the level id). A rebuild
removes those objects first and places the layout again. Objects of the art
pass (LIGHT_, FX_, plants, extra landmarks) have no `layout` property and stay.

Objects:
  - kit piece instances (theme per area in the custom property `theme`)
  - SPAWN_PLAYER_<n>, SPAWN_ENEMY_<n> (properties `character`, optional `patrol` and `action`) empties: they look along local +y
  - ZONE_TARGET_<n> box meshes
  - landmark assets linked from art/blender/props/<asset>.blend or art/blender/plants/<asset>.blend
  - block_<name>: a plain box with a flat color (a placeholder object), with a COL_block_<name> box unless nocollide
  - CONCEAL_<n>: a tall-plant box (not drawn), and plants_conceal_<n>: plain green crossed cards in the same volume
  - CAM_eye: the game camera at the first player spawn (not exported)
"""
import json
import math
import os
import runpy

import bpy

ENGINE, PROJECT, GAME = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))["PLACES"]
DATA = os.path.join(GAME, "data")
MOVEMENT = os.path.join(DATA, "movement.json")
LOOK = os.path.join(DATA, "view", "look.json")


def _layout():
    import importlib.util
    spec = importlib.util.spec_from_file_location("kit_layout", os.path.join(ENGINE, "tools", "levels", "layout.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _clear(level_id):
    removed = 0
    for o in list(bpy.data.objects):
        if o.get("layout") == level_id:
            data = o.data
            bpy.data.objects.remove(o)
            if data is not None and data.users == 0 and isinstance(data, bpy.types.Mesh):
                bpy.data.meshes.remove(data)
            removed += 1
    return removed


def _link_asset(name):
    paths = [os.path.join(PROJECT, "art", "blender", folder, f"{name}.blend") for folder in ("props", "plants")]
    path = next((p for p in paths if os.path.exists(p)), None)
    if path is None:
        raise FileNotFoundError(f"landmark asset {name}: no file art/blender/props/{name}.blend or art/blender/plants/{name}.blend")
    coll = bpy.data.collections.get(name)
    if coll is None or coll.library is None:
        with bpy.data.libraries.load(path, link=True, relative=True) as (src, dst):
            if name not in src.collections:
                raise ValueError(f"{os.path.relpath(path, PROJECT)} has no collection '{name}'")
            dst.collections = [name]
        coll = next(c for c in bpy.data.collections if c.name == name and c.library is not None)
    return coll


def _box(name, lo, hi):
    me = bpy.data.meshes.new(name)
    xs, ys, zs = (lo[0], hi[0]), (lo[1], hi[1]), (lo[2], hi[2])
    verts = [(x, y, z) for z in zs for y in ys for x in xs]
    faces = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    me.from_pydata(verts, [], faces)
    me.update()
    return bpy.data.objects.new(name, me)


def _flat_material(hex_color, prefix="block"):
    """A plain flat-colored material (a placeholder): no texture, no detail."""
    name = f"{prefix}_{hex_color.lstrip('#').lower()}"
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        rgb = [int(hex_color[i:i + 2], 16) / 255.0 for i in (1, 3, 5)]
        lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
        bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        bsdf.inputs["Base Color"].default_value = (*lin, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.9
        mat.diffuse_color = (*lin, 1.0)
    return mat


def _col_box(name, lo, hi):
    o = _box(name, lo, hi)
    o.display_type = "WIRE"
    o.hide_render = True
    o["kind"] = "wall"
    return o


# Placeholder tall plants: thin blades with gaps around a free core, where a player crouches.
BLADE_WIDTH = (0.05, 0.08)       # m
BLADE_HEIGHT = (0.6, 1.0)        # share of the box height (1.35 m)
BLADE_DENSITY = 230              # blades per m2 outside the core
CORE_RADIUS = 0.4                # m: a free core of 0.8 m


def _plant_cards(name, lo, hi, seed):
    """Plain green placeholder plants that fill a tall-plant box: many thin vertical blades of
    different heights, with gaps, around a free core at the box center. A crouched player in the
    core looks out between the blades. Seen from outside, the blades cover a crouched player."""
    import random
    rng = random.Random(f"{seed}:{name}")
    cx, cy = (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2
    sx, sy, sz = hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]
    core = min(CORE_RADIUS, 0.5 * min(sx, sy) - 0.15)
    n = int(BLADE_DENSITY * sx * sy)
    verts, faces = [], []
    for _ in range(n):
        x, y = lo[0] + rng.random() * sx, lo[1] + rng.random() * sy
        if (x - cx) ** 2 + (y - cy) ** 2 < core ** 2:
            continue
        w = rng.uniform(*BLADE_WIDTH) / 2
        h = sz * rng.uniform(*BLADE_HEIGHT)
        a = rng.uniform(0, math.pi)
        dx, dy = math.cos(a) * w, math.sin(a) * w
        lean = (rng.uniform(-0.08, 0.08), rng.uniform(-0.08, 0.08))
        k = len(verts)
        verts += [(x - dx, y - dy, lo[2]), (x + dx, y + dy, lo[2]),
                  (x + lean[0], y + lean[1], lo[2] + h)]
        faces.append((k, k + 1, k + 2))
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    o = bpy.data.objects.new(name, me)
    mat = _flat_material("#4f7a3a", "plants")
    mat.use_backface_culling = False
    me.materials.append(mat)
    return o


def _water_surface(name, lo, hi, z, step=0.75):
    """A flat water_still grid over the box lo..hi at height z."""
    import bmesh
    # The game draws a material by its name: the Blender color is only a preview.
    mat = bpy.data.materials.get("water_still")
    if mat is None:
        mat = bpy.data.materials.new("water_still")
        mat.diffuse_color = (0.06, 0.3, 0.33, 0.8)
        mat.surface_render_method = "BLENDED"
    nx = max(1, math.ceil((hi[0] - lo[0]) / step - 1e-6))
    ny = max(1, math.ceil((hi[1] - lo[1]) / step - 1e-6))
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    grid = [[bm.verts.new((lo[0] + (hi[0] - lo[0]) * i / nx, lo[1] + (hi[1] - lo[1]) * j / ny, z))
             for i in range(nx + 1)] for j in range(ny + 1)]
    for j in range(ny):
        for i in range(nx):
            f = bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
            for loop in f.loops:
                loop[uv].uv = (loop.vert.co.x / 3.0, loop.vert.co.y / 3.0)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    return bpy.data.objects.new(name, me)


def build(layout_path, save_plan_to=None):
    """Place the layout in the open file. Returns counts."""
    L = _layout()
    with open(layout_path, encoding="utf-8") as f:
        lay = L.parse(f.read())
    if lay["bends"]:
        raise NotImplementedError(f"{lay['level']} has 'bend' lines. This builder places straight pieces only: bend the meshes with tools/levels/bend.py first")
    kit_table = L.load_kit(lay["kit"])
    plan = L.Planner(lay, kit_table).plan()
    level_kit = runpy.run_path(os.path.join(ENGINE, "tools", "blender", "level_kit.py"))
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    removed = _clear(plan["level"])
    if plan["theme"]:
        scene["theme"] = plan["theme"]
    areas = {a["letter"]: a for a in plan["areas"]}
    kit = level_kit["link_kit"](plan["kit"])
    target = scene.collection
    placed = 0
    for p in plan["placements"]:
        theme = areas[p["area"]]["theme"] if p["area"] else None
        o = level_kit["place"](kit, p["piece"], p["x"], p["y"], p["z"], p["rot"], collection=target, theme=theme)
        o["layout"] = plan["level"]
        placed += 1
    markers = 0
    for m in plan["markers"]:
        o = None
        if m["type"] in ("spawn", "enemy", "weapon", "crate", "tripod"):
            o = bpy.data.objects.new(m["object"], None)
            o.empty_display_type = "ARROWS"
            o.empty_display_size = 1.0
            o.location = m["world"]
            # The empty looks along its local +y. write_collision() uses the z turn as the sim yaw.
            o.rotation_euler = (0, 0, math.radians(m["facing"]))
            if m["type"] == "weapon":
                o["weapon"] = m["weapon"]
            if m["type"] == "enemy":
                o["character"] = m["character"]
                for key in ("patrol", "action", "style"):
                    if m.get(key):
                        o[key] = m[key]
            if m.get("team"):
                o["team"] = m["team"]
        elif m["type"] == "target":
            o = _box(m["object"], m["world"]["min"], m["world"]["max"])
            o.display_type = "WIRE"
        elif m["type"] == "landmark":
            o = bpy.data.objects.new(f"{m['asset']}_{markers:03d}", None)
            o.instance_type = "COLLECTION"
            o.instance_collection = _link_asset(m["asset"])
            o.location = m["world"]
            # An asset faces -y (south) at turn 0: a relief stands on its wall plane y = 0.
            # The layout facing is the direction the asset looks, so south is turn 0.
            o.rotation_euler = (math.radians(m.get("tilt", 0.0)), 0, math.radians(m["facing"] - 180.0))
            o.rotation_mode = "ZXY"   # the tilt turns the asset about its own x axis, then the facing turns it
        elif m["type"] == "block":
            lo, hi = m["world"]["min"], m["world"]["max"]
            o = _box(m["object"], lo, hi)
            if m.get("invisible"):
                # Only the collision box: a real asset (for example a scaffold) shows the shape.
                bpy.data.objects.remove(o)
                o = None
            import bmesh
            bm = bmesh.new()
            if o is not None:
                bm.from_mesh(o.data)
                bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
                bm.to_mesh(o.data)
                o.data.materials.append(_flat_material(m["color"]))
            bm.free()
            if m["collide"]:
                col = _col_box("COL_" + m["object"], lo, hi)
                col["layout"] = plan["level"]
                target.objects.link(col)
        elif m["type"] == "pool":
            # WATER_<n>: the zone of the sim (not drawn). water_pool_<n>: the still water surface,
            # with a vertex every 0.75 m (the baked contact tint gives the rim near walls).
            lo, hi = m["world"]["min"], m["world"]["max"]
            o = _box(m["object"], lo, hi)
            o.display_type = "WIRE"
            o.hide_render = True
            surf = _water_surface(m["object"].replace("WATER_", "water_pool_"), lo, hi, m["surface"])
            surf["layout"] = plan["level"]
            target.objects.link(surf)
        elif m["type"] == "conceal":
            lo, hi = m["world"]["min"], m["world"]["max"]
            o = _box(m["object"], lo, hi)
            o.display_type = "WIRE"
            o.hide_render = True
            if m.get("cards", True):
                cards = _plant_cards(m["object"].replace("CONCEAL_", "plants_conceal_"), lo, hi, plan["seed"])
                cards["layout"] = plan["level"]
                target.objects.link(cards)
        if o is not None:
            o["layout"] = plan["level"]
            target.objects.link(o)
            markers += 1
    _camera(scene, plan)
    if save_plan_to:
        with open(save_plan_to, "w", encoding="utf-8") as f:
            json.dump(plan, f, indent=1)
    return {"level": plan["level"], "removed": removed, "pieces": placed, "markers": markers}


def _camera(scene, plan):
    with open(MOVEMENT, encoding="utf-8") as f:
        eye = json.load(f)["eyeHeight"]
    with open(LOOK, encoding="utf-8") as f:
        fov = json.load(f)["verticalFieldOfView"]
    spawn = next(m for m in plan["markers"] if m["type"] == "spawn")
    cam = bpy.data.objects.get("CAM_eye")
    if cam is None:
        cam = bpy.data.objects.new("CAM_eye", bpy.data.cameras.new("CAM_eye"))
        scene.collection.objects.link(cam)
    cam.data.sensor_fit = "VERTICAL"
    cam.data.angle = math.radians(fov)
    cam.location = (spawn["world"][0], spawn["world"][1], spawn["world"][2] + eye)
    # A camera looks along local -z. Pitch it level, then turn it to the facing.
    cam.rotation_euler = (math.radians(90), 0, math.radians(spawn["facing"]))
    scene.camera = cam
