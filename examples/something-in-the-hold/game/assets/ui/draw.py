#!/usr/bin/env python3
"""Draws the frames of the interface: enamel plates, glass and keys with cut corners. Run: python3 game/assets/ui/draw.py

The pictures are 9-slices for `border-image`: only the corners keep their shape, so scratches and bolts stand only there.
The colors are the ones of game/data/theme.css. The slice sizes are in game/client/page/ship.css (`--slice-...`)."""
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy.ndimage import distance_transform_edt, gaussian_filter

HERE = Path(__file__).parent
CREAM, ORANGE, YELLOW = (222, 210, 176), (174, 72, 20), (255, 204, 64)
INK, RUST, STEEL = (16, 26, 24), (92, 52, 32), (104, 108, 98)
GLASS, GLASS_EDGE = (6, 17, 16), (142, 158, 136)
rng = np.random.default_rng(7)


def shape(w, h, cut, inset=0.0, up=4):
    """The mask of a plate with cut corners, 0 to 1. `inset`: this far inside the edge."""
    image = Image.new("L", (w * up, h * up), 0)
    i, c = inset * up, (cut - inset * 0.586 + inset) * up
    r, b = w * up - 1 - i, h * up - 1 - i
    c = c - i
    ImageDraw.Draw(image).polygon([(i + c, i), (r - c, i), (r, i + c), (r, b - c), (r - c, b), (i + c, b), (i, b - c), (i, i + c)], fill=255)
    return np.asarray(image.resize((w, h), Image.LANCZOS), dtype=float) / 255


def noise(w, h, size):
    field = gaussian_filter(rng.standard_normal((h, w)), size, mode="wrap")
    return field / field.std()


def over(base, color, mask):
    return base * (1 - mask[..., None]) + np.array(color, dtype=float) * mask[..., None]


def corners(w, h, slice_):
    """1 in the four corner fields of the 9-slice, 0 on the parts that stretch."""
    x, y = np.arange(w), np.arange(h)
    side = lambda n, size: np.minimum(n, size - 1 - n)
    away = np.maximum(side(y, h)[:, None], side(x, w)[None, :])
    near = np.clip(1 - away / (slice_ - 3), 0, 1)
    return near * near * (3 - 2 * near)


def save(name, rgb, alpha):
    data = np.dstack([np.clip(rgb, 0, 255), np.clip(alpha, 0, 1) * 255]).round().astype(np.uint8)
    Image.fromarray(data, "RGBA").save(HERE / f"{name}.webp", lossless=True, quality=100, method=6)


def enamel(name, w, h, cut, slice_, color, bolts=False, wear=1.0, lip=5):
    """Painted steel: a dark gap around it, a light upper edge, a dark lower edge, chips in the corners."""
    alpha = shape(w, h, cut)
    paint = shape(w, h, cut, 3)
    face = shape(w, h, cut, 3 + lip)
    base = np.zeros((h, w, 3)) + np.array(INK, dtype=float)
    base = over(base, [c * 0.62 for c in color], paint)
    up = np.linspace(1.05, 0.93, h)[:, None, None]
    light = np.roll(paint, 2, axis=0)
    base = over(base, [min(255, c * 1.16 + 12) for c in color], paint * (1 - light) * 0.9)
    base = base * (1 - face[..., None]) + np.array(color, dtype=float) * up * face[..., None]
    inner = np.clip(face - np.roll(face, -2, axis=0), 0, 1)
    base = over(base, [c * 0.8 for c in color], inner * 0.8)
    corner = corners(w, h, slice_)
    edge = distance_transform_edt(paint > 0.5)
    # Dirt in the corners, then chips down to the rust.
    dirt = np.clip(noise(w, h, 9) * 0.5 + 0.5, 0, 1) * np.exp(-edge / 26) * corner
    base = base * (1 - 0.38 * wear * dirt[..., None])
    chip = np.clip((noise(w, h, 2.2) + 1.5 * np.exp(-edge / 5) - 2.15) * 3, 0, 1) * np.clip(corner * 4, 0, 1) * paint * min(1, wear)
    base = over(base, RUST, chip)
    base = over(base, [min(255, c * 1.1) for c in color], np.clip(np.roll(chip, -1, axis=0) - chip, 0, 1) * 0.6)
    if bolts:
        yy, xx = np.mgrid[0:h, 0:w]
        away = slice_ * 0.6
        for cx, cy in [(away, away), (w - 1 - away, away), (away, h - 1 - away), (w - 1 - away, h - 1 - away)]:
            d = np.hypot(xx - cx, yy - cy)
            base = over(base, [c * 0.6 for c in color], np.clip(11.5 - d, 0, 1) * 0.8)
            base = over(base, STEEL, np.clip(9 - d, 0, 1))
            base = over(base, (170, 172, 158), np.clip(9 - d, 0, 1) * np.clip((cy - yy) / 9 - 0.2, 0, 1))
            slot = np.clip(1.8 - np.abs((xx - cx) * 0.5 + (yy - cy) * 0.86), 0, 1) * np.clip(7 - d, 0, 1)
            base = over(base, INK, slot)
            run = np.clip(3 - np.abs(xx - cx), 0, 1) * np.clip((yy - cy - 8) / 4, 0, 1) * np.clip(1 - (yy - cy - 8) / 26, 0, 1)
            base = over(base, RUST, run * 0.4)
    save(name, base, alpha)


def glass(name, w, h, cut, rim, fill=0.86, frame=0):
    """A dark screen. `frame`: the width of a steel frame around it, for the large ones."""
    alpha = shape(w, h, cut)
    base = np.zeros((h, w, 3)) + np.array(INK, dtype=float)
    if frame:
        steel = shape(w, h, cut, 3)
        grain = 1 + 0.05 * noise(w, h, 1.2)[..., None] * corners(w, h, cut + frame + 24)[..., None]
        base = base * (1 - steel[..., None]) + np.array(STEEL, dtype=float) * 0.72 * grain * steel[..., None]
        base = over(base, (176, 176, 158), steel * (1 - np.roll(steel, 2, axis=0)) * 0.8)
        gap = shape(w, h, cut, frame - 3)
        base = over(base, INK, gap)
    line = shape(w, h, cut, frame)
    screen = shape(w, h, cut, frame + rim)
    base = over(base, GLASS_EDGE, line * (0.62 if frame else 0.72))
    base = over(base, GLASS, screen)
    # The edge of the glass is a little lighter, as on the screens of the bridge.
    depth = distance_transform_edt(screen > 0.5)
    base = over(base, (26, 52, 46), screen * np.exp(-depth / 7) * 0.7)
    save(name, base, alpha * (1 - screen * (1 - fill)))


enamel("plate-cream", 200, 120, 26, 44, CREAM)
enamel("plate-orange", 200, 120, 26, 44, ORANGE)
enamel("plate-yellow", 200, 120, 26, 44, YELLOW, wear=0.6)
enamel("panel-cream", 420, 420, 58, 120, CREAM, bolts=True, wear=1.2, lip=7)
enamel("key-cream", 88, 88, 18, 32, CREAM, wear=0.5, lip=7)
enamel("key-yellow", 88, 88, 18, 32, YELLOW, wear=0.4, lip=7)
glass("glass", 140, 140, 22, 3)
glass("glass-frame", 320, 320, 52, 4, fill=0.95, frame=17)


def stars(name, w, h, count):
    """A quiet sky behind the end screen."""
    base = np.zeros((h, w, 3)) + np.array((5, 13, 12), dtype=float)
    yy, xx = np.mgrid[0:h, 0:w]
    for x, y, size, light in zip(rng.uniform(4, w - 4, count), rng.uniform(4, h - 4, count), rng.uniform(0.5, 1.3, count) ** 2, rng.uniform(0.2, 0.8, count)):
        base = over(base, (213, 232, 214), np.clip(size + 0.5 - np.hypot(xx - x, yy - y), 0, 1) * light)
    save(name, base, np.ones((h, w)))


stars("stars", 960, 640, 150)
