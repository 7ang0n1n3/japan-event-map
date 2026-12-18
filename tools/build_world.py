#!/usr/bin/env python3
"""Build data/world-geo.js (simplified country outlines, Japan excluded) from Natural Earth
ne_50m_admin_0_countries.geojson (public domain, naturalearthdata.com).

  python3 tools/build_world.py ne_50m_admin_0_countries.geojson data/world-geo.js
"""
import json, math, sys

NEAR = (95, 175, -5, 62)  # lon/lat box around East Asia kept at higher detail
CUT = -25  # rings west of this longitude are shifted +360 so the map is Pacific-centred (spans ~-25..345)


def dp(pts, eps):
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts); keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop(); ax, ay = pts[a]; bx, by = pts[b]
        dx, dy = bx - ax, by - ay; L = math.hypot(dx, dy)
        best, bi = 0, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            d = abs(dy * px - dx * py + bx * ay - by * ax) / L if L else math.hypot(px - ax, py - ay)
            if d > best: best, bi = d, i
        if best > eps:
            keep[bi] = True; stack += [(a, bi), (bi, b)]
    return [p for p, k in zip(pts, keep) if k]


def area(r):
    return abs(sum(r[i][0] * r[i - 1][1] - r[i - 1][0] * r[i][1] for i in range(len(r)))) / 2


def near(r):
    xs = [p[0] for p in r]; ys = [p[1] for p in r]
    return max(xs) >= NEAR[0] and min(xs) <= NEAR[1] and max(ys) >= NEAR[2] and min(ys) <= NEAR[3]


def main(src, out):
    d = json.load(open(src, encoding="utf-8"))
    res, total = [], 0
    for f in d["features"]:
        p = f["properties"]
        if p.get("ADM0_A3") in ("JPN", "ATA"):  # Japan drawn separately; Antarctica omitted
            continue
        g = f["geometry"]
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        rings = []
        for poly in polys:
            r = [[x, max(-85.0, min(85.0, y))] for x, y in poly[0]]
            if sum(x for x, _ in r) / len(r) < CUT:
                r = [[x + 360, y] for x, y in r]
            nr = near(r)
            if area(r) < (0.002 if nr else 0.05):
                continue
            s = dp(r, 0.015 if nr else 0.09)
            if len(s) < 4:
                continue
            rings.append([[round(x, 2 if not nr else 3), round(y, 2 if not nr else 3)] for x, y in s])
            total += len(s)
        if rings:
            res.append({"n": p["NAME"], "ja": p.get("NAME_JA") or "", "r": p.get("LABELRANK", 9),
                        "l": [round(p.get("LABEL_X", 0) + (360 if p.get("LABEL_X", 0) < CUT else 0), 2), round(p.get("LABEL_Y", 0), 2)], "rings": rings})
    with open(out, "w", encoding="utf-8") as fh:
        fh.write("/* Country outlines simplified from Natural Earth 1:50m (public domain), Pacific-centred: lon < -25 shifted by +360. Japan is drawn from japan-geo.js. */\n")
        fh.write("window.WORLD_COUNTRIES=" + json.dumps(res, ensure_ascii=False, separators=(",", ":")) + ";\n")
    print(len(res), "countries,", total, "points")


if __name__ == "__main__":
    main(*sys.argv[1:3])
