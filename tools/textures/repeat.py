"""Measures how strongly a rendered ground repeats at the tile period of its texture.

Needs Pillow and numpy.

Usage:
  python3 -I tools/textures/repeat.py measure <image> <period_px> [--crop x,y,w,h]
      Prints the repeat measure of the image (or of the crop) as JSON.
  python3 -I tools/textures/repeat.py compare <before> <after> <period_px> <out.png> [--crop x,y,w,h] [--labels A,B]
      Measures both images and writes them side by side, with the numbers on each.

Method:
  1. Grey values (luma). A high-pass removes the parts larger than the period (a Gaussian blur of
     sigma = period / 2 is subtracted), so light gradients and macro color do not count as repeat.
  2. Normalized autocorrelation through the FFT (1.0 at lag 0).
  3. `repeat`: the mean of the highest value within 3 px of the lags (period, 0) and (0, period).
     A texture tiled without change gives a value near 1. Random detail gives a value near 0.
  4. `control`: the same at the lags of 0.5 and 1.5 periods. A value of `repeat` well above
     `control` shows a visible tile pattern.
The top-down ortho render of `terrain_import.render_ground()` has a known scale, so the period is
the tile size in m x pixels per m.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont


def luma(path, crop=None):
    im = Image.open(path).convert("RGB")
    if crop:
        x, y, w, h = crop
        im = im.crop((x, y, x + w, y + h))
    a = np.asarray(im, np.float64) / 255.0
    return a @ np.array([0.2126, 0.7152, 0.0722]), im


def gauss_blur(a, sigma):
    """Gaussian blur through the FFT (wraps at the edges, enough for a high-pass)."""
    h, w = a.shape
    fy = np.fft.fftfreq(h)[:, None]
    fx = np.fft.fftfreq(w)[None, :]
    g = np.exp(-2.0 * (np.pi * sigma) ** 2 * (fx ** 2 + fy ** 2))
    return np.real(np.fft.ifft2(np.fft.fft2(a) * g))


def autocorr(a):
    a = a - a.mean()
    # Zero padding: no wrap-around between the opposite edges of a crop.
    h, w = a.shape
    p = np.zeros((2 * h, 2 * w))
    p[:h, :w] = a
    f = np.fft.fft2(p)
    ac = np.real(np.fft.ifft2(f * np.conj(f)))
    ones = np.zeros_like(p)
    ones[:h, :w] = 1.0
    fo = np.fft.fft2(ones)
    overlap = np.maximum(np.real(np.fft.ifft2(fo * np.conj(fo))), 1.0)
    ac = ac / overlap                     # mean product for each lag, not the sum
    return ac / max(ac[0, 0], 1e-12)


def peak(ac, dx, dy, r=3):
    best = -1.0
    for oy in range(-r, r + 1):
        for ox in range(-r, r + 1):
            best = max(best, ac[(dy + oy) % ac.shape[0], (dx + ox) % ac.shape[1]])
    return float(best)


def measure(path, period, crop=None):
    a, _ = luma(path, crop)
    a = a - gauss_blur(a, period / 2.0)
    ac = autocorr(a)
    p = int(round(period))
    rep = (peak(ac, p, 0) + peak(ac, 0, p)) / 2
    ctl = [peak(ac, int(round(period * k)), 0) for k in (0.5, 1.5)] + [peak(ac, 0, int(round(period * k))) for k in (0.5, 1.5)]
    return {"image": str(path), "period_px": period, "repeat": round(rep, 3), "control": round(float(np.mean(ctl)), 3),
            "size": list(a.shape[::-1])}


def compare(before, after, period, out, crop=None, labels=("before", "after")):
    rb, ra = measure(before, period, crop), measure(after, period, crop)
    ims = [luma(p, crop)[1] for p in (before, after)]
    w, h = ims[0].size
    sheet = Image.new("RGB", (w * 2 + 8, h + 56), (20, 20, 20))
    draw = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.load_default(size=18)
    except TypeError:
        font = ImageFont.load_default()
    for i, (im, r, lab) in enumerate(zip(ims, (rb, ra), labels)):
        x = i * (w + 8)
        sheet.paste(im, (x, 0))
        draw.text((x + 8, h + 6), f"{lab}: repeat {r['repeat']:.3f}  control {r['control']:.3f}", fill=(240, 240, 240), font=font)
        draw.text((x + 8, h + 30), f"lag {period:g} px = one tile", fill=(170, 170, 170), font=font)
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out)
    return {"before": rb, "after": ra, "out": str(out)}


def parse_crop(args):
    if "--crop" in args:
        return tuple(int(v) for v in args[args.index("--crop") + 1].split(","))
    return None


def main(argv):
    if len(argv) < 2 or argv[1] not in ("measure", "compare"):
        print(__doc__)
        return 2
    crop = parse_crop(argv)
    if argv[1] == "measure":
        print(json.dumps(measure(argv[2], float(argv[3]), crop)))
    else:
        labels = tuple(argv[argv.index("--labels") + 1].split(",")) if "--labels" in argv else ("before", "after")
        print(json.dumps(compare(argv[2], argv[3], float(argv[4]), argv[5], crop, labels)))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
