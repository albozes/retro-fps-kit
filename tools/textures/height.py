"""Make a height map (height over a flat floor) from a depth map of a top-down scene.

Needs Pillow (tested with 12.1.1) and numpy (tested with 2.4.6).

Usage:
  python3 -I tools/textures/height.py fromdepth <depth> <out> [width] [height]
      The depth map has near = bright. A camera that looks down at an angle
      makes the floor itself a slow gradient. The tool fits a plane to the
      floor (the lower half of the depth values, so objects do not pull the
      plane up), subtracts it, and keeps only what stands above the floor.
      The result is 0 on the floor and 1 at the highest object, as an 8-bit
      grey PNG at <width> x <height> (default 1024 x 576).

Use: the menu desk light (`packages/client/src/ui/deskLight.ts`) reads it for
the shading of objects and for the drop shadows of the swinging lamp.
"""
import sys

import numpy as np
from PIL import Image


def fromdepth(source: str, out: str, width: int = 1024, height: int = 576) -> None:
    depth = np.asarray(Image.open(source).convert("L").resize((width, height), Image.Resampling.LANCZOS), dtype=np.float64)
    ys, xs = np.mgrid[0:height, 0:width]
    floor = depth <= np.percentile(depth, 50)
    # Two passes: the second fit ignores pixels that lie clearly above the first plane.
    for _ in range(2):
        a = np.column_stack([xs[floor], ys[floor], np.ones(floor.sum())])
        coeffs, *_ = np.linalg.lstsq(a, depth[floor], rcond=None)
        plane = coeffs[0] * xs + coeffs[1] * ys + coeffs[2]
        above = depth - plane
        floor = above <= np.percentile(above, 50)
    above = depth - plane
    # The floor has paper creases and noise: everything below the 75th percentile is floor.
    zero = np.percentile(above, 75)
    lifted = np.clip(above - zero, 0, None)
    top = np.percentile(lifted, 99.9)
    if top <= 0:
        raise SystemExit("The depth map has nothing above the floor.")
    result = np.clip(lifted / top, 0, 1)
    Image.fromarray(np.round(result * 255).astype(np.uint8), "L").save(out)
    print(f"{out}: {width} x {height}, plane dx {coeffs[0]:.4f} dy {coeffs[1]:.4f} per px, "
          f"floor cut {zero:.1f}, top {top:.1f}, above floor {100 * (result > 0.02).mean():.1f} %")


if __name__ == "__main__":
    if len(sys.argv) < 4 or sys.argv[1] != "fromdepth":
        raise SystemExit(__doc__)
    fromdepth(sys.argv[2], sys.argv[3], *[int(v) for v in sys.argv[4:6]])
