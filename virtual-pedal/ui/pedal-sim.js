// Virtual SORAN Dual Stomp (Lite): a protocol-level simulator of the pedal's USB-MIDI side.
// It answers the SysEx commands exactly as open-stomp-lib documents the real unit (docs/protocol/commands.md,
// uploads.md, sysex.md), keeps what is written, and can inject faults. It does NOT run the pedal's firmware or
// audio: it only reproduces the documented protocol, so quirks of real firmware cannot show up here.
//
// Pure module (no DOM): used by the virtual pedal page and by the Node tests.
import * as S from '../../web/site/js/soran.js';
import { D } from '../../web/site/js/data.js';

const enc = (s, n) => { const b = new Array(n).fill(0); Array.from(s).slice(0, n).forEach((c, i) => { b[i] = c.charCodeAt(0) & 0x7f; }); return b; };
const u32le = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
const AMP_BYTES = S.UPLOAD_FLOATS * 4;                    // 8192 bytes of converted model data per user amp slot
const PARAM_LAYOUT = [[25, 26], [32, 33], [41, 42], [61, 62], [66, 67], [73, 74], [20, 21], [48, 49]];

export const DEFAULT_NAMES = ['Clean Room', 'Edge Pad', 'Crunch Rhythm', 'Ambient Swell', 'Lead Boost', 'Dotted 8th',
  'Shimmer Wash', 'Warm Blues', 'Chime Arps', 'Big Chorus'];

// A plausible preset record built from the catalogue (the virtual pedal's "factory" content: synthetic).
export function makeRecord(index, name, { amp = 0, on = [6, 1, 2, 7, 5] } = {}) {
  const raw = new Uint8Array(S.PRESET_LEN);
  raw[0] = index; raw[8] = 0x62;                          // byte 8 = 0x62 in every record seen on hardware
  for (const m of S.modules()) {
    const model = m.label === 'AMP' ? amp : m.label === 'CAB' ? amp : 0;
    raw[12 + m.index] = (on.includes(m.index) ? 0 : 0x40) | model;
    raw[PARAM_LAYOUT[m.index][0]] = S.paramCount(m, model);
    const ps = m.params[model] || [];
    for (let k = 0; k < m.param_bytes; k++) {
      const d = ps.find((x) => x.slot === k);
      raw[PARAM_LAYOUT[m.index][1] + k] = !d ? 0 : d.kind === 'enum' ? 0 : 50;
    }
  }
  raw[78] = 80;
  raw.set([6, 0, 1, 2, 7, 3, 4, 5], 82);
  raw.set(S.nameBytes(name), 94);
  return raw;
}

export function factoryState() {
  const ampModels = S.mod('AMP').models.length;
  const presets = Array.from({ length: 99 }, (_, i) => makeRecord(i, `${DEFAULT_NAMES[i % DEFAULT_NAMES.length]}${i >= DEFAULT_NAMES.length ? ` ${Math.floor(i / DEFAULT_NAMES.length) + 1}` : ''}`,
    { amp: (i * 7) % Math.min(ampModels, S.USER_BASE), on: i % 3 === 0 ? [6, 1, 2, 5] : [6, 0, 1, 2, 7, 4, 5] }));
  const userAmps = Array.from({ length: 10 }, (_, i) => ({ name: `USER AMP ${String(i + 1).padStart(2, '0')}`, data: null, factor: 1.0 }));
  const userIrs = Array.from({ length: 10 }, () => '--------');
  return { presets, userAmps, userIrs, current: 0, settings: new Array(20).fill(0) };
}

// State from an Open Stomp Manager / StompShift .ospreset backup.
export function stateFromBackup(d) {
  const st = factoryState();
  for (const p of d.presets || []) {
    if (p && p.index < 99 && /^[0-9a-f]+$/i.test(p.record || '') && p.record.length === S.PRESET_LEN * 2) {
      st.presets[p.index] = Uint8Array.from(p.record.match(/../g).map((h) => parseInt(h, 16)));
    }
  }
  for (const m of d.models || []) {
    if (m.kind !== 'amp' || !(m.slot >= 0 && m.slot < 10)) continue;
    let data = null;
    if (m.converted && m.converted.data) {
      const bin = atob(m.converted.data); const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      if (u.length === AMP_BYTES) data = u;
    }
    st.userAmps[m.slot] = { name: m.name || st.userAmps[m.slot].name, data, factor: m.converted?.factor ?? 1.0 };
  }
  if (d.settings && /^[0-9a-f]+$/i.test(d.settings)) st.settings = d.settings.match(/../g).map((h) => parseInt(h, 16));
  return st;
}

export class PedalSim {
  constructor(state = factoryState(), { firmware = 'V0.2.1-virtual', model = 'JME-01', product = 'JME STOMPBOX' } = {}) {
    this.st = state;
    this.id = { firmware, model, product };
    this.edit = Uint8Array.from(state.presets[state.current]);
    this.faults = { silent: false, dropAcks: 0, corruptAmpReadback: false, ignorePresetWrites: false, garbleNextPresetWrite: false, silentAmpReads: false };
    this.listeners = new Set();
    this.pendingUpload = null;   // {slot, name, factor, got}
  }

  on(f) { this.listeners.add(f); return () => this.listeners.delete(f); }
  emit(type, detail = {}) { for (const f of this.listeners) f(type, detail); }

  // ----------------------------------------------------------------------------------- hardware side
  select(i) {
    this.st.current = ((i % 99) + 99) % 99;
    this.edit = Uint8Array.from(this.st.presets[this.st.current]);
    this.emit('select', { index: this.st.current });
    return [[0xc0, this.st.current]];          // the pedal reports preset changes as PC on channel 1
  }
  toggleModule(mi) {
    this.edit[12 + mi] ^= 0x40;
    this.emit('edit', { module: mi });
    return [[0xb0, S.modByIndex(mi).head_cc & 0x7f, this.edit[12 + mi]]];
  }
  // SAVE button: keep the module on/off changes made on the pedal in the current preset (no MIDI goes out).
  saveEdit() {
    this.st.presets[this.st.current] = Uint8Array.from(this.edit);
    this.emit('stored', { index: this.st.current, local: true });
  }
  isEdited() { const p = this.st.presets[this.st.current]; return this.edit.some((v, i) => v !== p[i]); }
  renamePreset(i, name) { this.st.presets[i].set(S.nameBytes(name), 94); if (i === this.st.current) this.edit.set(S.nameBytes(name), 94); this.emit('stored', { index: i, rename: true }); }

  decoded(i) { return S.decodeRecord(i === 'edit' ? this.edit : this.st.presets[i]); }

  // ----------------------------------------------------------------------------------- MIDI side
  // Feed one complete MIDI message from the host; returns the messages the pedal sends back.
  receive(bytes) {
    if (this.faults.silent) return [];
    const m = S.parseMsg(bytes);
    const out = this.handle(m) || [];
    return out.filter((o) => {
      const p = S.parseMsg(o);
      if (p.type === 'nep' && p.dir === 3 && this.faults.dropAcks > 0) { this.faults.dropAcks--; this.emit('fault', { what: 'ack dropped' }); return false; }
      return true;
    });
  }

  ack(cmd, payload) { return S.frame(cmd, 3, payload); }

  handle(m) {
    if (m.type === 'short') {
      if (m.kind === 0x00) return [[0xf0, ...S.MFR, 0x10, ...enc(this.id.firmware, 32), ...enc(this.id.model, 6), 0, 0, 0xf7]];
      if (m.kind === 0x60) return [[0xf0, ...S.MFR, 0x60, ...enc(this.id.product, 24), 0x0a, 0, 0, 0, 0, 0, 0, 0, 0xf7]];
      return [];
    }
    if (m.type === 'pc' && m.ch === S.HOST_CH) return this.select(m.prog);
    if (m.type === 'cc' && m.ch === S.HOST_CH) {
      const mod = S.modules().find((x) => (x.head_cc & 0x7f) === m.cc);
      if (mod) { this.edit[12 + mod.index] = m.val; this.emit('edit', { module: mod.index }); }
      return [];
    }
    if (m.type !== 'nep') return [];
    const { cmd, dir, payload } = m;
    const C = S.CMD;
    if (dir === 0) {   // reads
      switch (cmd) {
        case C.System: return [S.frame(C.System, 2, S.pack(this.st.settings.slice(0, 20)))];
        case C.CurState: return [S.frame(C.CurState, 2, [this.st.current, 1, 0, 0, 0, 0, 0, 0])];
        case C.Drum: return [S.frame(C.Drum, 2, [0, 0, 0x32, 0, 0, 0x78, 0, 0])];
        case C.Loop: return [S.frame(C.Loop, 2, new Array(8).fill(0))];
        case C.Tuner: return [S.frame(C.Tuner, 2, [0, 0, 0x0a, 0, 0])];
        case C.IrSlot: {
          const slot = payload[0] ?? 0;
          if (slot >= 10) return [];
          return [S.frame(C.IrSlot, 2, [slot, ...S.pack([0, 0, 0, 0, ...enc(this.st.userIrs[slot], 32)])])];
        }
        case C.Preset: {
          const idx = S.unpack(payload)[0];
          if (!(idx >= 0 && idx < 99)) return [];
          this.emit('read', { what: 'preset', index: idx });
          return [S.frame(C.Preset, 2, S.pack(this.st.presets[idx]))];
        }
        case C.EditBuffer: return [S.frame(C.EditBuffer, 2, S.pack(this.edit))];
        case C.Chain: return [S.frame(C.Chain, 2, Array.from(this.edit.slice(82, 90)))];
        case C.UserAmp: return this.readUserAmp(payload);
        default: return [];
      }
    }
    if (dir === 1) {   // writes
      switch (cmd) {
        case C.PresetName: {
          const name = S.asciiField(payload.slice(1, 17));
          this.edit.set(S.nameBytes(name), 94);
          this.emit('edit', { name });
          return [this.ack(C.PresetName, new Array(8).fill(0))];
        }
        case C.Preset: {
          const raw = Uint8Array.from(S.unpack(payload).slice(0, S.PRESET_LEN));
          if (raw.length < S.PRESET_LEN || raw[0] >= 99) return [];
          if (this.faults.garbleNextPresetWrite) {
            this.faults.garbleNextPresetWrite = false;
            raw[78] = (raw[78] + 7) % 101;                   // stores a wrong volume once
            this.emit('fault', { what: `preset write to P${String(raw[0] + 1).padStart(2, '0')} garbled` });
          }
          if (this.faults.ignorePresetWrites) this.emit('fault', { what: `preset write to P${String(raw[0] + 1).padStart(2, '0')} ignored` });
          else {
            this.st.presets[raw[0]] = raw;
            if (raw[0] === this.st.current) this.edit = Uint8Array.from(raw);
            this.emit('stored', { index: raw[0] });
          }
          return [this.ack(C.Preset, S.pack(Array.from(raw.slice(0, 12))))];
        }
        case C.Chain: {
          this.edit.set(payload.slice(0, 8), 82); this.emit('edit', { chain: true });
          return [S.frame(C.Chain, 2, Array.from(this.edit.slice(82, 90)))];
        }
        case C.System: { this.st.settings = S.unpack(payload).slice(0, 20); return [this.ack(C.System, new Array(8).fill(0))]; }
        case C.UserAmp: return this.writeUserAmp(payload);
        default: return [];
      }
    }
    return [];
  }

  readUserAmp(payload) {
    if (this.faults.silentAmpReads) { this.emit('fault', { what: 'user amp read not answered' }); return []; }
    const h = S.unpack(payload);
    const slot = h[1]; const sub = h[2];
    if (!(slot >= 0 && slot < 10)) return [];
    const a = this.st.userAmps[slot];
    if (sub === 4) {
      const rec = new Array(128).fill(0);
      rec.splice(0, 32, ...enc(a.name, 32));
      rec.splice(32, 4, ...u32le(256));
      const fb = new Uint8Array(4); new DataView(fb.buffer).setFloat32(0, a.factor ?? 1.0, true);
      rec.splice(52, 4, ...fb);
      return [S.frame(S.CMD.UserAmp, 2, S.pack([0, slot, 4, 0, ...u32le(0), ...u32le(128), ...rec]))];
    }
    if (sub === 0) {
      const off = h[4] | (h[5] << 8) | (h[6] << 16) | (h[7] << 24);
      const data = new Array(S.CHUNK_BYTES).fill(0);
      if (a.data) for (let k = 0; k < S.CHUNK_BYTES && off + k < AMP_BYTES; k++) data[k] = a.data[off + k];
      if (this.faults.corruptAmpReadback && off === 0) { data[3] ^= 0x10; this.emit('fault', { what: `USER AMP ${slot + 1} read-back corrupted` }); }
      this.emit('read', { what: 'amp data', slot, offset: off });
      return [S.frame(S.CMD.UserAmp, 2, S.pack([0, slot, 0, 0, ...u32le(off), ...u32le(AMP_BYTES), ...data]))];
    }
    return [];
  }

  writeUserAmp(payload) {
    const c = S.parseChunk(payload);
    if (!c || !(c.slot >= 0 && c.slot < 10)) return [];
    const header = S.unpack(payload).slice(0, 12);
    const a = this.st.userAmps[c.slot];
    if (c.sub === 3) {          // slot info: name + factor; data chunks follow
      const name = S.asciiField(c.data.slice(0, 32));
      const factor = new DataView(Uint8Array.from(c.data.slice(52, 56)).buffer).getFloat32(0, true);
      this.pendingUpload = { slot: c.slot, name, factor, buf: new Uint8Array(AMP_BYTES), got: 0 };
      this.emit('upload', { slot: c.slot, name, progress: 0 });
    } else if (c.sub === 1) {   // data chunk
      const u = this.pendingUpload && this.pendingUpload.slot === c.slot ? this.pendingUpload : (this.pendingUpload = { slot: c.slot, name: a.name, factor: a.factor, buf: new Uint8Array(AMP_BYTES), got: 0 });
      u.buf.set(c.data.slice(0, Math.max(0, Math.min(c.data.length, AMP_BYTES - c.offset))), c.offset);
      u.got = Math.max(u.got, c.offset + c.data.length);
      const progress = Math.min(1, u.got / AMP_BYTES);
      if (progress >= 1) {
        this.st.userAmps[c.slot] = { name: u.name, data: u.buf, factor: u.factor };
        this.pendingUpload = null;
        this.emit('stored', { amp: c.slot });
      } else this.emit('upload', { slot: c.slot, name: u.name, progress });
    } else if (c.sub === 6) {   // delete
      this.st.userAmps[c.slot] = { name: `USER AMP ${String(c.slot + 1).padStart(2, '0')}`, data: null, factor: 1.0 };
      this.emit('stored', { amp: c.slot, deleted: true });
      return [this.ack(S.CMD.UserAmp, [3])];
    } else return [];
    return [this.ack(S.CMD.UserAmp, S.pack(header))];
  }

  // ----------------------------------------------------------------------------------- persistence
  toBackup() {
    const b64 = (u) => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
    return {
      format: 'open-stomp-presets', version: 1, createdBy: 'StompShift virtual pedal',
      created: new Date().toISOString(), device: { product: this.id.product, firmware: this.id.firmware },
      presets: this.st.presets.map((r, i) => ({ index: i, name: S.asciiField(r.slice(94, 110)), record: Array.from(r, (x) => x.toString(16).padStart(2, '0')).join('') })),
      models: this.st.userAmps.map((a, i) => ({ kind: 'amp', slot: i, name: a.name, converted: a.data ? { data: b64(a.data), factor: a.factor ?? 1.0 } : null })),
      settings: Array.from(this.st.settings, (x) => x.toString(16).padStart(2, '0')).join(''),
      note: 'virtual pedal state (synthetic unless loaded from a real backup)',
    };
  }
}

export function ampLabel(sim, raw) {
  const head = raw[12 + 1]; const model = head & 0x3f;
  if (model >= S.USER_BASE && model < S.USER_BASE + 10) return `USER ${String(model - S.USER_BASE + 1).padStart(2, '0')} ${sim.st.userAmps[model - S.USER_BASE].name}`;
  return S.modelName('AMP', model);
}
export { D };
