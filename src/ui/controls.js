import { decimals } from './schema.js';

function el(tag, attrs = {}, children = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of [].concat(children)) if (c) e.append(c);
  return e;
}
export { el };

let uid = 0;

/**
 * Range field: scrubbable label + numeric input + slim slider.
 * Drag the label sideways to change the value (Shift = fine); double-click the label to reset.
 * onChange(value) fires continuously.
 */
export function rangeField(key, def, value, defaultValue, onChange) {
  const id = `f-${key}-${++uid}`;
  const dec = decimals(def.step);
  const fmt = (v) => Number(v).toFixed(dec);
  const clamp = (v) => Math.min(def.max, Math.max(def.min, v));
  const snap = (v) => Math.round(v / def.step) * def.step;

  const tip = `${def.hint ? `${def.hint}. ` : ''}Drag to adjust, double-click to reset.`;
  const label = el('label', { class: 'f-label scrub', for: id, title: tip, text: def.label });
  const num = el('input', { class: 'f-num', id, type: 'text', inputmode: 'decimal', value: fmt(value), spellcheck: 'false' });
  const slider = el('input', { class: 'f-slider', type: 'range', min: def.min, max: def.max, step: def.step, value, 'aria-label': def.label, tabindex: '-1' });

  const paint = (v) => {
    const p = ((v - def.min) / (def.max - def.min)) * 100;
    slider.style.setProperty('--p', `${p}%`);
  };
  const set = (v, emit = true) => {
    v = clamp(snap(v));
    num.value = fmt(v);
    slider.value = v;
    paint(v);
    if (emit) onChange(v);
  };
  paint(value);

  slider.addEventListener('input', () => set(parseFloat(slider.value)));
  num.addEventListener('change', () => {
    const v = parseFloat(num.value.replace(',', '.'));
    if (Number.isFinite(v)) set(v); else num.value = fmt(slider.value);
  });
  num.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const mult = e.shiftKey ? 10 : 1;
      set(parseFloat(slider.value) + (e.key === 'ArrowUp' ? 1 : -1) * def.step * mult);
    } else if (e.key === 'Enter') {
      num.blur();
    }
  });

  // Scrub on the label
  let startX = 0, startV = 0, moved = false;
  label.addEventListener('pointerdown', (e) => {
    startX = e.clientX; startV = parseFloat(slider.value); moved = false;
    label.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  label.addEventListener('pointermove', (e) => {
    if (!label.hasPointerCapture(e.pointerId)) return;
    const dx = e.clientX - startX;
    if (Math.abs(dx) > 2) moved = true;
    const range = def.max - def.min;
    const perPx = (range / 240) * (e.shiftKey ? 0.1 : 1);
    if (moved) set(startV + dx * perPx);
  });
  label.addEventListener('pointerup', (e) => {
    label.releasePointerCapture(e.pointerId);
    if (!moved) num.focus();
  });
  label.addEventListener('dblclick', () => set(defaultValue));

  return el('div', { class: 'field range' }, [
    el('div', { class: 'f-row' }, [label, num]),
    slider,
  ]);
}

export function segmentField(key, def, value, onChange, note) {
  const buttons = def.options.map(([v, text]) => {
    const b = el('button', { type: 'button', class: v === value ? 'on' : '', 'aria-pressed': String(v === value), text });
    b.addEventListener('click', () => {
      for (const o of buttons) { o.classList.remove('on'); o.setAttribute('aria-pressed', 'false'); }
      b.classList.add('on');
      b.setAttribute('aria-pressed', 'true');
      onChange(v);
    });
    return b;
  });
  const head = el('div', { class: 'f-row' }, [
    el('span', { class: 'f-label', text: def.label }),
    note ? el('span', { class: 'f-note', text: note }) : null,
  ]);
  return el('div', { class: 'field segment' }, [
    head,
    el('div', { class: 'seg', role: 'group', 'aria-label': def.label, style: `grid-template-columns: repeat(${def.options.length}, minmax(0, 1fr))` }, buttons),
  ]);
}

export function toggleField(key, def, value, onChange) {
  const id = `f-${key}-${++uid}`;
  const input = el('input', { type: 'checkbox', id, class: 'switch', role: 'switch' });
  input.checked = !!value;
  input.addEventListener('change', () => onChange(input.checked));
  return el('div', { class: 'field toggle', title: def.hint || '' }, [
    el('label', { class: 'f-label', for: id, text: def.label }),
    input,
  ]);
}

export function colorField(key, def, value, onChange) {
  const id = `f-${key}-${++uid}`;
  const input = el('input', { type: 'color', id, value });
  input.addEventListener('input', () => onChange(input.value));
  return el('div', { class: 'field toggle' }, [
    el('label', { class: 'f-label', for: id, text: def.label }),
    input,
  ]);
}

export function buildField(key, def, value, defaultValue, onChange, note) {
  switch (def.type) {
    case 'range': return rangeField(key, def, value, defaultValue, onChange);
    case 'segment': return segmentField(key, def, value, onChange, note);
    case 'toggle': return toggleField(key, def, value, onChange);
    case 'color': return colorField(key, def, value, onChange);
    default: throw new Error(`Unknown field type ${def.type}`);
  }
}
