// Parse Line 6 Helix / HX Stomp / HX Effects .hlx presets (port of stompshift/hlx.py).
// Model names, categories and parameter ranges: helix-viewer's database (MIT), data/helix_models.json.
import { D, isNum } from './data.js';

export const DEVICES = {
  2162689: 'Helix Floor', 2162690: 'Helix LT', 2162692: 'Helix Rack', 2162693: 'Helix Native',
  2162694: 'HX Stomp', 2162699: 'HX Stomp XL', 2162944: 'HX Effects', 2162945: 'POD Go',
};

export const SYNC_NOTES = ['1/1', '1/2 Dotted', '1/2', '1/2 Triplet', '1/4 Dotted', '1/4', '1/4 Triplet', '1/8 Dotted',
  '1/8', '1/8 Triplet', '1/16 Dotted', '1/16', '1/16 Triplet', '1/32 Dotted', '1/32',
  '1/32 Triplet', '1/64 Dotted', '1/64', '1/64 Triplet'];

export function noteBeats(note) {
  const m = /^1\/(\d+)( Dotted| Triplet)?/.exec(note);
  if (!m) throw new Error(note);
  let beats = 4.0 / parseInt(m[1], 10);
  if (m[2] === ' Dotted') beats *= 1.5;
  else if (m[2] === ' Triplet') beats *= 2.0 / 3.0;
  return beats;
}

export function modelInfo(id) { return D.helix_models.models[id] || null; }

export function paramSpecs(id) {
  const m = modelInfo(id);
  const out = {};
  if (!m) return out;
  for (const p of m.p || []) out[p[0]] = { id: p[0], label: p[1] || p[0], control: p[2], min: p[3], max: p[4], default: p[5] };
  return out;
}

export class Block {
  constructor(o) { Object.assign(this, { cab: null, stereo: false, trails: null, known: true }, o); }

  clone() { return new Block({ ...this, params: { ...this.params } }); }

  norm(pid) {
    const spec = paramSpecs(this.model)[pid];
    const v = this.params[pid];
    if (!spec || v === undefined || v === null || typeof v === 'boolean') return null;
    const { min: lo, max: hi } = spec;
    if (!isNum(lo) || !isNum(hi) || hi === lo) return null;
    return Math.max(0, Math.min(1, (Number(v) - lo) / (hi - lo)));
  }

  display(pid) {
    const spec = paramSpecs(this.model)[pid];
    const v = this.params[pid];
    if (!spec) return String(v);
    const c = spec.control || '';
    if (c === 'percent') return `${(Number(v) * 100).toFixed(0)}%`;
    if (c === 'generic_knob') return (Number(v) * 10).toFixed(1);
    if (c.startsWith('volume')) { const x = Number(v); return `${x >= 0 ? '+' : ''}${x.toFixed(1)} dB`; }
    if (c === 'sync_note' && Number.isInteger(v) && v >= 1 && v <= SYNC_NOTES.length) return SYNC_NOTES[v - 1];
    if (c.startsWith('time_ms') || c.startsWith('time_sec')) {
      return c.includes('ms') ? `${(Number(v) * 1000).toFixed(0)} ms` : `${Number(v).toFixed(1)} s`;
    }
    if (c.includes('cut') || c.startsWith('frequency')) return `${Number(v).toFixed(0)} Hz`;
    return String(v);
  }

  get label() { return `${this.name} [${this.category}]`; }
}

const SKIP_MODEL = /(AppDSPFlow|Input|Output|Split|Merge|Join|Looper)/i;

function guessCategory(model) {
  const pre = [['HD2_Amp', 'Amp'], ['HD2_Preamp', 'Preamp'], ['HD2_Cab', 'Cab'], ['HD2_Dist', 'Distortion'],
    ['HD2_Delay', 'Delay'], ['HD2_Reverb', 'Reverb'], ['HD2_Comp', 'Dynamics'], ['HD2_Gate', 'Dynamics'],
    ['HD2_EQ', 'EQ'], ['HD2_Impulse', 'IR']];
  for (const [p, c] of pre) if (model.startsWith(p)) return c;
  return 'Unknown';
}

function mkBlock(dsp, key, raw) {
  const model = raw['@model'];
  if (!model || (SKIP_MODEL.test(model) && !model.startsWith('HD2_VolPan'))) return null;
  const info = modelInfo(model);
  const params = {};
  for (const [k, v] of Object.entries(raw)) if (!k.startsWith('@')) params[k] = v;
  if ('@mic' in raw) params['@mic'] = raw['@mic'];
  return new Block({
    dsp, key, model,
    name: info ? info.n : model,
    category: (info && info.c) || guessCategory(model),
    position: parseInt(raw['@position'] ?? 0, 10), path: parseInt(raw['@path'] ?? 0, 10),
    enabled: Boolean(raw['@enabled'] ?? true), params,
    stereo: Boolean(raw['@stereo'] ?? false), trails: raw['@trails'] ?? null, known: info !== null,
  });
}

export class HelixPreset {
  constructor(o) { Object.assign(this, o); }

  // A copy with one snapshot's block states and controller values applied.
  withSnapshot(idx) {
    if (idx === null || idx === undefined) return this;
    const snap = this.snapshots.find((s) => s.index === idx);
    if (!snap) throw new Error(`snapshot ${idx} not in preset (has ${this.snapshots.map((s) => s.index)})`);
    const apply = (b) => {
      const nb = b.clone();
      for (const [k, v] of snap.values) {
        const [dsp, key, pid] = k;
        if (dsp === b.dsp && key === b.key) nb.params[pid] = v;
      }
      return nb;
    };
    const blocks = this.blocks.map((b) => {
      const nb = apply(b);
      const k = `${b.dsp}|${b.key}`;
      if (snap.enabled.has(k)) nb.enabled = snap.enabled.get(k);
      if (b.cab) { nb.cab = apply(b.cab); nb.cab.enabled = nb.enabled; }
      return nb;
    });
    const out = new HelixPreset({ ...this, blocks, warnings: [...this.warnings] });
    out.tempo = this.tempo || snap.tempo;
    if (snap.tempo && this.tempo && Math.abs(Number(snap.tempo) - Number(this.tempo)) > 0.01) {
      out.warnings.push(`snapshot '${snap.name}' stores tempo ${Number(Number(snap.tempo).toPrecision(6))} but the preset tempo is `
        + `${Number(Number(this.tempo).toPrecision(6))} BPM; using the preset tempo (HX default 'Per Preset')`);
    }
    return out;
  }
}

// text: the .hlx file contents; fileName: used when the preset has no name.
export function parse(text, fileName = null) {
  const data = typeof text === 'string' ? JSON.parse(text.replace(/^﻿/, '')) : text;
  const d = data.data || data;
  const meta = d.meta || {};
  const tone = d.tone || {};
  const warnings = [];
  const blocks = [];
  let parallel = false;
  for (const dsp of [0, 1]) {
    const dd = tone[`dsp${dsp}`];
    if (!dd || typeof dd !== 'object') continue;
    const cabs = {};
    for (const [k, v] of Object.entries(dd)) if (k.startsWith('cab') && v && typeof v === 'object') cabs[k] = v;
    for (const [key, raw] of Object.entries(dd)) {
      if (!(key.startsWith('block') && raw && typeof raw === 'object')) continue;
      const b = mkBlock(dsp, key, raw);
      if (!b) continue;
      if (!b.known) warnings.push(`unknown Helix model ${b.model} (newer firmware than the model database?)`);
      const cabKey = raw['@cab'];
      if (cabKey && cabs[cabKey]) {
        b.cab = mkBlock(dsp, cabKey, cabs[cabKey]);
        if (b.cab) { b.cab.enabled = b.enabled; b.cab.position = b.position; }
      }
      if (b.path === 1) parallel = true;
      blocks.push(b);
    }
  }
  blocks.sort((a, b) => a.dsp - b.dsp || a.position - b.position || a.path - b.path);
  if (parallel) {
    warnings.push('preset uses parallel paths (A/B); the SORAN chain is serial, so path B blocks are '
      + 'placed after path A blocks at the same position');
  }
  const snapshots = [];
  for (let i = 0; i < 8; i++) {
    const s = tone[`snapshot${i}`];
    if (!s || typeof s !== 'object' || s['@valid'] === false) continue;
    const enabled = new Map();
    for (const [dkey, bl] of Object.entries(s.blocks || {})) {
      const dsp = dkey.startsWith('dsp') ? parseInt(dkey.slice(3), 10) : 0;
      for (const [bk, on] of Object.entries(bl)) enabled.set(`${dsp}|${bk}`, Boolean(on));
    }
    const values = [];
    for (const [dkey, bl] of Object.entries(s.controllers || {})) {
      const dsp = dkey.startsWith('dsp') ? parseInt(dkey.slice(3), 10) : 0;
      for (const [bk, ps] of Object.entries(bl)) {
        for (const [pid, c] of Object.entries(ps)) {
          if (c && typeof c === 'object' && '@value' in c) values.push([[dsp, bk, pid], c['@value']]);
        }
      }
    }
    snapshots.push({ index: i, name: s['@name'] || `SNAPSHOT ${i + 1}`, tempo: s['@tempo'] ?? null, enabled, values });
  }
  const inp = (tone.dsp0 || {}).inputA || {};
  let inputGate = {};
  for (const k of ['noiseGate', 'threshold', 'decay']) if (k in inp) inputGate[k] = inp[k];
  if (!Object.keys(inputGate).length) inputGate = null;
  const devId = d.device ?? null;
  let tempo = (tone.global || {})['@tempo'] ?? null;
  if (tempo === null && snapshots.length) tempo = snapshots[0].tempo;
  const stem = fileName ? fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '') : null;
  return new HelixPreset({
    name: meta.name || stem || 'Untitled',
    author: meta.author || null, device: DEVICES[devId] || `device ${devId}`, deviceId: devId,
    firmware: meta.build_sha || null, tempo, blocks, snapshots, parallel, inputGate, warnings, sourcePath: fileName,
  });
}

export function delayTimeMs(b, tempo) {
  if (b.params.TempoSync1 && tempo) {
    const sel = b.params.SyncSelect1;
    if (Number.isInteger(sel) && sel >= 1 && sel <= SYNC_NOTES.length) return noteBeats(SYNC_NOTES[sel - 1]) * 60000.0 / Number(tempo);
  }
  // "Time" on most delays; Dual Delay has "Left Time"/"Right Time": the SORAN has one delay, so use the left
  for (const pid of ['Time', 'Left Time']) if (isNum(b.params[pid])) return Number(b.params[pid]) * 1000.0;
  return null;
}
