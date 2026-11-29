# pwr-loop-3d

**Live 3D page (replay the molecule):** https://atelierplatonai.github.io/pwr-loop-3d/
**Video:** https://atelierplatonai.github.io/pwr-loop-3d/pwr-loop-1080x1350.mp4

The journey of one water molecule around the primary loop of a pressurized water reactor, rebuilt in 3D from public documents (NRC) and simulated (1D thermal-hydraulics + OpenFOAM CFD of the vessel), rendered with Blender.

- Reference plant: Wolf Creek (Westinghouse 4-loop, 3565 MWt). Vessel internals from the MIT BEAVRS benchmark. Shapes from NRC training manual figures.
- Every number lives in `data/geometry.json` with its status (`table`, `figure`, `derived`, `estimated`) and source. The loop layout (distances and elevations between vessel, steam generator and pump) is **not public**: it is reconstructed and flagged `estimated`.
- Source PDFs: `~/Projects/LinkedIn_posts/plans-publics/pwr/`.

## Layout
- `data/geometry.json`, `data/palette.json`: shared contracts (read through `pwr/geom.py`).
- `spec/`: contracts and worker tasks.
- `model1d/`: 1D loop model → `out/loop1d.json`.
- `cfd/`: OpenFOAM vessel case → `out/cfd/streamlines.json`.
- `blender/`: scene, stills, later the video. `color_test.py` is the validated art direction.
- `tools/layout_sketch.py`: plan + elevation sanity sketch → `out/layout_sketch.png`.

## Results (loop 1, reference plant data)
- One loop takes **10.0 s**. The core is crossed in about 0.85 s (291 to 329 degC before mixing, 327 degC at the vessel outlet), the steam generator U-tube (17.6 m) in about 3.1 s.
- CFD of the vessel (OpenFOAM v2512, simpleFoam k-omega SST, porous core): 2.8 M cells, 1500 iterations in 88 min on 24 cores; mass balance 0.01 %, pressure drop 346 kPa vs 336 kPa in the USAR; median vessel time 3.3 s for the lines going to loop 1 (1D model: 3.4 s). Limits: no lower internals (strong lower plenum vortex), U residuals stalled at about 2e-2.
- N-16 (half-life 7.13 s): about 90 % of it is still there at the steam generator inlet.

## Run
- 1D model: `model1d/.venv/bin/python model1d/loop1d.py` → `out/loop1d.json`
- CFD: `bash cfd/run.sh fine` (Docker image `opencfd/openfoam-default:2512`), `FROM=track bash cfd/run.sh fine` reruns only the tracking
- Molecule path: `python3 tools/molecule_path.py` → `out/molecule_path.json`
- Stills / video: see `blender/README.md` (`blender/render_video.sh`)
- Web page: `python3 tools/build_site.py` → `docs/`

Built with Claude Code (Anthropic) agents, checked by hand. MIT license.
