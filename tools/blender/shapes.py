"""Shapes for the finished art of a level: rooms with slanted walls and cut corners, frames, pipes, round things.

A box is the worst shape for a place that people remember. With these parts, a script builds a room in one run, and a
change of a number builds it again. How to plan such a room: skills/make-art/level-art.md, "A room that is no box".

    import runpy
    S = runpy.run_path("<kit>/tools/blender/shapes.py")
    room = S["Shape"](MATERIALS, origin=(15.25, -26.75, 4.5))      # Blender meters. All points below are from here
    room.shell(plan, [(0, .3), (.75, 0), (2.35, 0), (3.3, .7)], ["wall", "wall", "wall"], floor="floor", ceiling="ceiling")
    front = S["facing"]((0, 1.25, 0), "e")                          # a frame: x right, y up, z out of the wall
    room.cut(S["octagon"](1.5, 2.3, .3), front)                     # a hole for a door
    room.ring(S["octagon"](2.1, 2.6, .4), S["octagon"](1.5, 2.3, .3), -.3, .3, front, "steel", bevel=.05)
    room.build("cabin", "ship_cabin")                               # one mesh in the collection of the export

MATERIALS: {name: {"texture": "art/textures/...png", "normal": "...", "meters": 1.5, "color": "#ffffff", "emission": "#...", "strength": 1}}
`meters`: the size of one tile. `texture` can be missing: then the color is the surface.
`glow`: the picture itself shines so strongly (a screen, the stars in a window).
"""
import math
import os
import runpy

import bpy
from mathutils import Color, Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT = runpy.run_path(os.path.join(HERE, "..", "project.py"))["PLACES"][1]
UP = Vector((0, 0, 1))
SIDES = {"e": 0, "n": 90, "w": 180, "s": 270}


# --- places and outlines ----------------------------------------------------

def facing(origin, side, tilt=0):
    """The frame of a thing on a wall. Its front looks to `side` (n, e, s, w or degrees from east, counterclockwise).
    Local x is right for a person who looks at the front, y is up, z comes out of the wall. tilt: degrees that the front leans down."""
    angle = math.radians(SIDES.get(side, side))
    out = Vector((math.cos(angle), math.sin(angle), 0))
    right = UP.cross(out)
    turned = Matrix((right, UP, out)).transposed().to_4x4()
    return Matrix.Translation(Vector(origin)) @ turned @ Matrix.Rotation(math.radians(tilt), 4, "X")


def upright(origin, turn=0):
    """The frame of a thing on the floor: x and y on the floor, z up."""
    return Matrix.Translation(Vector(origin)) @ Matrix.Rotation(math.radians(turn), 4, "Z")


def octagon(w, h, cut, low=None, y=0):
    """A rectangle with cut corners, in the middle over x = 0, from y up. low: the cut of the two lower corners."""
    low = cut if low is None else low
    x, top = w / 2, y + h
    return [(-x + low, y), (x - low, y), (x, y + low), (x, top - cut), (x - cut, top), (-x + cut, top), (-x, top - cut), (-x, y + low)]


def circle(radius, sides=12, x=0, y=0, stretch=1):
    return [(x + radius * math.cos((i + .5) * math.tau / sides), y + stretch * radius * math.sin((i + .5) * math.tau / sides)) for i in range(sides)]


def inset(outline, by, upright=()):
    """The outline (counterclockwise) moved inward by so many meters. A negative value moves it outward.
    upright: the numbers of sides that do not move. Their neighbors end exactly at them."""
    points = [Vector(p) for p in outline]
    result = []
    for i, p in enumerate(points):
        a, b = (p - points[i - 1]).normalized(), (points[(i + 1) % len(points)] - p).normalized()
        na, nb = Vector((-a.y, a.x)), Vector((-b.y, b.x))
        still_a, still_b, c = (i - 1) % len(points) in upright, i in upright, na.dot(nb)
        if still_a == still_b or abs(c) > .999:     # both sides move, or both lie on one line
            result.append(p if still_a and still_b else p + (na + nb) * (by / (1 + c)))
        else:
            result.append(p + ((nb - na * c) if still_a else (na - nb * c)) * (by / (1 - c * c)))
    for i in range(len(points)):
        j = (i + 1) % len(points)
        if (result[j] - result[i]).dot(points[j] - points[i]) <= 0:
            raise ValueError(f"The side from {tuple(outline[i])} to {tuple(outline[j])} is too short for an inset of {by} m. Make the cut corner larger or the slope smaller.")
    return [tuple(p) for p in result]


def inward(a, b):
    """The direction to the left of the way from a to b, on the floor: to the inside of a counterclockwise plan."""
    d = (Vector(b) - Vector(a)).normalized()
    return Vector((-d.y, d.x))


def miters(points, closed=True):
    """For each point of a plan: point + miter * d is the corner of the same outline, d meters inward. closed False: a path with two ends."""
    result = []
    for i, p in enumerate(points):
        before = inward(points[i - 1], p) if closed or i > 0 else None
        after = inward(p, points[(i + 1) % len(points)]) if closed or i < len(points) - 1 else None
        a, b = before or after, after or before
        result.append((a + b) / (1 + a.dot(b)))
    return result


# --- the shape --------------------------------------------------------------

class Shape:
    def __init__(self, materials, origin=(0, 0, 0)):
        self.materials, self.origin, self.faces = materials, Vector(origin), []
        self.smooth = False      # True: the next faces get soft edges between them (cushions, roots, round things)

    def face(self, points, mat, uv=None, away=None, toward=None):
        """One flat face. away / toward: a point behind / in front of it. Without it, the order of the points decides."""
        if mat not in self.materials:
            raise KeyError(f"The material '{mat}' is not in MATERIALS. There are: {', '.join(sorted(self.materials))}")
        points = [Vector(p) for p in points]
        normal = Vector()
        for i, p in enumerate(points):  # Newell: right for each flat outline, also with a corner that goes in
            normal += (p - points[0]).cross(points[(i + 1) % len(points)] - points[0])
        if normal.length < 1e-9:
            return
        normal.normalize()
        middle = sum(points, Vector()) / len(points)
        side = (middle - Vector(away)).dot(normal) if away is not None else (Vector(toward) - middle).dot(normal) if toward is not None else 1
        if side < 0:
            points.reverse()
            normal.negate()
            uv = uv and list(reversed(uv))
        if uv is None:
            right = UP.cross(normal) if abs(normal.z) < .9 else Vector((1, 0, 0))
            right.normalize()
            up = normal.cross(right)
            tile = self.materials[mat].get("meters", 1.5)
            uv = [(p.dot(right) / tile, p.dot(up) / tile) for p in points]
        self.faces.append((points, mat, [Vector(t) for t in uv], self.smooth))

    # --- a room

    def shell(self, plan, profile, mats, floor=None, ceiling=None, panel=1.3, cells=2, step=.8, sides=None, upright=()):
        """The inside of a room. plan: its outline from above, counterclockwise. profile: (height, inset) from the floor to
        the ceiling, so a wall can lean. mats: one for each band between two heights.
        Each band shows whole panels: the texture has cells x cells of them, each about `panel` meters wide.
        sides: only these sides of the plan, by number (side 0 goes from point 0 to point 1). A hall with a gallery has
        two shells: one for the walls from the ground, one for the walls from the gallery.
        upright: sides that never lean, by number, also when another part builds them (the side of a stair). A leaning
        wall beside one then ends exactly at it. Without this, a hole stays at its foot."""
        rings = [[Vector((x, y, h)) for x, y in inset(plan, by, upright)] for h, by in profile]
        for band, mat in enumerate(mats):
            low, high = rings[band], rings[band + 1]
            for i in range(len(plan)) if sides is None else sides:
                j = (i + 1) % len(plan)
                a, b, c, d = low[i], low[j], high[j], high[i]
                length = (Vector(plan[j]) - Vector(plan[i])).length
                count = max(1, round(length / panel))
                along, up = max(1, math.ceil(length / step)), max(1, math.ceil((d - a).length / step))
                u0, v0 = ((i * 7 + band * 3) % cells) / cells, ((i * 5 + band) % cells) / cells

                def at(s, t):
                    return (a.lerp(b, s)).lerp(d.lerp(c, s), t), (u0 + s * count / cells, v0 + t / cells)
                for m in range(along):
                    for n in range(up):
                        corners = [at(m / along, n / up), at((m + 1) / along, n / up), at((m + 1) / along, (n + 1) / up), at(m / along, (n + 1) / up)]
                        # Counterclockwise from above, the room is on the left: the front of (a, d, b) looks into it.
                        self.face([p for p, _ in reversed(corners)], mat, [t for _, t in reversed(corners)])
        if floor:
            self._flat(rings[0], floor, True, step)
        if ceiling:
            self._flat(rings[-1], ceiling, False, step)

    def _flat(self, ring, mat, up, step):
        """A floor or a ceiling, in pieces of `step` meters: its corners then get soft shadows."""
        part = Shape(self.materials)
        part.face(ring, mat)
        if (part.faces[0][0][1] - part.faces[0][0][0]).length == 0:
            return
        pieces = _triangles(part.faces[0][0])
        tile = self.materials[mat].get("meters", 1.5)
        for axis in (0, 1):
            low, high = min(p[axis] for p in ring), max(p[axis] for p in ring)
            for n in range(1, math.ceil((high - low) / step)):
                normal = Vector((1 - axis, axis, 0))
                pieces = [half for piece in pieces for half in _split(piece, normal, low + n * step) if half]
        for piece in pieces:
            points = [p for p, *_ in piece]
            middle = sum(points, Vector()) / len(points)
            self.face(points, mat, [(p.x / tile, p.y / tile) for p in points], toward=middle + (UP if up else -UP))

    def cut(self, outline, frame, front=2, back=2, only=None):
        """A hole through all faces so far: the outline (no corner goes in), from `front` meters before the frame to `back` behind it."""
        inverse = [frame @ Vector((x, y, 0)) for x, y in outline]
        out = (frame.to_3x3() @ Vector((0, 0, 1))).normalized()
        middle = sum(inverse, Vector()) / len(inverse)
        planes = [(out, (middle + out * front).dot(out)), (-out, -(middle - out * back).dot(out))]
        for i, p in enumerate(inverse):
            normal = (inverse[(i + 1) % len(inverse)] - p).cross(out).normalized()
            if (middle - p).dot(normal) > 0:
                normal.negate()
            planes.append((normal, p.dot(normal)))
        kept = []
        for points, mat, uv, smooth in self.faces:
            rest = list(zip(points, uv))
            pieces = []
            for normal, distance in planes if only is None or mat in only else []:
                inside, outside = _split(rest, normal, distance)
                if outside:
                    pieces.append(outside)
                rest = inside
                if not rest:
                    break
            if only is not None and mat not in only or not rest:
                kept.append((points, mat, uv, smooth))  # it does not touch the hole: keep it whole
            else:
                kept += [([p for p, _ in piece], mat, [t for _, t in piece], smooth) for piece in pieces]
        self.faces = kept

    # --- solid things

    def prism(self, outline, z0, z1, frame, mat, side=None, bevel=0, back=False):
        """A flat thing with an outline: a plate, a door leaf, a table top. bevel: the slanted edge of its front."""
        point = lambda p, z: frame @ Vector((p[0], p[1], z))
        middle = point([sum(c) / len(outline) for c in zip(*outline)], (z0 + z1) / 2)
        top = inset(outline, bevel) if bevel else outline
        n = len(outline)
        edge = z1 - bevel
        self.face([point(p, z1) for p in top], mat, away=middle)
        for i in range(n):
            j = (i + 1) % n
            hub = middle if len(outline) > 2 else None
            self.face([point(outline[i], z0), point(outline[j], z0), point(outline[j], edge), point(outline[i], edge)], side or mat, away=hub)
            if bevel:
                self.face([point(outline[i], edge), point(outline[j], edge), point(top[j], z1), point(top[i], z1)], side or mat, away=hub)
        if back:
            self.face([point(p, z0) for p in outline], mat, away=middle)

    def ring(self, outer, inner, z0, z1, frame, mat, bevel=0, inside=None):
        """A frame around a hole. Both outlines have the same number of corners. inside: the material of the reveal."""
        point = lambda p, z: frame @ Vector((p[0], p[1], z))
        n = len(outer)
        if len(inner) != n:
            raise ValueError("ring: the outer and the inner outline need the same number of corners")
        a, b = (inset(outer, bevel), inset(inner, -bevel)) if bevel else (outer, inner)
        for i in range(n):
            j = (i + 1) % n
            hub = sum((point(p, (z0 + z1) / 2) for p in (outer[i], outer[j], inner[i], inner[j])), Vector()) / 4
            strips = [(outer, z0, outer, z1 - bevel, mat), (a, z1, b, z1, mat), (inner, z1 - bevel, inner, z0, inside or mat)]
            if bevel:
                strips += [(outer, z1 - bevel, a, z1, mat), (b, z1, inner, z1 - bevel, mat)]
            for p, zp, q, zq, m in strips:
                self.face([point(p[i], zp), point(p[j], zp), point(q[j], zq), point(q[i], zq)], m, away=hub)

    def beam(self, path, thick, deep, frame, mat, bevel=.05, side=None):
        """A rib or an arch along a wall that leans or bends. path: (x, y) points of the wall in the frame. The beam stands
        `thick` meters out from it, to the left of the path, and is 2 x deep wide along z. The wall side stays open."""
        points = [Vector(p) for p in path]
        ways = [(b - a).normalized() for a, b in zip(points, points[1:])]
        out = []
        for i in range(len(points)):
            a, b = ways[max(i - 1, 0)], ways[min(i, len(ways) - 1)]
            na, nb = Vector((-a.y, a.x)), Vector((-b.y, b.x))
            out.append((na + nb) / (1 + na.dot(nb)))
        cross = [(0, -deep), (thick - bevel, -deep), (thick, -deep + bevel), (thick, deep - bevel), (thick - bevel, deep), (0, deep)]
        rings = [[frame @ Vector((*(p + o * h), z)) for h, z in cross] for p, o in zip(points, out)]
        for i in range(len(points) - 1):
            hub = frame @ Vector((*((points[i] + points[i + 1]) / 2 + (out[i] + out[i + 1]) * thick / 4), 0))
            for k in range(5):
                self.face([rings[i][k], rings[i][k + 1], rings[i + 1][k + 1], rings[i + 1][k]], side or mat if k in (0, 4) else mat, away=hub)
        for ring, near in ((rings[0], rings[1]), (rings[-1], rings[-2])):
            self.face(ring, side or mat, away=sum(near, Vector()) / 6)

    def strut(self, points, ups, half, thick, mat, side=None, bevel=.05):
        """A rib along any path in space, for example up the corner of a room with many sides and on to the middle of its
        ceiling. ups: for each part of the path, the direction away from the wall. The rib is 2 x half wide. `beam` does the same in one plane."""
        points = [Vector(p) for p in points]
        ways = [(b - a).normalized() for a, b in zip(points, points[1:])]
        if len(ups) != len(ways):
            raise ValueError(f"strut: {len(points)} points need {len(ways)} directions in ups, not {len(ups)}")
        ups = [(Vector(u) - w * Vector(u).dot(w)).normalized() for u, w in zip(ups, ways)]
        rings = []
        for i, p in enumerate(points):
            a, b = max(i - 1, 0), min(i, len(ways) - 1)
            up = (ups[a] + ups[b]) / (1 + ups[a].dot(ups[b]))
            across = (ways[a].cross(ups[a]) + ways[b].cross(ups[b])).normalized()
            rings.append([p + across * x + up * h for x, h in ((-half, -.06), (-half, thick - bevel), (-half + bevel, thick), (half - bevel, thick), (half, thick - bevel), (half, -.06))])
        for r, q in zip(rings, rings[1:]):
            hub = (sum(r, Vector()) + sum(q, Vector())) / 12
            for k in range(5):
                self.face([r[k], r[k + 1], q[k + 1], q[k]], side or mat if k in (0, 4) else mat, away=hub)
        self.face(rings[0], side or mat, away=points[1])
        self.face(rings[-1], side or mat, away=points[-2])

    def sweep(self, path, section, mats, end):
        """A desk, a bench or a shelf that follows a bent wall. path: the wall on the floor, with the room on its left.
        section: (meters out of the wall, height), from the front at the floor over the top to the wall. mats: one for each
        part of the section. end: the material of the two ends."""
        into = miters(path, False)
        ring = lambda i: [Vector((*(Vector(path[i]) + into[i] * d), z)) for d, z in section]
        for i in range(len(path) - 1):
            a, b = ring(i), ring(i + 1)
            for k, mat in enumerate(mats):
                # Against the way of the path, the front looks into the room and up.
                self.face([a[k + 1], b[k + 1], b[k], a[k]], mat)
        for i, other in ((0, 1), (len(path) - 1, len(path) - 2)):
            self.face([*ring(i), Vector((*path[i], 0))], end, away=(*path[other], section[0][1] + .3))

    def rail(self, path, mat, high=1.05, radius=.035, every=1.2, foot="steel_dark", middle=True):
        """A pipe rail along the points of a floor or a stair: a pipe on top, one in the middle, posts with a foot."""
        path = [Vector(p) for p in path]
        lift = lambda h: [p + Vector((0, 0, h)) for p in path]
        self.tube(lift(high), radius, mat, 6)
        if middle:
            self.tube(lift(high * .52), radius * .75, mat, 5)
        for n, (a, b) in enumerate(zip(path, path[1:])):
            count = max(1, round((b - a).length / every))
            for k in range(0 if n == 0 else 1, count + 1):
                p = a.lerp(b, k / count)
                self.tube([p, p + Vector((0, 0, high))], radius * .85, mat, 6, False)
                self.lathe([(radius * 2.2, -.02), (radius * 2.2, .03), (radius * .8, .05)], upright(p), foot, 6)

    def niche(self, outline, depth, frame, mat, back=None):
        """The inside of a hole in a wall: its sides, and its end `depth` meters behind the frame."""
        point = lambda p, z: frame @ Vector((p[0], p[1], z))
        middle = point([sum(c) / len(outline) for c in zip(*outline)], -depth / 2)
        for i in range(len(outline)):
            p, q = outline[i], outline[(i + 1) % len(outline)]
            self.face([point(p, 0), point(q, 0), point(q, -depth), point(p, -depth)], mat, toward=middle)
        if back:
            self.face([point(p, -depth) for p in outline], back, toward=middle)

    def box(self, size, frame, mat, bevel=.03):
        """A box with slanted edges. The frame is the middle of its bottom, z is up (`upright`)."""
        w, d, h = size
        b = min(bevel, w / 2.01, d / 2.01, h / 2.01)
        middle = frame @ Vector((0, 0, h / 2))
        half = (w / 2, d / 2, h / 2)
        corner = lambda s, k: middle + frame.to_3x3() @ Vector([s[a] * (half[a] - (0 if a == k else b)) for a in range(3)])
        signs = [(x, y, z) for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)]
        for k in range(3):
            i, j = [a for a in range(3) if a != k]
            for s in (-1, 1):
                loop = []
                for p, q in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                    t = [0, 0, 0]
                    t[k], t[i], t[j] = s, p, q
                    loop.append(corner(t, k))
                self.face(loop, mat, away=middle)
        if b <= 0:
            return
        for k in range(3):
            i, j = [a for a in range(3) if a != k]
            for p in (-1, 1):
                for q in (-1, 1):
                    s, t = [0, 0, 0], [0, 0, 0]
                    s[k], s[i], s[j] = -1, p, q
                    t[k], t[i], t[j] = 1, p, q
                    self.face([corner(s, i), corner(t, i), corner(t, j), corner(s, j)], mat, away=middle)
        for s in signs:
            self.face([corner(s, 0), corner(s, 1), corner(s, 2)], mat, away=middle)

    def tube(self, path, radius, mat, sides=6, caps=True):
        """A pipe, a handle, a cable. radius: a number, or one for each point."""
        path = [Vector(p) for p in path]
        radii = radius if isinstance(radius, (list, tuple)) else [radius] * len(path)
        rings, normal = [], None
        for i, p in enumerate(path):
            way = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
            if normal is None:
                normal = way.orthogonal().normalized()
            normal = (normal - way * normal.dot(way)).normalized()
            other = way.cross(normal)
            rings.append([p + (normal * math.cos((k + .5) * math.tau / sides) + other * math.sin((k + .5) * math.tau / sides)) * radii[i] for k in range(sides)])
        for i in range(len(path) - 1):
            hub = (path[i] + path[i + 1]) / 2
            for k in range(sides):
                m = (k + 1) % sides
                self.face([rings[i][k], rings[i][m], rings[i + 1][m], rings[i + 1][k]], mat, away=hub)
        if caps:
            self.face(rings[0], mat, away=path[1])
            self.face(rings[-1], mat, away=path[-2])

    def lathe(self, profile, frame, mat, sides=8, stretch=1):
        """A round thing. profile: (radius, height) from the bottom to the top. Radius 0 closes it. z of the frame is its axis."""
        rings = [[frame @ Vector((r * math.cos((k + .5) * math.tau / sides), stretch * r * math.sin((k + .5) * math.tau / sides), h)) for k in range(sides)] for r, h in profile]
        for i in range(len(profile) - 1):
            for k in range(sides):
                m = (k + 1) % sides
                loop = [rings[i][k], rings[i][m], rings[i + 1][m], rings[i + 1][k]]
                if profile[i][0] == 0:
                    loop = [loop[0], loop[2], loop[3]]
                elif profile[i + 1][0] == 0:
                    loop = loop[:3]
                self.face(loop, mat)

    def cushion(self, size, frame, mat, dent=0, parts=8):
        """A soft filled thing: a pillow, the seat of a chair. Thick in the middle, thin at the seam, with pointed corners.
        The frame is the middle of its bottom. dent: how deep a head or a body has pressed it, in meters."""
        w, d, h = size
        before, self.smooth = self.smooth, True
        middle = frame @ Vector((0, 0, h / 2))

        def at(u, v, side):
            full = (max(0, 1 - abs(u) ** 2.4) * max(0, 1 - abs(v) ** 2.4)) ** .5
            press = dent * math.exp(-((u * 1.9) ** 2 + (v * 1.9) ** 2)) if side > 0 else 0
            return frame @ Vector((u * w / 2 * (1 - .09 * (1 - v * v)), v * d / 2 * (1 - .09 * (1 - u * u)), h / 2 + side * full * h / 2 - press))
        # Closer steps at the seam: there it bends most.
        steps = [math.sin((k / parts - .5) * math.pi) for k in range(parts + 1)]
        for side in (1, -1):
            for i in range(parts):
                for j in range(parts):
                    self.face([at(steps[i], steps[j], side), at(steps[i + 1], steps[j], side), at(steps[i + 1], steps[j + 1], side), at(steps[i], steps[j + 1], side)], mat, away=middle)
        self.smooth = before

    def cloth(self, path, widths, mat, depth, thick=.06, folds=2, ripple=.02, sides=12):
        """Hanging cloth that is not flat: the body of a shirt, a sleeve, a trouser leg, a curtain.
        depth: the direction from the back to the front. widths: one for each point. The folds get deeper toward the end."""
        path, depth = [Vector(p) for p in path], Vector(depth).normalized()
        before, self.smooth = self.smooth, True
        rings = []
        for i, p in enumerate(path):
            across = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).cross(depth).normalized()
            t = i / (len(path) - 1)
            ring = []
            for k in range(sides):
                c, s = math.cos(k * math.tau / sides), math.sin(k * math.tau / sides)
                wave = ripple * (.35 + .65 * t) * math.sin(c * folds * math.pi + t * 1.3)
                ring.append(p + across * (c * widths[i] / 2) + depth * (s * thick / 2 + wave))
            rings.append(ring)
        for i in range(len(path) - 1):
            hub = (path[i] + path[i + 1]) / 2
            for k in range(sides):
                m = (k + 1) % sides
                middle = (rings[i][k] + rings[i][m]) / 2
                near = hub + (middle - path[i]) * .5 if thick < ripple * 3 else hub
                self.face([rings[i][k], rings[i][m], rings[i + 1][m], rings[i + 1][k]], mat, away=near)
        self.smooth = False
        for ring, p, inside in ((rings[0], path[0], path[1]), (rings[-1], path[-1], path[-2])):
            for k in range(sides):
                self.face([ring[k], ring[(k + 1) % sides], p], mat, away=inside)
        self.smooth = before

    def strip(self, path, width, mat, across, both=True):
        """A flat band along a path: a leaf, a strap, a cloth. width: a number or one for each point. across: its direction."""
        path, across = [Vector(p) for p in path], Vector(across).normalized()
        widths = width if isinstance(width, (list, tuple)) else [width] * len(path)
        tile, run = self.materials[mat].get("meters", 1.5), 0
        for i in range(len(path) - 1):
            a, b = path[i], path[i + 1]
            length = (b - a).length
            wa, wb = across * widths[i] / 2, across * widths[i + 1] / 2
            loop = [a - wa, a + wa, b + wb, b - wb]
            uv = [(-widths[i] / 2 / tile, run / tile), (widths[i] / 2 / tile, run / tile), (widths[i + 1] / 2 / tile, (run + length) / tile), (-widths[i + 1] / 2 / tile, (run + length) / tile)]
            self.face(loop, mat, uv)
            if both:
                self.face(loop[::-1], mat, uv[::-1])
            run += length

    # --- into Blender

    def build(self, name, collection, location=None, **properties):
        """Makes the mesh. location: the point it moves or turns around, from the origin of the shape. properties: for example move=[1, 0, 0]."""
        if not self.faces:
            raise ValueError(f"{name}: the shape has no faces")
        pivot = self.origin + Vector(location or (0, 0, 0))
        verts, index, loops, names, seen = [], {}, [], [], set()
        for points, mat, *_ in self.faces:
            loop = []
            for p in points:
                key = tuple(round(c, 5) for c in p)
                if key not in index:
                    index[key] = len(verts)
                    verts.append(p + self.origin - pivot)
                loop.append(index[key])
            if frozenset(loop) in seen:  # the back of a leaf: its own corners, or the mesh is not valid
                loop = list(range(len(verts), len(verts) + len(points)))
                verts += [p + self.origin - pivot for p in points]
            seen.add(frozenset(loop))
            loops.append(loop)
            if mat not in names:
                names.append(mat)
        old = bpy.data.objects.get(name)
        if old:
            bpy.data.objects.remove(old)
        mesh = bpy.data.meshes.new(name)
        good = [k for k, loop in enumerate(loops) if len(set(loop)) == len(loop)]
        mesh.from_pydata(verts, [], [loops[k] for k in good])
        for mat in names:
            mesh.materials.append(material(mat, self.materials[mat]))
        layer = mesh.uv_layers.new(name="UVMap")
        for polygon, k in zip(mesh.polygons, good):
            _, mat, uv, smooth = self.faces[k]
            polygon.use_smooth = smooth
            polygon.material_index = names.index(mat)
            for corner, t in zip(polygon.loop_indices, uv):
                layer.data[corner].uv = t
        if mesh.validate(verbose=False):
            print(f"{name}: Blender removed faces that were not valid")
        obj = bpy.data.objects.new(name, mesh)
        obj.location = pivot
        for key, value in properties.items():
            obj[key] = value
        target(collection).objects.link(obj)
        return obj


def _split(piece, normal, distance):
    """(the part behind the plane, the part in front of it). A piece is a list of (point, uv)."""
    piece = [(p if isinstance(p, tuple) else (p, Vector((0, 0)))) for p in piece]
    sides = [p.dot(normal) - distance for p, _ in piece]
    if all(s <= 1e-6 for s in sides):
        return piece, None
    if all(s >= -1e-6 for s in sides):
        return None, piece
    behind, front = [], []
    for i, (p, t) in enumerate(piece):
        q, w = piece[(i + 1) % len(piece)]
        a, b = sides[i], sides[(i + 1) % len(piece)]
        if a <= 1e-6:
            behind.append((p, t))
        if a >= -1e-6:
            front.append((p, t))
        if a < -1e-6 and b > 1e-6 or a > 1e-6 and b < -1e-6:
            s = a / (a - b)
            behind.append((p.lerp(q, s), t.lerp(w, s)))
            front.append((p.lerp(q, s), t.lerp(w, s)))
    return behind, front


def _triangles(ring):
    from mathutils.geometry import tessellate_polygon
    return [[(ring[k], Vector((0, 0))) for k in tri] for tri in tessellate_polygon([ring])]


def target(name):
    found = bpy.data.collections.get(name) or bpy.data.collections.new(name)
    if name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(found)
    return found


def _linear(hex_color):
    c = Color([int(hex_color.lstrip("#")[i:i + 2], 16) / 255 for i in (0, 2, 4)]).from_srgb_to_scene_linear()
    return (c.r, c.g, c.b, 1)


def material(name, look):
    """The Blender material of an entry of MATERIALS. A second call gives the same one."""
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = 1
    color = _linear(look.get("color", "#ffffff"))
    bsdf.inputs["Base Color"].default_value = color
    if look.get("texture"):
        path = os.path.join(PROJECT, look["texture"])
        if not os.path.exists(path):
            raise FileNotFoundError(f"The material '{name}' needs {path}")
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(path, check_existing=True)
        if look.get("color"):
            mix = nodes.new("ShaderNodeMix")
            mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
            mix.inputs["Factor"].default_value = 1
            mix.inputs["B"].default_value = color
            links.new(tex.outputs["Color"], mix.inputs["A"])
            links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
        else:
            links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if look.get("glow"):
            links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
            bsdf.inputs["Emission Strength"].default_value = look["glow"]
        if look.get("normal"):
            runpy.run_path(os.path.join(HERE, "level_kit.py"))["add_normal_map"](mat, look["normal"], look.get("bumps", 1))
    if look.get("emission"):
        bsdf.inputs["Emission Color"].default_value = _linear(look["emission"])
        bsdf.inputs["Emission Strength"].default_value = look.get("strength", 1)
    return mat


def light(name, collection, place, color, intensity, reach, flicker=0):
    """A lamp of the art that no rule switches (`LIGHT_`). place: Blender meters."""
    old = bpy.data.objects.get(name)
    if old:
        bpy.data.objects.remove(old)
    empty = bpy.data.objects.new(name, None)
    empty.location, empty.empty_display_size = place, .1
    empty["color"], empty["intensity"], empty["range"], empty["flicker"] = color, float(intensity), float(reach), float(flicker)
    target(collection).objects.link(empty)
    return empty
