// Engine naming, channel packing and the settings tables.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildExports, mapPixels, fileNameFor, baseNameFrom } from '../../src/export.js';
import { decodePNG } from '../../src/io/png.js';
import { ENGINES, PRESETS, PRESET_KEYS, FIELDS, INSPECTOR, SCENE_FIELDS, DEFAULT_PARAMS, MAPS, PREP_PARAMS } from '../../src/ui/schema.js';

const W = 8, H = 4, N = W * H;
const result = {
  width: W, height: H,
  normal: new Uint16Array(N * 4).fill(32768),
  heightMap: new Float32Array(N).fill(0.25),
  ao: new Float32Array(N).fill(0.8),
  curvature: new Float32Array(N).fill(0.5),
  albedo: new Uint16Array(N * 3).fill(40000),
};
const ab = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);

test('every engine exports six correctly named, valid PNGs', async () => {
  const expected = {
    unreal: ['T_Rock_BC', 'T_Rock_N', 'T_Rock_H', 'T_Rock_AO', 'T_Rock_C', 'T_Rock_ORM'],
    unity: ['Rock_Albedo', 'Rock_Normal', 'Rock_Height', 'Rock_AO', 'Rock_Curvature', 'Rock_MaskMap'],
    blender: ['Rock_basecolor', 'Rock_normal', 'Rock_height', 'Rock_ao', 'Rock_curvature', 'Rock_orm'],
    godot: ['Rock_albedo', 'Rock_normal', 'Rock_height', 'Rock_ao', 'Rock_curvature', 'Rock_orm'],
  };
  for (const [key, e] of Object.entries(ENGINES)) {
    const files = await buildExports(result, {
      name: 'Rock', template: e.template, suffix: e.suffix, packing: e.packing,
      bits: { albedo: 8, normal: 8, height: 16, ao: 8, curvature: 8, packed: 8 },
      enabled: Object.fromEntries(MAPS.map((m) => [m.id, true])), roughness: 0.6, metallic: 0.2,
    });
    assert.deepEqual(files.map((f) => f.name), expected[key].map((n) => `${n}.png`), key);
    const height = await decodePNG(ab(files[2].bytes));
    assert.equal(height.bitDepth, 16, `${key} height is 16-bit`);
    assert.equal(height.data[0], Math.round(0.25 * 65535));
  }
});

test('ORM packs R=AO, G=roughness, B=metallic', () => {
  const { channels, data } = mapPixels('packed', result, { packing: 'orm', roughness: 0.6, metallic: 0.2 }, 8);
  assert.equal(channels, 3);
  assert.deepEqual(Array.from(data.slice(0, 3)), [204, 153, 51]);
});

test('Unity mask map packs R=metallic, G=AO, B=detail, A=smoothness', () => {
  const { channels, data } = mapPixels('packed', result, { packing: 'mask', roughness: 0.6, metallic: 0.2 }, 8);
  assert.equal(channels, 4);
  assert.deepEqual(Array.from(data.slice(0, 4)), [51, 204, 255, 102]);
});

test('albedo is left out when there is no photo', async () => {
  const files = await buildExports({ ...result, albedo: null }, {
    name: 'X', template: 'T_{name}_{suffix}', suffix: ENGINES.unreal.suffix, packing: 'orm',
    bits: { albedo: 8, normal: 8, height: 16, ao: 8, curvature: 8, packed: 8 },
    enabled: Object.fromEntries(MAPS.map((m) => [m.id, true])), roughness: 0.6, metallic: 0,
  });
  assert.ok(!files.some((f) => f.name.endsWith('_BC.png')));
  assert.equal(files.length, 5);
});

test('texture names are cleaned from file names', () => {
  assert.equal(baseNameFrom('T_OldBricks_H.png'), 'OldBricks');
  assert.equal(baseNameFrom('rock wall-height.tif'), 'rock_wall');
  assert.equal(fileNameFor('{name}_{suffix}', 'Rock', 'MaskMap'), 'Rock_MaskMap.png');
  assert.equal(fileNameFor('no placeholders', 'Rock', 'N'), 'T_Rock_N.png', 'falls back to the default template');
});

test('presets only set allowed keys, within each field range', () => {
  for (const [name, preset] of Object.entries(PRESETS)) {
    for (const [k, v] of Object.entries(preset)) {
      assert.ok(PRESET_KEYS.includes(k), `${name}.${k} is a preset key`);
      const f = FIELDS[k];
      if (f && f.type === 'range') assert.ok(v >= f.min && v <= f.max, `${name}.${k}=${v} in range`);
    }
  }
});

test('every inspector field has a definition and a default', () => {
  const fields = [...Object.values(INSPECTOR).flatMap((s) => s.flatMap((x) => x.fields)), ...SCENE_FIELDS];
  for (const f of fields) {
    assert.ok(FIELDS[f], `${f} has a field definition`);
    assert.ok(f in DEFAULT_PARAMS, `${f} has a default`);
  }
  for (const m of MAPS) assert.ok(INSPECTOR[m.id], `${m.id} has an inspector layout`);
  for (const k of ['detailLarge', 'detailMedium', 'detailFine', 'plateau', 'cavity', 'flatten']) {
    assert.ok(PREP_PARAMS.has(k), `${k} re-runs the source prep`);
  }
});
