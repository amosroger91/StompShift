// SORAN Dual Stomp over Web MIDI (Chrome / Edge; SysEx permission). Port of the read-only sync and the
// guarded install of hlx2soran/device_io.py, with open-stomp-lib's request pacing (one SysEx request in
// flight, each waits for its reply or ack, 1 s timeout).
//
// Writes happen only in install(), and only after:
//   * the target slot's current name equals the name the user approved (typed/confirmed in the UI),
//   * a NAM upload goes only into a user AMP slot whose current name equals the approved one,
//   * a backup of what is about to be replaced has been handed to the caller (onBackup) first.
// Everything written is read back and compared.
import * as S from './soran.js';
import { floatsToB64 } from './data.js';

export function isStompPort(name) {
  const n = (name || '').toUpperCase();
  return n.includes('JME') || n.includes('SORAN') || n.includes('STOMPBOX');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Pedal {
  constructor(log = () => {}) {
    this.log = log;
    this.asm = new S.Assembler();
    this.waiting = null;               // {expect, resolve, timer}
    this.chain = Promise.resolve();
    this.listeners = new Set();
    this.reset();
  }

  reset() {
    this.firmware = null; this.modelId = null; this.product = null;
    this.presets = new Array(99).fill(null);
    this.userAmps = new Array(10).fill(null);
    this.userIrs = new Array(10).fill(null);
    this.settingsPacked = null; this.current = null; this.editBuffer = null;
  }

  static supported() { return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function'; }

  async connect() {
    if (!Pedal.supported()) throw new Error('Web MIDI is not available in this browser (use Chrome or Edge on desktop)');
    this.access = await navigator.requestMIDIAccess({ sysex: true });
    const ins = [...this.access.inputs.values()].filter((p) => isStompPort(p.name));
    const outs = [...this.access.outputs.values()].filter((p) => isStompPort(p.name));
    if (!ins.length || !outs.length) {
      const all = [...this.access.inputs.values()].map((p) => p.name).join(', ') || 'none';
      throw new Error(`no SORAN pedal MIDI port found (ports: ${all}). Close the official Stomp Manager: it holds the port.`);
    }
    this.input = ins[0]; this.output = outs[0];
    this.port = this.output.name;
    this.input.onmidimessage = (e) => this.onData(e.data);
    await this.input.open(); await this.output.open();
    this.log(`connected to ${this.port}`);
  }

  async disconnect() {
    try { if (this.input) this.input.onmidimessage = null; await this.input?.close(); await this.output?.close(); } catch { /* ignore */ }
    this.input = this.output = null;
  }

  onData(data) {
    for (const bytes of this.asm.push(Array.from(data))) {
      const m = S.parseMsg(bytes);
      this.applyIncoming(m);
      if (this.waiting && S.expectMatches(this.waiting.expect, m)) {
        const w = this.waiting; this.waiting = null; clearTimeout(w.timer); w.resolve(m);
      }
      for (const f of this.listeners) f(m, bytes);
    }
  }

  applyIncoming(m) {
    if (m.type === 'short' && (m.kind === 0x10 || m.kind === 0x60)) {
      const strings = []; let cur = [];
      for (const b of [...m.payload, 0]) {
        if (b === 0) { if (cur.length && cur.every((c) => c >= 0x20 && c < 0x7f)) strings.push(String.fromCharCode(...cur)); cur = []; } else cur.push(b);
      }
      if (m.kind === 0x10 && strings.length) { this.firmware = strings[0]; this.modelId = strings[1] || null; }
      if (m.kind === 0x60 && strings.length) this.product = strings[0];
    } else if (m.type === 'pc' && m.ch === 0) this.current = m.prog;
    else if (m.type === 'nep' && (m.dir === 2 || m.dir === 1)) {
      if (m.cmd === S.CMD.Preset) {
        const raw = S.unpack(m.payload);
        if (raw.length >= 110) { const p = S.decodeRecord(raw); if (p.index < 99) this.presets[p.index] = p; }
      } else if (m.cmd === S.CMD.EditBuffer) {
        const raw = S.unpack(m.payload);
        if (raw.length >= 110) {
          const p = S.decodeRecord(raw);
          this.editBuffer = p;
          if (this.current === null) {
            const i = this.presets.findIndex((s) => s && s.name === p.name && S.sameSound(s, p));
            if (i >= 0) this.current = i;
          }
        }
      } else if (m.cmd === S.CMD.UserAmp) {
        const info = S.parseUserAmpInfo(m.payload);
        if (info && info.sub === 4) this.userAmps[info.slot] = info.name;
      } else if (m.cmd === S.CMD.IrSlot) {
        const ir = S.parseIrSlot(m.payload);
        if (ir && ir.slot < 10) this.userIrs[ir.slot] = ir.name;
      } else if (m.cmd === S.CMD.System) this.settingsPacked = m.payload;
    }
  }

  // Send one message; if it expects an answer, wait for it (or time out). Serialised.
  request(bytes, timeoutMs = 1000) {
    const run = async () => {
      if (!this.output) throw new Error('not connected');
      const expect = S.expectOf(bytes);
      if (!expect) { this.output.send(bytes); return null; }
      const p = new Promise((resolve) => {
        const timer = setTimeout(() => { this.waiting = null; resolve(null); }, timeoutMs);
        this.waiting = { expect, resolve, timer };
      });
      this.output.send(bytes);
      return p;
    };
    const r = this.chain.then(run, run);
    this.chain = r.catch(() => {});
    return r;
  }

  // The official app's startup reads (all read-only).
  async sync(onProgress = () => {}) {
    this.reset();
    const reqs = [S.req.version(), S.req.product(), S.req.settings()];
    for (let i = 0; i < 10; i++) reqs.push(S.req.irSlot(i));
    for (let i = 0; i < 10; i++) reqs.push(S.req.userAmp(i));
    for (let i = 0; i < 99; i++) reqs.push(S.req.preset(i));
    reqs.push(S.frame(S.CMD.EditBuffer, 0, new Array(14).fill(0)));
    let done = 0; let missed = 0;
    for (const r of reqs) {
      const got = await this.request(r);
      if (got === null) missed++;
      onProgress(++done, reqs.length);
    }
    const n = this.presets.filter(Boolean).length;
    this.log(`synced: ${this.product || '?'} firmware ${this.firmware || '?'}, ${n}/99 presets, ${missed} unanswered requests`);
    return { presets: n, missed };
  }

  async readUserAmpData(slot) {
    const parts = new Map(); let total = 0;
    for (const f of S.userAmpRead(slot)) {
      const m = await this.request(f);
      if (!m) return null;
      const c = S.parseChunk(m.payload);
      if (!c) return null;
      parts.set(c.offset, c.data); total = c.total;
    }
    const buf = new Uint8Array(total);
    for (const [off, d] of parts) buf.set(d.slice(0, Math.max(0, Math.min(d.length, total - off))), off);
    return S.bytesToFloats(buf);
  }

  // Whole-pedal backup in Open Stomp Manager's .ospreset v1 format.
  async backup({ readModels = true, onProgress = () => {} } = {}) {
    const models = [];
    if (readModels) {
      for (let i = 0; i < 10; i++) {
        onProgress(i, 10);
        const d = await this.readUserAmpData(i);
        if (d) models.push({ kind: 'amp', slot: i, name: this.userAmps[i] || '', converted: { data: floatsToB64(d), factor: 1.0 } });
      }
    }
    return {
      format: 'open-stomp-presets', version: 1, createdBy: 'StompShift-web 0.2 (Web MIDI)',
      created: new Date().toISOString(), device: { product: this.product, firmware: this.firmware },
      presets: this.presets.map((p, i) => (p ? { index: i, name: p.name, record: Array.from(S.encodeRecord(p), (b) => b.toString(16).padStart(2, '0')).join('') } : null)).filter(Boolean),
      models,
      settings: this.settingsPacked ? Array.from(this.settingsPacked, (b) => b.toString(16).padStart(2, '0')).join('') : null,
      note: 'user AMP factors are not read back by the protocol; 1.0 is what every import seen so far used',
    };
  }

  async readPreset(slot) {
    this.presets[slot] = null;
    await this.request(S.req.preset(slot));
    return this.presets[slot];
  }

  async readUserAmpName(slot) {
    await this.request(S.req.userAmp(slot));
    return this.userAmps[slot];
  }

  /**
   * Install a patch. approvals: {currentName, ampSlotName}. capture: {name, pedal_slot} | null.
   * converted: {data: Float32Array(2048), factor} when the capture must be uploaded.
   * onBackup(obj) is awaited before the first write (save it; throwing aborts the install).
   */
  async install(patch, targetSlot, approvals, { capture = null, converted = null, onBackup } = {}) {
    const res = { target: `P${String(targetSlot + 1).padStart(2, '0')}`, steps: [] };
    const errs = S.validatePatch(patch);
    if (errs.length) throw new Error(`invalid patch: ${errs.join('; ')}`);
    if (typeof onBackup !== 'function') throw new Error('a backup handler is required before writing');
    const cur = await this.readPreset(targetSlot);
    if (!cur) throw new Error(`${res.target} could not be read from the pedal: nothing written`);
    if (cur.name.trim() !== (approvals.currentName || '').trim()) {
      throw new Error(`${res.target} is now named '${cur.name}', approval was for '${approvals.currentName}': nothing written`);
    }
    let uploadSlot = null;
    if (capture && capture.pedal_slot !== null && capture.pedal_slot !== undefined) {
      uploadSlot = capture.pedal_slot;
      const onPedal = (await this.readUserAmpName(uploadSlot)) || '';
      const sn = String(uploadSlot + 1).padStart(2, '0');
      if (onPedal.trim() === capture.name.slice(0, 31).trim()) {
        res.steps.push(`USER AMP ${sn} already holds '${onPedal}': no upload`);
        uploadSlot = null;
      } else if (!converted) throw new Error('the capture needs uploading but has not been converted: nothing written');
      else if (onPedal.trim() !== (approvals.ampSlotName || '').trim()) {
        throw new Error(`USER AMP ${sn} holds '${onPedal}', approval was for '${approvals.ampSlotName}': nothing written`);
      }
    }
    // backup first
    const bk = { slot: targetSlot, name: cur.name, record: Array.from(S.encodeRecord(cur), (b) => b.toString(16).padStart(2, '0')).join(''), time: new Date().toISOString() };
    if (uploadSlot !== null) {
      const old = await this.readUserAmpData(uploadSlot);
      bk.user_amp = { slot: uploadSlot, name: this.userAmps[uploadSlot], data: old ? floatsToB64(old) : null };
    }
    await onBackup(bk);
    res.steps.push(`backed up ${res.target} '${cur.name}'`);
    const source = this.current ?? targetSlot;
    const rec = S.buildRecord(patch, S.encodeRecord(cur), targetSlot);
    // 1. NAM upload (the official app selects the user amp model first)
    if (uploadSlot !== null) {
      const sn = String(uploadSlot + 1).padStart(2, '0');
      this.log(`uploading NAM capture to USER AMP ${sn}…`);
      await this.request(S.host.head(S.mod('AMP'), S.USER_BASE + uploadSlot, true));
      for (const f of S.userAmpUpload(uploadSlot, capture.name.slice(0, 31), converted.data, converted.factor)) {
        const ack = await this.request(f, 2000);
        if (!ack) throw new Error(`no ack from the pedal during the NAM upload to USER AMP ${sn}; preset not written`);
      }
      await sleep(300);
      const back = await this.readUserAmpData(uploadSlot);
      const ok = back && back.length === 2048 && back.every((v, i) => Math.abs(v - converted.data[i]) < 1e-6);
      res.amp_verified = Boolean(ok);
      res.steps.push(`USER AMP ${sn} upload ${ok ? 'verified' : 'NOT VERIFIED'}`);
      if (!ok) throw new Error('the NAM upload did not read back identically; preset not written');
      await this.readUserAmpName(uploadSlot);
    }
    // 2. preset (the official app's save sequence: name, record, program change)
    this.log(`writing '${rec.name}' to ${res.target}…`);
    for (const f of S.host.savePreset(source, rec)) {
      const ack = await this.request(f, 2000);
      if (ack === null && S.expectOf(f)) throw new Error(`no ack while writing ${res.target}; check the pedal`);
    }
    await sleep(500);
    // 3. verify
    const got = await this.readPreset(targetSlot);
    const same = Boolean(got && S.sameSound(got, rec) && got.name.trim() === rec.name.trim());
    res.preset_verified = same;
    res.read_back = got ? Array.from(S.encodeRecord(got), (b) => b.toString(16).padStart(2, '0')).join('') : null;
    res.steps.push(`${res.target} read back ${same ? 'matches' : 'DIFFERS'}`);
    return res;
  }
}
