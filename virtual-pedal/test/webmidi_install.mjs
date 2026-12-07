// Full install against the running Virtual Pedal app, over real Windows MIDI (JZZ's Web MIDI on WinMM, the API
// Chrome uses): connect, sync, backup, NAM upload into a user-amp slot, preset write, read-back, then put the old
// preset and capture back. It writes ONLY to the virtual pedal: it refuses to run if the port is not the virtual one.
//   cd .build/node-midi && npm install jzz@1     (once)
//   node virtual-pedal/test/webmidi_install.mjs
//   VP_INPROC=1 node virtual-pedal/test/webmidi_install.mjs   (same steps against the simulator in-process, no MIDI)
import { createRequire } from 'node:module';
if (process.env.VP_INPROC) {
  await (await import('../../web/site/js/data.js')).loadData();
  const { PedalSim, factoryState } = await import('../ui/pedal-sim.js');
  const sim = new PedalSim(factoryState());
  const input = { name: 'STOMPBOX (StompShift virtual)', onmidimessage: null, open: async () => {}, close: async () => {} };
  const output = { name: 'STOMPBOX (StompShift virtual)', open: async () => {}, close: async () => {},
    send: (d) => { const r = sim.receive(Array.from(d)); setTimeout(() => { for (const m of r) input.onmidimessage && input.onmidimessage({ data: Uint8Array.from(m) }); }, 0); } };
  Object.defineProperty(globalThis, 'navigator', { value: { requestMIDIAccess: async () => ({ inputs: new Map([['i', input]]), outputs: new Map([['o', output]]) }) }, configurable: true });
} else {
  const require = createRequire(new URL('../../.build/node-midi/', import.meta.url));
  const JZZ = require('jzz');
  Object.defineProperty(globalThis, 'navigator', { value: { requestMIDIAccess: JZZ.requestMIDIAccess }, configurable: true });
}

const { loadData } = await import('../../web/site/js/data.js');
const S = await import('../../web/site/js/soran.js');
const { Pedal } = await import('../../web/site/js/pedal.js');
await loadData();

let fail = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`); if (!cond) fail++; };
const secs = (t) => `${((Date.now() - t) / 1000).toFixed(1)} s`;

const p = new Pedal();
await p.connect();
if (!/StompShift virtual/i.test(p.port || '')) { console.log(`refusing: port "${p.port}" is not the StompShift virtual pedal`); process.exit(2); }
console.log(`port: ${p.port}`);
let t = Date.now();
await p.sync();
ok(p.presets.every(Boolean), `sync 99/99 presets (${secs(t)})`);

const SLOT = 98;            // P99
const AMP = 9;              // USER AMP 10
const old = p.presets[SLOT];
const oldAmpName = p.userAmps[AMP];

// a patch from the slot's current sound with the AMP head pointed at the user slot, as the translator would build it
const modules = {};
for (const m of S.modules()) {
  const st = old.modules[m.index];
  const model = m.label === 'AMP' ? S.USER_BASE + AMP : st.model;
  const params = {};
  for (const pd of m.params[model] || []) params[pd.name] = pd.kind === 'enum' ? 0 : 63;
  modules[m.label] = { module: m.label, on: true, model, params };
}
const patch = { name: 'WebMIDI Test', volume: 77, chain: [...S.DEFAULT_CHAIN], modules };
const nam = Float32Array.from({ length: 2048 }, (_, i) => Math.sin(i / 7) * 0.01);

const source = p.current ?? SLOT;
const oldAmp = await p.readUserAmpDataName(AMP);
let backup = null;
t = Date.now();
const res = await p.install(patch, SLOT, { currentName: old.name, ampSlotName: oldAmpName },
  { capture: { name: 'WebMIDI Capture', pedal_slot: AMP }, converted: { data: nam, factor: 1 }, onBackup: async (bk) => { backup = bk; } });
ok(res.preset_verified === true && res.amp_verified === true, `install verified over MIDI (${secs(t)}): ${res.steps.join(' | ')}`);
ok(!!backup, 'backup handed over before the first write');

await p.sync();
ok(p.presets[SLOT].name === 'WebMIDI Test', `P99 now reads "${p.presets[SLOT].name}"`);
ok(p.userAmps[AMP] === 'WebMIDI Capture', `USER AMP 10 now reads "${p.userAmps[AMP]}"`);

// put things back with StompShift's own rollback (re-write the old record and capture, verify, return to the old preset)
const rb = await p.rollback({ touched: { amp: true, preset: true }, targetSlot: SLOT, source, oldRecord: S.encodeRecord(old), uploadSlot: AMP, oldAmp });
ok(rb.ok, `rollback over MIDI: ${rb.steps.join(' | ')}`);
await p.sync();
ok(p.presets[SLOT].name === old.name && p.userAmps[AMP] === oldAmpName, `P99 "${p.presets[SLOT].name}" and USER AMP 10 "${p.userAmps[AMP]}" are back`);
await p.disconnect();
process.exit(fail ? 1 : 0);
