"""The small items of the ship: charges, first aid kit, shells, and the chest below each weapon. Run it with make.py:

    make("objects", "ammo_charges", "ship_items", "charges"), make("objects", "medkit", "ship_items", "medkit")
    make("objects", "ammo_shells", "ship_items", "shells"), make("objects", "tool_chest", "ship_items", "chest")

The origin is the middle of the bottom. The front looks to -y (south). game/data/view/weaponItems.json names the models.
A player comes from any side and looks down on most of them: the back and the top are finished too.
"""
import math
import os
import random
import runpy

from mathutils import Matrix, Vector

P = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "ship_parts.py"))
Ship, facing, upright, octagon, circle, inset = (P[k] for k in ("Ship", "facing", "upright", "octagon", "circle", "inset"))
T = "art/textures/ship/"
move = lambda x, y, z: Matrix.Translation(Vector((x, y, z)))

# Small things need a finer grain than walls: a smaller tile of the same textures.
P["MATERIALS"].update({
    "item_orange": {"texture": T + "paint_orange.png", "meters": .45},
    "item_steel": {"texture": T + "steel.png", "meters": .5},
    "item_dark": {"texture": T + "steel_dark.png", "meters": .5},
    "item_white": {"texture": T + "paint_white.png", "meters": .5, "emission": "#fff4e0", "strength": .06},
    "item_green": {"texture": T + "paint_white.png", "meters": .5, "color": "#1f8a45", "emission": "#0f7a38", "strength": .22},
    "item_cross": {"color": "#f4f6ec", "emission": "#f0fff0", "strength": .75},
    "charge": {"color": "#8fc8f0", "emission": "#7cc8ff", "strength": 1.1},
    "charge_core": {"color": "#e4f6ff", "emission": "#dcf4ff", "strength": 1.5},
    "husk": {"texture": T + "kelp.png", "meters": .3, "color": "#c8e0a0"},
    "shell": {"texture": T + "paint_cream.png", "meters": .3, "color": "#ffe0cc"},
    "shell_glow": {"color": "#4fd8b0", "emission": "#4fe0b8", "strength": .9},
    "chest_lamp": {"color": "#ffd9a0", "emission": "#ffc878", "strength": 1},
})


def charges():
    """Three electric cells in an orange carrier, the colors of the stun tool."""
    it, name = Ship(), "ammo_charges"
    it.prism(octagon(.38, .22, .05, y=-.11), 0, .055, upright((0, 0, 0)), "item_dark", bevel=.015)
    for k, x in enumerate((-.105, 0, .105)):
        at = upright((x, 0, .045))
        it.lathe([(.05, 0), (.05, .04), (.042, .05)], at, "item_steel", 8)
        it.lathe([(.04, .045), (.043, .07), (.043, .145), (.04, .165)], at, "charge", 8)
        it.lathe([(.042, .16), (.05, .17), (.05, .2), (.036, .215), (.018, .215), (.018, .232), (0, .232)], at, "item_dark", 8)
        for s in (-1, 1):       # a bright line on the front and the back, between two bars of the cage
            side = at @ facing((0, s * .041, 0), "s" if s < 0 else "n")
            it.prism([(-.009, .065), (.009, .065), (.009, .15), (-.009, .15)], 0, .006, side, "charge_core")
            for b in (-.03, .03):
                it.prism([(b - .006, .035), (b + .006, .035), (b + .006, .18), (b - .006, .18)], -.02, .004, side, "item_dark")
    for s in (-1, 1):           # the ends
        end = facing((s * .165, 0, 0), "e" if s > 0 else "w")
        it.prism([(-.1, .02), (.1, .02), (.105, .1), (.05, .3), (-.05, .3), (-.105, .1)], 0, .035, end, "item_orange", "item_orange", .01, True)
        it.prism(octagon(.1, .13, .02, y=.075), .03, .042, end, "item_dark", bevel=.004)
        it.prism(octagon(.05, .09, .012, y=.095), .042, .046, end, "charge")       # its charge shows from the side too
        it.prism([(-.009, .11), (.009, .11), (.009, .17), (-.009, .17)], .046, .049, end, "charge_core")
        it.bolts([(-.075, .05), (.075, .05)], end @ move(0, 0, .035), .01, "item_steel")
        it.prism(circle(.03, 8, 0, .265), .03, .045, end, "item_steel", bevel=.005)
        rail = facing((0, s * .105, 0), "n" if s > 0 else "s")      # a rail along the front and the back
        it.prism([(-.17, .045), (.17, .045), (.17, .085), (-.17, .085)], -.01, .01, rail, "item_orange", bevel=.005, back=True)
    it.tube([(-.17, 0, .265), (.17, 0, .265)], .018, "item_dark", 6)
    it.tube([(-.07, 0, .265), (.07, 0, .265)], .025, "item_orange", 8)
    it.build("ammo_charges_body", name)


def _cross(it, frame, arm, wide, out=.008):
    a, w = arm / 2, wide / 2
    points = [(-w, -a), (w, -a), (w, -w), (a, -w), (a, w), (w, w), (w, a), (-w, a), (-w, w), (-a, w), (-a, -w), (-w, -w)]
    it.face([frame @ Vector((*p, out)) for p in points], "item_cross", toward=frame @ Vector((0, 0, 9)))
    for i, p in enumerate(points):
        q = points[(i + 1) % 12]
        it.face([frame @ Vector(v) for v in ((*p, 0), (*q, 0), (*q, out), (*p, out))], "item_cross", away=frame @ Vector((p[0] * .5 + q[0] * .5 - (q[1] - p[1]), (p[1] + q[1]) / 2 + (q[0] - p[0]), 0)))


def medkit():
    """A white case with a white cross on green, on five sides. No red cross: it is a protected emblem."""
    it, name = Ship(), "medkit"
    w, d, h = .44, .27, .29
    it.prism(octagon(w - .05, d - .05, .05, y=-d / 2 + .025), 0, .02, upright((0, 0, 0)), "item_dark")
    it.prism(octagon(w, d, .055, y=-d / 2), .015, .185, upright((0, 0, 0)), "item_white")
    it.prism(octagon(w + .012, d + .012, .06, y=-d / 2 - .006), .18, .2, upright((0, 0, 0)), "item_dark", bevel=.004)
    it.prism(octagon(w, d, .055, y=-d / 2), .195, h, upright((0, 0, 0)), "item_white", bevel=.03)
    for side, far, wide in (("s", d / 2, .25), ("n", d / 2, .25), ("e", w / 2, .15), ("w", w / 2, .15)):
        out = {"s": (0, -far, 0), "n": (0, far, 0), "e": (far, 0, 0), "w": (-far, 0, 0)}[side]
        at = facing(out, side)
        it.prism(octagon(wide, .205, .03, y=.035), 0, .012, at, "item_green", "item_green", .004)
        _cross(it, at @ move(0, .1375, .012), min(.165, wide - .02), .055)
        if wide > .2:
            for s in (-1, 1):       # the latches
                it.prism(octagon(.045, .085, .012, y=.15), 0, .02, at @ move(s * .16, 0, 0), "item_orange", "item_dark", .005)
    top = upright((0, 0, h))
    it.prism(octagon(.22, .19, .03, y=-.095), 0, .008, top, "item_green", "item_green", .003)
    _cross(it, top @ move(0, 0, .008), .165, .055)
    for s in (-1, 1):               # the carry bow, folded down around the cross
        it.prism(octagon(.03, .05, .008, y=-.025), 0, .025, top @ move(s * .15, 0, 0), "item_dark", bevel=.004)
    it.tube([(-.15, 0, h + .018), (-.15, -.085, h + .018), (-.12, -.108, h + .018), (.12, -.108, h + .018), (.15, -.085, h + .018), (.15, 0, h + .018)], .011, "item_orange", 6)
    it.build("medkit_body", name)


def shells():
    """A grown pod, torn open, with four shells in it. It matches the shell blaster."""
    it, name = Ship(), "ammo_shells"
    rng = random.Random(4)
    it.smooth = True
    it.lathe([(.05, 0), (.13, .02), (.155, .07), (.14, .11), (.115, .1), (.1, .05)], upright((0, 0, 0)), "husk", 10, .75)
    it.smooth = False
    it.face([(.112 * math.cos((k + .5) * math.tau / 10), .084 * math.sin((k + .5) * math.tau / 10), .085) for k in range(10)], "shell_glow", toward=(0, 0, 9))
    for k in range(7):              # the torn edge
        a = k * math.tau / 7
        c, s = math.cos(a), math.sin(a)
        it.strip([(c * .145, s * .108, .08), (c * .165, s * .125, .14), (c * (.19 + .02 * (k % 2)), s * .15, .165 + .03 * (k % 3))], [.1, .07, .008], "husk", (-s, c, 0))
    for k, (x, y, turn) in enumerate(((-.06, -.02, 20), (.055, -.03, -25), (.0, .035, 5), (.07, .03, -40))):
        at = upright((x, y, .07), turn) @ Matrix.Rotation(math.radians(rng.uniform(-22, 22)), 4, "X") @ Matrix.Rotation(math.radians(-x * 300), 4, "Y").inverted()
        it.lathe([(.025, 0), (.04, .035), (.034, .055), (.038, .062), (.028, .09), (.03, .096), (.018, .122), (.02, .127), (0, .165)], at, "shell", 7)
    for k in range(4):              # roots below it
        a = k * math.tau / 4 + .5
        c, s = math.cos(a), math.sin(a)
        it.tube([(c * .1, s * .08, .05), (c * .16, s * .13, .03), (c * .21, s * .17, .006)], [.022, .016, .005], "husk", 5, False)
    it.build("ammo_shells_body", name)


def chest():
    """The chest below each weapon: slanted sides, two drawers, a tray with a mat, a small lamp on a low back.
    The weapon lies at `trunk.weapon` in weaponItems.json, 0.1 m above the mat."""
    it, name = Ship(), "tool_chest"
    for s in (-1, 1):               # two runners, so it does not grow out of the floor
        it.box((.1, .4, .06), upright((s * .24, 0, 0)), "item_dark", .02)
    side = facing((0, 0, 0), "e")   # x of this frame goes to the back
    body = [(-.2, .05), (.2, .05), (.2, .36), (-.17, .36), (-.2, .3)]
    it.prism(body, -.33, .33, side, "cream", "cream", .02, True)
    for s in (-1, 1):               # the ends: an orange grip on a plate, steel on the corners
        end = facing((s * .33, 0, 0), "e" if s > 0 else "w")
        it.plate(0, .2, .27, .2, end, "steel_light", .04, .012, False)
        it.tube([end @ Vector(p) for p in ((-.08, .22, .01), (-.08, .22, .055), (.08, .22, .055), (.08, .22, .01))], .014, "orange", 6, False)
        it.bolts([(x, y) for x in (-.11, .11) for y in (.13, .27)], end @ move(0, 0, .012), .012)
    front = facing((0, -.2, 0), "s")
    for x in (-.155, .155):
        it.prism([(px + x, py) for px, py in octagon(.28, .2, .035, y=.075)], 0, .02, front, "paint_teal", "steel_dark", .01)
        it.tube([front @ Vector(p) for p in ((x - .07, .2, .015), (x - .07, .2, .05), (x + .07, .2, .05), (x + .07, .2, .015))], .012, "orange", 6, False)
        it.prism([(px + x, py) for px, py in octagon(.1, .045, .01, y=.105)], .02, .026, front, "paper", bevel=.003)
    # the tray: a rim around the mat
    top = upright((0, 0, .35))
    it.ring(octagon(.72, .44, .07, y=-.22), octagon(.62, .34, .05, y=-.17), 0, .075, top, "steel_light", .018, "steel_dark")
    it.face([top @ Vector((*p, .05)) for p in octagon(.64, .36, .05, y=-.18)], "wool_dark", toward=(0, 0, 9))
    it.bolts([(sx * .33, y) for sx in (-1, 1) for y in (-.1, .1)], top @ move(0, 0, .075), .012)
    # the low back with the lamp
    back = facing((0, .2, 0), "s")
    it.prism([(-.3, .4), (.3, .4), (.3, .52), (.22, .62), (-.22, .62), (-.3, .52)], -.03, .015, back, "cream", "steel_dark", .012, True)
    it.prism(octagon(.36, .05, .015, y=.555), .015, .03, back, "steel_dark", bevel=.005)
    it.prism(octagon(.31, .022, .008, y=.569), .03, .036, back, "chest_lamp")
    it.build("tool_chest_body", name)
