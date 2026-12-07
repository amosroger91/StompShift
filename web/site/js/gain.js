// Gain matching (port of stompshift/gain.py). Heuristic: every result says how it was estimated.
import { D } from './data.js';

// Python's f"{x:.Nf}" / round(x, N): the exact binary value rounded, exact ties to even (JS toFixed rounds ties up),
// so the page shows the same numbers as the Python tool.
export function pyFixed(x, d) {
  if (!Number.isFinite(x)) return String(x);
  const neg = x < 0; const s = Math.abs(x).toFixed(100);
  const [ip, fp] = s.split('.');
  const keep = fp.slice(0, d); const rest = fp.slice(d);
  let up = rest[0] > '5' || (rest[0] === '5' && /[1-9]/.test(rest.slice(1)));
  if (rest[0] === '5' && !/[1-9]/.test(rest.slice(1))) up = Number((d ? keep : ip).slice(-1)) % 2 === 1;
  let n = BigInt(ip + keep) + (up ? 1n : 0n);
  let t = n.toString().padStart(d + 1, '0');
  t = d ? `${t.slice(0, -d)}.${t.slice(-d)}` : t;
  return (neg && /[1-9]/.test(t) ? '-' : '') + t;
}

const G = () => D.helix_map.gain;

export function gainClass(g) {
  for (const [hi, name] of G().classes) if (g < hi) return name;
  return G().classes[G().classes.length - 1][1];
}

export function thdToGain(thd) {
  const P = G().thd_points;
  if (thd <= P[0][0]) return 0.0;
  for (let i = 0; i < P.length - 1; i++) {
    const [x0, y0] = P[i]; const [x1, y1] = P[i + 1];
    if (thd <= x1) return y0 + (Math.log(thd) - Math.log(x0)) / (Math.log(x1) - Math.log(x0)) * (y1 - y0);
  }
  return 1.0;
}

export function voicing(real, clean) {
  const low = real.toLowerCase().replace(/ü/g, 'u');
  for (const [kw, rng] of G().voicing) if (low.includes(kw.toLowerCase())) return rng;
  return clean ? G().clean_default : G().dirty_default;
}

const tokens = (s) => (s || '').toLowerCase().split(/[^a-z0-9_]+/).filter(Boolean);

export function nameHint(text) {
  const toks = new Set(tokens(text));
  for (const [words, g] of G().name_hints) {
    const hit = words.filter((w) => toks.has(w)).sort();
    if (hit.length) return [g, hit[0]];
  }
  return null;
}

function mk(value, source, reasons, detail = {}) {
  const v = Math.max(0, Math.min(1, value));
  return { value: v, class: gainClass(v), source, reasons, detail };
}

// How driven the Helix tone is. preset: with the snapshot applied; ampBlock/ampInfo from translate().
export function targetGain(preset, ampBlock, ampInfo, snapshotName = null) {
  if (!ampBlock || !ampInfo) return null;
  const [lo, hi] = voicing(ampInfo.real, ampInfo.clean);
  let drive = null;
  for (const pid of ['Drive', 'Gain']) {
    if (pid in ampBlock.params && typeof ampBlock.params[pid] !== 'boolean') { drive = ampBlock.norm(pid); break; }
  }
  const d = drive === null ? 0.5 : drive;
  let g = lo + d * (hi - lo);
  const reasons = [`${ampInfo.real}: voicing range ${pyFixed(lo, 2)}-${pyFixed(hi, 2)} on this scale; Drive `
    + `${drive === null ? '?' : pyFixed((drive * 10), 1)} -> ${pyFixed(g, 2)}`];
  if ('Master' in ampBlock.params && typeof ampBlock.params.Master !== 'boolean') {
    const m = ampBlock.norm('Master') || 0.0;
    const add = Math.max(0.0, m - 0.5) * 0.12;
    if (add > 0.005) { g += add; reasons.push(`Master ${pyFixed((m * 10), 1)}: +${pyFixed(add, 2)} (power-amp breakup)`); }
  }
  const before = (b) => b.dsp < ampBlock.dsp || (b.dsp === ampBlock.dsp && (b.position < ampBlock.position
    || (b.position === ampBlock.position && b.path <= ampBlock.path)));
  for (const b of preset.blocks) {
    if (b === ampBlock || !before(b) || !b.enabled || b.category !== 'Distortion') continue;
    const hitRow = G().drive_push.find(([kw]) => b.name.toLowerCase().includes(kw.toLowerCase()));
    const [base, per] = hitRow ? hitRow[1] : G().drive_push_default;
    let pd = null;
    for (const pid of ['Gain', 'Drive', 'Fuzz', 'Sustain', 'Dist', 'Boost']) {
      if (pid in b.params && typeof b.params[pid] !== 'boolean') { pd = b.norm(pid); break; }
    }
    const add = base + per * (pd === null ? 0.5 : pd);
    if (add > 0.005) {
      g += add * (1.0 - Math.min(g, 0.9) * 0.5);
      reasons.push(`${b.name} on before the amp: +${pyFixed(add, 2)}`);
    }
  }
  const h = nameHint(snapshotName || '');
  if (h) {
    const [hv, word] = h;
    const nudge = Math.max(-0.06, Math.min(0.06, (hv - g) * 0.2));
    if (Math.abs(nudge) > 0.005) {
      g += nudge;
      reasons.push(`snapshot name says '${word}': ${nudge >= 0 ? '+' : ''}${pyFixed(nudge, 2)}`);
    }
  }
  return mk(g, 'hlx', reasons, { voicing: [lo, hi], drive });
}

export function thdOf(y, f0, sr, harmonics = 10) {
  const n = y.length;
  let mean = 0; for (const v of y) mean += v; mean /= n;
  const amps = [];
  for (let k = 1; k <= harmonics; k++) {
    const w = 2 * Math.PI * f0 * k / sr;
    let c = 0; let s = 0;
    for (let i = 0; i < n; i++) { const v = y[i] - mean; c += v * Math.cos(w * i); s += v * Math.sin(w * i); }
    amps.push(Math.hypot(c, s));
  }
  if (amps[0] <= 1e-12) return 0.0;
  return Math.sqrt(amps.slice(1).reduce((a, v) => a + v * v, 0)) / amps[0];
}

export function sine(amp) {
  const { sr, f0, n_settle: ns, n_meas: nm } = G();
  return Float32Array.from({ length: ns + nm }, (_, i) => amp * Math.sin(2 * Math.PI * f0 * i / sr));
}

// model: a NamModel from nam.js (process/reset), meta: the .nam metadata
export function measureCapture(model, meta = {}) {
  const { levels, level_weights: wts, n_settle: ns, f0, sr } = G();
  const thds = levels.map((a) => {
    model.reset();
    return thdOf(model.process(sine(a)).subarray(ns), f0, sr);
  });
  const g = thds.reduce((acc, t, i) => acc + wts[i] * thdToGain(t), 0);
  const reasons = [`THD ${thds.map((t) => `${(t * 100).toPrecision(2)}%`).join(', ')} at sine peaks `
    + `${levels.map((a) => pyFixed((20 * Math.log10(a)), 0)).join(', ')} dBFS`];
  const tt = String(meta.tone_type || '').toLowerCase();
  if (tt in G().tone_type) reasons.push(`file metadata tone_type '${tt}' (~${pyFixed(G().tone_type[tt], 2)})`);
  return mk(g, 'measured', reasons, { thd: thds, levels, tone_type: tt || null });
}

export function estimateFromText(name, toneType = null) {
  const tt = String(toneType || '').toLowerCase();
  if (tt in G().tone_type) return mk(G().tone_type[tt], 'metadata', [`tone_type '${tt}'`]);
  const h = nameHint(name);
  if (h) return mk(h[0], 'name', [`name says '${h[1]}'`]);
  return { value: NaN, class: 'unknown', source: 'unknown', reasons: ['no gain information until measured'], detail: {} };
}

export function matchBonus(target, cap) {
  if (!target || !cap || Number.isNaN(cap.value)) return [0, ''];
  const d = Math.abs(target.value - cap.value);
  const trust = cap.source === 'measured' ? 1.0 : 0.6;
  let bonus = d < 0.5 ? trust * (8.0 - 28.0 * d) : -6.0 * trust;
  bonus = Math.max(-6.0, bonus);
  return [bonus, `gain ${cap.class} (${pyFixed(cap.value, 2)}, ${cap.source}) vs target ${target.class} `
    + `(${pyFixed(target.value, 2)}): ${bonus >= 0 ? '+' : ''}${pyFixed(bonus, 1)}`];
}
