#!/usr/bin/env python3
"""Draw the sky: stars, and the home of the tide people. python3 -I game/tools/space.py

The planet is the picture art/textures/sky/raw/planet.jpg (prompt: art/prompts/rooms.md). It is a full disc on black.
The middle of the sky picture is north. The planet is north-west and low: the bridge sees it to the north, the corridor
to the west. Its three storms look like the three eyes of its people. They stand at the horizon.
"""
import os
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
W, H = 4096, 2048
TILT, TURN, RADIUS, ROLL = (np.radians(v) for v in (-25, -38, 58, 40))   # below the horizon, to the west, how large, turned clockwise
DISC = .4275      # the radius of the disc in the picture, as a part of its width
GAIN = 0.95

rng = np.random.default_rng(4)
image = np.zeros((H, W, 3)) + np.array([4, 5, 12])
for _ in range(5200):
    v = np.arccos(rng.uniform(-1, 1)) / np.pi * H
    x, y = int(rng.integers(W)), min(H - 2, int(v))
    size = 2 if rng.random() < 0.12 else 1
    image[y:y + size, x:x + size] = rng.uniform(70, 255) * np.array([rng.uniform(.8, 1), .92, rng.uniform(.85, 1)])

lon, lat = np.meshgrid((np.arange(W) + .5) / W * 2 * np.pi - np.pi, np.pi / 2 - (np.arange(H) + .5) / H * np.pi)
d = np.stack([np.cos(lat) * np.sin(lon), np.sin(lat), np.cos(lat) * np.cos(lon)], -1)
middle = np.array([np.cos(TILT) * np.sin(TURN), np.sin(TILT), np.cos(TILT) * np.cos(TURN)])
right = np.array([np.cos(TURN), 0, -np.sin(TURN)])
up = np.array([-np.sin(TILT) * np.sin(TURN), np.cos(TILT), -np.sin(TILT) * np.cos(TURN)])
angle = np.arccos(np.clip(d @ middle, -1, 1))
r = angle / RADIUS                       # 1 at the edge of the planet
way = np.arctan2(d @ up, d @ right) + ROLL
picture = np.asarray(Image.open(os.path.join(HERE, "../../art/textures/sky/raw/planet.jpg")).convert("RGB")).astype(float)
size = picture.shape[0]
u = np.clip((.5 + DISC * r * np.cos(way)) * size - .5, 0, size - 1.001)
v = np.clip((.5 - DISC * r * np.sin(way)) * size - .5, 0, size - 1.001)
iu, iv = u.astype(int), v.astype(int)
fu, fv = (u - iu)[..., None], (v - iv)[..., None]
planet = (picture[iv, iu] * (1 - fu) + picture[iv, iu + 1] * fu) * (1 - fv) + (picture[iv + 1, iu] * (1 - fu) + picture[iv + 1, iu + 1] * fu) * fv
planet *= GAIN
solid = np.clip((1 - r) * 80, 0, 1)[..., None]                    # the planet covers the stars
haze = np.clip((1.13 - r) / .05, 0, 1)[..., None]                  # its thin air glows over them
image = image * (1 - solid) + planet * np.maximum(solid, haze)
Image.fromarray(image.clip(0, 255).astype("uint8")).save(os.path.join(HERE, "../assets/textures/sky/space.jpg"), quality=88)
