// Rank NAM captures for the real amp (port of nam_select.score_name) plus gain matching.
import { estimateFromText, matchBonus } from './gain.js';
import { D } from './data.js';

// Word lists shared with the Python tool (exported to data/helix_map.json by web/build.py).
const W = () => {
  const n = D.helix_map.names;
  return { brands: new Set(n.brands), generic: new Set(n.generic), channel: new Set(n.channel) };
};
const ROMAN = { 1: 'i', 2: 'ii', 3: 'iii', 4: 'iv', 5: 'v', 6: 'vi' };
const hasDigit = (t) => /\d/.test(t);
const isId = (t) => (hasDigit(t) && /[a-z]/.test(t)) || ['iii', 'iv', 'v', 'vi'].includes(t);
const isYear = (t) => /^(?:(?:19|20)\d\d|[5-7]\d)$/.test(t);

// Lower-case word tokens in order; "MKIV", "Mk 4", "Mark 4" and "Mark IV" all give "mark", "iv".
export function tokens(s) {
  const raw = (s || '').toLowerCase().replace(/ü/g, 'u').split(/[^a-z0-9]+/).filter(Boolean);
  const out = [];
  for (const t of raw) {
    const m = /^(mk|mark)(i{1,3}|iv|vi?|[1-6])$/.exec(t);
    if (m) out.push('mark', ROMAN[m[2]] || m[2]);
    else if (t === 'mk') out.push('mark');
    else if (out.length && out[out.length - 1] === 'mark' && t in ROMAN) out.push(ROMAN[t]);
    else out.push(t);
  }
  return out;
}

// tokens plus neighbouring pairs and triples written together ("JRT 9/15" meets "JRT915")
function grams(toks) {
  const g = new Set(toks);
  for (const n of [2, 3]) for (let i = 0; i + n <= toks.length; i++) g.add(toks.slice(i, i + n).join(''));
  return g;
}

// [model terms, brand terms] of the real amp; empty for Line 6 original designs (no real amp to match)
export function modelTerms(info) {
  const terms = new Set(); const brands = new Set();
  if (info.real.startsWith('Line 6 original')) return [terms, brands];
  const { brands: B, generic: GN, channel: CH } = W();
  for (const src of [info.real, info.query]) {
    let seq = tokens(src.replace(/\([^)]*\)/g, ' ')).filter((t) => !CH.has(t));
    for (const t of seq) if (B.has(t)) brands.add(t);
    seq = seq.filter((t) => !B.has(t));
    for (const t of seq) if (!GN.has(t) && (t.length > 1 || hasDigit(t))) terms.add(t);
    const single = new Set(seq);
    for (const g of grams(seq)) if (!single.has(g)) terms.add(g);
  }
  return [terms, brands];
}
export const modelTokens = (info) => modelTerms(info)[0];

let ALL = null;
function allTerms() {
  if (!ALL) {
    ALL = new Map();
    for (const a of Object.values(D.helix_map.amps)) if (!ALL.has(a.real)) ALL.set(a.real, modelTerms(a)[0]);
  }
  return ALL;
}
// letter part of a model id when no other amp shares it ("gsg" for GSG100, not "jtm" for JTM45)
function stems(info) {
  const own = modelTerms(info)[0]; const out = new Set();
  for (const w of own) {
    const m = /^([a-z]{3,})\d/.exec(w);
    if (!m) continue;
    let shared = false;
    for (const [real, ts] of allTerms()) {
      if (real === info.real) continue;
      for (const t of ts) if (t.startsWith(m[1]) && !own.has(t)) { shared = true; break; }
      if (shared) break;
    }
    if (!shared) out.add(m[1]);
  }
  return out;
}
function otherTerms(info) {
  const own = modelTerms(info)[0]; const out = new Set();
  for (const [real, ts] of allTerms()) {
    if (real === info.real) continue;
    for (const t of ts) if (!/^\d+$/.test(t) && t.length >= 4 && !own.has(t)) out.add(t);
  }
  return out;
}

const sorted = (set) => [...set].sort();

export function scoreName(name, info) {
  const toks = tokens(name); const nt = new Set(toks); const gr = grams(toks);
  const [base, brands] = modelTerms(info);
  const want = new Set([...base, ...stems(info)]);
  const reasons = [];
  const hit = (w) => gr.has(w) || (isId(w) && [...nt].some((t) => t.startsWith(w)));
  const hits = new Set([...want].filter(hit));
  const strong = new Set([...hits].filter((w) => !/^\d+$/.test(w)));
  const numeric = new Set([...hits].filter((w) => !strong.has(w)));
  const bhits = new Set([...brands].filter((b) => nt.has(b)));
  let score = 0;
  if (strong.size) score += 10 + 4 * (strong.size - 1);
  score += 3 * numeric.size + 3 * bhits.size;
  const other = new Set([...otherTerms(info)].filter((t) => gr.has(t) && ![...hits].some((h) => t.includes(h) || h.includes(t))));
  if (strong.size || (numeric.size && bhits.size)) reasons.push(`matches ${sorted(new Set([...strong, ...numeric, ...bhits])).join(', ')}`);
  if (other.size) { score -= 6; reasons.push(`also names another amp (${sorted(other).join(', ')})`); }
  const ids = [...want].filter(isId);
  if (ids.length && !ids.some((w) => hits.has(w))) {
    const num = [...nt].some((t) => isId(t) || (/^\d+$/.test(t) && !isYear(t)));
    score -= num ? 8 : 3;
    reasons.push(num ? 'different model number' : 'no model number in the name');
  }
  const cleanish = ['clean', 'cln', 'crystal', 'normal', 'edge', 'eob'].some((w) => nt.has(w));
  const dirty = ['crunch', 'drive', 'lead', 'hi', 'high', 'gain', 'dist', 'od', 'boost'].some((w) => nt.has(w));
  if (info.clean && cleanish) { score += 4; reasons.push('clean/edge-of-breakup capture for a clean platform'); }
  if (info.clean && dirty && !cleanish) score -= 2;
  if (!info.clean && dirty) score += 3;
  return [score, reasons];
}

// cands: [{name, source, baseScore?, toneType?, measured? (gain estimate)}]; returns new sorted list
export function rank(cands, info, target) {
  const byName = new Map();
  for (const c of cands) if (c.measured) byName.set(c.name.trim().slice(0, 31).toLowerCase(), c.measured);
  return cands.map((c) => {
    const [s, r] = scoreName(c.label || c.name, info);
    let gain = c.measured;
    if (!gain && c.source === 'pedal slot') {
      gain = byName.get(c.name.trim().slice(0, 31).toLowerCase());
      if (gain) r.push('gain measured on the file of the same name');
    }
    gain = gain || estimateFromText(c.label || c.name, c.toneType);
    const [bonus, why] = matchBonus(target, gain);
    const reasons = [...r, ...(c.extraReasons || [])];
    if (why) reasons.push(why);
    return { ...c, gain, score: s + (c.baseScore || 0) + bonus, reasons };
  }).sort((a, b) => b.score - a.score);
}
