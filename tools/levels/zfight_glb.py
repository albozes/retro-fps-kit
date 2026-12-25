"""Find faces that flicker (z-fighting) in the game files of a stage.

Two drawn faces flicker when they face the same way, lie (nearly) in one plane and overlap. The game camera has a
near plane of 0.05 m and a 24-bit depth buffer: two planes 1 cm apart flicker from about 90 m.

Use: python3 -I tools/levels/zfight_glb.py [<file.glb> ...] [--instances <stage>_instances.json] [--kinds house,church]
     [--gap 0.01] [--smallest 0.002] [--box x0,z0,x1,z1]
A plain file gives its meshes at their node places. --instances places the nodes of each group at each row (kinds: only
these group kinds).
Prints each pair: the two meshes, the middle of the overlap (game coordinates), the normal, the gap and the area.
Coordinates: glTF y up, the game uses the same axes (x east, y up, z south).
"""
import argparse
import json
import math
import struct
import sys
from collections import defaultdict

COMPONENTS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
FORMATS = {5120: "b", 5121: "B", 5122: "h", 5123: "H", 5125: "I", 5126: "f"}
CELL = 2.0  # m: the grid cell of the pair search


def read_glb(path):
    data = open(path, "rb").read()
    length = struct.unpack("<I", data[12:16])[0]
    doc = json.loads(data[20:20 + length])
    at = 20 + length
    blob_length = struct.unpack("<I", data[at:at + 4])[0]
    blob = data[at + 8:at + 8 + blob_length]
    return doc, blob


def accessor(doc, blob, index):
    acc = doc["accessors"][index]
    view = doc["bufferViews"][acc["bufferView"]]
    size = COMPONENTS[acc["type"]]
    fmt = FORMATS[acc["componentType"]]
    item = struct.calcsize(fmt)
    stride = view.get("byteStride", item * size)
    start = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    out = []
    for i in range(acc["count"]):
        base = start + i * stride
        values = struct.unpack_from("<" + fmt * size, blob, base)
        out.append(values if size > 1 else values[0])
    return out


def mat_mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]


def node_matrix(node):
    if "matrix" in node:
        m = node["matrix"]
        return [[m[c * 4 + r] for c in range(4)] for r in range(4)]
    tx, ty, tz = node.get("translation", (0, 0, 0))
    qx, qy, qz, qw = node.get("rotation", (0, 0, 0, 1))
    sx, sy, sz = node.get("scale", (1, 1, 1))
    r = [
        [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw)],
        [2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw)],
        [2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy)],
    ]
    return [[r[0][0] * sx, r[0][1] * sy, r[0][2] * sz, tx], [r[1][0] * sx, r[1][1] * sy, r[1][2] * sz, ty],
            [r[2][0] * sx, r[2][1] * sy, r[2][2] * sz, tz], [0, 0, 0, 1]]


def triangles(path, only=None):
    """(mesh name, material name, (p0, p1, p2)) of each drawn triangle, in world space. only: node names to keep."""
    doc, blob = read_glb(path)
    materials = [m.get("name", str(i)) for i, m in enumerate(doc.get("materials", []))]
    out = []
    ident = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]

    def walk(index, parent):
        node = doc["nodes"][index]
        world = mat_mul(parent, node_matrix(node))
        if "mesh" in node and (only is None or node.get("name") in only):
            mesh = doc["meshes"][node["mesh"]]
            for prim in mesh["primitives"]:
                if prim.get("mode", 4) != 4:
                    continue
                pos = accessor(doc, blob, prim["attributes"]["POSITION"])
                pos = [tuple(world[r][0] * p[0] + world[r][1] * p[1] + world[r][2] * p[2] + world[r][3] for r in range(3)) for p in pos]
                idx = accessor(doc, blob, prim["indices"]) if "indices" in prim else list(range(len(pos)))
                material = materials[prim["material"]] if "material" in prim else "-"
                name = mesh.get("name") or node.get("name", "?")
                for i in range(0, len(idx) - 2, 3):
                    out.append((name, material, (pos[idx[i]], pos[idx[i + 1]], pos[idx[i + 2]])))
        for child in node.get("children", []):
            walk(child, world)

    scene = doc["scenes"][doc.get("scene", 0)]
    for root in scene["nodes"]:
        walk(root, ident)
    return out


def instance_triangles(path, kinds=None):
    """The triangles of each instance group of a stage instances file (rows: x, y, z, qx, qy, qz, qw, sx, sy, sz)."""
    import os
    doc = json.load(open(path))
    base = os.path.dirname(path)
    stride = doc["stride"]
    cache = {}
    out = []
    for group in doc["groups"]:
        if kinds and group["kind"] not in kinds:
            continue
        key = (group["file"], group["node"])
        if key not in cache:
            cache[key] = triangles(os.path.join(base, group["file"]), {group["node"]})
        rows = group["rows"]
        for r in range(0, len(rows), stride):
            x, y, z, qx, qy, qz, qw, sx, sy, sz = rows[r:r + 10]
            m = node_matrix({"translation": (x, y, z), "rotation": (qx, qy, qz, qw), "scale": (sx, sy, sz)})
            for name, material, pts in cache[key]:
                out.append((f"{group['asset']}#{r // stride}", material,
                            tuple(tuple(m[k][0] * p[0] + m[k][1] * p[1] + m[k][2] * p[2] + m[k][3] for k in range(3)) for p in pts)))
    return out


def sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def clip(shape, by):
    """The common part of two convex polygons (both counterclockwise)."""
    out = list(shape)
    for i in range(len(by)):
        if not out:
            break
        ax, ay = by[i]
        bx, by2 = by[(i + 1) % len(by)]

        def side(p):
            return (bx - ax) * (p[1] - ay) - (by2 - ay) * (p[0] - ax)

        nxt = []
        for k, p in enumerate(out):
            q = out[k - 1]
            now, last = side(p), side(q)
            if (now >= 0) != (last >= 0):
                t = last / (last - now)
                nxt.append((q[0] + (p[0] - q[0]) * t, q[1] + (p[1] - q[1]) * t))
            if now >= 0:
                nxt.append(p)
        out = nxt
    return out


def area(shape):
    return sum(shape[i][0] * shape[(i + 1) % len(shape)][1] - shape[(i + 1) % len(shape)][0] * shape[i][1] for i in range(len(shape))) / 2


def find(faces, gap, smallest, parallel=0.9995):
    """faces: (mesh, material, points). Returns the pairs that flicker, largest first."""
    prepared = []
    grid = defaultdict(list)
    for mesh, material, pts in faces:
        n = cross(sub(pts[1], pts[0]), sub(pts[2], pts[0]))
        length = math.sqrt(dot(n, n))
        if length < 1e-9:
            continue
        n = (n[0] / length, n[1] / length, n[2] / length)
        i = len(prepared)
        prepared.append((mesh, material, pts, n, dot(n, pts[0])))
        lo = [min(p[k] for p in pts) for k in range(3)]
        hi = [max(p[k] for p in pts) for k in range(3)]
        for gx in range(math.floor(lo[0] / CELL), math.floor(hi[0] / CELL) + 1):
            for gz in range(math.floor(lo[2] / CELL), math.floor(hi[2] / CELL) + 1):
                grid[(gx, gz)].append(i)
    seen = set()
    found = []
    for cell in grid.values():
        for ai in range(len(cell)):
            a = prepared[cell[ai]]
            for bi in range(ai + 1, len(cell)):
                pair = (cell[ai], cell[bi])
                if pair in seen:
                    continue
                b = prepared[cell[bi]]
                if dot(a[3], b[3]) < parallel:
                    continue
                dist = [dot(a[3], p) - a[4] for p in b[2]]
                if max(abs(d) for d in dist) > gap:
                    continue
                seen.add(pair)
                n = a[3]
                u = (0.0, 0.0, 1.0) if abs(n[1]) > 0.9 else cross((0.0, 1.0, 0.0), n)
                ul = math.sqrt(dot(u, u))
                right = cross(u, n) if abs(n[1]) > 0.9 else (u[0] / ul, u[1] / ul, u[2] / ul)
                rl = math.sqrt(dot(right, right))
                right = (right[0] / rl, right[1] / rl, right[2] / rl)
                up = cross(n, right)

                def flat(points):
                    shape = [(dot(p, right), dot(p, up)) for p in points]
                    return shape if area(shape) > 0 else shape[::-1]

                common = clip(flat(a[2]), flat(b[2]))
                if len(common) < 3:
                    continue
                size = abs(area(common))
                if size < smallest:
                    continue
                mx = sum(p[0] for p in common) / len(common)
                my = sum(p[1] for p in common) / len(common)
                at = tuple(right[k] * mx + up[k] * my + n[k] * a[4] for k in range(3))
                found.append({"a": f"{a[0]}/{a[1]}", "b": f"{b[0]}/{b[1]}", "at": at, "normal": n,
                              "gap": sum(abs(d) for d in dist) / 3, "area": size})
    return sorted(found, key=lambda f: -f["area"])


def main(argv):
    parser = argparse.ArgumentParser()
    parser.add_argument("files", nargs="*")
    parser.add_argument("--instances")
    parser.add_argument("--kinds", help="comma list of instance group kinds")
    parser.add_argument("--gap", type=float, default=0.01)
    parser.add_argument("--smallest", type=float, default=0.002)
    parser.add_argument("--box", help="x0,z0,x1,z1: only faces with a corner in this rectangle")
    parser.add_argument("--json", help="write the pairs to this file")
    args = parser.parse_args(argv)
    faces = []
    for path in args.files:
        faces += triangles(path)
    if args.instances:
        faces += instance_triangles(args.instances, set(args.kinds.split(",")) if args.kinds else None)
    if args.box:
        x0, z0, x1, z1 = (float(v) for v in args.box.split(","))
        faces = [f for f in faces if any(x0 <= p[0] <= x1 and z0 <= p[2] <= z1 for p in f[2])]
    found = find(faces, args.gap, args.smallest)
    print(f"{len(faces)} triangles, {len(found)} pairs that flicker, {sum(f['area'] for f in found):.2f} m2")
    groups = defaultdict(lambda: [0, 0.0, None])
    for f in found:
        key = tuple(sorted((f["a"], f["b"])))
        g = groups[key]
        g[0] += 1
        g[1] += f["area"]
        g[2] = g[2] or f
    for key, (count, size, first) in sorted(groups.items(), key=lambda kv: -kv[1][1]):
        at = ",".join(f"{v:.2f}" for v in first["at"])
        nm = ",".join(f"{v:.1f}" for v in first["normal"])
        print(f"{size:8.3f} m2 {count:5d}x  {key[0]}  |  {key[1]}  e.g. at {at} n {nm} gap {first['gap'] * 100:.1f} cm")
    if args.json:
        json.dump(found, open(args.json, "w"), indent=1)
    return found


if __name__ == "__main__":
    main(sys.argv[1:])
