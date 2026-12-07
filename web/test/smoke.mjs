// Self-contained checks for CI (no local presets or captures needed): the synthetic sample against
// golden Python results, SysEx framing against open-stomp-lib's documented bytes, .ospreset validation,
// gain THD against Python, and that nam.wasm instantiates with its exports.
import { readFileSync } from 'node:fs';
import { loadData, unhex, hex, D } from '../site/js/data.js';
import { parse } from '../site/js/hlx.js';
import { translate } from '../site/js/translate.js';
import { targetGain, sine, thdOf, thdToGain } from '../site/js/gain.js';
import * as S from '../site/js/soran.js';
import { makeOspreset, checkOspreset } from '../site/js/ospreset.js';

await loadData();
let fails = 0; let n = 0;
const ok = (what, cond, detail = '') => { n++; if (!cond) { fails++; console.log(`FAIL ${what} ${detail}`); } };
const G = JSON.parse(readFileSync(new URL('./golden_synthetic.json', import.meta.url), 'utf8'));
const text = readFileSync(new URL('../site/samples/synthetic_worship.hlx', import.meta.url), 'utf8');
const base = unhex(G.base_record);
for (const c of G.cases) {
  const p = parse(text, 'synthetic_worship.hlx');
  const cap = c.capture ? { name: 'Test Capture', source: 'pedal slot', pedal_slot: 3 } : null;
  const conv = translate(p, { snapshot: c.snapshot, capture: cap });
  const tag = `synthetic s${c.snapshot}${c.capture ? ' +cap' : ''}`;
  ok(`${tag} patch`, JSON.stringify(conv.patch) === JSON.stringify(c.patch));
  const rec = S.buildRecord(conv.patch, base, 98);
  ok(`${tag} record`, hex(S.encodeRecord(rec)) === c.record);
  const sname = (p.snapshots.find((s) => s.index === c.snapshot) || {}).name || null;
  const t = targetGain(conv.preset, conv.ampBlock, conv.ampInfo, sname);
  ok(`${tag} gain`, t && Math.abs(Math.round(t.value * 1000) / 1000 - c.target_gain.value) < 1e-9 && t.class === c.target_gain.class);
  const v = checkOspreset(makeOspreset(rec, cap, null), { targetSlot: 98 });
  ok(`${tag} validation`, v.ok, JSON.stringify(v.checks.filter((x) => !x.ok)));
}
const g = D.helix_map.gain;
for (const v of G.thd) {
  const tt = thdOf(sine(0.3).subarray(g.n_settle).map((x) => Math.tanh(v.drive * x)), g.f0, g.sr);
  ok(`thd ${v.drive}`, Math.abs(tt - v.thd) < 1e-6 * Math.max(1, v.thd) && Math.abs(thdToGain(tt) - v.gain) < 1e-6);
}
ok('pack header', JSON.stringify(S.pack([0, 1, 4]).slice(0, 3)) === '[0,2,16]');
ok('user amp read frame', S.userAmpRead(9)[0].map((b) => b.toString(16).padStart(2, '0')).join(' ').toUpperCase()
  === 'F0 00 21 7A 70 58 00 00 12 00 00 00 00 00 00 00 00 00 01 00 00 F7');
const { instance } = await WebAssembly.instantiate(readFileSync(new URL('../site/nam.wasm', import.meta.url)), { env: { progress: () => 1 } });
ok('nam.wasm exports', ['nam_load', 'nam_process', 'nam_convert', 'nam_objective', 'alloc'].every((k) => typeof instance.exports[k] === 'function'));
console.log(`${n - fails}/${n} smoke checks passed`);
process.exit(fails ? 1 : 0);
