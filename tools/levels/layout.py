"""Layout files of levels: parse a layout, place the kit pieces, compose the sim collision.

A layout file is a text file on the kit grid (docs/levels/<id>.layout). The
format is in skills/make-level/layout.md. This module needs no Blender:

    python3 -I tools/levels/layout.py docs/levels/<id>.layout --out review/levels/<id>

writes plan.json (cells, areas, markers, kit placements) and collision.json
(the same form as a level file in data/levels/). The Blender builder
(tools/blender/build_layout.py) places the same pieces from plan.json, so the
plan collision and the blockout collision are the same boxes.

The grid values (cell, sub-grid, story) come from the kit table
tools/levels/kits/<kit>.json (tools/blender/kit_table.py writes it).

Coordinates: grid row 0 is the north edge. Cell (c, r) covers Blender
x 3c..3c+3 and y -3r-3..-3r (z up). North is +y. Blender (x, y, z) is
sim (x, z, -y). A marker position u,v is in cell units from the north-west
corner: the center of cell (2, 3) is 2.5,3.5.
"""
import argparse
import importlib.util
import json
import math
import os
import runpy
import random
import re
import sys

ENGINE, PROJECT, GAME = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))["PLACES"]
MOVEMENT = os.path.join(GAME, "data", "movement.json")
# The kit tables of the game, then the plain kit of the engine.
KITS = (os.path.join(GAME, "data", "kits"), os.path.join(os.path.dirname(os.path.abspath(__file__)), "kits"))

HEIGHT_CHARS = "0123456789abcdefghijklmnopqrstuvwxyz"
STAIR_DIRS = {"^": "n", ">": "e", "v": "s", "<": "w"}
STEP = {"n": (0, -1), "e": (1, 0), "s": (0, 1), "w": (-1, 0)}  # grid (dc, dr)
ROT = {"n": 0, "w": 90, "s": 180, "e": 270}  # a rot-0 stair rises toward +y (north)
FACING = {"n": 0.0, "w": 90.0, "s": 180.0, "e": 270.0}  # degrees around z; 0 looks north (+y)
# Wall openings: the layout key and the wall piece with the opening.
OPENING_PIECES = {"door": "wall_door", "window": "wall_window", "crawl": "wall_crawl"}
OPENING_PIECES_KEYS = tuple(OPENING_PIECES)
# A window may join floors of different heights, up to this many sub-grid rows:
# the higher floor must stay below the sill.
WINDOW_MAX_ROWS = 1
# The top of a tall-plant area (CONCEAL_) above its floor: a crouched player (1.2 m) hides.
CONCEAL_HEIGHT = 1.35
# Pools and basins (layout line `pool`): the rim piece is centered on the pool edge line. The water
# surface is WATER_SURFACE above the floor. The WATER_ zone reaches from the pool floor to a little
# above the surface (feet inside it are in the water), inside the rims.
RIM_HALF = 0.2
WATER_SURFACE = 0.22
WATER_ZONE_TOP = 0.3
# Channels (layout line `channel`): the half width of the piece.
CHANNEL_HALF = 0.35
DIR_ROT = {(1, 0): 0, (0, 1): 90, (-1, 0): 180, (0, -1): 270}
# Pieces that get worn variants (level_kit.place_varied).
VARIED = ("wall", "terrace", "pillar", "cap", "stairs_cheek")


WHY = {"wall_door": "doorway", "wall_window": "window", "wall_crawl": "crawl hole"}


class LayoutError(Exception):
    pass


def load_kit(kit):
    paths = [os.path.join(folder, f"{kit}.json") for folder in KITS]
    path = next((p for p in paths if os.path.exists(p)), paths[0])
    if not os.path.exists(path):
        raise LayoutError(f"no kit table {os.path.relpath(path, PROJECT)}: run tools/blender/kit_table.py")
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def pick_variant(pieces, piece, x, y, z, seed, worn):
    """The plain piece or a worn variant <piece>_vN. The choice depends only on
    the seed and the position (level_kit.place_varied uses this function)."""
    opts = [piece] + sorted(k for k in pieces if k.startswith(piece + "_v") and k[len(piece) + 2:].isdigit())
    rng = random.Random(f"{seed}:{piece}:{x:.3f}:{y:.3f}:{z:.3f}")
    return piece if (len(opts) == 1 or rng.random() > worn) else rng.choice(opts[1:])


# --- parse ------------------------------------------------------------------

def _pos(text, line_no):
    m = re.fullmatch(r"(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)", text)
    if not m:
        raise LayoutError(f"line {line_no}: '{text}' is not a position u,v")
    return float(m.group(1)), float(m.group(2))


def _cell(text, line_no):
    m = re.fullmatch(r"(\d+),(\d+)", text)
    if not m:
        raise LayoutError(f"line {line_no}: '{text}' is not a cell c,r")
    return int(m.group(1)), int(m.group(2))


def _facing(text, line_no):
    if text in FACING:
        return FACING[text]
    try:
        return float(text)
    except ValueError:
        raise LayoutError(f"line {line_no}: facing '{text}' must be n, e, s, w or degrees") from None


def _rows(text, line_no):
    if not re.fullmatch(r"\d+", text):
        raise LayoutError(f"line {line_no}: '{text}' must be a whole number of sub-grid rows")
    return int(text)


def _size(text, n, line_no):
    parts = text.split(",")
    try:
        vals = [float(p) for p in parts]
    except ValueError:
        vals = []
    if len(vals) != n or any(v <= 0 for v in vals):
        raise LayoutError(f"line {line_no}: '{text}' must be {n} sizes in meters, separated by commas")
    return vals


def _meters(text, line_no):
    try:
        return float(text)
    except ValueError:
        raise LayoutError(f"line {line_no}: '{text}' must be meters") from None


def _turn(text, line_no):
    try:
        return float(text) % 360
    except ValueError:
        raise LayoutError(f"line {line_no}: turn '{text}' must be degrees, counterclockwise from above") from None


def _options(words, line_no):
    out = {}
    for w in words:
        if "=" not in w:
            raise LayoutError(f"line {line_no}: '{w}' must be key=value")
        k, v = w.split("=", 1)
        out[k] = v
    return out


def parse(text):
    """Parse a layout file. Returns a dict. Raises LayoutError with the line number."""
    lay = {"level": None, "kit": "plain", "theme": None, "seed": 1, "worn": 0.5,
           "areas": {}, "rows": [], "openings": {}, "markers": [], "rocks": [], "objects": [], "goals": [], "bends": [], "bendrow": None, "deepwater": None}
    in_grid = False
    for line_no, raw in enumerate(text.splitlines(), 1):
        # "#" starts a comment at the line start or after a space ("color=#rrggbb" is a value).
        line = re.split(r"(?:^|\s)#", raw, maxsplit=1)[0].rstrip() if not in_grid else raw.split("  #", 1)[0].rstrip()
        if not line.strip():
            if in_grid and lay["rows"]:
                in_grid = False
            continue
        words = line.split()
        if in_grid:
            if words[0] == "end":
                in_grid = False
                continue
            lay["rows"].append((line_no, words))
            continue
        key, args = words[0], words[1:]
        if key == "level":
            lay["level"] = args[0]
        elif key in ("kit", "theme"):
            lay[key] = args[0]
        elif key == "seed":
            lay["seed"] = int(args[0])
        elif key == "worn":
            lay["worn"] = float(args[0])
        elif key == "bend":
            if len(args) != 3 or float(args[0]) >= float(args[1]):
                raise LayoutError(f"line {line_no}: bend needs a start and an end (cells from the west edge) and an angle in degrees")
            lay["bends"].append(tuple(float(a) for a in args))
        elif key == "bendrow":
            lay["bendrow"] = float(args[0])
        elif key == "deepwater":
            lay["deepwater"] = float(args[0])
        elif key == "area":
            if len(args) < 2 or not re.fullmatch(r"[A-Z]", args[0]):
                raise LayoutError(f"line {line_no}: area needs a capital letter and a name")
            opts = _options(args[2:], line_no)
            lay["areas"][args[0]] = {"letter": args[0], "name": args[1].replace("_", " "),
                                     "theme": opts.get("theme"), "roof": opts.get("roof", "no") == "yes",
                                     "note": opts.get("note", "").replace("_", " "),
                                     "wall": _rows(opts.get("wall", "0"), line_no),
                                     "band": _rows(opts.get("band", "0"), line_no)}
        elif key == "grid":
            in_grid = True
        elif key in ("open",) + OPENING_PIECES_KEYS:
            if len(args) != 2:
                raise LayoutError(f"line {line_no}: {key} needs two neighbor cells")
            a, b = _cell(args[0], line_no), _cell(args[1], line_no)
            if abs(a[0] - b[0]) + abs(a[1] - b[1]) != 1:
                raise LayoutError(f"line {line_no}: cells {a} and {b} are not neighbors")
            lay["openings"][frozenset((a, b))] = key
        elif key == "spawn":
            # spawn player u,v facing [team=...]
            if len(args) < 3 or args[0] != "player":
                raise LayoutError(f"line {line_no}: spawn player u,v facing")
            opts = _options(args[3:], line_no)
            lay["markers"].append({"type": "spawn", "pos": _pos(args[1], line_no),
                                   "facing": _facing(args[2], line_no), "team": opts.get("team"), "line": line_no})
        elif key == "enemy":
            # enemy <character> u,v facing [patrol=<route>]
            if len(args) < 3:
                raise LayoutError(f"line {line_no}: enemy <character> u,v facing")
            opts = _options(args[3:], line_no)
            if "z" in opts:   # meters above the floor: a person on a bed
                opts["z"] = float(opts["z"])
            lay["markers"].append({"type": "enemy", "character": args[0], "pos": _pos(args[1], line_no),
                                   "facing": _facing(args[2], line_no), "line": line_no, **opts})
        elif key == "weapon":
            # weapon <weapon id> u,v facing [z=<m>] [bare]   a weapon spot: WEAPON_<n> (packages/sim/src/pickups.ts). bare: it lies on a block at z, without its own furniture
            opts = _options([a for a in args[3:] if a != "bare"], line_no)
            if len(args) < 3 or not set(opts) <= {"z"}:
                raise LayoutError(f"line {line_no}: weapon <weapon id> u,v facing [z=<m>] [bare]")
            lay["markers"].append({"type": "weapon", "weapon": args[0], "pos": _pos(args[1], line_no), "z": _meters(opts.get("z", "0"), line_no),
                                   "facing": _facing(args[2], line_no), "bare": "bare" in args[3:], "line": line_no})
        elif key == "crate":
            # crate u,v facing   a lucky crate (placeholder name): CRATE_<n> (packages/sim/src/pickups.ts)
            if len(args) != 2:
                raise LayoutError(f"line {line_no}: crate u,v facing")
            lay["markers"].append({"type": "crate", "pos": _pos(args[0], line_no),
                                   "facing": _facing(args[1], line_no), "line": line_no})
        elif key == "restore":
            # restore <item> u,v facing [z=<m>]   an item that gives health: RESTORE_<n>, an id of restore.items in pickups.json
            if len(args) < 3:
                raise LayoutError(f"line {line_no}: restore <item> u,v facing [z=<m>]")
            opts = _options(args[3:], line_no)
            if set(opts) - {"z"}:
                raise LayoutError(f"line {line_no}: restore knows only the option z=<m>")
            lay["markers"].append({"type": "restore", "item": args[0], "pos": _pos(args[1], line_no),
                                   "facing": _facing(args[2], line_no), "line": line_no, "z": float(opts.get("z", 0))})
        elif key == "ammo":
            # ammo <kind> u,v facing [z=<m>]   an ammo box: AMMO_<n>, an id of ammo.kinds in pickups.json
            if len(args) < 3:
                raise LayoutError(f"line {line_no}: ammo <kind> u,v facing [z=<m>]")
            opts = _options(args[3:], line_no)
            if set(opts) - {"z"}:
                raise LayoutError(f"line {line_no}: ammo knows only the option z=<m>")
            lay["markers"].append({"type": "ammo", "ammo": args[0], "pos": _pos(args[1], line_no),
                                   "facing": _facing(args[2], line_no), "line": line_no, "z": float(opts.get("z", 0))})
        elif key == "tripod":
            # tripod u,v facing   the tripod with the press camera: TRIPOD_1 (packages/sim/src/mission.ts)
            if len(args) != 2:
                raise LayoutError(f"line {line_no}: tripod u,v facing")
            if any(m["type"] == "tripod" for m in lay["markers"]):
                raise LayoutError(f"line {line_no}: a level has only one tripod")
            lay["markers"].append({"type": "tripod", "pos": _pos(args[0], line_no),
                                   "facing": _facing(args[1], line_no), "line": line_no})
        elif key == "rock":
            # rock id u,v w,d,h hinge=u,v turn=<deg> model=<path>   a rock that a player pushes aside (packages/sim/src/rocks.ts)
            opts = dict(a.split("=", 1) for a in args[3:])
            if len(args) != 6 or set(opts) != {"hinge", "turn", "model"}:
                raise LayoutError(f"line {line_no}: rock id u,v w,d,h hinge=u,v turn=<deg> model=<path>")
            lay["rocks"].append({"id": args[0], "pos": _pos(args[1], line_no), "size": [float(v) for v in args[2].split(",")],
                                 "hinge": _pos(opts["hinge"], line_no), "turn": float(opts["turn"]), "model": opts["model"], "line": line_no})
        elif key == "object":
            # object <kind> <id> u,v w,d,h [z=<m>] [needs=<id>,<id>] [any=<n>]   a door, a machine (packages/sim/src/objects.ts)
            opts = _options(args[4:], line_no)
            if len(args) < 4 or not set(opts) <= {"z", "needs", "any"}:
                raise LayoutError(f"line {line_no}: object <kind> <id> u,v w,d,h [z=<m>] [needs=<id>,<id>] [any=<n>]")
            if any(o["id"] == args[1] for o in lay["objects"]):
                raise LayoutError(f"line {line_no}: two objects have the id '{args[1]}'")
            lay["objects"].append({"kind": args[0], "id": args[1], "pos": _pos(args[2], line_no), "size": _size(args[3], 3, line_no),
                                   "z": _meters(opts.get("z", "0"), line_no), "needs": [n for n in opts.get("needs", "").split(",") if n],
                                   "any": int(opts["any"]) if opts.get("any", "").isdigit() else None, "line": line_no})
        elif key == "npc":
            # npc <character> u,v facing [solid] [name=] [say=<line>|<line>] [pose=] [action=] [protect=<reason>] [z=<m>]   (packages/sim/src/npcs.ts)
            solid = "solid" in args[3:]
            opts = _options([a for a in args[3:] if a != "solid"], line_no)
            if len(args) < 3 or not set(opts) <= {"name", "say", "pose", "action", "protect", "z"}:
                raise LayoutError(f"line {line_no}: npc <character> u,v facing [solid] [name=] [say=<line>|<line>] [pose=] [action=] [protect=<reason>] [z=<m>]")
            if ("say" in opts) != ("name" in opts):
                raise LayoutError(f"line {line_no}: a person who speaks needs name= and say=")
            lay["markers"].append({"type": "npc", "character": args[0], "pos": _pos(args[1], line_no), "facing": _facing(args[2], line_no),
                                   "solid": solid, "line": line_no, **opts, "z": _meters(opts.get("z", "0"), line_no)})
        elif key == "goal":
            # goal clear <text> | goal done <object id>,<object id> <text> | goal carry <weapon id> <text> | goal reach <number of the target line> <text>   (packages/sim/src/goals.ts)
            what = args[0] if args else ""
            if what == "clear" and len(args) > 1:
                goal = {"type": "clear", "text": " ".join(args[1:])}
            elif what == "done" and len(args) > 2:
                goal = {"type": "done", "objects": args[1].split(","), "text": " ".join(args[2:])}
            elif what == "carry" and len(args) > 2:
                goal = {"type": "carry", "weapon": args[1], "text": " ".join(args[2:])}
            elif what == "reach" and len(args) > 2 and args[1].isdigit():
                goal = {"type": "reach", "zone": f"ZONE_TARGET_{args[1]}", "text": " ".join(args[2:])}
            else:
                raise LayoutError(f"line {line_no}: goal clear <text>, goal done <object ids> <text>, goal carry <weapon id> <text> or goal reach <target number> <text>")
            lay["goals"].append({**goal, "line": line_no})
        elif key == "target":
            # target c0,r0 c1,r1 (cells, both included)
            if len(args) != 2:
                raise LayoutError(f"line {line_no}: target c0,r0 c1,r1")
            a, b = _cell(args[0], line_no), _cell(args[1], line_no)
            lay["markers"].append({"type": "target", "cells": [min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1])], "line": line_no})
        elif key == "prop":
            # prop <kit piece> u,v [rot] [hang]   (hang: from the roof of the area, for light shafts and roots)
            if len(args) < 2:
                raise LayoutError(f"line {line_no}: prop <piece> u,v [rot] [hang]")
            rest = args[2:]
            hang = "hang" in rest
            rest = [a for a in rest if a != "hang"]
            lift = 0.0
            for a in [a for a in rest if a.startswith("z=")]:
                try:
                    lift = float(a[2:])
                except ValueError:
                    raise LayoutError(f"line {line_no}: z must be meters") from None
            rest = [a for a in rest if not a.startswith("z=")]
            try:
                rot = int(rest[0]) if rest else 0
            except ValueError:
                raise LayoutError(f"line {line_no}: prop <piece> u,v [rot] [hang]: '{rest[0]}' is not a turn in degrees")
            lay["markers"].append({"type": "prop", "piece": args[0], "pos": _pos(args[1], line_no),
                                   "rot": rot, "hang": hang, "z": lift, "line": line_no})
        elif key == "landmark":
            # landmark <asset> u,v facing   (a separate asset, for example statue_head_a)
            if len(args) < 3:
                raise LayoutError(f"line {line_no}: landmark <asset> u,v facing")
            opts = _options(args[3:], line_no)
            try:
                lift, tilt = float(opts.pop("z", "0")), float(opts.pop("tilt", "0"))
            except ValueError:
                raise LayoutError(f"line {line_no}: landmark z=<m> and tilt=<degrees> must be numbers") from None
            if opts:
                raise LayoutError(f"line {line_no}: landmark: unknown option {sorted(opts)}")
            # tilt: a turn about the local x axis of the asset (a standing disc lies flat at 90).
            lay["markers"].append({"type": "landmark", "asset": args[0], "pos": _pos(args[1], line_no),
                                   "facing": _facing(args[2], line_no), "z": lift, "tilt": tilt, "line": line_no})
        elif key == "block":
            # block <name> u,v w,d,h [turn] [color=#rrggbb] [z=<m>] [nocollide]
            # A plain placeholder box with a flat color. u,v is its center. z lifts it above the floor.
            if len(args) < 3:
                raise LayoutError(f"line {line_no}: block <name> u,v w,d,h [turn] [color=#rrggbb] [z=<m>] [nocollide]")
            size = _size(args[2], 3, line_no)
            rest = args[3:]
            collide = "nocollide" not in rest
            invisible = "invisible" in rest
            rest = [a for a in rest if a not in ("nocollide", "invisible")]
            turn = 0
            if rest and "=" not in rest[0]:
                turn = _turn(rest.pop(0), line_no)
            opts = _options(rest, line_no)
            color = opts.pop("color", "#8a8478")
            if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
                raise LayoutError(f"line {line_no}: color '{color}' must be #rrggbb")
            try:
                lift = float(opts.pop("z", "0"))
            except ValueError:
                raise LayoutError(f"line {line_no}: z must be meters") from None
            if opts:
                raise LayoutError(f"line {line_no}: block: unknown option {sorted(opts)}")
            if not re.fullmatch(r"[A-Za-z0-9_]+", args[0]):
                raise LayoutError(f"line {line_no}: block name '{args[0]}' may have letters, digits and _ only")
            lay["markers"].append({"type": "block", "name": args[0], "pos": _pos(args[1], line_no), "size": size,
                                   "rot": turn, "color": color.lower(), "z": lift, "collide": collide,
                                   "invisible": invisible, "line": line_no})
        elif key == "lamp":
            # lamp u,v [z=<m above the floor>] [color=#rrggbb] [power=<n>] [range=<m>]   a hanging lantern with light
            opts = _options(args[1:], line_no)
            try:
                lift, power, reach = (float(opts.pop(k, d)) for k, d in (("z", "2.6"), ("power", "1"), ("range", "8")))
            except ValueError:
                raise LayoutError(f"line {line_no}: lamp: z, power and range must be numbers") from None
            color = opts.pop("color", "#ff7440")
            if opts or not args or not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
                raise LayoutError(f"line {line_no}: lamp u,v [z=<m>] [color=#rrggbb] [power=<n>] [range=<m>]")
            lay["markers"].append({"type": "lamp", "pos": _pos(args[0], line_no), "z": lift, "color": color.lower(),
                                   "power": power, "range": reach, "line": line_no})
        elif key == "conceal":
            # conceal u,v w,d [nocards]   tall plants that hide a crouched player from bots (CONCEAL_<n>).
            # nocards: no placeholder plant cards (real plant landmarks fill the box).
            cards = "nocards" not in args[2:]
            args = [a for a in args if a != "nocards"]
            if len(args) != 2:
                raise LayoutError(f"line {line_no}: conceal u,v w,d [nocards]")
            lay["markers"].append({"type": "conceal", "pos": _pos(args[0], line_no),
                                   "size": _size(args[1], 2, line_no), "cards": cards, "line": line_no})
        elif key == "pool":
            # pool u0,v0 u1,v1   a pool or basin: rim stones on the edges, water, a WATER_<n> zone
            if len(args) != 2:
                raise LayoutError(f"line {line_no}: pool u0,v0 u1,v1")
            lay["markers"].append({"type": "pool", "a": _pos(args[0], line_no), "b": _pos(args[1], line_no),
                                   "line": line_no})
        elif key == "channel":
            # channel u,v u,v [u,v ...] [ends=both|first|last|none]   a floor channel with running water
            ends = "both"
            pts = []
            for a in args:
                if a.startswith("ends="):
                    ends = a[5:]
                else:
                    pts.append(_pos(a, line_no))
            if len(pts) < 2 or ends not in ("both", "first", "last", "none"):
                raise LayoutError(f"line {line_no}: channel u,v u,v [u,v ...] [ends=both|first|last|none]")
            lay["markers"].append({"type": "channel", "points": pts, "ends": ends, "line": line_no})
        elif key == "skylight":
            # skylight c,r   no roof over this cell: a broken roof opening (roof_edge pieces)
            if len(args) != 1:
                raise LayoutError(f"line {line_no}: skylight c,r")
            lay["markers"].append({"type": "skylight", "cell": _cell(args[0], line_no), "line": line_no})
        elif key == "label":
            lay["markers"].append({"type": "label", "pos": _pos(args[0], line_no), "text": " ".join(args[1:]).replace("_", " "), "line": line_no})
        else:
            raise LayoutError(f"line {line_no}: unknown key '{key}'")
    if not lay["level"]:
        raise LayoutError("the layout has no 'level <id>' line")
    names = [m["name"] for m in lay["markers"] if m["type"] == "block"]
    twice = sorted({x for x in names if names.count(x) > 1})
    if twice:
        raise LayoutError(f"block names must be unique: {', '.join(twice)}")
    if not lay["rows"]:
        raise LayoutError("the layout has no grid")
    width = len(lay["rows"][0][1])
    cells = {}
    for r, (line_no, tokens) in enumerate(lay["rows"]):
        if len(tokens) != width:
            raise LayoutError(f"line {line_no}: {len(tokens)} cells, the first grid row has {width}")
        for c, tok in enumerate(tokens):
            cells[(c, r)] = _token(tok, line_no, lay["areas"])
    lay["cells"] = cells
    lay["width"], lay["height"] = width, len(lay["rows"])
    return lay


def _token(tok, line_no, areas):
    if len(tok) != 2:
        raise LayoutError(f"line {line_no}: cell '{tok}' must have 2 characters")
    if tok == "..":
        return {"kind": "void"}
    if tok == "##":
        return {"kind": "solid"}
    if tok == "~~":
        return {"kind": "deep"}
    area, h = tok[0], tok[1]
    if area not in areas:
        raise LayoutError(f"line {line_no}: cell '{tok}': area {area} has no 'area' line")
    if h in STAIR_DIRS:
        return {"kind": "stairs", "area": area, "dir": STAIR_DIRS[h]}
    if h not in HEIGHT_CHARS:
        raise LayoutError(f"line {line_no}: cell '{tok}': '{h}' is not a height (0-9, a-z) or stairs (^ > v <)")
    return {"kind": "floor", "area": area, "h": HEIGHT_CHARS.index(h)}


# --- plan -------------------------------------------------------------------

def _rotate(x, y, rot):
    r = rot % 360
    return {0: (x, y), 90: (-y, x), 180: (-x, -y), 270: (y, -x)}[r]


def _origin_for(local, world, rot):
    """Origin of a piece whose local rectangle (x0, y0, x1, y1) must cover the
    world rectangle after the turn `rot`."""
    pts = [_rotate(x, y, rot) for x in (local[0], local[2]) for y in (local[1], local[3])]
    rx0, ry0 = min(p[0] for p in pts), min(p[1] for p in pts)
    rx1, ry1 = max(p[0] for p in pts), max(p[1] for p in pts)
    if abs((rx1 - rx0) - (world[2] - world[0])) > 1e-6 or abs((ry1 - ry0) - (world[3] - world[1])) > 1e-6:
        raise LayoutError(f"internal: piece rectangle {local} at {rot} does not fit {world}")
    return world[0] - rx0, world[1] - ry0


class Planner:
    def __init__(self, lay, kit):
        self.lay, self.kit = lay, kit
        g = kit["grid"]
        self.tile, self.sub, self.story = g["tile"], g["sub"], g["story"]
        self.rows_per_story = round(self.story / self.sub)
        self.pieces = kit["pieces"]
        self.placements = []
        self.seed, self.worn = lay["seed"], lay["worn"]
        cheek = self.pieces["stairs_cheek"]["bounds"]
        self.cheek_width = round(cheek["max"][0] - cheek["min"][0], 4)
        self.wall_half = g["wallHalfThickness"]
        with open(MOVEMENT, encoding="utf-8") as f:
            mv = json.load(f)
        # The jump height of the player (jumpSpeed^2 / (2 gravity)).
        self.jump = mv["jumpSpeed"] ** 2 / (2 * mv["gravity"])

    # geometry helpers
    def cell_rect(self, c, r):
        t = self.tile
        return (c * t, -(r + 1) * t, (c + 1) * t, -r * t)

    def to_world(self, u, v):
        return u * self.tile, -v * self.tile

    def put(self, piece, local, world, z, rot=0, vary=False, area=None, why=""):
        x, y = _origin_for(local, world, rot)
        x, y, z = round(x, 4), round(y, 4), round(z, 4)
        name = pick_variant(self.pieces, piece, x, y, z, self.seed, self.worn) if vary else piece
        if name not in self.pieces:
            raise LayoutError(f"the kit has no piece '{name}'")
        self.placements.append({"piece": name, "x": x, "y": y, "z": z, "rot": rot % 360, "area": area, "why": why})
        return name

    def cell(self, c, r):
        return self.lay["cells"].get((c, r), {"kind": "void"})

    def area_of(self, cell):
        return self.lay["areas"].get(cell.get("area"))

    def theme_of(self, cell):
        a = self.area_of(cell)
        return (a and a["theme"]) or self.lay["theme"]

    # stairs
    def resolve_stairs(self):
        """Give each stair cell its run: base and top height (in sub-grid rows)."""
        cells = self.lay["cells"]
        seen = set()
        self.runs = []
        for (c, r), cell in sorted(cells.items(), key=lambda kv: (kv[0][1], kv[0][0])):
            if cell["kind"] != "stairs" or (c, r) in seen:
                continue
            d = cell["dir"]
            dc, dr = STEP[d]
            # walk back to the first cell of the chain
            sc, sr = c, r
            while self.cell(sc - dc, sr - dr).get("dir") == d and self.cell(sc - dc, sr - dr)["kind"] == "stairs":
                sc, sr = sc - dc, sr - dr
            chain = []
            k = 0
            while self.cell(sc + dc * k, sr + dr * k).get("dir") == d and self.cell(sc + dc * k, sr + dr * k)["kind"] == "stairs":
                chain.append((sc + dc * k, sr + dr * k))
                k += 1
            seen.update(chain)
            if len(chain) % 2:
                raise LayoutError(f"stairs at {chain[0]}: a run is 2 cells long, this chain has {len(chain)}")
            before = self.cell(sc - dc, sr - dr)
            last = chain[-1]
            after = self.cell(last[0] + dc, last[1] + dr)
            if before["kind"] != "floor":
                raise LayoutError(f"stairs at {chain[0]}: the cell before the bottom step must be a floor cell")
            base = before["h"]
            for i in range(0, len(chain), 2):
                run = {"cells": chain[i:i + 2], "dir": d, "base": base, "top": base + self.rows_per_story,
                       "area": cell["area"]}
                self.runs.append(run)
                for rc in run["cells"]:
                    cells[rc]["base"], cells[rc]["top"] = run["base"], run["top"]
                base = run["top"]
            if after["kind"] != "floor" or after["h"] != base:
                raise LayoutError(f"stairs at {chain[0]}: the cell after the top step must be a floor cell at height {base}"
                                  f" ({base * self.sub} m), it is {after}")

    def low(self, cell):
        return cell["h"] if cell["kind"] == "floor" else cell["base"]

    def high(self, cell):
        return cell["h"] if cell["kind"] == "floor" else cell["top"]

    def walkable(self, cell):
        return cell["kind"] in ("floor", "stairs")

    def roof_z(self, cell):
        """The underside of the roof of a roofed area: one story above the highest floor of the
        area, or the wall height of the area. One height for the whole area, so cells with
        different floors get no open step between their roofs (sky slits)."""
        area = self.area_of(cell)
        letter = cell["area"]
        if letter not in self._area_high:
            self._area_high[letter] = max(self.high(k) for k in self.lay["cells"].values()
                                          if self.walkable(k) and k["area"] == letter)
        return max(self._area_high[letter] * self.sub + self.story, area["wall"] * self.sub)

    def connected(self, a_pos, b_pos):
        """True when no wall stands between two walkable neighbor cells."""
        a, b = self.cell(*a_pos), self.cell(*b_pos)
        if not (self.walkable(a) and self.walkable(b)):
            return False
        kind = self.lay["openings"].get(frozenset((a_pos, b_pos)))
        if kind in OPENING_PIECES:
            return False  # a doorway, window or crawl hole is a wall piece with an opening
        return a["area"] == b["area"] or kind == "open"

    def plan(self):
        lay, sub, story, t = self.lay, self.sub, self.story, self.tile
        self.resolve_stairs()
        self._area_high = {}
        cells = lay["cells"]
        W, H = lay["width"], lay["height"]

        # 1. floors, terraces under raised cells, stairs
        for (c, r), cell in sorted(cells.items(), key=lambda kv: (kv[0][1], kv[0][0])):
            if cell["kind"] == "floor":
                rect = self.cell_rect(c, r)
                top = cell["h"] * sub
                if cell["h"] == 0:
                    self.put("floor", (0, 0, t, t), rect, 0.0, area=cell["area"], why="floor")
                z = top
                while z > 1e-6:
                    self.put("terrace", (0, 0, t, t), rect, z - story, vary=True, area=cell["area"], why="raised floor")
                    z -= story
        for run in self.runs:
            (c0, r0), (c1, r1) = run["cells"]
            a, b = self.cell_rect(c0, r0), self.cell_rect(c1, r1)
            world = (min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3]))
            base = run["base"] * sub
            self.put("stairs", (0, 0, t, 2 * t), world, base, ROT[run["dir"]], area=run["area"], why="stairs")
            for rc in run["cells"]:
                z = base
                while z > 1e-6:
                    self.put("terrace", (0, 0, t, t), self.cell_rect(*rc), z - story, vary=True, area=run["area"], why="under stairs")
                    z -= story
            # cheeks on open sides
            dc, dr = STEP[run["dir"]]
            for side in (-1, 1):
                # the side cells, perpendicular to the run
                pc, pr = (side, 0) if dc == 0 else (0, side)
                n0, n1 = (c0 + pc, r0 + pr), (c1 + pc, r1 + pr)
                nb = [self.cell(*n0), self.cell(*n1)]
                if not all(self.connected(rc, n) for rc, n in zip(run["cells"], (n0, n1))):
                    continue  # a wall stands there
                if any(n["kind"] == "floor" and n["h"] > run["base"] for n in nb):
                    continue  # a higher floor is the side
                if any(n["kind"] == "stairs" and n.get("dir") == run["dir"] and n.get("base") == run["base"] for n in nb):
                    continue  # a parallel run: the stairs tile side by side
                cw = self.cheek_width
                if dc == 0:
                    x = world[2] if pc > 0 else world[0] - cw
                    strip = (x, world[1], x + cw, world[3])
                else:
                    # grid row - 1 is north (+y)
                    y = world[3] if pr < 0 else world[1] - cw
                    strip = (world[0], y, world[2], y + cw)
                self.put("stairs_cheek", (0, 0, cw, 2 * t), strip, base, ROT[run["dir"]], vary=True, area=run["area"], why="stair cheek")

        # 2. edges: walls, doorways, low steps
        for (c, r), cell in sorted(cells.items(), key=lambda kv: (kv[0][1], kv[0][0])):
            for dc, dr in ((1, 0), (0, 1), (-1, 0), (0, -1)):
                n_pos = (c + dc, r + dr)
                other = self.cell(*n_pos)
                mine = self.walkable(cell)
                theirs = self.walkable(other)
                if not mine and not theirs:
                    continue
                # each edge once: from the walkable side with the smaller key, or the only walkable side
                if mine and theirs and (n_pos < (c, r)):
                    continue
                if not mine:
                    continue
                self.edge((c, r), cell, n_pos, other, dc, dr)

        # 3. roofs
        skylights = {tuple(m["cell"]) for m in lay["markers"] if m["type"] == "skylight"}
        for (c, r), cell in sorted(cells.items(), key=lambda kv: (kv[0][1], kv[0][0])):
            if (c, r) in skylights:
                if not (self.walkable(cell) and self.area_of(cell)["roof"]):
                    raise LayoutError(f"skylight {c},{r}: the cell must be a floor of an area with a roof")
                rect = self.cell_rect(c, r)
                for side in ("n", "s", "w", "e"):
                    self._inward("roof_edge", rect, side, self.roof_z(cell), cell["area"], "roof opening")
                continue
            if self.walkable(cell) and self.area_of(cell)["roof"]:
                # The roof sits on the walls: one story up, or at the wall height of the area.
                top = self.roof_z(cell)
                self.put("floor", (0, 0, t, t), self.cell_rect(c, r), top + 0.3,
                         area=cell["area"], why="roof")

        # 4. props
        for m in lay["markers"]:
            if m["type"] == "prop":
                x, y = self.to_world(*m["pos"])
                u, v = m["pos"]
                cell = self.cell(int(u // 1), int(v // 1))
                area = self.area_of(cell)
                z = self.floor_z(*m["pos"])
                if m["hang"]:
                    if not (area and area["roof"]):
                        raise LayoutError(f"line {m['line']}: 'hang' needs a cell in an area with a roof")
                    # The underside of the roof (see the roofs above).
                    z = self.roof_z(cell)
                z += m.get("z", 0.0)
                if m["piece"] not in self.pieces:
                    raise LayoutError(f"line {m['line']}: the kit has no piece '{m['piece']}'")
                # The prop takes the area of its cell, so it gets the theme of that area.
                self.placements.append({"piece": m["piece"], "x": round(x, 4), "y": round(y, 4), "z": round(z, 4),
                                        "rot": m["rot"] % 360, "area": cell.get("area"), "why": "prop"})
            elif m["type"] == "pool":
                self._pool(m)
            elif m["type"] == "channel":
                self._channel(m)
        self._bands()
        return self.result()

    def _inward(self, piece, rect, side, z, area, why):
        """A piece whose local -y faces into the cell `rect`, on the cell edge `side` (n s w e).
        Its local x runs 0..tile along the edge."""
        x0, y0, x1, y1 = rect
        origin, rot = {"n": ((x0, y1), 0), "s": ((x1, y0), 180),
                       "w": ((x0, y0), 90), "e": ((x1, y1), 270)}[side]
        self.placements.append({"piece": piece, "x": round(origin[0], 4), "y": round(origin[1], 4), "z": round(z, 4),
                                "rot": rot, "area": area, "why": why})

    def _bands(self):
        """Area option band=<rows>: the carved band on each wall of the area, at that height above the ground."""
        for (c, r), cell in sorted(self.lay["cells"].items(), key=lambda kv: (kv[0][1], kv[0][0])):
            area = self.area_of(cell) if self.walkable(cell) else None
            if not area or not area.get("band"):
                continue
            for side, (dc, dr) in (("n", (0, -1)), ("s", (0, 1)), ("w", (-1, 0)), ("e", (1, 0))):
                if not self.connected((c, r), (c + dc, r + dr)):
                    self._inward("band", self.cell_rect(c, r), side, area["band"] * self.sub, cell["area"], "carved band")

    def _pool(self, m):
        (u0, v0), (u1, v1) = m["a"], m["b"]
        (xa, ya), (xb, yb) = self.to_world(u0, v0), self.to_world(u1, v1)
        x0, x1, y0, y1 = min(xa, xb), max(xa, xb), min(ya, yb), max(ya, yb)
        sub = self.sub
        for length in (x1 - x0, y1 - y0):
            if abs(length / sub - round(length / sub)) > 1e-3 or length < 2 * sub - 1e-6:
                raise LayoutError(f"line {m['line']}: pool sides must be multiples of {sub} m (at least {2 * sub} m)")
        zs = {self.floor_z(u, v) for u in (u0 + 1e-3, u1 - 1e-3) for v in (v0 + 1e-3, v1 - 1e-3)}
        if len(zs) != 1:
            raise LayoutError(f"line {m['line']}: a pool needs one floor height")
        z = zs.pop()
        area = self.cell(int(min(u0, u1)), int(min(v0, v1))).get("area")
        for x, y in ((x0, y0), (x1, y0), (x0, y1), (x1, y1)):
            self.placements.append({"piece": "pool_corner", "x": round(x, 4), "y": round(y, 4), "z": z, "rot": 0,
                                    "area": area, "why": "pool"})
        nx, ny = round((x1 - x0) / sub), round((y1 - y0) / sub)
        for i in range(nx):   # south edge (water north, rot 0) and north edge (rot 180)
            self.placements.append({"piece": "pool_rim", "x": round(x0 + i * sub, 4), "y": round(y0, 4), "z": z,
                                    "rot": 0, "area": area, "why": "pool"})
            self.placements.append({"piece": "pool_rim", "x": round(x1 - i * sub, 4), "y": round(y1, 4), "z": z,
                                    "rot": 180, "area": area, "why": "pool"})
        for j in range(ny):   # west edge (water east, rot 270) and east edge (rot 90)
            self.placements.append({"piece": "pool_rim", "x": round(x0, 4), "y": round(y1 - j * sub, 4), "z": z,
                                    "rot": 270, "area": area, "why": "pool"})
            self.placements.append({"piece": "pool_rim", "x": round(x1, 4), "y": round(y0 + j * sub, 4), "z": z,
                                    "rot": 90, "area": area, "why": "pool"})
        m["world"] = {"min": [x0 + RIM_HALF, y0 + RIM_HALF, z], "max": [x1 - RIM_HALF, y1 - RIM_HALF, z + WATER_ZONE_TOP]}
        m["surface"] = round(z + WATER_SURFACE, 4)

    def _channel(self, m):
        pts = [self.to_world(*p) for p in m["points"]]
        z = self.floor_z(*m["points"][0])
        area = self.cell(int(m["points"][0][0]), int(m["points"][0][1])).get("area")
        sub, w = self.sub, CHANNEL_HALF
        dirs = []
        for (ax, ay), (bx, by) in zip(pts, pts[1:]):
            if abs(ax - bx) > 1e-6 and abs(ay - by) > 1e-6:
                raise LayoutError(f"line {m['line']}: channel segments must run north-south or east-west")
            dirs.append((int(math.copysign(1, bx - ax)) if abs(bx - ax) > 1e-6 else 0,
                         int(math.copysign(1, by - ay)) if abs(by - ay) > 1e-6 else 0))

        def put(piece, x, y, rot):
            self.placements.append({"piece": piece, "x": round(x, 4), "y": round(y, 4), "z": z, "rot": rot % 360,
                                    "area": area, "why": "channel"})
        for i, ((ax, ay), (bx, by)) in enumerate(zip(pts, pts[1:])):
            d = dirs[i]
            length = abs(bx - ax) + abs(by - ay)
            s0 = w if i > 0 else 0.0
            s1 = length - (w if i < len(dirs) - 1 else 0.0)
            n = max(1, math.ceil((s1 - s0) / sub - 1e-6))
            for k in range(n):
                s = min(s0 + k * sub, s1 - sub) if n > 1 else s0
                put("channel", ax + d[0] * s, ay + d[1] * s, DIR_ROT[d])
        for i in range(1, len(pts) - 1):
            a, b = dirs[i - 1], dirs[i]
            want = {(-a[0], -a[1]), b}
            for rot in (0, 90, 180, 270):
                if {_rotate(-1, 0, rot), _rotate(0, 1, rot)} == want:
                    put("channel_corner", pts[i][0], pts[i][1], rot)
                    break
            else:
                raise LayoutError(f"line {m['line']}: channel point {i + 1} must be a 90 degree bend")
        if m["ends"] in ("both", "first"):
            d = dirs[0]
            put("channel_end", pts[0][0], pts[0][1], DIR_ROT[(-d[0], -d[1])])
        if m["ends"] in ("both", "last"):
            put("channel_end", pts[-1][0], pts[-1][1], DIR_ROT[dirs[-1]])

    def edge(self, a_pos, a, b_pos, b, dc, dr):
        sub, story, t = self.sub, self.story, self.tile
        (c, r) = a_pos
        rect = self.cell_rect(c, r)
        # the edge line in world coordinates
        if dc != 0:  # vertical edge (runs north-south)
            x = rect[2] if dc > 0 else rect[0]
            line = ("v", x, rect[1], rect[3])
        else:
            y = rect[1] if dr > 0 else rect[3]
            line = ("h", y, rect[0], rect[2])
        kind = self.lay["openings"].get(frozenset((a_pos, b_pos)))
        if self.walkable(b) and self.connected(a_pos, b_pos):
            # open edge: low steps for a one-row height change between floors
            if a["kind"] == "floor" and b["kind"] == "floor" and abs(a["h"] - b["h"]) == 1:
                lo_pos, lo, hi = (a_pos, a, b) if a["h"] < b["h"] else (b_pos, b, a)
                lrect = self.cell_rect(*lo_pos)
                d = {(1, 0): "e", (-1, 0): "w", (0, 1): "s", (0, -1): "n"}
                step_dir = d[(dc, dr)] if lo is a else d[(-dc, -dr)]
                half = t / 2
                world = {"n": (lrect[0], lrect[3] - half, lrect[2], lrect[3]),
                         "s": (lrect[0], lrect[1], lrect[2], lrect[1] + half),
                         "e": (lrect[2] - half, lrect[1], lrect[2], lrect[3]),
                         "w": (lrect[0], lrect[1], lrect[0] + half, lrect[3])}[step_dir]
                self.put("steps_low", (0, 0, t, half), world, lo["h"] * sub, ROT[step_dir], area=lo["area"], why="low steps")
            return
        # The open edge of a quay or a deck: no wall, a player can fall into the deep water.
        # A roofed area (the hold of a ship) keeps its wall.
        if b["kind"] == "deep" and not self.area_of(a)["roof"]:
            return
        # a wall on this edge
        sides = [a] + ([b] if self.walkable(b) else [])
        z0 = min(self.low(s) for s in sides) * sub
        z1 = max(self.high(s) for s in sides) * sub + story
        # A floor at an end of the wall must not reach the wall top: the player would walk on the walls.
        if dc != 0:
            ends = [(c, r - 1), (c + dc, r - 1), (c, r + 1), (c + dc, r + 1)]
        else:
            ends = [(c - 1, r), (c - 1, r + dr), (c + 1, r), (c + 1, r + dr)]
        for e in (self.cell(*p) for p in ends):
            if self.walkable(e) and self.high(e) * sub + self.jump >= z1 - 1e-6:
                z1 = max(z1, self.high(e) * sub + story)
        # An area can ask for higher walls, so that a high floor does not look over them onto roofs.
        z1 = max([z1] + [self.area_of(s)["wall"] * sub for s in sides])
        # The walls of a roofed area reach its roof (one roof height for each area, see roof_z).
        z1 = max([z1] + [self.roof_z(s) for s in sides if self.area_of(s)["roof"]])
        if line[0] == "h":
            world = (line[2], line[1] - self.wall_half, line[3], line[1] + self.wall_half)
            rot = 0
        else:
            world = (line[1] - self.wall_half, line[2], line[1] + self.wall_half, line[3])
            rot = 90
        local = (0, -self.wall_half, t, self.wall_half)
        opening = OPENING_PIECES.get(kind)
        if opening:
            if not (a["kind"] == "floor" and b["kind"] == "floor"):
                raise LayoutError(f"{kind} {a_pos} {b_pos}: both cells must be floor cells")
            if kind == "window":
                if abs(a["h"] - b["h"]) > WINDOW_MAX_ROWS:
                    raise LayoutError(f"window {a_pos} {b_pos}: the floors differ by more than {WINDOW_MAX_ROWS} row:"
                                      " the higher floor must stay below the sill")
            elif a["h"] != b["h"]:
                raise LayoutError(f"{kind} {a_pos} {b_pos}: both cells must be floor cells at the same height")
        roofed = any(self.area_of(s)["roof"] for s in sides)
        z = z0
        first = True
        worn_top = False
        while z < z1 - 1e-6:
            # The opening is in the lowest wall piece: its base is the lower floor.
            piece = opening if (opening and first) else "wall"
            # A worn wall has a broken top. It is only the top piece of an open wall: under a wall
            # above, a roof or a cap, its notches would be holes to the sky.
            top = z + story >= z1 - 1e-6
            name = self.put(piece, local, world, z, rot, vary=(piece == "wall" and top and not roofed),
                            area=a.get("area"), why=WHY.get(piece, "wall"))
            worn_top = top and name != piece
            z += story
            first = False
        if not roofed and not worn_top:
            self.put("cap", local, world, z, rot, vary=True, area=a.get("area"), why="wall cap")

    def floor_z(self, u, v):
        c, r = int(u // 1), int(v // 1)
        cell = self.cell(c, r)
        if cell["kind"] == "floor":
            return cell["h"] * self.sub
        if cell["kind"] == "stairs":
            return cell["base"] * self.sub
        raise LayoutError(f"position {u},{v} is not on a floor cell")

    def result(self):
        lay, sub, story = self.lay, self.sub, self.story
        markers = []
        n = {"spawn": 0, "enemy": 0, "target": 0, "conceal": 0, "pool": 0, "weapon": 0, "crate": 0, "restore": 0, "ammo": 0, "tripod": 0, "npc": 0}
        for m in lay["markers"]:
            out = dict(m)
            out.pop("line", None)
            if m["type"] in ("spawn", "enemy", "weapon", "crate", "restore", "ammo", "tripod", "npc", "landmark", "prop", "label", "lamp"):
                x, y = self.to_world(*m["pos"])
                out["world"] = [round(x, 4), round(y, 4), round(self.floor_z(*m["pos"]), 4) if m["type"] != "label" else 0.0]
                if m["type"] in ("landmark", "lamp", "enemy", "npc", "weapon", "restore", "ammo"):
                    out["world"][2] = round(out["world"][2] + m.get("z", 0.0), 4)
            if m["type"] in n:
                n[m["type"]] += 1
                prefix = {"spawn": "SPAWN_PLAYER_", "enemy": "SPAWN_ENEMY_", "target": "ZONE_TARGET_",
                          "conceal": "CONCEAL_", "pool": "WATER_", "weapon": "WEAPON_", "crate": "CRATE_", "restore": "RESTORE_", "ammo": "AMMO_", "tripod": "TRIPOD_", "npc": "NPC_"}[m["type"]]
                out["object"] = f"{prefix}{n[m['type']]}"
            if m["type"] == "target":
                c0, r0, c1, r1 = m["cells"]
                a, b = self.cell_rect(c0, r1), self.cell_rect(c1, r0)
                z = self.floor_z(c0 + 0.5, r0 + 0.5)
                out["world"] = {"min": [a[0], a[1], z], "max": [b[2], b[3], z + story]}
            if m["type"] in ("block", "conceal"):
                x, y = self.to_world(*m["pos"])
                z = self.floor_z(*m["pos"])
                if m["type"] == "block":
                    w, dd, h = m["size"]
                    if m["rot"] in (90, 270):
                        w, dd = dd, w
                    elif m["rot"] not in (0, 180):  # the size before the turn, as in a level file (`yaw`)
                        out["turn"] = m["rot"]
                    z += m["z"]
                    out["object"] = f"block_{m['name']}"
                else:
                    (w, dd), h = m["size"], CONCEAL_HEIGHT
                out["world"] = {"min": [round(x - w / 2, 4), round(y - dd / 2, 4), round(z, 4)],
                                "max": [round(x + w / 2, 4), round(y + dd / 2, 4), round(z + h, 4)]}
            markers.append(out)
        if not any(m["type"] == "spawn" for m in markers):
            raise LayoutError("the layout has no 'spawn player' line")
        cells = []
        for (c, r), cell in sorted(lay["cells"].items(), key=lambda kv: (kv[0][1], kv[0][0])):
            cells.append({"c": c, "r": r, **cell})
        areas = []
        for letter, a in lay["areas"].items():
            members = [[c, r] for (c, r), cell in lay["cells"].items() if cell.get("area") == letter]
            areas.append({**a, "cells": members})
        rocks = []
        for r in lay["rocks"]:
            x, y = self.to_world(*r["pos"])
            z = self.floor_z(*r["pos"])
            w, d, h = r["size"]
            hx, hy = self.to_world(*r["hinge"])
            rocks.append({"id": r["id"], "min": [x - w / 2, y - d / 2, z], "max": [x + w / 2, y + d / 2, z + h], "hinge": [hx, hy, z],
                          "turn": r["turn"], "model": r["model"]})
        objects = []
        for o in lay["objects"]:
            x, y = self.to_world(*o["pos"])
            z = self.floor_z(*o["pos"]) + o["z"]
            w, d, h = o["size"]
            for need in o["needs"]:
                if need not in [other["id"] for other in lay["objects"]]:
                    raise LayoutError(f"line {o['line']}: the object '{o['id']}' needs '{need}', but no object has this id")
            objects.append({"id": o["id"], "kind": o["kind"], "min": [x - w / 2, y - d / 2, z], "max": [x + w / 2, y + d / 2, z + h], "needs": o["needs"], "any": o["any"]})
        for g in lay["goals"]:
            for i in g.get("objects", []):
                if i not in [o["id"] for o in objects]:
                    raise LayoutError(f"line {g['line']}: the goal names the object '{i}', but no object has this id")
            if g["type"] == "reach" and not any(m.get("object") == g["zone"] for m in markers):
                raise LayoutError(f"line {g['line']}: the goal names target {g['zone'].rsplit('_', 1)[1]}, but the layout has {n['target']} 'target' lines")
        if objects and lay["bends"]:
            raise LayoutError("a layout with a bend cannot have objects: their boxes cannot turn")
        goals = [{k: v for k, v in g.items() if k != "line"} for g in lay["goals"]]
        return {
            **({"rocks": rocks} if rocks else {}),
            **({"objects": objects} if objects else {}),
            **({"goals": goals} if goals else {}),
            "level": lay["level"], "kit": lay["kit"], "theme": lay["theme"], "seed": self.seed, "worn": self.worn,
            "grid": {"tile": self.tile, "sub": sub, "story": story, "width": lay["width"], "height": lay["height"]},
            "areas": areas, "cells": cells, "markers": markers,
            "openings": [{"cells": sorted(list(k)), "kind": v} for k, v in lay["openings"].items()],
            "placements": self.placements,
        }


def to_sim(x, y, z):
    return [round(x, 4), round(z, 4), round(-y, 4)]


def play_parts(plan):
    """The people, objects and goals of a plan, in the form of the level file. The grey version and the Blender build use it."""
    out = {}
    npcs = []
    for m in plan["markers"]:
        if m["type"] != "npc":
            continue
        npc = {"name": m["object"], "character": m["character"], "position": to_sim(*m["world"]), "yaw": round(math.radians(m["facing"]), 6)}
        for key in ("action", "pose"):
            if m.get(key):
                npc[key] = m[key]
        if m.get("say"):
            npc["talk"] = {"name": m["name"].replace("_", " "), "lines": [line.replace("_", " ") for line in m["say"].split("|")]}
        if m.get("protect"):
            npc["protect"] = {"reason": m["protect"]}
        if m["solid"]:
            npc["solid"] = True
        npcs.append(npc)
    if npcs:
        out["npcs"] = npcs
    if plan.get("objects"):
        out["objects"] = []
        for o in plan["objects"]:
            a, b = to_sim(*o["min"]), to_sim(*o["max"])
            out["objects"].append({"id": o["id"], "kind": o["kind"], "min": [min(a[i], b[i]) for i in range(3)], "max": [max(a[i], b[i]) for i in range(3)],
                                   **({"needs": o["needs"]} if o["needs"] else {}), **({"needsAny": o["any"]} if o["any"] else {})})
    if plan.get("goals"):
        out["goals"] = plan["goals"]
    return out


def collision(plan, kit):
    """The sim collision of a plan: the COL_ boxes of each placed piece, and the player spawns."""
    boxes = []
    for p in plan["placements"]:
        for box in kit["pieces"][p["piece"]]["boxes"]:
            pts = [_rotate(x, y, p["rot"]) for x in (box["min"][0], box["max"][0]) for y in (box["min"][1], box["max"][1])]
            x0, x1 = min(q[0] for q in pts) + p["x"], max(q[0] for q in pts) + p["x"]
            y0, y1 = min(q[1] for q in pts) + p["y"], max(q[1] for q in pts) + p["y"]
            z0, z1 = box["min"][2] + p["z"], box["max"][2] + p["z"]
            a, b = to_sim(x0, y0, z0), to_sim(x1, y1, z1)
            boxes.append({"kind": box["kind"], "min": [min(a[i], b[i]) for i in range(3)], "max": [max(a[i], b[i]) for i in range(3)]})
    concealment, water = [], []
    for m in plan["markers"]:
        if m["type"] == "pool":
            a, b = to_sim(*m["world"]["min"]), to_sim(*m["world"]["max"])
            water.append({"name": m["object"], "min": [round(min(a[i], b[i]), 4) for i in range(3)],
                          "max": [round(max(a[i], b[i]), 4) for i in range(3)]})
        if m["type"] not in ("block", "conceal"):
            continue
        lo, hi = m["world"]["min"], m["world"]["max"]
        a, b = to_sim(*lo), to_sim(*hi)
        box = {"min": [min(a[i], b[i]) for i in range(3)], "max": [max(a[i], b[i]) for i in range(3)]}
        if m["type"] == "block" and m["collide"]:
            boxes.append({"kind": "wall", **box, **({"yaw": round(math.radians(m["turn"]), 6)} if m.get("turn") else {})})
        elif m["type"] == "conceal":
            concealment.append({"name": m["object"], **box})
    spawns = []
    for m in plan["markers"]:
        if m["type"] == "spawn":
            x, y, z = m["world"]
            spawns.append({"position": to_sim(x, y, z), "yaw": round(math.radians(m["facing"]), 6)})
    out = {"id": plan["level"], "boxes": boxes, "spawns": spawns, "concealment": concealment}
    if water:
        out["water"] = water
    return out


def build(path):
    with open(path, encoding="utf-8") as f:
        lay = parse(f.read())
    kit = load_kit(lay["kit"])
    plan = Planner(lay, kit).plan()
    col = collision(plan, kit)
    if lay["deepwater"] is not None:
        col["deepWater"] = lay["deepwater"]
    bend = load_bend().of_layout(lay, plan["grid"]["tile"])
    if bend and any(m.get("turn") for m in plan["markers"] if m["type"] == "block"):
        raise LayoutError("a bent map takes only blocks with a turn of 0, 90, 180 or 270")
    if bend:
        plan["bend"] = {"bends": lay["bends"], "bendrow": lay["bendrow"], "height": lay["height"]}
        # The straight blocks first: the spawns below come from the bent markers.
        blocks = sum(1 for m in plan["markers"] if m["type"] == "block" and m["collide"])
        try:
            col["source"] = load_bend().bend_collision(col, bend, len(col["boxes"]) - blocks)
            load_bend().bend_plan(plan, bend)
        except load_bend().BendError as e:
            raise LayoutError(str(e)) from e
        col["spawns"] = [{"position": to_sim(*m["world"]), "yaw": round(math.radians(m["facing"]), 6)}
                         for m in plan["markers"] if m["type"] == "spawn"]
    return plan, col


def load_bend():
    """bend.py from this folder. `python3 -I` and Blender do not search it."""
    global _bend
    if _bend is None:
        spec = importlib.util.spec_from_file_location("kit_bend", os.path.join(os.path.dirname(os.path.abspath(__file__)), "bend.py"))
        _bend = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(_bend)
    return _bend


_bend = None


def _write(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1)
        f.write("\n")
    os.replace(tmp, path)


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("layout")
    ap.add_argument("--out", required=True, help="folder for plan.json and collision.json")
    args = ap.parse_args(argv)
    try:
        plan, col = build(args.layout)
    except LayoutError as e:
        print(f"{args.layout}: {e}", file=sys.stderr)
        return 1
    os.makedirs(args.out, exist_ok=True)
    _write(os.path.join(args.out, "plan.json"), plan)
    _write(os.path.join(args.out, "collision.json"), col)
    print(f"{plan['level']}: {len(plan['placements'])} pieces, {len(col['boxes'])} boxes, "
          f"{len(col['spawns'])} spawns -> {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
