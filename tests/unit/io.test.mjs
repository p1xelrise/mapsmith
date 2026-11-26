// PNG encode/decode, ZIP writer, source loading helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodePNG, decodePNG, crc32 } from '../../src/io/png.js';
import { makeZip } from '../../src/io/zip.js';
import { collapseGray, downsampleSource, sourceFromHeight } from '../../src/io/source.js';

const ab = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);

test('PNG round-trips 8 and 16-bit grey, RGB and RGBA exactly', async () => {
  const w = 37, h = 23;
  for (const [channels, bitDepth] of [[1, 8], [1, 16], [3, 8], [3, 16], [4, 8], [4, 16]]) {
    const n = w * h * channels;
    const data = bitDepth === 16 ? new Uint16Array(n) : new Uint8Array(n);
    for (let i = 0; i < n; i++) data[i] = (i * 2654435761) % (bitDepth === 16 ? 65536 : 256);
    const png = await encodePNG({ width: w, height: h, channels, bitDepth, data });
    const back = await decodePNG(ab(png));
    assert.equal(back.width, w);
    assert.equal(back.bitDepth, bitDepth);
    assert.equal(back.channels, channels);
    assert.deepEqual(Array.from(back.data), Array.from(data), `${channels}ch ${bitDepth}-bit`);
  }
});

test('ZIP has one valid entry per file with matching CRC and size', () => {
  const files = [
    { name: 'T_Rock_N.png', bytes: new Uint8Array([1, 2, 3, 4, 5]) },
    { name: 'T_Rock_ORM.png', bytes: new Uint8Array(1000).map((_, i) => i & 255) },
  ];
  const zip = makeZip(files, new Date(2026, 10, 26, 12, 0, 0));
  const dv = new DataView(zip.buffer);
  const end = zip.length - 22;
  assert.equal(dv.getUint32(end, true), 0x06054b50, 'end-of-central-directory signature');
  assert.equal(dv.getUint16(end + 10, true), 2, 'entry count');
  let p = dv.getUint32(end + 16, true);
  for (const f of files) {
    assert.equal(dv.getUint32(p, true), 0x02014b50, 'central header signature');
    const crc = dv.getUint32(p + 16, true);
    const size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const local = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + nameLen));
    assert.equal(name, f.name);
    assert.equal(size, f.bytes.length);
    assert.equal(crc, crc32(f.bytes));
    assert.equal(dv.getUint32(local, true), 0x04034b50, 'local header signature');
    const dataStart = local + 30 + dv.getUint16(local + 26, true);
    assert.deepEqual(Array.from(zip.subarray(dataStart, dataStart + size)), Array.from(f.bytes));
    p += 46 + nameLen;
  }
});

test('grey RGB images collapse to one channel; colour ones do not', () => {
  const grey = collapseGray({ width: 2, height: 1, channels: 3, max: 65535, data: new Uint16Array([100, 100, 100, 5000, 5000, 5000]) });
  assert.equal(grey.channels, 1);
  assert.deepEqual(Array.from(grey.data), [100, 5000]);
  const colour = collapseGray({ width: 1, height: 1, channels: 3, max: 65535, data: new Uint16Array([100, 9000, 100]) });
  assert.equal(colour.channels, 3);
});

test('downsampling keeps the aspect ratio and normalises to 0..1', () => {
  const src = sourceFromHeight({ width: 400, height: 200, data: new Float32Array(400 * 200).fill(0.5) });
  const ds = downsampleSource(src, 100);
  assert.equal(ds.width, 100);
  assert.equal(ds.height, 50);
  assert.equal(ds.max, 1);
  for (const v of ds.data) assert.ok(Math.abs(v - 0.5) < 1e-4);
});
