# Developing Mapsmith

How to run Mapsmith from source, build the desktop app, and find your way around the code.
For updating the live site, see [UPDATING.md](UPDATING.md).

- **Photo or height map in:** colour photos give an Albedo map plus everything below;
  greyscale height maps work as before (detected automatically, switchable on the Source card)
- **De-light** removes baked shadows and uneven lighting; **Make tileable** removes seams
- Albedo, Normal, Height (16-bit), Ambient occlusion, Curvature, and a packed map
  (ORM for Unreal / Blender / Godot, Mask map for Unity HDRP)
- **Engine targets:** one click sets normal format, channel packing and file naming
- **Material presets:** Brick, Stone, Wood, Fabric, Metal, Concrete, Tiles, plus your own
- Map stack with live thumbnails; the inspector shows only the selected map's settings
- 3D PBR preview with displacement and your own .hdr environments
- 2D view with a before/after split (source height vs. map) and a 3×3 seam check
- WebGPU compute shaders; live editing at up to 1024 px, full resolution on export
- 16/32-bit input (PNG, TIFF, EXR, JPG, TGA, BMP) in the desktop app

## Run it on Windows 11

One-time setup (skip what you already have):

1. **Node.js LTS**: https://nodejs.org
2. **Rust**: https://rustup.rs (say yes to the Visual Studio C++ build tools)
3. In this folder:

   ```
   npm install
   ```

   If PowerShell says scripts are disabled, run once:
   `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`

Desktop app:

```
npm run tauri dev
```

Browser version (Chrome or Edge, no Rust needed):

```
npm run dev
```

then open http://localhost:1420/app/ (the landing page is at http://localhost:1420/).

## Tests

```
npm test            # unit tests, about 2 seconds
npm run build
npm run test:e2e    # browser test of the built site (needs: npx playwright install chromium)
```

The browser test runs Chromium on a software GPU, so it works on machines without a
graphics card, including GitHub's. It checks the GPU results against a CPU reference,
loads the sample photo, uses the presets and detail controls, and opens the exported ZIP.
To test a dev server instead: `MAPSMITH_URL=http://localhost:1420/ node tests/e2e/run.mjs`.

## Build the portable .exe and the installer

```
npm run tauri build
```

- Portable: `src-tauri/target/release/mapsmith.exe`
- Installer: `src-tauri/target/release/bundle/nsis/`

## Engine targets

| Target | Normal | Packed map | Naming |
|---|---|---|---|
| Unreal | DirectX | ORM: R AO · G Roughness · B Metallic | `T_{name}_BC`, `_N`, `_H`, `_AO`, `_C`, `_ORM` |
| Unity | OpenGL | Mask map: R Metallic · G AO · B Detail · A Smoothness | `{name}_Albedo`, `_Normal`, `_Height`, `_AO`, `_Curvature`, `_MaskMap` |
| Blender | OpenGL | ORM (glTF layout) | `{name}_basecolor`, `_normal`, `_height`, `_ao`, `_curvature`, `_orm` |
| Godot | OpenGL | ORM | `{name}_albedo`, `_normal`, `_height`, `_ao`, `_curvature`, `_orm` |

The naming template can be edited under Output → Naming template.

## Shortcuts

| Key | Action |
|---|---|
| Ctrl+O | Open a height map |
| Ctrl+E | Export |
| 0 | Source settings |
| 1–5 | Select Normal, Height, AO, Curvature, Packed |
| 6 | Select Albedo (photos) |
| V | Switch 3D / 2D view |
| C | Compare split (2D) |
| T | Tile 3×3 (2D) |

Number fields: drag the label sideways to scrub (hold Shift for fine steps),
double-click the label to reset to the preset value, or use the arrow keys.

## Project layout

```
index.html              landing page
app/index.html          the app (Forge layout)
src/landing.js/.css     landing page script and styles
src/io/zip.js           ZIP writer for browser exports
src/main.js             app logic and wiring
src/ui/schema.js        fields, defaults, engine targets, material presets
src/ui/controls.js      scrubbable number fields, segments, switches
src/gpu/shaders.js      WGSL compute shaders (normal, AO, curvature, blur)
src/gpu/processor.js    WebGPU pipeline, buffers, banded AO for big exports
src/preview/preview.js  three.js PBR preview
src/io/png.js           8/16-bit PNG encoder/decoder (no dependencies)
src/io/source.js        image loading (8/16-bit, float), grey detection, downsampling
src/io/height.js        built-in sample height map
src/photo/prep.js       de-light, make tileable, albedo
src/photo/bands.js      height from photos: detail bands, plateau, cavity, fast blurs
tests/unit/             unit tests (node --test)
tests/e2e/run.mjs       browser test of the built site
src/io/platform.js      bridge to the native side (dialogs, files, drag & drop)
src/export.js           map packing, naming, thumbnails
src-tauri/              Rust side: 16/32-bit decoding, file writing
```

## Sample photo credit

`public/samples/asphalt_02_diff_1k.jpg`: "Asphalt 02" by Rob Tuytel,
[Poly Haven](https://polyhaven.com/a/asphalt_02), CC0 (public domain).
