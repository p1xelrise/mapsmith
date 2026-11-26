/*
 * Source preparation (CPU): turns a loaded image into
 *   - the height field the GPU core works on
 *   - the albedo (base colour) map, for photos
 *
 * Photo mode:   linearise -> de-light -> make tileable -> albedo (sRGB 16-bit)
 *                                                    \-> luminance -> height
 * Height mode:  luminance (or the single grey channel) -> make tileable -> height
 *
 * Every spatial setting is relative to image size, so the preview (1024 px)
 * and the full-resolution export give the same result.
 * Works one channel at a time to keep memory low on 8K images.
 */

import { bandHeight } from './bands.js';

const LUMA = [0.2126, 0.7152, 0.0722];

const srgbToLinear = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const linearToSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

// 4096-entry lookup for integer sources (16-bit precision is plenty for 12-bit steps)
const LIN_LUT = (() => {
  const t = new Float32Array(4097);
  for (let i = 0; i <= 4096; i++) t[i] = srgbToLinear(i / 4096);
  return t;
})();
function toLinearFast(v) { // v in 0..1
  const f = (v < 0 ? 0 : v > 1 ? 1 : v) * 4096;
  const i = f | 0;
  return i >= 4096 ? LIN_LUT[4096] : LIN_LUT[i] + (LIN_LUT[i + 1] - LIN_LUT[i]) * (f - i);
}

// Direct table for 16-bit integer sources: data value -> linear light.
let LIN16 = null;
function lin16() {
  if (!LIN16) {
    LIN16 = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) LIN16[i] = srgbToLinear(i / 65535);
  }
  return LIN16;
}

// Linear -> sRGB, indexed by sqrt(v) so the steep part near black gets most entries.
const SRGB_LUT = (() => {
  const t = new Float32Array(4097);
  for (let i = 0; i <= 4096; i++) { const r = i / 4096; t[i] = linearToSrgb(r * r); }
  return t;
})();
export function toSrgbFast(v) { // v in 0..1
  const f = Math.sqrt(v < 0 ? 0 : v > 1 ? 1 : v) * 4096;
  const i = f | 0;
  return i >= 4096 ? SRGB_LUT[4096] : SRGB_LUT[i] + (SRGB_LUT[i + 1] - SRGB_LUT[i]) * (f - i);
}

/** One channel of a source as Float32 0..1 (linear-light if asked). */
export function channel(src, c, linear, out) {
  const { width: w, height: h, channels: ch, data, max } = src;
  const n = w * h;
  out = out || new Float32Array(n);
  const cc = ch === 1 ? 0 : c;
  const inv = 1 / max;
  if (src.linear || !linear) {
    for (let i = 0; i < n; i++) out[i] = data[i * ch + cc] * inv;
  } else if (data instanceof Uint16Array && max === 65535) {
    const t = lin16();
    for (let i = 0, o = cc; i < n; i++, o += ch) out[i] = t[data[o]];
  } else {
    for (let i = 0; i < n; i++) out[i] = toLinearFast(data[i * ch + cc] * inv);
  }
  return out;
}

/** Luminance (Rec. 709) of a source, linear-light or display-encoded. One pass. */
export function luminance(src, linear) {
  if (src.channels === 1) return channel(src, 0, linear);
  const n = src.width * src.height;
  const out = new Float32Array(n);
  const d = src.data;
  const inv = 1 / src.max;
  const [kr, kg, kb] = LUMA;
  if (src.linear || !linear) {
    for (let i = 0, o = 0; i < n; i++, o += 3) out[i] = (kr * d[o] + kg * d[o + 1] + kb * d[o + 2]) * inv;
  } else if (d instanceof Uint16Array && src.max === 65535) {
    const t = lin16();
    for (let i = 0, o = 0; i < n; i++, o += 3) out[i] = kr * t[d[o]] + kg * t[d[o + 1]] + kb * t[d[o + 2]];
  } else {
    for (let i = 0, o = 0; i < n; i++, o += 3) {
      out[i] = kr * toLinearFast(d[o] * inv) + kg * toLinearFast(d[o + 1] * inv) + kb * toLinearFast(d[o + 2] * inv);
    }
  }
  return out;
}

// ---- Low-pass via a small proxy image ----------------------------------------

function areaDown(a, w, h, nw, nh) {
  const out = new Float32Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    const y0 = Math.floor((y * h) / nh), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / nh));
    for (let x = 0; x < nw; x++) {
      const x0 = Math.floor((x * w) / nw), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / nw));
      let s = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) s += a[yy * w + xx];
      out[y * nw + x] = s / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

function gauss1D(a, w, h, sigma, horizontal, wrap) {
  const r = Math.min(Math.ceil(sigma * 3), 4 * Math.max(w, h));
  const k = new Float32Array(2 * r + 1);
  let ks = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); ks += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= ks;
  const out = new Float32Array(w * h);
  const len = horizontal ? w : h;
  const idx = (j) => {
    if (wrap) return ((j % len) + len) % len;
    // mirror at the edges
    let m = j;
    while (m < 0 || m >= len) m = m < 0 ? -m - 1 : 2 * len - m - 1;
    return m;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let i = -r; i <= r; i++) {
      s += k[i + r] * (horizontal ? a[y * w + idx(x + i)] : a[idx(y + i) * w + x]);
    }
    out[y * w + x] = s;
  }
  return out;
}

function bilinearUp(a, sw, sh, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1, Math.max(0, ((y + 0.5) * sh) / h - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1, Math.max(0, ((x + 0.5) * sw) / w - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
      const top = a[y0 * sw + x0] * (1 - tx) + a[y0 * sw + x1] * tx;
      const bot = a[y1 * sw + x0] * (1 - tx) + a[y1 * sw + x1] * tx;
      out[y * w + x] = top * (1 - ty) + bot * ty;
    }
  }
  return out;
}

/** The smooth "lighting" layer on a <=128 px proxy: {p, sw, sh}. */
function lowPassProxy(a, w, h, radius, wrap) {
  const s = Math.min(1, 128 / Math.max(w, h));
  const sw = Math.max(1, Math.round(w * s)), sh = Math.max(1, Math.round(h * s));
  let p = areaDown(a, w, h, sw, sh);
  const sigma = Math.max(0.5, radius * Math.max(sw, sh));
  p = gauss1D(p, sw, sh, sigma, true, wrap);
  p = gauss1D(p, sw, sh, sigma, false, wrap);
  return { p, sw, sh };
}

/** Very smooth version of `a` (sigma = radius x longest side), at full size. */
export function lowPass(a, w, h, radius, wrap) {
  const { p, sw, sh } = lowPassProxy(a, w, h, radius, wrap);
  return bilinearUp(p, sw, sh, w, h);
}

/** Solve the 6x6 normal equations of a quadratic surface fit (Gauss-Jordan). */
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c];
    if (Math.abs(d) < 1e-12) return null;
    for (let k = c; k <= n; k++) M[c][k] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row) => row[n]);
}

/**
 * Lighting estimate on a <=128 px proxy, in log space:
 *   - a quadratic surface catches broad gradients and vignetting (no edge bias),
 *   - a Gaussian blur of what is left catches softer, local light patches.
 * Not used for wrap (tileable) sources: there the blur alone wraps cleanly.
 */
function lightingProxy(a, w, h, radius, wrap) {
  const s = Math.min(1, 128 / Math.max(w, h));
  const sw = Math.max(1, Math.round(w * s)), sh = Math.max(1, Math.round(h * s));
  const raw = areaDown(a, w, h, sw, sh);
  const L = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) L[i] = Math.log(Math.max(raw[i], 1e-4));
  let fit = new Float32Array(raw.length);
  if (!wrap) {
    const A = Array.from({ length: 6 }, () => new Array(6).fill(0));
    const b = new Array(6).fill(0);
    const basis = (u, v) => [1, u, v, u * u, u * v, v * v];
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      const f = basis((x + 0.5) / sw - 0.5, (y + 0.5) / sh - 0.5);
      const v = L[y * sw + x];
      for (let i = 0; i < 6; i++) { b[i] += f[i] * v; for (let j = 0; j < 6; j++) A[i][j] += f[i] * f[j]; }
    }
    const c = solve(A, b);
    if (c) {
      for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
        const f = basis((x + 0.5) / sw - 0.5, (y + 0.5) / sh - 0.5);
        let v = 0;
        for (let i = 0; i < 6; i++) v += c[i] * f[i];
        fit[y * sw + x] = v;
      }
    }
  }
  const res = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) res[i] = L[i] - fit[i];
  const sigma = Math.max(0.5, radius * Math.max(sw, sh));
  let r = gauss1D(res, sw, sh, sigma, true, wrap);
  r = gauss1D(r, sw, sh, sigma, false, wrap);
  const out = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = fit[i] + r[i]; // log lighting
  return { p: out, sw, sh };
}

/**
 * Per-pixel gain that evens out the lighting. amount 0 = off, 1 = full.
 * The gain is smooth, so it is computed on the proxy and scaled up.
 */
export function delightGain(lumLinear, w, h, amount, radius, wrap) {
  if (amount <= 0) return null;
  const { p, sw, sh } = lightingProxy(lumLinear, w, h, radius, wrap);
  let mean = 0;
  for (let i = 0; i < p.length; i++) mean += p[i];
  mean /= p.length;
  const g = new Float32Array(p.length);
  for (let i = 0; i < p.length; i++) {
    const v = Math.exp(amount * (mean - p[i]));
    g[i] = v < 0.25 ? 0.25 : v > 4 ? 4 : v;
  }
  return bilinearUp(g, sw, sh, w, h);
}

/**
 * Make a channel tileable: blend with a half-offset copy near the borders.
 * The variance-preserving blend avoids the washed-out look of a plain crossfade.
 * width = fraction of the half-size used for the blend (0.05..0.5).
 */
export function makeTileable(a, w, h, width, clampMax = 1, out) {
  const n = w * h;
  out = out || new Float32Array(n);
  const hx = Math.floor(w / 2), hy = Math.floor(h / 2);
  let mu = 0;
  for (let i = 0; i < n; i++) mu += a[i];
  mu /= n;
  const wd = Math.min(0.5, Math.max(0.02, width));
  // mask: 1 at the border, 0 in the middle; smoothstep over the last `wd` of the distance
  const edgeX = new Float32Array(w), edgeY = new Float32Array(h);
  for (let x = 0; x < w; x++) edgeX[x] = Math.min(x, w - 1 - x) / (w / 2);
  for (let y = 0; y < h; y++) edgeY[y] = Math.min(y, h - 1 - y) / (h / 2);
  // Blend weight and its variance correction, tabulated (mask values repeat a lot).
  const LUT_N = 1024;
  const mLut = new Float32Array(LUT_N + 1), dLut = new Float32Array(LUT_N + 1);
  for (let k = 0; k <= LUT_N; k++) {
    let m = k / LUT_N;
    m = m * m * (3 - 2 * m);
    mLut[k] = m;
    dLut[k] = 1 / Math.sqrt(m * m + (1 - m) * (1 - m));
  }
  out.set(a);
  for (let y = 0; y < h; y++) {
    const sy = (y + hy) % h;
    const ey = edgeY[y];
    for (let x = 0; x < w; x++) {
      const e = 1 - (edgeX[x] < ey ? edgeX[x] : ey);
      const t = (e - (1 - wd)) / wd;
      if (t <= 0) continue; // interior: unchanged
      const k = t >= 1 ? LUT_N : (t * LUT_N) | 0;
      const m = mLut[k];
      const i = y * w + x;
      const s = a[sy * w + ((x + hx) % w)];
      const v = (m * s + (1 - m) * a[i] - mu) * dLut[k] + mu;
      out[i] = v < 0 ? 0 : v > clampMax ? clampMax : v;
    }
  }
  return out;
}

/**
 * Does this image already tile? On a 128 px proxy (which averages out grain),
 * compares the step across the wrap-around edges with the step between the
 * edge pixels and their neighbours. ~1 = seamless; strong light gradients or
 * cropped photos score 2 and up.
 */
export function seamRatio(a, w, h) {
  const s = Math.min(1, 128 / Math.max(w, h));
  const nw = Math.max(3, Math.round(w * s)), nh = Math.max(3, Math.round(h * s));
  const p = areaDown(a, w, h, nw, nh);
  let seam = 0, near = 0;
  for (let y = 0; y < nh; y++) {
    const r = y * nw;
    seam += Math.abs(p[r] - p[r + nw - 1]);
    near += (Math.abs(p[r] - p[r + 1]) + Math.abs(p[r + nw - 2] - p[r + nw - 1])) / 2;
  }
  for (let x = 0; x < nw; x++) {
    seam += Math.abs(p[x] - p[(nh - 1) * nw + x]);
    near += (Math.abs(p[x] - p[nw + x]) + Math.abs(p[(nh - 2) * nw + x] - p[(nh - 1) * nw + x])) / 2;
  }
  return seam / Math.max(near, 1e-9);
}

/** Low/high percentile of an array via a 2048-bin histogram. */
export function percentiles(a, lo, hi) {
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < a.length; i++) { const v = a[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
  if (!(mx > mn)) return [mn, mn + 1e-6];
  const B = 2048;
  const hist = new Uint32Array(B);
  const k = (B - 1) / (mx - mn);
  for (let i = 0; i < a.length; i++) hist[((a[i] - mn) * k) | 0]++;
  const find = (p) => {
    const target = p * a.length;
    let acc = 0;
    for (let b = 0; b < B; b++) { acc += hist[b]; if (acc >= target) return mn + b / k; }
    return mx;
  };
  return [find(lo), find(hi)];
}

function normalize(a, lo, hi) {
  const s = 1 / Math.max(hi - lo, 1e-6);
  for (let i = 0; i < a.length; i++) { const v = (a[i] - lo) * s; a[i] = v < 0 ? 0 : v > 1 ? 1 : v; }
  return a;
}

/**
 * Prepare a source.
 * @param src   source (see io/source.js), any resolution
 * @param p     params: delight, delightRadius, tileable, tileWidth,
 *              detailLarge, detailMedium, detailFine, plateau, cavity, flatten, bandsForHeight
 * @param mode  'photo' | 'height'
 * @returns {{height: Float32Array, albedo: Uint16Array|null, width, height}}
 */
export function prepare(src, p, mode) {
  const { width: w, height: h } = src;
  const n = w * h;
  const tile = !!p.tileable;
  const tw = p.tileWidth;

  if (mode !== 'photo') {
    let hgt = src.channels === 1 ? channel(src, 0, false) : luminance(src, false);
    if (src.linear) { const [lo, hi] = percentiles(hgt, 0, 1); normalize(hgt, lo, hi); }
    if (tile) hgt = makeTileable(hgt, w, h, tw, 1);
    // Detail bands are optional for height maps (they reshape an artist's map).
    if (p.bandsForHeight) hgt = bandHeight(hgt, w, h, bandParams(p), tile || seamRatio(hgt, w, h) < 2);
    return { width: w, height: h, heightField: hgt, albedo: null };
  }

  // Photo: lighting is estimated on linear luminance. If the source already
  // tiles, the estimate wraps too, so de-lighting never adds a seam.
  let gain = null;
  let tilesAlready = false;
  if (p.delight > 0 || !tile) {
    const lum = luminance(src, true);
    tilesAlready = seamRatio(lum, w, h) < 2;
    if (p.delight > 0) gain = delightGain(lum, w, h, p.delight, p.delightRadius, tilesAlready);
  }
  const albedo = new Uint16Array(n * 3);
  const yOut = new Float32Array(n);
  const buf = new Float32Array(n);             // reused for each channel
  const tbuf = tile ? new Float32Array(n) : null;
  for (let c = 0; c < 3; c++) {
    let v = channel(src, c, true, buf);
    if (gain) for (let i = 0; i < n; i++) v[i] *= gain[i];
    if (tile) v = makeTileable(v, w, h, tw, 1, tbuf);
    const k = LUMA[c];
    for (let i = 0, o = c; i < n; i++, o += 3) {
      const lin = v[i] > 1 ? 1 : v[i];
      yOut[i] += k * lin;
      albedo[o] = (toSrgbFast(lin) * 65535 + 0.5) | 0;
    }
  }
  // Height from the (de-lit, tiled) luminance by detail bands, plateau and cavity.
  for (let i = 0; i < n; i++) yOut[i] = toSrgbFast(yOut[i]);
  const heightField = bandHeight(yOut, w, h, bandParams(p), tile || tilesAlready);
  return { width: w, height: h, heightField, albedo };
}

function bandParams(p) {
  return {
    large: p.detailLarge, medium: p.detailMedium, fine: p.detailFine,
    plateau: p.plateau, cavity: p.cavity, flatten: p.flatten,
  };
}
