"""One review sheet for each grip option: the game view and the close-ups.

Run: python3 tools/grip/sheet.py <weapon>
Reads review/grip/out/<weapon>-options.json and review/grip-options/<weapon>-<option>-<view>.png.
Writes review/grip-options/<weapon>-<option>-sheet.png.

Third person: python3 tools/grip/sheet.py <weapon> --tp [--current] [--close]
Reads review/grip/out/<weapon>-tp-options.json and the shots of tools/grip/tp_shots.ts.
Writes review/grip-options/<weapon>-tp-<option>-sheet.png.
"""
import json
import os
import runpy
import sys

from PIL import Image, ImageDraw

ENGINE, PROJECT, GAME = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "project.py"))["PLACES"]
VIEWS = ["game", "right-from-left", "right-from-right", "right-from-below", "left-from-front", "left-from-left", "left-from-below"]
W, H = 560, 315


TP_VIEWS = ["front", "right", "left", "back", "aim-up", "aim-down"]
TP_CLOSE_VIEWS = ["close-front", "close-right", "close-left", "close-top", "close-under", "close-back"]


def third_person(weapon):
    folder = os.path.join(PROJECT, "review", "grip-options")
    path = os.path.join(PROJECT, "review", "grip", "out", f"{weapon}-tp-options.json")
    options = json.load(open(path)) if os.path.exists(path) else []
    names = (["current"] if "--current" in sys.argv else []) + [o["name"] for o in options]
    close = "--close" in sys.argv
    views = TP_CLOSE_VIEWS if close else TP_VIEWS
    w, h = 480, 400
    for name in names:
        sheet = Image.new("RGB", (w * 3, h * 2 + 30), "white")
        draw = ImageDraw.Draw(sheet)
        metrics = next((o["metrics"] for o in options if o["name"] == name), {})
        line = f"{weapon}, third person, '{name}'"
        if metrics:
            line += f": wrist excess r {metrics.get('rightWrist@0')} l {metrics.get('leftWrist@0')} deg, body cut {metrics.get('bodyCut')} mm"
        draw.text((8, 8), line, fill=(0, 0, 0))
        for i, view in enumerate(views):
            shot = os.path.join(folder, f"{weapon}-tp-{name}-{view}.png")
            if not os.path.exists(shot):
                continue
            # The character stands in the middle of the 960 x 540 shot. A close view keeps more of the frame.
            image = Image.open(shot).convert("RGB")
            image = image.crop((160, 0, 800, 534)).resize((w, h)) if close else image.crop((240, 70, 720, 470))
            x, y = (i % 3) * w, 30 + (i // 3) * h
            sheet.paste(image, (x, y))
            draw.rectangle([x, y, x + 90, y + 16], fill=(255, 255, 255))
            draw.text((x + 4, y + 2), view, fill=(0, 0, 0))
        out = os.path.join(folder, f"{weapon}-tp-{name}-{'close-' if close else ''}sheet.png")
        sheet.save(out)
        print(out)


def main():
    weapon = sys.argv[1]
    if "--tp" in sys.argv:
        third_person(weapon)
        return
    options = json.load(open(os.path.join(PROJECT, "review", "grip", "out", f"{weapon}-options.json")))
    folder = os.path.join(PROJECT, "review", "grip-options")
    for option in options:
        sheet = Image.new("RGB", (W * 4, H * 2 + 30), "white")
        draw = ImageDraw.Draw(sheet)
        m = option["metrics"]
        draw.text((8, 8), f"{weapon} option '{option['name']}': index to trigger {m.get('r.trigger')} mm, hand web to grip top {m.get('r.web')} mm", fill=(0, 0, 0))
        for i, view in enumerate(VIEWS):
            path = os.path.join(folder, f"{weapon}-{option['name']}-{view}.png")
            if not os.path.exists(path):
                continue
            image = Image.open(path).convert("RGB")
            if view == "game":
                image = image.crop((480, 270, 1280, 720))
            else:
                image = image.crop((240, 135, 1040, 585))
            image = image.resize((W, H))
            x, y = (i % 4) * W, 30 + (i // 4) * H
            sheet.paste(image, (x, y))
            draw.rectangle([x, y, x + 150, y + 16], fill=(255, 255, 255))
            draw.text((x + 4, y + 2), view, fill=(0, 0, 0))
        out = os.path.join(folder, f"{weapon}-{option['name']}-sheet.png")
        sheet.save(out)
        print(out)


if __name__ == "__main__":
    main()
