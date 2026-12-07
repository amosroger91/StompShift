// SORAN Dual Stomp (Lite): catalogue, preset records, SysEx framing and uploads.
// Port of stompshift/soran.py plus the parts of open-stomp-lib (MIT OR Apache-2.0) the browser needs:
// records.rs, pack.rs, midi.rs (frames/parse/assembler), upload.rs. Records are always patched over a
// record the pedal sent (live, or from a backup); unknown bytes are kept.
import { D, pyRound } from './data.js';

export const DEFAULT_CHAIN = ['GATE', 'OD/FX', 'AMP', 'CAB', 'EQ', 'MOD', 'DELAY', 'REVERB'];
export const USER_BASE = 30;
export const PRESET_LEN = 110;
const PARAM_LAYOUT = [[25, 26], [32, 33], [41, 42], [61, 62], [66, 67], [73, 74], [20, 21], [48, 49]];

export function modules() { return D.catalog.modules; }
export function mod(label) {
  const m = D.catalog.modules.find((x) => x.label === label);
  if (!m) throw new Error(`unknown module ${label}`);
  return m;
}
export function modByIndex(i) { return D.catalog.modules.find((x) => x.index === i); }

export function modelIndex(label, name) {
  const i = mod(label).models.indexOf(name);
  if (i < 0) throw new Error(`${label} has no model ${JSON.stringify(name)} (catalogue: ${mod(label).models})`);
  return i;
}
export function params(label, model) { return mod(label).params[model] || []; }
export function paramNames(label, model) { return params(label, model).map((d) => d.name); }
export function paramSlot(label, model, pname) {
  const d = params(label, model).find((x) => x.name === pname);
  if (!d) throw new Error(`${label} model ${model} has no parameter ${pname}`);
  return d.slot;
}
export function enumChoices(label, model, pname) {
  const d = params(label, model).find((x) => x.name === pname);
  return d ? [...d.choices] : [];
}
export function formatParam(d, v) {
  if (d.kind === 'knob') return String(v);
  if (d.kind === 'bipolar') { const x = v - 50; return `${x >= 0 ? '+' : ''}${x}`; }
  return d.choices[v] !== undefined ? d.choices[v] : String(v);
}

// ---------------------------------------------------------------------------------- unit tables
export function nearestIndex(table, hz) {
  if (hz <= table[0]) return 0;
  if (hz >= table[table.length - 1]) return table.length - 1;
  let i = 0;
  while (table[i] < hz) i++;                     // bisect_left
  const lo = table[i - 1]; const hi = table[i];
  return Math.abs(Math.log(hz / lo)) <= Math.abs(Math.log(hi / hz)) ? i - 1 : i;
}
export function lowCutRaw(hz) { return nearestIndex(D.soran_tables.cab_low_cut_hz, hz); }
export function highCutRaw(hz) { return nearestIndex(D.soran_tables.cab_high_cut_hz, hz); }

export function delayTimeRaw(ms) {
  const cal = D.soran_calibration || {};
  let pts = cal.delay_time_ms;
  if (pts && pts.length) {
    pts = [...pts].sort((a, b) => a[1] - b[1]);
    const xs = pts.map((p) => p[1]); const ys = pts.map((p) => p[0]);
    if (ms <= xs[0]) return [Math.trunc(ys[0]), true];
    if (ms >= xs[xs.length - 1]) return [Math.trunc(ys[ys.length - 1]), true];
    let i = 0; while (xs[i] < ms) i++;
    const f = (ms - xs[i - 1]) / (xs[i] - xs[i - 1]);
    return [pyRound(ys[i - 1] + f * (ys[i] - ys[i - 1])), true];
  }
  const mx = Number(cal.delay_time_assumed_max_ms ?? 1000.0);
  return [Math.max(0, Math.min(100, pyRound(ms / mx * 100))), false];
}

export function eqDbRaw(db) {
  const cal = D.soran_calibration || {};
  const span = Number(cal.eq_db_per_side ?? 12.0);
  return [Math.max(0, Math.min(100, pyRound(50 + db * 50.0 / span))), Boolean(cal.eq_db_verified)];
}

export function asciiName(name, n = 16) {
  const out = Array.from(name, (c) => (c >= ' ' && c <= '~' ? c : '?')).join('');
  return out.slice(0, n).replace(/\s+$/, '');
}

// ---------------------------------------------------------------------------------- patches
// patch = {name, volume, chain:[labels], modules:{label:{module,on,model,params:{NAME:value}}}}
export function modelName(label, model) { return mod(label).models[model] ?? `#${model}`; }

export function validatePatch(patch) {
  const errs = [];
  if ([...patch.chain].sort().join() !== [...DEFAULT_CHAIN].sort().join()) {
    errs.push(`chain must contain each of the 8 modules once: ${patch.chain}`);
  }
  if (!(patch.volume >= 0 && patch.volume <= 100)) errs.push(`volume ${patch.volume} out of 0-100`);
  for (const [label, ms] of Object.entries(patch.modules)) {
    let m;
    try { m = mod(label); } catch { errs.push(`unknown module ${label}`); continue; }
    const n = m.models.length;
    if (!(ms.model >= 0 && ms.model < n)) { errs.push(`${label} model ${ms.model} out of range 0-${n - 1}`); continue; }
    const names = paramNames(label, ms.model);
    for (const [p, v] of Object.entries(ms.params)) {
      if (!names.includes(p)) errs.push(`${label} ${modelName(label, ms.model)} has no parameter ${p} (has ${names})`);
      const ch = enumChoices(label, ms.model, p);
      const hi = ch.length ? ch.length - 1 : 100;
      if (!(Number.isInteger(v) && v >= 0 && v <= hi)) errs.push(`${label} ${p}=${v} out of range 0-${hi}`);
    }
  }
  return errs;
}

// ---------------------------------------------------------------------------------- records
export function decodeRecord(raw) {
  if (raw.length < PRESET_LEN) throw new Error('record too short');
  raw = Uint8Array.from(raw.slice(0, PRESET_LEN));
  const p = { index: raw[0], modules: [], volume: raw[78], chain: [6, 0, 1, 2, 7, 3, 4, 5], name: '', raw };
  for (const m of modules()) {
    const i = m.index;
    const head = raw[12 + i];
    const first = PARAM_LAYOUT[i][1];
    const prm = new Array(12).fill(0);
    for (let k = 0; k < m.param_bytes; k++) prm[k] = raw[first + k];
    p.modules[i] = { on: (head & 0x40) === 0, model: head & 0x3f, params: prm };
  }
  const ch = Array.from(raw.slice(82, 90));
  if (validChain(ch)) p.chain = ch;
  p.name = asciiField(raw.slice(94, 110));
  return p;
}

export function validChain(chain) {
  return chain.length === 8 && [0, 1, 2, 3, 4, 5, 6, 7].every((m) => chain.includes(m));
}

export function paramCount(m, model) { return m.label === 'CAB' ? 5 : (m.params[model] || []).length; }

export function nameBytes(name) {
  const b = new Uint8Array(16);
  Array.from(name).slice(0, 16).forEach((c, i) => { b[i] = c >= ' ' && c <= '~' ? c.charCodeAt(0) : 0x3f; });
  return b;
}

export function asciiField(b) {
  let s = '';
  for (const c of b) { if (c === 0) break; s += c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : '?'; }
  return s.replace(/\s+$/, '');
}

export function encodeRecord(p) {
  const raw = Uint8Array.from(p.raw);
  raw[0] = p.index;
  for (const m of modules()) {
    const i = m.index; const st = p.modules[i];
    if ((raw[12 + i] & 0x3f) !== st.model) raw[PARAM_LAYOUT[i][0]] = paramCount(m, st.model);
    raw[12 + i] = (st.on ? 0 : 0x40) | (st.model & 0x3f);
    const first = PARAM_LAYOUT[i][1];
    for (let k = 0; k < m.param_bytes; k++) raw[first + k] = st.params[k];
  }
  raw[78] = p.volume;
  raw.set(p.chain, 82);
  raw.set(nameBytes(p.name), 94);
  return raw;
}

export function sameSound(a, b) {
  if (a.volume !== b.volume || a.chain.join() !== b.chain.join()) return false;
  return modules().every((m) => {
    const x = a.modules[m.index]; const y = b.modules[m.index];
    return x.on === y.on && x.model === y.model
      && (m.params[x.model] || []).every((d) => x.params[d.slot] === y.params[d.slot]);
  });
}

// Patch over a record the pedal sent. Modules not in the patch are switched off (settings kept).
export function buildRecord(patch, baseRaw, index) {
  const errs = validatePatch(patch);
  if (errs.length) throw new Error(`invalid patch: ${errs.join('; ')}`);
  const p = decodeRecord(baseRaw);
  for (const [label, ms] of Object.entries(patch.modules)) {
    const m = mod(label);
    const cur = [...p.modules[m.index].params];
    for (const [pname, v] of Object.entries(ms.params)) cur[paramSlot(label, ms.model, pname)] = v;
    p.modules[m.index] = { on: ms.on, model: ms.model & 0x3f, params: cur };
  }
  for (const m of modules()) if (!(m.label in patch.modules)) p.modules[m.index].on = false;
  p.chain = patch.chain.map((c) => mod(c).index);
  p.volume = patch.volume;
  p.name = asciiName(patch.name);
  p.index = index;
  return p;
}

export function describeRecord(p) {
  const out = [`'${p.name}' vol ${p.volume} chain ${p.chain.map((c) => modByIndex(c).label).join(' > ')}`];
  for (const m of modules()) {
    const ms = p.modules[m.index];
    const ps = (m.params[ms.model] || []).map((d) => `${d.name}=${formatParam(d, ms.params[d.slot])}`).join(', ');
    out.push(`  ${m.label.padEnd(6)} ${ms.on ? 'ON ' : 'off'} ${modelName(m.label, ms.model).padEnd(16)} ${ps}`);
  }
  return out;
}

// ---------------------------------------------------------------------------------- SysEx
export function pack(data) {
  const out = []; let acc = 0; let nbits = 0;
  for (const b of data) {
    acc |= b << nbits; nbits += 8;
    while (nbits >= 7) { out.push(acc & 0x7f); acc >>>= 7; nbits -= 7; }
  }
  if (nbits > 0) out.push(acc & 0x7f);
  return out;
}
export function unpack(midi) {
  const out = []; let acc = 0; let nbits = 0;
  for (const b of midi) {
    acc |= (b & 0x7f) << nbits; nbits += 7;
    if (nbits >= 8) { out.push(acc & 0xff); acc >>>= 8; nbits -= 8; }
  }
  return out;
}

export const MFR = [0x00, 0x21, 0x7a];
export const UID = 0x70;
export const HOST_CH = 1;
export const CMD = { IrSlot: 0x09, Preset: 0x0b, EditBuffer: 0x0c, Chain: 0x0d, IrData: 0x10, PresetName: 0x12, System: 0x14, CurState: 0x15, Loop: 0x18, Drum: 0x19, UserAmp: 0x58, Tuner: 0x6f, Notify: 0x7e };

export function frame(cmd, dir, payload) {
  if (payload.some((b) => b >= 0x80)) throw new Error('payload byte >= 0x80');
  return [0xf0, ...MFR, UID, cmd, dir, ...payload, 0xf7];
}

export const req = {
  version: () => [0xf0, ...MFR, 0x00, 0xf7],
  product: () => [0xf0, ...MFR, 0x60, 0xf7],
  settings: () => frame(CMD.System, 0, []),
  preset: (i) => { const p = new Array(14).fill(0); p[0] = i & 0x7f; return frame(CMD.Preset, 0, p); },
  irSlot: (s) => frame(CMD.IrSlot, 0, [s]),
  userAmp: (s) => { const h = new Array(12).fill(0); h[1] = s; h[2] = 4; return frame(CMD.UserAmp, 0, pack(h)); },
};

export const host = {
  cc: (cc, v) => [0xb0 | HOST_CH, cc & 0x7f, v & 0x7f],
  program: (i) => [0xc0 | HOST_CH, i & 0x7f],
  head: (m, model, on) => host.cc(m.head_cc, (on ? 0 : 0x40) | (model & 0x3f)),
  presetName: (sourceSlot, name) => frame(CMD.PresetName, 1, [sourceSlot & 0x7f, ...Array.from(nameBytes(name), (b) => b & 0x7f)]),
  presetWrite: (p) => frame(CMD.Preset, 1, pack(encodeRecord(p))),
  savePreset: (sourceSlot, p) => [host.presetName(sourceSlot, p.name), host.presetWrite(p), host.program(p.index)],
};

// Parse one complete MIDI message (midi.rs Msg::parse)
export function parseMsg(b) {
  if (!b.length) return { type: 'other', bytes: [] };
  const s = b[0];
  if ((s & 0xf0) === 0xb0 && b.length >= 3) return { type: 'cc', ch: s & 0x0f, cc: b[1], val: b[2] };
  if ((s & 0xf0) === 0xc0 && b.length >= 2) return { type: 'pc', ch: s & 0x0f, prog: b[1] };
  if (s !== 0xf0 || b.length < 6 || b[1] !== MFR[0] || b[2] !== MFR[1] || b[3] !== MFR[2]) return { type: 'other', bytes: b };
  const end = b[b.length - 1] === 0xf7 ? b.length - 1 : b.length;
  const body = b.slice(4, end);
  if (body[0] !== UID || body.length < 3) return { type: 'short', kind: body[0], payload: body.slice(1) };
  const [cmd, dir] = [body[1], body[2]]; const payload = body.slice(3);
  if (cmd === CMD.Notify && payload.length >= 2) return { type: 'notify', what: payload[0], payload: payload.slice(2) };
  return { type: 'nep', cmd, dir, payload };
}

export class Assembler {
  constructor() { this.buf = []; }
  push(data) {
    this.buf.push(...data);
    const out = [];
    for (;;) {
      let start = this.buf.findIndex((x) => x >= 0x80);
      if (start < 0) start = this.buf.length;
      this.buf.splice(0, start);
      if (!this.buf.length) break;
      const s = this.buf[0];
      let len;
      if (s === 0xf0) { const e = this.buf.indexOf(0xf7); if (e < 0) break; len = e + 1; }
      else if (s >= 0xf8) len = 1;
      else {
        const hi = s & 0xf0;
        const need = hi === 0xc0 || hi === 0xd0 ? 2 : hi === 0xf0 ? 1 : 3;
        if (this.buf.length < need) break;
        const p = this.buf.slice(1, need).findIndex((x) => x >= 0x80);
        len = p >= 0 ? p + 1 : need;
      }
      out.push(this.buf.splice(0, len));
    }
    return out;
  }
}

// What answers a request (queue.rs Expect::of)
export function expectOf(bytes) {
  const m = parseMsg(bytes);
  if (m.type === 'short') return { kind: 'short', k: m.kind === 0x00 ? 0x10 : m.kind };
  if (m.type === 'nep' && m.dir === 1) return m.cmd === CMD.Chain ? { kind: 'reply', cmd: m.cmd } : { kind: 'ack', cmd: m.cmd };
  if (m.type === 'nep') return { kind: 'reply', cmd: m.cmd };
  return null;
}
export function expectMatches(e, m) {
  if (e.kind === 'short') return m.type === 'short' && m.kind === e.k && m.payload.length > 0;
  if (e.kind === 'reply') return m.type === 'nep' && m.cmd === e.cmd && m.dir === 2;
  return m.type === 'nep' && m.cmd === e.cmd && m.dir === 3;
}

// ---------------------------------------------------------------------------------- uploads (NAM)
export const CHUNK_BYTES = 136;
export const UPLOAD_FLOATS = 2048;

function u32le(v) { return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]; }
function chunkPacked(irSlot, slot, sub, offset, total, data) {
  return pack([irSlot, slot, sub, 0, ...u32le(offset), ...u32le(total), ...data]);
}
export function parseChunk(payload) {
  const raw = unpack(payload);
  if (raw.length < 12) return null;
  const rd = (o) => (raw[o] | (raw[o + 1] << 8) | (raw[o + 2] << 16) | (raw[o + 3] << 24)) >>> 0;
  return { irSlot: raw[0], slot: raw[1], sub: raw[2], offset: rd(4), total: rd(8), data: raw.slice(12) };
}
export function floatsToBytes(f) {
  const b = new Uint8Array(f.length * 4); const dv = new DataView(b.buffer);
  f.forEach((v, i) => dv.setFloat32(i * 4, v, true));
  return Array.from(b);
}
export function bytesToFloats(b) {
  const u = Uint8Array.from(b); const dv = new DataView(u.buffer);
  return Float32Array.from({ length: u.length / 4 }, (_, i) => dv.getFloat32(i * 4, true));
}
export function checkUpload(slot, data) {
  if (!(slot >= 0 && slot < 10)) throw new Error(`user slot ${slot} out of range (0-9)`);
  if (data.length !== UPLOAD_FLOATS) throw new Error(`${data.length} floats, the pedal takes exactly ${UPLOAD_FLOATS}`);
  if (!Array.from(data).every(Number.isFinite)) throw new Error('model data contains NaN or infinite values');
}
export function ampInfoFrame(slot, name, factor) {
  const raw = new Array(128).fill(0);
  Array.from(name).slice(0, 31).forEach((c, i) => { raw[i] = c >= ' ' && c <= '~' ? c.charCodeAt(0) : 0x3f; });
  raw.splice(32, 4, ...u32le(256));
  const fb = new Uint8Array(4); new DataView(fb.buffer).setFloat32(0, factor, true);
  raw.splice(52, 4, ...fb);
  return frame(CMD.UserAmp, 1, chunkPacked(0, slot, 3, 0, 128, raw));
}
// The official app's user AMP import: slot-info record, then the 2048 floats in 136-byte chunks.
export function userAmpUpload(slot, name, data, factor = 1.0) {
  checkUpload(slot, data);
  const bytes = floatsToBytes(data);
  const frames = [ampInfoFrame(slot, name, factor)];
  for (let off = 0; off < bytes.length; off += CHUNK_BYTES) {
    frames.push(frame(CMD.UserAmp, 1, chunkPacked(0, slot, 1, off, bytes.length, bytes.slice(off, off + CHUNK_BYTES))));
  }
  return frames;
}
export function userAmpRead(slot) {
  const frames = [];
  for (let off = 0; off < UPLOAD_FLOATS * 4; off += CHUNK_BYTES) frames.push(frame(CMD.UserAmp, 0, chunkPacked(0, slot, 0, off, UPLOAD_FLOATS * 4, [])));
  return frames;
}
export function parseUserAmpInfo(payload) {
  const c = parseChunk(payload);
  if (!c || (c.sub !== 3 && c.sub !== 4) || c.data.length < 128) return null;
  return { slot: c.slot, sub: c.sub, name: asciiField(c.data.slice(0, 32)) };
}
export function parseIrSlot(payload) {
  if (!payload.length) return null;
  const raw = unpack(payload.slice(1));
  return raw.length >= 4 ? { slot: payload[0], name: asciiField(raw.slice(4)) } : null;
}
