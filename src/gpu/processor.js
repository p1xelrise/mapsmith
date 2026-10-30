import { SHADER_SOURCE, PARAMS_BYTES } from './shaders.js';

// Quality presets for AO: [directions, steps]
export const AO_QUALITY = {
  fast: [8, 12],
  balanced: [12, 24],
  high: [16, 40],
};

/**
 * GPU processing core. Takes a single-channel f32 height map and returns
 * normal (RGBA16), height, AO and curvature maps.
 *
 * Memory: ~24 bytes/pixel on the GPU + one 8 bytes/pixel staging buffer
 * (a 4K map needs ~540 MB, 8K ~2.1 GB).
 */
export class Processor {
  static async create() {
    if (!navigator.gpu) {
      throw new Error('WebGPU is not available. Update your graphics driver, or use Chrome/Edge 113+.');
    }
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('No WebGPU adapter found. Update your graphics driver.');
    const device = await adapter.requestDevice({
      requiredLimits: {
        maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
        maxBufferSize: adapter.limits.maxBufferSize,
      },
    });
    let name = '';
    try {
      const info = adapter.info || (adapter.requestAdapterInfo ? await adapter.requestAdapterInfo() : null);
      if (info) name = [info.vendor, info.architecture, info.description].filter(Boolean).join(' ');
    } catch { /* adapter info is optional */ }
    return new Processor(device, name);
  }

  constructor(device, adapterName) {
    this.device = device;
    this.adapterName = adapterName || 'GPU';
    this.lost = false;
    device.lost.then((info) => {
      this.lost = true;
      console.error('WebGPU device lost:', info.message);
      if (this.onLost) this.onLost(info);
    });

    const module = device.createShaderModule({ code: SHADER_SOURCE });
    const S = GPUShaderStage.COMPUTE;
    this.layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: S, buffer: { type: 'uniform' } },
        { binding: 1, visibility: S, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: S, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: S, buffer: { type: 'storage' } },
        { binding: 4, visibility: S, buffer: { type: 'storage' } },
      ],
    });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [this.layout] });
    const make = (entryPoint) =>
      device.createComputePipeline({ layout: pipelineLayout, compute: { module, entryPoint } });
    this.pipe = {
      blurH: make('blurH'),
      blurV: make('blurV'),
      prep: make('prep'),
      normal: make('normalMain'),
      curv: make('curvMain'),
      ao: make('aoMain'),
    };

    const U = GPUBufferUsage;
    this.paramsBuf = device.createBuffer({ size: PARAMS_BYTES, usage: U.UNIFORM | U.COPY_DST });
    this.dummyF = device.createBuffer({ size: 16, usage: U.STORAGE });
    this.dummyU = device.createBuffer({ size: 16, usage: U.STORAGE });

    this.cache = null;      // buffer set reused for live preview
    this.cacheInput = null; // the Float32Array last uploaded into the cache
  }

  maxPixels() {
    const lim = this.device.limits;
    return Math.floor(Math.min(lim.maxStorageBufferBindingSize, lim.maxBufferSize) / 8);
  }

  _alloc(w, h) {
    const N = w * h;
    if (N > this.maxPixels()) {
      const side = Math.floor(Math.sqrt(this.maxPixels()));
      throw new Error(`Image too large for this GPU (${w}x${h}). Max is about ${side}x${side}.`);
    }
    const d = this.device;
    const U = GPUBufferUsage;
    const f32 = () => d.createBuffer({ size: N * 4, usage: U.STORAGE | U.COPY_SRC | U.COPY_DST });
    const set = {
      w, h, N,
      hIn: f32(),
      tmp: f32(),     // blur temp, later AO output
      blurred: f32(), // blurred height, later curvature output
      P: f32(),       // processed height (= height map output)
      normal: d.createBuffer({ size: N * 8, usage: U.STORAGE | U.COPY_SRC }),
      staging: d.createBuffer({ size: N * 8, usage: U.MAP_READ | U.COPY_DST }),
    };
    const bg = (src, src2, dst, dstU) =>
      d.createBindGroup({
        layout: this.layout,
        entries: [
          { binding: 0, resource: { buffer: this.paramsBuf } },
          { binding: 1, resource: { buffer: src } },
          { binding: 2, resource: { buffer: src2 } },
          { binding: 3, resource: { buffer: dst } },
          { binding: 4, resource: { buffer: dstU } },
        ],
      });
    set.bg = {
      blurH: bg(set.hIn, set.hIn, set.tmp, this.dummyU),
      blurV: bg(set.tmp, set.tmp, set.blurred, this.dummyU),
      prep: bg(set.hIn, set.blurred, set.P, this.dummyU),
      normal: bg(set.P, set.P, this.dummyF, set.normal),
      curv: bg(set.P, set.P, set.blurred, this.dummyU),
      ao: bg(set.P, set.P, set.tmp, this.dummyU),
    };
    return set;
  }

  _free(set) {
    for (const k of ['hIn', 'tmp', 'blurred', 'P', 'normal', 'staging']) set[k].destroy();
  }

  /** Pack UI params into the uniform buffer, scaling spatial values to this resolution. */
  _params(w, h, p, rowOffset) {
    const maxDim = Math.max(w, h);
    const sf = maxDim / 1024; // spatial settings are defined at 1K
    const [dirs, steps] = AO_QUALITY[p.aoQuality] || AO_QUALITY.balanced;
    const buf = new ArrayBuffer(PARAMS_BYTES);
    const dv = new DataView(buf);
    const u = [w, h, p.seamless ? 1 : 0, p.filter === 'scharr' ? 1 : 0, p.invert ? 1 : 0,
      p.normalFormat === 'dx' ? 1 : 0, dirs, steps];
    u.forEach((v, i) => dv.setUint32(i * 4, v, true));
    const f = [
      p.strength * maxDim / 100,
      p.blur * sf,
      p.contrast,
      p.level,
      p.aoRadius * sf,
      p.aoDepth * maxDim / 100,
      p.aoPower,
      p.curvature * sf,
    ];
    f.forEach((v, i) => dv.setFloat32(32 + i * 4, v, true));
    dv.setUint32(64, rowOffset, true);
    return buf;
  }

  /**
   * Run all passes.
   * @param {Float32Array} input height, w*h, 0..1
   * @param {object} p UI params
   * @param {{fresh?: boolean, bandRows?: number}} opts fresh = one-off buffers (full-res export)
   */
  async run(input, w, h, p, opts = {}) {
    if (this.lost) throw new Error('The GPU device was lost. Restart the app.');
    const d = this.device;
    let set;
    if (opts.fresh) {
      set = this._alloc(w, h);
      d.queue.writeBuffer(set.hIn, 0, input);
    } else {
      if (!this.cache || this.cache.w !== w || this.cache.h !== h) {
        if (this.cache) this._free(this.cache);
        this.cache = this._alloc(w, h);
        this.cacheInput = null;
      }
      set = this.cache;
      if (this.cacheInput !== input) {
        d.queue.writeBuffer(set.hIn, 0, input);
        this.cacheInput = input;
      }
    }

    try {
      const gx = Math.ceil(w / 8);
      const gy = Math.ceil(h / 8);

      // Pass group 1: height prep, normal, curvature
      d.queue.writeBuffer(this.paramsBuf, 0, this._params(w, h, p, 0));
      let enc = d.createCommandEncoder();
      const pass = enc.beginComputePass();
      for (const k of ['blurH', 'blurV', 'prep', 'normal', 'curv']) {
        pass.setPipeline(this.pipe[k]);
        pass.setBindGroup(0, set.bg[k]);
        pass.dispatchWorkgroups(gx, gy);
      }
      pass.end();
      d.queue.submit([enc.finish()]);

      // Pass group 2: AO in bands, one submit each, so big exports never
      // hold the GPU long enough to trigger a Windows driver timeout.
      const band = Math.max(8, opts.bandRows || h);
      for (let row = 0; row < h; row += band) {
        const rows = Math.min(band, h - row);
        d.queue.writeBuffer(this.paramsBuf, 0, this._params(w, h, p, row));
        enc = d.createCommandEncoder();
        const ap = enc.beginComputePass();
        ap.setPipeline(this.pipe.ao);
        ap.setBindGroup(0, set.bg.ao);
        ap.dispatchWorkgroups(gx, Math.ceil(rows / 8));
        ap.end();
        d.queue.submit([enc.finish()]);
        if (opts.fresh) await d.queue.onSubmittedWorkDone();
      }

      const N = w * h;
      const normalWords = await this._read(set, set.normal, N * 8);
      const P = new Float32Array((await this._read(set, set.P, N * 4)));
      const ao = new Float32Array(await this._read(set, set.tmp, N * 4));
      const curv = new Float32Array(await this._read(set, set.blurred, N * 4));
      for (let i = 0; i < N; i++) P[i] = P[i] < 0 ? 0 : P[i] > 1 ? 1 : P[i];
      return {
        width: w,
        height: h,
        normal: new Uint16Array(normalWords), // R,G,B,A per pixel, 16-bit
        heightMap: P,                          // f32 0..1
        ao,
        curvature: curv,
      };
    } finally {
      if (opts.fresh) this._free(set);
    }
  }

  async _read(set, buffer, size) {
    const d = this.device;
    const enc = d.createCommandEncoder();
    enc.copyBufferToBuffer(buffer, 0, set.staging, 0, size);
    d.queue.submit([enc.finish()]);
    await set.staging.mapAsync(GPUMapMode.READ, 0, size);
    const copy = set.staging.getMappedRange(0, size).slice(0);
    set.staging.unmap();
    return copy;
  }
}
