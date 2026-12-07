// Shared data (exported by web/build.py from the Python tool's sources). Load once with loadData().
export const D = {};

const FILES = ['catalog', 'helix_map', 'helix_models', 'soran_tables', 'soran_calibration'];

export async function loadData(readJson) {
  if (D.catalog) return D;
  if (!readJson) {
    readJson = async (name) => {
      const url = new URL(`../data/${name}.json`, import.meta.url);
      if (url.protocol === 'file:') {
        const { readFile } = await import('node:fs/promises');
        return JSON.parse(await readFile(url, 'utf8'));
      }
      return (await fetch(url)).json();
    };
  }
  const got = await Promise.all(FILES.map(readJson));
  FILES.forEach((n, i) => { D[n] = got[i]; });
  return D;
}

// Python's round(): half to even (int(round(x)) is used for every 0-100 value, so match it exactly).
export function pyRound(x) {
  const f = Math.floor(x);
  const diff = x - f;
  if (diff > 0.5) return f + 1;
  if (diff < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

export function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }

export function isNum(v) { return typeof v === 'number' && Number.isFinite(v); }

// Python-like float formatting for report text
export function fmt(x, digits = 0) { return Number(x).toFixed(digits); }
export function fmtG(x) { return String(Number(x)); }

export function hex(bytes) { return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''); }
export function unhex(s) {
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}

export function b64encode(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : bytes).toString('base64');
  let s = '';
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes.buffer || bytes);
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64decode(s) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(s, 'base64'));
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
export function floatsToB64(f32) {
  const b = new Uint8Array(f32.length * 4);
  const dv = new DataView(b.buffer);
  f32.forEach((v, i) => dv.setFloat32(i * 4, v, true));
  return b64encode(b);
}
export function b64ToFloats(s) {
  const b = b64decode(s);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out = new Float32Array(b.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = dv.getFloat32(i * 4, true);
  return out;
}
