// Bridges to the native (Tauri) side. Every Tauri import is dynamic, so the
// same frontend also runs as a plain web page in Chrome/Edge.

export const isTauri = () => typeof window !== 'undefined' && !!window.__TAURI_INTERNALS__;

const IMAGE_EXTENSIONS = ['png', 'tif', 'tiff', 'exr', 'jpg', 'jpeg', 'tga', 'bmp', 'webp'];

async function invoke(cmd, args, options) {
  const core = await import('@tauri-apps/api/core');
  return core.invoke(cmd, args, options);
}

export async function pickImagePath() {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const picked = await open({
    multiple: false,
    directory: false,
    filters: [{ name: 'Height map', extensions: IMAGE_EXTENSIONS }],
  });
  return typeof picked === 'string' ? picked : null;
}

export async function pickFolder(defaultPath) {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const picked = await open({ directory: true, multiple: false, defaultPath: defaultPath || undefined });
  return typeof picked === 'string' ? picked : null;
}

/**
 * Native decode: 8/16/32-bit PNG, TIFF, EXR, JPG, TGA, BMP at full precision.
 * Returns a raw source (see io/source.js): u16 data for integer files, f32 linear for float files.
 */
export async function decodeImageNative(path) {
  const buf = await invoke('decode_image', { path });
  const dv = new DataView(buf);
  const width = dv.getUint32(0, true);
  const height = dv.getUint32(4, true);
  const bitDepth = dv.getUint32(8, true);
  const flags = dv.getUint32(12, true);
  const float = (flags & 1) === 1;
  const channels = (flags >> 8) & 0xff;
  const n = width * height * channels;
  const data = float ? new Float32Array(buf, 16, n) : new Uint16Array(buf, 16, n);
  return { width, height, bitDepth, channels, linear: float, max: float ? 1 : 65535, data };
}

export async function writeFileNative(path, bytes) {
  await invoke('write_file', bytes, { headers: { path: encodeURIComponent(path) } });
}

export async function joinPath(dir, name) {
  const { join } = await import('@tauri-apps/api/path');
  return join(dir, name);
}

export function fileName(path) {
  return path.split(/[\\/]/).pop();
}

/** Native drag & drop (gives real file paths). Handler gets {type, path}. */
export async function onNativeDrop(handler) {
  const { getCurrentWebview } = await import('@tauri-apps/api/webview');
  return getCurrentWebview().onDragDropEvent((event) => {
    const p = event.payload;
    if (p.type === 'drop') handler({ type: 'drop', path: p.paths && p.paths[0] });
    else handler({ type: p.type });
  });
}

/** Browser fallback: trigger a download. */
export function downloadBytes(name, bytes, mime = 'image/png') {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
