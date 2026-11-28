# pwr-loop-3d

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
