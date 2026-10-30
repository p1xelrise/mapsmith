import { encodePNG } from './io/png.js';
import { MAPS, PACKINGS } from './ui/schema.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Derive a clean texture name from a file name: "T_Bricks_H.png" -> "Bricks". */
export function baseNameFrom(file) {
  let n = file.replace(/\.[^.]+$/, '');
  n = n.replace(/^T_/i, '');
  n = n.replace(/[_\- ](h|height|heightmap|disp|displacement|d|bump)$/i, '');
  n = n.replace(/[^\w\-]+/g, '_');
  return n || 'Texture';
}

export function fileNameFor(template, name, suffix) {
  const t = template && template.includes('{suffix}') ? template : 'T_{name}_{suffix}';
  return t.replace(/\{name\}/g, name).replace(/\{suffix\}/g, suffix) + '.png';
}

/** Value 0..1 of one pixel of a single-channel map. */
function grayOf(id, res, i) {
  const src = id === 'height' ? res.heightMap : id === 'ao' ? res.ao : res.curvature;
  return clamp01(src[i]);
}

/**
 * Packed map channels for pixel i, 0..1.
 * ORM (Unreal, glTF, Godot, Blender): R = AO, G = roughness, B = metallic.
 * Unity HDRP mask map: R = metallic, G = AO, B = detail mask (on), A = smoothness.
 */
function packedOf(res, i, opts, out) {
  const ao = clamp01(res.ao[i]);
  if (opts.packing === 'mask') {
    out[0] = clamp01(opts.metallic); out[1] = ao; out[2] = 1; out[3] = 1 - clamp01(opts.roughness);
  } else {
    out[0] = ao; out[1] = clamp01(opts.roughness); out[2] = clamp01(opts.metallic); out[3] = 1;
  }
  return out;
}

/** Channel data for one map at 8 or 16 bits. */
export function mapPixels(id, res, opts, bits) {
  const N = res.width * res.height;
  const scale = bits === 16 ? 65535 : 255;
  const make = (n) => (bits === 16 ? new Uint16Array(n) : new Uint8Array(n));
  if (id === 'albedo') {
    const out = make(N * 3);
    const src = res.albedo; // RGB16, sRGB-encoded
    for (let i = 0; i < N * 3; i++) out[i] = bits === 16 ? src[i] : Math.min(255, (src[i] + 128) >> 8);
    return { channels: 3, data: out };
  }
  if (id === 'normal') {
    const out = make(N * 3);
    const src = res.normal; // RGBA16
    for (let i = 0; i < N; i++) {
      for (let c = 0; c < 3; c++) {
        const v = src[i * 4 + c];
        out[i * 3 + c] = bits === 16 ? v : Math.min(255, (v + 128) >> 8);
      }
    }
    return { channels: 3, data: out };
  }
  if (id === 'packed') {
    const ch = PACKINGS[opts.packing === 'mask' ? 'mask' : 'orm'].channels;
    const out = make(N * ch);
    const px = [0, 0, 0, 0];
    for (let i = 0; i < N; i++) {
      packedOf(res, i, opts, px);
      for (let c = 0; c < ch; c++) out[i * ch + c] = Math.round(px[c] * scale);
    }
    return { channels: ch, data: out };
  }
  const out = make(N);
  for (let i = 0; i < N; i++) out[i] = Math.round(grayOf(id, res, i) * scale);
  return { channels: 1, data: out };
}

/**
 * Encode the selected maps.
 * opts: {name, template, suffix:{id:suffix}, packing, bits:{id:8|16}, enabled:{id:bool}, roughness, metallic}
 * @returns {Promise<{name:string, bytes:Uint8Array}[]>}
 */
export async function buildExports(res, opts) {
  const files = [];
  for (const m of MAPS) {
    if (!opts.enabled[m.id]) continue;
    if (m.id === 'albedo' && !res.albedo) continue;
    const bits = opts.bits[m.id] === 16 ? 16 : 8;
    const { channels, data } = mapPixels(m.id, res, opts, bits);
    const bytes = await encodePNG({ width: res.width, height: res.height, channels, bitDepth: bits, data });
    files.push({ name: fileNameFor(opts.template, opts.name, opts.suffix[m.id]), bytes });
  }
  return files;
}

// ---- 8-bit RGBA for on-screen display -------------------------------------

function pixelRGB(id, res, i, opts, px, out, o) {
  if (id === 'albedo') {
    if (res.albedo) {
      out[o] = res.albedo[i * 3] >> 8;
      out[o + 1] = res.albedo[i * 3 + 1] >> 8;
      out[o + 2] = res.albedo[i * 3 + 2] >> 8;
    } else {
      out[o] = 40; out[o + 1] = 40; out[o + 2] = 44;
    }
  } else if (id === 'normal') {
    out[o] = res.normal[i * 4] >> 8;
    out[o + 1] = res.normal[i * 4 + 1] >> 8;
    out[o + 2] = res.normal[i * 4 + 2] >> 8;
  } else if (id === 'packed') {
    packedOf(res, i, opts, px);
    out[o] = px[0] * 255; out[o + 1] = px[1] * 255; out[o + 2] = px[2] * 255;
  } else {
    const v = grayOf(id, res, i) * 255;
    out[o] = v; out[o + 1] = v; out[o + 2] = v;
  }
  out[o + 3] = 255;
}

/** Full preview-resolution RGBA8. flipY = bottom-up rows (for WebGL textures). */
export function displayRGBA(id, res, opts, flipY = false) {
  const { width: w, height: h } = res;
  const out = new Uint8Array(w * h * 4);
  const px = [0, 0, 0, 0];
  for (let y = 0; y < h; y++) {
    const sy = flipY ? h - 1 - y : y;
    for (let x = 0; x < w; x++) pixelRGB(id, res, sy * w + x, opts, px, out, (y * w + x) * 4);
  }
  return out;
}

/** Small square thumbnail (centre crop, nearest sampling). */
export function thumbRGBA(id, res, opts, size) {
  const { width: w, height: h } = res;
  const side = Math.min(w, h);
  const x0 = Math.floor((w - side) / 2);
  const y0 = Math.floor((h - side) / 2);
  const out = new Uint8Array(size * size * 4);
  const px = [0, 0, 0, 0];
  for (let y = 0; y < size; y++) {
    const sy = y0 + Math.floor(((y + 0.5) * side) / size);
    for (let x = 0; x < size; x++) {
      const sx = x0 + Math.floor(((x + 0.5) * side) / size);
      pixelRGB(id, res, sy * w + sx, opts, px, out, (y * size + x) * 4);
    }
  }
  return out;
}
