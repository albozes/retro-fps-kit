"""The shape of an object from one picture, made on this Mac. No credits, no upload.

Model: Depth Anything 3 Mono Large (Apache-2.0), in art/vendor/depth-anything-3/ (gitignored, see art/vendor/README.md).

    cd <repo>
    art/vendor/depth-anything-3/venv/bin/python tools/textures/depth_local.py <image.png> <out_shape.png> [--res 1022]

With --depth <map.png> the tool needs only numpy, scipy and Pillow, and it uses that depth map in place of the model.

The picture shows the object on plain grey (#808080). The result is an 8-bit RGB picture, 512 px:
    red    the place of the front surface: 0 far, 255 near (the depth model)
    green  half the thickness of this part, as if it were round: 255 is a quarter of the picture width
    blue   255 on the object. 0 on the background, on the painted outline and on the line between a near and a far part
"""
import argparse
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "art", "vendor", "depth-anything-3"))

import numpy as np
from PIL import Image
from scipy import ndimage as nd


def model_depth(image, res):
    """1 / distance from the local model. Its packages are only in its own environment."""
    sys.path.insert(0, os.path.join(ROOT, "src", "src"))
    import torch
    from safetensors.torch import load_file
    from depth_anything_3.cfg import create_object, load_config
    net = create_object(load_config(os.path.join(ROOT, "src", "src", "depth_anything_3", "configs", "da3mono-large.yaml")))
    weights = {k.removeprefix("model."): v for k, v in load_file(os.path.join(ROOT, "model.safetensors")).items()}
    missing, extra = net.load_state_dict(weights, strict=False)
    if missing:
        raise SystemExit(f"The weights do not fit the model: {missing[:5]} ({len(missing)})")
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    net = net.to(device).eval()
    side = res // 14 * 14
    x = np.asarray(image.convert("RGB").resize((side, side), Image.LANCZOS), dtype=np.float32) / 255
    x = (x - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]
    x = torch.tensor(x, dtype=torch.float32).permute(2, 0, 1)[None, None].to(device)
    with torch.inference_mode():
        out = net(x)
    return 1 / np.maximum(out["depth"].float().squeeze().cpu().numpy(), 1e-6)


def object_mask(rgb, edge, fill):
    """The object: all pixels that differ from the grey background at the border. edge: the pixels of the painted outline that go away.
    fill: close all holes and narrow gaps, for an object with parts as grey as the background (a silver fish)."""
    border = np.concatenate([rgb[:8].reshape(-1, 3), rgb[-8:].reshape(-1, 3), rgb[:, :8].reshape(-1, 3), rgb[:, -8:].reshape(-1, 3)])
    away = np.abs(rgb - np.median(border, 0)).max(2) > (7 if fill else 14)
    away = nd.binary_closing(away, iterations=10 if fill else 2)
    if fill:
        away = nd.binary_opening(nd.binary_fill_holes(away), iterations=1)
    holes = nd.label(~away)[0]
    sizes = np.bincount(holes.ravel())
    away |= np.isin(holes, [k for k in range(1, len(sizes)) if sizes[k] < 400])
    parts = nd.label(away)[0]
    sizes = np.bincount(parts.ravel())
    sizes[0] = 0
    return nd.binary_erosion(parts == sizes.argmax(), iterations=edge)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("image")
    p.add_argument("out")
    p.add_argument("--depth", help="a depth map that exists already (near is bright). The local model does not run then")
    p.add_argument("--res", type=int, default=1022)
    p.add_argument("--edge", type=int, default=3, help="pixels of the painted outline that go away")
    p.add_argument("--step", type=float, default=.03, help="the depth step that cuts two parts")
    p.add_argument("--step-rows", type=float, default=1, help="cut parts only in the upper share of the picture (antlers in front of ears)")
    p.add_argument("--fill", action="store_true", help="close all holes: for an object with parts as grey as the background")
    a = p.parse_args()
    image = Image.open(a.image)
    n = image.size[0]
    rgb = np.asarray(image.convert("RGB"), dtype=np.float32)
    mask = object_mask(rgb, a.edge, a.fill)
    near = np.asarray(Image.open(a.depth).convert("L"), dtype=np.float32) if a.depth else model_depth(image, a.res)
    near = np.asarray(Image.fromarray(near).resize((n, n), Image.BICUBIC))
    # The depth at the outline mixes with the background. Take it from the inside.
    inside = nd.binary_erosion(mask, iterations=4)
    inside = inside if inside.sum() > mask.sum() * .4 else mask
    index = nd.distance_transform_edt(~inside, return_distances=False, return_indices=True)
    near = near[tuple(index)]
    lo, hi = np.percentile(near[mask], [1, 99.5])
    near = np.clip((near - lo) / (hi - lo), 0, 1)
    # A step in the depth cuts a near part (a front leg) from a far part (the belly behind it).
    step = nd.gaussian_gradient_magnitude(near, n / 700) > a.step * 700 / n
    step[int(n * a.step_rows):] = False
    parts = mask & ~step
    small, near, parts = 512, nd.gaussian_filter(near, n / 700), Image.fromarray(parts)
    near = np.asarray(Image.fromarray(near.astype(np.float32)).resize((small, small), Image.BOX))
    parts = np.asarray(parts.resize((small, small), Image.BOX))
    parts = nd.binary_opening(parts, iterations=1) | (parts & nd.binary_dilation(nd.binary_opening(parts, iterations=1), iterations=2))
    dist = nd.distance_transform_edt(parts)
    # The radius of the part at each pixel: the largest circle inside the part that covers the pixel
    radius = dist.copy()
    yy, xx = np.mgrid[-110:111, -110:111]
    away = np.hypot(yy, xx)
    peaks = np.argwhere((dist >= nd.maximum_filter(dist, 3) - .01) & (dist > 1))
    for y, x in peaks:
        r = dist[y, x]
        k = min(int(r), 110)
        y0, x0 = y - k, x - k
        sy, sx = slice(max(0, y0), y + k + 1), slice(max(0, x0), x + k + 1)
        ball = away[110 - k:111 + k, 110 - k:111 + k][max(0, -y0):, max(0, -x0):]
        area = radius[sy, sx]
        ball = ball[:area.shape[0], :area.shape[1]]
        area[ball < r] = np.maximum(area[ball < r], r)
    radius = np.where(parts, nd.gaussian_filter(radius, 4) / np.maximum(nd.gaussian_filter(parts.astype(float), 4), .05), 0)
    radius = np.maximum(radius, dist)
    half = np.sqrt(np.maximum(0, radius ** 2 - (radius - dist) ** 2)) / small
    rgb = np.dstack([near * 255, np.clip(half * 4, 0, 1) * 255, parts * 255])
    Image.fromarray(np.clip(rgb + .5, 0, 255).astype(np.uint8)).save(a.out)
    print(f"{a.out}: object {mask.mean():.2f} of the picture, {nd.label(parts)[1]} parts, thickest {2 * half.max():.2f} of the width")


if __name__ == "__main__":
    main()
