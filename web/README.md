# 🌐 Interactive viewer with OpenSCAD WebAssembly

Documentation for the static viewer that lives in this `web/` folder. This file
belongs to the viewer and is intentionally kept separate from the official
project `README.md` at the repository root, so upstream changes merge cleanly
while the viewer documentation evolves freely here.

Don't want to install OpenSCAD? This folder contains a fully static, in-browser viewer that loads `example.scad` and every file in `src/` into an OpenSCAD WebAssembly engine, so you can preview the propeller in 3D and export it without installing anything on your computer.

### ✨ What it offers

- **Real 3D preview in the browser**: orbit, zoom and pan with mouse or touch (works on phones), rendered by OpenSCAD WebAssembly running in a Web Worker so the page never freezes.
- **Parameter panel**: blade count, rotation (CW/CCW), hub geometry, blade path and airfoil keyframes are read from `example.scad` and written back to it when you tweak the sliders. Every change re-renders automatically (with debounce), and `Ctrl+Enter` (or the Render button) forces a render at any moment.
- **Code editor**: `example.scad` *and* the library files under `src/` are editable in the browser; the virtual filesystem is updated so `use`/`include` keep resolving exactly like in the repository.
- **Exports**: download the current model as **STL**, **OBJ** or **GLB**, or save any edited `.scad` file.
- **Clear status and logs**: render time, triangle count and the full OpenSCAD output are one tab away.

### 🔨 Open it locally

The viewer needs the pages to be served over HTTP (WebAssembly and `fetch` don't work from `file://`). From the repository folder, start any static file server and open the `web/` folder:

```
python -m http.server 8000
```

Then visit `http://localhost:8000/web/`. No build step is required — it is plain HTML, CSS and JavaScript, and all dependencies (OpenSCAD WebAssembly, three.js, CodeMirror) are vendored inside `web/vendor/`.

### 🧠 How it works

1. The page fetches `example.scad` and `src/*.scad` from the repository and writes them into the **virtual filesystem** of an OpenSCAD WebAssembly instance running inside a Web Worker, preserving the exact folder layout so relative `use <src/...>` / `include <...>` paths resolve correctly.
2. Each render spawns a fresh worker with the pre-compiled WebAssembly module (compiled once, reused for every render) and runs `openscad example.scad -o out.stl --backend=manifold`. The resulting mesh is displayed with three.js.
3. Exports (STL/OBJ) are generated in the client from the rendered mesh; **GLB** is produced with the three.js GLTF exporter, since OpenSCAD does not export GLB natively.

### 🩹 Enhanced preview (open-surface lofts)

The v4 loft builds each blade as an *open* surface (a polyhedron without end caps). OpenSCAD's CSG engines drop open surfaces during boolean operations, so rendering `example.scad` directly only produces the hub (see [issue #42](https://github.com/RaulBejarano/Ultimate-Toroidal-Propeller-Generator/issues/42)). The viewer detects this situation and automatically adds an **enhanced preview**: a second pass renders a single blade surface through the project's own library, and the viewer caps and places the blade copies itself (honouring `blades` and `rotation`). The repository `.scad` files are never modified — the extra file only exists in the worker's in-memory filesystem, and you can always switch back to the *raw result* from the banner.

### 🗄️ Legacy versions

The **Version** selector in the top bar loads older releases of the generator's OpenSCAD sources from `web/legacy/<version>/` (verbatim snapshots of their `example.scad` and `src/`). The viewer always opens the current version by default; legacy versions render their direct OpenSCAD result, and the parameter panel automatically hides the parameters that don't exist in the selected version. See [`legacy/README.md`](./legacy/README.md) for how to add a version manually — the automated upstream sync never writes inside `web/`, so these snapshots are safe.

### 🚀 Publishing

The repository includes a workflow (`.github/workflows/deploy-static-site.yml`) that publishes the repository as a static site on every push to `main`, so the viewer can be used straight from the browser once the repository owner enables the built-in static site hosting in the repository settings.

A second workflow (`.github/workflows/sync-upstream.yml`) keeps this fork aligned with the official repository every 8 hours: it merges upstream changes without ever touching this `web/` folder, and a deployed site stays up to date automatically.
