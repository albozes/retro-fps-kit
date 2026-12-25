"""Bends a straight layout into curves: a quay that follows a bay, a wall that follows a hill.

The grid of a layout file stays straight, so it is easy to plan and to change. The
`bend` lines of the file say where the world turns:

    bend 1 9 20        # between u = 1 and u = 9 (cells from the west edge) the map turns right by 20 degrees
    bendrow 5.5        # the grid row that keeps its length (default: the middle row)

A walker who goes east turns right with a positive angle. The part east of the last bend
keeps its place and its straight grid. All other parts turn around it.

One function, `Bend.point`, moves every point of the map: kit pieces, props, guards and
zones. The Blender build can give it the corners of a mesh (smooth curves). The sim gets
turned boxes (`yaw`): each kit box becomes one slice for each 3 m, wide enough that no gap opens.

Coordinates are the Blender coordinates of layout.py: x east, y north, meters.
"""
import math

SLICE = 3.01            # the longest piece of a turned box, in meters
RIGID = 4.6             # a placeholder block up to this length turns as one object, it does not bend
MIN_STRETCH = 0.5       # a curve that is tighter than this folds the map


class BendError(Exception):
    pass


class Bend:
    def __init__(self, bends, row, tile):
        """bends: [(u0, u1, degrees)], without overlaps. row: the grid row that keeps its length."""
        self.y0 = -row * tile
        arcs = sorted((u0 * tile, u1 * tile, math.radians(deg)) for u0, u1, deg in bends)
        for (_, end, _), (start, _, _) in zip(arcs, arcs[1:]):
            if start < end - 1e-9:
                raise BendError("two 'bend' lines overlap")
        # From east to west: (x0, x1, curvature, heading at x1, point of the base line at x1).
        self.parts = []
        self.end = max((x1 for _, x1, _ in arcs), default=0.0)
        self.start = min((x0 for x0, _, _ in arcs), default=0.0)
        x, heading, at = self.end, 0.0, (self.end, 0.0)
        for x0, x1, turn in reversed(arcs):
            if x1 < x:
                self.parts.append((x1, x, 0.0, heading, at))
                at = self._walk(x1, *self.parts[-1])
            self.parts.append((x0, x1, turn / (x1 - x0), heading, at))
            at = self._walk(x0, *self.parts[-1])
            heading += turn
            x = x0
        self.parts.append((-math.inf, x, 0.0, heading, at))

    @staticmethod
    def _walk(x, _x0, x1, k, heading, at):
        """The base line at x, in the part that ends at x1."""
        if abs(k) < 1e-12:
            return at[0] - (x1 - x) * math.cos(heading), at[1] - (x1 - x) * math.sin(heading)
        h = heading + k * (x1 - x)
        return (at[0] - (math.sin(h) - math.sin(heading)) / k,
                at[1] - (math.cos(heading) - math.cos(h)) / k)

    def _part(self, x):
        return next((p for p in self.parts if x >= p[0] - 1e-9), self.parts[-1])

    def heading(self, x):
        """The turn of the map at x, in radians, counterclockwise as the Blender z turn."""
        if x >= self.end:
            return 0.0
        _, x1, k, heading, _ = self._part(x)
        return heading + k * (x1 - x)

    def stretch(self, x, y):
        """How much longer the map gets here, along the walk. 1 on the base row and on straight parts."""
        return 1.0 if x >= self.end else 1.0 + self._part(x)[2] * (y - self.y0)

    def point(self, x, y):
        if x >= self.end:
            return x, y
        part = self._part(x)
        cx, cy = self._walk(x, *part)
        h = part[3] + part[2] * (part[1] - x)
        d = y - self.y0
        return cx - math.sin(h) * d, self.y0 + cy + math.cos(h) * d

    def straight(self, px, py):
        """The inverse of `point`: the place on the straight layout of a point of the bent map."""
        x, y = px, py
        for _ in range(40):
            qx, qy = self.point(x, y)
            h = self.heading(x)
            dx, dy = px - qx, py - qy
            if abs(dx) + abs(dy) < 1e-7:
                break
            x += (dx * math.cos(h) + dy * math.sin(h)) / max(self.stretch(x, y), MIN_STRETCH)
            y += -dx * math.sin(h) + dy * math.cos(h)
        return x, y

    def box(self, box, rigid=False):
        """The turned boxes of one straight sim box (x east, y up, z south). Other keys stay."""
        (x0, low, z0), (x1, high, z1) = box["min"], box["max"]
        if x0 >= self.end - 1e-6:
            return [box]
        north, south = -z0, -z1
        rigid = rigid and max(x1 - x0, z1 - z0) <= RIGID
        n = 1 if rigid else max(1, math.ceil((x1 - x0) / SLICE))
        out = []
        for i in range(n):
            mid = x0 + (x1 - x0) * (i + 0.5) / n
            sizes = [self.stretch(mid, y) for y in (north, south)]
            if min(sizes) < MIN_STRETCH:
                raise BendError(f"the bend is too tight at x {mid:.1f} m: use a longer bend or a smaller angle")
            half_x = (x1 - x0) / n / 2 * (1.0 if rigid else max(sizes))
            half_z = (z1 - z0) / 2
            cx, cy = self.point(mid, (north + south) / 2)
            turn = self.heading(mid)
            item = {**box, "min": [round(cx - half_x, 4), low, round(-cy - half_z, 4)],
                    "max": [round(cx + half_x, 4), high, round(-cy + half_z, 4)]}
            if abs(turn) > 1e-6:
                item["yaw"] = round(turn, 6)
            if not rigid:
                # The exact outline of the slice: the view draws it, so neighbor slices meet in one edge and no faces overlap.
                west, east = x0 + (x1 - x0) * i / n, x0 + (x1 - x0) * (i + 1) / n
                item["corners"] = [[round(px, 4), round(-py, 4)] for px, py in
                                   (self.point(west, north), self.point(east, north), self.point(east, south), self.point(west, south))]
            out.append(item)
        return out


def of_layout(lay, tile):
    """The bend of a parsed layout, or None."""
    if not lay.get("bends"):
        return None
    row = lay["bendrow"] if lay.get("bendrow") is not None else lay["height"] / 2
    return Bend(lay["bends"], row, tile)


def bend_plan(plan, bend):
    """Moves the markers of a plan. Zones must stand in a straight, unturned part (the sim zones have no turn)."""
    for m in plan["markers"]:
        world = m.get("world")
        if world is None:
            continue
        if isinstance(world, dict):
            lo, hi = world["min"], world["max"]
            if m["type"] != "block":
                if lo[0] < bend.end - 1e-6:
                    raise BendError(f"{m.get('object', m['type'])} stands in the bent part of the map. Put it east of the last bend")
                continue
            x, y = (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2
            (nx, ny), turn = bend.point(x, y), bend.heading(x)
            dx, dy = (hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2
            m["world"] = {"min": [round(nx - dx, 4), round(ny - dy, 4), lo[2]], "max": [round(nx + dx, 4), round(ny + dy, 4), hi[2]]}
            if abs(turn) > 1e-6:
                m["turn"] = round(math.degrees(turn), 4)
            continue
        x, y = bend.point(world[0], world[1])
        turn = math.degrees(bend.heading(world[0]))
        m["world"] = [round(x, 4), round(y, 4), world[2]]
        for key in ("facing", "rot"):
            if key in m:
                m[key] = round(m[key] + turn, 4)


def bend_collision(col, bend, first_block):
    """Bends the boxes. Boxes from `first_block` on are placeholder blocks: short ones keep their shape.
    `source` gives the number of the straight box, so a caller can find the piece of each slice."""
    boxes, source = [], []
    for i, box in enumerate(col["boxes"]):
        for item in bend.box(box, rigid=i >= first_block):
            boxes.append(item)
            source.append(i)
    col["boxes"] = boxes
    for key in ("concealment", "water"):
        for zone in col.get(key, []):
            if zone["min"][0] < bend.end - 1e-6:
                raise BendError(f"{zone['name']} stands in the bent part of the map. Put it east of the last bend")
    return source
