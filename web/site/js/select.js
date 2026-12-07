// Rank NAM captures for the real amp (port of nam_select.score_name) plus gain matching.
import { estimateFromText, matchBonus } from './gain.js';

const tokens = (s) => new Set((s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
const STOP = new Set(['the', 'a', 'of', 'normal', 'bright', 'ch', 'jumped', 'lead', 'clean', 'rhythm', 'amp', 'original', 'line', '6', 'style']);

export function modelTokens(info) {
  const t = new Set([...tokens(info.real), ...tokens(info.query)]);
  for (const s of STOP) t.delete(s);
  return t;
}

export function scoreName(name, info) {
  const nt = tokens(name);
  const want = modelTokens(info);
  const hasDigit = (w) => /\d/.test(w);
  const hits = [...want].filter((w) => [...nt].some((t) => t === w || (hasDigit(w) && t.startsWith(w))));
  const reasons = [];
  let score = 0;
  if (hits.length) { score += 10 * hits.length; reasons.push(`matches ${hits.sort().join(', ')}`); }
  const nums = [...want].filter(hasDigit);
  if (nums.length && !nums.some((n) => hits.includes(n))) { score -= 8; reasons.push('different model number'); }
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
