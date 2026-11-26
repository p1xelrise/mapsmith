import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import './style.css';

import { Processor } from './gpu/processor.js';
import { Preview } from './preview/preview.js';
import { sampleBricks } from './io/height.js';
import { sourceFromFile, sourceFromHeight, downsampleSource, sourceRGBA } from './io/source.js';
import { prepare } from './photo/prep.js';
import {
  isTauri, pickImagePath, pickFolder, decodeImageNative, writeFileNative,
  joinPath, fileName, onNativeDrop, downloadBytes,
} from './io/platform.js';
import { baseNameFrom, buildExports, displayRGBA, thumbRGBA, fileNameFor } from './export.js';
import { makeZip } from './io/zip.js';
import {
  DEFAULT_PARAMS, GPU_PARAMS, PREP_PARAMS, FIELDS, ENGINES, PACKINGS, MAPS, DEFAULT_BITS,
  INSPECTOR, SCENE_FIELDS, PRESETS, PRESET_KEYS,
} from './ui/schema.js';
import { el, buildField, segmentField } from './ui/controls.js';

// Live editing resolution. ?preview=512 lowers it (slower GPUs, automated tests).
const PREVIEW_MAX = (() => {
  const v = Number(new URLSearchParams(location.search).get('preview'));
  return Number.isFinite(v) && v >= 128 && v <= 2048 ? Math.round(v) : 1024;
})();
const THUMB = 104; // 52 px at 2x
const SETTINGS_KEY = 'mapsmith.settings.v1';
const LAST_FOLDER_KEY = 'mapsmith.lastFolder';

const $ = (s) => document.querySelector(s);

const state = {
  proc: null,
  preview: null,
  source: null,   // raw source (io/source.js) at full resolution
  small: null,    // normalised copy at preview resolution
  mode: 'photo',  // 'photo' | 'height'
  prepared: null, // {heightField, albedo} at preview resolution
  prepDirty: true,
  sourceCanvas: null, // preview-resolution RGBA of the source, for compare
  result: null,   // last preview-resolution result
  version: 0,
  params: { ...DEFAULT_PARAMS },
  engine: 'unreal',
  template: ENGINES.unreal.template,
  bits: { ...DEFAULT_BITS },
  enabled: { albedo: true, normal: true, height: true, ao: true, curvature: true, packed: true },
  selected: 'normal',
  view: '3d',
  tile: false,
  compare: false,
  split: 0.5,
  preset: 'Default',
  userPresets: {},
  name: 'Texture',
  busy: false,
  dirty: false,
  exporting: false,
  cards: {},
  cache2d: null,
};

// ---- Settings ------------------------------------------------------------------

function saveSettings() {
  const { params, engine, template, bits, enabled, preset, userPresets } = state;
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ params, engine, template, bits, enabled, preset, userPresets })); } catch { /* optional */ }
}

function loadSettings() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); } catch { /* optional */ }
  if (!s) return;
  if (s.params) state.params = { ...DEFAULT_PARAMS, ...s.params };
  if (s.engine && ENGINES[s.engine]) state.engine = s.engine;
  if (typeof s.template === 'string') state.template = s.template;
  if (s.bits) state.bits = { ...DEFAULT_BITS, ...s.bits };
  if (s.enabled) state.enabled = { ...state.enabled, ...s.enabled };
  if (s.userPresets) state.userPresets = s.userPresets;
  if (s.preset && (PRESETS[s.preset] || state.userPresets[s.preset])) state.preset = s.preset;
}

// ---- Derived values ------------------------------------------------------------

const engineCfg = () => ENGINES[state.engine];
const available = (m) => !m.photoOnly || state.mode === 'photo';
const availableMaps = () => MAPS.filter(available);
const packing = () => engineCfg().packing;
const presetParams = (name) => PRESETS[name] || state.userPresets[name] || {};

function presetValue(key) {
  const p = presetParams(state.preset);
  return p[key] !== undefined ? p[key] : DEFAULT_PARAMS[key];
}

function mapLabel(id) {
  if (id === 'source') return 'Source';
  if (id === 'packed') return PACKINGS[packing()].label;
  return MAPS.find((m) => m.id === id).label;
}

function mapMeta(id) {
  const b = `${state.bits[id]}-bit`;
  if (id === 'normal') return `${state.params.normalFormat === 'dx' ? 'DirectX' : 'OpenGL'} · ${b}`;
  if (id === 'packed') return PACKINGS[packing()].detail;
  return b;
}

function displayOpts() {
  return {
    packing: packing(),
    roughness: state.params.roughness,
    metallic: state.params.metallic,
  };
}

function gpuParams() {
  // A tiled source should be filtered with wrapped edges.
  return { ...state.params, seamless: state.params.seamless || state.params.tileable };
}

function exportOpts() {
  return {
    name: state.name,
    template: state.template,
    suffix: engineCfg().suffix,
    packing: packing(),
    bits: state.bits,
    enabled: Object.fromEntries(MAPS.map((m) => [m.id, !!state.enabled[m.id] && available(m)])),
    roughness: state.params.roughness,
    metallic: state.params.metallic,
  };
}

function fileFor(id) {
  return fileNameFor(state.template, state.name, engineCfg().suffix[id]);
}

// ---- Status & errors -----------------------------------------------------------

function status(left, mid) {
  if (left !== undefined) $('#status-left').textContent = left;
  if (mid !== undefined) $('#status-mid').textContent = mid;
}

let errorTimer = 0;
function showError(msg, sticky = false) {
  const e = $('#error');
  e.textContent = msg;
  e.hidden = false;
  clearTimeout(errorTimer);
  if (!sticky) errorTimer = setTimeout(() => { e.hidden = true; }, 7000);
  console.error(msg);
}

// ---- Engine target -------------------------------------------------------------

function buildEngine() {
  const box = $('#engine');
  box.replaceChildren();
  for (const [key, cfg] of Object.entries(ENGINES)) {
    const b = el('button', { type: 'button', text: cfg.label, class: key === state.engine ? 'on' : '', 'aria-pressed': String(key === state.engine) });
    b.addEventListener('click', () => setEngine(key));
    box.append(b);
  }
}

function setEngine(key) {
  if (key === state.engine) return;
  state.engine = key;
  const cfg = engineCfg();
  const formatChanged = state.params.normalFormat !== cfg.normalFormat;
  state.params.normalFormat = cfg.normalFormat;
  state.template = cfg.template;
  buildEngine();
  refreshAll();
  saveSettings();
  if (formatChanged) process();
  else { drawThumbs(); draw2D(); }
}

// ---- Map stack -----------------------------------------------------------------

function buildMapList() {
  const list = $('#map-list');
  list.replaceChildren();
  {
    const canvas = el('canvas', { width: THUMB, height: THUMB, 'aria-hidden': 'true' });
    const name = el('div', { class: 'name', text: 'Source' });
    const meta = el('div', { class: 'meta' });
    const select = el('button', { type: 'button', class: 'select', title: 'Source settings (0)' }, [
      canvas, el('div', { style: 'min-width:0' }, [name, meta]), el('span', { class: 'key', text: '0' }),
    ]);
    select.addEventListener('click', () => selectMap('source'));
    const card = el('div', { class: 'map-card source-card' }, [select]);
    list.append(card, el('div', { class: 'stack-divider', 'aria-hidden': 'true' }));
    state.cards.source = { card, canvas, name, meta };
  }
  for (const m of MAPS) {
    const canvas = el('canvas', { width: THUMB, height: THUMB, 'aria-hidden': 'true' });
    const name = el('div', { class: 'name' });
    const meta = el('div', { class: 'meta' });
    const select = el('button', { type: 'button', class: 'select', title: `Show ${m.label} (${m.key})` }, [
      canvas, el('div', { style: 'min-width:0' }, [name, meta]), el('span', { class: 'key', text: m.key }),
    ]);
    select.addEventListener('click', () => selectMap(m.id));
    const check = el('input', { type: 'checkbox', 'aria-label': `Export ${m.label}` });
    check.addEventListener('change', () => {
      state.enabled[m.id] = check.checked;
      updateMapCards();
      saveSettings();
    });
    const card = el('div', { class: 'map-card' }, [select, check]);
    list.append(card);
    state.cards[m.id] = { card, canvas, name, meta, check };
  }
}

function updateMapCards() {
  let n = 0;
  const src = state.cards.source;
  src.card.classList.toggle('active', state.selected === 'source');
  src.meta.textContent = state.source
    ? `${state.mode === 'photo' ? 'Photo' : 'Height map'} · ${state.source.width}×${state.source.height}`
    : 'No file';
  for (const m of MAPS) {
    const c = state.cards[m.id];
    c.card.hidden = !available(m);
    c.card.classList.toggle('active', m.id === state.selected);
    c.name.textContent = mapLabel(m.id);
    c.meta.textContent = mapMeta(m.id);
    c.check.checked = !!state.enabled[m.id];
    if (state.enabled[m.id] && available(m)) n++;
  }
  $('#locked-text').textContent = state.mode === 'photo'
    ? 'Roughness from the photo arrives in v0.5. Until then ORM uses the Roughness value on its card.'
    : 'Open a colour photo to get an Albedo map. Roughness arrives in v0.5.';
  $('#maps-count').textContent = `${n} of ${availableMaps().length} export`;
  $('#export-label').textContent = n === 1 ? 'Export 1 map' : `Export ${n} maps`;
  $('#btn-export').disabled = !state.source || n === 0 || state.exporting;
}

function drawThumbs() {
  const r = state.result;
  if (!r) return;
  const opts = displayOpts();
  for (const m of availableMaps()) {
    const rgba = thumbRGBA(m.id, r, opts, THUMB);
    state.cards[m.id].canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer), THUMB, THUMB), 0, 0);
  }
}

function selectMap(id) {
  state.selected = id;
  updateMapCards();
  renderInspector();
  draw2D();
}

// ---- Inspector -----------------------------------------------------------------

function onParam(key, value) {
  state.params[key] = value;
  saveSettings();
  if (key === 'normalFormat') { updateMapCards(); renderInspector(); }
  if (key === 'bandsForHeight') renderInspector();
  if (PREP_PARAMS.has(key)) {
    state.prepDirty = true;
    process();
  } else if (GPU_PARAMS.has(key)) {
    process();
  } else {
    applyScene();
    if (key === 'roughness' || key === 'metallic') { drawThumbs(); draw2D(); }
  }
}

function setMode(mode) {
  if (mode === state.mode) return;
  state.mode = mode;
  const sel = MAPS.find((m) => m.id === state.selected);
  if (sel && !available(sel)) state.selected = 'source';
  state.prepDirty = true;
  updateMapCards();
  renderInspector();
  process();
}

function renderInspector() {
  const id = state.selected;
  $('#insp-title').textContent = mapLabel(id);
  const body = $('#insp-body');
  body.replaceChildren();
  $('#output').hidden = id === 'source';
  $('#btn-reset-map').textContent = id === 'source' ? 'Reset source settings' : 'Reset to preset';
  if (id === 'source') {
    const s = el('section', { class: 'insp-section' });
    s.append(segmentField('mode', { label: 'Source type', options: [['photo', 'Photo'], ['height', 'Height map']] }, state.mode, setMode));
    s.append(el('div', { class: 'section-note', text: state.mode === 'photo'
      ? 'Colour photo or scan: Mapsmith makes the albedo and derives height from it.'
      : 'Greyscale height map: brighter is higher.' }));
    body.append(s);
  }
  const photo = state.mode === 'photo';
  const bandsOn = photo || state.params.bandsForHeight;
  for (const sec of INSPECTOR[id]) {
    if (sec.photoOnly && !photo) continue;
    // Detail bands always shape photo height; for height maps they are opt-in.
    let fields = sec.fields;
    if (sec.bands) {
      fields = fields.filter((k) => (k === 'bandsForHeight' ? !photo : bandsOn));
      if (!fields.length) continue;
    }
    const s = el('section', { class: 'insp-section' });
    if (sec.title) s.append(el('div', { class: 'section-title', text: sec.title }));
    if (sec.note && (!sec.bands || bandsOn)) s.append(el('div', { class: 'section-note', text: sec.note }));
    for (const key of fields) {
      let note = null;
      if (key === 'normalFormat') {
        note = state.params.normalFormat === engineCfg().normalFormat ? `Set by ${engineCfg().label}` : 'Custom';
      }
      s.append(buildField(key, FIELDS[key], state.params[key], presetValue(key), (v) => onParam(key, v), note));
    }
    body.append(s);
  }
  renderOutput();
}

function renderOutput() {
  const id = state.selected;
  if (id === 'source') return;
  $('#out-file').textContent = fileFor(id);
  $('#out-file').title = fileFor(id);
  $('#out-template').value = state.template;
  const bits = segmentField('bits', { label: 'Bit depth', options: [[8, '8-bit'], [16, '16-bit']] }, state.bits[id], (v) => {
    state.bits[id] = v;
    updateMapCards();
    saveSettings();
  });
  $('#out-bits').replaceChildren(bits);
}

function buildScene() {
  const body = $('#scene-body');
  body.replaceChildren();
  for (const key of SCENE_FIELDS) {
    body.append(buildField(key, FIELDS[key], state.params[key], DEFAULT_PARAMS[key], (v) => onParam(key, v)));
  }
}

function resetSelectedToPreset() {
  const keys = INSPECTOR[state.selected].flatMap((s) => s.fields);
  let gpu = false;
  for (const k of keys) {
    const v = k === 'normalFormat' ? engineCfg().normalFormat
      : PREP_PARAMS.has(k) ? DEFAULT_PARAMS[k] : presetValue(k);
    if (state.params[k] !== v) {
      state.params[k] = v;
      if (GPU_PARAMS.has(k)) gpu = true;
      if (PREP_PARAMS.has(k)) { state.prepDirty = true; gpu = true; }
    }
  }
  saveSettings();
  updateMapCards();
  renderInspector();
  if (gpu) process(); else { applyScene(); drawThumbs(); draw2D(); }
}

function refreshAll() {
  updateMapCards();
  renderInspector();
  applyScene();
  $('#preset-name').textContent = state.preset;
}

// ---- Presets -------------------------------------------------------------------

function buildPresetMenu() {
  const list = $('#preset-list');
  list.replaceChildren();
  for (const name of Object.keys(PRESETS)) list.append(presetItem(name, false));
  const ulist = $('#user-preset-list');
  ulist.replaceChildren();
  for (const name of Object.keys(state.userPresets)) ulist.append(presetItem(name, true));
}

function presetItem(name, deletable) {
  const b = el('button', { type: 'button', class: 'menu-item' + (name === state.preset ? ' on' : '') }, [el('span', { text: name })]);
  b.addEventListener('click', () => { applyPreset(name); closePresetMenu(); });
  if (deletable) {
    const del = el('span', { class: 'del', title: `Delete ${name}`, text: '×', role: 'button', 'aria-label': `Delete preset ${name}` });
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      delete state.userPresets[name];
      if (state.preset === name) state.preset = 'Default';
      $('#preset-name').textContent = state.preset;
      buildPresetMenu();
      saveSettings();
    });
    b.append(del);
  }
  return b;
}

function applyPreset(name) {
  const p = presetParams(name);
  for (const k of PRESET_KEYS) state.params[k] = p[k] !== undefined ? p[k] : DEFAULT_PARAMS[k];
  state.preset = name;
  buildPresetMenu();
  buildScene();
  refreshAll();
  saveSettings();
  process();
}

function openPresetMenu() {
  buildPresetMenu();
  $('#preset-menu').hidden = false;
  $('#btn-preset').setAttribute('aria-expanded', 'true');
}
function closePresetMenu() {
  $('#preset-menu').hidden = true;
  $('#btn-preset').setAttribute('aria-expanded', 'false');
}

// ---- Loading -------------------------------------------------------------------

function toCanvasRGBA(rgba, w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer), w, h), 0, 0);
  return c;
}

function setSource(src, name) {
  state.source = { ...src, name };
  state.small = downsampleSource(src, PREVIEW_MAX);
  state.mode = src.channels === 1 ? 'height' : 'photo';
  state.prepDirty = true;
  state.prepared = null;
  state.cache2d = null;
  const sm = state.small;
  state.sourceCanvas = toCanvasRGBA(sourceRGBA(sm), sm.width, sm.height);
  const thumb = sourceRGBA(sm, THUMB);
  state.cards.source.canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(thumb.buffer), THUMB, THUMB), 0, 0);
  const sel = MAPS.find((m) => m.id === state.selected);
  if (sel && !available(sel)) state.selected = 'normal';
  state.name = baseNameFrom(name);
  $('#out-name').value = state.name;
  $('#file-name').textContent = name;
  $('#file-meta').textContent = `${src.width} × ${src.height} · ${src.bitDepth}-bit`;
  status(undefined, `Export at ${src.width} × ${src.height}`);
  updateMapCards();
  renderInspector();
  process();
}

async function loadFromFile(file) {
  try {
    status(`Loading ${file.name}…`);
    setSource(await sourceFromFile(file), file.name);
  } catch (e) {
    showError(String(e.message || e));
    status('Ready');
  }
}

async function loadFromPath(path) {
  try {
    status(`Loading ${fileName(path)}…`);
    setSource(await decodeImageNative(path), fileName(path));
  } catch (e) {
    showError(String(e.message || e));
    status('Ready');
  }
}

// ---- Processing ----------------------------------------------------------------

async function process() {
  if (!state.proc || !state.small) return;
  if (state.busy || state.exporting) { state.dirty = true; return; }
  state.busy = true;
  document.body.dataset.busy = '1'; // read by the automated tests
  try {
    do {
      state.dirty = false;
      const t0 = performance.now();
      if (state.prepDirty || !state.prepared) {
        state.prepDirty = false;
        state.prepared = prepare(state.small, state.params, state.mode);
      }
      const { heightField, albedo, width, height } = state.prepared;
      state.result = await state.proc.run(heightField, width, height, gpuParams());
      state.result.albedo = albedo;
      state.version++;
      const ms = performance.now() - t0;
      updatePreview();
      drawThumbs();
      draw2D();
      status(`Preview ${width} × ${height} · ${ms.toFixed(0)} ms`);
    } while (state.dirty);
  } catch (e) {
    showError(String(e.message || e));
  } finally {
    state.busy = false;
    delete document.body.dataset.busy;
  }
}

function materialParams() {
  const p = state.params;
  return {
    roughness: p.roughness, metallic: p.metallic, color: p.color,
    displacement: p.displacement, normalFormat: p.normalFormat,
    aoStrength: p.aoStrength, tiling: p.tiling,
  };
}

function applyScene() {
  const pv = state.preview;
  if (!pv) return;
  pv.setModel(state.params.model);
  pv.setAutoRotate(state.params.autoRotate);
  pv.setSpinLight(state.params.spinLight);
  pv.setMaterial(materialParams());
  for (const b of document.querySelectorAll('[data-model]')) b.classList.toggle('on', b.dataset.model === state.params.model);
}

function updatePreview() {
  const r = state.result;
  if (!r) return;
  const opts = displayOpts();
  state.preview.setMaps({
    normal: displayRGBA('normal', r, opts, true),
    ao: displayRGBA('ao', r, opts, true),
    height: displayRGBA('height', r, opts, true),
    albedo: r.albedo ? displayRGBA('albedo', r, opts, true) : null,
  }, r.width, r.height);
  applyScene();
}

// ---- 2D view -------------------------------------------------------------------

function layers2D() {
  const r = state.result;
  const opts = displayOpts();
  const key = `${state.version}|${state.selected}|${opts.packing}|${opts.roughness}|${opts.metallic}`;
  if (!state.cache2d || state.cache2d.key !== key) {
    const map = state.selected === 'source'
      ? state.sourceCanvas
      : toCanvasRGBA(displayRGBA(state.selected, r, opts), r.width, r.height);
    state.cache2d = { key, map, src: state.sourceCanvas };
  }
  return state.cache2d;
}

function draw2D() {
  const r = state.result;
  if (!r || state.view !== '2d') return;
  const { map, src } = layers2D();
  const c = $('#view2d');
  const ctx = c.getContext('2d');
  const comparing = state.compare && !state.tile;
  const tile = state.tile ? 3 : 1;
  c.width = r.width * tile;
  c.height = r.height * tile;
  for (let ty = 0; ty < tile; ty++) for (let tx = 0; tx < tile; tx++) ctx.drawImage(map, tx * r.width, ty * r.height);
  if (comparing && src) {
    const sx = Math.round(state.split * r.width);
    if (sx > 0) ctx.drawImage(src, 0, 0, sx, r.height, 0, 0, sx, r.height);
    const lw = Math.max(2, r.width / 400);
    ctx.fillStyle = '#ff8a3d';
    ctx.fillRect(sx - lw / 2, 0, lw, r.height);
    const rad = Math.max(10, r.width / 48);
    ctx.beginPath();
    ctx.arc(sx, r.height / 2, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1a0e04';
    ctx.lineWidth = Math.max(1.5, rad / 6);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(sx - rad * 0.2, r.height / 2 - rad * 0.4); ctx.lineTo(sx - rad * 0.55, r.height / 2); ctx.lineTo(sx - rad * 0.2, r.height / 2 + rad * 0.4);
    ctx.moveTo(sx + rad * 0.2, r.height / 2 - rad * 0.4); ctx.lineTo(sx + rad * 0.55, r.height / 2); ctx.lineTo(sx + rad * 0.2, r.height / 2 + rad * 0.4);
    ctx.stroke();
  }
  c.classList.toggle('splitting', comparing);
  $('#badge-left').hidden = !comparing;
  $('#badge-left').textContent = state.mode === 'photo' ? 'Original photo' : 'Source height';
  $('#badge-right').hidden = !comparing;
  $('#badge-right').textContent = mapLabel(state.selected);
}

function setView(view) {
  state.view = view;
  const is3d = view === '3d';
  $('#view-3d').classList.toggle('on', is3d);
  $('#view-3d').setAttribute('aria-pressed', String(is3d));
  $('#view-2d').classList.toggle('on', !is3d);
  $('#view-2d').setAttribute('aria-pressed', String(!is3d));
  $('#tools-3d').hidden = !is3d;
  $('#tools-env').hidden = !is3d;
  $('#tools-2d').hidden = is3d;
  $('#view3d').hidden = !is3d;
  state.preview.setActive(is3d);
  $('#view2d-wrap').hidden = is3d;
  draw2D();
}

function setCompare(on) {
  state.compare = on;
  if (on) state.tile = false;
  $('#btn-compare').setAttribute('aria-pressed', String(state.compare));
  $('#btn-tile').setAttribute('aria-pressed', String(state.tile));
  draw2D();
}

function setTile(on) {
  state.tile = on;
  if (on) state.compare = false;
  $('#btn-compare').setAttribute('aria-pressed', String(state.compare));
  $('#btn-tile').setAttribute('aria-pressed', String(state.tile));
  draw2D();
}

function wireSplitDrag() {
  const c = $('#view2d');
  const setFrom = (e) => {
    const rect = c.getBoundingClientRect();
    state.split = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    draw2D();
  };
  c.addEventListener('pointerdown', (e) => {
    if (!state.compare || state.tile) return;
    c.setPointerCapture(e.pointerId);
    setFrom(e);
  });
  c.addEventListener('pointermove', (e) => { if (c.hasPointerCapture(e.pointerId)) setFrom(e); });
  c.addEventListener('pointerup', (e) => { if (c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId); });
}

// ---- Export --------------------------------------------------------------------

async function doExport() {
  if (!state.source || state.exporting) return;
  const opts = exportOpts();
  if (!MAPS.some((m) => opts.enabled[m.id])) { showError('Select at least one map to export.'); return; }

  let folder = null;
  if (isTauri()) {
    let last = null;
    try { last = localStorage.getItem(LAST_FOLDER_KEY); } catch { /* optional */ }
    folder = await pickFolder(last);
    if (!folder) return;
    try { localStorage.setItem(LAST_FOLDER_KEY, folder); } catch { /* optional */ }
  }

  state.exporting = true;
  updateMapCards();
  while (state.busy) await new Promise((r) => setTimeout(r, 20)); // shared GPU buffers
  try {
    const { width, height } = state.source;
    status(`Preparing ${width} × ${height} source…`);
    const t0 = performance.now();
    await new Promise((r) => setTimeout(r, 30)); // let the status paint
    const prep = prepare(state.source, state.params, state.mode);
    status(`Processing ${width} × ${height} for export…`);
    const res = await state.proc.run(prep.heightField, width, height, gpuParams(), { fresh: true, bandRows: 256 });
    res.albedo = prep.albedo;
    status('Encoding PNGs…');
    const files = await buildExports(res, opts);
    if (folder) {
      for (const f of files) await writeFileNative(await joinPath(folder, f.name), f.bytes);
    } else if (files.length === 1) {
      downloadBytes(files[0].name, files[0].bytes);
    } else {
      // Web version: one ZIP instead of a burst of downloads.
      downloadBytes(`${state.name}_maps.zip`, makeZip(files), 'application/zip');
    }
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    status(`Exported ${files.length} maps${folder ? ` to ${folder}` : ''} in ${secs} s`);
  } catch (e) {
    showError(`Export failed: ${e.message || e}`, true);
    status('Export failed');
  } finally {
    state.exporting = false;
    updateMapCards();
    if (state.dirty) process();
  }
}

// ---- Wiring --------------------------------------------------------------------

const isTyping = (e) => {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
};

function wire() {
  $('#btn-open').addEventListener('click', async () => {
    if (isTauri()) {
      const path = await pickImagePath();
      if (path) loadFromPath(path);
    } else {
      $('#file-input').click();
    }
  });
  $('#file-input').addEventListener('change', (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) loadFromFile(f);
  });
  $('#btn-sample').addEventListener('click', () => setSource(sourceFromHeight(sampleBricks()), 'Sample_Bricks.png'));
  $('#btn-sample-photo').addEventListener('click', loadSamplePhoto);

  // Presets
  $('#btn-preset').addEventListener('click', (e) => {
    e.stopPropagation();
    if ($('#preset-menu').hidden) openPresetMenu(); else closePresetMenu();
  });
  $('#preset-menu').addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', closePresetMenu);
  $('#preset-save').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#preset-save-name').value.trim();
    if (!name) return;
    if (PRESETS[name]) { showError(`"${name}" is a built-in preset. Pick another name.`); return; }
    const values = {};
    for (const k of PRESET_KEYS) values[k] = state.params[k];
    state.userPresets[name] = values;
    state.preset = name;
    $('#preset-save-name').value = '';
    $('#preset-name').textContent = name;
    buildPresetMenu();
    saveSettings();
  });

  // View
  $('#view-3d').addEventListener('click', () => setView('3d'));
  $('#view-2d').addEventListener('click', () => setView('2d'));
  $('#btn-compare').addEventListener('click', () => setCompare(!state.compare));
  $('#btn-tile').addEventListener('click', () => setTile(!state.tile));
  for (const b of document.querySelectorAll('[data-model]')) {
    b.addEventListener('click', () => onParam('model', b.dataset.model));
  }
  wireSplitDrag();

  // Environment
  $('#btn-hdri').addEventListener('click', () => $('#hdri-input').click());
  $('#hdri-input').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      await state.preview.loadHDRI(f);
      $('#env-name').textContent = f.name.replace(/\.hdr$/i, '');
      $('#btn-hdri-reset').hidden = false;
    } catch (err) {
      showError(`Could not load HDRI: ${err.message || err}`);
    }
  });
  $('#btn-hdri-reset').addEventListener('click', () => {
    state.preview.resetEnvironment();
    $('#env-name').textContent = 'Studio';
    $('#btn-hdri-reset').hidden = true;
  });

  // Output
  $('#out-name').addEventListener('input', () => {
    state.name = $('#out-name').value.trim().replace(/[^\w\-]+/g, '_') || 'Texture';
    renderOutput();
  });
  $('#out-template').addEventListener('change', () => {
    const t = $('#out-template').value.trim();
    state.template = t.includes('{suffix}') ? t : engineCfg().template;
    renderOutput();
    saveSettings();
  });
  $('#btn-reset-map').addEventListener('click', resetSelectedToPreset);
  $('#btn-export').addEventListener('click', doExport);

  // Drag & drop: native paths in the desktop app, File objects in the browser.
  const overlay = $('#drop-overlay');
  if (isTauri()) {
    onNativeDrop(({ type, path }) => {
      overlay.hidden = !(type === 'enter' || type === 'over');
      if (type !== 'drop' || !path) return;
      if (/\.hdr$/i.test(path)) showError('To use an HDRI as the environment, click the Studio button in the viewport.');
      else loadFromPath(path);
    });
  } else {
    let depth = 0;
    window.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; overlay.hidden = false; });
    window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) overlay.hidden = true; });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      depth = 0;
      overlay.hidden = true;
      const f = e.dataTransfer.files[0];
      if (!f) return;
      if (/\.hdr$/i.test(f.name)) {
        state.preview.loadHDRI(f).then(() => {
          $('#env-name').textContent = f.name.replace(/\.hdr$/i, '');
          $('#btn-hdri-reset').hidden = false;
        }).catch((err) => showError(String(err.message || err)));
      } else {
        loadFromFile(f);
      }
    });
  }

  // Keyboard
  window.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'e') { e.preventDefault(); doExport(); return; }
    if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); $('#btn-open').click(); return; }
    if (e.key === 'Escape') { closePresetMenu(); return; }
    if (mod || e.altKey || isTyping(e)) return;
    if (e.key === '0') { selectMap('source'); return; }
    const m = MAPS.find((x) => x.key === e.key);
    if (m && available(m)) { selectMap(m.id); return; }
    const k = e.key.toLowerCase();
    if (k === 'v') setView(state.view === '3d' ? '2d' : '3d');
    else if (k === 'c' && state.view === '2d') setCompare(!state.compare);
    else if (k === 't' && state.view === '2d') setTile(!state.tile);
  });
}

async function loadSamplePhoto() {
  try {
    status('Loading sample photo…');
    const resp = await fetch(`${import.meta.env.BASE_URL}samples/asphalt_02_diff_1k.jpg`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const file = new File([await resp.blob()], 'Asphalt_02.jpg');
    await loadFromFile(file);
  } catch (e) {
    showError(`Could not load the sample photo: ${e.message || e}`);
  }
}

// Read-only handle for debugging in the console and for the automated tests.
window.__mapsmith = { get state() { return state; }, version: '0.4.0' };

async function start() {
  // The logo links to the landing page on the web; the desktop app has none.
  if (isTauri()) $('#brand-link').removeAttribute('href');
  loadSettings();
  buildEngine();
  buildMapList();
  buildScene();
  state.preview = new Preview($('#view3d'));
  refreshAll();
  wire();
  try {
    state.proc = await Processor.create();
    state.proc.onLost = () => showError('The GPU device was lost (driver reset). Restart Mapsmith.', true);
    $('#status-gpu').textContent = state.proc.adapterName;
    status('Ready');
    setSource(sourceFromHeight(sampleBricks()), 'Sample_Bricks.png');
  } catch (e) {
    showError(String(e.message || e), true);
    status('WebGPU unavailable');
  }
}

start();
