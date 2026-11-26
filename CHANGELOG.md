# Changelog

## 0.4.0 · 26 Nov 2026 · height from photos

- Height from photos by detail bands: Large shapes, Medium detail and Fine grain, each weighted on its own
- Shape controls: Plateau flattens raised tops, Cavity sinks mortar, seams and cracks, Flatten colour stops colour patches reading as bumps
- Height maps can opt in to the same controls with "Use detail bands"; otherwise they pass through unchanged
- Presets tuned for photos, plus a new Asphalt preset. Against the creators' own height maps, brick scores 0.78 (plain brightness 0.77) and wood 0.33 (0.32); presets were also judged by eye so wood knots don't turn into holes
- Fast blurs: three running box sums per axis, with wide blurs on a smaller copy, so band height takes about 0.1 s at 1024 px
- Automatic tests on every push: 21 unit tests and a browser test of the built site on a software GPU; the live site only updates when they pass
- `?preview=512` (or 256) lowers the live editing size for slower graphics cards

## 0.3.0 · 30 Oct 2026 · first public web release

- Photo input: colour photos produce an albedo map; greyscale height maps are detected automatically
- Source card with de-light and make tileable
- Albedo export, named per engine (`_BC`, `_Albedo`, `_basecolor`, `_albedo`)
- Web version on GitHub Pages with a landing page; browser exports arrive as one ZIP
- Built-in sample photo (Poly Haven Asphalt 02, CC0)
- The 3D preview pauses while the 2D view is open

## 0.2.0 · 29 Oct 2026

- Renamed to Mapsmith, with the Forge interface: map stack, viewport, inspector
- Engine targets for Unreal, Unity, Blender and Godot
- Material presets, compare split and 3×3 tiling check

## 0.1.0 · 29 Oct 2026

- GPU height-to-normal, AO, curvature and displacement, 3D preview, PNG export
