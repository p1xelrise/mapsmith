// WGSL compute shaders for the processing core.
// One module, several entry points, one shared bind group layout:
//   0 params (uniform) · 1 src (read) · 2 src2 (read) · 3 dst f32 (rw) · 4 dstU u32 (rw)
//
// Conventions
// - Heights are f32, nominally 0..1, row-major, row 0 = top of the image.
// - All spatial parameters arrive already scaled to the current resolution
//   (see processor.js), so preview and full-res export look the same.
// - Normal maps: tangent space, encoded 0.5 + 0.5 * n.
//   OpenGL: green = +Y up (Unity, Blender, three.js).
//   DirectX: green flipped (Unreal Engine).

export const SHADER_SOURCE = /* wgsl */ `
struct Params {
  width: u32,
  height: u32,
  wrap: u32,          // 1 = seamless (wrap edges), 0 = clamp
  filterKind: u32,    // 0 = Sobel, 1 = Scharr
  invert: u32,        // 1 = invert height
  directX: u32,       // 1 = DirectX normal (flip green)
  aoDirs: u32,
  aoSteps: u32,
  depthPx: f32,       // normal strength: height 1.0 = this many pixels
  blurSigma: f32,     // > 0 blur, < 0 sharpen (unsharp mask), 0 off
  contrast: f32,
  level: f32,
  aoRadius: f32,      // pixels
  aoDepthPx: f32,     // AO depth: height 1.0 = this many pixels
  aoPower: f32,
  curvStrength: f32,
  rowOffset: u32,     // first row for banded dispatches (AO export)
  pad0: u32,
  pad1: u32,
  pad2: u32,
};

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read> src2: array<f32>;
@group(0) @binding(3) var<storage, read_write> dst: array<f32>;
@group(0) @binding(4) var<storage, read_write> dstU: array<u32>;

fn coord(x: i32, y: i32) -> vec2<i32> {
  let w = i32(params.width);
  let h = i32(params.height);
  if (params.wrap == 1u) {
    return vec2<i32>(((x % w) + w) % w, ((y % h) + h) % h);
  }
  return vec2<i32>(clamp(x, 0, w - 1), clamp(y, 0, h - 1));
}

fn S(x: i32, y: i32) -> f32 {
  let c = coord(x, y);
  return src[u32(c.y) * params.width + u32(c.x)];
}

// Bilinear sample of src at a fractional pixel position.
fn Sb(px: f32, py: f32) -> f32 {
  let fx0 = floor(px);
  let fy0 = floor(py);
  let tx = px - fx0;
  let ty = py - fy0;
  let xi = i32(fx0);
  let yi = i32(fy0);
  let a = mix(S(xi, yi), S(xi + 1, yi), tx);
  let b = mix(S(xi, yi + 1), S(xi + 1, yi + 1), tx);
  return mix(a, b, ty);
}

// Height gradient (dH/dx, dH/dy) per pixel, y pointing down the image.
fn grad(x: i32, y: i32) -> vec2<f32> {
  let tl = S(x - 1, y - 1);
  let t  = S(x,     y - 1);
  let tr = S(x + 1, y - 1);
  let l  = S(x - 1, y);
  let r  = S(x + 1, y);
  let bl = S(x - 1, y + 1);
  let b  = S(x,     y + 1);
  let br = S(x + 1, y + 1);
  var gx: f32;
  var gy: f32;
  if (params.filterKind == 1u) {
    gx = (3.0 * tr + 10.0 * r + 3.0 * br - 3.0 * tl - 10.0 * l - 3.0 * bl) / 32.0;
    gy = (3.0 * bl + 10.0 * b + 3.0 * br - 3.0 * tl - 10.0 * t - 3.0 * tr) / 32.0;
  } else {
    gx = (tr + 2.0 * r + br - tl - 2.0 * l - bl) / 8.0;
    gy = (bl + 2.0 * b + br - tl - 2.0 * t - tr) / 8.0;
  }
  return vec2<f32>(gx, gy);
}

fn inBounds(gid: vec3<u32>) -> bool {
  return gid.x < params.width && gid.y < params.height;
}

fn gaussWeight(i: i32, sigma: f32) -> f32 {
  let fi = f32(i);
  return exp(-(fi * fi) / (2.0 * sigma * sigma));
}

// ---- 1. Separable Gaussian blur ------------------------------------------

@compute @workgroup_size(8, 8)
fn blurH(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (!inBounds(gid)) { return; }
  let x = i32(gid.x);
  let y = i32(gid.y);
  let o = gid.y * params.width + gid.x;
  let sigma = abs(params.blurSigma);
  if (sigma < 0.3) { dst[o] = S(x, y); return; }
  let r = min(i32(ceil(sigma * 3.0)), 64);
  var sum = 0.0;
  var wsum = 0.0;
  for (var i = -r; i <= r; i++) {
    let wgt = gaussWeight(i, sigma);
    sum += S(x + i, y) * wgt;
    wsum += wgt;
  }
  dst[o] = sum / wsum;
}

@compute @workgroup_size(8, 8)
fn blurV(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (!inBounds(gid)) { return; }
  let x = i32(gid.x);
  let y = i32(gid.y);
  let o = gid.y * params.width + gid.x;
  let sigma = abs(params.blurSigma);
  if (sigma < 0.3) { dst[o] = S(x, y); return; }
  let r = min(i32(ceil(sigma * 3.0)), 64);
  var sum = 0.0;
  var wsum = 0.0;
  for (var i = -r; i <= r; i++) {
    let wgt = gaussWeight(i, sigma);
    sum += S(x, y + i) * wgt;
    wsum += wgt;
  }
  dst[o] = sum / wsum;
}

// ---- 2. Height prep: blur/sharpen, invert, contrast, level ----------------
// src = original height, src2 = blurred height, dst = processed height P

@compute @workgroup_size(8, 8)
fn prep(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (!inBounds(gid)) { return; }
  let o = gid.y * params.width + gid.x;
  let h0 = src[o];
  let hb = src2[o];
  var v = hb;
  if (params.blurSigma < 0.0) {
    v = h0 + (h0 - hb) * 1.5;
  }
  if (params.invert == 1u) {
    v = 1.0 - v;
  }
  v = (v - 0.5) * params.contrast + 0.5 + params.level;
  dst[o] = v;
}

// ---- 3. Normal map, packed as RGBA16 (two u32 per pixel) -----------------

fn to16(v: f32) -> u32 {
  return u32(round(clamp(v, 0.0, 1.0) * 65535.0));
}

@compute @workgroup_size(8, 8)
fn normalMain(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (!inBounds(gid)) { return; }
  let g = grad(i32(gid.x), i32(gid.y));
  // OpenGL tangent space: +Y is up the texture, i.e. -y in image rows.
  var ny = g.y * params.depthPx;
  if (params.directX == 1u) {
    ny = -ny;
  }
  let n = normalize(vec3<f32>(-g.x * params.depthPx, ny, 1.0));
  let e = n * 0.5 + vec3<f32>(0.5);
  let o = gid.y * params.width + gid.x;
  dstU[o * 2u] = to16(e.x) | (to16(e.y) << 16u);
  dstU[o * 2u + 1u] = to16(e.z) | (65535u << 16u);
}

// ---- 4. Curvature from the divergence of the normal field ----------------

fn normalXY(x: i32, y: i32) -> vec2<f32> {
  let g = grad(x, y);
  let n = normalize(vec3<f32>(-g.x * params.depthPx, -g.y * params.depthPx, 1.0));
  return n.xy;
}

@compute @workgroup_size(8, 8)
fn curvMain(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (!inBounds(gid)) { return; }
  let x = i32(gid.x);
  let y = i32(gid.y);
  let dnx = normalXY(x + 1, y).x - normalXY(x - 1, y).x;
  let dny = normalXY(x, y + 1).y - normalXY(x, y - 1).y;
  let div = 0.5 * (dnx + dny);
  let o = gid.y * params.width + gid.x;
  dst[o] = clamp(0.5 + div * params.curvStrength, 0.0, 1.0);
}

// ---- 5. Horizon-based ambient occlusion (banded for big exports) --------

@compute @workgroup_size(8, 8)
fn aoMain(@builtin(global_invocation_id) gid: vec3<u32>) {
  let row = gid.y + params.rowOffset;
  if (gid.x >= params.width || row >= params.height) { return; }
  let fx = f32(gid.x);
  let fy = f32(row);
  let h0 = S(i32(gid.x), i32(row)) * params.aoDepthPx;
  let dirs = max(params.aoDirs, 1u);
  let steps = max(params.aoSteps, 1u);
  let stepLen = max(params.aoRadius / f32(steps), 0.5);
  // Per-pixel rotation of the direction set hides banding.
  let jitter = fract(sin(dot(vec2<f32>(fx, fy), vec2<f32>(12.9898, 78.233))) * 43758.5453);
  var occ = 0.0;
  for (var d = 0u; d < dirs; d++) {
    let ang = (f32(d) + jitter) * 6.2831853 / f32(dirs);
    let dir = vec2<f32>(cos(ang), sin(ang));
    var maxSin = 0.0;
    for (var s = 1u; s <= steps; s++) {
      let dist = stepLen * f32(s);
      let hs = Sb(fx + dir.x * dist, fy + dir.y * dist) * params.aoDepthPx;
      let dh = hs - h0;
      maxSin = max(maxSin, dh / sqrt(dh * dh + dist * dist));
    }
    occ += maxSin;
  }
  let a = clamp(1.0 - occ / f32(dirs), 0.0, 1.0);
  dst[row * params.width + gid.x] = pow(a, params.aoPower);
}
`;

export const PARAMS_BYTES = 80; // 20 x 4-byte fields
