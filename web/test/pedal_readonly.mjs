// READ-ONLY hardware test of the browser's Web MIDI code (site/js/pedal.js) from Node, using JZZ's
// Web MIDI implementation. Sends only the startup read requests; never writes.
// Compares every preset record with the newest backup made by the Python tool.
//
//   cd tools/soran-converter/.build/node-midi && npm install jzz@1     (once)
//   node tools/soran-converter/web/test/pedal_readonly.mjs
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { loadData, hex } from '../site/js/data.js';
import * as S from '../site/js/soran.js';
import { Pedal } from '../site/js/pedal.js';

const require = createRequire(new URL('../../.build/node-midi/package.json', import.meta.url));
const JZZ = require('jzz');
Object.defineProperty(globalThis, 'navigator', { value: { requestMIDIAccess: JZZ.requestMIDIAccess }, configurable: true });

await loadData();
const ped = new Pedal((m) => console.log(m));
await ped.connect();
const t0 = Date.now();
const r = await ped.sync((d, t) => { if (d % 20 === 0 || d === t) process.stdout.write(`\r${d}/${t}`); });
console.log(`\nsync ${(Date.now() - t0) / 1000}s`, r, { product: ped.product, firmware: ped.firmware, model: ped.modelId, current: ped.current });
console.log('user amps', ped.userAmps);

const root = new URL('../../../../backups/soran/', import.meta.url);
const dirs = existsSync(root) ? readdirSync(root).filter((d) => d.startsWith('soran-backup-')).sort() : [];
if (dirs.length) {
  const raw = JSON.parse(readFileSync(new URL(`${dirs[dirs.length - 1]}/pedal-raw.json`, root), 'utf8'));
  let same = 0; const diff = [];
  for (let i = 0; i < 99; i++) {
    const want = raw.presets[`P${String(i + 1).padStart(2, '0')}`]?.raw;
    const got = ped.presets[i] ? hex(S.encodeRecord(ped.presets[i])) : null;
    if (want && got === want) same++; else diff.push(i + 1);
  }
  console.log(`records identical to ${dirs[dirs.length - 1]}: ${same}/99${diff.length ? `; differ: P${diff.join(', P')}` : ''}`);
  console.log('user amps identical:', JSON.stringify(raw.user_amps) === JSON.stringify(ped.userAmps));
}
await ped.disconnect();
process.exit(0);
