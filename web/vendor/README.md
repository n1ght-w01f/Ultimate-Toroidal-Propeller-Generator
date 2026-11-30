# Vendored third-party assets

The web viewer is fully static: every dependency ships inside this folder so
the site works offline and no CDN is contacted at runtime.

| Path | What it is | Source | License |
| ---- | ---------- | ------ | ------- |
| `openscad/openscad.js`, `openscad/openscad.wasm` | OpenSCAD compiled to WebAssembly (build `2025.03.25.wasm24456`, the same build used by the official OpenSCAD playground) | https://files.openscad.org/playground/OpenSCAD-2025.03.25.wasm24456-WebAssembly-web.zip (project: https://github.com/openscad/openscad-wasm) | GPL-2.0-or-later — see `openscad/COPYING` |
| `three/three.module.min.js` | three.js r170 (minimal build) | https://github.com/mrdoob/three.js (npm `three@0.170.0`) | MIT |
| `three/addons/controls/OrbitControls.js` | three.js orbit controls | https://github.com/mrdoob/three.js (npm `three@0.170.0`) | MIT |
| `three/addons/exporters/GLTFExporter.js` | three.js GLB exporter | https://github.com/mrdoob/three.js (npm `three@0.170.0`) | MIT |
| `codemirror/*` | CodeMirror 5.65.16 (core, `clike` mode, bracket/active-line addons, material-darker theme) | https://github.com/codemirror/codemirror5 (npm `codemirror@5.65.16`) | MIT |

The OpenSCAD WebAssembly binary is the only heavyweight file (~9 MB) and is
cached by the browser after the first visit.
