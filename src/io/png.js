// Minimal PNG encoder/decoder with 8- and 16-bit support.
// Uses the platform's CompressionStream / DecompressionStream ('deflate' = zlib),
// so it works in the browser, in the Tauri webview and in Node 18+.

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes, start = 0, end = bytes.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function pipe(data, stream) {
  const out = new Blob([data]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

const zlibDeflate = (data) => pipe(data, new CompressionStream('deflate'));
const zlibInflate = (data) => pipe(data, new DecompressionStream('deflate'));

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

const COLOR_TYPE = { 1: 0, 2: 4, 3: 2, 4: 6 };
const CHANNELS = { 0: 1, 4: 2, 2: 3, 6: 4 };

/**
 * Encode interleaved pixels.
 * @param {{width:number,height:number,channels:1|2|3|4,bitDepth:8|16,data:Uint8Array|Uint16Array}} img
 * @returns {Promise<Uint8Array>} PNG file bytes
 */
export async function encodePNG({ width, height, channels, bitDepth, data }) {
  const bps = bitDepth / 8;
  const bpp = channels * bps;
  const rowLen = width * bpp;
  const raw = new Uint8Array(height * (rowLen + 1));
  const row = new Uint8Array(rowLen);
  const vals = width * channels;
  for (let y = 0; y < height; y++) {
    const base = y * vals;
    if (bitDepth === 16) {
      for (let i = 0; i < vals; i++) {
        const v = data[base + i];
        row[i * 2] = v >>> 8;
        row[i * 2 + 1] = v & 255;
      }
    } else {
      row.set(data.subarray(base, base + vals));
    }
    // Filter type 1 (Sub): good compression for smooth maps, cheap to compute.
    const o = y * (rowLen + 1);
    raw[o] = 1;
    for (let i = 0; i < rowLen; i++) {
      raw[o + 1 + i] = (row[i] - (i >= bpp ? row[i - bpp] : 0)) & 255;
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = bitDepth;
  ihdr[9] = COLOR_TYPE[channels];
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const parts = [new Uint8Array(SIG), chunk('IHDR', ihdr), chunk('IDAT', await zlibDeflate(raw)), chunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

export function isPNG(buffer) {
  const b = new Uint8Array(buffer, 0, Math.min(8, buffer.byteLength));
  return SIG.every((v, i) => b[i] === v);
}

/**
 * Decode grayscale / RGB / RGBA PNGs at 8 or 16 bits (non-interlaced).
 * Returns null for formats it does not handle (palette, interlaced, <8-bit),
 * so the caller can fall back to the browser's own decoder.
 */
export async function decodePNG(buffer) {
  const bytes = new Uint8Array(buffer);
  if (!isPNG(buffer)) return null;
  const dv = new DataView(buffer);
  let off = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (off + 8 <= bytes.length) {
    const len = dv.getUint32(off);
    const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
    const data = bytes.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = dv.getUint32(off + 8);
      height = dv.getUint32(off + 12);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  const channels = CHANNELS[colorType];
  if (!channels || interlace !== 0 || (bitDepth !== 8 && bitDepth !== 16)) return null;

  const zsize = idat.reduce((s, p) => s + p.length, 0);
  const z = new Uint8Array(zsize);
  let zo = 0;
  for (const p of idat) { z.set(p, zo); zo += p.length; }
  const raw = await zlibInflate(z);

  const bpp = channels * (bitDepth / 8);
  const rowLen = width * bpp;
  if (raw.length < height * (rowLen + 1)) throw new Error('PNG data is truncated.');
  const cur = new Uint8Array(rowLen);
  const prev = new Uint8Array(rowLen);
  const vals = width * channels;
  const out = bitDepth === 16 ? new Uint16Array(vals * height) : new Uint8Array(vals * height);

  for (let y = 0; y < height; y++) {
    const o = y * (rowLen + 1);
    const f = raw[o];
    for (let i = 0; i < rowLen; i++) {
      const x = raw[o + 1 + i];
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v;
      switch (f) {
        case 0: v = x; break;
        case 1: v = x + a; break;
        case 2: v = x + b; break;
        case 3: v = x + ((a + b) >>> 1); break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default: throw new Error(`Unknown PNG filter ${f}.`);
      }
      cur[i] = v & 255;
    }
    const base = y * vals;
    if (bitDepth === 16) {
      for (let i = 0; i < vals; i++) out[base + i] = (cur[i * 2] << 8) | cur[i * 2 + 1];
    } else {
      out.set(cur, base);
    }
    prev.set(cur);
  }
  return { width, height, channels, bitDepth, data: out };
}
