// Source prep (de-light, make tileable) and height from photos (detail bands).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepare, luminance, lowPass, seamRatio, makeTileable } from '../../src/photo/prep.js';
import { blur, smoothBlur, bandHeight, BAND_DEFAULTS } from '../../src/photo/bands.js';
import { DEFAULT_PARAMS } from '../../src/ui/schema.js';

// A seeded random generator, so every run sees the same "photos".
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/** A tileable, brick-like test photo: a grid of blocks with grain, as 16-bit sRGB RGB. */
function brickPhoto(w, h, seed = 1) {
  const r = rng(seed);
  const data = new Uint16Array(w * h * 3);
  const bw = w / 8, bh = h / 16;
  const tint = Array.from({ length: 256 }, () => 0.8 + 0.4 * r());
  for (let y = 0; y < h; y++) {
    const row = Math.floor(y / bh);
    const off = row % 2 ? bw / 2 : 0;
    for (let x = 0; x < w; x++) {
      const sx = (x + off) % w;
      const col = Math.floor(sx / bw);
      const lx = sx - col * bw, ly = y - row * bh;
      const mortar = lx < 2 || ly < 2;
      const t = tint[(row * 8 + col) & 255];
      const g = (r() - 0.5) * 0.08;
      const base = mortar ? 0.32 : 0.55 * t;
      const o = (y * w + x) * 3;
      data[o] = Math.round(Math.min(1, Math.max(0, base * 1.25 + g)) * 65535);
      data[o + 1] = Math.round(Math.min(1, Math.max(0, base * 0.8 + g)) * 65535);
      data[o + 2] = Math.round(Math.min(1, Math.max(0, base * 0.6 + g)) * 65535);
    }
  }
  return { width: w, height: h, channels: 3, linear: false, max: 65535, bitDepth: 16, data };
}

const params = (over = {}) => ({ ...DEFAULT_PARAMS, ...over });

/** Multiply a photo by a strong left-to-right light ramp (in linear light). */
function withLightRamp(src) {
  const { width: w, height: h, data } = src;
  const out = new Uint16Array(data.length);
  const toLin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const toEnc = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const light = 0.35 + 1.1 * (x / w);
    for (let c = 0; c < 3; c++) {
      const o = (y * w + x) * 3 + c;
      out[o] = Math.round(Math.min(1, toEnc(toLin(data[o] / 65535) * light)) * 65535);
    }
  }
  return { ...src, data: out };
}

function lightSpread(src) {
  const y = luminance(src, true);
  const lo = lowPass(y, src.width, src.height, 0.12, false);
  let m = 0; for (const v of lo) m += v; m /= lo.length;
  let s = 0; for (const v of lo) s += (v - m) ** 2;
  return Math.sqrt(s / lo.length) / m;
}
const asSource = (prep) => ({ width: prep.width, height: prep.height, channels: 3, linear: false, max: 65535, data: prep.albedo });

test('de-light removes most of a strong lighting gradient', () => {
  const photo = brickPhoto(256, 256);
  const lit = withLightRamp(photo);
  const before = lightSpread(lit);
  const truth = lightSpread(photo);
  const after = lightSpread(asSource(prepare(lit, params({ delight: 1 }), 'photo')));
  const removed = (before - after) / (before - truth);
  assert.ok(removed > 0.8, `removed ${(removed * 100).toFixed(0)}% of the added lighting`);
});

test('de-light at 0 leaves the albedo identical to the photo', () => {
  const photo = brickPhoto(128, 128);
  const prep = prepare(photo, params({ delight: 0 }), 'photo');
  let worst = 0;
  for (let i = 0; i < photo.data.length; i++) worst = Math.max(worst, Math.abs(prep.albedo[i] - photo.data[i]));
  assert.ok(worst <= 64, `max change ${worst} of 65535`);
});

test('the tiling detector tells tiling photos from cropped or lit ones', () => {
  const photo = brickPhoto(256, 256);
  const yT = luminance(photo, true);
  assert.ok(seamRatio(yT, 256, 256) < 2, 'tileable brick photo detected as tiling');
  const lit = withLightRamp(photo);
  assert.ok(seamRatio(luminance(lit, true), 256, 256) > 2, 'lit photo detected as not tiling');
});

test('make tileable removes a seam', () => {
  const w = 200, h = 160, r = rng(7);
  const a = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[y * w + x] = 0.2 + 0.6 * (x / w) + 0.05 * r();
  const seam = (v) => { let s = 0; for (let y = 0; y < h; y++) s += Math.abs(v[y * w] - v[y * w + w - 1]); return s / h; };
  const t = makeTileable(a, w, h, 0.25, 1);
  assert.ok(seam(a) > 0.4, 'the input really has a seam');
  assert.ok(seam(t) < 0.06, `seam after: ${seam(t).toFixed(3)}`);
});

test('fast blur equals a naive box blur, with wrapped or mirrored edges', () => {
  const naive = (a, w, h, r, horizontal, wrap) => {
    const out = new Float32Array(a.length), len = horizontal ? w : h;
    const idx = (j) => { if (wrap) return ((j % len) + len) % len; let m = j; while (m < 0 || m >= len) m = m < 0 ? -m - 1 : 2 * len - m - 1; return m; };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += horizontal ? a[y * w + idx(x + k)] : a[idx(y + k) * w + x];
      out[y * w + x] = s / (2 * r + 1);
    }
    return out;
  };
  const boxes = (sigma) => {
    const wIdeal = Math.sqrt(4 * sigma * sigma + 1); let wl = Math.floor(wIdeal); if (wl % 2 === 0) wl--;
    const m = Math.round((12 * sigma * sigma - 3 * wl * wl - 12 * wl - 9) / (-4 * wl - 4));
    return [0, 1, 2].map((i) => (i < m ? wl : wl + 2));
  };
  const r = rng(3);
  for (const [w, h] of [[37, 23], [50, 81]]) for (const wrap of [true, false]) for (const sigma of [0.8, 3, 7]) {
    const a = new Float32Array(w * h).map(() => r());
    const maxR = Math.floor((Math.min(w, h) - 1) / 2);
    let ref = a;
    for (const s of boxes(sigma)) { const rr = Math.min(maxR, (s - 1) >> 1); ref = naive(naive(ref, w, h, rr, true, wrap), w, h, rr, false, wrap); }
    const got = blur(a, w, h, sigma, wrap);
    for (let i = 0; i < a.length; i++) assert.ok(Math.abs(got[i] - ref[i]) < 1e-5, `w${w} h${h} wrap ${wrap} sigma ${sigma}`);
  }
});

test('wide blurs on a small copy stay within 6% of the full blur', () => {
  const photo = brickPhoto(512, 512);
  const y = luminance(photo, false);
  for (const sigma of [16, 48, 128]) for (const wrap of [true, false]) {
    const a = blur(y, 512, 512, sigma, wrap), b = smoothBlur(y, 512, 512, sigma, wrap);
    let mn = Infinity, mx = -Infinity, d = 0;
    for (let i = 0; i < a.length; i++) { mn = Math.min(mn, a[i]); mx = Math.max(mx, a[i]); d = Math.max(d, Math.abs(a[i] - b[i])); }
    assert.ok(d / (mx - mn) < 0.06, `sigma ${sigma} wrap ${wrap}: ${(100 * d / (mx - mn)).toFixed(1)}%`);
  }
});

test('band height is 0..1 and puts mortar below the bricks', () => {
  const photo = brickPhoto(256, 256);
  const prep = prepare(photo, params({ detailLarge: 0, plateau: 0.6, cavity: 0.5 }), 'photo');
  let mortar = 0, mn = 0, brick = 0, nb = 0;
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const v = prep.heightField[y * 256 + x];
    assert.ok(v >= 0 && v <= 1);
    const row = Math.floor(y / 16), sx = (x + (row % 2 ? 16 : 0)) % 256;
    const lx = sx % 32, ly = y % 16;
    if (lx < 2 || ly < 2) { mortar += v; mn++; } else if (lx > 6 && lx < 26 && ly > 5 && ly < 11) { brick += v; nb++; }
  }
  assert.ok(mortar / mn < brick / nb - 0.3, `mortar ${(mortar / mn).toFixed(2)} vs brick faces ${(brick / nb).toFixed(2)}`);
});

test('plateau raises more of the surface to the top; cavity lowers the gaps', () => {
  const y = luminance(brickPhoto(256, 256), false);
  const high = (a) => a.filter((v) => v > 0.75).length / a.length;
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const base = { ...BAND_DEFAULTS, cavity: 0 };
  assert.ok(high(bandHeight(y, 256, 256, { ...base, plateau: 0.7 }, true)) > high(bandHeight(y, 256, 256, { ...base, plateau: 0.1 }, true)) + 0.2);
  assert.ok(mean(bandHeight(y, 256, 256, { ...base, cavity: 1 }, true)) < mean(bandHeight(y, 256, 256, base, true)) - 0.1);
});

test('the preview and a 2x export make the same height', () => {
  const big = brickPhoto(512, 512, 5);
  const p = params();
  const hBig = prepare(big, p, 'photo').heightField;
  const small = { ...big, width: 256, height: 256, data: new Uint16Array(256 * 256 * 3) };
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) for (let c = 0; c < 3; c++) {
    let s = 0;
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) s += big.data[((2 * y + dy) * 512 + 2 * x + dx) * 3 + c];
    small.data[(y * 256 + x) * 3 + c] = Math.round(s / 4);
  }
  const hSmall = prepare(small, p, 'photo').heightField;
  const down = new Float32Array(256 * 256);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) down[y * 256 + x] = (hBig[2 * y * 512 + 2 * x] + hBig[2 * y * 512 + 2 * x + 1] + hBig[(2 * y + 1) * 512 + 2 * x] + hBig[(2 * y + 1) * 512 + 2 * x + 1]) / 4;
  let ma = 0, mb = 0; for (let i = 0; i < down.length; i++) { ma += down[i]; mb += hSmall[i]; } ma /= down.length; mb /= down.length;
  let s = 0, sa = 0, sb = 0; for (let i = 0; i < down.length; i++) { const a = down[i] - ma, b = hSmall[i] - mb; s += a * b; sa += a * a; sb += b * b; }
  const corr = s / Math.sqrt(sa * sb);
  assert.ok(corr > 0.85, `correlation ${corr.toFixed(3)}`);
});

test('height maps pass through unchanged unless detail bands are switched on', () => {
  const w = 64, h = 64, r = rng(11);
  const data = new Uint16Array(w * h).map(() => Math.round(r() * 65535));
  const src = { width: w, height: h, channels: 1, linear: false, max: 65535, data };
  const off = prepare(src, params({ bandsForHeight: false }), 'height').heightField;
  for (let i = 0; i < off.length; i++) assert.ok(Math.abs(off[i] - data[i] / 65535) < 1e-6);
  const on = prepare(src, params({ bandsForHeight: true }), 'height').heightField;
  assert.ok(on.some((v, i) => Math.abs(v - off[i]) > 0.05), 'bands change the height when switched on');
});
