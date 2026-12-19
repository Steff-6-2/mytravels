#!/usr/bin/env python3
"""Makes public/geo.json (country outlines for the map) from world-atlas countries-50m.json (TopoJSON).
  python3 tools/build_geo.py path/to/countries-50m.json
Output: [{"n": country name, "p": [[[lon, lat], ...], ...]}], rounded to 0.01 degrees, tiny steps dropped."""
import json
import sys
from pathlib import Path

src = json.loads(Path(sys.argv[1]).read_text())
sx, sy = src["transform"]["scale"]
tx, ty = src["transform"]["translate"]
arcs = []
for a in src["arcs"]:
    x = y = 0
    pts = []
    for dx, dy in a:
        x += dx
        y += dy
        pts.append((x * sx + tx, y * sy + ty))
    arcs.append(pts)


def ring(ids):
    out = []
    for i in ids:
        pts = arcs[i] if i >= 0 else arcs[~i][::-1]
        out.extend(pts if not out else pts[1:])
    size = max(max(x for x, _ in out) - min(x for x, _ in out), max(y for _, y in out) - min(y for _, y in out))
    step = min(0.07, size / 12)  # small islands keep their shape
    # rings across the date line (Russia's far east, Fiji): unwrap, so no line runs across the whole map
    for i in range(1, len(out)):
        if out[i][0] - out[i - 1][0] < -180:
            out[i] = (out[i][0] + 360, out[i][1])
        elif out[i][0] - out[i - 1][0] > 180:
            out[i] = (out[i][0] - 360, out[i][1])
    keep = []
    for x, y in out:
        if not keep or abs(x - keep[-1][0]) + abs(y - keep[-1][1]) >= step:
            keep.append([round(x, 2), round(y, 2)])
    return keep if len(keep) >= 4 else None


res = []
for g in src["objects"]["countries"]["geometries"]:
    polys = g["arcs"] if g["type"] == "MultiPolygon" else [g["arcs"]] if g["type"] == "Polygon" else []
    rings = [r for poly in polys for r in (ring(ids) for ids in poly) if r]
    if rings:
        res.append({"n": g.get("properties", {}).get("name", ""), "p": rings})
out = Path(__file__).resolve().parent.parent / "public" / "geo.json"
out.write_text(json.dumps(res, separators=(",", ":")))
print(f"{len(res)} countries, {out.stat().st_size // 1024} KB")
