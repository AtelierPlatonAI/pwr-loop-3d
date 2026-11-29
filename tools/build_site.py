#!/usr/bin/env python3
"""Assemble docs/ (GitHub Pages) from the simulation outputs.

    python3 tools/build_site.py

Inputs (all optional except the first three)
    out/molecule_path.json      path of the molecule (tools/molecule_path.py)
    out/cfd/streamlines.json    CFD streamlines of the vessel
    out/loop1d.json             1D model of the loop
    out/web/scene_meta.json     bounds and home camera (blender/export_glb.py)
    out/video/pwr-loop-1080x1350.mp4   the film, copied when it exists (the page works without it)
    out/video/poster-1200x628.jpg      og:image, if it exists
    data/geometry.json, data/palette.json

Already in docs/ (hand written or exported, never deleted here): index.html, viewer.js, viewer.css, scene.glb.
Written here: molecule_path.json (slim), streamlines.json (decimated), viewer.json, fonts/, .nojekyll,
the video and the poster when available.
"""
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
VIDEO_NAME = "pwr-loop-1080x1350.mp4"
POSTER_NAME = "poster.jpg"
FONTS = ["Inter-Medium.ttf", "Inter-SemiBold.ttf", "IBMPlexMono-Medium.ttf", "Inter-LICENSE.txt", "IBMPlexMono-LICENSE.txt"]
SITE_URL = "https://atelierplatonai.github.io/pwr-loop-3d/"
STREAM_STRIDE = 4  # keep one CFD point out of N (the last point of each line is always kept)


def die(message):
    print(f"build_site: {message}", file=sys.stderr)
    sys.exit(1)


def load(path):
    if not path.exists():
        die(f"missing input {path.relative_to(ROOT)}")
    return json.loads(path.read_text(encoding="utf-8"))


def dump(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return path.stat().st_size


def slim_molecule(mp):
    """Rounded samples, same columns as out/molecule_path.json (Blender frame, z up)."""
    rows = []
    for t, x, y, z, temp, speed, seg, state in mp["samples"]:
        rows.append([round(t, 3), round(x, 3), round(y, 3), round(z, 3), round(temp, 2), round(speed, 2), int(seg), int(state)])
    out = {k: v for k, v in mp.items() if k != "samples"}
    out["samples"] = rows
    return out


def slim_streamlines(sl):
    """Decimated lines: {"lines": [{"p": [x, y, z, ...], "t": [temp, ...], "hero": bool}]} in the Blender frame, 1 cm and 0.1 degC."""
    hero = sl.get("hero_index")
    lines = []
    for i, ln in enumerate(sl["lines"]):
        pts, temps = ln["points"], ln["temp_c"]
        idx = list(range(0, len(pts), STREAM_STRIDE))
        if idx[-1] != len(pts) - 1:
            idx.append(len(pts) - 1)
        flat = []
        for j in idx:
            flat.extend(round(c, 2) for c in pts[j])
        lines.append({"p": flat, "t": [round(temps[j], 1) for j in idx], "hero": i == hero})
    return {"frame": sl.get("frame"), "lines": lines}


def main():
    mp = load(ROOT / "out/molecule_path.json")
    sl = load(ROOT / "out/cfd/streamlines.json")
    loop = load(ROOT / "out/loop1d.json")
    geom = load(ROOT / "data/geometry.json")
    pal = load(ROOT / "data/palette.json")
    meta_path = ROOT / "out/web/scene_meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
    if not (DOCS / "scene.glb").exists():
        print("build_site: docs/scene.glb missing (run blender/export_glb.py)", file=sys.stderr)
    DOCS.mkdir(exist_ok=True)

    sizes = {
        "molecule_path.json": dump(DOCS / "molecule_path.json", slim_molecule(mp)),
        "streamlines.json": dump(DOCS / "streamlines.json", slim_streamlines(sl)),
    }

    # Video: copied only when it exists (the integrator reruns this script at the end).
    video_src = ROOT / "out/video" / VIDEO_NAME
    video = None
    if video_src.exists():
        shutil.copyfile(video_src, DOCS / VIDEO_NAME)
        video = {"file": VIDEO_NAME, "bytes": video_src.stat().st_size}
    elif (DOCS / VIDEO_NAME).exists():
        (DOCS / VIDEO_NAME).unlink()
    poster_src = ROOT / "out/video/poster-1200x628.jpg"
    has_poster = poster_src.exists()
    if has_poster:
        shutil.copyfile(poster_src, DOCS / POSTER_NAME)
    elif (DOCS / POSTER_NAME).exists():
        (DOCS / POSTER_NAME).unlink()

    # og:image tags in index.html: present only when a poster exists (absolute URL, as social networks need)
    index = DOCS / "index.html"
    if index.exists():
        lines = [ln for ln in index.read_text(encoding="utf-8").splitlines() if 'property="og:image"' not in ln and 'name="twitter:image"' not in ln]
        if has_poster:
            at = next(i for i, ln in enumerate(lines) if 'property="og:url"' in ln) + 1
            lines[at:at] = [f'<meta property="og:image" content="{SITE_URL}{POSTER_NAME}">']
            at = next(i for i, ln in enumerate(lines) if 'name="twitter:description"' in ln) + 1
            lines[at:at] = [f'<meta name="twitter:image" content="{SITE_URL}{POSTER_NAME}">']
        index.write_text("\n".join(lines) + "\n", encoding="utf-8")

    # Fonts and Pages marker
    (DOCS / "fonts").mkdir(exist_ok=True)
    for name in FONTS:
        shutil.copyfile(ROOT / "assets/fonts" / name, DOCS / "fonts" / name)
    (DOCS / ".nojekyll").write_text("", encoding="utf-8")

    g = lambda key: geom[key.split(".")[0]][key.split(".")[1]]["v"]
    seg_keys = ("name", "label_fr", "length_m", "u_in_ms", "u_out_ms", "t_in_c", "t_out_c", "transit_s")
    viewer = {
        "version": 1,
        "palette": {k: pal[k] for k in ("background", "molecule", "n16_event", "cherenkov", "cut_face", "spacer_grid", "zircaloy", "temperature_range_c", "temperature_stops")},
        "bounds": meta.get("bounds"),
        "core": meta.get("core"),
        "camera_overview": meta.get("overview"),
        "loop": {
            "loop_time_s": mp["loop_time_s"],
            "mass_flow_loop_kg_s": loop["mass_flow_loop_kg_s"],
            "t_cold_c": g("thermal_hydraulics.t_cold"),
            "t_hot_c": g("thermal_hydraulics.t_hot"),
            "segments": [{k: s[k] for k in seg_keys} for s in loop["segments"]],
            "n16_fraction_remaining": loop["n16"]["fraction_remaining"],
            "n16_half_life_s": loop["n16"]["half_life_s"],
        },
        "cfd": {"hero_index": sl.get("hero_index"), "lines": len(sl["lines"]), "porosity_core": sl.get("porosity_core")},
        "sources": [{"title": v["title"], "url": v["url"]} for k, v in geom["sources"].items() if k in ("WC", "WTSM31", "WTSM32", "BEAVRS", "NUREG1922") and v.get("url")],
        "video": video,
        "poster": POSTER_NAME if has_poster else None,
        "site_url": SITE_URL,
    }
    sizes["viewer.json"] = dump(DOCS / "viewer.json", viewer)

    total = sum(p.stat().st_size for p in DOCS.rglob("*") if p.is_file())
    print("docs ready:", DOCS, f"({total / 1e6:.2f} MB)")
    for name, size in sizes.items():
        print(f"  {name}: {size / 1e3:.0f} kB")
    print("  scene.glb:", f"{(DOCS / 'scene.glb').stat().st_size / 1e6:.2f} MB" if (DOCS / "scene.glb").exists() else "MISSING")
    print("  video:", "yes" if video else "no (page works without it)", "| poster:", "yes" if has_poster else "no")


if __name__ == "__main__":
    main()
