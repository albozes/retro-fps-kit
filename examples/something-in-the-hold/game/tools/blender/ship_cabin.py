"""The finished cabin, its door, and its pump. Run it in an empty Blender file:

    ns = runpy.run_path("<game>/tools/blender/ship_cabin.py")
    ns["cabin"]()        # collection ship_cabin, level_parts
    ns["door"](), ns["pump"]()      # each in its own empty file, type objects

Meters. x goes east, y north, z up, from the south-west corner of the room on the deck: x = game x - 15.25,
y = 26.75 - game z, z = game y - 4.5. The collision is in docs/levels/ship.layout ("Cabin").
"""
import math
import os
import random
import runpy

from mathutils import Matrix, Vector

P = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "ship_parts.py"))
Ship, facing, upright, octagon, circle, inset, light = P["Ship"], P["facing"], P["upright"], P["octagon"], P["circle"], P["inset"], P["S"]["light"]
PROFILE, HIGH, TOP, slope_foot, slope_top = P["PROFILE"], P["HIGH"], P["TOP"], P["slope_foot"], P["slope_top"]
ORIGIN = (15.25, -26.75, 4.5)
PLAN = [(.5, 0), (4.1, 0), (4.65, .55), (4.65, 2.0), (4.05, 2.6), (4.05, 4.9), (3.45, 5.5), (.65, 5.5), (0, 4.85), (0, .5)]
DOOR, NICHE, PORT = 1.25, 3.75, 1.4


def shifted(outline, x):
    return [(px + x, y) for px, y in outline]


def cabin():
    room = Ship(ORIGIN)
    room.shell(PLAN, PROFILE, ["wall", "wall", "wall"], floor="floor", ceiling="ceiling")
    west, east, north, south = facing((0, 0, 0), "e"), facing((4.05, 0, 0), "w"), facing((0, 5.5, 0), "s"), facing((0, 0, 0), "n")
    # Local x: west wall = y, east wall = -y, north wall = x, south wall = -x.

    # --- the door frame: thick, eight corners. The corridor has the other side
    outer, inner = octagon(2.1, 2.62, .5, .3), octagon(1.5, 2.3, .36, .16, y=.03)
    front = facing((0, DOOR, 0), "e")
    room.cut(octagon(1.6, 2.36, .38, .1, y=-.02), front, 1, 1, only=("wall",))
    room.ring(outer, inner, -.25, .36, front, "steel_light", .05, "steel_dark")
    room.bolts_on(inset(outer, .15), facing((.36, DOOR, 0), "e"), .36)
    # --- the bunk in its niche
    hole = octagon(2.0, 1.36, .3, y=.52)
    niche = facing((4.05, NICHE, 0), "w")
    room.cut(octagon(2.06, 1.42, .32, y=.49), niche, 1, .5, only=("wall",))
    room.ring(octagon(2.32, 1.68, .4, y=.36), hole, -.02, .16, niche, "steel_light", .04, "steel_dark")
    room.bolts_on(octagon(2.16, 1.52, .36, y=.44), facing((3.89, NICHE, 0), "w"), .34)
    room.niche(hole, 1.3, niche, "cream", "wall")
    bed = upright((4.7, NICHE, .5))
    room.box((1.2, 1.94, .2), bed, "linen", .05)
    room.cushion((.72, .46, .19), upright((4.7, NICHE + .66, .68), 4), "linen", .045)
    quilt(room)
    for y in (NICHE + .5, NICHE - .5):
        room.plate(-y, .3, .8, .34, slope_foot(4.05, "w"), "steel_light")
    # the reading lamp: its battery is weak. Its bulb follows the lamp of the layout
    reading = Ship(ORIGIN)
    room.tube([(5.33, NICHE + .5, 1.45), (5.2, NICHE + .5, 1.5), (5.12, NICHE + .5, 1.42)], .012, "steel_dark", 5)
    shade = Matrix.Translation(Vector((5.12, NICHE + .5, 1.44))) @ Matrix.Rotation(math.radians(205), 4, "Y")
    room.lathe([(.02, 0), (.035, .02), (.085, .12)], shade, "teal", 8)
    reading.lathe([(0, .07), (.05, .085), (0, .12)], shade, "bulb_on", 6)

    # --- desk and porthole
    desk = [(.02, 4.62), (1.38, 4.62), (1.6, 4.84), (1.6, 5.49), (.66, 5.49), (.02, 4.85)]
    room.prism(desk, .74, .82, upright((0, 0, 0)), "cream", "steel_dark", .02, True)
    room.box((.42, .7, .7), upright((1.32, 5.1, .03)), "cream", .05)
    for h in (.2, .42, .62):
        room.plate(1.32, h, .34, .17, facing((0, 4.75, 0), "s"), "steel_light", .03, .02)
    ring_out, ring_in = circle(.5, 12, PORT, 1.52), circle(.36, 12, PORT, 1.52)
    room.cut(circle(.42, 12, PORT, 1.52), north, 1, .5, only=("wall",))
    room.ring(ring_out, ring_in, -.02, .1, north, "steel_light", .03)
    pane = circle(.36, 12, PORT, 1.52)
    room.niche(pane, .24, north, "teal")
    # The real sky. The outside of a locker stands behind this wall, so the game must hide it (SKY_ in object-names.md).
    sky = Ship(ORIGIN)
    sky.face([north @ Vector((*p, -.24)) for p in pane], "black", toward=(PORT, 0, 1.52))
    room.bolts([(PORT + .43 * math.cos(k * math.tau / 8), 1.52 + .43 * math.sin(k * math.tau / 8)) for k in range(8)], facing((0, 5.4, 0), "s"), .02)
    on_desk(room)

    # --- the locker with clothes
    wardrobe(room)

    # --- pipes, vents, handles
    for y, side in ((2.55, west), (4.4, west)):
        room.handle(y, 1.5, .75, side)
    room.handle(-2.4, 1.5, .8, south)
    room.handle(-3.75, 1.5, .8, south)
    room.vent(-1.5, .37, .8, .4, slope_foot(0, "n"))
    room.vent(-3.0, .37, .8, .4, slope_foot(0, "n"))
    room.vent(3.75, .37, .7, .4, slope_foot(0, "e"))
    room.vent(-2.2, .52, .8, .5, slope_top(0, "n"))
    room.vent(3.6, .52, .8, .5, slope_top(0, "e"))
    room.vent(-3.75, .52, .8, .5, slope_top(4.05, "w"))
    room.grate(1.25, .52, 1.5)
    room.grate(2.95, .52, 1.5)
    room.tube([(.72, .6, 3.2), (.72, 4.7, 3.2), (.95, 4.95, 3.2), (3.2, 4.95, 3.2)], .06, "orange", 8, False)
    for y in (1.6, 3.0, 4.4):
        room.lathe([(.08, -.04), (.08, .04)], Matrix.Translation(Vector((.72, y, 3.2))) @ Matrix.Rotation(math.radians(90), 4, "X"), "steel_dark", 8)
    room.tube([(.8, .75, 3.24), (.8, 4.66, 3.24), (.99, 4.86, 3.24), (3.1, 4.86, 3.24)], .025, "steel_dark", 5, False)

    # --- the lamp on the ceiling, the string of lights
    red = Ship(ORIGIN)
    room.cage_lamp(2.4, 2.6, red)
    line = [Vector((3.98, 2.75, 2.28)), Vector((3.98, 4.8, 2.3)), Vector((3.4, 5.42, 2.22)), Vector((2.1, 5.42, 2.3))]
    bulbs = Ship(ORIGIN)
    for a, b in zip(line, line[1:]):
        count = max(2, round((b - a).length / .3))
        path = [a.lerp(b, k / count) - Vector((0, 0, .36 * (b - a).length * (k / count) * (1 - k / count))) for k in range(count + 1)]
        room.tube(path, .008, "black", 4, False)
        for p in path[1:-1]:
            room.lathe([(.014, -.05), (.014, 0)], upright(p), "black", 5)
            bulbs.lathe([(0, -.12), (.022, -.09), (.012, -.05)], upright(p), "glass_warm", 6)
    sock(room, path[1])
    # the lamp over the chest with the stun tool
    tool = Ship(ORIGIN)
    room.arm_lamp((3.12, 5.5, 1.2), (2.92, 5.0, 1.3), tool)
    # The family of the mechanic, beside the bunk. One more is over the pillow: the first thing that he sees
    room.framed(2.55, 1.72, north, 5)
    room.snapshot(2.42, 1.36, north, 0, -4)
    room.snapshot(2.6, 1.31, north, 1, 6, .009)
    room.snapshot(-(NICHE + .1), 1.32, facing((5.34, 0, 0), "w"), 1, 7)
    room.plant((.36, 4.3, 0))
    rug(room)
    growth(room, west, south)

    name = "ship_cabin"
    room.build("cabin", name)
    sky.build("SKY_cabin_port", name)
    red.build("LAMP_cabin_red", name)
    bulbs.build("LAMP_cabin_string", name)
    at = lambda *p: Vector(ORIGIN) + Vector(p)
    reading.build("LAMP_cabin_read", name)
    tool.build("LAMP_cabin_tool", name)
    light("LIGHT_cabin_fill", name, at(2.6, 2.3, 1.7), "#e6cf9c", 2.6, 7)
    light("LIGHT_cabin_growth", name, at(3.1, 4.6, 2.9), "#4fe0b0", .9, 2.6)
    light("LIGHT_cabin_port", name, at(PORT, 5.0, 1.6), "#8fb0ff", 1.6, 3.6)
    return {"faces": len(room.faces)}


def quilt(room):
    """It lies on the bed in folds and hangs over the edge of the niche."""
    rng = random.Random(4)
    along = [NICHE - .92 + k * .19 for k in range(8)]
    side = [(5.28, .74), (4.95, .8), (4.55, .79), (4.15, .77), (3.9, .72), (3.83, .6), (3.84, .42)]
    grid = [[Vector((x + (rng.uniform(-.02, .02) if x > 4 else -.02 - .02 * (n % 2)), y + (0 if x > 4 else rng.uniform(-.03, .03)), z + (rng.uniform(-.025, .035) if x > 4 else rng.uniform(-.05, .02) * (m == 6)))) for m, (x, z) in enumerate(side)] for n, y in enumerate(along)]
    # The length along the cloth gives the pattern, so the patches stay square over the edge.
    run = [0]
    for a, b in zip(side, side[1:]):
        run.append(run[-1] + math.dist(a, b))
    for n in range(len(along) - 1):
        for m in range(len(side) - 1):
            loop = [grid[n][m], grid[n + 1][m], grid[n + 1][m + 1], grid[n][m + 1]]
            uv = [(along[n] / 1.1, run[m] / 1.1), (along[n + 1] / 1.1, run[m] / 1.1), (along[n + 1] / 1.1, run[m + 1] / 1.1), (along[n] / 1.1, run[m + 1] / 1.1)]
            room.face(loop, "quilt", uv, away=(4.8, NICHE, .2))
    # its thick end
    for n in (0, len(along) - 1):
        for m in range(len(side) - 1):
            a, b = grid[n][m], grid[n][m + 1]
            room.face([a, b, b - Vector((-.03, 0, .06)), a - Vector((-.03, 0, .06))], "quilt", away=(4.6, NICHE, a.z))


def on_desk(room):
    top = .82
    room.lathe([(.045, 0), (.05, .02), (.05, .11), (.04, .11), (.038, .03), (0, .03)], upright((.45, 4.86, top)), "cream", 8)
    room.tube([(.5, 4.86, top + .09), (.54, 4.86, top + .08), (.54, 4.86, top + .04), (.5, 4.86, top + .03)], .009, "cream", 5, False)
    room.lathe([(.04, 0), (.04, .1), (.032, .1), (0, .06)], upright((.78, 5.3, top)), "steel_dark", 7)
    for k, mat in enumerate(("red", "straw", "teal")):
        room.tube([(.78, 5.3, top + .05), (.76 + k * .02, 5.28 + k * .02, top + .19 + k * .01)], .007, mat, 4)
    for k, turn in enumerate((8, -14)):
        room.prism(octagon(.21, .29, .01), 0, .006 + k * .004, upright((.78 + k * .1, 4.78, top), turn), "paper")
    room.box((.17, .24, .035), upright((1.12, 5.28, top), 12), "leather", .008)
    room.box((.15, .22, .03), upright((1.13, 5.28, top + .035), -8), "red", .008)
    # a screwdriver and a pair of small parts
    room.tube([(1.22, 4.8, top + .018), (1.3, 4.88, top + .018)], .016, "orange", 6)
    room.tube([(1.3, 4.88, top + .018), (1.38, 4.96, top + .018)], .006, "steel_light", 4)
    for x, y in ((1.05, 4.9), (1.1, 4.84), (.62, 5.12)):
        room.prism(circle(.018, 6), 0, .014, upright((x, y, top)), "steel_light")


def wardrobe(room):
    """A locker with cut corners. Its right door stands open a little."""
    front, y, w, h = 4.25, 1.28, 1.0, 2.12
    wall = facing((front, y, 0), "w")
    shape = octagon(w, h, .16, .06)
    room.cut(inset(shape, .03), wall, .05, .6, only=("wall",))
    room.ring(shape, inset(shape, .05), -.42, 0, wall, "steel", .02, "steel_dark")
    room.face([wall @ Vector((*p, -.35)) for p in inset(shape, .05)], "black", toward=(0, y, 1))
    room.tube([wall @ Vector((-.42, 1.86, -.17)), wall @ Vector((.42, 1.86, -.17))], .012, "steel_light", 5, False)
    for x, mat, long in ((.12, "wool_dark", .85), (.24, "teal", .95), (.35, "leather", .7)):
        cloth = [(x - .02, 1.84), (x + .05, 1.78), (x + .06, 1.84 - long), (x - .05, 1.84 - long), (x - .06, 1.78)]
        room.prism(cloth[::-1], -.3, -.06, wall, mat)
    leaf = [(-.48, .1), (-.42, .03), (-.012, .03), (-.012, h - .03), (-.35, h - .03), (-.48, h - .16)]
    room.prism(leaf, .0, .035, wall, "steel_light", "steel_dark", .012)
    for base in (.3, 1.62):
        louvers(room, -.25, base, wall @ Matrix.Translation(Vector((0, 0, .036))))
    room.handle(-.07, 1.05, .2, wall @ Matrix.Translation(Vector((0, 0, .03))), "steel_dark", .05, .012)
    hinge = wall @ Matrix.Translation(Vector((.48, 0, .0))) @ Matrix.Rotation(math.radians(38), 4, "Y")
    open_leaf = [(px - .48, py) for px, py in [(-px, py) for px, py in leaf][::-1]]
    room.prism(open_leaf, .0, .035, hinge, "steel_light", "steel_dark", .012, True)
    for base in (.3, 1.62):
        louvers(room, -.23, base, hinge @ Matrix.Translation(Vector((0, 0, .036))))
    # boots
    for x in (.1, .27):
        room.box((.09, .24, .1), wall @ Matrix.Rotation(math.radians(-90), 4, "X") @ Matrix.Translation(Vector((x, .16, .06))), "leather", .025)


def louvers(room, x, y, frame):
    for k in range(4):
        b = y + k * .055
        room.face([frame @ Vector(p) for p in ((x - .13, b, .018), (x + .13, b, .018), (x + .13, b + .04, 0), (x - .13, b + .04, 0))], "steel", toward=frame @ Vector((x, b, 3)))
        room.face([frame @ Vector(p) for p in ((x - .13, b, .018), (x + .13, b, .018), (x + .13, b - .004, 0), (x - .13, b - .004, 0))], "black", toward=frame @ Vector((x, b - 3, 1)))


def sock(room, place):
    x, y, z = place
    foot = [(-.04, 0), (-.045, -.2), (-.12, -.27), (-.1, -.33), (-.02, -.32), (.045, -.22), (.04, 0)]
    room.prism(foot[::-1], -.012, .012, facing((x, y - .02, z), "s"), "wool_dark", bevel=.006, back=True)
    room.box((.015, .02, .06), upright((x, y - .02, z - .03)), "straw", .003)


def rug(room):
    at = upright((2.3, 2.55, 0))
    rings = [(1.12, "wool"), (.88, "wool_dark"), (.76, "wool_light"), (.56, "wool"), (.2, "wool_dark")]
    for k, (radius, mat) in enumerate(rings):
        inner = rings[k + 1][0] if k + 1 < len(rings) else 0
        a, b = circle(radius, 16, stretch=.8), circle(inner or .001, 16, stretch=.8)
        for i in range(16):
            j = (i + 1) % 16
            room.face([at @ Vector((*p, .014)) for p in (a[i], a[j], b[j], b[i])], mat, toward=(2.3, 2.55, 9))
    edge = circle(1.12, 16, stretch=.8)
    for i in range(16):
        j = (i + 1) % 16
        room.face([at @ Vector((*edge[i], .014)), at @ Vector((*edge[j], .014)), at @ Vector((*edge[j], 0)), at @ Vector((*edge[i], 0))], "wool", away=(2.3, 2.55, .01))


def growth(room, west, south):
    """Little, but it is here already: out of the vent in the corner, on the floor below it."""
    roof = Matrix.Translation(Vector((0, 0, TOP))) @ Matrix.Rotation(math.pi, 4, "X")     # x stays, y turns around, z down
    rng = random.Random(12)
    middle = (3.05, -4.5)
    outline = [(middle[0] + math.cos(a) * r, middle[1] + math.sin(a) * r * .8) for a, r in ((k * math.tau / 12, rng.uniform(.28, .5)) for k in range(12))]
    room.fan(outline, middle, .07, roof, "barnacles")
    patch = (middle[0] - .12, middle[1] + .05)
    room.fan([(patch[0] + math.cos(k * math.tau / 8) * r, patch[1] + math.sin(k * math.tau / 8) * r) for k, r in enumerate((.17, .2, .15, .19, .21, .16, .18, .2))], patch, .13, roof, "polyps")
    room.kelp([(middle[0] + rng.uniform(-.38, .38), -middle[1] + rng.uniform(-.28, .28), TOP - .02) for _ in range(13)], 3, .75)
    room.kelp([(3.2 + k * .09, 4.62, 2.95) for k in range(4)], 8, .5)
    floor = upright((0, 0, 0))
    for x, y, seed, count in ((3.35, 4.45, 1, 7), (2.95, 4.75, 2, 4), (3.5, 3.4, 5, 3), (1.05, 1.0, 7, 3), (3.6, .7, 6, 5)):
        room.barnacles(x, y, floor, seed, count, .1 + count * .014)
    room.barnacles(-3.5, 1.25, south, 11, 4, .13)
    room.barnacles(4.62, 1.9, west, 13, 5, .14)
    # a root that crawls down in the corner behind the bunk
    room.tube([(3.62, 5.2, 3.0), (3.7, 5.17, 2.4), (3.66, 5.2, 1.7), (3.74, 5.13, 1.1), (3.6, 5.05, .5), (3.42, 4.9, .05)], [.05, .045, .04, .045, .035, .02], "skin", 6)
    room.tube([(3.7, 5.17, 2.4), (3.85, 5.02, 2.0), (3.8, 5.05, 1.5), (3.92, 4.92, 1.2)], [.035, .03, .025, .008], "skin", 5)


# --- things of the level with their own model --------------------------------

def door():
    """Two leaves that slide into the wall. Long side along x, the front looks south."""
    whole = octagon(1.66, 2.42, .4, .2)
    half = 1.66 / 2
    for sign, name in ((-1, "MOVE_left"), (1, "MOVE_right")):
        leaf = Ship()
        shape = [(half, .0 + .2), (half, 2.42 - .4), (half - .4, 2.42), (.0, 2.42), (.0, 0), (half - .2, 0)]
        shape = [(sign * x, y) for x, y in shape]
        if sign > 0:
            shape.reverse()
        # counterclockwise for the bevel
        area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(shape, shape[1:] + shape[:1]))
        if area < 0:
            shape.reverse()
        for side in ("s", "n"):
            face = facing((0, 0, 0), side)
            mirrored = shape if side == "s" else [(-x, y) for x, y in shape][::-1]
            leaf.prism(mirrored, 0, .07, face, "steel", "steel_dark", .02)
            s = sign if side == "s" else -sign
            on = face @ Matrix.Translation(Vector((0, 0, .068)))
            rib = lambda a, b, w=.07: beam(leaf, a, b, w, on)
            rib((s * .09, .1), (s * .09, 2.3))
            rib((s * .1, 1.55), (s * .62, 2.1))
            rib((s * .1, .8), (s * .62, .26))
            rib((s * .1, 1.18), (s * .76, 1.18), .09)
            inner = [(s * x, y) for x, y in ((.2, 1.0), (.2, .86), (.6, .46), (.74, .52), (.74, 1.0))]
            panel(leaf, inner, on, "cream")
            inner = [(s * x, y) for x, y in ((.2, 1.36), (.74, 1.36), (.74, 1.92), (.6, 1.94), (.2, 1.52))]
            panel(leaf, inner, on, "cream")
            leaf.bolts([(s * .7, .3), (s * .74, .75), (s * .74, 1.65), (s * .7, 1.99), (s * .3, 2.3), (s * .3, .1)], on, .024)
            leaf.handle(s * .3, 1.18, .34, on @ Matrix.Translation(Vector((0, 0, .03))), "orange", .08, .02)
            # the light of its state: beside the seam
            leaf.prism([(s * x, y) for x, y in ((.02, .9), (.05, .93), (.05, 1.43), (.02, 1.46))][::1 if s > 0 else -1], 0, .035, on, "state_light", bevel=.006)
        leaf.build(name, "cabin_door", (0, 0, 0), move=[sign * .84, 0, 0])
    return {}


def beam(shape, a, b, w, frame):
    a, b = Vector(a), Vector(b)
    side = Vector((-(b - a).y, (b - a).x)).normalized() * w / 2
    shape.prism([tuple(a - side), tuple(b - side), tuple(b + side), tuple(a + side)], 0, .03, frame, "steel_light", "steel", .012)


def panel(shape, outline, frame, mat):
    area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(outline, outline[1:] + outline[:1]))
    shape.prism(outline if area > 0 else outline[::-1], 0, .015, frame, mat, "steel_dark", .008)


def pump():
    """A sturdy yellow box with a big lever. 0.55 wide (x), 0.4 deep (y), 0.9 high. The front looks south."""
    body = Ship()
    body.box((.55, .4, .07), upright((0, 0, 0)), "steel_dark", .025)
    body.box((.46, .32, .56), upright((0, .01, .06)), "yellow", .06)
    body.box((.5, .35, .08), upright((0, .01, .57)), "steel_dark", .015)     # higher than the yellow box, or both tops flicker
    front = facing((0, -.15, 0), "s")
    body.bolts([(x, y) for x in (-.17, .17) for y in (.14, .52)], front, .018)
    # a round gauge, and the light of its state
    body.lathe([(.075, 0), (.075, .025), (.062, .03)], front @ Matrix.Translation(Vector((-.07, .4, 0))), "steel_light", 10)
    body.face([front @ Vector((-.07 + .062 * math.cos((k + .5) * math.tau / 10), .4 + .062 * math.sin((k + .5) * math.tau / 10), .028)) for k in range(10)], "paper", toward=(0, -9, .4))
    body.face([front @ Vector(p) for p in ((-.074, .4, .03), (-.064, .396, .03), (-.03, .435, .03))], "red", toward=(0, -9, .4))
    body.lathe([(.032, 0), (.032, .02), (.02, .035), (0, .04)], front @ Matrix.Translation(Vector((.1, .43, 0))), "state_light", 8)
    body.plate(0, .22, .3, .13, front, "steel_dark", .02, .015, False)
    # two cylinders with pistons, and the hose to the door (the door is on the left of a person who looks at the pump)
    for x in (-.13, .13):
        body.lathe([(.06, 0), (.06, .13), (.045, .15), (.02, .15)], upright((x, .06, .62)), "steel_light", 8)
        body.lathe([(.018, .15), (.018, .22), (0, .22)], upright((x, .06, .62)), "steel", 6)
    body.tube([(-.22, .1, .3), (-.34, .1, .28), (-.42, .14, .18), (-.52, .15, .08), (-.72, .15, .05)], .028, "black", 6)
    body.tube([(-.22, .1, .3), (-.25, .1, .3)], .042, "steel_light", 6)
    for x in (-.05, .05):
        body.box((.03, .1, .16), upright((x, -.06, .6)), "steel_dark", .012)
    body.build("pump", "cabin_pump")
    # It leans to the front at rest. A stroke goes from 10 degrees behind upright to 46 before it, so it never touches the wall.
    lever = Ship()
    lean = Matrix.Rotation(math.radians(18), 4, "X")
    on = lambda *p: lean @ Vector(p)
    lever.tube([(-.08, 0, 0), (.08, 0, 0)], .03, "steel_light", 8)
    lever.tube([on(0, 0, -.02), on(0, 0, .62)], [.026, .02], "steel_light", 6)
    lever.tube([on(-.2, 0, .66), on(.2, 0, .66)], .034, "orange", 8)
    lever.lathe([(0, 0), (.035, 0), (.045, .02), (.045, .07), (.035, .09), (0, .09)], lean @ upright((0, 0, .6)), "steel_dark", 8)
    obj = lever.build("LEVER_pump", "cabin_pump", lean=28.0)
    obj.location = (0, -.06, .72)
    return {}
