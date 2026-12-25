"""Texture tools for generated GLB models (character face and skin variants).

Usage (python3 -I):
  tools/textures/glb_texture.py extract <model.glb> <out.jpg|png>
      Writes the first embedded image of the model, unchanged.
  tools/textures/glb_texture.py uvcheck <reference.glb> <retextured.glb>
      Tells if the retextured model keeps the UV layout of the reference, so its texture fits
      the rigged reference model. The retextured model can have another scale (Meshy doubles it).
      Exits with code 1 when more than 0.5 % of the matched triangles move in UV space.

In Python: texel_positions(model, size) gives the 3D place of each texel of the UV layout (NaN outside
the islands). Use it to find a garment part in the texture by its place on the body.
"""
import json
import struct
import sys

import numpy as np

COMPONENTS = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}
WIDTHS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def read(path):
    data = open(path, "rb").read()
    n = struct.unpack("<I", data[12:16])[0]
    gltf = json.loads(data[20:20 + n])
    at = 20 + n
    length = struct.unpack("<I", data[at:at + 4])[0]
    return gltf, data[at + 8:at + 8 + length]


def accessor(gltf, binary, index):
    a = gltf["accessors"][index]
    view = gltf["bufferViews"][a["bufferView"]]
    k = WIDTHS[a["type"]]
    start = view.get("byteOffset", 0) + a.get("byteOffset", 0)
    return np.frombuffer(binary, COMPONENTS[a["componentType"]], a["count"] * k, start).reshape(a["count"], k)


def mesh(path):
    gltf, binary = read(path)
    if len(gltf["meshes"]) != 1 or len(gltf["meshes"][0]["primitives"]) != 1:
        sys.exit(f"{path}: expected one mesh with one primitive")
    prim = gltf["meshes"][0]["primitives"][0]
    pos = accessor(gltf, binary, prim["attributes"]["POSITION"]).astype(float)
    uv = accessor(gltf, binary, prim["attributes"]["TEXCOORD_0"]).astype(float)
    tris = accessor(gltf, binary, prim["indices"]).reshape(-1, 3)
    return pos, uv, tris


def extract(path, out):
    gltf, binary = read(path)
    images = gltf.get("images", [])
    if not images:
        sys.exit(f"{path}: no embedded image")
    view = gltf["bufferViews"][images[0]["bufferView"]]
    start = view.get("byteOffset", 0)
    with open(out, "wb") as f:
        f.write(binary[start:start + view["byteLength"]])
    print(f"{out}: {images[0].get('mimeType')}, {view['byteLength']} bytes")


def texel_positions(model, size):
    """The 3D place of each texel of the UV layout (NaN outside the islands)."""
    pos, uv, tris = mesh(model)
    places = np.full((size, size, 3), np.nan)
    for tri in tris:
        a, b, c = uv[tri] * size
        x0, x1 = int(max(0, np.floor(min(a[0], b[0], c[0])))), int(min(size - 1, np.ceil(max(a[0], b[0], c[0]))))
        y0, y1 = int(max(0, np.floor(min(a[1], b[1], c[1])))), int(min(size - 1, np.ceil(max(a[1], b[1], c[1]))))
        d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if x1 < x0 or y1 < y0 or abs(d) < 1e-12:
            continue
        gx, gy = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        l1 = ((b[1] - c[1]) * (gx - c[0]) + (c[0] - b[0]) * (gy - c[1])) / d
        l2 = ((c[1] - a[1]) * (gx - c[0]) + (a[0] - c[0]) * (gy - c[1])) / d
        l3 = 1 - l1 - l2
        inside = (l1 >= -0.01) & (l2 >= -0.01) & (l3 >= -0.01)
        p = l1[..., None] * pos[tri[0]] + l2[..., None] * pos[tri[1]] + l3[..., None] * pos[tri[2]]
        places[y0:y1 + 1, x0:x1 + 1][inside] = p[inside]
    return places


def uvcheck(ref_path, new_path):
    p1, u1, t1 = mesh(ref_path)
    p2, u2, t2 = mesh(new_path)
    # Scale the new model to the height of the reference.
    p2 = p2 * ((p1[:, 1].max() - p1[:, 1].min()) / (p2[:, 1].max() - p2[:, 1].min()))
    key = lambda p, t: [tuple(k) for k in np.round(p[t].mean(1) * 2000).astype(np.int64)]
    index = {k: i for i, k in enumerate(key(p2, t2))}
    moved, matched = 0, 0
    for i, k in enumerate(key(p1, t1)):
        j = index.get(k)
        if j is None:
            continue
        matched += 1
        a = sorted(zip(map(tuple, np.round(p1[t1[i]], 4)), map(tuple, u1[t1[i]])))
        b = sorted(zip(map(tuple, np.round(p2[t2[j]], 4)), map(tuple, u2[t2[j]])))
        if max(abs(x[1][0] - y[1][0]) + abs(x[1][1] - y[1][1]) for x, y in zip(a, b)) > 1 / 2048:
            moved += 1
    share = moved / max(matched, 1)
    print(f"triangles {len(t1)} / {len(t2)}, matched {matched}, moved in UV space {moved} ({share:.2%})")
    if matched < 0.3 * len(t1) or share > 0.005:
        print("FAIL: the UV layout differs. The texture does not fit the reference model.")
        sys.exit(1)
    print("PASS: same UV layout")


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "extract":
        extract(sys.argv[2], sys.argv[3])
    elif len(sys.argv) == 4 and sys.argv[1] == "uvcheck":
        uvcheck(sys.argv[2], sys.argv[3])
    else:
        sys.exit(__doc__)
