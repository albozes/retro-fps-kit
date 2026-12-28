"""The finished corridor, and the two doors of the deck. Run it with make.py:

    make("level_parts", "ship_corridor", "ship_corridor", "corridor")
    make("objects", "ship_hatch", "ship_corridor", "hatch"), make("objects", "bridge_door", "ship_corridor", "bridge_door")

x goes east, y north (to the bridge), z up: x = game x - 6, y = 33 - game z, z = game y - 4.5.
The engine room is at y 0, the bridge at y 21. The growth gets thicker on the way.
"""
import math
import os
import random
import runpy

import bpy
from mathutils import Matrix, Vector

P = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "ship_parts.py"))
Ship, facing, upright, octagon, circle, inset, light = P["Ship"], P["facing"], P["upright"], P["octagon"], P["circle"], P["inset"], P["S"]["light"]
PROFILE, HIGH, TOP, slope_foot, slope_top, LOCKER = P["PROFILE"], P["HIGH"], P["TOP"], P["slope_foot"], P["slope_top"], P["LOCKER"]
ORIGIN = (6, -33, 4.5)
WEST, EAST, SOUTH, NORTH, BAY = 3.25, 8.75, .25, 20.75, .25
PLAN = [(.85, SOUTH), (8.15, SOUTH), (EAST, .85), (EAST, 20.33), (8.33, NORTH), (.85, NORTH), (BAY, 20.15), (BAY, 15.85), (.85, 15.25),
        (2.3, 15.25), (2.65, 15.6), (3.3, 15.6), (3.6, 15.3), (3.6, 14.65), (WEST, 14.3),
        (WEST, 3.25), (3.6, 2.9), (3.6, 2.7), (3.3, 2.4), (2.65, 2.4), (2.3, 2.75), (.85, 2.75), (BAY, 2.15), (BAY, .85)]


def corridor():
    room, name = Ship(ORIGIN), "ship_corridor"
    room.shell(PLAN, PROFILE, ["wall", "wall", "wall"], floor="floor", ceiling="ceiling")
    west, east, bay = facing((WEST, 0, 0), "e"), facing((EAST, 0, 0), "w"), facing((BAY, 0, 0), "e")
    north, south = facing((0, NORTH, 0), "s"), facing((0, SOUTH, 0), "n")
    # Local x: west walls = y, east wall = -y, north wall = x, south wall = -x.

    for y in (7.625, 9.475, 11.525, 13.375):
        room.window(y, 1.625, 1.5, 1.25, west)
    for y, w in ((19.0, 1.5), (16.8, 1.5), (1.5, 1.0)):
        room.window(y, 1.625, w, 1.25, bay)
    hull(room)
    room.locker(9.3, 11.7, 15.3, 17.7, 0, 73, "w")
    room.locker(.3, 2.7, 3.3, 5.7, 0, 74, "e")

    room.doorway(facing((EAST, 7.5, 0), "w"), w=1.5, h=2.3)                       # cabin
    room.doorway(facing((EAST, 16.5, 0), "w"), back=LOCKER)                                    # locker at the bow
    room.doorway(facing((WEST, 4.5, 0), "e"), back=LOCKER)                                     # locker at port
    room.doorway(facing((7.5, NORTH, 0), "s"), mat="orange")                      # bridge
    # the strip of the east wall that its hole cuts off at the floor, and the piece between its frame and the foot of the cut corner
    for points in ([(8.47, 19.55, .05), (8.47, 20.214, .05), (8.5, 20.227, .125), (8.5, 19.55, .125)], [(8.45, 20.2, 0), (8.5, 20.42, 0), (8.5, 20.42, .5)], [(8.45, 20.2, 0), (8.5, 20.42, .5), (8.5, 20.22, .13)]):
        room.face(points, "steel_light", toward=(0, 20, .2))
    room.doorway(facing((4.5, SOUTH, 0), "n"))                                    # engine room, open
    room.ring(octagon(2.34, 3.06, .1), octagon(1.9, 2.45, .42, .16, y=.03), -.25, .07, facing((4.5, -.25, 0), "s"), "steel_light", .03, "steel_dark")

    for y in (2.76, 6.05, 10.5, 14.95):
        room.rib(2.75, facing((6, y, 0), "s"))

    # --- cargo: the cover of the corridor
    room.crate(1.35, 19.2, 1.4, 1.2, 1.1, 90)
    room.crate(4.05, 12.6, 1.6, .9, 1.1, 90)
    room.crate(1.2, 1.5, 1.6, 1.1, 1.1, 90)
    room.crate(8.25, 2.1, 1.0, .9, 1.1, 90, 1)

    # --- vents, handles, pipes, channels in the floor
    for y in (9.6, 12.4):
        room.vent(-y, .37, .8, .42, slope_foot(EAST, "w"))
        room.vent(-y, .54, .9, .55, slope_top(EAST, "w"))
    for y in (8.5, 12.45, 4.5):
        room.vent(y, .54, .9, .55, slope_top(WEST, "e"))
    room.vent(8.55, .37, .8, .42, slope_foot(WEST, "e"))
    room.vent(-4.4, .37, .8, .42, slope_foot(EAST, "w"))
    room.vent(-6.9, .54, .9, .55, slope_top(SOUTH, "n"))
    for y in (5.35, 9.05, 10.05, 11.05, 13.9, 18.3):
        room.handle(-y, 1.55, .8, east)
    room.handle(-6.4, 1.55, .8, south)
    room.handle(-2.65, 1.55, .8, south)
    for y in (8.55, 6.5, 12.45):
        room.handle(y, 1.6, .9, west)
    for y0, y1 in ((3.1, 5.8), (6.35, 10.2), (10.8, 14.6)):
        room.grate(EAST - .52, (y0 + y1) / 2, y1 - y0 - .1, 90)
    for y0, y1 in ((6.35, 10.2), (10.8, 11.6)):
        room.grate(WEST + .52, (y0 + y1) / 2, y1 - y0 - .1, 90)
    room.tube([(7.75, .5, 3.17), (7.75, 20.4, 3.17)], .07, "orange", 8, False)
    room.tube([(7.58, .5, 3.22), (7.58, 20.4, 3.22)], .035, "steel_dark", 6, False)
    for y in (1.6, 4.4, 8.2, 12.6, 17.0, 19.6):
        room.lathe([(.095, -.05), (.095, .05)], Matrix.Translation(Vector((7.75, y, 3.17))) @ Matrix.Rotation(math.radians(90), 4, "X"), "steel_dark", 8)
    # loose cables in the two bays
    for y, drop, mat in ((16.2, .35, "black"), (16.35, .5, "red"), (17.9, .4, "black"), (1.2, .3, "black"), (1.35, .45, "red")):
        room.tube([(.95 + 2.3 * t, y + .1 * math.sin(t * 6), TOP - .02 - drop * 4 * t * (1 - t)) for t in (0, .15, .35, .5, .65, .85, 1)], .02, mat, 5, False)

    # --- traces of the mechanic
    room.framed(-9.55, 1.72, east, 7, .62)
    room.snapshot(-5.05, 1.5, facing((EAST, -.75, 0), "w"), 0, -5)
    room.plant((8.2, 11.35, 0), 5)
    slippers(room)
    laundry(room, name)

    # --- lamps
    red, lamps, orbs = [], [], []
    for x, y in ((6, 12.0), (5.2, 4.4), (7.5, 19.0)):
        glass = Ship(ORIGIN)
        room.cage_lamp(x, y, glass)
        red.append(glass)
    for y in (7.4, 13.6, 17.5):
        glass = Ship(ORIGIN)
        room.ceiling_light(6, y, 1.4, glass, 90)
        lamps.append(glass)
    for k, (x, y, h) in enumerate(((8.2, 14.3, .5), (2.9, 20.15, .62), (3.95, 16.05, .42))):
        glass = Ship(ORIGIN)
        room.orb(x, y, h, glass, 20 + k)
        room.orb(x + (.22 if k else -.24), y - .2, h * .55, glass, 30 + k, .06)
        orbs.append(glass)

    growth(room, west, east, bay, north, south)
    room.build("corridor", name)
    for kind, group in (("red", red), ("main", lamps), ("orb", orbs)):
        for k, glass in enumerate(group):
            glass.build(f"LAMP_corridor_{kind}_{k + 1}", name)
    at = lambda *p: Vector(ORIGIN) + Vector(p)
    light("LIGHT_corridor_south", name, at(6, 3.6, 1.7), "#e6cf9c", 2.2, 6.5)
    light("LIGHT_corridor_middle", name, at(6, 8.6, 1.7), "#e6cf9c", 2.2, 6.5)
    light("LIGHT_corridor_north", name, at(5.4, 17.8, 1.9), "#6fb79a", 1.3, 7)


def hull(room):
    """The outside of the ship, where a window shows it: the bay at the bow and the locker at port."""
    for y, side, z in ((14.72, "s", 0), (6.28, "n", 0)):
        x0, x1 = -.3, 2.75
        frame = facing(((x0 + x1) / 2, y, 0), side)
        room.prism(octagon(x1 - x0, 4.6, .3, y=-.6), -.02, 0, frame, "steel_dark")
        for k in (-1, 0, 1):
            room.prism(octagon(.86, 1.5, .12, y=.7), 0, .05, frame @ Matrix.Translation(Vector((k, 0, 0))), "steel", bevel=.03)


def slippers(room):
    for x, turn in ((8.05, 12), (8.22, -6)):
        at = upright((x, 8.95, 0), turn)
        room.box((.11, .28, .03), at, "leather", .01)
        room.box((.12, .13, .07), at @ Matrix.Translation(Vector((0, .06, .015))), "wool_dark", .03)


def laundry(room, name):
    """A line across the corridor. The clothes hang from it and swing a little."""
    a, b, sag = Vector((3.5, 8.9, 2.82)), Vector((8.5, 9.0, 2.82)), .1
    place = lambda t: a.lerp(b, t) - Vector((0, 0, sag * 4 * t * (1 - t)))
    room.tube([place(k / 8) for k in range(9)], .008, "straw", 4, False)
    things = ((.2, "shirt", "cloth_grey", 4, 3.4), (.4, "shirt", "cream", 5, 3.9), (.62, "trousers", "cloth_blue", 4, 4.3), (.76, "sock", "wool_dark", 7, 2.6), (.81, "sock", "wool_dark", 6, 2.9))
    for n, (t, kind, mat, degrees, period) in enumerate(things):
        cloth, pivot = Ship(ORIGIN), place(t)
        frame = facing(tuple(pivot), "s")
        on = lambda *points: [frame @ Vector((x, y, 0)) for x, y in points]
        front = frame.to_3x3() @ Vector((0, 0, 1))
        if kind == "shirt":
            cloth.cloth(on((0, .01), (0, -.05), (0, -.16), (0, -.4), (0, -.68)), [.2, .4, .43, .42, .47], mat, front, .09, 3, .03)
            for s in (-1, 1):
                cloth.cloth(on((s * .15, -.04), (s * .25, -.13), (s * .3, -.28), (s * .32 + .02, -.44)), [.13, .17, .16, .17], mat, front, .08, 1, .012, 10)
        elif kind == "trousers":
            cloth.cloth(on((0, .01), (0, -.12), (0, -.3)), [.34, .39, .41], mat, front, .11, 2, .02)
            for s in (-1, 1):
                cloth.cloth(on((s * .1, -.22), (s * .11, -.5), (s * .125 + .01, -.92)), [.2, .18, .18], mat, front, .1, 1, .018, 10)
        else:
            cloth.smooth = True
            cloth.tube(on((0, .01), (0, -.12), (.005, -.22), (.05, -.29), (.13, -.31), (.17, -.31)), [.045, .042, .046, .05, .042, .018], mat, 8)
            cloth.smooth = False
        for x in ((-.12, .12) if kind != "sock" else (0,)):
            cloth.box((.014, .03, .07), upright((pivot.x + x, pivot.y, pivot.z - .035)), "straw", .003)
        obj = cloth.build(f"cloth_{n + 1}", name, tuple(pivot))
        hook = bpy.data.objects.new(f"SWING_cloth_{n + 1}", None)
        hook.location, hook.empty_display_size = obj.location, .1
        hook["swing"], hook["period"] = float(degrees) * .5, float(period)
        bpy.data.collections[name].objects.link(hook)
        obj.parent, obj.location = hook, (0, 0, 0)


def growth(room, west, east, bay, north, south):
    rng = random.Random(77)
    # South: only the first signs
    for x, y, seed, count in ((8.1, 3.6, 1, 4), (3.9, 6.4, 2, 3), (2.0, 2.2, 3, 5), (7.9, 6.2, 4, 3), (4.0, 9.9, 5, 5), (7.9, 10.1, 6, 4)):
        room.barnacles(x, y, upright((0, 0, 0)), seed, count, .1 + count * .015)
    room.vine(east, -10.9, 41, 3.4, .035, leaves=3)
    room.vine(west, 10.75, 42, 3.0, .03, leaves=2)
    # From the third arch on, it owns the walls. The doors and the windows stay free: things of the player
    for n, y in enumerate((11.9, 12.7, 13.3, 13.85, 14.45)):
        room.vine(east, -y, 50 + n, 2.6 + n * .35, .04 + n * .006, leaves=4 + n)
    for n, y in enumerate((18.2, 18.55, 18.9, 19.2, 19.5, 19.8, 20.1)):
        room.vine(east, -y, 60 + n, rng.uniform(3, 4.4), .06, "root" if n % 3 else "skin", 7)
    for n, x in enumerate((1.0, 1.5, 2.0, 2.4, 2.8, 3.2, 3.6, 4.0, 4.4, 4.75, 5.1, 5.4, 5.65, 5.9)):
        room.vine(north, x, 80 + n, rng.uniform(2.8, 4.6), rng.uniform(.045, .075), "skin" if n % 4 == 1 else "root", 7)
    for n, y in enumerate((17.85, 17.95, 15.98, 20.0)):
        room.vine(bay, y, 110 + n, rng.uniform(3, 4), .04, leaves=5)
    for n, x in enumerate((-1.0, -1.5, -2.05)):
        room.vine(facing((0, 15.25, 0), "n"), x, 120 + n, rng.uniform(2.8, 4.2), .05, "skin" if n == 1 else "root", 6)
    for n, (x, y, side) in enumerate(((3.6, 15.0, "e"), (3.0, 15.6, "n"), (3.6, 14.8, "e"))):
        room.vine(facing((x, y, 0), side), 0, 130 + n, 3.6, .055, "root", 6)
    # the ceiling: leaves hang down where nobody has to walk through them
    roof = Matrix.Translation(Vector((0, 0, TOP))) @ Matrix.Rotation(math.pi, 4, "X")     # x stays, y turns around, z down
    for n, (x, y, size) in enumerate(((4.4, 11.4, .3), (7.2, 12.9, .4), (4.2, 14.2, .5), (6.9, 15.7, .55), (4.6, 17.0, .5), (2.0, 17.6, .6), (3.2, 19.6, .7), (5.4, 19.8, .6), (8.0, 18.7, .4), (6.1, 16.3, .35))):
        room.mound(x, -y, size, 140 + n, "barnacles" if n % 3 else "skin", .1, roof)
        if n > 2 and n % 2:
            room.mound(x + size * .35, -y + size * .2, size * .4, 160 + n, "polyps", .15, roof)
        side = abs(x - 6) > 1.2
        room.kelp([(x + rng.uniform(-size, size) * .8, y + rng.uniform(-size, size) * .8, TOP - .02) for _ in range(int(9 + 14 * size))], 170 + n, .95 if side else .5)
    # the floor: crusts along the walls, a free path in the middle
    spots = ((8.1, 11.9, .35), (8.15, 13.1, .45), (7.95, 14.4, .55), (8.0, 18.4, .5), (8.1, 19.5, .4), (3.95, 13.9, .35), (4.2, 16.2, .55), (3.2, 16.6, .5), (2.3, 15.9, .5), (1.1, 17.7, .5), (2.6, 18.2, .55), (2.6, 19.7, .7), (3.8, 19.9, .6), (5.0, 20.1, .55), (5.8, 19.95, .4), (.9, 15.95, .4), (4.7, 18.6, .3))
    for n, (x, y, size) in enumerate(spots):
        room.mound(x, y, size, 200 + n, ("barnacles", "kelp", "barnacles", "skin")[n % 4], .05 + .05 * size)
        if n % 3 == 1:
            room.mound(x - size * .3, y + size * .15, size * .35, 220 + n, "polyps", .1)
        room.barnacles(x + size * .4, y - size * .3, upright((0, 0, 0)), 240 + n, 4, .13)
        room.stalks(x, y, 260 + n, int(4 + size * 12), .5 + size, size * .7)


# --- the doors of the deck: two leaves that slide into the wall, and the frame that fills the hole in it -----------

def hatch():
    _door("ship_hatch", "cream", "orange")


def bridge_door():
    _door("bridge_door", "orange", "cream")


def _door(name, panel, band):
    fill = Ship()
    for side in ("s", "n"):
        fill.ring(octagon(2.245, 2.995, .02), octagon(1.9, 2.45, .42, .16, y=.03), 0, .245, facing((0, 0, 0), side), "steel", 0, "steel_dark")
    fill.build("fill", name)
    half, high = 1.03, 2.56
    ccw = lambda o: o if sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(o, o[1:] + o[:1])) > 0 else o[::-1]
    for sign, part in ((-1, "MOVE_left"), (1, "MOVE_right")):
        leaf = Ship()
        for side in ("s", "n"):
            s = sign if side == "s" else -sign
            to = lambda o: ccw([(s * x, y) for x, y in o])
            front = facing((0, 0, 0), side)
            leaf.prism(to([(0, 0), (half - .15, 0), (half, .15), (half, high - .42), (half - .42, high), (0, high)]), 0, .08, front, "steel", "steel_dark", .015)
            on = front @ Matrix.Translation(Vector((0, 0, .08)))
            leaf.prism(to([(.1, 1.42), (.86, 1.42), (.86, 1.98), (.56, 2.3), (.18, 2.3), (.1, 2.22)]), 0, .035, on, panel, "steel_dark", .018)
            leaf.prism(to([(.18, .16), (.78, .16), (.86, .26), (.86, 1.02), (.1, 1.02), (.1, .24)]), 0, .035, on, panel, "steel_dark", .018)
            leaf.prism(to([(.1, 1.08), (.9, 1.08), (.9, 1.36), (.1, 1.36)]), 0, .02, on, band, "steel_dark", .01)
            leaf.bolts([(s * x, y) for x, y in ((.17, 2.2), (.8, 1.52), (.8, .92), (.2, .27), (.17, 1.22), (.83, 1.22))], on @ Matrix.Translation(Vector((0, 0, .025))), .022)
            leaf.prism(to([(.018, .7), (.05, .74), (.05, 1.7), (.018, 1.74)]), 0, .04, on, "state_light", bevel=.006)
        leaf.build(part, name, (0, 0, 0), move=[sign * .97, 0, 0])
