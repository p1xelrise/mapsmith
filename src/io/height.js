import { decodePNG, isPNG } from './png.js';

/** Turn decoded pixels into a single-channel 0..1 height map. */
export function pixelsToHeight({ width, height, channels, bitDepth, data }) {
  const N = width * height;
  const out = new Float32Array(N);
  const max = bitDepth === 16 ? 65535 : 255;
  for (let i = 0; i < N; i++) {
    const o = i * channels;
    let v;
    if (channels <= 2) {
      v = data[o];
    } else {
      // Rec. 709 luma: an RGB height map is usually grey anyway.
      v = 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2];
    }
    out[i] = v / max;
  }
  return out;
}

/**
 * Browser-side loader. 8/16-bit PNG at full precision; other formats the
 * browser can decode (JPG, WebP, BMP) at 8-bit. TIFF/EXR need the desktop app.
 */
export async function heightFromFile(file) {
  const buffer = await file.arrayBuffer();
  if (isPNG(buffer)) {
    const png = await decodePNG(buffer);
    if (png) {
      return { width: png.width, height: png.height, bitDepth: png.bitDepth, data: pixelsToHeight(png) };
    }
  }
  if (/\.(tif|tiff|exr)$/i.test(file.name)) {
    throw new Error('TIFF and EXR files open in the desktop app (npm run tauri dev).');
  }
  const bitmap = await createImageBitmap(new Blob([buffer]), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  const img = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  bitmap.close();
  return {
    width: img.width,
    height: img.height,
    bitDepth: 8,
    data: pixelsToHeight({ width: img.width, height: img.height, channels: 4, bitDepth: 8, data: img.data }),
  };
}

/** Area-average downsample so the longest side is at most maxDim. */
export function downsample(src, w, h, maxDim) {
  if (Math.max(w, h) <= maxDim) return { data: src, width: w, height: h };
  const s = maxDim / Math.max(w, h);
  const nw = Math.max(1, Math.round(w * s));
  const nh = Math.max(1, Math.round(h * s));
  const out = new Float32Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    const y0 = Math.floor((y * h) / nh);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / nh));
    for (let x = 0; x < nw; x++) {
      const x0 = Math.floor((x * w) / nw);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / nw));
      let sum = 0;
      for (let yy = y0; yy < y1; yy++) {
        const row = yy * w;
        for (let xx = x0; xx < x1; xx++) sum += src[row + xx];
      }
      out[y * nw + x] = sum / ((y1 - y0) * (x1 - x0));
    }
  }
  return { data: out, width: nw, height: nh };
}

/**
 * A seamless 1024x1024 brick height map, so the app has something to show
 * before you load your own. All frequencies divide the tile, so it tiles.
 */
export function sampleBricks(size = 1024) {
  const out = new Float32Array(size * size);
  const rows = 8;
  const cols = 4;
  const bh = size / rows;
  const bw = size / cols;
  const mortar = size * 0.012;
  const bevel = size * 0.012;
  const TAU = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const r = Math.floor(y / bh);
    const offset = r % 2 ? bw / 2 : 0;
    const ly = y - r * bh;
    for (let x = 0; x < size; x++) {
      const sx = (x + offset) % size;
      const c = Math.floor(sx / bw);
      const lx = sx - c * bw;
      const edge = Math.min(lx, bw - lx, ly, bh - ly) - mortar / 2;
      let v;
      if (edge <= 0) {
        v = 0.18;
      } else {
        const t = Math.min(1, edge / bevel);
        v = 0.18 + 0.62 * Math.sin((t * Math.PI) / 2);
        // per-brick tilt and surface grain
        const seed = Math.sin((r * 13 + c * 7) * 12.9898) * 43758.5453;
        const rnd = seed - Math.floor(seed);
        v += (rnd - 0.5) * 0.08 * (lx / bw - 0.5);
      }
      const u = x / size, w = y / size;
      const grain =
        0.025 * Math.sin(TAU * (9 * u + 4 * w)) * Math.sin(TAU * (5 * u - 11 * w)) +
        0.015 * Math.sin(TAU * (31 * u + 17 * w)) * Math.cos(TAU * (23 * u - 29 * w)) +
        0.008 * Math.sin(TAU * (71 * u - 53 * w));
      out[y * size + x] = Math.min(1, Math.max(0, v + grain));
    }
  }
  return { width: size, height: size, bitDepth: 16, data: out };
}
