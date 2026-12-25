"""Make simple effect textures without an image model.

Needs Pillow (tested with 12.1.1) and numpy (tested with 2.4.6).

Usage:
  python3 -I tools/textures/fx.py lightshaft <out> <width> <height> [seed]
      A light-shaft card for additive blending: grey values on black
      (black adds nothing). Soft left and right edges, a few soft streaks,
      bright at the top (the opening) and fading out toward the bottom.
      Put it on a quad or an open cone, unlit, additive, depth write off.
"""
import sys

import numpy as np
from PIL import Image


def lightshaft(out, width, height, seed=1):
    rng = np.random.default_rng(seed)
    x = (np.arange(width) + 0.5) / width
    y = (np.arange(height) + 0.5) / height  # 0 = top
    across = np.sin(np.pi * x) ** 2
    streaks = np.zeros(width)
    for _ in range(6):
        c, w, a = rng.uniform(0.15, 0.85), rng.uniform(0.02, 0.08), rng.uniform(0.2, 0.5)
        streaks += a * np.exp(-((x - c) / w) ** 2)
    across = across * (0.6 + streaks)
    down = np.clip(y / 0.06, 0, 1) * (1 - y) ** 1.6
    img = np.outer(down, across)
    img = img / img.max()
    rgb = np.stack([img * 1.0, img * 0.95, img * 0.82], axis=2)  # slightly warm
    Image.fromarray((rgb * 255).clip(0, 255).astype(np.uint8), "RGB").save(out)


def main(argv):
    if len(argv) >= 5 and argv[1] == "lightshaft":
        lightshaft(argv[2], int(argv[3]), int(argv[4]), int(argv[5]) if len(argv) > 5 else 1)
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
