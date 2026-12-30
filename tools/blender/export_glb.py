"""Export one game asset from the open Blender file to a .glb, after the asset check.

This is the only export path for game assets (CLAUDE.md, "Asset creation").
The budgets come from game/data/budgets.json, and the bone and clip names from
game/data/view/rig.json (see skills/make-character/rig.md). Do not copy those values into this file.

What is exported:
  - The objects in the collection named <name>, if it exists.
  - Otherwise all visible mesh, empty and armature objects of the scene.

Output: game/assets/models/<type>/<name>.glb (terrain_props: models/terrain/props/)

Use from the Blender MCP (Blender is open with the asset file):
    import runpy
    ns = runpy.run_path("<repo>/tools/blender/export_glb.py")
    result = ns["run"]("props", "crate_jug")                 # check, then export
    result = ns["run"]("props", "crate_jug", check_only=True)

Use from a shell:
    blender -b <file.blend> --python tools/blender/export_glb.py -- <type> <name> [--check-only]

The export stops when one check fails. The result lists each check.
"""

import json
import os
import runpy
import re
import sys

import bpy

ENGINE, PROJECT, GAME = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))["PLACES"]
BUDGETS = os.path.join(GAME, "data", "budgets.json")
RIG = os.path.join(GAME, "data", "view", "rig.json")
OUT_ROOT = os.path.join(GAME, "assets", "models")

TYPES = ("characters", "weapons", "props", "plants", "levels", "level_parts", "terrain", "terrain_props", "vehicles", "animals", "objects", "figures")
# An animal: its own rig and clips, not the human rig. `animals` in rig.json gives, for each animal, the data file
# of data/view/ whose `clips` list its clips.
ANIMATED_TYPES = ("characters", "animals")
# A vehicle (the train of a ride level): tiled textures (UVs outside 0..1) and moving parts that keep their
# location (wheels pivot on the axle, one node for each car).
# An object of a level (a door, a machine): its moving parts keep their location too, and it uses the textures of the level.
TILED_TYPES = ("vehicles", "objects")
# Terrain of a ride level: chunk sets, water and detail meshes in level
# coordinates ("terrain"), and the instanced scatter assets ("terrain_props"), one file for each asset.
# The splat weights `_SPLAT0`, `_SPLAT1` are custom vertex attributes (ATTRIBUTE_TYPES).
ATTRIBUTE_TYPES = ("terrain",)
OUT_FOLDER = {"terrain_props": os.path.join("terrain", "props")}
# Posed bodies without a rig (ghosts, statues). Their shape keys go into the file as blend shapes, so the game can
# move them. Apply all modifiers first: Blender writes no shape keys when the export applies modifiers.
SHAPE_TYPES = ("figures",)
# One file holds a set of assets (one mesh each) that share a texture.
PER_MESH_BUDGET = ("terrain_props", "figures")
# Largest side in m (default 500). A terrain chunk set covers the land around a whole stage.
MAX_SIZE = {"terrain": 4000}
# A level part is the art of one area, without collision. It stands in level coordinates, as a level does.
LEVEL_TYPES = ("levels", "level_parts", "terrain")
LEVEL_PREFIXES = ("COL_", "NAV_", "SPAWN_PLAYER_", "SPAWN_ENEMY_", "PATROL_",
                  "ZONE_TARGET_", "CONCEAL_", "WATER_", "DOOR_", "PICKUP_", "FX_", "LIGHT_", "LAMP_", "SWING_", "SKY_")
NAME_OK = re.compile(r"^[A-Za-z0-9_\-]+$")  # no dots: three.js removes them
CHARACTER_HEIGHT = (1.5, 2.1)  # meters; a standard character is about 1.8 m
EPS = 1e-4


class CheckError(Exception):
    pass


# --- sources of truth -------------------------------------------------------

def read_budget(asset_type):
    """Return (max_triangles or None, max_texture_px, {texture file that may be larger: px}) from the budgets file."""
    with open(BUDGETS, encoding="utf-8") as f:
        data = json.load(f)
    row = data["assets"].get(asset_type)
    if row is None:
        raise CheckError(f"{os.path.relpath(BUDGETS, PROJECT)}: no budget for '{asset_type}'")
    return row["triangles"], row["texture"], data["largerTextures"]


def read_rig():
    """Return (bone names, clip names, {scene clip name: models}) from the rig data file."""
    if not os.path.exists(RIG):
        raise CheckError(f"{os.path.relpath(RIG, PROJECT)} does not exist")
    with open(RIG, encoding="utf-8") as f:
        data = json.load(f)
    bones = [b["name"] for b in data.get("bones", [])]
    clips = [c["name"] for c in data.get("clips", [])]
    if not bones or not clips:
        raise CheckError(f"{os.path.relpath(RIG, PROJECT)}: no bones or no clips")
    return bones, clips, {c["name"]: c["models"] for c in data["sceneClips"]}


# --- helpers ----------------------------------------------------------------

def export_objects(name):
    coll = bpy.data.collections.get(name)
    if coll:
        objs = list(coll.all_objects)
    else:
        objs = [o for o in bpy.context.view_layer.objects
                if o.visible_get() and o.type in ("MESH", "EMPTY", "ARMATURE")]
    if not objs:
        raise CheckError("nothing to export: no collection '%s' and no visible objects" % name)
    return objs


def triangles(obj):
    dg = bpy.context.evaluated_depsgraph_get()
    me = obj.evaluated_get(dg).to_mesh()
    try:
        return sum(len(p.vertices) - 2 for p in me.polygons)
    finally:
        obj.evaluated_get(dg).to_mesh_clear()


def is_identity(obj, with_location):
    rot = max(abs(a) for a in obj.rotation_euler) if obj.rotation_mode != "QUATERNION" \
        else max(abs(a) for a in (obj.rotation_quaternion[0] - 1, *obj.rotation_quaternion[1:]))
    scl = max(abs(s - 1) for s in obj.scale)
    loc = max(abs(c) for c in obj.location) if with_location else 0.0
    return rot < EPS and scl < EPS and loc < EPS


def material_images(mat):
    if not mat or not mat.use_nodes:
        return []
    return [n.image for n in mat.node_tree.nodes if n.type == "TEX_IMAGE" and n.image]


def principled_to_output(mat):
    """glTF reads a Principled BSDF that feeds the Material Output directly."""
    if not mat or not mat.use_nodes:
        return False
    for n in mat.node_tree.nodes:
        if n.type == "OUTPUT_MATERIAL" and n.is_active_output:
            links = n.inputs["Surface"].links
            return bool(links) and links[0].from_node.type == "BSDF_PRINCIPLED"
    return False


def bbox(objs):
    pts = []
    for o in objs:
        if o.type == "MESH":
            pts += [o.matrix_world @ v.co for v in o.data.vertices]
    if not pts:
        return None
    lo = [min(p[i] for p in pts) for i in range(3)]
    hi = [max(p[i] for p in pts) for i in range(3)]
    return lo, hi


# --- the asset check --------------------------------------------------------

def check(asset_type, name):
    """Return a list of (number, ok, text). ok is True, False or None (not checked)."""
    if asset_type not in TYPES:
        raise CheckError(f"type must be one of {TYPES}")
    if not NAME_OK.match(name):
        raise CheckError(f"asset name '{name}' may use only letters, digits, _ and -")
    bpy.context.view_layer.update()  # world matrices must match the current transforms
    objs = export_objects(name)
    meshes = [o for o in objs if o.type == "MESH"]
    render_meshes = [o for o in meshes if not o.name.startswith(("COL_", "NAV_", "ZONE_TARGET_", "CONCEAL_", "WATER_"))]
    max_tris, max_tex, larger = read_budget(asset_type)
    res = []

    # 1. Triangle count
    tris = sum(triangles(o) for o in render_meshes)
    if asset_type in PER_MESH_BUDGET and render_meshes:
        # A set of separate assets in one file: the budget holds for each mesh.
        tris = max(triangles(o) for o in render_meshes)
    if max_tris is None:
        res.append((1, True, f"triangles: {tris} (no limit for {asset_type})"))
    else:
        res.append((1, tris <= max_tris, f"triangles: {tris} (budget {max_tris})"))

    # 2. Scale
    box = bbox(meshes)
    if box is None:
        res.append((2, False, "scale: no mesh"))
    else:
        size = [round(box[1][i] - box[0][i], 3) for i in range(3)]
        if asset_type == "characters":
            ok = CHARACTER_HEIGHT[0] <= size[2] <= CHARACTER_HEIGHT[1]
            res.append((2, ok, f"scale: height {size[2]} m (allowed {CHARACTER_HEIGHT[0]} to {CHARACTER_HEIGHT[1]})"))
        else:
            ok = 0.02 <= max(size) <= MAX_SIZE.get(asset_type, 500)
            res.append((2, ok, f"scale: size {size[0]} x {size[1]} x {size[2]} m"))
        if asset_type in ("characters", "props", "plants", "animals"):
            on_floor = abs(box[0][2]) < 1e-3
            res.append((2, on_floor, f"origin on the floor: lowest point z = {round(box[0][2], 4)}"))

    # 3. Transforms applied
    with_loc = asset_type not in LEVEL_TYPES + TILED_TYPES
    # The rotation of a glass (`TANK_`) tells where it looks (client view/tankGlass.ts). Its scale must be 1.
    turned = lambda o: o.name.startswith("TANK_") and all(abs(v - 1) < 1e-4 for v in o.scale)
    bad = [o.name for o in objs if o.type != "EMPTY" and not turned(o) and not is_identity(o, with_loc)]
    what = "location, rotation and scale" if with_loc else "rotation and scale"
    res.append((3, not bad, f"transforms applied ({what}): " + (", ".join(bad) or "all")))

    if asset_type in SHAPE_TYPES:
        bad = [o.name for o in meshes if o.modifiers]
        res.append((3, not bad, "no modifiers left (they would not reach the file): " + (", ".join(bad) or "OK")))

    # 4. Names
    bad = [o.name for o in objs if not NAME_OK.match(o.name)]
    data_bad = [o.data.name for o in meshes if not NAME_OK.match(o.data.name)]
    mat_bad = sorted({m.name for o in meshes for m in o.data.materials if m and not NAME_OK.match(m.name)})
    msg = []
    if bad: msg.append("objects " + ", ".join(bad))
    if data_bad: msg.append("meshes " + ", ".join(data_bad))
    if mat_bad: msg.append("materials " + ", ".join(mat_bad))
    if asset_type in LEVEL_TYPES:
        for o in objs:
            upper = re.match(r"^([A-Z]+_)", o.name)
            if upper and not o.name.startswith(LEVEL_PREFIXES):
                msg.append(f"unknown prefix in {o.name}")
            if o.name.startswith("SPAWN_ENEMY_") and "character" not in o.keys():
                msg.append(f"{o.name} needs the custom property 'character'")
            if o.name.startswith("PATROL_") and not re.match(r"^PATROL_[A-Za-z0-9]+_\d+$", o.name):
                msg.append(f"{o.name} must be PATROL_<route>_<n>")
    res.append((4, not msg, "names (letters, digits, _ and - only; level prefixes): " + ("; ".join(msg) or "OK")))

    # 5. UVs inside 0..1 (levels use texture repeat, so they are not checked)
    if asset_type in LEVEL_TYPES + TILED_TYPES:
        res.append((5, None, "UVs: not checked for levels and vehicles (tiled textures repeat outside 0..1)"))
    else:
        bad = []
        for o in meshes:
            if not o.data.uv_layers:
                bad.append(f"{o.name} has no UV map")
                continue
            for layer in o.data.uv_layers:
                us = [d.uv for d in layer.data]
                if any(u[0] < -EPS or u[0] > 1 + EPS or u[1] < -EPS or u[1] > 1 + EPS for u in us):
                    bad.append(f"{o.name}/{layer.name}")
        res.append((5, not bad, "UVs inside 0..1: " + (", ".join(bad) or "OK")))

    # 6. Textures: power of two, in budget, file in the repo
    images = {im for o in meshes for m in o.data.materials for im in material_images(m)}
    msg = []
    for im in sorted(images, key=lambda i: i.name):
        w, h = im.size
        path = os.path.abspath(bpy.path.abspath(im.filepath))
        if w == 0 or h == 0:
            msg.append(f"{im.name}: file does not load ({path})")
            continue
        if w & (w - 1) or h & (h - 1):
            msg.append(f"{im.name}: {w} x {h} is not a power of two")
        # A hero prop in a level part can have one larger texture (`largerTextures` in budgets.json).
        if max(w, h) > larger.get(os.path.basename(path), max_tex):
            msg.append(f"{im.name}: {w} x {h} is over the budget {max_tex}")
        if not path.startswith(os.path.join(PROJECT, "art", "textures")):
            msg.append(f"{im.name}: file is not in art/textures ({path})")
    mats = {m for o in meshes for m in o.data.materials if m}
    for m in sorted(mats, key=lambda m: m.name):
        if not principled_to_output(m):
            msg.append(f"material {m.name}: the Material Output must get a Principled BSDF directly")
    if any(len(o.data.materials) == 0 for o in render_meshes):
        msg.append("a mesh has no material")
    sizes = ", ".join(f"{im.name} {im.size[0]}x{im.size[1]}" for im in images) or "no textures"
    res.append((6, not msg, f"textures ({sizes}; budget {max_tex}): " + ("; ".join(msg) or "OK")))

    # 7. Character rig and clips
    if asset_type == "characters":
        bones, clips, scenes = read_rig()
        arms = [o for o in objs if o.type == "ARMATURE"]
        msg = []
        if len(arms) != 1:
            msg.append(f"needs exactly one armature, found {len(arms)}")
        else:
            have = set(arms[0].data.bones.keys())
            missing = [b for b in bones if b not in have]
            extra = [b for b in have if b not in bones]
            if missing: msg.append("missing bones " + ", ".join(missing))
            if extra: msg.append("unknown bones " + ", ".join(sorted(extra)))
        actions = set(bpy.data.actions.keys())
        wanted = clips + [c for c, models in scenes.items() if name in models]
        missing = [c for c in wanted if c not in actions]
        if missing: msg.append("missing clips " + ", ".join(missing))
        extra = sorted(actions - set(wanted))
        if extra: msg.append("clips that rig.json does not list for this model " + ", ".join(extra))
        res.append((7, not msg, "rig and clips: " + ("; ".join(msg) or "OK") +
                    ". Deformation needs a visual check of each clip."))
    elif asset_type == "animals":
        with open(RIG, encoding="utf-8") as f:
            source = json.load(f).get("animals", {}).get(name)
        if source is None:
            raise CheckError(f"{os.path.relpath(RIG, PROJECT)}: `animals` has no entry '{name}'")
        with open(os.path.join(GAME, "data", "view", source), encoding="utf-8") as f:
            wanted = sorted(json.load(f)["clips"].values())
        arms = [o for o in objs if o.type == "ARMATURE"]
        actions = set(bpy.data.actions.keys())
        msg = []
        if len(arms) != 1:
            msg.append(f"needs exactly one armature, found {len(arms)}")
        missing = [c for c in wanted if c not in actions]
        if missing: msg.append("missing clips " + ", ".join(missing))
        extra = sorted(actions - set(wanted))
        if extra: msg.append("clips that the animal data does not list " + ", ".join(extra))
        res.append((7, not msg, "animal rig and clips: " + ("; ".join(msg) or "OK " + ", ".join(wanted))))
    else:
        res.append((7, None, "rig: not a character"))

    # 8. Load in the game: outside Blender
    res.append((8, None, "load in the game: check with a screenshot in the game"))
    return res


def export(asset_type, name):
    objs = export_objects(name)
    out_dir = os.path.join(OUT_ROOT, OUT_FOLDER.get(asset_type, asset_type))
    os.makedirs(out_dir, exist_ok=True)
    out = os.path.join(out_dir, name + ".glb")
    tmp = os.path.join(out_dir, "." + name + ".tmp.glb")
    for o in bpy.context.view_layer.objects:
        o.select_set(o in objs)
    bpy.ops.export_scene.gltf(
        filepath=tmp,
        export_format="GLB",
        use_selection=True,
        export_extras=True,            # custom properties -> glTF extras
        export_apply=(asset_type not in SHAPE_TYPES),  # apply modifiers
        export_morph=(asset_type in SHAPE_TYPES),      # shape keys -> blend shapes
        export_morph_normal=False,                     # they double the file. A game can compute them for soft cloth
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_vertex_color="NAME",    # the level tint -> COLOR_0
        export_vertex_color_name="tint",
        export_all_vertex_colors=False,
        export_attributes=(asset_type in ATTRIBUTE_TYPES),  # names that start with _ -> custom attributes
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_cameras=False,
        export_lights=False,
        export_animations=(asset_type in ANIMATED_TYPES),
        check_existing=False,
    )
    if not os.path.exists(tmp):
        raise CheckError("the glTF exporter wrote no file")
    os.replace(tmp, out)  # atomic: the game never sees a half-written file
    return out


def run(asset_type, name, check_only=False):
    try:
        res = check(asset_type, name)
    except CheckError as e:
        return {"ok": False, "error": str(e)}
    failed = [r for r in res if r[1] is False]
    report = [f"{n}. {'PASS' if ok else 'FAIL' if ok is False else 'n/a '} {text}" for n, ok, text in res]
    result = {"ok": not failed, "file": bpy.data.filepath, "checks": report}
    if failed or check_only:
        return result
    path = export(asset_type, name)
    result["exported"] = os.path.relpath(path, PROJECT)
    result["bytes"] = os.path.getsize(path)
    return result


def _main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = [a for a in argv if not a.startswith("--")]
    if len(args) != 2:
        print(__doc__)
        sys.exit(2)
    result = run(args[0], args[1], check_only="--check-only" in argv)
    for line in result.get("checks", []):
        print(line)
    if "error" in result:
        print("ERROR:", result["error"])
    if "exported" in result:
        print("exported:", result["exported"], result["bytes"], "bytes")
    sys.exit(0 if result["ok"] else 1)


if __name__ == "__main__":
    _main()
