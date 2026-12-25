"""Make tangent-space normal maps for hand-painted textures.

Needs Pillow (tested with 12.1.1) and numpy (tested with 2.4.6).

Usage:
  python3 -I tools/textures/normal.py fromcolor <image> <out> [strength] [width] [height]
      Height comes from the brightness of the painted texture: joints and
      mortar are dark (low), block faces are light (high). Two scales are
      mixed: fine (1.5 px) for chips and cracks, wide (6 px) for the bevels
      of whole blocks. Gradients wrap around the edges, so the normal map
      tiles exactly like its texture. Default strength 3. With width (and
      height), the result is scaled down and normalized again.

  python3 -I tools/textures/normal.py fromdepth <depth> <out> [strength] [size] [cut] [base_px]
      For relief statues. Keeps only the fine detail of the depth map (the
      depth minus a wide blur of <base_px>, default 24 px at the source size):
      the low-poly mesh already has the large shape. Pixels at or below
      <cut> (the background, default 60) stay flat. Default strength 6.

Format: OpenGL / glTF convention (green = +V, up in the image). Save the
file as PNG and load it as non-color data.
"""
import sys

import numpy as np
from PIL import Image


def _blur_wrap(a, radius):
    """Gaussian blur that wraps around the edges (keeps tiling).
    Done in the frequency domain: a circular convolution wraps by itself."""
    h, w = a.shape
    fy = np.fft.fftfreq(h)[:, None]
    fx = np.fft.fftfreq(w)[None, :]
    g = np.exp(-2.0 * (np.pi * radius) ** 2 * (fx ** 2 + fy ** 2))
    return np.real(np.fft.ifft2(np.fft.fft2(a) * g))


def height_from_color(img):
    rgb = np.asarray(img.convert("RGB"), dtype=np.float32) / 255.0
    lum = rgb @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    fine = _blur_wrap(lum, 1.5)
    wide = _blur_wrap(lum, 6.0)
    # Remove the large-scale brightness: a darker block is not a deeper block
    base = _blur_wrap(lum, 40.0)
    return 0.5 * (fine - base) + 0.5 * (wide - base)


def normals(height, strength):
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5
    drow = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5
    scale = strength * height.shape[1] / 64.0  # same look at each resolution
    n = np.dstack([-dx * scale, drow * scale, np.ones_like(height)])
    return n / np.linalg.norm(n, axis=2, keepdims=True)


def encode(n):
    return Image.fromarray(((n * 0.5 + 0.5) * 255).round().clip(0, 255).astype(np.uint8), "RGB")


def resize_normals(img, w, h):
    small = np.asarray(img.resize((w, h), Image.LANCZOS), dtype=np.float32) / 127.5 - 1.0
    small /= np.maximum(np.linalg.norm(small, axis=2, keepdims=True), 1e-6)
    return encode(small)


def fromcolor(path, out, strength=3.0, width=None, height=None):
    img = Image.open(path)
    result = encode(normals(height_from_color(img), strength))
    if width:
        result = resize_normals(result, width, height or width)
    result.save(out, optimize=True)


def fromdepth(path, out, strength=6.0, size=512, cut=60, base_px=24):
    d = np.asarray(Image.open(path).convert("L"), dtype=np.float32)
    inside = d > cut
    h = d / 255.0
    fill = np.where(inside, h, h[inside].mean())   # no step at the outline
    detail = fill - _blur_wrap(fill, base_px)
    detail = np.where(inside, detail, 0.0)
    n = encode(normals(detail, strength))
    resize_normals(n, size, size).save(out, optimize=True)


def main(argv):
    if len(argv) >= 4 and argv[1] == "fromcolor":
        strength = float(argv[4]) if len(argv) > 4 else 3.0
        width = int(argv[5]) if len(argv) > 5 else None
        height = int(argv[6]) if len(argv) > 6 else None
        fromcolor(argv[2], argv[3], strength, width, height)
        print(argv[3])
        return 0
    if len(argv) >= 4 and argv[1] == "fromdepth":
        a = [float(x) for x in argv[4:]]
        fromdepth(argv[2], argv[3], *(a[:1] or [6.0]), *([int(a[1])] if len(a) > 1 else [512]),
                  *(a[2:3] or [60]), *(a[3:4] or [24]))
        print(argv[3])
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
