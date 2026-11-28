"""Shared access to data/geometry.json and data/palette.json.

    from pwr.geom import G, P
    G("vessel.inner_radius")        -> 2.197 (value only)
    G.raw("vessel.inner_radius")    -> {"v": 2.197, "st": "table", "src": "..."}
    P("temperature_stops")          -> palette entry

Works from Blender's Python too (only json/os needed): add the repo root to sys.path.
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class _Store:
    def __init__(self, path):
        with open(path, encoding="utf-8") as fh:
            self.data = json.load(fh)

    def raw(self, key):
        node = self.data
        for part in key.split("."):
            node = node[part]
        return node

    def __call__(self, key):
        node = self.raw(key)
        return node["v"] if isinstance(node, dict) and "v" in node else node


G = _Store(os.path.join(ROOT, "data", "geometry.json"))
P = _Store(os.path.join(ROOT, "data", "palette.json"))
