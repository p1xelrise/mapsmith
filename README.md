# Mapsmith

**One photo in, every map out.** Mapsmith turns a texture photo or height map into
albedo, normal, height, ambient occlusion, curvature and packed ORM maps, ready for
Unreal, Unity, Blender and Godot.

**[Open Mapsmith in your browser](https://p1xelrise.github.io/mapsmith/app/)** ·
[About](https://p1xelrise.github.io/mapsmith/) · [Support it, pay what you want](https://p1xelrise.gumroad.com/l/mapsmith) · Windows app coming soon

![A brick wall as six slices: photo, albedo, normal, height, ambient occlusion and curvature](docs/hero-strip.jpg)

## Features

- **Photo or height map in.** Colour photos give an albedo map plus everything else;
  greyscale height maps are detected automatically.
- **Engine targets.** One click sets the normal format (DirectX or OpenGL), channel
  packing (ORM or Unity's HDRP mask map) and file names for Unreal, Unity, Blender or Godot.
- **Live 3D preview** on a sphere, cube, plane or cylinder, with displacement and your own HDRI.
- **Height from photos** by detail bands (large shapes, medium detail, fine grain) with
  plateau and cavity controls, so bricks stand up and mortar sinks in.
- **De-light and make tileable** for photos with uneven light or visible seams.
- **Material presets** for brick, stone, wood, asphalt, fabric, metal, concrete and tiles, plus your own.
- **Full-resolution export** with 16-bit height, as one ZIP.
- **Private.** Everything runs on your graphics card, in your browser. Images are never uploaded.

![The Mapsmith app](docs/app.jpg)

## Requirements

Chrome or Edge 113 or newer, with a WebGPU-capable graphics card. 8 and 16-bit PNG, JPG
and WebP open in the browser; TIFF and EXR will open in the upcoming Windows app.

## Engine targets

| Engine | Normal | Packed map | File names |
|---|---|---|---|
| Unreal | DirectX | ORM: R occlusion · G roughness · B metallic | `T_{name}_BC`, `_N`, `_H`, `_AO`, `_C`, `_ORM` |
| Unity | OpenGL | Mask map: R metallic · G occlusion · B detail · A smoothness | `{name}_Albedo`, `_Normal`, `_Height`, `_AO`, `_Curvature`, `_MaskMap` |
| Blender | OpenGL | ORM (glTF layout) | `{name}_basecolor`, `_normal`, `_height`, `_ao`, `_curvature`, `_orm` |
| Godot | OpenGL | ORM | `{name}_albedo`, `_normal`, `_height`, `_ao`, `_curvature`, `_orm` |

## Shortcuts

| Key | Action |
|---|---|
| Ctrl+O | Open a texture |
| Ctrl+E | Export |
| 0 | Source settings |
| 1–5 | Normal, Height, AO, Curvature, Packed |
| 6 | Albedo (photos) |
| V | Switch 3D / 2D |
| C | Compare split (2D) |
| T | Tile 3×3 (2D) |

Drag a setting's label sideways to scrub its value (Shift for fine steps); double-click it to reset.
On a slower graphics card, add `?preview=512` to the app's address to edit at a lower resolution
(exports stay full size).

## Roadmap

- Roughness map from the photo
- Windows desktop app with automatic updates, TIFF and EXR support

## Contributing and feedback

Bug reports and ideas are welcome in [Issues](https://github.com/p1xelrise/mapsmith/issues).
To run Mapsmith locally, run the tests or build the desktop app, see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).
Every push runs the tests on GitHub; the live site only updates when they pass.

## License and credits

Mapsmith is released under the [MIT license](LICENSE).

- Sample photo `public/samples/asphalt_02_diff_1k.jpg`: "Asphalt 02" by Rob Tuytel,
  [Poly Haven](https://polyhaven.com/a/asphalt_02), CC0.
- Brick reference texture in the screenshots: three.js examples.
- 3D preview built with [three.js](https://threejs.org); fonts Inter and Space Grotesk (SIL Open Font License).
