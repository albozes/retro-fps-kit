"""The finished engine room, the reactor and its couplings. Run it with make.py:

    make("level_parts", "ship_engine", "ship_engine", "engine")
    make("objects", "reactor", "ship_engine", "reactor"), make("objects", "coupling", "ship_engine", "coupling")

x goes east, y north, z up: x = game x, y = 51 - game z, z = game y. The lower floor is z 0, the gallery z 4.5.
"""
import math
import os
import random
import runpy

from mathutils import Matrix, Vector

P = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "ship_parts.py"))
Ship, facing, upright, octagon, circle, inset, light = P["Ship"], P["facing"], P["upright"], P["octagon"], P["circle"], P["inset"], P["S"]["light"]
slope_foot, LOCKER = P["slope_foot"], P["LOCKER"]
ORIGIN = (0, -51, 0)
DECK, TOP = 4.5, 9
WEST, EAST, SOUTH, NORTH = 3.25, 23.75, .25, 17.75
# The outline of the hall. Side 0 is the south wall, then counterclockwise. Side 6 is the east wall over the lower floor
HALL = [(7.0, SOUTH), (19.85, SOUTH), (20.75, 1.15), (20.75, 2.6), (21.4, 3.25), (22.85, 3.25), (EAST, 4.15), (EAST, 14.9), (EAST, 16.85),
        (22.85, NORTH), (4.15, NORTH), (WEST, 16.85), (WEST, 4.15), (4.15, 3.25), (5.5, 3.25), (6.1, 2.65), (6.1, 1.15)]
# The outline of the lower floor. The sides 7 to 9, 13 to 15 and 18 are the walls below the gallery
LOW = [(7.0, SOUTH), (19.85, SOUTH), (20.75, 1.15), (20.75, 2.6), (21.4, 3.25), (22.85, 3.25), (EAST, 4.15), (EAST, 14.45), (23.2, 15),
       (22.3, 15), (21.75, 14.45), (21.75, 9), (17.25, 9), (17.25, 14.4), (16.65, 15), (10.35, 15), (9.75, 14.4), (9.75, 9), (6.1, 9), (6.1, 1.15)]
VAULT = [(5.25, 0), (6.5, 0), (7.9, .42), (TOP, 1.3)]
RIBS_X, RIBS_Y = (8, 13.5, 19), (5.4, 12.8)
up = lambda z: Matrix.Translation(Vector((0, 0, z)))
move = lambda x, y, z: Matrix.Translation(Vector((x, y, z)))


def vault(line, side):
    """The frame on the first slanted band of the vault: y goes up from its lower edge."""
    base = {"n": (0, line), "s": (0, line), "e": (line, 0), "w": (line, 0)}[side]
    return facing((*base, 6.5), side, math.degrees(math.atan2(.42, 1.4)))


def engine():
    room, name = Ship(ORIGIN), "ship_engine"
    # --- the walls: from the ground, from the gallery, and the vault over both
    room.shell(HALL, [(0, .3), (.75, 0), (2.9, 0), (5.25, 0)], ["wall"] * 3, panel=2.5, sides=[0, 1, 2, 3, 4, 5, 6, 16])
    room.shell(LOW, [(0, .3), (.75, 0), (2.6, 0), (DECK, 0)], ["wall"] * 3, panel=2.5, sides=[7, 8, 9, 13, 14, 15, 18], upright=[10, 12, 16, 17])   # the stairs are upright
    # The floor goes a little below the sides of the stairs.
    under = {9: 9.06, 9.75: 9.68, 17.25: 17.32, 21.75: 21.68}
    room._flat([Vector((under.get(x, x), under.get(y, y), 0)) for x, y in LOW], "floor", True, .8)
    room.shell(HALL, [(DECK, .3), (5.25, 0)], ["wall"], panel=2.5, sides=[7, 8, 9, 10, 11, 12, 13, 14], upright=[15])
    room.shell(HALL, [(DECK, 0), (5.25, 0)], ["wall"], sides=[15])
    room.shell(HALL, VAULT, ["wall"] * 3, panel=2.5, ceiling="ceiling")
    room.shell(HALL, [(5.7, .012), (6.2, .012)], ["paint_teal"])
    room.shell(LOW, [(2.35, .012), (2.8, .012)], ["paint_teal"], sides=[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 13, 14, 15, 18, 19])
    room._flat([Vector((x, y, DECK)) for x, y in ((3.2, 3.2), (5.8, 3.2), (6.1, 2.9), (6.1, 14.98), (EAST, 14.98), (EAST, NORTH), (3.2, NORTH))], "floor", True, .8)
    # the two ends of the lower slope of the gallery, over the lower floor
    room.face([(EAST - .3, 14.9, DECK), (EAST, 14.9, DECK), (EAST, 14.9, 5.25)], "steel_light", toward=(EAST, 0, 5))
    room.face([(6.1, 2.65, DECK), (6.1, 2.65 + .3 * math.sqrt(2), DECK), (6.1, 2.65, 5.25)], "steel_light", toward=(99, 2.8, 5))
    # the end of the west wall at the foot of the stairs, over the first step
    room.face([(6, 9, .28), (6.4 - .3 * .28 / .75, 9, .28), (6.1, 9, .75), (6.1, 9, DECK), (6, 9, DECK)], "steel_light", toward=(6, 99, 2))

    west, east, south, north = facing((WEST, 0, 0), "e"), facing((EAST, 0, 0), "w"), facing((0, SOUTH, 0), "n"), facing((0, NORTH, 0), "s")
    room.doorway(facing((10.5, NORTH, DECK), "s"))                       # to the corridor, open
    room.locker(24.3, 26.7, 6.3, 8.7, 0, 71, "w")
    room.locker(.3, 2.7, 9.3, 11.7, DECK, 72, "e")
    room.doorway(facing((EAST, 7.5, 0), "w"), back=LOCKER)                            # locker beside the reactor
    room.doorway(facing((WEST, 10.5, DECK), "e"), back=LOCKER)                        # locker of the gallery

    # --- the ribs
    curve = lambda a, b, sa, sb: [(a - .3, sa), (a, sa + .75), (a, 6.5), (a - .42, 7.9), (a - 1.3, TOP), (b + 1.3, TOP), (b + .42, 7.9), (b, 6.5), (b, sb + .75), (b + .3, sb)]
    for x in RIBS_X:
        room.beam(curve(NORTH, SOUTH, DECK, 0), .38, .24, facing((x, 0, 0), "e"), "cream", .07, "steel_light")
        for y, base, side in ((NORTH - .38, DECK, "s"), (SOUTH + .38, 0, "n")):
            room.bolts([(0, base + h) for h in (1.0, 1.5, 2.0)], facing((x, y, 0), side), .035)
    for y in RIBS_Y:
        room.beam(curve(EAST, WEST, 0, DECK), .38, .24, facing((0, y, 0), "s"), "cream", .07, "steel_light")
        for x, base, side in ((WEST + .38, DECK, "e"), (EAST - .38, 0, "w")):
            room.bolts([(0, base + h) for h in (1.0, 1.5, 2.0)], facing((x, y, 0), side), .035)

    deck(room)
    stairs(room, 6, 9, (0, 1))
    stairs(room, 18, 21, (1, 1))
    machines(room, west, south, north)
    traces(room)

    # --- vents
    for y in (15.0, 7.9):
        room.vent(y, .7, 1.7, .62, vault(WEST, "e"))
    for y in (15.2, 9.1):
        room.vent(-y, .7, 1.7, .62, vault(EAST, "w"))
    for x in (5.7, 10.75, 16.25, 21.2):
        room.vent(x, .7, 1.7, .62, vault(NORTH, "s"))
    for x in (10.75, 16.25):
        room.vent(-x, .7, 1.7, .62, vault(SOUTH, "n"))
        room.vent(-x, .39, 1.3, .44, slope_foot(SOUTH, "n"))
    for y in (7.6, 14.9):
        room.vent(y, .39, 1.1, .44, up(DECK) @ slope_foot(WEST, "e"))
    for x in (6.2, 16.25, 21.0):
        room.vent(x, .39, 1.2, .44, up(DECK) @ slope_foot(NORTH, "s"))
    room.vent(-10.6, .39, 1.2, .44, slope_foot(EAST, "w"))
    for y in (7.3, 4.6):
        room.vent(y, .39, 1.2, .44, slope_foot(6.1, "e"))
    room.vent(11.2, .39, 1.0, .44, slope_foot(15, "s"))
    room.grate(13.5, .95, 9.4)
    room.grate(6.75, 5.9, 5.0, 90)
    room.grate(16.2, 17.1, 4.6)
    room.grate(3.95, 7.9, 4.0, 90)

    # --- lamps
    red, main, nests = [], [], []
    for x, y, top in ((13.5, 15.9, 8.62), (5.0, 12.8, 8.62), (22.0, 5.4, 8.62), (8, 2.0, 8.62), (13.5, 14.55, 3.62)):
        glass = Ship(ORIGIN)
        room.cage_lamp(x, y, glass, top)
        red.append(glass)
    room.box((.3, .6, .1), upright((13.5, 14.72, 3.62)), "steel_dark", .03)
    for x, y in ((10.75, 15.3), (16.25, 15.3), (10.75, 3.0), (16.25, 3.0)):
        glass = Ship(ORIGIN)
        room.ceiling_light(x, y, 1.9, glass, top=TOP)
        main.append(glass)
    for k, (x, y, z, sizes) in enumerate(((22.9, 4.6, 0, (.36, .22, .17, .13)), (15.85, 14.3, 0, (.27, .18, .13)), (19.6, 1.15, 0, (.32, .24, .14)), (22.9, 16.7, DECK, (.34, .26, .2, .14)))):
        glass, nest = Ship(ORIGIN), Ship(ORIGIN)
        nest.eggs(x, y, glass, 40 + k * 3, sizes)
        for one, target in ((nest, room), (glass, glass)):
            faces = [([p + Vector((0, 0, z)) for p in points], *rest) for points, *rest in one.faces]
            if target is glass:
                glass.faces = faces
            else:
                room.faces += faces
        nests.append(glass)

    # the lamp over the workbench, on emergency power: the wrench lies in its light
    bench = Ship(ORIGIN)
    room.arm_lamp((13.25, 14.95, 2.36), (13.25, 14.46, 2.3), bench, size=1.3)

    growth(room, west, east, south, north)
    room.build("engine", name)
    for kind, group in (("red", red), ("main", main), ("nest", nests)):
        for k, glass in enumerate(group):
            glass.build(f"LAMP_engine_{kind}_{k + 1}", name)
    bench.build("LAMP_engine_bench", name)
    at = lambda *p: Vector(ORIGIN) + Vector(p)
    light("LIGHT_engine_gallery", name, at(12.2, 13.4, 5.6), "#e6cf9c", 3.4, 10)
    light("LIGHT_engine_west", name, at(8.2, 8.2, 5.6), "#e0c08c", 3.4, 11)
    light("LIGHT_engine_reactor", name, at(13.5, 6.0, 4.4), "#e6cc98", 4.2, 10)
    light("LIGHT_engine_bench", name, at(13.2, 12.6, 2.6), "#6fb79a", 1.5, 7)


def deck(room):
    """The edge of the gallery: a steel beam with bolts, and the rails."""
    for frame, a, b in ((facing((6.1, 0, 0), "e"), 3.25, 15.0), (facing((0, 15, 0), "s"), 9.75, 17.25), (facing((0, 15, 0), "s"), 21.75, EAST)):
        room.prism([(a, 4.08), (b, 4.08), (b, 4.53), (a, 4.53)], -.02, .12, frame, "steel_light", "steel", .03)
        room.prism([(a, 4.2), (b, 4.2), (b, 4.32), (a, 4.32)], .12, .15, frame, "steel_dark", bevel=.015)
        room.bolts([(a + .3 + k * .8, 4.43) for k in range(int((b - a - .2) / .8) + 1)], frame @ move(0, 0, .12), .03)
    room.rail([(5.85, 3.35, DECK), (5.85, 14.85, DECK)], "orange", every=1.45)
    room.rail([(9.35, 15.15, DECK), (17.65, 15.15, DECK)], "orange", every=1.4)
    room.rail([(21.35, 15.15, DECK), (23.6, 15.15, DECK)], "orange", every=1.2)
    # brackets below the deck
    for y in (4.4, 6.1, 7.8):
        room.prism([(0, 3.55), (.42, 4.08), (0, 4.08)], -.07, .07, facing((6.1, y, 0), "s"), "steel", back=True)
    for x in (11.1, 12.2, 14.8, 16.0):
        room.prism([(0, 3.55), (.42, 4.08), (0, 4.08)], -.07, .07, facing((x, 15, 0), "w"), "steel", back=True)


def stairs(room, x0, x1, wings):
    """16 steps from y 9 to y 15. A thick slanted side with a pipe on it, where the grey stairs have their cheeks."""
    x0, x1 = x0 - .07 * wings[0], x1 + .07 * wings[1]   # the steps go into their sides, so no slit stays
    rise, run, mid, w = DECK / 16, 6 / 16, (x0 + x1) / 2, x1 - x0
    for k in range(16):
        y, z = 9 + k * run, k * rise
        front = facing((mid, y, 0), "s")
        room.face([front @ Vector(p) for p in ((-w / 2, z, 0), (w / 2, z, 0), (w / 2, z + rise - .09, -.03), (-w / 2, z + rise - .09, -.03))], "steel_dark", toward=(mid, 0, z))
        room.prism([(-w / 2, z + rise - .09), (w / 2, z + rise - .09), (w / 2, z + rise), (-w / 2, z + rise)], -.05, .03, front, "steel_light", bevel=.015)
        room.face([(x0, y - .02, z + rise), (x1, y - .02, z + rise), (x1, y + run, z + rise), (x0, y + run, z + rise)], "steel_light", toward=(mid, y, 99))
        for n in range(8):
            a = x0 + .3 + n * (w - .6) / 8
            room.face([(a, y + .13, z + rise + .004), (a + .22, y + .13, z + rise + .004), (a + .22, y + .22, z + rise + .004), (a, y + .22, z + rise + .004)], "black", toward=(mid, y, 99))
    if not wings[0]:  # the wall of the gallery beside the steps
        for k in range(8):
            y = 9 + k * .75
            room.face([(x0 + .04, y, max(0, k * .5625 - .3)), (x0 + .04, y + .75, k * .5625), (x0 + .04, y + .75, 4.1), (x0 + .04, y, 4.1)], "wall", toward=(99, y, 2))
        room.tube([(x0 + .13, 9.2, 1.1), (x0 + .13, 14.2, 4.85 - .3)], .032, "orange", 6)
        for t in (.1, .5, .9):
            p = Vector((x0 + .04, 9.2 + 5 * t, 1.1 + 3.45 * t))
            room.tube([p, p + Vector((.09, 0, 0))], .02, "steel_dark", 5, False)
    for has, x in zip(wings, (x0 - .305, x1 + .305)):
        if not has:
            continue
        side = [(8.95, 0), (14.98, 0), (14.98, 5.42), (14.65, 5.42), (9.15, 1.28), (8.95, 1.05)]
        panel = [(9.35, .3), (14.5, .3), (14.5, 4.85), (9.35, .98)]
        for turned in ("e", "w"):
            to = (lambda o: o) if turned == "e" else (lambda o: [(-a, b) for a, b in o][::-1])
            frame = facing((x, 0, 0), turned)
            room.prism(to(side), 0, .36, frame, "steel_light", "steel", .05)
            room.prism(to(panel), .36, .385, frame, "cream", "steel_dark", .02)
            s = 1 if turned == "e" else -1
            room.prism(to([(11.2, .3), (11.75, .3), (14.5, 2.37), (14.5, 2.78)]), .385, .395, frame, "orange")
            room.bolts([(s * a, b) for a, b in ((9.55, .45), (14.3, .45), (14.3, 4.4), (12.0, .45), (12.0, 2.65))], frame @ up(0) @ move(0, 0, .38), .03)
            room.vent(s * 13.6, 1.0, .9, .5, frame @ move(0, 0, .385))
        room.rail([(x, 9.25, 1.33), (x, 14.6, 5.36)], "orange", .42, .035, 1.4, middle=False)


def machines(room, west, south, north):
    """What stands and hangs around the reactor: the tank, cargo, pipes."""
    for x, y, w, d, turn in ((8.1, 6.9, 1.6, 1.2, 0), (18.9, 6.3, 1.6, 1.2, 90), (12.88, 2.7, 1.16, 1.0, 0), (14.12, 2.7, 1.16, 1.0, 0), (10.8, 12.9, 1.4, 1.0, 0), (16.5, 12.9, 1.4, 1.0, 90)):
        room.crate(x, y, w, d, 1.1, turn, 2 if w > 1.2 else 1)
    # the tank
    at = upright((22.42, 13.7, 0))
    room.lathe([(0, .3), (.42, .34), (.62, .5), (.62, 2.15), (.52, 2.4), (.2, 2.55), (0, 2.55)], at, "steel", 12)
    for z in (.55, 1.32, 2.08):
        room.lathe([(.62, z - .05), (.655, z - .03), (.655, z + .03), (.62, z + .05)], at, "steel_dark", 12)
    for k in range(4):
        a = (k + .5) * math.tau / 4
        room.box((.12, .12, .5), at @ move(.48 * math.cos(a), .48 * math.sin(a), 0), "steel_dark", .02)
    room.tube([(22.42, 13.7, 2.5), (22.42, 13.7, 3.1), (22.42, 13.95, 3.4), (22.42, 15.0, 3.4)], .11, "steel_light", 8, False)
    gauge(room, facing((22.42, 13.06, 1.7), "s"), .15)
    for k, (z, seed) in enumerate(((.95, 3), (1.75, 4), (1.2, 5))):
        turn = (-90, -130, -60)[k]
        room.barnacles(0, 0, facing((22.42 + .6 * math.cos(math.radians(turn)), 13.7 + .6 * math.sin(math.radians(turn)), z), turn), seed, 6, .15)
    # the exhaust of the reactor goes over the heads into the wall
    room.tube([(13.5, 9, 2.9), (13.5, 9, 3.35), (13.5, 9.12, 3.62), (13.5, 9.42, 3.78), (13.5, 15.0, 3.78)], .2, "steel_light", 10, False)
    for y in (9.75, 12.2, 14.85):
        room.lathe([(.2, -.07), (.28, -.06), (.28, .06), (.2, .07)], move(13.5, y, 3.78) @ Matrix.Rotation(math.radians(90), 4, "X"), "yellow" if y < 10 else "steel_dark", 10)
    # pipes along the walls
    for z, r, mat in ((3.35, .085, "orange"), (3.6, .05, "steel_dark")):
        room.tube([(19.6, .42, z), (7.2, .42, z)], r, mat, 8, False)
        room.tube([(EAST - .18, 4.4, z), (EAST - .18, 14.2, z)], r, mat, 8, False)
    for x in (9.4, 12.2, 14.8, 17.6):
        room.box((.12, .2, .5), upright((x, .35, 3.2)), "steel_dark", .02)
    for y in (6.4, 10.5, 13.6):
        room.box((.2, .12, .5), upright((EAST - .1, y, 3.2)), "steel_dark", .02)
    # a pipe to hold on to, along the gallery
    for y0, y1 in ((3.6, 5.0), (5.9, 9.0), (13.2, 16.4)):
        hold(room, facing((WEST, 0, DECK), "e"), y0, y1)
    for x0, x1 in ((4.6, 7.6), (13.9, 18.6), (19.4, 22.2)):
        hold(room, facing((0, NORTH, DECK), "s"), x0, x1)
    for x in (9.6, 11.9, 15.1, 17.4):
        room.handle(-x, 1.55, .9, south)
    room.handle(-2.15, 1.55, .9, facing((20.75, 0, 0), "w"))
    # hoses from the reactor
    for path in (((14.5, 8.2, .06), (15.3, 7.3, .06), (15.6, 6.0, .06), (16.6, 4.8, .06), (17.0, 2.6, .06), (16.6, .8, .06)),
                 ((12.4, 9.7, .06), (11.4, 10.6, .06), (10.9, 11.4, .06), (10.4, 11.8, .06), (9.9, 11.9, .06)),
                 ((12.5, 8.1, .06), (11.3, 7.5, .06), (10.4, 6.0, .06), (8.8, 5.2, .06), (6.5, 4.6, .06))):
        room.smooth = True
        room.tube(_soft(path), .055, "black", 6)
        room.smooth = False


def _soft(path, steps=3):
    """More points on a curve through the points (Catmull-Rom)."""
    p = [Vector(v) for v in path]
    p = [p[0] * 2 - p[1], *p, p[-1] * 2 - p[-2]]
    out = []
    for a, b, c, d in zip(p, p[1:], p[2:], p[3:]):
        out += [.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3) for t in (k / steps for k in range(steps))]
    return [*out, p[-2]]


def hold(room, frame, a, b):
    room.tube([frame @ Vector(p) for p in ((a, 1.0, 0), (a, 1.0, .12), (a + .06, 1.0, .16), (b - .06, 1.0, .16), (b, 1.0, .12), (b, 1.0, 0))], .04, "orange", 6, False)
    for k in range(3):
        x = a + (b - a) * (k + .5) / 3
        room.box((.09, .16, .12), frame @ move(x, .94, .08) @ Matrix.Rotation(math.radians(-90), 4, "X"), "steel_dark", .02)


def gauge(room, frame, radius):
    room.lathe([(radius, 0), (radius, .05), (radius * .82, .06), (radius * .8, .03)], frame, "yellow", 10)
    room.face([frame @ Vector((*p, .03)) for p in circle(radius * .82, 10)], "paper", toward=frame @ Vector((0, 0, 9)))
    room.face([frame @ Vector(p) for p in ((-.012, -.02, .035), (.012, -.02, .035), (radius * .5, radius * .35, .035))], "red", toward=frame @ Vector((0, 0, 9)))


def traces(room):
    """The workbench of the mechanic, below the gallery: tools on the wall, coffee, a stool."""
    x, y = 13.5, 14.62
    top = upright((x, y, .86))
    room.box((2.6, .74, .09), top, "leather", .03)
    for s in (-1, 1):
        room.box((.5, .62, .84), upright((x + s * .98, y, .02)), "paint_teal", .04)
        front = facing((x + s * .98, y - .31, 0), "s")
        for z in (.2, .45, .68):
            room.plate(0, z, .4, .19, front, "cream", .03, .02)
    board = facing((x, 14.97, 0), "s")
    room.prism(octagon(2.5, 1.0, .1, y=1.22), 0, .05, board, "leather", "steel_dark", .02)
    on = board @ up(0) @ move(0, 0, .055)
    for k, (px, length) in enumerate(((-1.05, .5), (-.88, .44), (-.72, .38), (-.58, .32))):  # spanners
        room.prism([(px - .018, 1.95 - length), (px + .018, 1.95 - length), (px + .018, 1.95), (px - .018, 1.95)], 0, .02, on, "steel_light")
        for z in (1.95, 1.95 - length):
            room.ring(circle(.05, 6, px, z), circle(.024, 6, px, z), 0, .025, on, "steel_light")
    room.prism([(-.33, 1.45), (-.29, 1.45), (-.29, 1.9), (-.33, 1.9)], 0, .03, on, "orange")      # hammer
    room.prism([(-.43, 1.88), (-.19, 1.88), (-.19, 1.99), (-.43, 1.99)], 0, .06, on, "steel_dark", bevel=.01)
    room.prism([(.0, 1.6), (.42, 1.72), (.42, 1.9), (.0, 1.68)], 0, .012, on, "steel_light")     # saw
    room.prism(octagon(.17, .2, .04, y=1.7), 0, .03, on @ move(.5, 0, 0), "red", bevel=.01)
    for k in range(3):                                                                              # screwdrivers
        room.prism([(.72 + k * .11, 1.8), (.76 + k * .11, 1.8), (.76 + k * .11, 1.98), (.72 + k * .11, 1.98)], 0, .03, on, ("red", "yellow", "teal")[k])
        room.prism([(.733 + k * .11, 1.56), (.747 + k * .11, 1.56), (.747 + k * .11, 1.8), (.733 + k * .11, 1.8)], 0, .012, on, "steel_light")
    room.snapshot(1.08, 1.52, on, 1, 6)
    room.snapshot(.28, 1.44, on, 0, -8)
    # a coffee pot of eight sides, a cup, a rag, a box of screws
    pot = upright((x + .55, y + .02, .95), 20)
    room.lathe([(.1, 0), (.075, .13), (.085, .15), (.1, .27), (.02, .32), (.02, .35), (0, .35)], pot, "steel_light", 8)
    room.tube([pot @ Vector(p) for p in ((.09, 0, .25), (.17, 0, .24), (.17, 0, .12), (.14, 0, .08))], .014, "black", 5)
    room.lathe([(.045, 0), (.05, .1), (.042, .1), (.04, .02), (0, .02)], upright((x + .28, y - .18, .95)), "red", 8)
    room.box((.28, .18, .1), upright((x - .75, y + .1, .95), 12), "orange", .02)
    room.box((.62, .36, .025), upright((x - .25, y - .14, .95), -8), "linen", .01)      # a light cloth: the wrench on it is dark
    # the stool
    seat = upright((14.6, 13.75, 0), 15)
    room.lathe([(.17, .5), (.19, .53), (.19, .57), (0, .59)], seat, "leather", 8)
    for k in range(4):
        a = (k + .5) * math.tau / 4
        room.tube([seat @ Vector((.12 * math.cos(a), .12 * math.sin(a), .52)), seat @ Vector((.2 * math.cos(a), .2 * math.sin(a), 0))], .018, "steel_dark", 5, False)


def growth(room, west, east, south, north):
    """Much in the corners and on the ceiling. The stairs, the doors and the way around the reactor stay free."""
    rng = random.Random(311)
    gallery = [(0, .3), (.75, 0), (2.0, 0), (3.4, .42), (4.5, 1.3)]
    ground = [(0, .3), (.75, 0), (6.5, 0), (7.9, .42), (9, 1.3)]
    room.profile = gallery
    lift = up(DECK)
    for n, x in enumerate((22.6, 22.2, 21.8, 21.3, 20.7, 20.1, 19.7, 14.4, 12.6, 5.4, 4.7)):
        room.vine(lift @ north, x, 400 + n, rng.uniform(3.4, 5.6) if n < 7 else rng.uniform(2.6, 4), rng.uniform(.07, .11), "skin" if n % 4 == 1 else "root", 6)
    for n, y in enumerate((16.6, 16.1, 15.5)):
        room.vine(lift @ east, -y, 420 + n, rng.uniform(3.6, 5.4), .1, "skin" if n == 1 else "root", 6)
    for n, y in enumerate((16.4, 13.6, 6.6, 4.5)):
        room.vine(lift @ west, y, 430 + n, rng.uniform(3, 5), .08, leaves=5)
    room.profile = ground
    for n, y in enumerate((4.4, 4.75, 5.9, 10.2, 11.4)):
        room.vine(east, -y, 440 + n, rng.uniform(4, 8), .13 if n < 3 else .09, "skin" if n == 1 else "root", 6)
    for n, x in enumerate((19.6, 18.4, 17.9, 14.2, 10.2, 7.3)):
        room.vine(south, -x, 450 + n, rng.uniform(4, 8), .12, "skin" if n == 2 else "root", 6)
    room.profile = [(0, .3), (.75, 0), (3.9, 0), (4.0, .1)]
    for n, x in enumerate((16.45, 16.1, 15.5, 11.0)):
        room.vine(facing((0, 15, 0), "s"), x, 460 + n, rng.uniform(2.6, 3.9), .08, leaves=5)
    # leaves that hang from the edge of the gallery and from the ribs
    for n, (a, b, x, y) in enumerate(((3.6, 5.2, 6.24, None), (6.7, 8.6, 6.24, None), (10.4, 12.2, None, 14.86), (14.9, 17.0, None, 14.86), (21.9, 23.4, None, 14.86))):
        room.kelp([(x or rng.uniform(a, b), y or rng.uniform(a, b), 4.12) for _ in range(15)], 470 + n, 1.1, broad=1.5)
    roof = Matrix.Translation(Vector((0, 0, TOP))) @ Matrix.Rotation(math.pi, 4, "X")
    spots = ((21.3, 15.6, .8), (18.4, 13.6, .6), (14.2, 12.4, .5), (9.1, 12.2, .5), (5.9, 14.9, .5), (19.8, 5.9, .75), (12.9, 5.0, .55), (7.6, 5.9, .6), (17.2, 9.6, .55), (18.2, 2.3, .6), (10.4, 9.3, .4), (22.0, 10.5, .5))
    for n, (x, y, size) in enumerate(spots):
        room.mound(x, -y, size, 480 + n, "barnacles" if n % 3 else "skin", .14, roof)
        if n % 2 == 0:
            room.mound(x + size * .3, -y + size * .2, size * .4, 500 + n, "polyps", .2, roof)
        room.kelp([(x + rng.uniform(-size, size) * .75, y + rng.uniform(-size, size) * .75, TOP - .03) for _ in range(int(10 + 14 * size))], 510 + n, 1.9, broad=2.2)
    # crusts on the floor, along the walls
    ground_spots = ((22.6, 5.6, .7), (21.9, 4.1, .5), (19.4, 1.6, .7), (18.2, 1.0, .5), (7.0, 1.3, .55), (6.8, 8.0, .45), (10.4, 14.3, .5), (16.4, 14.4, .5), (15.9, 11.4, .4), (22.9, 11.4, .5), (12.0, 1.0, .45), (17.4, 7.4, .35), (11.2, 5.2, .3))
    for n, (x, y, size) in enumerate(ground_spots):
        room.mound(x, y, size, 530 + n, ("barnacles", "kelp", "barnacles", "skin")[n % 4], .05 + .05 * size)
        room.barnacles(x + size * .4, y - size * .3, upright((0, 0, 0)), 550 + n, 5, .16)
        if n < 10:
            room.stalks(x, y, 570 + n, int(4 + size * 10), .6 + size, size * .7)
    for n, (x, y, size) in enumerate(((21.8, 16.9, .6), (22.9, 15.7, .5), (4.2, 16.7, .5), (4.1, 4.2, .6), (20.2, 17.0, .4), (14.6, 17.1, .35))):
        room.mound(x, y, size, 590 + n, "barnacles" if n % 2 else "kelp", .08, lift)
        room.barnacles(x - size * .3, y - size * .2, lift, 600 + n, 5, .16)
    # barnacles on the walls
    for n, (frame, x, y) in enumerate(((east, -5.8, 1.6), (east, -10.4, 2.1), (east, -12.0, 1.3), (south, -18.3, 1.7), (south, -15.4, 2.2), (south, -9.3, 1.2), (north, 18.0, 6.0), (north, 20.6, 5.9), (west, 14.6, 5.9), (west, 5.0, 6.1))):
        room.barnacles(x, y, frame, 610 + n, 7, .24)


# --- the machines of the repair --------------------------------------------------------------------------------------

def reactor():
    """Half a boiler, half a sea mine. The dark glass looks north, to the gallery. It burns when the reactor runs."""
    body, name = Ship(), "reactor"
    glasses = []
    middle, r = Vector((0, 0, 1.6)), 1.17
    body.lathe([(1.12, 0), (1.12, .12), (.98, .18), (.92, .4), (.72, .6), (.5, .68)], upright((0, 0, 0)), "steel_dark", 12)
    for k in range(6):
        a = (k + .5) * math.tau / 6
        body.box((.2, .14, .34), upright((math.cos(a) * 1.0, math.sin(a) * 1.0, .1), math.degrees(a) + 90), "orange", .03)
    rows = 9
    body.lathe([(0 if k in (0, rows) else r * math.sin(k * math.pi / rows), -r * math.cos(k * math.pi / rows)) for k in range(rows + 1)], upright(middle), "steel", 14)
    before = len(body.faces)
    body.lathe([(r * .985, -.1), (r + .05, -.07), (r + .05, .07), (r * .985, .1)], upright(middle), "yellow", 14)
    # The belt stops at the three windows.
    def free(face):
        x, y = (sum(p[k] for p in face[0]) / len(face[0]) for k in (0, 1))
        return y < .8 and abs(abs(math.degrees(math.atan2(x, -y))) - 45) > 26
    body.faces = body.faces[:before] + [face for face in body.faces[before:] if free(face)]
    # four straps from the belt to the cap
    for k in range(4):
        a = math.radians(45 + 90 * k)
        path = [middle + (r + .025) * Vector((math.cos(a) * math.cos(t), math.sin(a) * math.cos(t), math.sin(t))) for t in ((0, .3, .6, .9, 1.15) if k < 2 else (.42, .65, .9, 1.15))]
        body.strip(path, .16, "yellow", (-math.sin(a), math.cos(a), 0), False)
        body.strip([p for p in path[::-1]], .16, "yellow", (-math.sin(a), math.cos(a), 0), False)
    body.lathe([(.62, .96), (.66, 1.0), (.62, 1.1), (.4, 1.18), (.3, 1.2), (.3, 1.34), (0, 1.34)], upright(middle), "orange", 12)
    for k in range(8):
        a = (k + .5) * math.tau / 8
        body.box((.06, .06, .05), upright(middle + Vector((math.cos(a) * .52, math.sin(a) * .52, 1.1)), math.degrees(a)), "steel_light", 0)
    # the big glass, and two small ones at the back
    core(body, glasses, middle + Vector((0, .93, .02)), 90, .6, .26)
    for turn in (-45, -135):
        a = math.radians(turn)
        core(body, glasses, middle + Vector((math.cos(a) * 1.13, math.sin(a) * 1.13, .06)), turn, .27, .12)
    # the sockets of the three couplings
    for side in ("s", "e", "w"):
        out = {"s": (0, -1), "e": (1, 0), "w": (-1, 0)}[side]
        at = facing((out[0] * 1.02, out[1] * 1.02, 1.35), side)
        body.lathe([(.36, 0), (.36, .14), (.31, .18), (.24, .18), (.22, .28), (.15, .28)], at, "steel_dark", 8)
        body.face([at @ Vector((*p, .27)) for p in circle(.24, 8)], "black", toward=at @ Vector((0, 0, 9)))
    # the horns of the mine, and the legs
    for k in range(4):
        a = math.radians(20 + 90 * k + (25 if k in (0, 2) else 25))
        way = Vector((math.cos(a) * .72, math.sin(a) * .72, .69)).normalized()
        at = Matrix.Translation(middle + way * (r - .03)) @ way.to_track_quat("Z", "Y").to_matrix().to_4x4()
        body.lathe([(.2, 0), (.2, .07), (.12, .1), (.07, .2), (.05, .42), (0, .44)], at, "steel_light", 8)
        body.lathe([(.2, .0), (.23, .02), (.2, .06)], at, "yellow", 8)
        c, s = math.cos(a), math.sin(a)
        body.tube([middle + Vector((c * .85, s * .85, -.62)), (c * 1.15, s * 1.15, .84), (c * 1.38, s * 1.38, .6), (c * 1.42, s * 1.42, .06)], .13, "steel_light", 6, False)
        for z in (.5,):
            body.lathe([(.13, -.06), (.18, -.05), (.18, .05), (.13, .06)], upright((c * 1.4, s * 1.4, z)), "yellow", 8)
        body.lathe([(.23, 0), (.23, .05), (.15, .09)], upright((c * 1.42, s * 1.42, 0)), "yellow", 8)
    body.build("reactor_body", name)
    for k, (glass, place, turn) in enumerate(glasses):
        one = glass.build(f"TANK_{k + 1}", name)
        one.location, one.rotation_euler = place, (0, 0, math.radians(turn + 90))


def core(body, glasses, place, turn, radius, high):
    """A round window with a thick yellow ring. The game shows moving liquid in its glass (`TANK_`). turn: degrees from east."""
    frame = facing(place, turn)
    n = 14 if radius > .4 else 8
    body.ring(circle(radius * 1.3, n), circle(radius, n), -.12, high * .62, frame, "yellow", .04, "steel_dark")
    count = 10 if radius > .4 else 4
    body.bolts([(radius * 1.15 * math.cos((k + .5) * math.tau / count), radius * 1.15 * math.sin((k + .5) * math.tau / count)) for k in range(count)], frame @ move(0, 0, high * .62), .035 if radius > .4 else .025)
    glass = Ship()
    glass.materials = {**glass.materials, "glass": {"color": "#20262a"}}
    glass.smooth = True
    glass.lathe([(radius, 0), (radius * .87, high * .5), (radius * .6, high * .8), (radius * .3, high * .95), (0, high)] if n > 8 else [(radius, 0), (radius * .7, high * .7), (0, high)], facing((0, 0, 0), "s"), "glass", n)
    glasses.append((glass, place, turn))


def coupling():
    """A pipe from the floor to the reactor, in a yellow frame. North is the reactor. The sleeve closes the gap during the repair."""
    body, name = Ship(), "coupling"
    frame = facing((0, 0, 0), "s")
    for z0, z1 in ((-.02, .02),):
        body.ring(octagon(.9, 1.98, .2), octagon(.68, 1.76, .14, y=.11), -.09, .09, frame, "yellow", .025, "steel_dark")
        body.ring([(-x, y) for x, y in octagon(.9, 1.98, .2)][::-1], [(-x, y) for x, y in octagon(.68, 1.76, .14, y=.11)][::-1], .06, .09, facing((0, 0, 0), "n"), "yellow", .025)
    for s in (-1, 1):
        body.bolts([(s * .39, z) for z in (.4, .95, 1.5)], frame @ move(0, 0, .09), .028)
    # The pipe comes up in front of the frame and bends to the reactor. Its last part is bare and straight: the sleeve slides there.
    foot = upright((0, -.14, 0))
    body.lathe([(.27, 0), (.27, .06), (.2, .1)], foot, "steel_dark", 10)
    body.tube([(0, -.14, .05), (0, -.14, 1.04), (0, -.11, 1.21), (0, -.05, 1.32), (0, .02, 1.35), (0, .2, 1.35)], .15, "steel_light", 10, False)
    body.face([facing((0, .2, 1.35), "n") @ Vector((*p, 0)) for p in circle(.15, 10)], "black", toward=(0, 9, 1.35))
    for z in (.4,):
        body.lathe([(.15, z - .06), (.2, z - .05), (.2, z + .05), (.15, z + .06)], foot, "orange", 10)
    # a gauge, and the lamps on the frame
    body.tube([(0, -.26, .76), (0, -.41, .76)], .03, "steel_dark", 6)
    gauge(body, facing((0, -.285, 1.12), "s"), .1)
    lamp = facing((0, -.09, 1.87), "s")
    body.lathe([(.075, 0), (.075, .03), (.06, .06), (0, .08)], lamp, "state_light", 8)
    back = facing((0, .09, 1.87), "n")
    body.lathe([(.075, 0), (.075, .03), (.06, .06), (0, .08)], back, "state_light", 8)
    # torn cables beside the pipe, out of the way of the sleeve
    for s, drop in ((-1, .5), (1, .3)):
        body.tube([(s * .27, .05, 1.8), (s * .29, .1, 1.55), (s * .3, .15, 1.5 - drop * .5), (s * .285, .18, 1.42 - drop)], .017, "red" if s < 0 else "black", 5)
    body.build("coupling_body", name)
    # The hand wheel turns two times during the repair. The sleeve screws itself over the gap and stops at the socket of the reactor.
    wheel = Ship()
    at = facing((0, 0, 0), "s")
    wheel.ring(circle(.2, 10), circle(.15, 10), -.02, .02, at, "orange", .01)
    for k in range(3):
        a = k * math.tau / 3 + .3
        wheel.tube([at @ Vector((0, 0, 0)), at @ Vector((.16 * math.cos(a), .16 * math.sin(a), 0))], .015, "orange", 4, False)
    wheel.build("MOVE_wheel", name, move=[0, 0, 0], turn=[0, 720, 0], follows=1).location = (0, -.38, .76)
    sleeve = Ship()
    north = facing((0, 0, 0), "n")
    sleeve.lathe([(.153, -.077), (.185, -.07), (.185, .03), (.205, .035), (.205, .07), (.153, .077)], north, "yellow", 8)
    for k in range(4):      # lugs for the wrench: they show that it turns
        a = k * math.tau / 4
        sleeve.box((.05, .035, .07), north @ Matrix.Rotation(a, 4, "Z") @ move(0, .19, -.02) @ Matrix.Rotation(math.radians(-90), 4, "X") @ move(0, 0, -.02), "steel_light", .008)
    sleeve.build("MOVE_sleeve", name, move=[0, .16, 0], turn=[0, 270, 0], follows=1).location = (0, .107, 1.35)
