// StompShift's pedal code (web/site/js/pedal.js) against the running Virtual Pedal app, over real Windows MIDI
// (JZZ's Web MIDI implementation on WinMM, the API Chrome uses). Read-only: connect, sync, full backup.
//   cd .build/node-midi && npm install jzz@1     (once)
//   node virtual-pedal/test/webmidi_sync.mjs
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../.build/node-midi/', import.meta.url));
const JZZ = require('jzz');
Object.defineProperty(globalThis, 'navigator', { value: { requestMIDIAccess: JZZ.requestMIDIAccess }, configurable: true });

const { loadData } = await import('../../web/site/js/data.js');
const { Pedal } = await import('../../web/site/js/pedal.js');
await loadData();
const p = new Pedal();
const t0 = Date.now();
await p.connect();
console.log(`port: ${p.port}`);
const r = await p.sync();
console.log(`sync: firmware ${p.firmware}, product ${p.product}, ${p.presets.filter(Boolean).length}/99 presets (${((Date.now() - t0) / 1000).toFixed(1)} s)`, r && r.warnings ? r.warnings : '');
const t1 = Date.now();
const bk = await p.backup();
console.log(`backup: ${bk.presets.length} presets, ${bk.userAmps ? bk.userAmps.length : '?'} user amps (${((Date.now() - t1) / 1000).toFixed(1)} s)`);
await p.disconnect();
process.exit(p.presets.every(Boolean) ? 0 : 1);
