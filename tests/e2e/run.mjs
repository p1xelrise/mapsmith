// Browser test of the built site, in Chromium with a software GPU (SwiftShader).
//
//   npm run build && npm run test:e2e      (starts `vite preview` itself)
//   MAPSMITH_URL=http://localhost:1420/ node tests/e2e/run.mjs   (test a running server)
//
// On GitHub, failures are reported as annotations on the commit.
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';

const CI = !!process.env.GITHUB_ACTIONS;
const BASE = process.env.MAPSMITH_BASE || '/';
let url = process.env.MAPSMITH_URL;
let server = null;

let failures = 0;
let skipped = 0;
function ok(cond, name, detail = '') {
  if (cond) {
    console.log(`PASS ${name}`);
  } else {
    failures++;
    console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`);
    if (CI) console.log(`::error title=Browser test failed::${name}${detail ? ` (${detail})` : ''}`);
  }
}
function skip(name, why) {
  skipped++;
  console.log(`SKIP ${name}: ${why}`);
  if (CI) console.log(`::warning title=Browser test skipped::${name}: ${why}`);
}

async function startPreview() {
  const port = 4173;
  server = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort'], {
    stdio: ['ignore', 'pipe', 'pipe'], env: process.env,
  });
  server.stdout.on('data', (d) => process.stdout.write(`[preview] ${d}`));
  server.stderr.on('data', (d) => process.stdout.write(`[preview] ${d}`));
  const target = `http://localhost:${port}${BASE}`;
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(target)).ok) return target; } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error('vite preview did not start');
}

/** Read the file names out of a ZIP's central directory. */
function zipNames(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const end = buf.length - 22;
  if (dv.getUint32(end, true) !== 0x06054b50) return null;
  const count = dv.getUint16(end + 10, true);
  let p = dv.getUint32(end + 16, true);
  const names = [];
  for (let i = 0; i < count; i++) {
    const len = dv.getUint16(p + 28, true);
    names.push(new TextDecoder().decode(buf.subarray(p + 46, p + 46 + len)));
    p += 46 + len + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  return names;
}

async function main() {
  if (!url) url = await startPreview();
  if (!url.endsWith('/')) url += '/';
  const app = `${url}app/?preview=256`;
  console.log(`Testing ${url}`);

  const browser = await chromium.launch({
    channel: 'chromium',
    args: ['--enable-unsafe-webgpu', '--use-angle=swiftshader', '--enable-features=Vulkan', '--use-webgpu-adapter=swiftshader'],
  }).catch(() => chromium.launch({
    args: ['--enable-unsafe-webgpu', '--use-angle=swiftshader', '--enable-features=Vulkan', '--use-webgpu-adapter=swiftshader'],
  }));
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const idle = async () => {
    await page.waitForTimeout(200);
    await page.waitForFunction(() => !document.body.dataset.busy && /Preview|Exported|failed|unavailable/.test(document.querySelector('#status-left').textContent), null, { timeout: 600000 });
  };

  // 1. Landing page
  await page.goto(url);
  const heroOk = await page.$eval('.strip img', (img) => img.complete && img.naturalWidth > 0).catch(() => false);
  ok(heroOk, 'landing page hero image loads at the published base path');
  ok((await page.getAttribute('a.btn[href*="app"]', 'href')) !== null, 'landing page links to the app');

  // 2. App
  await page.goto(app);
  await page.waitForFunction(() => /Preview|unavailable/.test(document.querySelector('#status-left').textContent), null, { timeout: 600000 });
  const gpu = await page.evaluate(() => !!window.__mapsmith.state.proc);
  if (!gpu) {
    skip('GPU checks and photo workflow', 'no WebGPU adapter in this browser');
    ok(await page.isVisible('#error'), 'without WebGPU the app explains what is missing');
  } else {
    await idle();
    ok((await page.textContent('#status-left')).includes('Preview 256'), 'preview size can be lowered with ?preview=256');

    // 2a. GPU results match the CPU reference
    const g = await page.evaluate(async () => {
      const proc = window.__mapsmith.state.proc;
      const W = 64, H = 48, N = W * H;
      const h = new Float32Array(N);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) h[y * W + x] = 0.5 + 0.3 * Math.sin(x * 0.35) * Math.cos(y * 0.27) + 0.1 * Math.sin((x + 2 * y) * 0.9);
      const p = { blur: 0, contrast: 1, level: 0, invert: false, seamless: true, strength: 4, filter: 'sobel', normalFormat: 'gl', aoRadius: 16, aoDepth: 4, aoPower: 1.2, aoQuality: 'fast', curvature: 1 };
      const r = await proc.run(h, W, H, p);
      const S = (x, y) => h[((y + H) % H) * W + ((x + W) % W)];
      const depth = (p.strength * Math.max(W, H)) / 100;
      let errN = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const gx = (S(x + 1, y - 1) + 2 * S(x + 1, y) + S(x + 1, y + 1) - S(x - 1, y - 1) - 2 * S(x - 1, y) - S(x - 1, y + 1)) / 8;
        const gy = (S(x - 1, y + 1) + 2 * S(x, y + 1) + S(x + 1, y + 1) - S(x - 1, y - 1) - 2 * S(x, y - 1) - S(x + 1, y - 1)) / 8;
        const v = [-gx * depth, gy * depth, 1]; const l = Math.hypot(...v);
        for (let c = 0; c < 3; c++) errN = Math.max(errN, Math.abs(r.normal[(y * W + x) * 4 + c] / 65535 - (v[c] / l * 0.5 + 0.5)));
      }
      const dx = await proc.run(h, W, H, { ...p, normalFormat: 'dx' });
      let flip = 0;
      for (let i = 0; i < N; i++) flip = Math.max(flip, Math.abs(dx.normal[i * 4 + 1] + r.normal[i * 4 + 1] - 65535));
      const banded = await proc.run(h, W, H, p, { fresh: true, bandRows: 8 });
      let band = 0;
      for (let i = 0; i < N; i++) band = Math.max(band, Math.abs(banded.ao[i] - r.ao[i]));
      return { errN, flip, band };
    });
    ok(g.errN < 1e-3, 'GPU normal map matches the CPU reference', `max error ${g.errN}`);
    ok(g.flip <= 1, 'DirectX normals are OpenGL with green flipped');
    ok(g.band < 1e-6, 'full-resolution export AO equals the live preview AO');

    // 2b. Photo workflow
    await page.click('#btn-sample-photo');
    await page.waitForFunction(() => /Asphalt/.test(document.querySelector('#file-name').textContent));
    await idle();
    const cards = await page.$$eval('#map-list .map-card', (cs) => cs.filter((c) => !c.hidden).map((c) => c.querySelector('.name').textContent));
    ok(cards.includes('Albedo') && cards[0] === 'Source', 'a photo shows the Source and Albedo cards', cards.join(', '));

    await page.click('#btn-preset');
    await page.click('#preset-list .menu-item:has-text("Asphalt")');
    await idle();
    await page.click('.map-card:has(.name:text-is("Height")) .select');
    const labels = await page.$$eval('#insp-body .f-label', (ls) => ls.map((l) => l.textContent));
    ok(['Large shapes', 'Medium detail', 'Fine grain', 'Plateau', 'Cavity', 'Flatten colour'].every((l) => labels.includes(l)), 'photo height has detail and shape controls');
    const cavity = page.locator('#insp-body .field:has(label:text-is("Cavity")) .f-num');
    ok((await cavity.inputValue()) === '0.20', 'the Asphalt preset sets cavity');
    const v0 = await page.evaluate(() => window.__mapsmith.state.version);
    await cavity.fill('0.90');
    await cavity.press('Enter');
    await idle();
    ok((await page.evaluate(() => window.__mapsmith.state.version)) > v0, 'changing cavity reprocesses the maps');

    // 2c. Export: one ZIP with six maps
    const download = page.waitForEvent('download', { timeout: 600000 });
    await page.click('#btn-export');
    const d = await download;
    const path = await d.path();
    const { readFile } = await import('node:fs/promises');
    const names = zipNames(new Uint8Array(await readFile(path)));
    ok(d.suggestedFilename().endsWith('_maps.zip'), 'the web version exports one ZIP', d.suggestedFilename());
    ok(names && names.length === 6 && names.includes('T_Asphalt_02_BC.png') && names.includes('T_Asphalt_02_ORM.png'), 'the ZIP holds the six Unreal-named maps', names && names.join(', '));
    await idle();

    // 2d. Height-map mode
    await page.click('.source-card .select');
    await page.click('#insp-body .seg button:has-text("Height map")');
    await idle();
    const cards2 = await page.$$eval('#map-list .map-card', (cs) => cs.filter((c) => !c.hidden).map((c) => c.querySelector('.name').textContent));
    ok(!cards2.includes('Albedo'), 'height-map mode hides the Albedo card');
  }

  ok(errors.length === 0, 'no errors in the browser console', errors.join(' | '));
  await browser.close();
  console.log(`\n${failures ? `${failures} FAILED` : 'ALL PASSED'}${skipped ? ` (${skipped} skipped)` : ''}`);
  return failures;
}

main()
  .then((f) => { if (server) server.kill(); process.exit(f ? 1 : 0); })
  .catch((e) => {
    console.error(e);
    if (CI) console.log(`::error title=Browser test crashed::${String(e.message || e).split('\n')[0]}`);
    if (server) server.kill();
    process.exit(1);
  });
