"""Build and export levels from kit pieces (the layout tools place the same pieces).

Through the Blender MCP:

    import runpy
    ns = runpy.run_path("<repo>/tools/blender/level_kit.py")
    kit = ns["link_kit"]("<kit>")                       # link the pieces
    ns["place"](kit, "wall", 0, 0, 0, rot=90)            # x, y, z in meters, rot in degrees
    ns["vary_instances"]("<kit>", seed=1)               # optional: worn variants in a level placed with place()
    ns["realize_and_theme"]()                            # instances -> real meshes with theme textures
    ns["dress"](seed=1)                                  # moss and dirt strips on free wall edges
    ns["ground"](seed=1)                                 # sand, earth, leaves, grass patches and tufts
    ns["bake_contact"]()                                 # contact shading into the vertex colors
    ns["vary_tint"](seed=1)                              # large soft color patches: no visible repeat
    ns["clean_names"]()                                  # no dots in names (the exporter refuses them)
    ns["write_collision"]("<level>", "<out.json>")    # boxes and spawns for sim

realize_and_theme() changes the open file. Use it on a copy, or revert the
file after a preview render (bpy.ops.wm.revert_mainfile()).

Coordinates: Blender is z-up. sim and three.js are y-up.
Blender (x, y, z) -> sim (x, z, -y). A spawn empty looks along its local +y,
so the sim yaw is the Blender z rotation (yaw 0 looks along sim -z).
"""
import json
import math
import os
import runpy
import random

import bmesh
import bpy
from mathutils import Color, Matrix, Vector

ENGINE, PROJECT, GAME = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))["PLACES"]
KIT_DIR = os.path.join(PROJECT, "art", "blender", "kits")
THEME_DIR = os.path.join(PROJECT, "art", "themes")
SLOT_PREFIX = "slot_"


def _layout():
    """tools/levels/layout.py: the layout tools share the variant choice with place_varied()."""
    import importlib.util
    path = os.path.join(ENGINE, "tools", "levels", "layout.py")
    spec = importlib.util.spec_from_file_location("kit_layout", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def link_kit(kit):
    """Link all kit_<kit>_* collections of art/blender/kits/<kit>_kit.blend."""
    path = os.path.join(KIT_DIR, f"{kit}_kit.blend")
    prefix = f"kit_{kit}_"
    with bpy.data.libraries.load(path, link=True, relative=True) as (src, dst):
        dst.collections = [n for n in src.collections if n.startswith(prefix)]
    return {c.name[len(prefix):]: c for c in bpy.data.collections if c.name.startswith(prefix)}


def variants(kit, piece):
    """The piece and its worn variants (<piece>_v1, <piece>_v2, ...)."""
    return [piece] + sorted(k for k in kit if k.startswith(piece + "_v") and k[len(piece) + 2:].isdigit())


def place_varied(kit, piece, x, y, z=0.0, rot=0, seed=1, worn=0.6, **kw):
    """place() with a worn variant for about `worn` of the calls. The choice
    depends only on the seed and the position, so a rebuild gives the same
    level."""
    pick = _layout().pick_variant(kit, piece, x, y, z, seed, worn)
    return place(kit, pick, x, y, z, rot, **kw)


def vary_instances(kit_name, seed=1, worn=0.5):
    """Swap placed kit instances for a worn variant (<piece>_vN), like
    place_varied(). For levels placed with place(). The choice depends only on
    the seed and the position. Run it before realize_and_theme().
    Returns the number of swaps for each piece."""
    kit = link_kit(kit_name)
    prefix = f"kit_{kit_name}_"
    by_coll = {c: k for k, c in kit.items()}
    swaps = {}
    layout = _layout()
    for o in bpy.context.scene.objects:
        piece = by_coll.get(o.instance_collection) if o.instance_type == "COLLECTION" else None
        if piece is None or "_v" in piece[-3:]:
            continue
        opts = variants(kit, piece)
        if len(opts) == 1:
            continue
        x, y, z = o.location
        pick = layout.pick_variant(kit, piece, x, y, z, seed, worn)
        if pick == piece:
            continue
        o.instance_collection = kit[pick]
        swaps[piece] = swaps.get(piece, 0) + 1
    return swaps


def place(kit, piece, x, y, z=0.0, rot=0, collection=None, name=None, theme=None):
    """Put one instance of a kit piece. rot: degrees around z, a multiple of 90
    for pieces with collision (the sim uses axis-aligned boxes)."""
    coll = kit[piece]
    has_col = any(o.name.startswith("COL_") for o in coll.objects)
    if has_col and rot % 90:
        raise ValueError(f"{piece}: turn pieces with collision only in steps of 90 degrees")
    target = collection or bpy.context.scene.collection
    n = name or f"{coll.name}_{len([o for o in target.objects if o.instance_collection == coll]):03d}"
    e = bpy.data.objects.new(n, None)
    e.instance_type = "COLLECTION"
    e.instance_collection = coll
    e.location = (x, y, z)
    e.rotation_euler = (0, 0, math.radians(rot))
    if theme:
        e["theme"] = theme
    target.objects.link(e)
    return e


def load_theme(name):
    with open(os.path.join(THEME_DIR, name + ".json"), encoding="utf-8") as f:
        data = json.load(f)
    if data.get("version") != 1:
        raise ValueError(f"theme {name}: unknown version {data.get('version')}")
    return data


def add_normal_map(mat, rel_path, strength=1.0):
    """Connect a tangent-space normal map (non-color) to the Principled BSDF.
    It uses the same UV input as the color texture. The glTF exporter writes
    it as normalTexture."""
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    color = next((n for n in nt.nodes if n.type == "TEX_IMAGE" and n.name != "NormalTex"), None)
    path = os.path.join(PROJECT, rel_path)
    img = bpy.data.images.load(path, check_existing=True)
    if bpy.data.filepath:
        img.filepath = bpy.path.relpath(path)
    img.colorspace_settings.name = "Non-Color"
    tex = nt.nodes.get("NormalTex") or nt.nodes.new("ShaderNodeTexImage")
    tex.name = "NormalTex"
    tex.image = img
    if color is not None:
        tex.extension = color.extension
        for link in color.inputs["Vector"].links:
            nt.links.new(link.from_socket, tex.inputs["Vector"])
    nm = nt.nodes.get("NormalMap") or nt.nodes.new("ShaderNodeNormalMap")
    nm.name = "NormalMap"
    nm.inputs["Strength"].default_value = strength
    nt.links.new(tex.outputs["Color"], nm.inputs["Color"])
    nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def slot_entry(theme, slot, variant=0):
    """The theme entry of a slot. variant 0 is the slot itself, variant k the
    k-th entry of its "variants" list (keys there replace the slot keys)."""
    entry = theme["slots"].get(slot)
    if entry is None:
        raise KeyError(f"theme {theme['name']} has no texture for {slot}")
    if variant:
        entry = {**entry, **entry["variants"][variant - 1]}
    return entry


def pick_variant(theme_name, slot, location, seed=1):
    """A texture variant for one kit instance, from the seed and the position,
    so a rebuild gives the same level. Each variant has the same chance."""
    entry = load_theme(theme_name)["slots"].get(slot) or {}
    n = 1 + len(entry.get("variants", []))
    if n == 1:
        return 0
    rng = random.Random(f"{seed}:{slot}:{location.x:.3f}:{location.y:.3f}:{location.z:.3f}")
    return rng.randrange(n)


def themed_material(slot_mat, theme_name, variant=0):
    """A local copy of a slot material with the theme texture and tint."""
    slot = slot_mat.name
    key = f"{slot}__{theme_name}" + (f"__v{variant}" if variant else "")
    m = bpy.data.materials.get(key)
    if m:
        return m
    theme = load_theme(theme_name)
    entry = slot_entry(theme, slot, variant)
    m = bpy.data.materials.new(key)
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 1.0
    tex = nt.nodes.new("ShaderNodeTexImage")
    path = os.path.join(PROJECT, entry["texture"])
    img = bpy.data.images.load(path, check_existing=True)
    if bpy.data.filepath:
        img.filepath = bpy.path.relpath(path)
    tex.image = img
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    tint = entry.get("tint", "#ffffff")
    if tint.lower() != "#ffffff":
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs["Factor"].default_value = 1.0
        r, g, b = (int(tint[i:i + 2], 16) / 255 for i in (1, 3, 5))
        lin = Color((r, g, b)).from_srgb_to_scene_linear()
        mix.inputs["B"].default_value = (lin.r, lin.g, lin.b, 1)
        nt.links.new(tex.outputs["Color"], mix.inputs["A"])
        nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    else:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if entry.get("normal"):
        add_normal_map(m, entry["normal"])
    return m


def _theme_of(obj, default):
    if "theme" in obj.keys():
        return obj["theme"]
    for c in obj.users_collection:
        if "theme" in c.keys():
            return c["theme"]
    return default


def realize_and_theme(default_theme=None, seed=1, apply_theme=True):
    """Make all kit instances real and put the theme materials on the slots.
    A slot with texture "variants" gets one variant per instance (pick_variant).
    Returns the counts. The level default theme is the scene property 'theme'.
    apply_theme=False is the blockout: the slots keep the kit preview colors."""
    scene = bpy.context.scene
    default = default_theme or scene.get("theme")
    if not default:
        raise ValueError("set the scene custom property 'theme' (the name of a file in art/themes)")
    # All collection instances: kit pieces and landmarks (statue heads, plants).
    # Only slot_ materials get a theme.
    insts = [o for o in scene.objects if o.instance_type == "COLLECTION" and o.instance_collection]
    made, slotted = 0, 0
    for inst in insts:
        theme = _theme_of(inst, default)
        where = inst.location.copy()
        bpy.ops.object.select_all(action="DESELECT")
        inst.select_set(True)
        bpy.context.view_layer.objects.active = inst
        before = set(scene.objects)
        bpy.ops.object.duplicates_make_real(use_base_parent=False, use_hierarchy=False)
        new = [o for o in scene.objects if o not in before]
        for o in new:
            made += 1
            o["theme"] = theme
            if o.type != "MESH":
                continue
            for slot in o.material_slots:
                if apply_theme and slot.material and slot.material.name.startswith(SLOT_PREFIX):
                    k = pick_variant(theme, slot.material.name, where, seed)
                    mat = themed_material(slot.material, theme, k)
                    slot.link = "OBJECT"
                    slot.material = mat
                    slotted += 1
        bpy.data.objects.remove(inst)
    baked = _bake_rotation(scene)
    return {"instances": len(insts), "objects": made, "slots_themed": slotted, "rotations_baked": baked}


def _bake_rotation(scene):
    """Put the rotation and scale of each mesh object into its mesh data.
    export_glb.py needs applied transforms. The location stays on the object.
    Objects with the same mesh and the same rotation share one local copy."""
    copies, n = {}, 0
    for o in scene.objects:
        if o.type != "MESH":
            continue
        m3 = o.matrix_world.to_3x3()
        if all(abs(m3[i][j] - (1.0 if i == j else 0.0)) < 1e-6 for i in range(3) for j in range(3)):
            continue
        key = (o.data.name, o.data.library, tuple(round(m3[i][j], 5) for i in range(3) for j in range(3)))
        me = copies.get(key)
        if me is None:
            me = o.data.copy()
            me.transform(m3.to_4x4())
            if m3.determinant() < 0:
                me.flip_normals()
            copies[key] = me
        loc = o.matrix_world.translation.copy()
        o.data = me
        o.matrix_world = Matrix.Translation(loc)
        n += 1
    return n


def _to_sim(v):
    # "+ 0.0" turns -0.0 into 0.0: the glTF reader gives 0, and the stale check compares exactly.
    return [round(v.x, 4) + 0.0, round(v.z, 4) + 0.0, round(-v.y, 4) + 0.0]


def write_collision(level_id, out_path, layout=None):
    """Write the sim level data: COL_ boxes as axis-aligned boxes,
    SPAWN_PLAYER_ and SPAWN_ENEMY_ empties, ZONE_TARGET_ boxes and CONCEAL_ boxes.
    `layout`: the path of the layout file. Its people, objects and goals go into the level file too
    (default: docs/levels/<level_id>.layout when it exists).
    Run after realize_and_theme()."""
    scene = bpy.context.scene
    bpy.context.view_layer.update()
    boxes = []
    for o in sorted(scene.objects, key=lambda o: o.name):
        if not (o.type == "MESH" and o.name.startswith("COL_")):
            continue
        pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
        lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
        hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
        a, b = _to_sim(lo), _to_sim(hi)
        kind = o.get("kind", "wall")
        boxes.append({"kind": kind,
                      "min": [min(a[i], b[i]) for i in range(3)],
                      "max": [max(a[i], b[i]) for i in range(3)]})
    if not boxes:
        raise RuntimeError("no COL_ boxes in the scene. Run realize_and_theme() first, and open or load a file in a separate MCP call before the build.")
    spawns = []
    for o in sorted(scene.objects, key=lambda o: o.name):
        if o.type == "EMPTY" and o.name.startswith("SPAWN_PLAYER_"):
            spawns.append({"position": _to_sim(o.matrix_world.translation),
                           "yaw": round(o.matrix_world.to_euler().z, 6)})
    # Enemy spawns: the sim runs the AI. `action` marks a level actor without AI.
    enemies = []
    for o in sorted(scene.objects, key=lambda o: o.name):
        if o.type == "EMPTY" and o.name.startswith("SPAWN_ENEMY_"):
            enemy = {"name": o.name,
                     "position": _to_sim(o.matrix_world.translation),
                     "yaw": round(o.matrix_world.to_euler().z, 6),
                     "character": o.get("character", "")}
            if o.get("action"):
                enemy["action"] = o["action"]
            if o.get("style"):  # a fighting style of bots.json, set by hand
                enemy["style"] = o["style"]
            enemies.append(enemy)
    # Weapon spots (WEAPON_, custom property `weapon`) and lucky crates (CRATE_, placeholder name).
    # The tripod with the press camera (TRIPOD_).
    weapon_spots, lucky_crates, restores, ammo_boxes, tripod = [], [], [], [], None
    for o in sorted(scene.objects, key=lambda o: o.name):
        if o.type != "EMPTY":
            continue
        place = {"name": o.name, "position": _to_sim(o.matrix_world.translation),
                 "yaw": round(o.matrix_world.to_euler().z, 6)}
        if o.name.startswith("WEAPON_"):
            if not o.get("weapon"):
                raise ValueError(f"{o.name} has no custom property 'weapon'")
            weapon_spots.append({**place, "weapon": o["weapon"], **({"bare": True} if o.get("bare") else {})})
        elif o.name.startswith("CRATE_"):
            lucky_crates.append(place)
        elif o.name.startswith("RESTORE_"):
            if not o.get("item"):
                raise ValueError(f"{o.name} has no custom property 'item'")
            restores.append({**place, "item": o["item"]})
        elif o.name.startswith("AMMO_"):
            if not o.get("ammo"):
                raise ValueError(f"{o.name} has no custom property 'ammo'")
            ammo_boxes.append({**place, "ammo": o["ammo"]})
        elif o.name.startswith("TRIPOD_"):
            tripod = place
    targets = []
    for o in sorted(scene.objects, key=lambda o: o.name):
        if o.type == "MESH" and o.name.startswith("ZONE_TARGET_"):
            pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
            a = _to_sim(Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts))))
            b = _to_sim(Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts))))
            targets.append({"name": o.name,
                            "min": [min(a[i], b[i]) for i in range(3)],
                            "max": [max(a[i], b[i]) for i in range(3)]})
    # Tall plants: CONCEAL_ boxes block bot sight, not movement and not shots.
    concealment = []
    for o in sorted(scene.objects, key=lambda o: o.name):
        if o.type == "MESH" and o.name.startswith("CONCEAL_"):
            pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
            a = _to_sim(Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts))))
            b = _to_sim(Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts))))
            concealment.append({"name": o.name,
                                "min": [min(a[i], b[i]) for i in range(3)],
                                "max": [max(a[i], b[i]) for i in range(3)]})
    # Pools and basins: WATER_ boxes (feet inside are in the water). Not drawn, no collision.
    water = []
    for o in sorted(scene.objects, key=lambda o: o.name):
        if o.type == "MESH" and o.name.startswith("WATER_"):
            pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
            a = _to_sim(Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts))))
            b = _to_sim(Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts))))
            water.append({"name": o.name,
                          "min": [min(a[i], b[i]) for i in range(3)],
                          "max": [max(a[i], b[i]) for i in range(3)]})
    data = {"id": level_id, "boxes": boxes, "spawns": spawns, "enemies": enemies, "targets": targets}
    if weapon_spots:
        data["weaponSpots"] = weapon_spots
    if lucky_crates:
        data["luckyCrates"] = lucky_crates
    if restores:
        data["restores"] = restores
    if ammo_boxes:
        data["ammoBoxes"] = ammo_boxes
    if tripod:
        data["cameraTripod"] = tripod
    if concealment:
        data["concealment"] = concealment
    if water:
        data["water"] = water
    layout = layout or os.path.join(PROJECT, "docs", "levels", f"{level_id}.layout")
    if os.path.exists(layout):
        tool = _layout()
        data.update(tool.play_parts(tool.build(layout)[0]))
    tmp = out_path + ".tmp"
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1)
    os.replace(tmp, out_path)
    return {"boxes": len(boxes), "spawns": len(spawns), "enemies": len(enemies), "targets": len(targets),
            "concealment": len(concealment), "water": len(water), "file": os.path.relpath(out_path, PROJECT)}


# --- automatic transitions -------------------------------------------------
#
# Classic level-art methods that work for every layout, so a generated map
# gets them too:
# 1. dress(): decal strips (moss, dirt) on the free edges of kit pieces. The
#    pieces carry DRESS_ marker empties. A marker gets a strip only when its
#    face is free and (for a base edge) stands on something.
# 2. bake_contact(): ambient occlusion over a short distance, baked into the
#    vertex color "tint" (glTF COLOR_0). Every contact (a head on a wall, a
#    wall on a floor, a palm in the ground) gets a soft dark gradient.

DECAL_OFFSET = 0.02


def decal_material(rel_path):
    """An alpha decal material (prefix decal_) for one texture."""
    key = "decal_" + os.path.splitext(os.path.basename(rel_path))[0].replace("-", "_")
    m = bpy.data.materials.get(key)
    if m:
        return m
    m = bpy.data.materials.new(key)
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 1.0
    tex = nt.nodes.new("ShaderNodeTexImage")
    path = os.path.join(PROJECT, rel_path)
    img = bpy.data.images.load(path, check_existing=True)
    if bpy.data.filepath:
        img.filepath = bpy.path.relpath(path)
    tex.image = img
    tex.extension = "CLIP"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    m.surface_render_method = "BLENDED"
    m.use_backface_culling = True
    return m


def _hit(scene, depsgraph, origin, direction, dist):
    return scene.ray_cast(depsgraph, origin, direction, distance=dist)[0]


def _inside(scene, depsgraph, point, direction):
    """True when the point is inside a solid: the first face a ray meets is a
    back face. Touching kit blocks share a face plane, so a ray that starts
    just outside one block starts inside its neighbor."""
    ok, _loc, normal, _i, _o, _m = scene.ray_cast(depsgraph, point, direction, distance=50.0)
    return ok and normal.dot(direction) > 0


def _flat(scene, depsgraph, origin, du, dv, out, n=5, tol=0.015):
    """True when the face under the square origin + s*du + t*dv is flat: no
    pushed-out stone or other geometry stands in front of it."""
    for i in range(n):
        for j in range(n):
            q = origin + du * ((i + 0.5) / n) + dv * ((j + 0.5) / n)
            ok, loc, *_ = scene.ray_cast(depsgraph, q + out * 0.3, -out, distance=0.5)
            if ok and (loc - q).dot(out) > tol:
                return False
    return True


def dress(seed=1):
    """Put the theme decal strips on the free DRESS_ edges, then remove the
    markers. Run after realize_and_theme(). The theme key "dressing" gives,
    per edge kind ("base", "top"): textures, height range in m and chance."""
    scene = bpy.context.scene
    # Rays see only visible level geometry: hide decals, effects and collision
    # boxes (a box lies on the floor surface and hides it from a ray).
    hidden = [o for o in scene.objects if o.type == "MESH" and not _is_visible_mesh(o) and not o.hide_viewport]
    for o in hidden:
        o.hide_viewport = True
    try:
        return _dress(scene, seed)
    finally:
        for o in hidden:
            o.hide_viewport = False


def _dress(scene, seed):
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    rng = random.Random(seed)
    markers = sorted((o for o in scene.objects if o.type == "EMPTY" and o.name.startswith("DRESS_")),
                     key=lambda o: o.name)
    default = scene.get("theme")
    themes = {}
    quads = {}  # material -> list of quads
    placed = {"base": 0, "top": 0, "face": 0, "covered": 0, "no_ground": 0, "no_dressing": 0}
    for mk in markers:
        kind = mk.get("kind", "base")
        length = float(mk.get("length", 3.0))
        theme_name = mk.get("theme", default)
        if theme_name not in themes:
            themes[theme_name] = load_theme(theme_name).get("dressing", {})
        rule = themes[theme_name].get(kind)
        if not rule:
            placed["no_dressing"] += 1
            continue
        mw = mk.matrix_world
        along = (mw.to_3x3() @ Vector((1, 0, 0))).normalized()
        out = (mw.to_3x3() @ Vector((0, -1, 0))).normalized()
        up = Vector((0, 0, 1))
        p0 = mw.translation
        # The face is covered when a neighbor touches it (a wall or terrace block)
        test_z = 0.3 if kind == "base" else -0.15
        covered = any(_inside(scene, depsgraph, p0 + along * (length * f) + up * test_z + out * 0.05, out)
                      for f in (0.25, 0.75))
        if covered:
            placed["covered"] += 1
            continue
        face_rule = themes[theme_name].get("face") if kind == "base" else None
        if face_rule:
            # Wear patches (moss, cracks, stains) on the free face above the base.
            # Each corner of a patch must have the face behind it.
            for _ in range(face_rule.get("per_edge", 1)):
                if rng.random() > face_rule.get("chance", 0.5):
                    continue
                size = rng.uniform(*face_rule.get("size", [0.7, 1.3]))
                if size > length:
                    continue
                x = rng.uniform(0, length - size)
                zb = rng.uniform(*face_rule.get("z", [0.4, 3.0]))
                corners = [p0 + along * (x + dx) + up * (zb + dz) for dx in (0, size) for dz in (0, size)]
                if not all(_hit(scene, depsgraph, q + out * 0.05, -out, 0.1) for q in corners):
                    continue
                if any(_inside(scene, depsgraph, q + out * 0.05, out) for q in corners):
                    continue
                if not _flat(scene, depsgraph, p0 + along * x + up * zb, along * size, up * size, out):
                    continue  # a pushed-out stone would cut through the decal
                tex = rng.choice(face_rule["textures"])
                cells = face_rule.get("atlas", 1)
                cu, cv = rng.randrange(cells) / cells, rng.randrange(cells) / cells
                w = 1.0 / cells
                u0, u1 = (cu + w, cu) if rng.random() < 0.5 else (cu, cu + w)
                o2 = out * (DECAL_OFFSET + 0.005)   # in front of base strips
                a = p0 + along * x + up * zb + o2
                b, cc, d = a + along * size, a + along * size + up * size, a + up * size
                quads.setdefault(tex, []).append(((a, b, cc, d), ((u0, cv), (u1, cv), (u1, cv + w), (u0, cv + w))))
                placed["face"] += 1
        if kind == "base":
            grounded = _hit(scene, depsgraph, p0 + along * (length / 2) + out * 0.3 + up * 0.05,
                            -up, 0.15)
            if not grounded:
                placed["no_ground"] += 1
                continue
        if rng.random() > rule.get("chance", 1.0):
            continue
        tex = rng.choice(rule["textures"])
        h = rng.uniform(*rule.get("height", [0.6, 0.9]))
        mirror = rng.random() < 0.5
        base = p0 + out * DECAL_OFFSET
        if kind == "base":
            a, b = base, base + along * length
            c, d = b + up * h, a + up * h
        else:
            d, c = base, base + along * length
            a, b = d - up * h, c - up * h
        u0, u1 = (1.0, 0.0) if mirror else (0.0, 1.0)
        quads.setdefault(tex, []).append(((a, b, c, d), ((u0, 0), (u1, 0), (u1, 1), (u0, 1))))
        placed[kind] += 1
    for tex, qs in quads.items():
        bm = bmesh.new()
        uv = bm.loops.layers.uv.new("UVMap")
        for pts, uvs in qs:
            f = bm.faces.new([bm.verts.new(p) for p in pts])
            for loop, t in zip(f.loops, uvs):
                loop[uv].uv = t
        mat = decal_material(tex)
        me = bpy.data.meshes.new(mat.name + "_dress")
        bm.to_mesh(me)
        bm.free()
        me.materials.append(mat)
        ob = bpy.data.objects.new(mat.name + "_dress", me)
        scene.collection.objects.link(ob)
    for mk in markers:
        bpy.data.objects.remove(mk)
    return placed


# --- ground detail -----------------------------------------------------------
# Soft patches (sand, earth, leaves, grass) and grass tufts on walkable
# surfaces, from the theme key "ground". Rules, not hand work: a world-space
# noise groups the patches into organic areas, a wall bias pulls dirt and grass
# to wall bases and corners, layers stack in a fixed order (sand under earth
# under leaves under grass), and tufts grow on the rims of patches and at wall
# bases, so the transitions break up. The same rules work in each map.

def _sprites(rel):
    with open(os.path.join(PROJECT, rel), encoding="utf-8") as f:
        return json.load(f)["cells"]


def cutout_material(rel_path):
    """An alpha-cutout material (prefix decal_, glTF alpha mode MASK: the
    alpha goes through a Math Round node). Both sides render."""
    key = "decal_" + os.path.splitext(os.path.basename(rel_path))[0].replace("-", "_")
    m = bpy.data.materials.get(key)
    if m:
        return m
    m = decal_material(rel_path)
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    tex = next(n for n in nt.nodes if n.type == "TEX_IMAGE")
    rnd = nt.nodes.new("ShaderNodeMath")
    rnd.operation = "ROUND"
    nt.links.new(tex.outputs["Alpha"], rnd.inputs[0])
    nt.links.new(rnd.outputs["Value"], bsdf.inputs["Alpha"])
    m.surface_render_method = "DITHERED"
    m.use_backface_culling = False
    use_tint(m)
    return m


def _surface_tris(scene, default):
    """Walkable up-facing triangles per theme: theme -> (tris, cumulative areas)."""
    out, rules = {}, {}
    for o in scene.objects:
        if not _is_visible_mesh(o):
            continue
        theme = o.get("theme", default)
        if theme not in rules:
            rules[theme] = load_theme(theme).get("ground")
        rule = rules[theme]
        if not rule:
            continue
        surfaces = rule.get("surfaces", ["slot_floor"])
        me = o.data
        mw = o.matrix_world
        nm = mw.to_3x3().inverted().transposed()
        me.calc_loop_triangles()
        for tri in me.loop_triangles:
            mat = o.material_slots[tri.material_index].material if o.material_slots else None
            slot = mat.name.split("__")[0] if mat else ""
            if not (o.get("ground_surface") or slot in surfaces):
                continue
            if (nm @ tri.normal).normalized().z < 0.95:
                continue
            vs = [mw @ me.vertices[i].co for i in tri.vertices]
            area = (vs[1] - vs[0]).cross(vs[2] - vs[0]).length / 2
            if area < 1e-4:
                continue
            tris, cum = out.setdefault(theme, ([], []))
            tris.append(vs)
            cum.append((cum[-1] if cum else 0.0) + area)
    return out, rules


def _sample(rng, tris, cum):
    import bisect
    k = bisect.bisect(cum, rng.uniform(0, cum[-1]))
    a, b, c = tris[min(k, len(tris) - 1)]
    r1, r2 = rng.random(), rng.random()
    if r1 + r2 > 1:
        r1, r2 = 1 - r1, 1 - r2
    return a + (b - a) * r1 + (c - a) * r2


def _wall_dist(scene, depsgraph, p, cache, reach=2.0):
    """Distance to the nearest wall face around p (8 rays at 0.3 m height)."""
    key = (round(p.x * 4), round(p.y * 4), round(p.z * 4))
    if key not in cache:
        best = reach
        for k in range(8):
            a = k * math.pi / 4
            d = Vector((math.cos(a), math.sin(a), 0))
            ok, loc, *_ = scene.ray_cast(depsgraph, p + Vector((0, 0, 0.3)), d, distance=reach)
            if ok:
                best = min(best, (loc - p).to_2d().length)
        cache[key] = best
    return cache[key]


def _fits(scene, depsgraph, center, corners, z):
    """Each corner lies on the same floor (within 3 cm), or inside a solid
    (a wall or block covers it). No corner hangs over a step or an edge."""
    for q in corners:
        ok, loc, normal, *_ = scene.ray_cast(depsgraph, Vector((q.x, q.y, z + 0.6)), Vector((0, 0, -1)), distance=1.2)
        if ok and abs(loc.z - z) < 0.03 and normal.z > 0.95:
            continue
        if _inside(scene, depsgraph, Vector((q.x, q.y, z + 0.05)), Vector((0, 0, 1))):
            continue
        return False
    return True


def ground(seed=1):
    """Put the ground detail of the theme key "ground" on walkable surfaces.
    Run after dress(). Walkable: up faces with a slot in "surfaces" (default
    slot_floor), or meshes with the custom property ground_surface."""
    scene = bpy.context.scene
    hidden = [o for o in scene.objects if o.type == "MESH" and not _is_visible_mesh(o) and not o.hide_viewport]
    for o in hidden:
        o.hide_viewport = True
    try:
        return _ground(scene, seed)
    finally:
        for o in hidden:
            o.hide_viewport = False


def _ground(scene, seed):
    from mathutils import noise
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    surfaces, rules = _surface_tris(scene, scene.get("theme"))
    patches, tufts = {}, {}   # texture -> list of (pts, uvs, colors)
    wall_cache = {}
    counts = {}
    for theme, (tris, cum) in sorted(surfaces.items()):
        rule = rules[theme]
        area = cum[-1]
        rng = random.Random(f"{seed}:{theme}:ground")
        cells = _sprites(rule["patches"]["sprites"])
        tex = rule["patches"]["texture"]
        rims = []   # (center, radius) of patches that grow tufts on their rim
        for li, layer in enumerate(rule["patches"]["layers"]):
            name = layer["name"]
            # A layer may name its own atlas ("texture" and "sprites"), for example old paving.
            layer_tex = layer.get("texture", tex)
            layer_cells = _sprites(layer["sprites"]) if "sprites" in layer else cells
            off = Vector((seed * 31.7 + li * 57.1, seed * 11.3 - li * 23.9, 0))
            scale = layer.get("noise_scale", 6.0)
            thr = layer.get("threshold", 0.2)
            wall = layer.get("walls", 0.0)
            lift = DECAL_OFFSET * 0.5 + li * 0.004
            n_try = int(layer["density"] * area)
            placed = 0
            for _ in range(n_try):
                p = _sample(rng, tris, cum)
                q = p / scale + off
                n = noise.noise(q) + 0.5 * noise.noise(q * 2.1)
                d = _wall_dist(scene, depsgraph, p, wall_cache) if wall else 2.0
                score = n - thr + wall * max(0.0, 1.0 - d / 1.5) + rng.uniform(-0.15, 0.15)
                if score < 0:
                    continue
                size = rng.uniform(*layer["size"]) * min(1.3, 0.75 + score)
                cell = layer_cells[layer["cell"]]
                ang = rng.uniform(0, 2 * math.pi)
                ax = Vector((math.cos(ang), math.sin(ang), 0))
                ay = Vector((-ax.y, ax.x, 0))
                hx, hy = size / 2 * cell["aspect"] ** 0.5, size / 2 / cell["aspect"] ** 0.5
                for shrink in (1.0, 0.65):
                    corners = [p + ax * (sx * hx * shrink) + ay * (sy * hy * shrink)
                               for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
                    if _fits(scene, depsgraph, p, corners, p.z):
                        break
                else:
                    continue
                z = Vector((0, 0, lift + placed * 1e-5))
                u0, u1 = (cell["u0"], cell["u1"]) if rng.random() < 0.5 else (cell["u1"], cell["u0"])
                uvs = ((u0, cell["v0"]), (u1, cell["v0"]), (u1, cell["v1"]), (u0, cell["v1"]))
                patches.setdefault(layer_tex, []).append(([c + z for c in corners], uvs, None))
                placed += 1
                if name in rule.get("tufts", {}).get("rim_layers", []):
                    rims.append((p, size * shrink * 0.42))
            counts[name] = counts.get(name, 0) + placed
        trule = rule.get("tufts")
        if not trule:
            continue
        tcells = _sprites(trule["sprites"])
        ttex = trule["texture"]
        spots = []
        for c, r in rims:
            for _ in range(rng.randint(*trule.get("per_rim", [1, 3]))):
                a = rng.uniform(0, 2 * math.pi)
                spots.append(c + Vector((math.cos(a), math.sin(a), 0)) * r * rng.uniform(0.8, 1.1))
        for _ in range(int(trule.get("wall_density", 0.0) * area)):
            p = _sample(rng, tris, cum)
            if _wall_dist(scene, depsgraph, p, wall_cache) < 0.45:
                spots.append(p)
        for _ in range(int(trule.get("scatter", 0.0) * area)):
            spots.append(_sample(rng, tris, cum))
        n_t = 0
        for p in spots:
            ok, loc, normal, *_ = scene.ray_cast(depsgraph, p + Vector((0, 0, 0.5)), Vector((0, 0, -1)), distance=1.0)
            if not ok or normal.z < 0.95 or abs(loc.z - p.z) > 0.05:
                continue
            if _inside(scene, depsgraph, loc + Vector((0, 0, 0.1)), Vector((0, 0, 1))):
                continue
            cell = tcells[rng.randrange(len(tcells))]
            h = rng.uniform(*trule.get("height", [0.25, 0.45]))
            w = h * cell["aspect"]
            ang = rng.uniform(0, math.pi)
            flip = rng.random() < 0.5
            u0, u1 = (cell["u1"], cell["u0"]) if flip else (cell["u0"], cell["u1"])
            shade = rng.uniform(0.85, 1.1)
            for k in range(2):
                a = ang + k * math.pi / 2
                d = Vector((math.cos(a), math.sin(a), 0)) * (w / 2)
                base = loc - Vector((0, 0, 0.02))
                pts = (base - d, base + d, base + d + Vector((0, 0, h)), base - d + Vector((0, 0, h)))
                uvs = ((u0, cell["v0"]), (u1, cell["v0"]), (u1, cell["v1"]), (u0, cell["v1"]))
                low, top = 0.55 * shade, 1.0 * shade
                cols = ((low,) * 3, (low,) * 3, (top,) * 3, (top,) * 3)
                tufts.setdefault(ttex, []).append((pts, uvs, cols))
            n_t += 1
        counts["tufts"] = counts.get("tufts", 0) + n_t
    for tex, qs in list(patches.items()) + list(tufts.items()):
        is_tuft = tex in tufts
        bm = bmesh.new()
        uv = bm.loops.layers.uv.new("UVMap")
        col = bm.loops.layers.float_color.new("tint") if is_tuft else None
        for pts, uvs, cols in qs:
            f = bm.faces.new([bm.verts.new(p) for p in pts])
            for i, loop in enumerate(f.loops):
                loop[uv].uv = uvs[i]
                if col is not None:
                    loop[col] = (*cols[i], 1.0)
        mat = cutout_material(tex) if is_tuft else decal_material(tex)
        me = bpy.data.meshes.new(mat.name + "_ground")
        bm.to_mesh(me)
        bm.free()
        if is_tuft:
            # Grass lit like the ground under it: all normals point up.
            me.normals_split_custom_set([(0.0, 0.0, 1.0)] * len(me.loops))
        me.materials.append(mat)
        ob = bpy.data.objects.new(mat.name + "_ground", me)
        scene.collection.objects.link(ob)
    return counts


def _is_visible_mesh(o):
    if o.type != "MESH" or o.hide_render or any(c.hide_render for c in o.users_collection):  # the guide of grey_level.py
        return False
    if o.name.startswith(("COL_", "NAV_", "ZONE_", "CONCEAL_", "WATER_", "FX_", "PREVIEW_")):
        return False
    return not any(s.material and s.material.name.startswith(("decal_", "fx_")) for s in o.material_slots)


def use_tint(mat):
    """Multiply the base color by the vertex color "tint" (the game does the
    same with COLOR_0). Library materials get a local copy."""
    nt = mat.node_tree
    if nt.nodes.get("TintAttr"):
        return mat
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    src = bsdf.inputs["Base Color"].links
    attr = nt.nodes.new("ShaderNodeVertexColor")
    attr.name = "TintAttr"
    attr.layer_name = "tint"
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 1.0
    if src:
        nt.links.new(src[0].from_socket, mix.inputs["A"])
    else:
        mix.inputs["A"].default_value = bsdf.inputs["Base Color"].default_value
    nt.links.new(attr.outputs["Color"], mix.inputs["B"])
    nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    return mat


def bake_contact(distance=1.2, samples=16, strength=0.7, floor=0.5):
    """Bake short-range ambient occlusion into the vertex color "tint" of all
    visible meshes. Run after realize_and_theme() and dress(). The meshes get
    local, single-user data first (an instance shares its mesh). Uses Cycles;
    the scene render engine is put back after the bake."""
    scene = bpy.context.scene
    meshes = [o for o in scene.objects if _is_visible_mesh(o)]
    for o in meshes:
        if o.data.users > 1 or o.data.library:
            o.data = o.data.copy()
        for slot in o.material_slots:
            mat = slot.material
            if mat and mat.library:
                slot.link = "OBJECT"
                slot.material = mat.copy()
    engine = scene.render.engine
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.device = "CPU"
    scene.render.bake.target = "VERTEX_COLORS"
    if scene.world is None:
        scene.world = bpy.data.worlds.new("World")
    scene.world.light_settings.distance = distance
    for o in meshes:
        me = o.data
        # Face corners, not points: a point on an edge averages the normals of
        # its faces, and half of its hemisphere then points into the next block.
        ao = me.color_attributes.get("ao_bake") or me.color_attributes.new("ao_bake", "FLOAT_COLOR", "CORNER")
        me.color_attributes.active_color = ao
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.bake(type="AO")
    scene.render.engine = engine
    import numpy as np
    darkest = 1.0
    for o in meshes:
        me = o.data
        ao = me.color_attributes["ao_bake"]
        n = len(ao.data)
        a = np.empty(n * 4, dtype=np.float32)
        ao.data.foreach_get("color", a)
        a = a.reshape(n, 4)[:, 0]
        k = np.clip(1.0 - strength * (1.0 - a), floor, 1.0)
        tint = me.color_attributes.get("tint")
        if tint is None:
            base = np.ones((n, 4), dtype=np.float32)
        else:
            base = np.empty(len(tint.data) * 4, dtype=np.float32)
            tint.data.foreach_get("color", base)
            base = base.reshape(-1, 4)
            if tint.domain == "POINT":  # a painted point tint: spread it to the corners
                vi = np.empty(n, dtype=np.int32)
                me.loops.foreach_get("vertex_index", vi)
                base = base[vi]
            me.color_attributes.remove(tint)
        tint = me.color_attributes.new("tint", "FLOAT_COLOR", "CORNER")
        base[:, :3] *= k[:, None]
        tint.data.foreach_set("color", base.ravel())
        me.color_attributes.remove(me.color_attributes["ao_bake"])
        me.color_attributes.active_color = me.color_attributes["tint"]
        me.color_attributes.render_color_index = me.color_attributes.active_color_index
        for slot in o.material_slots:
            if slot.material:
                use_tint(slot.material)
        darkest = min(darkest, float(k.min()))
    return {"meshes": len(meshes), "darkest": round(darkest, 3)}


def clean_names():
    """Replace the dots of realized copies (kit_wall.003) with "_".
    three.js removes dots, and export_glb.py refuses them."""
    n = 0
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.materials):
        for d in coll:
            if d.library is None and "." in d.name:
                d.name = d.name.replace(".", "_")
                n += 1
    return {"renamed": n}


def vary_tint(seed=1, scale=7.0, amount=0.14, blotch_scale=1.8, blotch=0.3, piece=0.12):
    """Multiply the vertex color "tint" by soft world-space noise: large
    patches of lighter, darker, warmer and greener stone. It hides the 3 m
    repeat of the tiled textures. Then random darkening: dark blotches where a smaller noise is high (up to
    `blotch`), and one random darkening per piece (0 to `piece`).
    Run after bake_contact()."""
    import random
    import numpy as np
    from mathutils import noise
    off = Vector((seed * 17.3, seed * 5.1, seed * 2.7))
    meshes = [o for o in bpy.context.scene.objects if _is_visible_mesh(o) and "tint" in o.data.color_attributes]
    for o in meshes:
        me = o.data
        tint = me.color_attributes["tint"]
        if tint.domain != "CORNER":
            raise ValueError(f"{o.name}: run bake_contact() first (tint must be per corner)")
        n = len(tint.data)
        c = np.empty(n * 4, dtype=np.float32)
        tint.data.foreach_get("color", c)
        c = c.reshape(n, 4)
        vi = np.empty(n, dtype=np.int32)
        me.loops.foreach_get("vertex_index", vi)
        mw = o.matrix_world
        # The name is stable for a seed, so a rebuild gives the same darkening.
        shade = 1.0 - piece * random.Random(f"{seed}:{o.name}").random()
        cache = {}
        for k in range(n):
            v = vi[k]
            if v not in cache:
                p = mw @ me.vertices[v].co
                q = p / scale + off
                b = noise.noise(q) + 0.5 * noise.noise(q * 2.3)          # brightness
                g = noise.noise(q * 0.7 + Vector((40, 0, 0)))            # green or warm
                damp = max(0.0, 1.0 - p.z / 1.5) * 0.06                  # darker, greener at the base
                d = noise.noise(p / blotch_scale + off * 3.1)
                dark = shade * (1.0 - blotch * min(1.0, max(0.0, d - 0.15) / 0.35))   # stains
                cache[v] = ((1 + amount * b - damp + 0.05 * g) * dark,
                            (1 + amount * b - damp * 0.5 + 0.06 * g) * dark,
                            (1 + amount * b - damp - 0.02 * g) * dark)
            c[k, :3] *= cache[v]
        np.clip(c, 0.0, 1.5, out=c)
        tint.data.foreach_set("color", c.ravel())
    return {"meshes": len(meshes)}
