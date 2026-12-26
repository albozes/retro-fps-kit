"""The parts of the ship that come back in each room: materials, vents, handles, bolts, lamps, growth.

    P = runpy.run_path("<game>/tools/blender/ship_parts.py")
    room = P["Ship"](origin)          # a Shape of the kit (kit/tools/blender/shapes.py) with the materials of the ship

The look: art/prompts/rooms.md. No corner has 90 degrees. Cream walls, teal floor, orange things for the hand,
yellow only for what a player can use, purple and mint only for the aliens.
"""
import math
import os
import random
import runpy

from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../.."))
S = runpy.run_path(os.path.join(ROOT, "kit/tools/blender/shapes.py"))
facing, upright, octagon, circle, inset = (S[k] for k in ("facing", "upright", "octagon", "circle", "inset"))
T = "art/textures/ship/"

# The wall of each room of the deck: it leans in below SLOPE and above HIGH.
SLOPE, HIGH, TOP, FOOT, LEAN = .75, 2.35, 3.3, .3, .62
PROFILE = [(0, FOOT), (SLOPE, 0), (HIGH, 0), (TOP, LEAN)]


def _look(name, meters, **more):
    return {"texture": f"{T}{name}.png", "meters": meters, **more}


MATERIALS = {
    "wall": _look("wall", 2.6, normal=T + "wall_normal.png"),
    "floor": _look("floor", 2.4, normal=T + "floor_normal.png"),
    "ceiling": _look("ceiling", 3, normal=T + "ceiling_normal.png"),
    "steel": _look("steel", 1.2),
    "steel_light": _look("steel", 1.2, color="#fff0dc"),
    "steel_dark": _look("steel_dark", 1.2),
    "yellow": _look("paint_yellow", .9),
    "orange": _look("paint_orange", .8),
    "cream": _look("paint_cream", 1),
    "white": _look("paint_white", 1),
    "screens": _look("screens", 1),
    "linen": _look("linen", .9),
    "quilt": _look("quilt", 1.1),
    "wool": _look("wool", .7),
    "wool_dark": _look("wool", .7, color="#a86a58"),
    "wool_light": _look("linen", .9, color="#d39a52"),
    "leather": _look("leather", .9),
    "barnacles": _look("barnacles", .7),
    "skin": _look("skin", .6),
    "kelp": _look("kelp", .5),
    "polyps": _look("polyps", .5, emission="#1f8a70", strength=.35),
    "photos": _look("photos", 1),
    "stars": _look("stars", 1, glow=1.2),
    "black": {"color": "#14130f"},
    "pad": _look("leather", .8, color="#b98a78"),
    "dark_wall": _look("wall", 2.6, normal=T + "wall_normal.png", color="#75695e"),
    "dark_ceiling": _look("ceiling", 3, normal=T + "ceiling_normal.png", color="#6a6a6a"),
    "strap": _look("linen", .5, color="#d9762c"),
    "canvas": _look("linen", .8, color="#8f8a62"),
    "canister": _look("paint_cream", 1, color="#4f7f9a"),
    "aid": _look("paint_cream", 1, color="#3f8a5a"),
    "clay": {"color": "#9c4a2c"},
    "earth": {"color": "#2b2018"},
    "straw": {"color": "#6e5a34"},
    "paper": {"color": "#d8cdb0"},
    "teal": {"color": "#3f7f7c"},
    "paint_teal": _look("paint_cream", 1, color="#5f9a96"),
    "egg": _look("polyps", .7),
    "red": {"color": "#a83a2c"},
    "glass_red": {"color": "#7a1c14"},
    "orb": {"color": "#2f8f78"},
    "cloth_blue": _look("linen", .9, color="#5f7488"),
    "cloth_grey": _look("linen", .9, color="#b8ab98"),
    "root": _look("skin", .8, color="#e2efae"),
    "glass_warm": {"color": "#8a7350"},
    "bulb": {"color": "#a08a5c"},
    "bulb_on": {"color": "#fff0c8", "emission": "#ffdf9a", "strength": 1},
    "state_light": {"color": "#2a2a28"},
}


LOCKER = .9       # the `back` of a doorway to a locker: past the cut corners of its inner wall


class Ship(S["Shape"]):
    def __init__(self, origin=(0, 0, 0)):
        super().__init__(MATERIALS, origin)
        self.profile = PROFILE      # the wall that on_wall and vine climb. A higher room sets its own

    def bolts(self, places, frame, radius=.028, mat="steel_light"):
        for x, y in places:
            at = frame @ _move(x, y, 0)
            self.prism(circle(radius, 6), -.005, radius * .8, at, mat)

    def bolts_on(self, outline, frame, every=.32, radius=.028):
        """Bolts along an outline, with even gaps on each side."""
        for i, a in enumerate(outline):
            b = outline[(i + 1) % len(outline)]
            length = math.dist(a, b)
            count = max(1, round(length / every))
            self.bolts([(a[0] + (b[0] - a[0]) * (k + .5) / count, a[1] + (b[1] - a[1]) * (k + .5) / count) for k in range(count)], frame, radius)

    def handle(self, x, y, length, frame, mat="orange", out=.11, radius=.028):
        """A pipe to hold on to, along y of the frame."""
        c, low, high = .06, y - length / 2, y + length / 2
        self.tube([frame @ Vector(p) for p in ((x, low, 0), (x, low, out - c), (x, low + c, out), (x, high - c, out), (x, high, out - c), (x, high, 0))], radius, mat, 6, False)
        for h in (low, high):
            self.prism(circle(radius * 2, 8, x, h), 0, .02, frame, mat)

    def vent(self, x, y, w, h, frame, slats=6):
        """An air vent: a frame with cut corners, a dark back, slanted slats."""
        outer = [(px + x, py) for px, py in octagon(w, h, .07, y=y - h / 2)]
        inner = [(px + x, py) for px, py in octagon(w - .1, h - .1, .04, y=y - h / 2 + .05)]
        self.ring(outer, inner, -.01, .035, frame, "steel", .012, "steel_dark")
        self.face([frame @ Vector((*p, .004)) for p in inner], "black", toward=frame @ Vector((x, y, 1)))
        step = (h - .1) / slats
        for k in range(slats):
            b = y - h / 2 + .05 + step * k
            self.face([frame @ Vector(p) for p in ((x - w / 2 + .05, b + step * .1, .026), (x + w / 2 - .05, b + step * .1, .026), (x + w / 2 - .05, b + step * .75, .008), (x - w / 2 + .05, b + step * .75, .008))],
                      "steel", toward=frame @ Vector((x, b, 1)))

    def plate(self, x, y, w, h, frame, mat="cream", cut=.05, out=.03, grip=True):
        """A drawer or a small hatch with a grip."""
        self.prism([(px + x, py) for px, py in octagon(w, h, cut, y=y - h / 2)], 0, out, frame, mat, "steel_dark", .015)
        if grip:
            self.prism([(px + x, py) for px, py in octagon(w * .3, .05, .015, y=y + h * .15)], out, out + .02, frame, "steel_dark", bevel=.006)

    # --- things that come back

    def grate(self, x, y, w, turn=0):
        """An air channel in the floor, w meters long. turn 90: from south to north."""
        at = upright((x, y, 0), turn)
        outer, inner = octagon(w, .3, .06, y=-.15), octagon(w - .08, .22, .03, y=-.11)
        self.ring(outer, inner, 0, .014, at, "steel_dark", .005)
        self.face([at @ Vector((*p, .004)) for p in inner], "black", toward=(x, y, 9))
        count = round(w / .085)
        for k in range(1, count):
            a = -w / 2 + k * w / count
            self.face([at @ Vector(p) for p in ((a - .016, -.11, .011), (a + .016, -.11, .011), (a + .016, .11, .011), (a - .016, .11, .011))], "steel", toward=(x, y, 9))

    def plant(self, place, seed=9):
        """A dead plant in a pot."""
        at = upright(place)
        self.lathe([(.11, 0), (.16, .24), (.18, .24), (.18, .31), (.155, .31), (.15, .27), (0, .27)], at, "clay", 10)
        self.lathe([(.15, .275), (0, .29)], at, "earth", 8)
        base = Vector(place) + Vector((0, 0, .27))
        rng = random.Random(seed)
        for k in range(7):
            a = k * math.tau / 7 + rng.uniform(-.3, .3)
            out = Vector((math.cos(a), math.sin(a), 0))
            reach, high = rng.uniform(.16, .26), rng.uniform(.35, .62)
            path = [base, base + out * .03 + Vector((0, 0, high * .7)), base + out * reach * .55 + Vector((0, 0, high)), base + out * reach + Vector((0, 0, high * .72)), base + out * reach * 1.1 + Vector((0, 0, high * .35))]
            self.tube(path[:3], [.012, .009, .006], "straw", 4, False)
            self.strip(path[2:], [.02, .06, .008], "straw", (-out.y, out.x, 0))

    def framed(self, x, y, frame, angle=0, size=.5):
        """The framed picture of the family."""
        at = frame @ _move(x, y, 0) @ Matrix.Rotation(math.radians(angle), 4, "Z")
        rim = lambda w, h: [(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)]
        self.ring(rim(size, size * .76), rim(size * .84, size * .6), 0, .03, at, "leather", .01)
        self._photo(at, size * .86, size * .62, (0, .5, 180 / 256, 1), .006)

    def snapshot(self, x, y, frame, which, angle=0, out=.006):
        """A small photo with tape. which: 0 or 1."""
        self._photo(frame @ _move(x, y, 0) @ Matrix.Rotation(math.radians(angle), 4, "Z"), .16, .16, (which * .5, 0, which * .5 + .5, .5), out)

    def _photo(self, at, w, h, part, out):
        u0, v0, u1, v1 = part
        self.face([at @ Vector(p) for p in ((-w / 2, -h / 2, out), (w / 2, -h / 2, out), (w / 2, h / 2, out), (-w / 2, h / 2, out))], "photos", [(u0, v0), (u1, v0), (u1, v1), (u0, v1)], toward=at @ Vector((0, 0, 9)))

    def arm_lamp(self, foot, head, glass, turn=0, size=1.0):
        """A lamp on a bent arm. `foot`: its plate on a wall that looks south. `head`: the top of its shade, which shines down."""
        foot, head = Vector(foot), Vector(head)
        self.lathe([(.06 * size, 0), (.06 * size, .02), (.03 * size, .035), (0, .035)], Matrix.Translation(foot) @ Matrix.Rotation(math.radians(90), 4, "X"), "steel_dark", 8)
        self.tube([foot, foot + Vector((0, -.08, .02)), Vector((head.x, (foot.y + head.y) / 2, head.z + .16 * size)), head + Vector((0, 0, .1 * size)), head], .013 * size, "steel_light", 6)
        shade = Matrix.Translation(head) @ Matrix.Rotation(math.radians(180), 4, "X") @ Matrix.Rotation(math.radians(turn), 4, "Z")
        self.lathe([(.025 * size, -.02 * size), (.05 * size, .02 * size), (.14 * size, .13 * size)], shade, "teal", 8)
        glass.lathe([(0, .125 * size), (.105 * size, .11 * size), (0, .1 * size)], shade, "bulb_on", 8)

    def cage_lamp(self, x, y, glass, top=TOP):
        """A caged lamp on the ceiling. glass: a second Ship for its glass, for `LAMP_`."""
        self.lathe([(.12, -.12), (.12, -.09), (.19, -.05), (.19, 0)], upright((x, y, top)), "steel_dark", 8)
        self.face([(x + .12 * math.cos((k + .5) * math.tau / 8), y + .12 * math.sin((k + .5) * math.tau / 8), top - .12) for k in range(8)], "steel_dark", toward=(x, y, 0))
        for k in range(4):
            c, s = math.cos(k * math.tau / 4 + .4), math.sin(k * math.tau / 4 + .4)
            self.tube([(x + c * .11, y + s * .11, top - .1), (x + c * .11, y + s * .11, top - .28), (x + c * .05, y + s * .05, top - .34)], .009, "steel_dark", 4, False)
        glass.lathe([(0, -.3), (.07, -.27), (.085, -.2), (.085, -.12)], upright((x, y, top)), "glass_red", 8)

    def ceiling_light(self, x, y, long, glass, turn=0, top=TOP):
        """A flat lamp with cut corners. It is dark until the power is back."""
        at = upright((x, y, top)) @ Matrix.Rotation(math.radians(turn), 4, "Z") @ Matrix.Rotation(math.pi, 4, "X")
        self.ring(octagon(long, .34, .08, y=-.17), octagon(long - .1, .24, .05, y=-.12), 0, .07, at, "steel_dark", .015)
        glass.face([at @ Vector((*p, .045)) for p in octagon(long - .1, .24, .05, y=-.12)], "glass_warm", toward=(x, y, 0))

    def window(self, x, y, w, h, frame, deep=.52, cut=.28, reveal="teal"):
        """A window with cut corners through the hull."""
        hole = [(px + x, py) for px, py in octagon(w, h, cut, y=y - h / 2)]
        self.cut(inset(hole, -.05), frame, .6, .4, only=("wall",))
        self.ring(inset(hole, -.14), hole, -.02, .09, frame, "steel_light", .03)
        self.niche(hole, deep, frame, reveal)
        self.bolts_on(inset(hole, -.07), frame @ _move(0, 0, .09), .4, .02)

    def doorway(self, frame, out=.42, w=1.9, h=2.45, mat="steel_light", back=.3):
        """The thick frame around a door of the deck. back: how far it goes behind the wall. A locker needs LOCKER: its own wall stands so far away. The door itself (`ship_hatch`, `bridge_door`) fills the hole in the wall."""
        inner = octagon(w, h, .42, .16, y=.03)
        self.cut(octagon(w + .1, h + .06, .44, .1, y=-.02), frame, 1.2, 1, only=("wall", "paint_teal"))
        self.ring(octagon(w + .6, h + .42, .58, .3), inner, -back, out, frame, mat, .05, "steel_dark")
        if back > .3:   # the end that a person inside the locker sees
            turned = lambda o: [(-x, y) for x, y in o][::-1]
            self.ring(turned(octagon(w + .6, h + .42, .58, .3)), turned(inner), 0, back, frame @ Matrix.Rotation(math.pi, 4, "Y"), "steel_dark", .03)
        self.bolts_on(octagon(w + .3, h + .2, .5, .22, y=.02), frame @ _move(0, 0, out), .4)

    def locker(self, x0, x1, y0, y1, z, seed, door, high=4.4):
        """The inside of a locker where the aliens wait: dark, wet, full of growth. door: the side with the door, "e" or "w".
        Build it before its `doorway`: that cuts the hole."""
        c = .5
        plan = [(x0 + c, y0), (x1 - c, y0), (x1, y0 + c), (x1, y1 - c), (x1 - c, y1), (x0 + c, y1), (x0, y1 - c), (x0, y0 + c)]
        inside = Ship(self.origin)
        inside.shell(plan, [(0, .1), (.6, 0), (2.5, 0), (high, .3)], ["wall"] * 3, floor="floor", ceiling="ceiling")
        rng, mx, my = random.Random(seed), (x0 + x1) / 2, (y0 + y1) / 2
        inside.profile = [(0, .1), (.6, 0), (2.5, 0), (high, .3)]
        for n, (frame, at) in enumerate(((facing((x1, 0, 0), "w"), -1), (facing((x0, 0, 0), "e"), 1), (facing((0, y0, 0), "n"), 0), (facing((0, y1, 0), "s"), 2))):
            for k in (-.55, 0, .55):
                middle = {-1: -my, 1: my, 0: -mx, 2: mx}[at]
                if at == {"e": -1, "w": 1}[door] or at in (-1, 1) and k == 0:
                    continue        # no roots in the door
                inside.vine(frame, middle + k * (1.3 if at in (-1, 1) else 1), seed * 10 + n * 3 + int(k * 2), rng.uniform(2.8, 4.4), .06, "skin" if k == 0 else "root", 4)
        inside.mound(mx, my, .7, seed, "barnacles", .06)
        inside.kelp([(rng.uniform(x0 + .5, x1 - .5), rng.uniform(y0 + .5, y1 - .5), high - .05) for _ in range(22)], seed, 1.3, broad=1.6)
        self.faces += [([p + Vector((0, 0, z)) for p in points], *rest) for points, *rest in inside.faces]

    def crate(self, x, y, w, d, h, turn=0, belts=2, low=0):
        """A cargo box with cut edges, belts and a grip. w along x before the turn."""
        at = upright((x, y, low), turn)
        self.box((w, d, h - .02), at @ _move(0, 0, .02), "cream", .09)
        self.box((w - .1, d - .1, .06), at, "steel_dark", .02)
        for side, turned, wide in (("s", 0, d), ("n", 180, d)):
            front = at @ Matrix.Rotation(math.radians(turned), 4, "Z") @ facing((0, -wide / 2, 0), "s")
            self.plate(0, h * .52, w * .34, h * .3, front, "steel_dark", .03, .012, False)
            self.tube([front @ Vector(p) for p in ((-.09, h * .5, .01), (-.09, h * .5, .05), (.09, h * .5, .05), (.09, h * .5, .01))], .014, "orange", 5, False)
            self.bolts([(s * w * .4, y) for s in (-1, 1) for y in (h * .16, h * .7)], front, .022)
        for side in ("e", "w"):  # the ends: a plate with a wide orange band
            end = at @ facing((w / 2 if side == "e" else -w / 2, 0, 0), side)
            self.plate(0, h * .42, d * .62, h * .5, end, "steel_light", .06, .014, True)
            self.plate(0, h * .3, d * .5, h * .12, end @ _move(0, 0, .014), "orange", .02, .008, False)
        # the gap under the lid
        self.prism(octagon(w + .012, d + .012, .094, y=-d / 2 - .006), 0, .03, at @ _move(0, 0, h * .79), "steel_dark")
        for k in range(belts):
            bx = (k + .5) / belts * w - w / 2 if belts > 1 else 0
            bx *= 1.25
            for p, q in (((0, h + .001), None),):
                loop = [(bx, -d / 2 - .006, .04), (bx, -d / 2 - .006, h - .085), (bx, -d / 2 + .085, h + .006), (bx, d / 2 - .085, h + .006), (bx, d / 2 + .006, h - .085), (bx, d / 2 + .006, .04)]
                self.strip([at @ Vector(v) for v in loop], .08, "leather", at.to_3x3() @ Vector((1, 0, 0)))
            self.box((.11, .03, .09), at @ _move(bx, -d / 2 - .012, h * .62), "steel_light", .012)

    def rib(self, half, frame, thick=.2, deep=.16):
        """An arch that follows the profile of a corridor with the width 2 x half. z of the frame goes along the corridor."""
        outline = [(-half + FOOT, 0), (half - FOOT, 0), (half, SLOPE), (half, HIGH), (half - LEAN, TOP), (-half + LEAN, TOP), (-half, HIGH), (-half, SLOPE)]
        inner = [(x, -.1 if k < 2 else y) for k, (x, y) in enumerate(inset(outline, thick))]
        outer = [(x, -.12 if k < 2 else y) for k, (x, y) in enumerate(inset(outline, -.05))]
        self.ring(outer, inner, -deep, deep, frame, "cream", .04, "steel_light")
        back = frame @ Matrix.Rotation(math.pi, 4, "Y")
        self.ring([(-x, y) for x, y in outer][::-1], [(-x, y) for x, y in inner][::-1], deep - .05, deep, back, "cream", .04)
        self.bolts([(s * (half - thick * .5), y) for s in (-1, 1) for y in (1.0, 1.55, 2.1)], frame @ _move(0, 0, deep), .026)
        self.bolts([(s * (half - thick * .5), y) for s in (-1, 1) for y in (1.0, 1.55, 2.1)], back @ _move(0, 0, deep), .026)
        # a flat strip on the floor closes the arch
        self.face([frame @ Vector(p) for p in ((-half + FOOT, .008, -deep), (half - FOOT, .008, -deep), (half - FOOT, .008, deep), (-half + FOOT, .008, deep))], "steel_dark", toward=frame @ Vector((0, 9, 0)))

    # --- the aliens

    def barnacles(self, x, y, frame, seed, count=5, spread=.16):
        """A group of barnacles on a crust. Low, so nobody trips."""
        rng = random.Random(seed)
        crust = [(x + math.cos(a) * r, y + math.sin(a) * r) for a, r in ((k * math.tau / 9, spread * rng.uniform(.8, 1.35)) for k in range(9))]
        self.fan(crust, (x, y), .035, frame, "barnacles")
        for k in range(count):
            a, r = rng.uniform(0, math.tau), spread * math.sqrt(rng.random()) * .9
            size = rng.uniform(.03, .065)
            at = frame @ _move(x + math.cos(a) * r, y + math.sin(a) * r, .01)
            self.lathe([(size, 0), (size * .5, size * 1.1), (size * .3, size * .75), (0, size * .5)], at, "cream", 6)

    def fan(self, outline, middle, height, frame, mat):
        """A flat mound: high in the middle, zero at the edge."""
        top = frame @ Vector((*middle, height))
        for i, p in enumerate(outline):
            q = outline[(i + 1) % len(outline)]
            self.face([frame @ Vector((*p, .003)), frame @ Vector((*q, .003)), top], mat, toward=frame @ Vector((*middle, 9)))

    def on_wall(self, frame, x, run, out=0):
        """A point on the leaning wall: run meters up from the floor along its surface, and on over the ceiling."""
        path, k = [*self.profile, (self.profile[-1][0], self.profile[-1][1] + 3)], 0
        while k < len(path) - 2 and run > math.dist(path[k], path[k + 1]):
            run -= math.dist(path[k], path[k + 1])
            k += 1
        a, b = Vector(path[k]), Vector(path[k + 1])
        way = (b - a).normalized()
        p = a + way * run + Vector((-way.y, way.x)) * out
        return frame @ Vector((x, p.x, p.y))

    def vine(self, frame, x, seed, long=3.2, radius=.05, mat="root", leaves=5):
        """A root that climbs up a wall and over the ceiling, with leaves that hang from it."""
        rng = random.Random(seed)
        steps, drift, points = 9, rng.uniform(-.25, .25), []
        for k in range(steps + 1):
            t = k / steps
            points.append(self.on_wall(frame, x + drift * t + .13 * math.sin(t * 7 + seed), long * t, .02 + .035 * rng.random()))
        before, self.smooth = self.smooth, True
        self.tube(points, [radius * (1.15 - .95 * k / steps) * rng.uniform(.85, 1.2) for k in range(steps + 1)], mat, 6)
        if rng.random() < .75:  # a branch
            k = rng.randrange(3, 6)
            side = rng.choice((-1, 1))
            base = long * k / steps
            self.tube([points[k]] + [self.on_wall(frame, x + drift * k / steps + side * (.12 + .16 * n), base + .22 * n, .03) for n in (1, 2, 3)], [radius * .6, radius * .5, radius * .35, .008], mat, 5)
        self.smooth = before
        for _ in range(leaves):
            k = rng.randrange(4, steps + 1)
            self.kelp([points[k]], rng.random(), rng.uniform(.3, .75))

    def mound(self, x, y, radius, seed, mat="barnacles", high=.06, frame=None):
        """A flat patch of growth with an uneven edge."""
        rng = random.Random(seed)
        edge = [(x + math.cos(k * math.tau / 11) * r, y + math.sin(k * math.tau / 11) * r) for k, r in ((k, radius * rng.uniform(.65, 1.25)) for k in range(11))]
        self.fan(edge, (x, y), high, frame or upright((0, 0, 0)), mat)

    def eggs(self, x, y, glass, seed=1, sizes=(.3, .2, .15)):
        """A nest with glowing eggs. glass: a second Ship, for `LAMP_`."""
        rng = random.Random(seed)
        self.mound(x, y, .62, seed, "barnacles", .1)
        self.mound(x + .1, y - .08, .4, seed + 1, "kelp", .15)
        glass.smooth = self.smooth = True
        turn = rng.uniform(0, math.tau)
        for k, r in enumerate(sizes):
            a, far = turn + k * math.tau / len(sizes), .1 if k == 0 else .3 + r * .4
            px, py = x + math.cos(a) * far, y + math.sin(a) * far
            at = upright((px, py, .06)) @ Matrix.Rotation(rng.uniform(-.14, .14), 4, "X")
            glass.lathe([(0, 0), (r * .62, r * .2), (r * .95, r * .75), (r, r * 1.15), (r * .86, r * 1.75), (r * .5, r * 2.3), (0, r * 2.5)], at, "egg", 10)
            for n in range(5):  # roots that hold it
                b = n * math.tau / 5 + k
                c, s = math.cos(b), math.sin(b)
                self.tube([(px + c * r * 1.7, py + s * r * 1.7, .01), (px + c * r * 1.15, py + s * r * 1.15, .1), (px + c * r * .98, py + s * r * .98, .06 + r * .9)], [.03, .035, .008], "root", 5, False)
        glass.smooth = self.smooth = False
        self.stalks(x, y, seed, 9, 1.0, .55)

    def stalks(self, x, y, seed, count=6, high=.9, spread=.3):
        """Kelp that stands on the floor, as if it were under water."""
        rng = random.Random(seed)
        for _ in range(count):
            a, r = rng.uniform(0, math.tau), spread * math.sqrt(rng.random())
            foot, size, turn = Vector((x + math.cos(a) * r, y + math.sin(a) * r, 0)), high * rng.uniform(.5, 1.15), rng.uniform(0, math.pi)
            across, lean = Vector((math.cos(turn), math.sin(turn), 0)), Vector((-math.sin(turn), math.cos(turn), 0))
            wide = rng.uniform(.05, .1)
            path = [foot + Vector((0, 0, size * t)) + lean * (.1 * math.sin(t * 4 + a)) for t in (0, .25, .5, .75, 1)]
            self.strip(path, [wide * .5, wide, wide * .9, wide * .6, .01], "kelp", across)

    def orb(self, x, y, high, glass, seed=1, radius=.09):
        """A glowing fruit on a stalk. glass: a second Ship, for `LAMP_`."""
        self.smooth = glass.smooth = True
        self.tube([(x, y, 0), (x + .05, y - .02, high * .4), (x - .02, y + .03, high * .8), (x, y, high)], [.05, .03, .022, .03], "root", 6)
        glass.lathe([(0, 0), (radius * .7, radius * .3), (radius, radius), (radius * .75, radius * 1.65), (0, radius * 2)], upright((x, y, high)), "orb", 9)
        self.smooth = glass.smooth = False
        rng = random.Random(seed)
        for k in range(4):
            a = k * math.tau / 4 + rng.uniform(-.3, .3)
            c, s = math.cos(a), math.sin(a)
            self.strip([(x, y, high - .02), (x + c * radius * .95, y + s * radius * .95, high + radius * .7), (x + c * radius * 1.25, y + s * radius * 1.25, high + radius * 1.6)], [.05, .06, .01], "kelp", (-s, c, 0))
        self.stalks(x, y, seed, 5, high * .9, .22)

    def kelp(self, places, seed, length=.7, mat="kelp", broad=1):
        """Leaves that hang down from these points."""
        rng = random.Random(seed)
        for p in places:
            size, turn = length * rng.uniform(.55, 1.15), rng.uniform(0, math.pi)
            across, lean = Vector((math.cos(turn), math.sin(turn), 0)), Vector((-math.sin(turn), math.cos(turn), 0))
            path = [Vector(p) + Vector((0, 0, -size * t)) + lean * (.07 * math.sin(t * 5 + turn)) for t in (0, .25, .5, .75, 1)]
            wide = rng.uniform(.05, .1) * broad
            self.strip(path, [wide * .6, wide, wide * .85, wide * .6, .012], mat, across)


def _move(x, y, z):
    return Matrix.Translation(Vector((x, y, z)))


def slope_foot(line, side):
    """The frame on the lower slanted wall: y goes up along the slope, from the floor."""
    out = {"n": (0, 1), "e": (1, 0), "s": (0, -1), "w": (-1, 0)}[side]
    base = {"n": (0, line), "s": (0, line), "e": (line, 0), "w": (line, 0)}[side]
    return facing((base[0] + out[0] * FOOT, base[1] + out[1] * FOOT, 0), side, -math.degrees(math.atan2(FOOT, SLOPE)))


def slope_top(line, side):
    """The frame on the upper slanted wall: y goes up along the slope, from HIGH."""
    base = {"n": (0, line), "s": (0, line), "e": (line, 0), "w": (line, 0)}[side]
    return facing((base[0], base[1], HIGH), side, math.degrees(math.atan2(LEAN, TOP - HIGH)))
