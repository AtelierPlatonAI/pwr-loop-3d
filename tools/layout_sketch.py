"""Draw a quick plan + elevation of loop 1 from data/geometry.json (sanity check).

Usage: python3 tools/layout_sketch.py out/layout_sketch.png
"""
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from pwr.geom import G  # noqa: E402

OUT = sys.argv[1] if len(sys.argv) > 1 else "out/layout_sketch.png"
S = 30  # px per meter
W, H = 1300, 1120
im = Image.new("RGB", (W, H), (250, 250, 248))
d = ImageDraw.Draw(im)
font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 15)

# Plan view: origin at (130, 260), x right, y up
def pp(x, y):
    return 130 + x * S, 260 - y * S

# Elevation view (x, z): origin at (720, 830)
def pe(x, z):
    return 720 + x * S, 830 - z * S


def circle(f, x, y, r, **kw):
    (cx, cy) = f(x, y)
    d.ellipse((cx - r * S, cy - r * S, cx + r * S, cy + r * S), **kw)


def poly(f, pts, w, col):
    d.line([f(*p) for p in pts], fill=col, width=max(2, int(w * S)), joint="curve")


hot, cold, cross = G("piping.hot_leg_points"), G("piping.cold_leg_points"), G("piping.crossover_leg_points")
sgx, sgy = G("steam_generator.axis_x"), G("steam_generator.axis_y")
px, py = G("pump.axis_x"), G("pump.axis_y")
rv = G("vessel.inner_radius") + G("vessel.shell_thickness")

d.text((20, 20), "PLAN (x, y)", fill=(0, 0, 0), font=font)
circle(pp, 0, 0, rv, outline=(60, 60, 60), width=3)
circle(pp, sgx, sgy, G("steam_generator.upper_shell_outer_radius"), outline=(150, 150, 150), width=1)
circle(pp, sgx, sgy, G("steam_generator.lower_shell_outer_radius"), outline=(60, 60, 60), width=3)
circle(pp, px, py, G("pump.casing_radius"), outline=(60, 60, 60), width=3)
poly(pp, [(p[0], p[1]) for p in hot], G("piping.hot_leg_id"), (235, 110, 50))
poly(pp, [(p[0], p[1]) for p in cross], G("piping.crossover_leg_id"), (120, 160, 220))
poly(pp, [(p[0], p[1]) for p in cold], G("piping.cold_leg_id"), (40, 100, 210))
for name, (x, y) in (("vessel", (0, 0)), ("SG", (sgx, sgy)), ("pump", (px, py))):
    cx, cy = pp(x, y)
    d.text((cx + 8, cy - 28), name, fill=(0, 0, 0), font=font)

d.text((620, 20), "ELEVATION (x, z), pipes projected", fill=(0, 0, 0), font=font)
zb, zt = G("vessel.outer_bottom_z"), G("vessel.head_sphere_center_z") + G("vessel.inner_radius") + G("vessel.closure_head_thickness")
d.rectangle((*pe(-rv, zt), *pe(rv, zb)), outline=(60, 60, 60), width=3)
cz0, ch = G("core.active_bottom_z"), G("core.active_height")
d.rectangle((*pe(-1.685, cz0 + ch), *pe(1.685, cz0)), outline=(90, 90, 255), width=2)
z_ts = G("steam_generator.tubesheet_bottom_z")
rl, ru = G("steam_generator.lower_shell_outer_radius"), G("steam_generator.upper_shell_outer_radius")
outline = [(sgx - rl, z_ts), (sgx - rl, G("steam_generator.cone_z0")), (sgx - ru, G("steam_generator.cone_z1")),
           (sgx - ru, G("steam_generator.top_z")), (sgx + ru, G("steam_generator.top_z")),
           (sgx + ru, G("steam_generator.cone_z1")), (sgx + rl, G("steam_generator.cone_z0")), (sgx + rl, z_ts)]
d.line([pe(*p) for p in outline], fill=(60, 60, 60), width=3)
rc = G("steam_generator.channel_head_inner_radius") + G("steam_generator.channel_head_thickness")
cx, cy = pe(sgx, z_ts)
d.arc((cx - rc * S, cy - rc * S, cx + rc * S, cy + rc * S), 0, 180, fill=(60, 60, 60), width=3)
zb_bundle = z_ts + G("steam_generator.tubesheet_thickness")
d.rectangle((*pe(sgx - 1.4, zb_bundle + G("steam_generator.bundle_height_above_tubesheet")), *pe(sgx + 1.4, zb_bundle)),
            outline=(200, 120, 120), width=1)
pz, ph = G("pump.suction_z"), G("pump.overall_height")
d.rectangle((*pe(px - 1.0, pz + ph), *pe(px + 1.0, pz)), outline=(60, 60, 60), width=3)
poly(pe, [(p[0], p[2]) for p in hot], G("piping.hot_leg_id"), (235, 110, 50))
poly(pe, [(p[0], p[2]) for p in cross], G("piping.crossover_leg_id"), (120, 160, 220))
poly(pe, [(p[0], p[2]) for p in cold], G("piping.cold_leg_id"), (40, 100, 210))
d.line((*pe(-4, 0), *pe(14, 0)), fill=(200, 200, 200), width=1)
d.text(pe(13.2, 0.3), "z = 0", fill=(120, 120, 120), font=font)
for x in range(-4, 15, 2):
    d.text(pe(x, zb - 0.4), f"{x} m", fill=(120, 120, 120), font=font)

os.makedirs(os.path.dirname(OUT) or ".", exist_ok=True)
im.save(OUT)
print("wrote", OUT)
