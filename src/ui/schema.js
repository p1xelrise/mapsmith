// Everything the UI can change, described once: fields, defaults, presets,
// engine targets. The inspector is built from these tables.

export const DEFAULT_PARAMS = {
  // source prep (CPU, before the GPU core)
  delight: 0.3,
  delightRadius: 0.25,
  tileable: false,
  tileWidth: 0.2,
  // height prep (affects every map)
  blur: 0,
  contrast: 1,
  level: 0,
  invert: false,
  seamless: false,
  // normal
  strength: 4,
  filter: 'sobel',
  normalFormat: 'dx',
  // ambient occlusion
  aoRadius: 16,
  aoDepth: 4,
  aoPower: 1.2,
  aoQuality: 'balanced',
  // curvature
  curvature: 1,
  // packed map values (constant until roughness-from-photo arrives)
  roughness: 0.6,
  metallic: 0,
  // scene / preview only
  model: 'sphere',
  displacement: 0.04,
  aoStrength: 1,
  tiling: 1,
  color: '#9a9a9a',
  autoRotate: false,
  spinLight: false,
};

// Params that change the prepared source (albedo + height field).
export const PREP_PARAMS = new Set(['delight', 'delightRadius', 'tileable', 'tileWidth']);

// Params that change GPU output; the rest only touch the preview or export.
export const GPU_PARAMS = new Set(['blur', 'contrast', 'level', 'invert', 'seamless', 'strength',
  'normalFormat', 'filter', 'aoRadius', 'aoDepth', 'aoPower', 'aoQuality', 'curvature']);

export const FIELDS = {
  delight: { label: 'De-light', type: 'range', min: 0, max: 1, step: 0.01 },
  delightRadius: { label: 'Light size', type: 'range', min: 0.05, max: 0.5, step: 0.01 },
  tileable: { label: 'Make tileable', hint: 'Blends the edges with a half-offset copy', type: 'toggle' },
  tileWidth: { label: 'Blend width', type: 'range', min: 0.05, max: 0.5, step: 0.01 },
  blur: { label: 'Blur / sharpen', type: 'range', min: -8, max: 8, step: 0.1 },
  contrast: { label: 'Contrast', type: 'range', min: 0, max: 3, step: 0.01 },
  level: { label: 'Level', type: 'range', min: -0.5, max: 0.5, step: 0.01 },
  invert: { label: 'Invert height', type: 'toggle' },
  seamless: { label: 'Seamless', hint: 'Edges wrap, so tileable inputs stay tileable', type: 'toggle' },
  strength: { label: 'Strength', type: 'range', min: 0, max: 20, step: 0.1 },
  filter: { label: 'Filter', type: 'segment', options: [['sobel', 'Sobel'], ['scharr', 'Scharr']] },
  normalFormat: { label: 'Format', type: 'segment', options: [['dx', 'DirectX'], ['gl', 'OpenGL']] },
  aoRadius: { label: 'Radius', type: 'range', min: 1, max: 64, step: 1 },
  aoDepth: { label: 'Depth', type: 'range', min: 0, max: 20, step: 0.1 },
  aoPower: { label: 'Power', type: 'range', min: 0.2, max: 4, step: 0.05 },
  aoQuality: { label: 'Quality', type: 'segment', options: [['fast', 'Fast'], ['balanced', 'Balanced'], ['high', 'High']] },
  curvature: { label: 'Strength', type: 'range', min: 0, max: 10, step: 0.1 },
  roughness: { label: 'Roughness', type: 'range', min: 0, max: 1, step: 0.01 },
  metallic: { label: 'Metallic', type: 'range', min: 0, max: 1, step: 0.01 },
  displacement: { label: 'Displacement', type: 'range', min: 0, max: 0.3, step: 0.005 },
  aoStrength: { label: 'AO amount', type: 'range', min: 0, max: 1, step: 0.01 },
  tiling: { label: 'Tiling', type: 'range', min: 1, max: 4, step: 1 },
  color: { label: 'Base color', type: 'color' },
  autoRotate: { label: 'Rotate model', type: 'toggle' },
  spinLight: { label: 'Orbit light', type: 'toggle' },
};

// Engine targets: one click sets normal format, packing and file naming.
export const ENGINES = {
  unreal: {
    label: 'Unreal',
    normalFormat: 'dx',
    packing: 'orm',
    template: 'T_{name}_{suffix}',
    suffix: { albedo: 'BC', normal: 'N', height: 'H', ao: 'AO', curvature: 'C', packed: 'ORM' },
  },
  unity: {
    label: 'Unity',
    normalFormat: 'gl',
    packing: 'mask',
    template: '{name}_{suffix}',
    suffix: { albedo: 'Albedo', normal: 'Normal', height: 'Height', ao: 'AO', curvature: 'Curvature', packed: 'MaskMap' },
  },
  blender: {
    label: 'Blender',
    normalFormat: 'gl',
    packing: 'orm',
    template: '{name}_{suffix}',
    suffix: { albedo: 'basecolor', normal: 'normal', height: 'height', ao: 'ao', curvature: 'curvature', packed: 'orm' },
  },
  godot: {
    label: 'Godot',
    normalFormat: 'gl',
    packing: 'orm',
    template: '{name}_{suffix}',
    suffix: { albedo: 'albedo', normal: 'normal', height: 'height', ao: 'ao', curvature: 'curvature', packed: 'orm' },
  },
};

export const PACKINGS = {
  orm: { label: 'ORM', detail: 'AO · Rough · Metal', channels: 3 },
  mask: { label: 'Mask map', detail: 'Metal · AO · Detail · Smooth', channels: 4 },
};

export const MAPS = [
  { id: 'albedo', label: 'Albedo', key: '6', photoOnly: true },
  { id: 'normal', label: 'Normal', key: '1' },
  { id: 'height', label: 'Height', key: '2' },
  { id: 'ao', label: 'Ambient occlusion', key: '3' },
  { id: 'curvature', label: 'Curvature', key: '4' },
  { id: 'packed', label: 'ORM', key: '5' },
];

export const DEFAULT_BITS = { albedo: 8, normal: 8, height: 16, ao: 8, curvature: 8, packed: 8 };

// Inspector layout per selected map.
export const INSPECTOR = {
  source: [
    { title: 'Lighting', photoOnly: true, note: 'Removes baked shadows and uneven light. Texture-site scans need little or none.', fields: ['delight', 'delightRadius'] },
    { title: 'Tiling', note: 'Most texture-site textures already tile: check with 2D → Tile 3×3 first.', fields: ['tileable', 'tileWidth'] },
  ],
  albedo: [{ title: null, note: 'The de-lit (and tiled) photo. Adjust it on the Source card.', fields: [] }],
  normal: [{ title: null, fields: ['strength', 'filter', 'normalFormat'] }],
  height: [{ title: 'Height prep', note: 'Affects every map.', fields: ['blur', 'contrast', 'level', 'invert', 'seamless'] }],
  ao: [{ title: null, fields: ['aoRadius', 'aoDepth', 'aoPower', 'aoQuality'] }],
  curvature: [{ title: null, fields: ['curvature'] }],
  packed: [{ title: null, note: 'Constant values for now; roughness from a photo comes in Phase 2b.', fields: ['roughness', 'metallic'] }],
};

export const SCENE_FIELDS = ['displacement', 'aoStrength', 'tiling', 'color', 'autoRotate', 'spinLight'];

// Material presets: starting points for common surfaces.
export const PRESETS = {
  Default: {},
  Brick: { strength: 4, blur: 0.5, contrast: 1, aoRadius: 16, aoDepth: 4, aoPower: 1.2, curvature: 1, roughness: 0.75, metallic: 0, seamless: true, color: '#9a6a52', filter: 'sobel' },
  Stone: { strength: 6, blur: 0.8, contrast: 1.2, aoRadius: 24, aoDepth: 6, aoPower: 1.4, curvature: 1.4, roughness: 0.8, metallic: 0, seamless: true, color: '#8c8a85', filter: 'sobel' },
  Wood: { strength: 2.5, blur: 0, contrast: 1, aoRadius: 8, aoDepth: 2, aoPower: 1, curvature: 0.8, roughness: 0.55, metallic: 0, color: '#8a6240', filter: 'scharr' },
  Fabric: { strength: 2, blur: -1.5, contrast: 1, aoRadius: 4, aoDepth: 2, aoPower: 1, curvature: 0.6, roughness: 0.9, metallic: 0, seamless: true, color: '#5a6a80', filter: 'scharr' },
  Metal: { strength: 1.5, blur: 0.3, contrast: 1, aoRadius: 6, aoDepth: 1.5, aoPower: 0.8, curvature: 1.2, roughness: 0.35, metallic: 1, color: '#b8b8bc', filter: 'sobel' },
  Concrete: { strength: 3, blur: 1, contrast: 1, aoRadius: 12, aoDepth: 3, aoPower: 1.1, curvature: 1, roughness: 0.85, metallic: 0, seamless: true, color: '#9b9b98', filter: 'sobel' },
  Tiles: { strength: 5, blur: 0.4, contrast: 1, aoRadius: 10, aoDepth: 5, aoPower: 1.3, curvature: 1.2, roughness: 0.3, metallic: 0, seamless: true, color: '#d8d4cc', filter: 'scharr' },
};

// Keys a preset may set (processing + material, never scene/camera).
export const PRESET_KEYS = ['blur', 'contrast', 'level', 'invert', 'seamless', 'strength', 'filter',
  'aoRadius', 'aoDepth', 'aoPower', 'aoQuality', 'curvature', 'roughness', 'metallic', 'color'];

export function decimals(step) {
  if (step >= 1) return 0;
  if (step >= 0.1) return 1;
  if (step >= 0.01) return 2;
  return 3;
}
