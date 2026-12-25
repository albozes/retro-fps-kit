"""List the closed parts of a model whose faces all turn inward (negative signed volume).

Use: python3 -I tools/levels/inverted_parts.py <file.glb> [<file.glb> ...] [--json=<out.json>]
A part is a set of triangles that share vertex positions (rounded to 0.1 mm). A closed part has each edge in two
triangles. Its signed volume is negative when its faces turn inward: the game then draws its inside.
"""
import sys
import os
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import zfight_glb as zf  # noqa: E402


def parts(faces):
    key = lambda p: (round(p[0], 4), round(p[1], 4), round(p[2], 4))
    parent = {}

    def find(a):
        while parent.setdefault(a, a) != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for _, _, pts in faces:
        ks = [key(p) for p in pts]
        for k in ks[1:]:
            ra, rb = find(ks[0]), find(k)
            if ra != rb:
                parent[ra] = rb
    groups = defaultdict(list)
    for f in faces:
        groups[find(key(f[2][0]))].append(f)
    return list(groups.values())


def report(faces):
    out = []
    for group in parts(faces):
        edges = defaultdict(int)
        directed = defaultdict(int)
        volume = 0.0
        for _, _, (a, b, c) in group:
            for e in ((a, b), (b, c), (c, a)):
                u, v = tuple(round(x, 4) for x in e[0]), tuple(round(x, 4) for x in e[1])
                edges[tuple(sorted((u, v)))] += 1
                directed[(u, v)] += 1
            volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6
        closed = all(n == 2 for n in edges.values())
        # A consistent winding uses each edge once in each direction. A face turned against its neighbours uses its
        # edges in the same direction as they do.
        mixed = sum(1 for n in directed.values() if n > 1)
        lo = [min(p[k] for _, _, pts in group for p in pts) for k in range(3)]
        hi = [max(p[k] for _, _, pts in group for p in pts) for k in range(3)]
        out.append({"mesh": group[0][0], "material": group[0][1], "triangles": len(group), "closed": closed, "mixed": mixed,
                    "volume": volume, "lo": lo, "hi": hi})
    return out


if __name__ == "__main__":
    import json as _json
    args = [a for a in sys.argv[1:] if not a.startswith("--json=")]
    out = [a[7:] for a in sys.argv[1:] if a.startswith("--json=")]
    faces = []
    for path in args:
        faces += zf.triangles(path)
    rows = report(faces)
    if out:
        _json.dump([{k: v for k, v in r.items()} for r in rows if r["mixed"] or (r["closed"] and r["volume"] < 0)],
                   open(out[0], "w"))
    closed = [r for r in rows if r["closed"]]
    mixed = [r for r in rows if r["mixed"]]
    bad = [r for r in closed if r["volume"] < 0 and not r["mixed"]]
    print(f"{len(rows)} parts, {len(closed)} closed, {len(bad)} turned inward, {len(mixed)} with mixed winding "
          f"({sum(r['mixed'] for r in mixed)} edges)")
    for r in sorted(mixed, key=lambda r: -r["mixed"])[:40]:
        print(f"MIXED {r['mixed']:4d} edges {r['mesh']:24s} {r['triangles']:5d} tris closed {r['closed']}  "
              f"{','.join(f'{v:.2f}' for v in r['lo'])} .. {','.join(f'{v:.2f}' for v in r['hi'])}")
    for r in sorted(bad, key=lambda r: r["volume"]):
        print(f"{r['mesh']:24s} {r['triangles']:5d} tris vol {r['volume']:8.3f} m3  "
              f"{','.join(f'{v:.2f}' for v in r['lo'])} .. {','.join(f'{v:.2f}' for v in r['hi'])}")
