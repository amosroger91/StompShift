// Translate a parsed Helix preset into a SORAN patch plus a compatibility report (port of translate.py).
import { D, pyRound, isNum } from './data.js';
import { delayTimeMs, paramSpecs } from './hlx.js';
import * as S from './soran.js';

const H = () => D.helix_map;

export function ampKey(modelId) {
  for (const pre of ['HD2_Amp', 'HD2_Preamp']) if (modelId.startsWith(pre)) return modelId.slice(pre.length);
  return null;
}
export function keywordLookup(name, table) {
  const low = name.toLowerCase();
  for (const [kw, target] of table) if (low.includes(kw.toLowerCase())) return target;
  return null;
}

export function pct(x, dflt = 50) { return x === null || x === undefined ? dflt : Math.max(0, Math.min(100, pyRound(x * 100))); }

function label(b) { return `${b.name} [${b.category}] (dsp${b.dsp} ${b.key}${b.enabled ? '' : ', off'})`; }
function first(b, ...pids) {
  for (const p of pids) if (p in b.params && typeof b.params[p] !== 'boolean') return p;
  return null;
}
function normFirst(b, ...pids) { const p = first(b, ...pids); return p ? [b.norm(p), p] : [null, null]; }
function mixLevel(b) {
  const v = b.params.Mix;
  if (isNum(v)) return [pct(v), `LEVEL ${pct(v)} from Mix ${(v * 100).toFixed(0)}% (SORAN LEVEL scale assumed = mix %)`];
  return [50, 'LEVEL 50 (no Mix parameter)'];
}
const item = (helix, status, target, notes = []) => ({ helix, status, target, notes });
const setting = (module, on, model, params) => ({ module, on, model, model_name: S.modelName(module, model), params });

// capture: {name, source, pedal_slot, ...} or null
export function translate(preset, { snapshot = 0, capture = null, name = null, volume = 80 } = {}) {
  const p = preset.snapshots.length && snapshot !== null && snapshot !== undefined ? preset.withSnapshot(snapshot) : preset;
  const tempo = p.tempo || 120.0;
  const report = [];
  const warnings = [...p.warnings];
  const unverified = [];
  const mods = {};
  const order = [];
  const used = {};
  const cutBlocks = [];

  const claim = (module, b) => {
    if (module in used) {
      const prev = used[module];
      const better = b.enabled && !prev.enabled;
      if (!better) {
        report.push(item(label(b), 'dropped', null, [`SORAN has one ${module} block; kept ${prev.name}${prev.enabled ? ' (enabled)' : ''}`]));
        return false;
      }
      for (const r of report) {
        if (r.helix === label(prev)) { r.status = 'dropped'; r.target = null; r.notes.push(`replaced by enabled ${b.name} (SORAN has one ${module} block)`); }
      }
      order.splice(order.indexOf(module), 1);
    }
    used[module] = b;
    order.push(module);
    return true;
  };

  const drives = H().drives; const comps = H().compressors;
  const odCandidates = p.blocks.filter((b) => (b.category === 'Distortion' || b.category === 'Dynamics') && (b.model in drives || b.model in comps));
  let odPick = null;
  for (const b of odCandidates) {           // Python max(): first of the maximal (enabled, is_drive)
    const k = [b.enabled ? 1 : 0, b.model in drives ? 1 : 0];
    if (!odPick) { odPick = b; continue; }
    const kp = [odPick.enabled ? 1 : 0, odPick.model in drives ? 1 : 0];
    if (k[0] > kp[0] || (k[0] === kp[0] && k[1] > kp[1])) odPick = b;
  }

  let ampBlock = null; let ampInfo = null;
  const defaultCab = (soranCab) => setting('CAB', true, S.modelIndex('CAB', soranCab), { MIC: 4, POSITION: 1, 'LOW CUT': 0, 'HIGH CUT': 100, VOLUME: 50 });
  for (const b of p.blocks) {
    const cat = b.category;
    if (cat === 'Amp' || cat === 'Preamp') {
      const key = ampKey(b.model);
      const info = key ? H().amps[key] : null;
      if (!info) { report.push(item(label(b), 'dropped', null, ['no mapping for this amp model (bass/mic preamp or newer than the table)'])); continue; }
      if (!claim('AMP', b)) continue;
      ampBlock = b; ampInfo = info;
      amp(b, info, capture, mods, report);
      const cab = b.cab;
      if (cat === 'Preamp' && !cab) {
        report.push(item(label(b), 'info', null, ['preamp only in Helix; a matching SORAN cab is added so the pedal output is speaker-voiced']));
      }
      if (cab) {
        claim('CAB', cab);
        cabBlock(cab, info.soran_cab, mods, report, unverified);
      } else if (!('CAB' in used)) {
        used.CAB = b; order.push('CAB');
        mods.CAB = defaultCab(info.soran_cab);
        report.push(item(`(amp ${b.name} has no cab)`, 'approximate', `CAB: ${info.soran_cab}`, ['SORAN cab added to match the amp; no Helix cab to copy settings from']));
      }
    } else if (cat === 'Cab') {
      const target = keywordLookup(b.name, H().cab_keywords) || (ampInfo ? ampInfo.soran_cab : 'Voxy 212');
      if (claim('CAB', b)) cabBlock(b, target, mods, report, unverified);
    } else if (cat === 'IR') {
      report.push(item(label(b), 'dropped', null, ['Helix IR blocks reference an impulse-response file that is not inside the .hlx; '
        + 'load the IR WAV into a SORAN USER IR slot by hand if you have it']));
      if (ampInfo && !('CAB' in used)) { used.CAB = b; order.push('CAB'); mods.CAB = defaultCab(ampInfo.soran_cab); }
    } else if (cat === 'Distortion' || cat === 'Dynamics') {
      if (['HD2_GateNoiseGate', 'HD2_GateHardGate', 'HD2_GateHorizonGate'].includes(b.model)) {
        if (claim('GATE', b)) gateBlock(b, mods, report);
        continue;
      }
      if (b === odPick) { claim('OD/FX', b); odfx(b, mods, report); }
      else if (odCandidates.includes(b)) report.push(item(label(b), 'dropped', null, [`SORAN has one OD/FX block; kept ${odPick ? odPick.name : '-'}`]));
      else report.push(item(label(b), 'dropped', null, ['no comparable SORAN OD/FX model']));
    } else if (cat === 'Modulation') {
      const target = keywordLookup(b.name, H().mod_keywords);
      if (target === null) report.push(item(label(b), 'dropped', null, ['no comparable SORAN modulation model']));
      else if (claim('MOD', b)) modBlock(b, target, mods, report);
    } else if (cat === 'Delay') {
      const target = keywordLookup(b.name, H().delay_keywords) || 'Digital Delay';
      if (claim('DELAY', b)) delayBlock(b, target, tempo, mods, report, unverified);
    } else if (cat === 'Reverb') {
      const target = keywordLookup(b.name, H().reverb_keywords) || 'Hall';
      if (claim('REVERB', b)) reverbBlock(b, target, mods, report);
    } else if (cat === 'EQ') {
      if (b.model === 'L6SPB_AcousGtrSim') report.push(item(label(b), 'dropped', null, ['acoustic simulator: no SORAN equivalent']));
      else if (b.model === 'HD2_EQLowCutHighCut') cutBlocks.push(b);
      else if (claim('EQ', b)) eqBlock(b, mods, report, unverified);
    } else if (cat === 'Volume/Pan') {
      report.push(item(label(b), 'dropped', null, ['volume/pan blocks have no SORAN block (a Dual Stomp expression pedal is not '
        + 'addressable over USB); use the preset VOL instead']));
    } else {
      report.push(item(label(b), 'dropped', null, [`no SORAN equivalent for ${cat} blocks`]));
    }
  }
  for (const b of cutBlocks) foldCuts(b, mods, report, unverified);
  if (!('GATE' in used)) inputGate(preset, mods, report);

  const chain = chainOf(order);
  const patch = { name: name || preset.name, volume, chain, modules: mods };
  const errs = S.validatePatch(patch);
  if (errs.length) throw new Error(`translator produced an invalid patch: ${errs.join('; ')}`);
  return {
    patch, report, warnings, snapshot, capture,
    unverified_units: [...new Set(unverified)].sort(),
    ampBlock, ampInfo, preset: p,
    amp: ampInfo ? { helix_model: ampBlock.model, helix_name: ampBlock.name, real: ampInfo.real, soran_stock: ampInfo.soran_amp, confidence: ampInfo.confidence, query: ampInfo.query } : null,
  };
}

function chainOf(order) {
  const slots = S.DEFAULT_CHAIN.map((m, i) => (order.includes(m) ? i : -1)).filter((i) => i >= 0);
  const chain = [...S.DEFAULT_CHAIN];
  slots.forEach((i, k) => { chain[i] = order[k]; });
  return chain;
}

// ------------------------------------------------------------------------------------------- blocks
function amp(b, info, capture, mods, report) {
  const [drive, dp] = normFirst(b, 'Drive', 'Gain');
  const [bass] = normFirst(b, 'Bass');
  const [mid, mp] = normFirst(b, 'Mid', 'Middle');
  const [treble] = normFirst(b, 'Treble');
  const [pres, pp] = normFirst(b, 'Presence');
  const [chvol] = normFirst(b, 'ChVol');
  const notes = [`Helix ${b.name} is based on the ${info.real}`];
  if (capture && capture.pedal_slot !== null && capture.pedal_slot !== undefined) {
    const model = S.USER_BASE + capture.pedal_slot;
    const params = { GAIN: 50, BASS: pct(bass), MIDDLE: pct(mid), TREBLE: pct(treble), PRESENCE: pct(pres), MASTER: 50 };
    const sn = String(capture.pedal_slot + 1).padStart(2, '0');
    notes.push(`NAM capture '${capture.name}' (${capture.source}) in USER AMP ${sn}`);
    notes.push(`gain comes from the capture (fixed); Helix Drive was ${dp ? b.display(dp) : '?'}`);
    notes.push("tone-stack knobs copied from Helix as a starting point; on user amps they act on the pedal's own EQ, not the captured amp's tone stack");
    notes.push(`stock alternative: ${info.soran_amp}`);
    mods.AMP = setting('AMP', b.enabled, model, params);
    report.push(item(label(b), 'approximate', `AMP: USER AMP ${sn} (${capture.name})`, notes));
    return;
  }
  const params = { GAIN: pct(drive), BASS: pct(bass), MIDDLE: pct(mid), TREBLE: pct(treble), PRESENCE: pct(pres), MASTER: pct(chvol) };
  if (mp === null) notes.push("Helix model has no Mid control (e.g. AC-style 'Cut'); MIDDLE left at 50");
  if (pp === null) notes.push('no Presence control; PRESENCE left at 50');
  if ('Cut' in b.params) notes.push(`Helix 'Cut' ${b.display('Cut')} (treble cut) has no SORAN control`);
  notes.push(`knobs copied 1:1 (Helix 0-10 -> SORAN 0-100); MASTER from Ch Vol. Confidence ${info.confidence}`);
  mods.AMP = setting('AMP', b.enabled, S.modelIndex('AMP', info.soran_amp), params);
  report.push(item(label(b), 'approximate', `AMP: ${info.soran_amp}`, notes));
}

function micFromHelix(b) {
  const mics = S.enumChoices('CAB', 0, 'MIC');
  let idx;
  if ('Mic' in b.params) idx = Math.trunc(Number(b.params.Mic));
  else idx = Math.trunc(Number(b.params['@mic'] ?? b.params.mic ?? 0) || 0);
  const name = H().legacy_mic[String(idx)] || 'SM57';
  return [mics.indexOf(name), name];
}

function cabBlock(b, target, mods, report, unverified) {
  const raw = b.params;
  const [micIdx, micName] = micFromHelix(b);
  const notes = [];
  let pos = 1;
  if ('Position' in raw && isNum(raw.Position)) {
    const x = Number(raw.Position);
    pos = x < 1 / 3 ? 2 : (x < 2 / 3 ? 1 : 0);
    notes.push(`mic position ${x.toFixed(2)} -> ${S.enumChoices('CAB', 0, 'POSITION')[pos]}`);
  } else notes.push('legacy Helix cab has no position; POSITION = MIDDLE');
  const lc = raw.LowCut ?? 19.9;
  const hc = raw.HighCut ?? raw['High Cut'] ?? 20100.0;
  const lcr = S.lowCutRaw(Number(lc)); const hcr = S.highCutRaw(Number(hc));
  const t = D.soran_tables;
  notes.push(`LOW CUT ${Number(lc).toFixed(0)} Hz -> raw ${lcr} (${t.cab_low_cut_hz[lcr]} Hz); HIGH CUT ${Number(hc).toFixed(0)} Hz -> raw ${hcr} `
    + `(${t.cab_high_cut_hz[hcr]} Hz) [official app display tables]`);
  if (Number(hc) < 5000) notes.push(`Helix high cut ${Number(hc).toFixed(0)} Hz is below the SORAN minimum (5000 Hz)`);
  unverified.push('CAB LOW/HIGH CUT: Hz from the official app\'s display tables, not yet measured on the pedal');
  if ('Distance' in raw) notes.push(`mic distance ${raw.Distance}" has no SORAN control`);
  notes.push(`Helix mic -> ${micName}`);
  if (!(raw.Level === undefined || raw.Level === null || raw.Level === 0)) notes.push(`cab level ${b.display('Level')} not transferred (VOLUME kept at 50)`);
  mods.CAB = setting('CAB', true, S.modelIndex('CAB', target), { MIC: micIdx, POSITION: pos, 'LOW CUT': lcr, 'HIGH CUT': hcr, VOLUME: 50 });
  report.push(item(label(b), 'approximate', `CAB: ${target}`, notes));
}

function odfx(b, mods, report) {
  const dr = H().drives[b.model];
  if (dr) {
    const model = S.modelIndex('OD/FX', dr.target);
    const params = {};
    const notes = [`${b.name} is based on the ${dr.real}; SORAN ${dr.target} (confidence ${dr.confidence})`];
    for (const sp of S.paramNames('OD/FX', model)) {
      const hp = dr.params[sp];
      if (hp && hp in b.params) { params[sp] = pct(b.norm(hp)); notes.push(`${sp} ${params[sp]} <- ${hp} ${b.display(hp)}`); }
      else { params[sp] = 50; notes.push(`${sp} 50 (no Helix counterpart)`); }
    }
    mods['OD/FX'] = setting('OD/FX', b.enabled, model, params);
    report.push(item(label(b), 'approximate', `OD/FX: ${dr.target}`, notes));
    return;
  }
  const c = H().compressors[b.model];
  const model = S.modelIndex('OD/FX', c.target);
  const names = S.paramNames('OD/FX', model);
  const notes = [`${b.name} (${c.real}) -> SORAN ${c.target} (confidence ${c.confidence})`];
  let [amt, ap] = normFirst(b, 'Sensitivity', 'Sustain', 'Compression', 'PeakReduction');
  if (amt === null) { const [th, tp] = normFirst(b, 'Threshold', 'Mid Thresh'); ap = tp; amt = th === null ? null : 1.0 - th; }
  const [lvl, lp] = normFirst(b, 'Level', 'Output', 'Gain');
  const params = {};
  for (const sp of names) {
    if (sp === 'SENSITIVITY' || sp === 'SUSTAIN') { params[sp] = pct(amt); notes.push(`${sp} ${params[sp]} <- ${ap || 'default'}`); }
    else { params[sp] = lvl === null ? 50 : pct(lvl); notes.push(`${sp} ${params[sp]} <- ${lp || 'default'}`); }
  }
  if (b.model === 'HD2_Compressor3BandComp') notes.push('multiband compression collapses to a single-band comp');
  mods['OD/FX'] = setting('OD/FX', b.enabled, model, params);
  report.push(item(label(b), 'approximate', `OD/FX: ${c.target}`, notes));
}

const MOD_SOURCES = {
  RATE: ['Speed', 'Rate', 'SpeedHz'], SPEED: ['Speed', 'Rate'], DEPTH: ['Depth', 'Intensity'],
  INTENSITY: ['Depth', 'Intensity', 'Mix'], WIDTH: ['Width', 'Depth'], FEEDBACK: ['Feedback', 'Regen'],
  LEVEL: ['Mix'], MIX: ['Mix'], TONE: ['Tone', 'Bright'], VOLUME: ['Mix'],
};

function modBlock(b, target, mods, report) {
  const model = S.modelIndex('MOD', target);
  const params = {}; const notes = [`${b.name} -> SORAN ${target}`];
  for (const sp of S.paramNames('MOD', model)) {
    const ch = S.enumChoices('MOD', model, sp);
    if (ch.length) {
      params[sp] = sp === 'MODE' && target === 'Uni Vibe' && String(b.params.Mode ?? '').includes('Vibrato') ? 1 : 0;
      notes.push(`${sp} = ${ch[params[sp]]}`);
      continue;
    }
    let [v, hp] = normFirst(b, ...(MOD_SOURCES[sp] || []));
    if (sp === 'L' || sp === 'R') { v = sp === 'L' ? 0.2 : 0.8; hp = null; }
    params[sp] = pct(v);
    notes.push(`${sp} ${params[sp]} <- ${hp ? `${hp} ${b.display(hp)}` : 'default'}`);
  }
  notes.push('rates/depths copied as position within the Helix range (SORAN units unpublished)');
  mods.MOD = setting('MOD', b.enabled, model, params);
  report.push(item(label(b), 'approximate', `MOD: ${target}`, notes));
}

function delayBlock(b, target, tempo, mods, report, unverified) {
  const model = S.modelIndex('DELAY', target);
  let ms = delayTimeMs(b, tempo);
  const notes = [`${b.name} -> SORAN ${target}`];
  if (ms === null) {
    ms = 500.0;
    notes.push('no delay time in this block: 500 ms used, set it by ear or tap');
  }
  if (b.params.TempoSync1) {
    notes.push(`tempo-synced ${b.display('SyncSelect1')} at ${tempo} BPM = ${Number(ms).toFixed(0)} ms (SORAN has no delay tempo sync; time is fixed)`);
  }
  const [rawT, ok] = S.delayTimeRaw(ms || 500.0);
  if (!ok) {
    unverified.push(`DELAY TIME: raw->ms curve not measured; assumed linear 0-100 = 0-${D.soran_calibration.delay_time_assumed_max_ms ?? 1000} ms`);
    notes.push(`TIME raw ${rawT} for target ${Number(ms).toFixed(0)} ms — UNVERIFIED (calibrate, or set by ear/tap)`);
  } else notes.push(`TIME raw ${rawT} for ${Number(ms).toFixed(0)} ms (calibrated)`);
  const fb = b.params.Feedback;
  const params = { TIME: rawT, FEEDBACK: pct(isNum(fb) ? fb : null) };
  const [lvl, ln] = mixLevel(b);
  params.LEVEL = lvl;
  notes.push(`FEEDBACK ${params.FEEDBACK} <- ${'Feedback' in b.params ? b.display('Feedback') : 'default'}`);
  notes.push(ln);
  if (S.paramNames('DELAY', model).includes('MOD')) {
    const [d, dp] = normFirst(b, 'Depth', 'Mod Depth');
    params.MOD = pct(d);
    notes.push(`MOD ${params.MOD} <- ${dp || 'default'}`);
  }
  for (const k of ['LowCut', 'HighCut', 'Scale', 'Spread', 'Headroom', 'Wow', 'Flutter']) if (k in b.params) notes.push(`Helix ${k} ${b.display(k)} not available`);
  if (b.trails) notes.push('Helix trails on; SORAN trail behaviour not documented');
  mods.DELAY = setting('DELAY', b.enabled, model, params);
  report.push(item(label(b), 'approximate', `DELAY: ${target}`, notes));
}

function reverbBlock(b, target, mods, report) {
  const model = S.modelIndex('REVERB', target);
  const names = S.paramNames('REVERB', model);
  const notes = [`${b.name} -> SORAN ${target}`];
  const params = {};
  for (const sp of names) {
    if (sp === 'LEVEL') { const [v, n] = mixLevel(b); params[sp] = v; notes.push(n); }
    else if (sp === 'DECAY') {
      const spec = paramSpecs(b.model).Decay;
      const v = b.params.Decay;
      if (spec && isNum(v) && (spec.control || '').startsWith('time_sec') && spec.max > spec.min) {
        const x = (Math.log(Math.max(v, 0.1)) - Math.log(Math.max(spec.min, 0.1))) / (Math.log(spec.max) - Math.log(Math.max(spec.min, 0.1)));
        params[sp] = pct(x);
        notes.push(`DECAY ${params[sp]} <- ${Number(v).toFixed(1)} s (log position in Helix range)`);
      } else {
        params[sp] = pct(b.norm('Decay'));
        notes.push(`DECAY ${params[sp]} <- ${'Decay' in b.params ? b.display('Decay') : 'default'}`);
      }
    } else if (sp === 'TONE') {
      let [t, tp] = normFirst(b, 'Tone');
      if (t === null && 'HighCut' in b.params) {
        const hc = Number(b.params.HighCut);
        t = (Math.log(hc) - Math.log(500)) / (Math.log(20100) - Math.log(500)); tp = 'HighCut';
      }
      params[sp] = pct(t);
      notes.push(`TONE ${params[sp]} <- ${tp || 'default'}`);
    } else if (sp === 'PRE DELAY') {
      const pd = b.params.Predelay;
      params[sp] = pd !== undefined && pd !== null ? pct(b.norm('Predelay')) : 20;
      notes.push(`PRE DELAY ${params[sp]} <- Predelay ${pd !== undefined && pd !== null ? b.display('Predelay') : '-'} (SORAN pre-delay curve unpublished)`);
    } else if (sp === 'SHIMMER') {
      const [v, vp] = normFirst(b, 'PitchMix', 'Intensity', 'Balance');
      params[sp] = pct(v); notes.push(`SHIMMER ${params[sp]} <- ${vp || 'default'}`);
    } else if (sp === 'DEPTH') {
      const [v, vp] = normFirst(b, 'Depth');
      params[sp] = pct(v); notes.push(`DEPTH ${params[sp]} <- ${vp || 'default'}`);
    }
  }
  for (const k of ['Rate', 'Depth', 'Mod Mix', 'Pitch1', 'Pitch2', 'Xover', 'Delay', 'LowCut']) {
    if (k in b.params && !(k === 'Depth' && names.includes('DEPTH'))) notes.push(`Helix ${k} ${b.display(k)} not available`);
  }
  mods.REVERB = setting('REVERB', b.enabled, model, params);
  report.push(item(label(b), 'approximate', `REVERB: ${target}`, notes));
}

function gateBlock(b, mods, report) {
  const [th] = normFirst(b, 'Threshold', 'Thresh');
  const [dc] = normFirst(b, 'Decay', 'Release');
  mods.GATE = setting('GATE', b.enabled, 0, { THRESHOLD: pct(th, 20), DECAY: pct(dc) });
  report.push(item(label(b), 'approximate', 'GATE: Noise Gate', ['threshold/decay copied as position in Helix range (SORAN units unpublished)']));
}

function inputGate(preset, mods, report) {
  const g = preset.inputGate;
  if (g && g.noiseGate) {
    const th = Number(g.threshold ?? -48.0); const dc = Number(g.decay ?? 0.5);
    mods.GATE = setting('GATE', true, 0, { THRESHOLD: pct((th + 96.0) / 96.0), DECAY: pct(dc) });
    report.push(item('Helix input noise gate', 'approximate', 'GATE: Noise Gate', [`threshold ${th.toFixed(0)} dB -> position in -96..0 dB; SORAN threshold units unpublished`]));
  } else {
    mods.GATE = setting('GATE', false, 0, { THRESHOLD: 20, DECAY: 50 });
    report.push(item('Helix input', 'info', 'GATE: off', ['Helix input gate off; SORAN gate off']));
  }
}

const SOR6 = [100, 220, 500, 1200, 2500, 6400];
const SOR10 = [31.25, 62.5, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
function peak(f, f0, g, q) {
  if (f0 <= 0) return 0.0;
  const x = Math.log2(f / f0); const bw = 1.0 / Math.max(q, 0.1);
  return g * Math.exp(-0.5 * (x / (bw / 2.0)) ** 2);
}
function shelf(f, f0, g, low = true) {
  const x = Math.log2(f / f0); const s = 1.0 / (1.0 + Math.exp(4 * x));
  return g * (low ? s : 1.0 - s);
}

function foldCuts(b, mods, report, unverified) {
  const cab = mods.CAB;
  if (!cab) { report.push(item(label(b), 'dropped', null, ['Low/High Cut needs a SORAN cab to carry it; no cab here'])); return; }
  if (!b.enabled) { report.push(item(label(b), 'dropped', null, ['Low/High Cut is bypassed in this preset; cab cuts unchanged'])); return; }
  const lc = Number(b.params.LowCut ?? 19.9);
  const hc = Number(b.params.HighCut ?? 20100.0);
  const t = D.soran_tables;
  const lcr = Math.max(cab.params['LOW CUT'], S.lowCutRaw(lc));
  const hcr = Math.min(cab.params['HIGH CUT'], S.highCutRaw(hc));
  cab.params['LOW CUT'] = lcr; cab.params['HIGH CUT'] = hcr;
  const notes = [`Low Cut ${lc.toFixed(0)} Hz / High Cut ${hc.toFixed(0)} Hz -> CAB LOW CUT ${t.cab_low_cut_hz[lcr]} Hz, `
    + `HIGH CUT ${t.cab_high_cut_hz[hcr]} Hz`];
  if (hc < 5000) notes.push(`high cut ${hc.toFixed(0)} Hz is below the SORAN minimum (5000 Hz)`);
  if (lc > 1000) notes.push(`low cut ${lc.toFixed(0)} Hz is above the SORAN maximum (1000 Hz)`);
  unverified.push('CAB LOW/HIGH CUT: Hz from the official app\'s display tables, not yet measured on the pedal');
  report.push(item(label(b), 'approximate', 'CAB: LOW/HIGH CUT', notes));
}

function eqBlock(b, mods, report, unverified) {
  const P = b.params;
  let curve = null;
  let notes = [`${b.name}: response sampled at the SORAN band centres`];
  const num = (k, d = 0) => Number(P[k] ?? d);
  if (b.model === 'HD2_EQGraphic10Band') {
    const pre = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];
    const keys = Object.keys(P).filter((k) => typeof P[k] !== 'boolean' && pre.some((x) => k.toLowerCase().startsWith(x)));
    if (keys.length >= 10) {
      const gains = keys.slice(0, 10).map((k) => Number(P[k]));
      curve = (f) => {
        let bi = 0;
        for (let i = 1; i < 10; i++) if (Math.abs(Math.log(f / SOR10[i])) < Math.abs(Math.log(f / SOR10[bi]))) bi = i;
        return gains[bi];
      };
      notes = ['10 Band Graphic -> SORAN 10-band EQ (same band centres)'];
    }
  } else if (b.model === 'HD2_EQSimple3Band') {
    const lo = num('LowGain', P.Bass ?? 0); const mid = num('MidGain', P.Mid ?? 0); const hi = num('HighGain', P.Treble ?? 0);
    const mf = num('MidFreq', 750);
    curve = (f) => shelf(f, 200, lo) + peak(f, mf, mid, 0.7) + shelf(f, 3000, hi, false);
  } else if (b.model === 'HD2_EQParametric') {
    curve = (f) => shelf(f, num('LowFreq', 100), num('LowGain')) + peak(f, num('MidFreq', 1000), num('MidGain'), num('MidQ', 0.7))
      + shelf(f, num('HighFreq', 5000), num('HighGain'), false);
  } else if (b.model === 'HD2_EQLowShelfHighShelf') {
    curve = (f) => shelf(f, num('LowFreq', 100), num('LowGain')) + shelf(f, num('HighFreq', 5000), num('HighGain'), false);
  } else if (b.model === 'HD2_CaliQ') {
    const gains = [[80, '80Hz'], [240, '240Hz'], [750, '750Hz'], [2200, '2200Hz'], [6600, '6600Hz']].map(([f, k]) => [f, num(k)]);
    curve = (f) => gains.reduce((a, [f0, g]) => a + peak(f, f0, g, 1.0), 0);
    notes.push('Cali Q graphic: bands approximated as Q 1.0 peaks');
  } else if (b.model === 'HD2_EQSimpleTilt') {
    const t = num('Tilt');
    curve = (f) => Math.max(-12, Math.min(12, t * Math.log2(f / 1000) / 4));
  }
  if (!curve) {
    report.push(item(label(b), 'dropped', null, ['EQ type not modelled; use the CAB LOW/HIGH CUT or the SORAN EQ by ear']));
    return;
  }
  let params; let model;
  if (b.model === 'HD2_EQGraphic10Band') {
    const names = S.paramNames('EQ', 1);
    params = { GAIN: 50, VOLUME: 50 };
    names.slice(1, 11).forEach((n, i) => { [params[n]] = S.eqDbRaw(curve(SOR10[i])); });
    model = 1;
  } else {
    const names = S.paramNames('EQ', 0);
    params = {};
    names.slice(0, SOR6.length).forEach((n, i) => { [params[n]] = S.eqDbRaw(curve(SOR6[i])); });
    model = 0;
  }
  notes.push('dB per slider step assumed ±12 dB at the ends — UNVERIFIED');
  unverified.push('EQ: raw->dB scale assumed ±12 dB');
  mods.EQ = setting('EQ', b.enabled, model, params);
  report.push(item(label(b), 'approximate', `EQ: ${S.modelName('EQ', model)}`, notes));
}
