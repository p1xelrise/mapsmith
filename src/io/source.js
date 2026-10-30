import { decodePNG, isPNG } from './png.js';

/*
 * A "source" is the loaded image before any processing:
 *   { width, height, bitDepth, channels: 1|3, linear: bool, max, data }
 *   data: interleaved channels; Uint16Array (max 65535) for integer files,
 *         Float32Array (max 1, linear light, may exceed 1) for EXR/HDR.
 *   Integer data is display-encoded (sRGB) as stored in the file.
 */

/** Collapse an RGB source whose channels are equal into one channel (grey height maps saved as RGB). */
export function collapseGray(src) {
  if (src.channels !== 3) return src;
  const d = src.data;
  const n = src.width * src.height;
  const tol = src.max * (2 / 255);
  const step = Math.max(1, Math.floor(n / 50000));
  for (let i = 0; i < n; i += step) {
    const o = i * 3;
    if (Math.abs(d[o] - d[o + 1]) > tol || Math.abs(d[o] - d[o + 2]) > tol) return src;
  }
  const out = new d.constructor(n);
  for (let i = 0; i < n; i++) out[i] = d[i * 3 + 1];
  return { ...src, channels: 1, data: out };
}

function fromPixels({ width, height, channels, bitDepth, data }) {
  // channels: 1 gray, 2 gray+alpha, 3 rgb, 4 rgba
  const n = width * height;
  const scale = bitDepth === 16 ? 1 : 257;
  const outCh = channels <= 2 ? 1 : 3;
  const out = new Uint16Array(n * outCh);
  for (let i = 0; i < n; i++) {
    const o = i * channels;
    if (outCh === 1) out[i] = data[o] * scale;
    else { out[i * 3] = data[o] * scale; out[i * 3 + 1] = data[o + 1] * scale; out[i * 3 + 2] = data[o + 2] * scale; }
  }
  return { width, height, bitDepth, channels: outCh, linear: false, max: 65535, data: out };
}

/**
 * Browser-side loader. 8/16-bit PNG at full precision; other formats the
 * browser can decode (JPG, WebP, BMP) at 8-bit. TIFF/EXR need the desktop app.
 */
export async function sourceFromFile(file) {
  const buffer = await file.arrayBuffer();
  if (isPNG(buffer)) {
    const png = await decodePNG(buffer);
    if (png) return collapseGray(fromPixels(png));
  }
  if (/\.(tif|tiff|exr)$/i.test(file.name)) {
    throw new Error('TIFF and EXR need the desktop app (coming soon). For now, save the file as a 16-bit PNG.');
  }
  const bitmap = await createImageBitmap(new Blob([buffer]), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  const img = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  bitmap.close();
  return collapseGray(fromPixels({ width: img.width, height: img.height, channels: 4, bitDepth: 8, data: img.data }));
}

/** Wrap a 0..1 Float32 height field as a one-channel source. */
export function sourceFromHeight({ width, height, bitDepth, data }) {
  const out = new Uint16Array(width * height);
  for (let i = 0; i < out.length; i++) out[i] = Math.round(Math.min(1, Math.max(0, data[i])) * 65535);
  return { width, height, bitDepth: bitDepth || 16, channels: 1, linear: false, max: 65535, data: out };
}

/**
 * Area-average downsample to longest side <= maxDim.
 * Returns a normalised source: Float32 data, max 1 (linear float sources keep values > 1).
 */
export function downsampleSource(src, maxDim) {
  const { width: w, height: h, channels: ch, data, max } = src;
  const s = Math.min(1, maxDim / Math.max(w, h));
  const nw = Math.max(1, Math.round(w * s));
  const nh = Math.max(1, Math.round(h * s));
  const out = new Float32Array(nw * nh * ch);
  const inv = 1 / max;
  if (nw === w && nh === h) {
    for (let i = 0; i < out.length; i++) out[i] = data[i] * inv;
  } else {
    const acc = new Float64Array(ch);
    for (let y = 0; y < nh; y++) {
      const y0 = Math.floor((y * h) / nh);
      const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / nh));
      for (let x = 0; x < nw; x++) {
        const x0 = Math.floor((x * w) / nw);
        const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / nw));
        acc.fill(0);
        for (let yy = y0; yy < y1; yy++) {
          let o = (yy * w + x0) * ch;
          for (let xx = x0; xx < x1; xx++) for (let c = 0; c < ch; c++) acc[c] += data[o++];
        }
        const k = inv / ((y1 - y0) * (x1 - x0));
        const oo = (y * nw + x) * ch;
        for (let c = 0; c < ch; c++) out[oo + c] = acc[c] * k;
      }
    }
  }
  return { width: nw, height: nh, bitDepth: src.bitDepth, channels: ch, linear: src.linear, max: 1, data: out };
}

/** RGBA8 for display (thumbnails, compare view). Float sources get a simple tone map. */
export function sourceRGBA(src, size) {
  const { width: w, height: h, channels: ch, data, max, linear } = src;
  const sw = size ? size : w;
  const sh = size ? size : h;
  const side = size ? Math.min(w, h) : 0;
  const x0 = size ? Math.floor((w - side) / 2) : 0;
  const y0 = size ? Math.floor((h - side) / 2) : 0;
  const out = new Uint8Array(sw * sh * 4);
  const enc = (v) => {
    v /= max;
    if (linear) { v = v / (1 + v); v = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; }
    return Math.max(0, Math.min(255, Math.round(v * 255)));
  };
  for (let y = 0; y < sh; y++) {
    const sy = size ? y0 + Math.floor(((y + 0.5) * side) / size) : y;
    for (let x = 0; x < sw; x++) {
      const sx = size ? x0 + Math.floor(((x + 0.5) * side) / size) : x;
      const i = (sy * w + sx) * ch;
      const o = (y * sw + x) * 4;
      if (ch === 1) { const v = enc(data[i]); out[o] = v; out[o + 1] = v; out[o + 2] = v; }
      else { out[o] = enc(data[i]); out[o + 1] = enc(data[i + 1]); out[o + 2] = enc(data[i + 2]); }
      out[o + 3] = 255;
    }
  }
  return out;
}
