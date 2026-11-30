"""Walking-scale distance from an address to the river or a lake (OpenStreetMap, ODbL).

The input is the Overpass answer to water.overpass (rivers, lakes, canals; reservoirs are left
out because most are covered water-treatment basins). Distance is to the nearest shoreline
segment, in metres, capped at CAP: beyond that it doesn't matter for a "waterfront" filter.
"""
from __future__ import annotations

import json
import math
from collections import defaultdict
from pathlib import Path

CAP = 1000
CELL = 0.005  # degrees, about 400 m north-south
KX = 111_320 * math.cos(math.radians(45.55))
KY = 110_540


class Water:
    def __init__(self, path: Path):
        d = json.loads(path.read_text())
        self.grid: dict[tuple[int, int], list] = defaultdict(list)
        for e in d["elements"]:
            t = e.get("tags") or {}
            if t.get("water") == "reservoir" or t.get("natural") == "water" and not t.get("water"):
                continue
            lines = [e["geometry"]] if "geometry" in e else [m["geometry"] for m in e.get("members", []) if m.get("geometry")]
            for ln in lines:
                for a, b in zip(ln, ln[1:]):
                    s = (a["lon"], a["lat"], b["lon"], b["lat"])
                    for cx in range(int(min(s[0], s[2]) // CELL), int(max(s[0], s[2]) // CELL) + 1):
                        for cy in range(int(min(s[1], s[3]) // CELL), int(max(s[1], s[3]) // CELL) + 1):
                            self.grid[(cx, cy)].append(s)

    def dist(self, lat: float, lon: float) -> int | None:
        """Metres to the nearest shoreline, or None if farther than CAP."""
        r = math.ceil(CAP / (CELL * KY)) + 1
        cx, cy = int(lon // CELL), int(lat // CELL)
        best = CAP + 1.0
        seen = set()
        for i in range(cx - r, cx + r + 1):
            for j in range(cy - r, cy + r + 1):
                for s in self.grid.get((i, j), ()):
                    if s in seen:
                        continue
                    seen.add(s)
                    ax, ay = (s[0] - lon) * KX, (s[1] - lat) * KY
                    bx, by = (s[2] - lon) * KX, (s[3] - lat) * KY
                    dx, dy = bx - ax, by - ay
                    L = dx * dx + dy * dy
                    t = 0.0 if L == 0 else max(0.0, min(1.0, -(ax * dx + ay * dy) / L))
                    d = math.hypot(ax + t * dx, ay + t * dy)
                    if d < best:
                        best = d
        return round(best) if best <= CAP else None
