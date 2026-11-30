# Legacy model versions

Static snapshots of older versions of the generator's OpenSCAD sources, so the
in-browser viewer can render them exactly as they were published. The viewer
always opens the **current** version (the sources at the repository root, kept
up to date with the official repository); any version listed here becomes
selectable in the **Version** selector of the top bar.

- Each subfolder is named after the version it contains (for example
  `3.0.1/`) and holds only that version's OpenSCAD files: its `example.scad`
  plus whatever its `src/` folder had — copied verbatim, never modified.
- `versions.json` lists the available folders and is read by the viewer at
  startup. Versions added here are never touched by the automated upstream
  sync, which never writes inside `web/`.

## Adding a version manually

1. Create `web/legacy/<version>/` and copy that version's `example.scad` and
   `src/` files into it, exactly as published.
2. Add an entry to `versions.json`:

   ```json
   {
     "id": "<version>",
     "label": "v<version> · legacy",
     "files": ["example.scad", "src/toroidal_propeller.scad"]
   }
   ```

   `files` lists the paths (relative to the version folder) that the viewer
   mounts into its virtual filesystem. It is optional: when omitted, the
   viewer falls back to the current layout (`example.scad` plus the files in
   `src/`), so it only needs to be set when an old version shipped a
   different file layout.

Notes:

- The parameter panel auto-adapts: sliders for parameters that do not exist
  in the selected version are hidden, and anything not covered by the panel
  can still be edited in the **Code** tab.
- The *enhanced preview* for open-surface lofts only applies to the current
  version; older versions render their direct OpenSCAD result.
