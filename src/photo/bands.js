/*
 * Height from a photo, by detail bands.
 *
 * Brightness alone makes poor height: colour patches (one brick redder than
 * the next) read as bumps, and fine grain swamps the shapes. So the luminance
 * is split into three frequency bands, each normalised and weighted on its own:
 *
 *   fine   = blur(σ 1)  - blur(σ 4)     grain, pores, scratches
 *   medium = blur(σ 4)  - blur(σ 16)    bricks' edges, cracks, wood grain
 *   large  = blur(σ 16) - blur(σ 128)   whole bricks, planks, stones
 *
 * (σ in pixels at 1024 px; every size scales with the image so the 1024 px
 * preview and the full-resolution export match.)
 *
 * Then two shaping controls:
 *   plateau  flattens the tops (brick faces, plank surfaces) with a soft knee
 *   cavity   sinks the dark gaps (mortar, plank seams, cracks) deeper
 * and "flatten" first removes large colour patches before the bands are made.
 *
 * Each blur is three passes of a running box sum per axis (Kovesi), which
 * approximates a Gaussian closely at a cost independent of its width.
 */

/** Box widths whose three passes approximate a Gaussian of `sigma`. */
function boxesForGauss(sigma, n = 3) {
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const mIdeal = (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
  const m = Math.round(mIdeal);
  const sizes = [];
  for (let i = 0; i < n; i++) sizes.push(i < m ? wl : wu);
  return sizes;
}

/** Edge index table for positions -r-1 .. len+r: wrap around, or mirror at the edges. */
function edgeTable(len, r, wrap) {
  const t = new Int32Array(len + 2 * r + 2);
  for (let j = -r - 1; j <= len + r; j++) {
    let m = j;
    if (wrap) m = ((j % len) + len) % len;
    else while (m < 0 || m >= len) m = m < 0 ? -m - 1 : 2 * len - m - 1;
    t[j + r + 1] = m;
  }
  return t;
}

/**
 * Running-sum box pass along rows. Each row is copied into a padded line
 * (wrapped or clamped) so the inner loop has no branches or index maths.
 */
function boxPassH(src, dst, w, h, r, wrap, pad) {
  const inv = 1 / (2 * r + 1);
  const t = edgeTable(w, r, wrap);
  const L = w + 2 * r + 2;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let j = 0; j < L; j++) pad[j] = src[row + t[j]];
    // pad[j] holds the pixel at x = j - r - 1
    let acc = 0;
    for (let j = 1; j <= 2 * r + 1; j++) acc += pad[j];
    for (let x = 0; x < w; x++) {
      dst[row + x] = acc * inv;
      acc += pad[x + 2 * r + 2] - pad[x + 1];
    }
  }
}

/**
 * Running-sum box pass along columns, done one whole row at a time with a
 * per-column accumulator, so memory is walked in order (cache-friendly).
 */
function boxPassV(src, dst, w, h, r, wrap, acc) {
  const inv = 1 / (2 * r + 1);
  const t = edgeTable(h, r, wrap);
  acc.fill(0);
  for (let j = -r; j <= r; j++) {
    const o = t[j + r + 1] * w;
    for (let x = 0; x < w; x++) acc[x] += src[o + x];
  }
  for (let y = 0; y < h; y++) {
    const out = y * w;
    for (let x = 0; x < w; x++) dst[out + x] = acc[x] * inv;
    const add = t[y + 2 * r + 2] * w; // row y + r + 1
    const sub = t[y + 1] * w;         // row y - r
    for (let x = 0; x < w; x++) acc[x] += src[add + x] - src[sub + x];
  }
}

function boxPass(src, dst, w, h, r, horizontal, wrap) {
  if (r < 1) { dst.set(src); return; }
  if (horizontal) boxPassH(src, dst, w, h, r, wrap, new Float32Array(w + 2 * r + 2));
  else boxPassV(src, dst, w, h, r, wrap, new Float64Array(w));
}

/** Gaussian-like blur of `a` (w x h). Returns a new array; `tmp` is reused scratch. */
export function blur(a, w, h, sigma, wrap, tmp) {
  const out = new Float32Array(a.length);
  if (sigma < 0.35) { out.set(a); return out; }
  tmp = tmp && tmp.length === a.length ? tmp : new Float32Array(a.length);
  const maxR = Math.floor((Math.min(w, h) - 1) / 2);
  const sizes = boxesForGauss(sigma).map((s) => Math.min(maxR, (s - 1) >> 1));
  let cur = a;
  for (const r of sizes) { boxPass(cur, tmp, w, h, r, true, wrap); boxPass(tmp, out, w, h, r, false, wrap); cur = out; }
  return out;
}

function areaDown(a, w, h, nw, nh) {
  const out = new Float32Array(nw * nh);
  const xs = new Int32Array(nw + 1), ys = new Int32Array(nh + 1);
  for (let x = 0; x <= nw; x++) xs[x] = Math.round((x * w) / nw);
  for (let y = 0; y <= nh; y++) ys[y] = Math.round((y * h) / nh);
  const row = new Float64Array(nw);
  for (let y = 0; y < nh; y++) {
    row.fill(0);
    for (let yy = ys[y]; yy < ys[y + 1]; yy++) {
      const o = yy * w;
      for (let x = 0; x < nw; x++) { let s = 0; for (let xx = xs[x]; xx < xs[x + 1]; xx++) s += a[o + xx]; row[x] += s; }
    }
    const rh = ys[y + 1] - ys[y];
    for (let x = 0; x < nw; x++) out[y * nw + x] = row[x] / (rh * (xs[x + 1] - xs[x]));
  }
  return out;
}

/** Bilinear upsample of a proxy (pixel centres aligned); wraps or clamps at the edges. */
function upsample(p, sw, sh, w, h, wrap) {
  const out = new Float32Array(w * h);
  const x0s = new Int32Array(w), x1s = new Int32Array(w), txs = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    let fx = ((x + 0.5) * sw) / w - 0.5;
    if (!wrap) fx = Math.min(sw - 1, Math.max(0, fx));
    const f = Math.floor(fx);
    txs[x] = fx - f;
    x0s[x] = wrap ? ((f % sw) + sw) % sw : f;
    x1s[x] = wrap ? (((f + 1) % sw) + sw) % sw : Math.min(sw - 1, f + 1);
  }
  for (let y = 0; y < h; y++) {
    let fy = ((y + 0.5) * sh) / h - 0.5;
    if (!wrap) fy = Math.min(sh - 1, Math.max(0, fy));
    const f = Math.floor(fy), ty = fy - f;
    const r0 = (wrap ? ((f % sh) + sh) % sh : f) * sw;
    const r1 = (wrap ? (((f + 1) % sh) + sh) % sh : Math.min(sh - 1, f + 1)) * sw;
    const o = y * w;
    for (let x = 0; x < w; x++) {
      const a = p[r0 + x0s[x]], b = p[r0 + x1s[x]], c = p[r1 + x0s[x]], d = p[r1 + x1s[x]];
      const tx = txs[x];
      out[o + x] = (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
    }
  }
  return out;
}

/**
 * Wide, smooth blurs (sigma well above a few pixels) are computed on a
 * smaller copy and scaled back up: the result is smooth, so nothing is lost,
 * and an 8K image costs about as much as a 1K one.
 */
export function smoothBlur(a, w, h, sigma, wrap) {
  const f = Math.min(16, Math.floor(sigma / 3));
  if (f < 2) return blur(a, w, h, sigma, wrap);
  const sw = Math.max(1, Math.round(w / f)), sh = Math.max(1, Math.round(h / f));
  const p = blur(areaDown(a, w, h, sw, sh), sw, sh, sigma / f, wrap);
  return upsample(p, sw, sh, w, h, wrap);
}

function stdOf(a) {
  let m = 0;
  for (let i = 0; i < a.length; i++) m += a[i];
  m /= a.length;
  let s = 0;
  for (let i = 0; i < a.length; i++) { const d = a[i] - m; s += d * d; }
  return Math.sqrt(s / a.length) || 1;
}

/** Low/high percentile via a 2048-bin histogram. */
function percentiles(a, lo, hi) {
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

export const BAND_DEFAULTS = { large: 0.5, medium: 1, fine: 0.4, plateau: 0.35, cavity: 0.3, flatten: 0.5 };

/**
 * Height field (0..1) from a luminance field.
 * @param y      Float32Array luminance, w*h
 * @param p      { large, medium, fine, plateau, cavity, flatten }
 * @param wrap   true when the image tiles (blurs wrap around the edges)
 */
export function bandHeight(y, w, h, p, wrap) {
  const k = Math.max(w, h) / 1024;
  const n = w * h;
  const tmp = new Float32Array(n);
  let src = y;

  // Flatten: take out large colour patches before splitting into bands.
  if (p.flatten > 0) {
    const loc = smoothBlur(y, w, h, 48 * k, wrap);
    let mean = 0;
    for (let i = 0; i < n; i++) mean += loc[i];
    mean /= n;
    src = new Float32Array(n);
    for (let i = 0; i < n; i++) src[i] = y[i] - p.flatten * (loc[i] - mean);
  }

  // Built one blur at a time so at most three full-size levels are alive (8K-friendly).
  const out = new Float32Array(n);
  const addBand = (a, b, weight) => {
    if (!weight) return;
    for (let i = 0; i < n; i++) tmp[i] = a[i] - b[i];
    const s = weight / stdOf(tmp);
    for (let i = 0; i < n; i++) out[i] += tmp[i] * s;
  };
  let g4 = smoothBlur(src, w, h, 4 * k, wrap);
  if (p.fine) addBand(blur(src, w, h, 1 * k, wrap, tmp), g4, p.fine);
  let g16 = smoothBlur(src, w, h, 16 * k, wrap);
  addBand(g4, g16, p.medium);
  g4 = null;
  if (p.large) addBand(g16, smoothBlur(src, w, h, 128 * k, wrap), p.large);
  g16 = null;

  // Map to 0..1: the top `plateau` share of the surface reaches the soft knee.
  const plateau = Math.min(0.9, Math.max(0, p.plateau));
  const [lo, hi] = percentiles(out, 0.01, 1 - Math.max(0.01, plateau));
  const scale = 1 / Math.max(hi - lo, 1e-6);
  // Soft knee + cavity curve, tabulated: v in [0, 4] -> height (beyond 4 the knee is flat).
  const knee = 0.8;
  const span = 1 - knee;
  const gamma = 1 + 2 * Math.max(0, p.cavity);
  const N = 8192, VMAX = 4;
  const lut = new Float32Array(N + 2);
  for (let j = 0; j <= N + 1; j++) {
    let v = (Math.min(j, N) / N) * VMAX;
    if (v > knee) v = knee + span * Math.tanh((v - knee) / span);
    lut[j] = Math.pow(v, gamma);
  }
  const ks = (scale * N) / VMAX;
  for (let i = 0; i < n; i++) {
    let f = (out[i] - lo) * ks;
    if (f <= 0) { out[i] = 0; continue; }
    if (f >= N) { out[i] = lut[N]; continue; }
    const j = f | 0;
    out[i] = lut[j] + (lut[j + 1] - lut[j]) * (f - j);
  }
  return out;
}
