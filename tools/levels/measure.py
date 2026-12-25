"""Measure a level against the limits in game/data/budgets.json (`level`).

Input: a sim collision file (the form of game/data/greyBoxRoom.json),
and optionally the plan.json of tools/levels/layout.py (areas, markers, cells).

    python3 -I tools/levels/measure.py <collision.json> [--plan plan.json] --out review/levels/<id>

Output in --out:
  report.json  all numbers and lists
  report.md    the summary for docs/levels/<id>.md
  report.png   top-down: floor heights, critical path, longest sightline, problems
  plan.png     top-down grid plan: areas, heights, markers (only with --plan)

Values: the player metrics come from game/data/*.json, the limits from
game/data/budgets.json. The tool stops with an error when one is missing.

Method (sim coordinates: x east, y up, z south):
  - A walk grid with cells of --res meters (default 0.25). A node is a box top
    where the player body (halfWidth, height) fits. This is the support test of
    packages/sim/src/movement.ts.
  - Moves to the 8 neighbor columns: walk up to stepHeight, fall down any
    height, jump up to the jump height. Path lengths use this grid: they can be
    up to 8 % longer than a straight walk.
  - Sightlines: eye points (eyeHeight above each reachable node, one point for
    each 3 m cell and floor level) and segment tests against all boxes.
"""
import argparse
import heapq
import json
import math
import os
import runpy
import sys

import numpy as np

ENGINE, PROJECT, GAME = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))["PLACES"]
DATA = os.path.join(GAME, "data")
BUDGETS = os.path.join(DATA, "budgets.json")
EPS = 1e-4


class MeasureError(Exception):
    pass


# --- sources of truth -------------------------------------------------------

def metrics():
    with open(os.path.join(DATA, "movement.json"), encoding="utf-8") as f:
        mv = json.load(f)
    with open(os.path.join(DATA, "characters.json"), encoding="utf-8") as f:
        chars = json.load(f)
    heroes = [c for c in chars.values() if c.get("faction") == "hero"]
    if not heroes:
        raise MeasureError("characters.json has no character with faction 'hero'")
    return {
        "halfWidth": mv["halfWidth"], "height": mv["height"], "eyeHeight": mv["eyeHeight"],
        "stepHeight": mv["stepHeight"], "jumpHeight": mv["jumpSpeed"] ** 2 / (2 * mv["gravity"]),
        "moveSpeed": min(c["moveSpeed"] for c in heroes),
    }


LEVEL_LIMITS = ("maxSightline", "areaSightline", "maxCoverDistance", "lowCover", "fullCover", "arenaWalkSeconds", "arenaFloor", "timerFactor", "missionMinutes")


def standards(path=None):
    """The limits of a level (`level` in budgets.json). Raises MeasureError when one is missing."""
    path = path or BUDGETS
    with open(path, encoding="utf-8") as f:
        limits = json.load(f).get("level", {})
    missing = [key for key in LEVEL_LIMITS if key not in limits]
    if missing:
        raise MeasureError(f"{os.path.relpath(path, PROJECT)}: `level` has no {', '.join(missing)}.")
    return limits


# --- geometry ---------------------------------------------------------------

class Boxes:
    def __init__(self, boxes):
        if not boxes:
            raise MeasureError("the collision file has no boxes")
        self.min = np.array([b["min"] for b in boxes], dtype=np.float64)
        self.max = np.array([b["max"] for b in boxes], dtype=np.float64)
        self.kind = [b["kind"] for b in boxes]
        # A turned box (`yaw`, bend.py): min and max are its sizes before the turn around its middle.
        yaw = np.array([b.get("yaw", 0.0) for b in boxes], dtype=np.float64)
        self.turned = np.abs(yaw) > 1e-9
        self.cos, self.sin = np.cos(yaw), np.sin(yaw)
        self.mid = (self.min + self.max) / 2
        half = (self.max - self.min) / 2
        hx = np.abs(self.cos) * half[:, 0] + np.abs(self.sin) * half[:, 2]
        hz = np.abs(self.sin) * half[:, 0] + np.abs(self.cos) * half[:, 2]
        # The bounds along the axes, after the turn.
        self.lo, self.hi = self.min.copy(), self.max.copy()
        for axis, h in ((0, hx), (2, hz)):
            self.lo[:, axis] = np.where(self.turned, self.mid[:, axis] - h, self.min[:, axis])
            self.hi[:, axis] = np.where(self.turned, self.mid[:, axis] + h, self.max[:, axis])

    def _local(self, p, point=True):
        """Points (or directions) of shape (n, 1, 3) in the frame of each box: (n, boxes, 3)."""
        if not self.turned.any():
            return p
        dx = p[..., 0] - (self.mid[None, :, 0] if point else 0)
        dz = p[..., 2] - (self.mid[None, :, 2] if point else 0)
        x = dx * self.cos - dz * self.sin + (self.mid[None, :, 0] if point else 0)
        z = dx * self.sin + dz * self.cos + (self.mid[None, :, 2] if point else 0)
        return np.stack([x, np.broadcast_to(p[..., 1], x.shape), z], axis=2)

    def gap(self, i, x, z):
        """The distance from a point to turned box i, seen from above. 0 inside."""
        dx, dz = x - self.mid[i, 0], z - self.mid[i, 2]
        lx, lz = dx * self.cos[i] - dz * self.sin[i], dx * self.sin[i] + dz * self.cos[i]
        ox = max(0.0, abs(lx) - (self.max[i, 0] - self.min[i, 0]) / 2)
        oz = max(0.0, abs(lz) - (self.max[i, 2] - self.min[i, 2]) / 2)
        return math.hypot(ox, oz)

    def blocked(self, p0, p1, chunk=256):
        """True for each segment p0[i] -> p1[i] that passes through a box."""
        p0, p1 = np.asarray(p0, float), np.asarray(p1, float)
        out = np.zeros(len(p0), dtype=bool)
        for s in range(0, len(p0), chunk):
            a, b = self._local(p0[s:s + chunk, None, :]), self._local(p1[s:s + chunk, None, :])
            d = b - a
            with np.errstate(divide="ignore", invalid="ignore"):
                t1 = (self.min[None] - a) / d
                t2 = (self.max[None] - a) / d
            inside = (a > self.min[None] + 1e-9) & (a < self.max[None] - 1e-9)
            zero = np.abs(d) < 1e-12
            lo = np.where(zero, np.where(inside, -np.inf, np.inf), np.minimum(t1, t2))
            hi = np.where(zero, np.where(inside, np.inf, -np.inf), np.maximum(t1, t2))
            enter, leave = lo.max(axis=2), hi.min(axis=2)
            hit = (enter < leave - 1e-9) & (leave > 1e-6) & (enter < 1 - 1e-6)
            out[s:s + chunk] = hit.any(axis=1)
        return out

    def ray(self, origin, direction, limit, chunk=256):
        """Distance to the first box along each ray, or `limit`."""
        o, d = np.asarray(origin, float), np.asarray(direction, float)
        out = np.full(len(o), float(limit))
        for s in range(0, len(o), chunk):
            a, dd = self._local(o[s:s + chunk, None, :]), self._local(d[s:s + chunk, None, :], point=False)
            with np.errstate(divide="ignore", invalid="ignore"):
                t1 = (self.min[None] - a) / dd
                t2 = (self.max[None] - a) / dd
            inside = (a > self.min[None]) & (a < self.max[None])
            zero = np.abs(dd) < 1e-12
            lo = np.where(zero, np.where(inside, -np.inf, np.inf), np.minimum(t1, t2))
            hi = np.where(zero, np.where(inside, np.inf, -np.inf), np.maximum(t1, t2))
            enter, leave = lo.max(axis=2), hi.min(axis=2)
            hit = (enter <= leave) & (leave > 0) & (enter >= 0)
            dist = np.where(hit, enter, np.inf).min(axis=1)
            out[s:s + chunk] = np.minimum(dist, limit)
        return out


class Grid:
    """The walk grid: nodes where the player stands, and the moves between them."""

    def __init__(self, boxes, m, res):
        self.b, self.m, self.res = boxes, m, res
        hw = m["halfWidth"]
        lo = boxes.lo[:, [0, 2]].min(axis=0) - 1
        hi = boxes.hi[:, [0, 2]].max(axis=0) + 1
        self.x0, self.z0 = lo
        self.nx = int(math.ceil((hi[0] - lo[0]) / res))
        self.nz = int(math.ceil((hi[1] - lo[1]) / res))
        # boxes that overlap the body footprint at each column center (strict, as in movement.ts)
        self.cols = [[[] for _ in range(self.nz)] for _ in range(self.nx)]
        # boxes that contain the column center (for the drawing and the cover map)
        self.under = [[[] for _ in range(self.nz)] for _ in range(self.nx)]
        for i in range(len(boxes.min)):
            for target, pad, strict in ((self.cols, hw, True), (self.under, 0.0, False)):
                ia, ib = self._range(boxes.lo[i, 0] - pad, boxes.hi[i, 0] + pad, self.x0, self.nx, strict)
                ka, kb = self._range(boxes.lo[i, 2] - pad, boxes.hi[i, 2] + pad, self.z0, self.nz, strict)
                for ix in range(ia, ib):
                    col = target[ix]
                    for iz in range(ka, kb):
                        # The body is round against a turned box, as in movement.ts.
                        if boxes.turned[i] and not boxes.gap(i, *self.center(ix, iz)) < max(pad, 1e-9):
                            continue
                        col[iz].append(i)
        self._nodes()

    def _range(self, a, b, origin, n, strict):
        # column centers c = origin + (k + 0.5) res with a < c < b (strict) or a <= c <= b
        r = self.res
        if strict:
            k0 = math.floor((a - origin) / r - 0.5 + 1e-9) + 1
            k1 = math.ceil((b - origin) / r - 0.5 - 1e-9)
        else:
            k0 = math.ceil((a - origin) / r - 0.5 - 1e-9)
            k1 = math.floor((b - origin) / r - 0.5 + 1e-9) + 1
        return max(0, k0), min(n, k1)

    def center(self, ix, iz):
        return self.x0 + (ix + 0.5) * self.res, self.z0 + (iz + 0.5) * self.res

    def column_of(self, x, z):
        return int((x - self.x0) / self.res), int((z - self.z0) / self.res)

    def clear(self, ix, iz, lo, hi):
        bmin, bmax = self.b.min, self.b.max
        for i in self.cols[ix][iz]:
            if bmin[i, 1] < hi - 1e-6 and bmax[i, 1] > lo + EPS:
                return False
        return True

    def _nodes(self):
        H = self.m["height"]
        self.node_t, self.node_c = [], []
        self.by_col = {}
        bmax = self.b.max
        for ix in range(self.nx):
            for iz in range(self.nz):
                tops = sorted({round(bmax[i, 1], 4) for i in self.cols[ix][iz]})
                ids = []
                for t in tops:
                    if self.clear(ix, iz, t, t + H):
                        ids.append(len(self.node_t))
                        self.node_t.append(t)
                        self.node_c.append((ix, iz))
                if ids:
                    self.by_col[(ix, iz)] = ids
        self.node_t = np.array(self.node_t)

    def supports(self, n):
        """The boxes whose top carries node n."""
        ix, iz = self.node_c[n]
        return [i for i in self.cols[ix][iz] if abs(self.b.max[i, 1] - self.node_t[n]) < 1e-3]

    def on_surface(self, n):
        """True when the column center is on a box that carries node n (not beside it)."""
        ix, iz = self.node_c[n]
        return any(abs(self.b.max[i, 1] - self.node_t[n]) < 1e-3 for i in self.under[ix][iz])

    def ridges(self, width=1.0):
        """A bool for each node: True on a ridge (a wall top, a cap, a railing). Along x or
        along z, the strip of walkable floor through the node is narrower than `width`
        meters and ends at a drop on both sides (not at a wall). The player footprint makes
        each strip 2 x halfWidth wider in the grid, so the test adds it."""
        step, H = self.m["stepHeight"], self.m["height"]
        limit = width + 2 * self.m["halfWidth"]
        N = len(self.node_t)

        def similar(n, cx, cz):
            best, gap = None, step + 1e-6
            for j in self.by_col.get((cx, cz), []):
                d = abs(self.node_t[j] - self.node_t[n])
                if d <= gap:
                    best, gap = j, d
            return best

        def pass_(dx, dz):
            """For each node: the number of walkable columns beyond it in one direction, and True when the strip ends at a drop."""
            count = np.zeros(N, dtype=np.int32)
            drop = np.zeros(N, dtype=bool)
            order = sorted(range(N), key=lambda n: -(self.node_c[n][0] * dx + self.node_c[n][1] * dz))
            for n in order:
                ix, iz = self.node_c[n]
                cx, cz = ix + dx, iz + dz
                j = similar(n, cx, cz)
                if j is None:
                    inside = 0 <= cx < self.nx and 0 <= cz < self.nz
                    t = self.node_t[n]
                    drop[n] = not (inside and not self.clear(cx, cz, t + step, t + H))
                else:
                    count[n] = count[j] + 1
                    drop[n] = drop[j]
            return count, drop

        out = np.zeros(N, dtype=bool)
        for a, b in (((1, 0), (-1, 0)), ((0, 1), (0, -1))):
            (ca, da), (cb, db) = pass_(*a), pass_(*b)
            out |= da & db & ((ca + cb + 1) * self.res < limit - 1e-6)
        return out

    def moves(self, n):
        """(neighbor node, horizontal length, kind) for each move from node n."""
        step, jump, H = self.m["stepHeight"], self.m["jumpHeight"], self.m["height"]
        ix, iz = self.node_c[n]
        ta = self.node_t[n]
        out = []
        for dx in (-1, 0, 1):
            for dz in (-1, 0, 1):
                if dx == 0 and dz == 0:
                    continue
                ids = self.by_col.get((ix + dx, iz + dz))
                if not ids:
                    continue
                length = self.res * (math.sqrt(2) if dx and dz else 1.0)
                walk = None
                for j in ids:
                    if self.node_t[j] <= ta + step + 1e-6:
                        walk = j  # ids are sorted by height: the last one is the highest
                if walk is not None:
                    tb = self.node_t[walk]
                    if tb >= ta - 1e-6 or self.clear(ix + dx, iz + dz, tb, ta + H):
                        out.append((walk, length, "walk"))
                for j in ids:
                    tb = self.node_t[j]
                    if ta + step + 1e-6 < tb <= ta + jump + 1e-6 and self.clear(ix, iz, ta, tb + H):
                        out.append((j, length, "jump"))
        return out

    def node_at(self, x, y, z):
        """The node under a point: in its column, the highest top at or below y + stepHeight."""
        ix, iz = self.column_of(x, z)
        best = None
        for dx, dz in [(0, 0)] + [(a, b) for a in (-1, 0, 1) for b in (-1, 0, 1) if a or b]:
            for j in self.by_col.get((ix + dx, iz + dz), []):
                if self.node_t[j] <= y + self.m["stepHeight"] and (best is None or self.node_t[j] > self.node_t[best]):
                    best = j
            if best is not None:
                return best
        return None


def dijkstra(grid, sources):
    dist = np.full(len(grid.node_t), np.inf)
    prev = np.full(len(grid.node_t), -1, dtype=np.int64)
    heap = []
    for s in sources:
        dist[s] = 0.0
        heapq.heappush(heap, (0.0, s))
    while heap:
        d, n = heapq.heappop(heap)
        if d > dist[n]:
            continue
        for j, length, _ in grid.moves(n):
            nd = d + length
            if nd < dist[j] - 1e-9:
                dist[j] = nd
                prev[j] = n
                heapq.heappush(heap, (nd, j))
    return dist, prev


def path_to(prev, n):
    out = []
    while n >= 0:
        out.append(int(n))
        n = prev[n]
    return out[::-1]


# --- measure ----------------------------------------------------------------

def measure(collision, plan=None, res=0.25):
    m, std = metrics(), standards()
    boxes = Boxes(collision["boxes"])
    grid = Grid(boxes, m, res)
    if not collision.get("spawns"):
        raise MeasureError("the collision file has no player spawns")
    spawn_nodes = []
    for s in collision["spawns"]:
        n = grid.node_at(*s["position"])
        if n is None:
            raise MeasureError(f"no floor under the spawn {s['position']}")
        spawn_nodes.append(n)
    dist, prev = dijkstra(grid, spawn_nodes[:1])
    reach = np.isfinite(dist)
    cell_area = res * res
    report = {"metrics": {k: round(v, 3) for k, v in m.items()}, "standards": std, "res": res,
              "nodes": int(len(grid.node_t)), "reachableFloor": round(float(reach.sum() * cell_area), 1)}

    # spawns reachable from the first spawn
    report["spawnsReachable"] = [bool(reach[n]) for n in spawn_nodes]

    # 1. heights between the jump height and full cover (flat tops only: a sloped railing passes all heights)
    ridges = grid.ridges()
    jump, full = m["jumpHeight"], std["fullCover"]
    bad = {}
    for n in np.nonzero(reach)[0]:
        ix, iz = grid.node_c[n]
        ta = grid.node_t[n]
        for dx, dz in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            for j in grid.by_col.get((ix + dx, iz + dz), []):
                rise = grid.node_t[j] - ta
                if jump + 1e-3 < rise < full - 1e-3 and not ridges[j]:
                    x, z = grid.center(ix + dx, iz + dz)
                    key = (round(x), round(z), round(grid.node_t[j], 2))
                    bad[key] = round(rise, 3)
    report["forbiddenHeights"] = [{"x": k[0], "z": k[1], "top": k[2], "rise": v} for k, v in sorted(bad.items())]

    # 2a. narrow tops (wall tops, caps, railings) that the player can reach
    narrow = [int(n) for n in np.nonzero(reach & ridges)[0]]
    report["narrowTops"] = {"area": round(len(narrow) * cell_area, 1),
                            "highest": round(float(max((grid.node_t[n] for n in narrow), default=0)), 2)}
    draw_narrow = narrow

    # 2. unreachable surfaces, grouped; visible ones "look reachable"
    report["unreachable"] = _unreachable(grid, reach | ridges, m, boxes, reach)

    # 3. cover distance from each point of open floor: surfaces of at least one kit cell that connect
    #    without a jump (crate tops, railings and wall tops are not open floor)
    open_floor = _open_floor(grid, reach & ~ridges, _kit_tile() ** 2)
    cover = _cover(grid, open_floor, std["lowCover"][0], m)
    reach_cover = open_floor
    limit = std["maxCoverDistance"]
    over = reach_cover & (cover > limit)
    finite = cover[reach_cover & np.isfinite(cover)]
    report["cover"] = {"limit": limit, "max": round(float(finite.max()), 2) if len(finite) else None,
                       "area_without_cover": round(float((reach_cover & ~np.isfinite(cover)).sum() * cell_area), 1),
                       "share_over": round(float(over.sum() / max(1, reach_cover.sum())), 4),
                       "area_over": round(float(over.sum() * cell_area), 1)}

    # 4. sightlines
    report["sightlines"] = _sightlines(grid, reach, boxes, m, std)

    # 5. paths: target zone, enemies, areas
    report["paths"] = _paths(grid, dist, prev, plan, m, std)

    # 6. spawns that see each other (multiplayer), enemies seen from the start (Breach)
    # All doors are closed at the start.
    with open(os.path.join(GAME, "data", "objects.json"), encoding="utf-8") as f:
        kinds = json.load(f)["kinds"]
    # Plan (x, y, z) is the game (x, z, -y).
    closed = [{"kind": "wall", "min": [o["min"][0], o["min"][2], -o["max"][1]], "max": [o["max"][0], o["max"][2], -o["min"][1]]}
              for o in (plan or {}).get("objects", []) if kinds.get(o["kind"], {}).get("blocks")]
    report["spawnSight"] = _spawn_sight(collision, plan, Boxes(collision["boxes"] + closed) if closed else boxes, m)

    draw = {"grid": grid, "reach": reach, "cover_over": over, "dist": dist, "prev": prev, "narrow": draw_narrow}
    return report, draw


def _unreachable(grid, skip, m, boxes, reach):
    """Groups of surfaces that the player cannot reach (ridges are skipped). A group is visible
    when an eye point of the reachable floor above it sees one of its points."""
    seen = np.zeros(len(grid.node_t), dtype=bool)
    seen[skip] = True
    groups = []
    step = m["stepHeight"]
    for start in range(len(grid.node_t)):
        if seen[start]:
            continue
        stack, members = [start], []
        seen[start] = True
        while stack:
            n = stack.pop()
            members.append(n)
            ix, iz = grid.node_c[n]
            for dx, dz in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                for j in grid.by_col.get((ix + dx, iz + dz), []):
                    if not seen[j] and abs(grid.node_t[j] - grid.node_t[n]) <= step + 1e-6:
                        seen[j] = True
                        stack.append(j)
        surface = [n for n in members if grid.on_surface(n)]
        if len(surface) * grid.res ** 2 >= 2.0:
            groups.append(surface)
    # eye points of the reachable floor: one per 3 m cell and level
    eyes = _sample(grid, np.nonzero(reach)[0], 3.0, m["eyeHeight"])
    out = []
    for members in sorted(groups, key=len, reverse=True)[:40]:
        pts = [grid.center(*grid.node_c[n]) for n in members]
        top = float(np.median([grid.node_t[n] for n in members]))
        pick = members[:: max(1, len(members) // 12)][:12]
        targets = np.array([[*grid.center(*grid.node_c[n])[:1], grid.node_t[n] + 0.1, grid.center(*grid.node_c[n])[1]] for n in pick])
        visible = False
        if len(eyes):
            for t in targets:
                # A top surface shows only to an eye above it.
                near = eyes[(np.linalg.norm(eyes[:, [0, 2]] - t[[0, 2]], axis=1) < 45) & (eyes[:, 1] > t[1] + 0.2)]
                if len(near) and (~boxes.blocked(near, np.repeat(t[None], len(near), axis=0))).any():
                    visible = True
                    break
        xs, zs = [p[0] for p in pts], [p[1] for p in pts]
        out.append({"area": round(len(members) * grid.res ** 2, 1), "top": round(top, 2), "visible": visible,
                    "min": [round(min(xs), 1), round(min(zs), 1)], "max": [round(max(xs), 1), round(max(zs), 1)],
                    "nodes": [int(n) for n in members]})
    return out


def _sample(grid, nodes, spacing, lift):
    """One point for each spacing x spacing square and floor level (rounded to 0.5 m)."""
    k = max(1, int(round(spacing / grid.res)))
    pick = {}
    for n in nodes:
        ix, iz = grid.node_c[n]
        key = (ix // k, iz // k, round(grid.node_t[n] * 2))
        cx, cz = (ix // k) * k + k // 2, (iz // k) * k + k // 2
        d = (ix - cx) ** 2 + (iz - cz) ** 2
        if key not in pick or d < pick[key][0]:
            pick[key] = (d, n)
    pts = []
    for _, n in pick.values():
        x, z = grid.center(*grid.node_c[n])
        pts.append([x, grid.node_t[n] + lift, z])
    return np.array(pts) if pts else np.zeros((0, 3))


def _kit_tile(kit="plain"):
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "kits", f"{kit}.json"), encoding="utf-8") as f:
        return json.load(f)["grid"]["tile"]


def _open_floor(grid, nodes, min_area):
    """The nodes in groups (walk moves only, no jumps) of at least min_area square meters."""
    step = grid.m["stepHeight"]
    out = np.zeros(len(grid.node_t), dtype=bool)
    seen = ~nodes.copy()
    for start in np.nonzero(nodes)[0]:
        if seen[start]:
            continue
        seen[start] = True
        stack, members = [start], []
        while stack:
            n = stack.pop()
            members.append(n)
            ix, iz = grid.node_c[n]
            for dx, dz in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                for j in grid.by_col.get((ix + dx, iz + dz), []):
                    if not seen[j] and abs(grid.node_t[j] - grid.node_t[n]) <= step + 1e-6:
                        seen[j] = True
                        stack.append(j)
        if len(members) * grid.res ** 2 >= min_area:
            out[members] = True
    return out


def _cover(grid, reach, low_cover, m):
    """Distance from each reachable node to the nearest column with a box that
    rises at least the low-cover height above the node's floor."""
    from scipy.ndimage import distance_transform_edt
    out = np.full(len(grid.node_t), np.inf)
    levels = {}
    for n in np.nonzero(reach)[0]:
        levels.setdefault(round(grid.node_t[n] * 4) / 4, []).append(n)
    bmin, bmax = grid.b.min, grid.b.max
    for level, nodes in levels.items():
        mask = np.zeros((grid.nx, grid.nz), dtype=bool)  # True where cover stands
        for ix in range(grid.nx):
            col = grid.under[ix]
            for iz in range(grid.nz):
                for i in col[iz]:
                    if bmin[i, 1] <= level + m["stepHeight"] and bmax[i, 1] >= level + low_cover - 1e-6:
                        mask[ix, iz] = True
                        break
        if not mask.any():
            continue
        d = distance_transform_edt(~mask) * grid.res
        for n in nodes:
            out[n] = d[grid.node_c[n]]
    return out


def _sightlines(grid, reach, boxes, m, std):
    eyes = _sample(grid, np.nonzero(reach)[0], 3.0, m["eyeHeight"])
    if len(eyes) < 2:
        return {"points": len(eyes)}
    i, j = np.triu_indices(len(eyes), 1)
    d = np.linalg.norm(eyes[i] - eyes[j], axis=1)
    keep = d > 3.0
    i, j, d = i[keep], j[keep], d[keep]
    order = np.argsort(-d)
    i, j, d = i[order], j[order], d[order]
    visible = ~boxes.blocked(eyes[i], eyes[j])
    longest = None
    if visible.any():
        k = int(np.argmax(visible))  # the pairs are sorted by length: the first visible pair is the longest
        longest = {"length": round(float(d[k]), 1), "from": eyes[i[k]].round(2).tolist(), "to": eyes[j[k]].round(2).tolist()}
    # longest view from each point: the longest visible pair that starts or ends there
    best = np.zeros(len(eyes))
    np.maximum.at(best, i[visible], d[visible])
    np.maximum.at(best, j[visible], d[visible])
    over = [{"from": eyes[a].round(2).tolist(), "to": eyes[b].round(2).tolist(), "length": round(float(x), 1)}
            for a, b, x, v in zip(i, j, d, visible) if v and x > std["maxSightline"]][:20]
    lo, hi = std["areaSightline"]
    return {"points": int(len(eyes)), "longest": longest, "limit": std["maxSightline"], "over": over,
            "pointLongestView": {"median": round(float(np.median(best)), 1),
                                 "share_in_range": round(float(((best >= lo) & (best <= hi)).mean()), 3),
                                 "range": [lo, hi]},
            "eyes": eyes.round(2).tolist(), "bestView": best.round(1).tolist()}


def _bend_of(plan):
    """The bend of a plan (bend.py), or None."""
    if not plan or not plan.get("bend"):
        return None
    import importlib.util
    spec = importlib.util.spec_from_file_location("kit_bend", os.path.join(os.path.dirname(os.path.abspath(__file__)), "bend.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.of_layout(plan["bend"], plan["grid"]["tile"])


def _paths(grid, dist, prev, plan, m, std):
    out = {"moveSpeed": m["moveSpeed"]}
    if not plan:
        return out
    speed = m["moveSpeed"]

    def to_sim(world):
        return world[0], world[2], -world[1]

    for mk in plan["markers"]:
        if mk["type"] == "target":
            lo, hi = mk["world"]["min"], mk["world"]["max"]
            # Blender (x, y, z) -> sim (x, z, -y)
            x0, x1 = lo[0], hi[0]
            z0, z1 = -hi[1], -lo[1]
            inside = [n for n in range(len(grid.node_t)) if np.isfinite(dist[n])
                      and x0 <= grid.center(*grid.node_c[n])[0] <= x1 and z0 <= grid.center(*grid.node_c[n])[1] <= z1
                      and abs(grid.node_t[n] - lo[2]) < 0.5]
            if not inside:
                out["target"] = {"reachable": False}
                continue
            best = min(inside, key=lambda n: dist[n])
            route = path_to(prev, best)
            par = dist[best] / speed
            out["target"] = {"reachable": True, "length": round(float(dist[best]), 1), "parSeconds": round(float(par), 1),
                             "timerSeconds": round(float(par * std["timerFactor"]), 1),
                             "path": [[round(c, 2) for c in (grid.center(*grid.node_c[n])[0], grid.node_t[n], grid.center(*grid.node_c[n])[1])]
                                      for n in route[::4] + route[-1:]]}
        if mk["type"] in ("enemy", "landmark"):
            x, y, z = to_sim(mk["world"])
            n = grid.node_at(x, y, z)
            reach = n is not None and np.isfinite(dist[n])
            out.setdefault(mk["type"] + "s", []).append(
                {"name": mk.get("object") or mk.get("asset"), "reachable": bool(reach),
                 "walkSeconds": round(float(dist[n] / speed), 1) if reach else None})
    # areas: walk time from the start to the nearest node of each area
    tile = plan["grid"]["tile"]
    bend = _bend_of(plan)
    areas = []
    for a in plan["areas"]:
        best = math.inf
        for c, r in a["cells"]:
            x, z = (c + 0.5) * tile, (r + 0.5) * tile
            if bend:
                x, z = bend.point(x, -z)
                z = -z
            ix, iz = grid.column_of(x, z)
            for n in grid.by_col.get((ix, iz), []):
                best = min(best, dist[n])
        areas.append({"letter": a["letter"], "name": a["name"],
                      "walkSeconds": round(float(best / speed), 1) if math.isfinite(best) else None,
                      "floor": round(len(a["cells"]) * tile * tile, 0)})
    out["areas"] = areas
    return out


def _spawn_sight(collision, plan, boxes, m):
    eye = m["eyeHeight"]
    pts = [np.array(s["position"]) + [0, eye, 0] for s in collision["spawns"]]
    pairs = []
    for a in range(len(pts)):
        for b in range(a + 1, len(pts)):
            if not boxes.blocked(pts[a][None], pts[b][None])[0]:
                pairs.append([a + 1, b + 1])
    out = {"playerSpawnsThatSeeEachOther": pairs}
    if plan and pts:
        seen = []
        for mk in plan["markers"]:
            if mk["type"] == "enemy":
                x, y, z = mk["world"][0], mk["world"][2], -mk["world"][1]
                e = np.array([x, y + eye, z])
                if not boxes.blocked(pts[0][None], e[None])[0]:
                    seen.append(mk["object"])
        out["enemiesSeenFromStart"] = seen
    return out


# --- report -----------------------------------------------------------------

def summary(level_id, report):
    s, sl, cv, p = report["standards"], report["sightlines"], report["cover"], report["paths"]
    lines = [f"# Measurements: {level_id}", ""]
    lines.append(f"Walk grid {report['res']} m. Player: walk speed {report['metrics']['moveSpeed']} m/s, "
                 f"step {report['metrics']['stepHeight']} m, jump {report['metrics']['jumpHeight']} m.")
    lines.append("")
    lines.append("| Check | Value | Limit (budgets.json) | Result |")
    lines.append("|---|---|---|---|")

    def row(name, value, limit, ok):
        lines.append(f"| {name} | {value} | {limit} | {'PASS' if ok else 'FAIL' if ok is False else 'info'} |")

    row("Reachable floor", f"{report['reachableFloor']} m²", "", None)
    row("Spawns reachable", f"{sum(report['spawnsReachable'])} of {len(report['spawnsReachable'])}", "all", all(report["spawnsReachable"]))
    fh = report["forbiddenHeights"]
    row("Heights between jump height and full cover", f"{len(fh)} places", f"none ({report['metrics']['jumpHeight']} to {s['fullCover']} m)", not fh)
    nt = report["narrowTops"]
    row("Narrow tops that the player can reach (walls, caps, railings)", f"{nt['area']} m² (highest {nt['highest']} m)", "check each", None)
    vis = [u for u in report["unreachable"] if u["visible"]]
    row("Visible floor that is not reachable", f"{len(vis)} surfaces, {round(sum(u['area'] for u in vis), 1)} m²", "none", not vis)
    if sl.get("longest"):
        row("Longest sightline", f"{sl['longest']['length']} m", f"{s['maxSightline']} m", sl["longest"]["length"] <= s["maxSightline"])
        pv = sl["pointLongestView"]
        row("Longest view from a point (median)", f"{pv['median']} m ({round(pv['share_in_range'] * 100)} % in {pv['range'][0]} to {pv['range'][1]} m)",
            f"most in {pv['range'][0]} to {pv['range'][1]} m", None)
    no_cover = f", {cv['area_without_cover']} m² with no cover on that floor" if cv["area_without_cover"] else ""
    row("Cover distance (max)", f"{cv['max']} m ({round(cv['share_over'] * 100, 1)} % of open floor over the limit{no_cover})",
        f"{cv['limit']} m", cv["share_over"] == 0)
    if "target" in p:
        t = p["target"]
        if t["reachable"]:
            row("Critical path to the target zone", f"{t['length']} m, par {t['parSeconds']} s, first timer {t['timerSeconds']} s", "", None)
        else:
            row("Critical path to the target zone", "not reachable", "reachable", False)
    ss = report["spawnSight"]
    if len(report["spawnsReachable"]) > 1:
        row("Player spawns that see each other", str(ss["playerSpawnsThatSeeEachOther"] or "none"), "none (an arena)", None if t else not ss["playerSpawnsThatSeeEachOther"])
    if "enemiesSeenFromStart" in ss:
        row("Enemies seen from the start", ", ".join(ss["enemiesSeenFromStart"]) or "none", "none", not ss["enemiesSeenFromStart"])
    if p.get("areas"):
        lines += ["", "Walk time from the start to each area:", "", "| Area | Floor | Walk |", "|---|---|---|"]
        for a in p["areas"]:
            lines.append(f"| {a['letter']} {a['name']} | {int(a['floor'])} m² | {a['walkSeconds'] if a['walkSeconds'] is not None else 'not reachable'} s |")
    lines += ["", "Path lengths use a grid with 8 directions. They can be up to 8 % longer than a straight walk.",
              "Sightlines are tested between eye points, one for each 3 m square and floor level."]
    return "\n".join(lines) + "\n"


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("collision")
    ap.add_argument("--plan")
    ap.add_argument("--out", required=True)
    ap.add_argument("--res", type=float, default=0.25)
    args = ap.parse_args(argv)
    with open(args.collision, encoding="utf-8") as f:
        collision = json.load(f)
    plan = None
    if args.plan:
        with open(args.plan, encoding="utf-8") as f:
            plan = json.load(f)
    try:
        report, draw = measure(collision, plan, args.res)
    except MeasureError as e:
        print(f"measure: {e}", file=sys.stderr)
        return 1
    os.makedirs(args.out, exist_ok=True)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # python3 -I does not add it
    import report_image
    report_image.report_png(os.path.join(args.out, "report.png"), collision, plan, report, draw)
    if plan:
        report_image.plan_png(os.path.join(args.out, "plan.png"), plan, _bend_of(plan))
    slim = {k: v for k, v in report.items()}
    slim["sightlines"] = {k: v for k, v in report["sightlines"].items() if k not in ("eyes", "bestView")}
    slim["unreachable"] = [{k: v for k, v in u.items() if k != "nodes"} for u in report["unreachable"]]
    with open(os.path.join(args.out, "report.json"), "w", encoding="utf-8") as f:
        json.dump(slim, f, indent=1)
    md = summary(collision["id"], report)
    with open(os.path.join(args.out, "report.md"), "w", encoding="utf-8") as f:
        f.write(md)
    print(md)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
