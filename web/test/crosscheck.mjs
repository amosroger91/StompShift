// Compare the JS port against the Python tool on the vectors written by `python web/build.py`
// (.build/vectors.json): same patch, same 110-byte record, same report structure, same gain target.
// Also checks SysEx framing against open-stomp-lib's documented byte strings. Exit code 1 on any mismatch.
import { readFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadData, unhex, hex, D } from '../site/js/data.js';
import { parse } from '../site/js/hlx.js';
import { translate } from '../site/js/translate.js';
import { pyFixed, targetGain, sine, thdOf, thdToGain } from '../site/js/gain.js';
import * as S from '../site/js/soran.js';
import { makeOspreset, checkOspreset } from '../site/js/ospreset.js';
import { scoreName } from '../site/js/select.js';

await loadData();
let fails = 0; let n = 0;
const eq = (what, a, b) => {
  n++;
  const ja = JSON.stringify(a); const jb = JSON.stringify(b);
  if (ja !== jb) { fails++; console.log(`MISMATCH ${what}\n  js: ${ja}\n  py: ${jb}`); }
};
const close = (what, a, b, tol = 1e-9) => { n++; if (Math.abs(a - b) > tol) { fails++; console.log(`MISMATCH ${what}: js ${a} py ${b}`); } };

// --- framing vectors from open-stomp-lib's own tests (upload.rs, pack.rs)
eq('pack header', S.pack([0, 1, 4]).slice(0, 3), [0x00, 0x02, 0x10]);
const amp9 = S.userAmpRead(9);
eq('user amp read count', amp9.length, 61);
eq('user amp read frame 0', amp9[0].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' '),
  'F0 00 21 7A 70 58 00 00 12 00 00 00 00 00 00 00 00 00 01 00 00 F7');
const c60 = S.parseChunk(S.parseMsg(amp9[60]).payload);
eq('user amp read frame 60', [c60.slot, c60.sub, c60.offset, c60.total, c60.data.length], [9, 0, 8160, 8192, 0]);
const data = Array.from({ length: 110 }, (_, i) => (i * 37 + 11) & 0xff);
eq('pack roundtrip', S.unpack(S.pack(data)), data);
eq('pack length', S.pack(data).length, 126);
const up = S.userAmpUpload(2, 'Test', new Float32Array(2048).fill(0.5), 1.0);
eq('upload frame count', up.length, 1 + Math.ceil(8192 / 136));

// --- Python vectors
const vpath = new URL('../../.build/vectors.json', import.meta.url);
if (!existsSync(vpath)) { console.log('no .build/vectors.json: run python web/build.py first'); process.exit(1); }
const V = JSON.parse(readFileSync(vpath, 'utf8'));
const base = unhex(V.base_record);
const dirs = [new URL('../../tests/data/', import.meta.url), new URL('../../../../downloads/hlx/mattbreit-hxstomp/', import.meta.url)];
// extra local preset folders (vectors built with build.py --vectors-from); never committed
for (const d of (process.env.CROSS_DIRS || '').split(';').filter(Boolean)) dirs.push(pathToFileURL(d.endsWith('/') ? d : d + '/'));
for (const c of V.cases) {
  const dir = dirs.find((d) => existsSync(new URL(c.file, d)));
  if (!dir) { console.log('skip (file not here)', c.file); continue; }
  const p = parse(readFileSync(new URL(c.file, dir), 'utf8'), c.file);
  const cap = c.capture ? { name: 'Test Capture', source: 'pedal slot', pedal_slot: 3 } : null;
  const conv = translate(p, { snapshot: c.snapshot, capture: cap });
  const tag = `${c.file} s${c.snapshot}${c.capture ? ' +cap' : ''}`;
  const py = c.conversion;
  eq(`${tag} patch`, conv.patch, py.patch);
  eq(`${tag} report`, conv.report.map((r) => [r.helix, r.status, r.target]), py.report.map((r) => [r.helix, r.status, r.target]));
  eq(`${tag} notes`, conv.report.map((r) => r.notes.length), py.report.map((r) => r.notes.length));
  eq(`${tag} warnings`, conv.warnings, py.warnings);
  eq(`${tag} unverified`, conv.unverified_units, py.unverified_units);
  eq(`${tag} amp`, conv.amp, py.amp);
  const rec = S.buildRecord(conv.patch, base, 98);
  eq(`${tag} record`, hex(S.encodeRecord(rec)), c.record);
  if (process.env.MUTATE) eq(`${tag} mutate`, conv.patch.volume + 1, py.patch.volume);
  const sname = (p.snapshots.find((s) => s.index === c.snapshot) || {}).name || null;
  const t = targetGain(conv.preset, conv.ampBlock, conv.ampInfo, sname);
  if (c.target_gain === null) eq(`${tag} gain`, t, null);
  else {
    close(`${tag} gain value`, Number(pyFixed(t.value, 3)), c.target_gain.value, 1e-9);
    eq(`${tag} gain class`, t.class, c.target_gain.class);
    eq(`${tag} gain reasons`, t.reasons, c.target_gain.reasons);
  }
  const osp = makeOspreset(rec, cap, null);
  const v = checkOspreset(osp, { targetSlot: 98 });
  n++; if (!v.ok) { fails++; console.log(`VALIDATION ${tag}`, v.checks.filter((x) => !x.ok)); }
}
const G = D.helix_map.gain;
for (const v of V.thd || []) {
  const y = sine(0.3).subarray(G.n_settle).map((x) => Math.tanh(v.drive * x));
  const t = thdOf(y, G.f0, G.sr);
  close(`thd drive ${v.drive}`, t, v.thd, 1e-6 * Math.max(1, v.thd));
  close(`thd->gain drive ${v.drive}`, thdToGain(t), v.gain, 1e-6);
}
// capture-name scoring (every amp x the accuracy test's name pools)
let nameFails = 0;
for (const v of V.names || []) {
  const [sc, rs] = scoreName(v.name, D.helix_map.amps[v.amp]);
  n++;
  if (Math.abs(sc - v.score) > 1e-9 || JSON.stringify(rs) !== JSON.stringify(v.reasons)) {
    fails++;
    if (nameFails++ < 10) console.log(`MISMATCH name score ${v.amp} "${v.name}"
  js: ${sc} ${JSON.stringify(rs)}
  py: ${v.score} ${JSON.stringify(v.reasons)}`);
  }
}
if ((V.names || []).length) console.log(`name scores: ${V.names.length - nameFails}/${V.names.length} match Python`);
console.log(`${n - fails}/${n} checks passed`);
process.exit(fails ? 1 : 0);
