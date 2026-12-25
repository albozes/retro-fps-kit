"""Top-down images for tools/levels/measure.py: the grid plan and the measuring report.

North is up in both images. The plan uses Blender coordinates (x east, y north),
the report uses sim coordinates (x east, z south). Both show the same map.
"""
import math

import numpy as np
from PIL import Image, ImageDraw, ImageFont

PX = 12  # pixels per meter (larger for small maps, see _scale)
MIN_MAP_PX = 720
PANEL = 440
BG = (34, 36, 40)
INK = (235, 232, 222)
DIM = (150, 150, 150)
WALL = (52, 50, 48)
SOLID = (70, 66, 62)
PATH = (40, 140, 255)
SIGHT = (0, 230, 230)
SPAWN = (40, 210, 90)
ENEMY = (235, 60, 50)
TARGET = (255, 200, 40)
PROBLEM = (255, 40, 200)
COVER = (255, 140, 0)
NARROW = (255, 255, 0)
WINDOW = (120, 200, 255)
CRAWL = (255, 150, 60)
PLANTS = (60, 170, 70)
# floor colors by height (m): sand at the ground, then green, blue, violet
RAMP = [(0, (205, 190, 150)), (2.25, (150, 175, 120)), (4.5, (110, 160, 175)), (9, (140, 120, 185)), (13.5, (190, 120, 150))]


def _scale(width_m, height_m):
    global PX
    PX = max(12, int(math.ceil(MIN_MAP_PX / max(width_m, height_m, 1))))


def font(size=14):
    return ImageFont.load_default(size=size)


def height_color(h):
    if h <= RAMP[0][0]:
        return RAMP[0][1]
    for (h0, c0), (h1, c1) in zip(RAMP, RAMP[1:]):
        if h <= h1:
            f = (h - h0) / (h1 - h0)
            return tuple(int(round(a + (b - a) * f)) for a, b in zip(c0, c1))
    return RAMP[-1][1]


def _text(d, xy, text, size=14, fill=INK, anchor="la", stroke=True):
    text = text.replace("²", "2").replace("m2", "sq m")  # the default font has no superscript two
    d.text(xy, text, font=font(size), fill=fill, anchor=anchor,
           stroke_width=2 if stroke else 0, stroke_fill=(0, 0, 0))


def _arrow(d, x, y, angle_deg, color, size=10):
    # angle 0 points up (north); positive turns to the west (counterclockwise), as the Blender z turn
    a = math.radians(angle_deg)
    fx, fy = -math.sin(a), -math.cos(a)
    lx, ly = -fy, fx
    tip = (x + fx * size, y + fy * size)
    left = (x - fx * size * 0.6 + lx * size * 0.6, y - fy * size * 0.6 + ly * size * 0.6)
    right = (x - fx * size * 0.6 - lx * size * 0.6, y - fy * size * 0.6 - ly * size * 0.6)
    d.polygon([tip, left, right], fill=color, outline=(0, 0, 0))


def _legend(d, x, y, items):
    for color, label in items:
        d.rectangle([x, y + 2, x + 14, y + 16], fill=color, outline=(0, 0, 0))
        _text(d, (x + 22, y), label, 13, stroke=False)
        y += 20
    return y


def _scale_bar(d, x, y):
    meters = next(m for m in (20, 10, 5, 2, 1) if m * PX <= 320)
    d.rectangle([x, y, x + meters * PX, y + 6], fill=INK)
    _text(d, (x, y + 10), f"{meters} m", 12, stroke=False)


# --- plan -------------------------------------------------------------------

def plan_png(path, plan, bend=None):
    """`bend`: the Bend of the plan (bend.py). The image then shows the real, curved map."""
    g = plan["grid"]
    t, W, H = g["tile"], g["width"], g["height"]

    def world(x, y):  # the straight plan -> the map
        return bend.point(x, y) if bend else (x, y)

    corners = [world(c * t, -r * t) for c in range(W + 1) for r in (range(H + 1) if bend else (0, H))]
    west, east = min(x for x, _ in corners), max(x for x, _ in corners)
    south, north = min(y for _, y in corners), max(y for _, y in corners)
    _scale(east - west, north - south)
    margin = 40
    w_px, h_px = int((east - west) * PX), int((north - south) * PX)
    panel_h = 120 + 20 * len({c.get('h') for c in plan['cells']}) + 18 * len(plan["areas"]) + 16 * sum(len(_wrap(a.get("note", ""), 52)) for a in plan["areas"]) + 20 * 11
    img = Image.new("RGB", (w_px + 2 * margin + PANEL, max(h_px + 2 * margin + 30, panel_h)), BG)
    d = ImageDraw.Draw(img)
    ox, oy = margin, margin + 30

    def at(x, y):  # Blender (the map) -> pixels
        return ox + (x - west) * PX, oy + (north - y) * PX

    def pt(u, v):  # grid cells -> pixels
        return at(*world(u * t, -v * t))

    def quad(c, r, inset=0.0):
        i = inset
        return [pt(c + i, r + i), pt(c + 1 - i, r + i), pt(c + 1 - i, r + 1 - i), pt(c + i, r + 1 - i)]

    for cell in plan["cells"]:
        c, r = cell["c"], cell["r"]
        mid = pt(c + 0.5, r + 0.5)
        turn = math.degrees(bend.heading((c + 0.5) * t)) if bend else 0.0
        if cell["kind"] == "void":
            continue
        if cell["kind"] == "deep":
            d.polygon(quad(c, r), fill=(24, 44, 72))
            continue
        if cell["kind"] == "solid":
            d.polygon(quad(c, r), fill=SOLID)
            for k in range(1, 8):
                f = k / 4
                d.line([pt(c + min(f, 1), r + max(0, f - 1)), pt(c + max(0, f - 1), r + min(f, 1))], fill=(90, 86, 80))
            continue
        if cell["kind"] == "floor":
            h = cell["h"] * g["sub"]
            d.polygon(quad(c, r), fill=height_color(h))
            _text(d, mid, f"{h:g}", 12, fill=(40, 40, 40), anchor="mm", stroke=False)
        else:
            lo, hi = cell["base"] * g["sub"], cell["top"] * g["sub"]
            d.polygon(quad(c, r), fill=height_color((lo + hi) / 2))
            for k in range(1, 6):
                f = k / 6
                line = [pt(c + 0.1, r + f), pt(c + 0.9, r + f)] if cell["dir"] in ("n", "s") else [pt(c + f, r + 0.1), pt(c + f, r + 0.9)]
                d.line(line, fill=(90, 90, 90))
            _arrow(d, *mid, {"n": 0, "w": 90, "s": 180, "e": 270}[cell["dir"]] + turn, (60, 60, 60), 9)
        # roofed cells: a thin frame
        area = next((a for a in plan["areas"] if a["letter"] == cell.get("area")), None)
        if area and area["roof"]:
            q = quad(c, r, 0.09)
            d.line(q + q[:1], fill=(80, 80, 80))
    # grid lines and cell numbers
    for c in range(W + 1):
        d.line([pt(c, r) for r in range(H + 1)], fill=(60, 62, 66))
        if c < W:
            _text(d, pt(c + 0.5, -0.15), str(c), 11, fill=DIM, anchor="mb", stroke=False)
    for r in range(H + 1):
        d.line([pt(c / 2, r) for c in range(2 * W + 1)], fill=(60, 62, 66))
        if r < H:
            _text(d, pt(-0.15, r + 0.5), str(r), 11, fill=DIM, anchor="rm", stroke=False)
    # walls and doorways from the placements (Blender coordinates)
    for p in plan["placements"]:
        if p["why"] not in ("wall", "doorway", "window", "crawl hole") or p["z"] > _floor_under(plan, p) + 0.01:
            continue
        x, y = p["x"], p["y"]

        def edge(px, py):
            return at(*world(px, py))
        if p["rot"] in (0, 180):
            a, b = edge(x if p["rot"] == 0 else x - t, y), edge(x + t if p["rot"] == 0 else x, y)
        else:
            a, b = edge(x, y if p["rot"] == 90 else y - t), edge(x, y + t if p["rot"] == 90 else y)
        if p["why"] in ("window", "crawl hole"):
            d.line([a, b], fill=WALL, width=6)
            mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
            dx, dy = (b[0] - a[0]) / t * 0.75, (b[1] - a[1]) / t * 0.75
            color = WINDOW if p["why"] == "window" else CRAWL
            d.line([(mx - dx, my - dy), (mx + dx, my + dy)], fill=color, width=4)
        elif p["why"] == "doorway":
            d.line([a, b], fill=WALL, width=6)
            mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
            dx, dy = (b[0] - a[0]) / t * 1.125, (b[1] - a[1]) / t * 1.125
            d.line([(mx - dx, my - dy), (mx + dx, my + dy)], fill=(225, 215, 190), width=6)
        else:
            d.line([a, b], fill=WALL, width=6)
    # area names
    for a in plan["areas"]:
        if not a["cells"]:
            continue
        cx = sum(c for c, _ in a["cells"]) / len(a["cells"]) + 0.5
        cy = sum(r for _, r in a["cells"]) / len(a["cells"]) + 0.5
        x, y = pt(cx, cy)
        _text(d, (x, y - 14), f"{a['letter']}  {a['name']}", 15, anchor="mm")
    _markers(d, plan, at)
    # header and panel
    _text(d, (margin, 10), f"{plan['level']}: grid plan (cell {t:g} m, heights in m, north is up)", 16)
    px = ox + w_px + margin
    y = oy
    _text(d, (px, y), "Areas", 15)
    y += 22
    for a in plan["areas"]:
        roof = ", roof" if a["roof"] else ""
        _text(d, (px, y), f"{a['letter']}  {a['name']} ({len(a['cells'])} cells{roof})", 13, stroke=False)
        y += 18
        if a.get("note"):
            for line in _wrap(a["note"], 52):
                _text(d, (px + 22, y), line, 12, fill=DIM, stroke=False)
                y += 16
    y += 12
    # the floor heights that this plan uses
    heights = sorted({c["h"] * g["sub"] for c in plan["cells"] if c.get("kind") == "floor"})
    y = _legend(d, px, y, [(height_color(h), f"floor at {h:g} m") for h in heights] + [
                           (SOLID, "solid rock or masonry"), (WALL, "wall (thick line), doorway (light bar)"),
                           (WINDOW, "window in a wall"), (CRAWL, "crawl hole in a wall"),
                           ((150, 140, 120), "block (placeholder object)"), (PLANTS, "tall plants (hide a crouched player)"),
                           (SPAWN, "player start (arrow: facing)"), (ENEMY, "enemy"), (TARGET, "target zone"),
                           ((200, 200, 255), "landmark")])
    _text(d, (px, y + 4), "Stairs: lines and an arrow (up). Framed cells have a roof.", 12, fill=DIM, stroke=False)
    _scale_bar(d, px, y + 34)
    img.save(path)


def _wrap(text, n):
    words, lines, cur = text.split(), [], ""
    for w in words:
        if len(cur) + len(w) + 1 > n:
            lines.append(cur)
            cur = w
        else:
            cur = (cur + " " + w).strip()
    if cur:
        lines.append(cur)
    return lines


def _floor_under(plan, p):
    """The lowest floor height next to a wall placement, so the plan draws only the lowest wall of a stack."""
    g = plan["grid"]
    t = g["tile"]
    if p["rot"] in (0, 180):
        x = p["x"] + (t / 2 if p["rot"] == 0 else -t / 2)
        cells = [(int(x // t), int(-(p["y"] + 0.1) // t)), (int(x // t), int(-(p["y"] - 0.1) // t))]
    else:
        y = p["y"] + (t / 2 if p["rot"] == 90 else -t / 2)
        cells = [(int((p["x"] - 0.1) // t), int(-y // t)), (int((p["x"] + 0.1) // t), int(-y // t))]
    lows = []
    for c, r in cells:
        cell = next((k for k in plan["cells"] if k["c"] == c and k["r"] == r), None)
        if cell and cell["kind"] == "floor":
            lows.append(cell["h"] * g["sub"])
        elif cell and cell["kind"] == "stairs":
            lows.append(cell["base"] * g["sub"])
    return min(lows) if lows else 0.0


def _markers(d, plan, at):
    for m in plan["markers"]:
        if m["type"] in ("block", "conceal"):
            lo, hi = m["world"]["min"], m["world"]["max"]
            p, q = at(lo[0], lo[1]), at(hi[0], hi[1])
            box = [min(p[0], q[0]), min(p[1], q[1]), max(p[0], q[0]), max(p[1], q[1])]
            if m["type"] == "conceal":
                d.rectangle(box, outline=PLANTS, width=2)
                for k in range(int(box[0]), int(box[2]), 6):
                    d.line([(k, box[1]), (min(k + (box[3] - box[1]), box[2]), min(box[3], box[1] + box[2] - k))], fill=PLANTS, width=1)
            else:
                c = m["color"]
                fill = tuple(int(c[i:i + 2], 16) for i in (1, 3, 5))
                corners = [(lo[0], lo[1]), (hi[0], lo[1]), (hi[0], hi[1]), (lo[0], hi[1])]
                turn, mx, my = math.radians(m.get("turn", 0.0)), (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2
                d.polygon([at(mx + (x - mx) * math.cos(turn) - (y - my) * math.sin(turn), my + (x - mx) * math.sin(turn) + (y - my) * math.cos(turn))
                           for x, y in corners], fill=fill, outline=(0, 0, 0) if m["collide"] else (200, 200, 200), width=1)
    for m in plan["markers"]:
        if m["type"] == "target":
            a = at(m["world"]["min"][0], m["world"]["max"][1])
            b = at(m["world"]["max"][0], m["world"]["min"][1])
            d.rectangle([a, b], outline=TARGET, width=4)
            _text(d, (a[0] + 6, a[1] + 6), "TARGET", 13, fill=TARGET)
    for m in plan["markers"]:
        if m["type"] == "spawn":
            x, y = at(*m["world"][:2])
            _arrow(d, x, y, m["facing"], SPAWN, 13)
            _text(d, (x + 12, y + 8), "START" if m["object"].endswith("_1") else m["object"][-1], 13, fill=SPAWN)
        elif m["type"] == "enemy":
            x, y = at(*m["world"][:2])
            d.ellipse([x - 7, y - 7, x + 7, y + 7], fill=ENEMY, outline=(0, 0, 0))
            _arrow(d, x, y, m["facing"], ENEMY, 12)
        elif m["type"] == "landmark":
            x, y = at(*m["world"][:2])
            d.regular_polygon((x, y, 9), 5, fill=(200, 200, 255), outline=(0, 0, 0))
            _text(d, (x + 10, y - 18), m["asset"].replace("_", " "), 12, fill=(200, 200, 255))
        elif m["type"] == "prop":
            x, y = at(*m["world"][:2])
            d.rectangle([x - 5, y - 5, x + 5, y + 5], fill=(120, 110, 95), outline=(0, 0, 0))
        elif m["type"] == "label":
            x, y = at(*m["world"][:2])
            _text(d, (x, y), m["text"], 13, fill=(255, 255, 255), anchor="mm")


# --- report -----------------------------------------------------------------

def report_png(path, collision, plan, report, draw):
    grid, reach = draw["grid"], draw["reach"]
    res = grid.res
    _scale(grid.nx * res, grid.nz * res)
    k = max(1, int(round(res * PX)))  # pixels per column
    nx, nz = grid.nx, grid.nz
    top = np.full((nx, nz), -1.0)
    blocked = np.zeros((nx, nz), dtype=bool)
    for n in np.nonzero(reach)[0]:
        ix, iz = grid.node_c[n]
        top[ix, iz] = max(top[ix, iz], grid.node_t[n])
    for ix in range(nx):
        for iz in range(nz):
            if grid.under[ix][iz] and top[ix, iz] < 0:
                blocked[ix, iz] = True
    rgb = np.zeros((nz, nx, 3), dtype=np.uint8)
    rgb[:] = BG
    for ix in range(nx):
        for iz in range(nz):
            if top[ix, iz] >= 0:
                rgb[iz, ix] = height_color(top[ix, iz])
            elif blocked[ix, iz]:
                rgb[iz, ix] = WALL
    over = draw["cover_over"]
    for n in np.nonzero(over)[0]:
        ix, iz = grid.node_c[n]
        rgb[iz, ix] = (np.array(rgb[iz, ix], float) * 0.45 + np.array(COVER) * 0.55).astype(np.uint8)
    for n in draw.get("narrow", []):
        ix, iz = grid.node_c[n]
        rgb[iz, ix] = NARROW
    for u in report["unreachable"]:
        if u["visible"]:
            for n in u["nodes"]:
                ix, iz = grid.node_c[n]
                if (ix + iz) % 2 == 0:  # a checker pattern: the floor below stays visible
                    rgb[iz, ix] = PROBLEM
    margin = 30
    mapimg = Image.fromarray(rgb).resize((nx * k, nz * k), Image.NEAREST)
    img = Image.new("RGB", (nx * k + 2 * margin + PANEL, max(nz * k + 2 * margin + 30, 720)), BG)
    img.paste(mapimg, (margin, margin + 30))
    d = ImageDraw.Draw(img)
    ox, oy = margin, margin + 30

    def at(x, z):  # sim -> pixels
        return ox + (x - grid.x0) / res * k, oy + (z - grid.z0) / res * k

    # 3 m grid (a bent map has no straight grid)
    if plan and not plan.get("bend"):
        t = plan["grid"]["tile"]
        for c in range(plan["grid"]["width"] + 1):
            a, b = at(c * t, 0), at(c * t, plan["grid"]["height"] * t)
            d.line([a, b], fill=(255, 255, 255), width=1)
        for r in range(plan["grid"]["height"] + 1):
            a, b = at(0, r * t), at(plan["grid"]["width"] * t, r * t)
            d.line([a, b], fill=(255, 255, 255), width=1)
    for f in report["forbiddenHeights"]:
        x, y = at(f["x"], f["z"])
        d.ellipse([x - 6, y - 6, x + 6, y + 6], outline=(255, 0, 0), width=3)
    p = report["paths"]
    if p.get("target", {}).get("reachable"):
        pts = [at(q[0], q[2]) for q in p["target"]["path"]]
        d.line(pts, fill=PATH, width=4, joint="curve")
    sl = report["sightlines"]
    if sl.get("longest"):
        a, b = sl["longest"]["from"], sl["longest"]["to"]
        d.line([at(a[0], a[2]), at(b[0], b[2])], fill=SIGHT, width=3)
        mx, my = at((a[0] + b[0]) / 2, (a[2] + b[2]) / 2)
        _text(d, (mx, my), f"{sl['longest']['length']} m", 13, fill=SIGHT, anchor="mm")
    for o in sl.get("over", [])[1:]:
        a, b = o["from"], o["to"]
        d.line([at(a[0], a[2]), at(b[0], b[2])], fill=(0, 150, 150), width=1)
    if plan:
        _markers(d, plan, lambda x, y: at(x, -y))
    else:
        for s in collision["spawns"]:
            x, y = at(s["position"][0], s["position"][2])
            _arrow(d, x, y, math.degrees(s["yaw"]), SPAWN, 13)
    _text(d, (margin, 10), f"{collision['id']}: measuring report (north is up)", 16)
    px = ox + nx * k + margin
    y = oy
    import measure  # noqa: E402 (same folder)
    for line in measure.summary(collision["id"], report).splitlines():
        if not line.startswith("|") or line.startswith("|---") or line.startswith("| Check") or line.startswith("| Area |"):
            continue
        cells = [c.strip() for c in line.strip("|").split("|")]
        name, value = cells[0], cells[1]
        result = cells[-1] if len(cells) >= 4 else ""
        color = (120, 230, 120) if result == "PASS" else (255, 90, 90) if result == "FAIL" else INK
        for i, part in enumerate(_wrap(f"{name}: {value}", 50)):
            _text(d, (px, y), part, 13, fill=color if i == 0 else color, stroke=False)
            y += 17
        y += 3
    y += 10
    y = _legend(d, px, y, [(height_color(0), "reachable floor at 0 m"), (height_color(4.5), "reachable floor at 4.5 m"),
                           (WALL, "no standing room (walls, blocks)"), (COVER, "cover farther than the limit"),
                           (PROBLEM, "visible floor that is not reachable"), (NARROW, "narrow top that the player can reach"), (PATH, "critical path to the target"),
                           (SIGHT, "longest sightline"), ((255, 0, 0), "height between jump height and full cover")])
    _scale_bar(d, px, y + 10)
    img.save(path)
