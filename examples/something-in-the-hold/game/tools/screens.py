#!/usr/bin/env python3
"""Draw the screens of the bridge and the white paint of the escape pod. python3 -I game/tools/screens.py

art/textures/ship/screens.png: four pictures. Below: the star chart of the round table, the radar. Above: text, curves.
art/textures/ship/paint_white.png: the cream paint without its color.
"""
import math
import os
import random

from PIL import Image, ImageDraw, ImageFilter

FOLDER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../art/textures/ship")
rng, N = random.Random(5), 256
MINT, AMBER, DARK = (120, 235, 190), (255, 176, 84), (7, 20, 20)


def dim(color, share):
    return tuple(int(c * share + d * (1 - share)) for c, d in zip(color, DARK))


def ring(draw, x, y, r, color, width=2):
    draw.ellipse((x - r, y - r, x + r, y + r), outline=color, width=width)


def chart():
    image = Image.new("RGB", (N, N), DARK)
    draw = ImageDraw.Draw(image)
    for k in range(12):
        a = k * math.tau / 12
        draw.line((128 + 20 * math.cos(a), 128 + 20 * math.sin(a), 128 + 124 * math.cos(a), 128 + 124 * math.sin(a)), dim(MINT, .3), 1)
    for r in (34, 62, 92, 120):
        ring(draw, 128, 128, r, dim(MINT, .55))
    ring(draw, 100, 146, 30, MINT, 3)                        # the planet, and its three storms
    for x, y in ((91, 137), (106, 142), (96, 156)):
        ring(draw, x, y, 5, AMBER)
    draw.line([(222, 60), (190, 78), (160, 104), (134, 128)], AMBER, 3)     # the way of the ship
    draw.polygon([(134, 118), (142, 134), (126, 134)], AMBER)
    for _ in range(46):
        x, y = rng.randrange(12, 244), rng.randrange(12, 244)
        draw.rectangle((x, y, x + 1, y + 1), dim(MINT, rng.uniform(.5, 1)))
    return image


def radar():
    image = Image.new("RGB", (N, N), DARK)
    draw = ImageDraw.Draw(image)
    draw.pieslice((12, 12, 244, 244), 280, 325, dim(MINT, .35))
    for r in (40, 78, 116):
        ring(draw, 128, 128, r, dim(MINT, .75), 3)
    draw.line((12, 128, 244, 128), dim(MINT, .6), 2)
    draw.line((128, 12, 128, 244), dim(MINT, .6), 2)
    for x, y in ((150, 92), (170, 104), (156, 116)):         # three dots, near each other
        draw.ellipse((x - 5, y - 5, x + 5, y + 5), fill=AMBER)
    return image


def text():
    image = Image.new("RGB", (N, N), DARK)
    draw = ImageDraw.Draw(image)
    for row in range(13):
        x, color = 16, AMBER if row in (0, 7) else MINT
        while x < 200 and rng.random() < .93:
            w = rng.choice((10, 18, 28, 40))
            draw.rectangle((x, 16 + row * 18, x + w, 24 + row * 18), dim(color, rng.uniform(.6, 1)))
            x += w + 10
    return image


def curves():
    image = Image.new("RGB", (N, N), DARK)
    draw = ImageDraw.Draw(image)
    for k in range(1, 8):
        draw.line((0, k * 32, N, k * 32), dim(MINT, .25))
        draw.line((k * 32, 0, k * 32, N), dim(MINT, .25))
    for color, y, high, fast in ((MINT, 84, 40, .05), (AMBER, 170, 30, .09)):
        draw.line([(x, y + high * math.sin(x * fast) * math.sin(x * .017 + 1)) for x in range(0, N, 3)], color, 4)
    return image


sheet = Image.new("RGB", (2 * N, 2 * N))
for picture, place in ((text(), (0, 0)), (curves(), (N, 0)), (chart(), (0, N)), (radar(), (N, N))):
    glow = picture.filter(ImageFilter.GaussianBlur(5))
    picture = Image.eval(Image.merge("RGB", [Image.blend(a, b, .35) for a, b in zip(picture.split(), glow.split())]), lambda v: min(255, int(v * 1.3)))
    sheet.paste(picture, place)
sheet.save(os.path.join(FOLDER, "screens.png"))

paint = Image.open(os.path.join(FOLDER, "paint_cream.png")).convert("RGB")
grey = paint.convert("L")
low, high = grey.getextrema()
middle = sum(k * n for k, n in enumerate(grey.histogram())) / (grey.width * grey.height)
grey = grey.point(lambda v: max(0, min(255, int(212 + (v - middle) * 1.05))))
Image.merge("RGB", (grey, grey.point(lambda v: int(v * .985)), grey.point(lambda v: int(v * .94)))).save(os.path.join(FOLDER, "paint_white.png"))
