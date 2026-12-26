"""The finished bridge with the escape pod, its round door and its panel. Run it with make.py:

    make("level_parts", "ship_bridge", "ship_bridge", "bridge")
    make("objects", "pod_door", "ship_bridge", "pod_door"), make("objects", "pod_start", "ship_bridge", "pod_start")

x goes east, y north (to the bow), z up: x = game x - 6, y = 12 - game z, z = game y - 4.5. The left and the right side
are mirrored at x 7.5. A diving bell: eight ribs run up the walls and meet in a round lamp. The front leans in.
`blocks()` prints the unseen walls for docs/levels/ship.layout. Use it after a change of PLAN or DESK.
"""
import math
import os
import random
import runpy

import bpy
from mathutils import Matrix, Vector

P = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "ship_parts.py"))
Ship, facing, upright, octagon, circle, inset, light = P["Ship"], P["facing"], P["upright"], P["octagon"], P["circle"], P["inset"], P["S"]["light"]
normal, miters = P["S"]["inward"], P["S"]["miters"]
ORIGIN = (6, -12, 4.5)
WEST, EAST, TOP, END = .25, 14.75, 4.0, 1.1
SIDE = [(0, .35), (.8, 0), (2.5, 0), (3.4, .45), (TOP, END)]
FRONT = [(0, .35), (.8, 0), (1.12, 0), (2.8, .45), (TOP, END)]
_right = [(10.95, .25), (11.75, 1.05), (11.75, 2.2), (11.3, 2.65), (11.3, 3.2), (11.75, 3.65), (12.2, 3.65), (12.6, 3.25), (13.85, 3.25), (EAST, 4.15), (EAST, 9.2), (12.7, 10.75), (9.8, 11.75)]
PLAN = _right + [(15 - x, y) for x, y in reversed(_right)]
BOW = [10, 11, 12, 13, 14]                          # the sides of the plan with the windows of the front
DESK = [(13.9, 9.84), (12.7, 10.75), (9.8, 11.75), (5.2, 11.75), (2.3, 10.75), (1.1, 9.84)]
HUB = Vector((7.5, 7.0))
ROUND, POD = 1.25, (14.75, 7.5)                     # the middle of the round door above the floor, and its place
move = lambda x, y, z: Matrix.Translation(Vector((x, y, z)))
flat = lambda radius, low=.03, n=16: [(x, max(low, y)) for x, y in circle(radius, n, 0, ROUND)]


def bridge():
    room, name = Ship(ORIGIN), "ship_bridge"
    room.profile = SIDE
    room.shell(PLAN, SIDE, ["wall"] * 4, floor="floor", ceiling="ceiling", sides=[k for k in range(len(PLAN)) if k not in BOW])
    room.shell(PLAN, FRONT, ["wall"] * 4, sides=BOW)
    west, east, south = facing((WEST, 0, 0), "e"), facing((EAST, 0, 0), "w"), facing((0, .25, 0), "n")
    for side in BOW:
        front_windows(room, side)
    room.window(6.9, 1.68, 2.9, 1.35, west, cut=.34, reveal="steel_dark")
    capsule = pod(room)
    room.doorway(facing((7.5, .25, 0), "n"), mat="orange")

    ribs(room)
    desk = console(room)
    chart = table(room, 7.5, 4.2)
    chair(room, 10.5, 9.0, -19, True)
    chair(room, 4.5, 9.0, 19, False)
    room.crate(11.2, 4.9, 1.2, 1.0, 1.1, 12, 2)

    # --- vents, handles, channels, traces of the mechanic
    foot = lambda line, side: P["slope_foot"](line, side)
    room.vent(-5.0, .39, .9, .42, foot(EAST, "w"))
    for y in (5.4, 8.3):
        room.vent(y, .39, 1.0, .42, foot(WEST, "e"))
    for x in (4.75, 10.25):
        room.vent(-x, .39, .8, .42, foot(.25, "n"))
    lean = lambda line, side: facing((line, 0, 2.5) if side in "ew" else (0, line, 2.5), side, math.degrees(math.atan2(.45, .9)))
    for y in (5.4, 8.4):
        room.vent(y, .5, 1.1, .5, lean(WEST, "e"))
    room.vent(-5.3, .5, 1.1, .5, lean(EAST, "w"))
    room.handle(-4.55, 1.5, .9, east)
    room.handle(5.15, 1.5, .9, west)
    room.handle(8.65, 1.5, .9, west)
    room.handle(1.62, 1.5, .8, facing((3.25, 0, 0), "e"))
    room.handle(-1.62, 1.5, .8, facing((11.75, 0, 0), "w"))
    room.framed(-10.2, 1.62, south, -5, .56)
    room.snapshot(-4.75, 1.5, south, 1, 7)
    room.grate(1.05, 6.7, 3.6, 90)
    room.grate(7.5, 1.35, 3.6)
    room.grate(7.5, 9.7, 4.0)

    # --- growth and lamps
    eggs, orbs, main = Ship(ORIGIN), [], []
    reef(room, eggs, 3.3, 6.2)
    for k, (x, y, h) in enumerate(((13.35, 4.0, .75), (4.0, 1.35, .6), (1.15, 8.95, .55))):
        glass = Ship(ORIGIN)
        room.orb(x, y, h, glass, 720 + k, .12)
        room.orb(x + (.3 if k else -.32), y + (.08 if k else -.2), h * .55, glass, 730 + k, .08)
        orbs.append(glass)
    hub = Ship(ORIGIN)
    crown(room, hub)
    main.append(hub)
    glass = Ship(ORIGIN)
    room.ceiling_light(7.5, 1.95, 1.6, glass, top=TOP)
    main.append(glass)
    growth(room, west, east, south)

    room.build("bridge", name)
    for kind, group in (("main", main), ("orb", orbs), ("nest", [eggs]), ("desk", desk), ("chart", [chart]), ("path", [path(room)]), *((f"pod_{key}", [glass]) for key, glass in capsule.items())):
        for k, one in enumerate(group):
            one.build(f"LAMP_bridge_{kind}_{k + 1}", name)
    charm(name)
    at = lambda *p: Vector(ORIGIN) + Vector(p)
    light("LIGHT_bridge_middle", name, at(7.5, 6.3, 2.3), "#e6cf9c", 2.6, 8)
    light("LIGHT_bridge_front", name, at(7.5, 9.9, 2.2), "#8fc4ae", 2.2, 8)
    light("LIGHT_bridge_pod", name, at(12.2, 7.2, 1.9), "#e8d3a8", 1.8, 6)


# --- the walls --------------------------------------------------------------------------------------------------------

def front_windows(room, side):
    """Two rows on one side of the bow: a high one, and one above it that leans in more."""
    rings = {k: inset(PLAN, FRONT[k][1]) for k in (2, 3, 4)}
    n = normal(PLAN[side], PLAN[(side + 1) % len(PLAN)])
    for low, h, middle, cut in ((2, 1.4, .89, .3), (3, .92, .66, .22)):
        (z0, in0), (z1, in1) = FRONT[low], FRONT[low + 1]
        a, b, c, d = (Vector(v) for v in (rings[low][side], rings[low][side + 1], rings[low + 1][side + 1], rings[low + 1][side]))
        base = (a + b) / 2
        frame = facing((*base, z0), math.degrees(math.atan2(n.y, n.x)), math.degrees(math.atan2(in1 - in0, z1 - z0)))
        right = Vector((-n.y, n.x))
        off = ((c + d) / 2 - base).dot(right) * .5
        wide = min((a - b).length, (c - d).length)
        room.window(off, middle, wide - .56, h, frame, cut=min(cut, (wide - .56) / 3.5), reveal="steel_dark")


def ribs(room):
    """Eight ribs up the corners of the bell to the round lamp, and an arch where the entrance begins."""
    into = miters(PLAN)
    for i in range(9, 17):
        profile = FRONT if 10 <= i <= 15 else SIDE
        v, m = Vector(PLAN[i]), into[i]
        points = [Vector((*(v + m * by), h)) for h, by in profile]
        way = HUB - Vector(points[-1][:2])
        points.append(Vector((*(HUB - way.normalized() * .8), TOP)))
        flat_in = Vector((*m.normalized(), 0))
        ups = []
        for a, b in zip(points, points[1:]):
            d = b - a
            ups.append(flat_in * d.z - Vector((0, 0, 1)) * math.hypot(d.x, d.y) * (1 if d.x * m.x + d.y * m.y > 0 else -1))
        room.strut(points, ups, .15, .2, "cream", "steel_light")
        if i in (10, 15):       # here the straight wall and the leaning front meet
            at = lambda h, by: Vector((*(v + m * by), h))
            room.face([at(1.12, 0), at(2.8, .45), at(TOP, END), at(3.4, .45), at(2.5, 0)], "wall", toward=(7.5, 6, 2))
        mid = points[2].lerp(points[3], .5) if i in (9, 16) else points[1]
        side = facing((*(Vector(mid[:2]) + m.normalized() * .2), 0), math.degrees(math.atan2(m.y, m.x)))
        room.bolts([(0, h) for h in ((1.0, 1.5, 2.0) if i in (9, 16) else (.95,))], side, .032)
    arch = [(11.4, 0), (11.75, .8), (11.75, 2.5), (11.3, 3.4), (10.65, TOP), (4.35, TOP), (3.7, 3.4), (3.25, 2.5), (3.25, .8), (3.6, 0)]
    room.beam(arch, .28, .2, facing((0, 2.45, 0), "s"), "cream", .06, "steel_light")


def crown(room, glass):
    """The lamp where the ribs meet: a ring with bolts, and a glass with bars."""
    at = move(HUB.x, HUB.y, TOP) @ Matrix.Rotation(math.pi, 4, "X")
    room.ring(circle(1.0, 12), circle(.66, 12), -.02, .3, at, "steel_light", .05, "steel_dark")
    room.bolts(circle(.83, 12), at @ move(0, 0, .3), .035)
    glass.lathe([(.68, .1), (.5, .2), (.25, .26), (0, .28)], at, "glass_warm", 12)
    for k in range(4):
        a = k * math.pi / 4
        c, s = math.cos(a), math.sin(a)
        room.tube([at @ Vector((c * r, s * r, h)) for r, h in ((-.7, .24), (-.35, .31), (0, .33), (.35, .31), (.7, .24))], .02, "steel_dark", 5, False)


# --- the furniture ---------------------------------------------------------------------------------------------------

def console(room):
    """One desk along the whole front. Its screens are dark until the power is back. Gives the glass of each part."""
    into = miters(DESK, False)
    section = [(.8, 0), (.8, .68), (1.08, .72), (1.08, .82), (.78, .88), (.36, 1.22), (.0, 1.24)]
    mats = ["steel", "steel_dark", "steel_light", "steel_light", "steel_dark", "steel_light"]
    room.sweep(DESK, section, mats, "steel_light")
    glasses, rng = [], random.Random(12)
    for i in range(len(DESK) - 1):
        a, b, n = Vector(DESK[i]), Vector(DESK[i + 1]), normal(DESK[i], DESK[i + 1])
        turn, mid, right = math.degrees(math.atan2(n.y, n.x)), (a + b) / 2, Vector((-n.y, n.x))
        # Local x is right for a person who looks at the desk
        ends = sorted((Vector(DESK[k]) + into[k] * .78 - mid).dot(right) for k in (i, i + 1))
        panel = facing((*(mid + n * .78), .88), turn, -math.degrees(math.atan2(.42, .34)))
        body = facing((*(mid + n * .8), 0), turn)
        top = facing((*(mid + n * 1.05), .82), turn, -90 + math.degrees(math.atan2(.06, .3)))
        glass = Ship(ORIGIN)
        controls(room, glass, panel, top, ends[0] + .1, ends[1] - .1, rng)
        count = max(1, round((ends[1] - ends[0]) / .85))
        for k in range(count):
            x = ends[0] + (k + .5) * (ends[1] - ends[0]) / count
            if k % 3 == 1:
                room.vent(x, .36, .56, .36, body, 5)
            else:
                room.plate(x, .37, .66, .48, body, "cream" if k % 2 else "paint_teal", .06, .02)
        glasses.append(glass)
    # a cup, a book, a radio with an antenna
    cup = upright((8.9, 10.86, .87))
    room.lathe([(.045, 0), (.05, .1), (.042, .1), (.04, .02), (0, .02)], cup, "red", 8)
    room.box((.2, .28, .04), upright((6.2, 10.8, .86), 14), "leather", .01)
    room.box((.17, .24, .02), upright((6.21, 10.8, .9), 5), "paper", .004)
    return glasses


def screen(room, glass, x, y, w, h, frame, which):
    """A screen with a frame. which: 0 the chart, 1 the radar, 2 text, 3 curves."""
    outer, inner = [[(px + x, py) for px, py in octagon(a, b, c, y=y - b / 2)] for a, b, c in ((w, h, .035), (w - .05, h - .05, .022))]
    room.ring(outer, inner, 0, .035, frame, "steel_light", .01, "black")
    u0, v0 = (which % 2) * .5 + .02, (which // 2) * .5 + .02
    uv = [(u0 + .46 * (px - x + w / 2) / w, v0 + .46 * (py - y + h / 2) / h) for px, py in inner]
    glass.face([frame @ Vector((*p, .012)) for p in inner], "screens", uv, toward=frame @ Vector((x, y, 9)))


def dial(room, glass, x, y, r, frame, which, mat="steel_light"):
    room.ring(circle(r, 12, x, y), circle(r * .84, 12, x, y), 0, .04, frame, mat, .012, "black")
    u0, v0 = (which % 2) * .5 + .25, (which // 2) * .5 + .25
    points = circle(r * .85, 12, x, y)
    glass.face([frame @ Vector((*p, .015)) for p in points], "screens", [(u0 + .235 * (px - x) / r / .85, v0 + .235 * (py - y) / r / .85) for px, py in points], toward=frame @ Vector((x, y, 9)))


def controls(room, glass, panel, top, x0, x1, rng):
    """Screens, buttons, levers and dials from left to right, as many as fit."""
    kinds, x, k = (("radar", .5), ("keys", .34), ("text", .46), ("levers", .3), ("curves", .44), ("dials", .2), ("keys", .34)), x0, rng.randrange(7)
    row = []
    while x + kinds[k % 7][1] <= x1 + .001:
        row.append((kinds[k % 7][0], kinds[k % 7][1]))
        x += kinds[k % 7][1]
        k += 1
    gap = (x1 - x) / max(1, len(row))
    x = x0
    square = lambda cx, cy, w, h: [(cx - w / 2, cy - h / 2), (cx + w / 2, cy - h / 2), (cx + w / 2, cy + h / 2), (cx - w / 2, cy + h / 2)]
    for kind, wide in row:
        c = x + (wide + gap) / 2
        if kind == "radar":
            dial(room, glass, c, .27, .2, panel, 1)
        elif kind == "text":
            screen(room, glass, c, .28, .4, .34, panel, 2)
        elif kind == "curves":
            screen(room, glass, c, .28, .38, .3, panel, 3)
        elif kind == "keys":
            room.prism(octagon(wide - .04, .4, .03, y=.07), 0, .01, panel @ move(c, 0, 0), "steel")
            for m in range(4):
                for n in range(5):
                    mat = rng.choice(("cream", "cream", "steel_dark", "teal", "orange", "red"))
                    room.prism(square(c - .105 + m * .07, .13 + n * .07, .046, .046), .01, .028, panel, mat)
        elif kind == "levers":
            for m in (-1, 0, 1):
                room.prism(square(c + m * .08, .27, .03, .3), 0, .012, panel, "black")
                p = panel @ Vector((c + m * .08, .2 + .07 * rng.randrange(3), 0))
                out = panel.to_3x3() @ Vector((0, 0, 1))
                room.tube([p, p + out * .09], .01, "steel_light", 4, False)
                room.tube([p + out * .08, p + out * .12], .022, "orange" if m else "red", 6)
        else:
            for n in (.15, .38):
                dial(room, glass, c, n, .085, panel, 3, "orange")
        if kind in ("radar", "text"):        # a keyboard on the desk below
            room.prism(octagon(.4, .17, .02, y=.05), 0, .025, top @ move(c, 0, 0), "steel_dark", bevel=.006)
            for n in range(3):
                room.prism(square(c, .085 + n * .05, .35, .036), .025, .036, top, "cream")
        x += wide + gap


def table(room, x, y):
    """The round chart table. Cover, and the place of the charges."""
    at, glass = upright((x, y, 0)), Ship(ORIGIN)
    room.lathe([(.62, 0), (.62, .08), (.42, .16), (.42, .66)], at, "steel", 8)
    room.lathe([(.42, .66), (.62, .76), (.98, .8)], at, "steel_dark", 8)
    room.lathe([(.98, .8), (1.0, .82), (1.0, .95), (.95, 1.0), (.82, 1.0)], at, "steel_light", 8)
    room.lathe([(.82, 1.0), (.79, .975)], at, "black", 8)
    points = circle(.8, 8, x, y)
    glass.face([(*p, .978) for p in points], "screens", [(.25 + .24 * (px - x) / .8, .25 + .24 * (py - y) / .8) for px, py in points], toward=(x, y, 9))
    for k in range(8):
        turn = k * 45
        side = facing((x + .925 * math.cos(math.radians(turn)), y + .925 * math.sin(math.radians(turn)), 0), turn)
        if k % 2:
            room.prism(octagon(.42, .11, .02, y=.83), 0, .02, side, "orange", "steel_dark", .008)
        else:
            for n in range(4):
                room.prism(circle(.022, 6, -.12 + n * .08, .885), 0, .02, side, ("red", "cream", "teal", "cream")[n])
        low = facing((x + .39 * math.cos(math.radians(turn)), y + .39 * math.sin(math.radians(turn)), 0), turn)
        room.plate(0, .4, .24, .36, low, "cream", .04, .015, False)
    return glass


def chair(room, x, y, turn, blanket):
    """A pilot seat. It looks along y before the turn."""
    at = upright((x, y, 0), turn)
    room.lathe([(.34, 0), (.34, .05), (.2, .1), (.1, .14), (.1, .36), (.2, .42)], at, "steel_dark", 8)
    room.box((.62, .62, .1), at @ move(0, .02, .4), "steel_light", .04)
    room.cushion((.58, .58, .17), at @ move(0, .02, .47), "leather", .02, 6)
    back = at @ move(0, -.27, .5) @ Matrix.Rotation(math.radians(9), 4, "X")
    room.box((.62, .12, .84), back @ move(0, -.05, 0), "steel_light", .05)
    room.cushion((.54, .74, .14), back @ move(0, .0, .41) @ Matrix.Rotation(math.radians(-90), 4, "X"), "leather", 0, 6)
    room.box((.4, .13, .22), back @ move(0, -.03, .88), "leather", .05)
    for s in (-1, 1):
        room.box((.09, .12, .3), at @ move(s * .36, -.14, .42), "steel_dark", .02)
        room.box((.11, .5, .07), at @ move(s * .36, .02, .71), "orange", .025)
    if blanket:
        before, room.smooth = room.smooth, True
        fold = [(.07, .3), (.08, .7), (.06, 1.02), (.0, 1.13), (-.1, 1.13), (-.17, 1.0), (-.18, .6), (-.2, .22)]
        for k in range(6):      # six bands beside each other, with a wave
            wave = lambda n, m: .018 * math.sin(m * 2.1 + n * .5)
            for n, (p, q) in enumerate(zip(fold, fold[1:])):
                x0, x1 = -.29 + k * .087, -.29 + (k + 1) * .087
                loop = [back @ Vector(v) for v in ((x0, p[0] + wave(n, k), p[1]), (x1, p[0] + wave(n, k + 1), p[1]), (x1, q[0] + wave(n + 1, k + 1), q[1]), (x0, q[0] + wave(n + 1, k), q[1]))]
                room.face(loop, "wool_dark")
                room.face(loop[::-1], "wool_dark")
        room.smooth = before


# --- the escape pod --------------------------------------------------------------------------------------------------

def pod(room):
    """The inside of the pod, and its round frame in the wall of the bridge. A small dark cave with a red lamp behind the
    seat, warm screens in front of it and the light of the planet in the window. Everything for a long trip is strapped to the walls.
    Something grows in the corner behind the seat. Gives the glass of its lamps."""
    x0, x1, y0, y1, c = 15.25, 17.75, 6.0, 9.0, .55
    plan = [(x0 + c, y0), (x1 - c, y0), (x1, y0 + c), (x1, y1 - c), (x1 - c, y1), (x0 + c, y1), (x0, y1 - c), (x0, y0 + c)]
    frame, north, south, east = facing((*POD, 0), "w"), facing((0, y1, 0), "s"), facing((0, y0, 0), "n"), facing((x1, 0, 0), "w")
    room.cut(flat(1.4, .01), frame, 1.2, 1.2, only=("wall",))        # before the walls of the pod are there
    profile = [(0, .15), (.5, 0), (2.0, 0), (2.8, .5)]
    room.shell(plan, profile, ["steel_dark", "dark_wall", "dark_wall"], floor="steel_dark", ceiling="dark_ceiling", panel=1.0)
    for only in ("dark_wall", "steel_dark"):
        room.cut(flat(1.4, .01), frame, -.4, .97, only=(only,))       # not deeper: the inner ring ends there
    room.ring(flat(1.68, 0), flat(1.3), -.6, .36, frame, "orange", .05, "steel_light")
    turned = lambda o: [(-x, y) for x, y in o][::-1]
    room.ring(turned(flat(1.43, .01)), turned(flat(1.3)), .6, 1.03, frame @ Matrix.Rotation(math.pi, 4, "Y"), "steel", .04)
    room.ring(flat(1.5, .02), flat(1.36), .36, .4, frame, "steel_dark", .01)
    room.bolts([p for p in circle(1.59, 16, 0, ROUND) if p[1] > .3], frame @ move(0, 0, .36), .035)

    # --- the window, and the ribs of the shell
    hole = [(px + 16.5, py) for px, py in octagon(1.4, .85, .28, y=1.07)]
    room.cut(hole, north, .3, .3, only=("dark_wall",))
    room.ring(inset(hole, -.13), inset(hole, .02), -.02, .1, north, "orange", .035, "steel_dark")
    room.niche(hole, .4, north, "steel_dark")
    room.bolts_on(inset(hole, -.065), north @ move(0, 0, .1), .3, .018)
    into = miters(plan)
    for i in range(8):
        if i in (6, 7):         # the round door is here
            continue
        v, m = Vector(plan[i]), into[i]
        points = [Vector((*(v + m * by), h)) for h, by in profile] + [Vector((16.5 + (v.x - 16.5) * .22, 7.5 + (v.y - 7.5) * .22, 2.8))]
        flat_in = Vector((*m.normalized(), 0))
        ups = [flat_in * (q - p).z - Vector((0, 0, 1)) * math.hypot((q - p).x, (q - p).y) * (1 if (q - p).x * m.x + (q - p).y * m.y > 0 else -1) for p, q in zip(points, points[1:])]
        room.strut(points, ups, .055, .075, "steel_light", "steel_dark", .02)

    # --- padding: nobody breaks a bone when the pod turns
    wall = lambda k: facing((*((Vector(plan[k]) + Vector(plan[(k + 1) % 8])) / 2), 0), math.degrees(math.atan2(*reversed(normal(plan[k], plan[(k + 1) % 8])))))
    stand = lambda f, x, y: f @ move(x, y, -.02)
    pads = [(stand(south, -16.5 + sx * .33, y), .62) for sx in (-1, 1) for y in (.86, 1.42)] + [(stand(wall(1), 0, y), .6) for y in (.86, 1.42)] + [(stand(wall(7), 0, y), .6) for y in (.86, 1.42)]
    for at, wide in pads:
        for row in (-.137, .137):       # firm rolls, sewn to a plate
            room.prism(octagon(wide, .262, .05, y=row - .131), 0, .11, at, "pad", "pad", .05)
        for s in (-1, 1):
            room.prism(circle(.02, 6, s * wide * .25), .02, .05, at, "steel_light")

    glasses = {"desk": Ship(ORIGIN), "red": Ship(ORIGIN), "egg": Ship(ORIGIN), "strip": Ship(ORIGIN)}
    pod_seat(room)
    pod_desk(room, glasses["desk"], north)
    supplies(room, glasses["strip"], east, wall(3))
    pod_life(room, glasses, wall)
    return glasses


def pod_seat(room):
    """A deep seat with wings, a harness and a head rest. It looks north, to the window."""
    at = upright((16.5, 6.85, 0))
    room.prism(octagon(.86, .84, .16, .16, y=-.42), 0, .12, at, "steel_dark", bevel=.03)
    room.lathe([(.3, .12), (.22, .2), (.22, .26), (.34, .32)], at, "steel", 8)
    room.box((.8, .8, .12), at @ move(0, 0, .3), "steel_light", .05)
    room.cushion((.66, .68, .22), at @ move(0, .03, .36), "leather", .03, 7)
    back = at @ move(0, -.31, .38) @ Matrix.Rotation(math.radians(6), 4, "X")
    room.box((.8, .14, 1.12), back @ move(0, -.06, 0), "steel_light", .06)
    for z, h in ((.24, .4), (.61, .36)):
        room.cushion((.56, h, .2), back @ move(0, .02, z) @ Matrix.Rotation(math.radians(-90), 4, "X"), "leather", 0, 6)
    room.cushion((.4, .24, .18), back @ move(0, .03, .95) @ Matrix.Rotation(math.radians(-90), 4, "X"), "pad", 0, 6)
    for s in (-1, 1):
        room.prism([(0, .1), (.3, .1), (.36, .3), (.2, 1.05), (.0, 1.12)], -.035, .035, facing((16.5 + s * .4, 6.52, .36), "e"), "steel_light", "steel_dark", .015, True)
        room.box((.12, .46, .08), at @ move(s * .4, .06, .64), "leather", .03)
        room.box((.07, .07, .3), at @ move(s * .4, .2, .38), "steel_dark", .015)
        room.strip([at @ Vector((s * x, y, z)) for x, y, z in ((.13, -.19, 1.36), (.14, -.15, 1.05), (.12, -.13, .82), (.05, -.02, .64), (.03, .06, .6))], .065, "orange", (1, 0, 0))
        room.strip([at @ Vector((s * x, y, z)) for x, y, z in ((.3, -.1, .6), (.16, .02, .61), (.05, .06, .605))], .055, "orange", (0, 1, 0))
    room.lathe([(.05, 0), (.05, .02), (.03, .035), (0, .035)], at @ move(0, .07, .6), "steel_light", 8)


def pod_desk(room, glass, north):
    """The controls below the window and above it: screens, keys, a stick with two handles, one red lever."""
    side = facing((16.5, 0, 0), "w")         # local x is -y
    outline = [(-8.98, .02), (-8.3, .02), (-8.22, .6), (-8.12, .64), (-8.12, .7), (-8.4, .73), (-8.86, 1.0), (-8.98, 1.0)]
    room.prism(outline, -.78, .78, side, "steel_light", "steel_dark", .015, True)
    front = facing((16.5, 8.27, 0), "s", -7)
    for s in (-1, 1):
        room.plate(s * .48, .33, .44, .4, front, "paint_teal", .06, .03)
    room.vent(0, .33, .4, .36, front, 5)
    panel = facing((16.5, 8.4, .73), "s", -math.degrees(math.atan2(.46, .27)))
    dial(room, glass, 0, .27, .21, panel, 1, "orange")
    screen(room, glass, -.44, .28, .38, .32, panel, 2)
    screen(room, glass, .44, .28, .38, .32, panel, 3)
    square = lambda cx, cy, w, h: [(cx - w / 2, cy - h / 2), (cx + w / 2, cy - h / 2), (cx + w / 2, cy + h / 2), (cx - w / 2, cy + h / 2)]
    rng = random.Random(3)
    for s in (-1, 1):
        for n in range(6):
            room.prism(square(s * .7, .1 + n * .07, .05, .046), 0, .026, panel, rng.choice(("cream", "red", "teal", "orange")))
        for n in range(4):
            room.prism(square(s * .235, .1 + n * .1, .03, .05), 0, .02, panel, ("cream", "steel_light")[n % 2])
    # the stick
    room.lathe([(.1, 0), (.1, .03), (.05, .06), (.035, .1)], upright((16.5, 8.25, .7)), "steel_dark", 8)
    room.tube([(16.5, 8.25, .76), (16.5, 8.17, .95)], .028, "steel_light", 6)
    room.tube([(16.27, 8.13, 1.06), (16.27, 8.15, .94), (16.34, 8.17, .92), (16.66, 8.17, .92), (16.73, 8.15, .94), (16.73, 8.13, 1.06)], .028, "black", 6)
    # the lever that lets the ship go
    room.prism(square(0, .1, .1, .2), 0, .012, facing((17.0, 8.32, .71), "s", -84), "black")
    room.tube([(17.0, 8.25, .7), (17.0, 8.16, .9)], .02, "steel_light", 6)
    room.tube([(16.94, 8.155, .92), (17.06, 8.155, .92)], .035, "red", 7)
    # above the window: a flat box with switches, and a row of small lamps
    top = facing((16.5, 9.0, 2.0), "s", math.degrees(math.atan2(.5, .8)))
    room.prism(octagon(1.3, .46, .1, y=.22), 0, .1, top, "steel_dark", "steel", .03)
    on = top @ move(0, 0, .1)
    for n in range(9):
        room.prism(square(-.5 + n * .125, .55, .05, .05), 0, .02, on, "steel_light")
        p = on @ Vector((-.5 + n * .125, .55, .015))
        room.tube([p, on @ Vector((-.5 + n * .125, .55 + (.03 if n % 3 else -.03), .06))], .01, "orange" if n % 3 == 0 else "cream", 4)
        glass.prism(circle(.018, 6, -.5 + n * .125, .43), 0, .012, on, "bulb")
    screen(room, glass, 0, .315, .5, .13, on, 2)


def supplies(room, glass, east, corner):
    """The wall across the door: a rack with everything for some weeks, and two bottles of air in the corner beside it."""
    x0, x1, deep = -8.4, -6.6, .34            # local x is -y
    steel = lambda ax, ay, bx, by, z: room.tube([east @ Vector((ax, ay, z)), east @ Vector((bx, by, z))], .022, "steel_light", 6, False)
    for x in (x0, x1):
        for z in (.03, deep):
            steel(x, .06, x, 2.02, z)
    levels = (.12, .72, 1.3, 1.86)
    for y in levels:
        room.prism([(x0, y - .03), (x1, y - .03), (x1, y), (x0, y)], 0, deep, east, "steel", "steel_dark", .01)
        steel(x0, y + .1, x1, y + .1, deep)
    put = lambda x, y, z=deep / 2, turn=0: east @ move(x, y, z) @ Matrix.Rotation(math.radians(-90), 4, "X") @ Matrix.Rotation(math.radians(turn), 4, "Z")
    # lowest: water, and a box with tools
    for k, x in enumerate((-8.18, -7.86)):
        at = put(x, levels[0], turn=(-4, 5)[k])
        room.box((.27, .25, .42), at, "canister", .05)
        room.tube([at @ Vector(p) for p in ((-.07, 0, .41), (-.07, 0, .48), (.07, 0, .48), (.07, 0, .41))], .016, "canister", 5, False)
        room.lathe([(.035, .41), (.035, .455), (0, .46)], at @ move(-.02, -.09, 0), "red", 8)
    at = put(-7.2, levels[0])
    room.box((.78, .27, .3), at, "orange", .04)
    room.box((.8, .29, .05), at @ move(0, 0, .2), "steel_dark", .015)
    for s in (-1, 1):
        room.box((.07, .03, .09), at @ move(s * .22, -.15, .17), "steel_light", .008)
    room.tube([at @ Vector(p) for p in ((-.12, 0, .3), (-.12, 0, .36), (.12, 0, .36), (.12, 0, .3))], .014, "black", 5, False)
    # middle: first aid, tins, a lamp
    at = put(-8.1, levels[1], turn=3)
    room.box((.46, .22, .32), at, "aid", .04)
    face = at @ facing((0, -.112, 0), "s")
    room.prism(octagon(.24, .24, .06, y=.04), 0, .008, face, "cream")
    for w, h in ((.06, .17), (.17, .06)):
        room.prism([(-w / 2, .16 - h / 2), (w / 2, .16 - h / 2), (w / 2, .16 + h / 2), (-w / 2, .16 + h / 2)], .008, .014, face, "aid")
    rng = random.Random(4)
    for n, (x, z, y) in enumerate(((-7.72, .22, 0), (-7.57, .2, 0), (-7.42, .23, 0), (-7.65, .21, .145), (-7.49, .2, .145), (-7.6, .09, 0), (-7.45, .09, 0))):
        at = put(x, levels[1] + y, z)
        room.lathe([(.066, 0), (.066, .14), (.056, .135), (0, .135)], at, "steel_light", 9)
        room.lathe([(.068, .025), (.068, .115)], at, ("red", "paper", "teal", "orange")[n % 4], 9)
    at = put(-7.1, levels[1])
    room.lathe([(.09, 0), (.09, .05), (.05, .07), (.05, .2), (.09, .22), (.09, .25), (0, .27)], at, "orange", 8)
    glass.lathe([(.062, .07), (.07, .13), (.062, .2)], at, "bulb", 8)
    room.tube([at @ Vector(p) for p in ((-.08, 0, .24), (-.06, 0, .36), (.06, 0, .36), (.08, 0, .24))], .01, "steel_dark", 4, False)
    room.box((.2, .2, .08), put(-6.8, levels[1], turn=8), "leather", .02)
    room.box((.17, .18, .05), put(-6.8, levels[1] + .08, turn=-6), "paint_teal", .01)
    # upper: a helmet, a blanket roll
    at = put(-8.12, levels[2], turn=205)
    before, room.smooth = room.smooth, True
    room.lathe([(.16, 0), (.18, .04), (.2, .14), (.2, .24), (.16, .35), (.09, .41), (0, .43)], at, "white", 12)
    room.smooth = before
    room.lathe([(.185, 0), (.2, .02), (.2, .06), (.175, .08)], at, "orange", 12)
    visor = [at @ Vector((.212 * math.cos(a), .212 * math.sin(a), z)) for z in (.12, .29) for a in (math.radians(d) for d in range(40, 141, 20))]
    for k in range(5):
        room.face([visor[k], visor[k + 1], visor[k + 7], visor[k + 6]], "black", away=at @ Vector((0, 0, .2)))
    for k, (x, y, mat) in enumerate(((-7.45, .13, "quilt"), (-7.45, .33, "wool_dark"))):
        roll = east @ move(x, levels[2] + y - (.02 if k else 0), .18) @ Matrix.Rotation(math.radians(90), 4, "Y")
        room.smooth = True
        room.lathe([(0, -.36), (.1, -.355), (.12, -.33), (.115, 0), (.12, .33), (.1, .355), (0, .36)] if k == 0 else [(0, -.3), (.08, -.295), (.095, -.27), (.095, .27), (.08, .295), (0, .3)], roll, mat, 11)
        room.smooth = False
        for s in (-1, 1):
            room.lathe([(.124 if k == 0 else .1, s * .2 - .02), (.124 if k == 0 else .1, s * .2 + .02)], roll, "leather", 11)
    room.box((.22, .16, .3), put(-6.85, levels[2]), "red", .03)          # flares
    for k in range(3):
        room.lathe([(.022, .28), (.022, .4), (0, .41)], put(-6.91 + k * .06, levels[2]), "orange", 6)
    # on top: a long roll and a rope
    roll = east @ move(-7.7, levels[3] + .11, .15) @ Matrix.Rotation(math.radians(90), 4, "Y")
    room.lathe([(0, -.5), (.1, -.5), (.1, .5), (0, .5)], roll, "canvas", 9)
    for s in (-.3, .3):
        room.lathe([(.106, s - .025), (.106, s + .025)], roll, "orange", 9)
    # a net of straps holds it all
    for a, b in (((x0, .5), (x1, .2)), ((x0, .24), (x1, .62)), ((x0, 1.02), (x1, .84)), ((x0, .86), (x1, 1.12)), ((x0, 1.62), (x1, 1.44)), ((x0, 1.42), (x1, 1.7))):
        room.strip([east @ Vector((a[0], a[1], deep + .02)), east @ Vector(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, deep + .035)), east @ Vector((b[0], b[1], deep + .02))], .045, "strap", (0, 0, 1))
    # the lamp over the rack
    at = east @ move(-7.5, 2.13, .12)
    room.prism(octagon(1.5, .1, .03, y=-.05), -.12, .1, at, "steel_dark", bevel=.02)
    glass.face([at @ Vector(p) for p in ((-.68, -.052, -.02), (.68, -.052, -.02), (.68, -.052, .08), (-.68, -.052, .08))], "bulb", toward=at @ Vector((0, -9, 0)))
    # air: two bottles in the corner, with a hose and a mask
    for k, x in enumerate((-.17, .17)):
        at = corner @ move(x, .16, .16) @ Matrix.Rotation(math.radians(-90), 4, "X")
        room.lathe([(.1, 0), (.13, .04), (.13, .92), (.1, 1.02), (.045, 1.07), (.045, 1.12)], at, "orange", 10)
        room.lathe([(.133, .7), (.133, .82)], at, "cream", 10)
        room.lathe([(.05, 1.12), (.05, 1.18), (0, 1.19)], at, "steel_light", 8)
        room.lathe([(.055, -.015), (.055, .015)], at @ move(0, -.07, 1.15) @ Matrix.Rotation(math.radians(90), 4, "X"), "red", 8)
    for y in (.42, .98):
        room.prism([(-.36, y), (.36, y), (.36, y + .07), (-.36, y + .07)], .27, .3, corner, "steel_dark", bevel=.01)
    room.smooth = True
    room.tube([corner @ Vector(p) for p in ((.17, 1.33, .16), (.2, 1.5, .24), (.08, 1.62, .22), (-.05, 1.5, .24), (-.08, 1.36, .34), (-.03, 1.22, .36))], .02, "black", 6)
    room.lathe([(.035, 0), (.075, .03), (.085, .09), (.07, .12)], corner @ move(-.03, 1.2, .33), "pad", 9)
    room.smooth = False


def pod_life(room, glasses, wall):
    """Lamps, cables, things of the mechanic, and the first growth."""
    up = lambda x, y: move(x, y, 2.8) @ Matrix.Rotation(math.pi, 4, "X")
    room.ring(circle(.42, 8), circle(.3, 8), -.02, .07, up(16.5, 7.5), "orange", .02, "steel_dark")
    room.face([up(16.5, 7.5) @ Vector((*p, .02)) for p in circle(.31, 8)], "steel_dark", toward=(16.5, 7.5, 0))
    room.cage_lamp(16.95, 6.75, glasses["red"], 2.78)
    # cables along the ceiling, and one that came loose
    for path, r, mat in (([(15.95, 6.6, 2.72), (15.95, 8.3, 2.72), (16.2, 8.7, 2.45)], .03, "black"), ([(16.03, 6.6, 2.73), (16.03, 8.2, 2.73), (16.3, 8.6, 2.5)], .02, "red"),
                         ([(17.05, 8.6, 2.5), (17.02, 8.2, 2.42), (17.0, 7.7, 2.38), (16.98, 7.3, 2.5), (16.95, 7.05, 2.76)], .018, "black"), ([(17.12, 8.6, 2.5), (17.1, 8.1, 2.3), (17.1, 7.8, 2.26), (17.05, 7.3, 2.48), (17.0, 7.0, 2.76)], .014, "red")):
        room.smooth = True
        room.tube(path, r, mat, 6)
        room.smooth = False
    # handles beside the door, an extinguisher, notes
    for k, s in ((5, 1), (7, -1)):
        room.handle(.18 * s, 1.35, .7, wall(k), out=.1)
    at = wall(5) @ move(-.14, .2, .13) @ Matrix.Rotation(math.radians(-90), 4, "X")
    room.lathe([(.07, 0), (.09, .03), (.09, .42), (.06, .5), (.03, .52), (.03, .57)], at, "red", 9)
    room.box((.05, .14, .04), at @ move(0, -.03, .57), "steel_dark", .01)
    room.tube([at @ Vector(p) for p in ((0, .03, .56), (.1, -.02, .5), (.11, -.02, .25))], .014, "black", 5)
    desk = facing((0, 9.0, 0), "s")
    room.snapshot(17.36, 1.62, desk @ move(-.12, 0, 0), 0, 8, .012)
    room.snapshot(15.8, 1.5, desk, 1, -7, .012)
    # floor: a mat, boots, a cup that rolled away
    room.grate(16.5, 7.75, 1.3)
    for x, turn in ((17.12, 14), (17.3, -8)):
        at = upright((x, 6.95, 0), turn)
        room.box((.12, .3, .1), at, "leather", .03)
        room.box((.12, .14, .3), at @ move(0, -.08, .02), "leather", .035)
        room.box((.13, .32, .03), at, "black", .01)
    room.lathe([(.045, 0), (.05, .1), (.042, .1), (.04, .02), (0, .02)], move(16.0, 7.45, .05) @ Matrix.Rotation(math.radians(90), 4, "X") @ Matrix.Rotation(.7, 4, "Y"), "red", 8)
    # --- the stowaway: a root from behind the seat, and one egg
    room.profile = [(0, .15), (.5, 0), (2.0, 0), (2.8, .5)]
    for n, (k, x, long) in enumerate(((1, .22, 3.2), (1, .02, 2.1), (0, .62, 2.6), (2, -.82, 1.5))):
        room.vine(wall(k), x, 1300 + n, long, .038, "skin" if n == 1 else "root", 2)
    room.mound(17.2, 6.5, .4, 1310, "barnacles", .07)
    room.mound(16.95, 6.32, .28, 1311, "skin", .06)
    room.barnacles(17.35, 6.75, upright((0, 0, 0)), 1312, 6, .16)
    room.barnacles(.1, 1.9, wall(1), 1313, 7, .16)
    room.stalks(17.25, 6.45, 1314, 7, .6, .22)
    egg = glasses["egg"]
    egg.smooth = room.smooth = True
    for x, y, r in ((17.2, 6.52, .13), (17.02, 6.38, .08)):
        egg.lathe([(0, 0), (r * .62, r * .2), (r * .95, r * .75), (r, r * 1.15), (r * .86, r * 1.75), (r * .5, r * 2.3), (0, r * 2.5)], upright((x, y, .05)), "egg", 9)
        for n in range(4):
            a = n * math.tau / 4 + x
            dx, dy = math.cos(a), math.sin(a)
            room.tube([(x + dx * r * 1.8, y + dy * r * 1.8, .02), (x + dx * r * 1.2, y + dy * r * 1.2, .1), (x + dx * r * .98, y + dy * r * .98, .05 + r)], [.025, .028, .006], "root", 5, False)
    egg.smooth = room.smooth = False


def charm(name):
    """A knitted fish on a string. It hangs beside the window and swings when nobody touches it."""
    fish = Ship(ORIGIN)
    pivot = Vector((16.95, 8.45, 2.42))
    fish.tube([pivot, pivot - Vector((0, 0, .26))], .005, "straw", 4, False)
    at = Matrix.Translation(pivot - Vector((0, 0, .33))) @ Matrix.Rotation(math.radians(90), 4, "Y")
    fish.smooth = True
    fish.lathe([(0, -.11), (.035, -.09), (.06, -.03), (.055, .03), (.025, .085), (.012, .1)], at, "wool_dark", 8, 1.0)
    fish.smooth = False
    p = pivot - Vector((0, 0, .33))
    fish.strip([p + Vector((.09, 0, 0)), p + Vector((.17, 0, .0))], [.02, .12], "wool_light", (0, 0, 1))
    for s in (-1, 1):
        fish.prism(circle(.014, 6), 0, .008, facing((p.x - .065, p.y + s * .045, p.z + .015), "n" if s > 0 else "s"), "black")
    obj = fish.build("charm_fish", name, tuple(pivot))
    hook = bpy.data.objects.new("SWING_pod_fish", None)
    hook.location, hook.empty_display_size = obj.location, .1
    hook["swing"], hook["period"] = 7.0, 3.1
    bpy.data.collections[name].objects.link(hook)
    obj.parent, obj.location = hook, (0, 0, 0)


def path(room):
    """The way to the pod: a plate with stripes and two strips of light. Gives the glass."""
    glass = Ship(ORIGIN)
    x0, x1 = 12.5, 14.3
    room.face([(x0, 6.55, .006), (x1, 6.55, .006), (x1, 8.45, .006), (x0, 8.45, .006)], "steel_dark", toward=(13, 7, 9))
    for k in range(6):
        a = x0 + .1 + k * .29
        room.face([(a, 6.65, .011), (a + .12, 6.65, .011), (a + .12, 8.35, .011), (a, 8.35, .011)], "steel_light", toward=(13, 7, 9))
    for y in (6.4, 8.6):
        at = upright(((x0 + x1) / 2, y, 0))
        outer, inner = octagon(x1 - x0 + .1, .26, .06, y=-.13), octagon(x1 - x0 - .06, .13, .03, y=-.065)
        room.ring(outer, inner, 0, .06, at, "orange", .02, "steel_dark")
        glass.face([at @ Vector((*p, .045)) for p in inner], "bulb", toward=(x0, y, 9))
    return glass


# --- the aliens ------------------------------------------------------------------------------------------------------

def reef(room, glass, x, y):
    """A bank of their growth, as high as a chest: cover. Glowing eggs lie on it."""
    rng = random.Random(9)
    room.mound(x, y, 1.05, 700, "barnacles", .12)
    room.smooth = glass.smooth = True
    lumps = ((-.36, .05, .44, .92), (.3, .08, .47, 1.02), (-.02, -.18, .4, .78), (.62, -.12, .26, .55), (-.68, -.1, .25, .6), (.02, .3, .4, .86))
    for k, (dx, dy, r, h) in enumerate(lumps):
        at = upright((x + dx, y + dy, 0), rng.uniform(0, 90))
        room.lathe([(r * 1.12, 0), (r * 1.0, h * .25), (r * 1.06, h * .5), (r * .86, h * .78), (r * .5, h * .95), (0, h)], at, ("skin", "barnacles", "root")[k % 3], 9, rng.uniform(.8, 1))
    for dx, dy, z, r in ((-.33, .05, .86, .19), (.02, .02, .8, .15), (.34, .06, .96, .22), (.6, -.14, .5, .12), (-.66, -.12, .55, .13), (.08, -.3, .68, .12)):
        at = upright((x + dx, y + dy, z)) @ Matrix.Rotation(rng.uniform(-.2, .2), 4, "X")
        glass.lathe([(r * .5, 0), (r * .95, r * .6), (r, r * 1.05), (r * .84, r * 1.6), (r * .45, r * 2.05), (0, r * 2.2)], at, "egg", 9)
        for n in range(4):
            a = n * math.tau / 4 + dx
            c, s = math.cos(a), math.sin(a)
            room.tube([at @ Vector((c * r * 1.7, s * r * 1.7, -.12)), at @ Vector((c * r * 1.15, s * r * 1.15, .04)), at @ Vector((c * r * .97, s * r * .97, r * .9))], [.035, .035, .008], "root", 5, False)
    room.smooth = glass.smooth = False
    for k in range(7):
        a = k * math.tau / 7
        room.stalks(x + math.cos(a) * .85, y + math.sin(a) * .6, 740 + k, 5, 1.15, .2)
    for k in range(6):
        a = k * math.tau / 6 + .4
        room.barnacles(x + math.cos(a) * .95, y + math.sin(a) * .75, upright((0, 0, 0)), 750 + k, 5, .16)


def growth(room, west, east, south):
    """The most of all rooms. The doors, the windows, the desk and the way to the pod stay free."""
    rng = random.Random(505)
    wall = lambda a, b: facing((*((Vector(a) + Vector(b)) / 2), 0), math.degrees(math.atan2(*reversed(normal(a, b)))))
    # the walls: (frame, places along it, thickness)
    rows = ((west, (4.3, 4.6, 4.95, 8.75, 9.05), .08), (east, (-4.3, -4.7, -9.15), .08), (wall(PLAN[8], PLAN[9]), (-.4, -.1, .25), .1), (wall(PLAN[16], PLAN[17]), (-.45, -.15, .1, .4), .1),
            (wall(PLAN[7], PLAN[8]), (-.35, .0, .35), .09), (wall(PLAN[17], PLAN[18]), (-.35, -.05, .3), .1), (south, (-4.3, -4.9, -5.4, -5.8, -9.3, -9.7, -10.6), .075),
            (facing((3.25, 0, 0), "e"), (1.2, 1.9), .08), (facing((11.75, 0, 0), "w"), (-1.25, -1.95), .08), (wall(PLAN[4], PLAN[5]), (0,), .08), (wall(PLAN[20], PLAN[21]), (0, .2), .08))
    n = 0
    for frame, places, radius in rows:
        for x in places:
            room.vine(frame, x, 800 + n, rng.uniform(3.4, 5.2), radius * rng.uniform(.8, 1.25), "skin" if n % 4 == 1 else "root", 6)
            n += 1
    # over the ribs of the front, between the windows: a root and leaves
    into = miters(PLAN)
    for k, i in enumerate((10, 11, 12, 13, 14, 15)):
        v, m = Vector(PLAN[i]), into[i].normalized()
        side = Vector((-m.y, m.x))
        for s in ((-1, 1) if i in (11, 14, 15) else (1,)):
            points = [Vector((*(v + into[i] * by + m * .2 + side * s * (.1 + .05 * math.sin(h * 3 + k))), h)) for h, by in ((1.2, .02), (1.7, .16), (2.3, .32), (2.8, .45), (3.3, .72), (3.9, 1.0))]
            room.smooth = True
            room.tube(points, [.03, .045, .05, .06, .07, .08], "skin" if k % 3 == 1 else "root", 6)
            room.smooth = False
            room.kelp(points[2:] * 2, 850 + k * 2 + s, .5, broad=1.2)
    # the ceiling
    roof = move(0, 0, TOP) @ Matrix.Rotation(math.pi, 4, "X")
    spots = ((3.3, 6.6, .85), (2.4, 4.9, .6), (4.4, 9.4, .7), (10.7, 9.3, .7), (12.6, 5.0, .75), (11.0, 6.5, .5), (5.6, 4.6, .55), (9.6, 3.7, .6), (5.2, 1.6, .6), (9.9, 1.5, .55), (7.4, 10.1, .5), (2.0, 7.9, .5))
    for k, (x, y, size) in enumerate(spots):
        room.mound(x, -y, size, 900 + k, "barnacles" if k % 3 else "skin", .16, roof)
        room.mound(x + size * .3, -y + size * .2, size * .4, 920 + k, "polyps", .22, roof)
        room.barnacles(x - size * .4, -y, roof, 940 + k, 6, .2)
        low = 1.5 if abs(x - 7.5) > 3.6 else .95      # nobody has to look through leaves in the middle
        room.kelp([(x + rng.uniform(-size, size) * .8, y + rng.uniform(-size, size) * .8, TOP - .03) for _ in range(int(10 + 16 * size))], 960 + k, low, broad=1.7)
    # the floor
    ground = ((13.5, 4.1, .65), (12.7, 3.8, .45), (1.4, 4.2, .75), (2.3, 3.7, .5), (.95, 9.0, .5), (.8, 5.6, .4), (4.1, 1.2, .6), (10.9, 1.1, .5), (4.6, 7.4, .45), (11.9, 5.6, .4), (5.9, 7.0, .35), (9.3, 6.2, .3), (12.0, 9.2, .4), (2.6, 9.0, .4), (5.9, 2.4, .3), (3.4, 9.6, .6), (11.7, 9.5, .55), (6.6, 10.1, .4), (8.8, 9.9, .35), (2.2, 6.9, .55), (4.3, 5.4, .5), (13.9, 5.9, .3))
    for k, (x, y, size) in enumerate(ground):
        room.mound(x, y, size, 1000 + k, ("barnacles", "kelp", "barnacles", "skin")[k % 4], .05 + .05 * size)
        room.barnacles(x + size * .4, y - size * .3, upright((0, 0, 0)), 1020 + k, 5, .15)
        if k % 3 == 0:
            room.mound(x - size * .3, y + size * .15, size * .35, 1040 + k, "polyps", .12)
        if k < 8:
            room.stalks(x, y, 1060 + k, int(5 + size * 12), .7 + size, size * .7)
    for k, (frame, x, y) in enumerate(((west, 4.9, 1.2), (east, -4.4, 1.9), (south, -5.0, 1.9), (south, -9.9, 2.1), (south, -10.6, 1.1), (west, 8.8, 2.1))):
        room.barnacles(x, y, frame, 1080 + k, 8, .24)
    # roots that crawl over the desk and down to the floor
    for k, (a, b, seed) in enumerate(((2.0, 4.1, 0), (4.9, 6.0, 2), (10.6, 12.4, 4), (12.9, 13.3, 6))):
        for n in range(3):
            x = a + (b - a) * n / 2
            i = next(i for i in range(5) if DESK[i + 1][0] <= x)
            (xa, ya), (xb, yb) = DESK[i], DESK[i + 1]
            m, base = normal(DESK[i], DESK[i + 1]), Vector((x, ya + (yb - ya) * (x - xa) / (xb - xa)))
            wave = lambda t: .1 * math.sin(t * 5 + seed + n)
            along = Vector((-m.y, m.x))
            points = [Vector((*(base + m * d + along * wave(t)), z)) for t, (d, z) in enumerate(((.06, 1.5), (.12, 1.27), (.38, 1.25), (.6, 1.06), (.82, .9), (1.12, .84), (1.12, .5), (1.05, .1), (1.5, .03)))]
            room.smooth = True
            room.tube(points, [.03, .045, .05, .05, .045, .045, .05, .05, .015], "skin" if n == 1 else "root", 6)
            room.smooth = False
            room.kelp([points[5], points[5], points[6]], 1200 + k * 5 + n, .5)
            room.barnacles(points[8].x, points[8].y, upright((0, 0, 0)), 1230 + k * 5 + n, 5, .18)
    # leaves over the crate
    room.mound(11.2, 4.9, .38, 1100, "kelp", .06, move(0, 0, 1.1))
    room.barnacles(11.35, 4.8, move(0, 0, 1.1), 1101, 6, .18)
    room.kelp([(11.2 + dx, 4.9 + dy, 1.14) for dx, dy in ((-.5, -.55), (-.2, -.57), (.1, -.55), (.35, -.45), (-.66, .1), (-.66, -.2))], 1102, .7)


# --- the door and the panel ------------------------------------------------------------------------------------------

def pod_door():
    """A round white hatch. It rolls to the south into the wall."""
    leaf, name = Ship(), "pod_door"
    for side in ("s", "n"):
        at = facing((0, 0, 0), side)
        before, leaf.faces = leaf.faces, []
        leaf.lathe([(1.29, 0), (1.29, .05), (1.24, .09), (1.02, .09), (.99, .06), (.94, .06), (.91, .1), (.0, .1)], at, "white", 16)
        pane = circle(.22, 10, 0, .36)
        leaf.cut(pane, at, .5, .05)
        leaf.faces += before
        on = at @ move(0, 0, .1)
        leaf.niche(pane, .1, on, "steel_dark")
        leaf.ring(circle(.3, 10, 0, .36), circle(.21, 10, 0, .36), -.01, .06, on, "steel_light", .02, "steel_dark")
        leaf.bolts(circle(.255, 5, 0, .36), on @ move(0, 0, .06), .018)
        leaf.bolts(circle(1.13, 12), at @ move(0, 0, .09), .035)
        leaf.prism(octagon(.78, .3, .1, y=-.46), 0, .03, on, "orange", "steel_dark", .015)
        leaf.tube([on @ Vector(v) for v in ((-.26, -.31, .02), (-.26, -.31, .1), (.26, -.31, .1), (.26, -.31, .02))], .03, "steel_dark", 6, False)
        for s in (-1, 1):
            leaf.prism([(s * .62 - .035, -.2), (s * .62 + .035, -.2), (s * .62 + .035, .3), (s * .62 - .035, .3)], 0, .02, on, "state_light", bevel=.006)
    leaf.build("MOVE_door", name, move=[-2.75, 0, 0], turn=[0, -122, 0]).location = (0, 0, ROUND)


def pod_start():
    """The panel that starts the pod: a white post with an orange head and one big button. Its front looks to -y."""
    body, name = Ship(), "pod_start"
    body.box((.62, .4, .06), upright((0, .02, 0)), "steel_dark", .02)
    body.box((.44, .28, .82), upright((0, .05, .05)), "white", .05)
    body.prism(octagon(.26, .42, .05, y=.22), 0, .015, facing((0, -.09, 0), "s"), "orange", "steel_dark", .008)
    # the head: a wedge that leans to the player
    side = facing((0, 0, 0), "e")
    body.prism([(-.24, .8), (.24, .8), (.24, 1.15), (.12, 1.15), (-.24, .92)], -.33, .33, side, "orange", "orange", .03, True)
    lean = facing((0, -.24, .92), "s", -math.degrees(math.atan2(.36, .23)))
    top = lean @ move(0, .215, 0)
    body.lathe([(.17, 0), (.17, .03), (.13, .05), (.12, .02)], top, "steel_dark", 10)
    body.lathe([(.115, .01), (.115, .06), (.09, .085), (0, .09)], top, "state_light", 10)
    for s in (-1, 1):
        body.prism([(s * .25 - .03, .06), (s * .25 + .03, .06), (s * .25 + .03, .36), (s * .25 - .03, .36)], 0, .012, lean, "white", bevel=.004)
        body.tube([lean @ Vector((s * .2, .08, 0)), lean @ Vector((s * .2, .08, .09)), lean @ Vector((s * .2, .35, .09)), lean @ Vector((s * .2, .35, 0))], .014, "steel_light", 5, False)
    body.build("pod_start_body", name)


# --- the unseen walls ------------------------------------------------------------------------------------------------

def blocks():
    out = []
    def add(name, x, y, w, d, h, turn=0, z=0, look="invisible"):
        out.append(f"block {name} {(6 + x) / 3:.4f},{(12 - y) / 3:.4f} {w:.2f},{d:.2f},{h}" + (f" z={z}" if z else "") + (f" {turn:.0f}" if round(turn) % 180 else "") + f" {look}")
    def wall(name, a, b, high):
        a, b = Vector(a), Vector(b)
        n, m = normal(a, b), (a + b) / 2
        turn = math.degrees(math.atan2(b.y - a.y, b.x - a.x)) % 180
        add(name, *(m - n * .2), (b - a).length + .1, .4, high, turn)
    for k in (0, 8, 10, 11, 12, 13, 14, 16, 24):
        wall(f"bri_wall_{k}", PLAN[k], PLAN[k + 1], 4)
    for s, x in (("e", lambda v: v), ("w", lambda v: 15 - v)):
        add(f"bri_post_{s}1", x(11.65), 2.93, .7, .55, 4)
        add(f"bri_post_{s}2", x(11.97), 3.33, .45, .65, 4)
        add(f"bri_frame_{s}", x(8.6), .46, .3, .42, 2.85)
    for y in (5.99, 9.01):
        add(f"bri_ring_{'s' if y < 7 else 'n'}", 14.6, y, .34, .34, 2.4)
    add("bri_ceiling", 7.5, 7.5, 15, 9, .2, z=TOP)
    add("bri_ceiling_s", 7.5, 1.5, 9, 3, .2, z=TOP)
    for i in range(5):
        a, b = Vector(DESK[i]), Vector(DESK[i + 1])
        n, m = normal(a, b), (a + b) / 2
        add(f"console_{i + 1}", *(m + n * .5), (b - a).length - (.1 if i in (0, 4) else .35), 1.0, 1.1, math.degrees(math.atan2(b.y - a.y, b.x - a.x)) % 180, look="color=#566a70")
    add("seat_l", 4.5, 9.0, .75, .8, 1.3, 19, look="color=#8a5a44")
    add("seat_r", 10.5, 9.0, .75, .8, 1.3, 161, look="color=#8a5a44")
    add("chart_table", 7.5, 4.2, 1.5, 1.5, 1.0, look="color=#8a6f52")
    add("chart_table_b", 7.5, 4.2, 1.5, 1.5, 1.0, 45)
    add("reef", 3.3, 6.2, 1.5, .95, 1.05, look="color=#3f7a52")
    add("crate_bridge", 11.2, 4.9, 1.2, 1.0, 1.1, 12, look="color=#94826a")
    return out
