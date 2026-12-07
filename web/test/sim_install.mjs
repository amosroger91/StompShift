// End-to-end test of StompShift's pedal code (js/pedal.js) against the virtual pedal (virtual-pedal/ui/pedal-sim.js),
// wired together in-process. Covers sync, full backup, a NAM upload + preset install with read-back, and the
// guards: renamed slot, dropped ack, corrupted read-back, ignored preset write, silent pedal.
// Run: node web/test/sim_install.mjs   (no hardware, no local files)
import { loadData } from '../site/js/data.js';
import * as S from '../site/js/soran.js';
import { PedalSim, factoryState } from '../../virtual-pedal/ui/pedal-sim.js';

await loadData();
let fail = 0; let n = 0;
const ok = (cond, msg) => { n++; if (!cond) { fail++; console.log(`FAIL ${msg}`); } };
const throwsLike = async (fn, re, msg) => { try { await fn(); ok(false, `${msg} (no error)`); } catch (e) { ok(re.test(e.message), `${msg}: ${e.message}`); } };

function wire(sim) {
  const input = { name: 'JME STOMPBOX (virtual)', onmidimessage: null, open: async () => {}, close: async () => {} };
  const output = {
    name: 'JME STOMPBOX (virtual)', open: async () => {}, close: async () => {},
    send: (d) => { const replies = sim.receive(Array.from(d)); setTimeout(() => { for (const r of replies) input.onmidimessage && input.onmidimessage({ data: Uint8Array.from(r) }); }, 0); },
  };
  Object.defineProperty(globalThis, 'navigator', { value: { requestMIDIAccess: async () => ({ inputs: new Map([['i', input]]), outputs: new Map([['o', output]]) }) }, configurable: true });
}

const { Pedal } = await import('../site/js/pedal.js');

async function fresh() {
  const sim = new PedalSim(factoryState());
  wire(sim);
  const p = new Pedal();
  await p.connect();
  const r = await p.sync();
  return { sim, p, r };
}

// a patch: the current P05 sound with a few changes, as StompShift's translator would produce
function patchFrom(p, slot, name, ampModel) {
  const d = p.presets[slot];
  const modules = {};
  for (const m of S.modules()) {
    const st = d.modules[m.index];
    const model = m.label === 'AMP' && ampModel !== undefined ? ampModel : st.model;
    const params = {};
    for (const pd of m.params[model] || []) params[pd.name] = pd.kind === 'enum' ? 0 : 63;
    modules[m.label] = { module: m.label, on: true, model, params };
  }
  return { name, volume: 77, chain: [...S.DEFAULT_CHAIN], modules };
}

const nam = Float32Array.from({ length: 2048 }, (_, i) => Math.sin(i / 7) * 0.01);

// 1. sync + backup
{
  const { p, r } = await fresh();
  ok(r.presets === 99 && r.missed === 0, `sync reads 99 presets with no misses (${r.presets}, ${r.missed})`);
  ok(p.firmware === 'V0.2.1-virtual' && p.modelId === 'JME-01' && p.product === 'JME STOMPBOX', `identity ${p.firmware} ${p.modelId} ${p.product}`);
  ok(p.userAmps[4] === 'USER AMP 05', `user amp names (${p.userAmps[4]})`);
  const b = await p.backup();
  ok(b.presets.length === 99 && b.models.length === 10, 'backup has 99 presets and 10 amp slots');
}

// 2. install with a NAM upload into an empty slot
{
  const { sim, p } = await fresh();
  const before = sim.st.presets[11].slice();
  const patch = patchFrom(p, 11, 'So Will I', S.USER_BASE + 4);
  let backed = null;
  const res = await p.install(patch, 11, { currentName: p.presets[11].name, ampSlotName: 'USER AMP 05' },
    { capture: { name: 'Vox AC15 Clean', pedal_slot: 4 }, converted: { data: nam, factor: 1 }, onBackup: async (bk) => { backed = bk; } });
  ok(res.preset_verified === true && res.amp_verified === true, `install verified (${res.steps.join(' | ')})`);
  ok(backed && backed.record === Array.from(before, (x) => x.toString(16).padStart(2, '0')).join(''), 'backup handed over before writing equals the old record');
  ok(sim.st.userAmps[4].name === 'Vox AC15 Clean', `amp slot renamed (${sim.st.userAmps[4].name})`);
  ok(S.asciiField(sim.st.presets[11].slice(94, 110)) === 'So Will I', 'preset stored under its new name');
  ok(sim.st.presets[12].every((x, i) => x === factoryState().presets[12][i]), 'neighbouring slot untouched');
  ok(sim.st.current === 11, 'pedal switched to the new preset (program change)');
}

// 3. guard: slot renamed on the pedal after the user approved it
{
  const { sim, p } = await fresh();
  const approved = p.presets[20].name;
  sim.renamePreset(20, 'Changed On Pedal');
  const before = sim.st.presets[20].slice();
  await throwsLike(() => p.install(patchFrom(p, 20, 'X'), 20, { currentName: approved }, { onBackup: async () => {} }), /nothing written/, 'renamed slot refused');
  ok(sim.st.presets[20].every((x, i) => x === before[i]), 'renamed slot left untouched');
}

// 4. guard: amp slot holds something else than approved
{
  const { p } = await fresh();
  await throwsLike(() => p.install(patchFrom(p, 3, 'X', S.USER_BASE), 3, { currentName: p.presets[3].name, ampSlotName: 'Something Else' },
    { capture: { name: 'New Cap', pedal_slot: 0 }, converted: { data: nam, factor: 1 }, onBackup: async () => {} }), /nothing written/, 'wrong amp-slot approval refused');
}

// 5. fault: dropped ack during upload
{
  const { sim, p } = await fresh();
  sim.faults.dropAcks = 1;
  await throwsLike(() => p.install(patchFrom(p, 5, 'Y', S.USER_BASE + 1), 5, { currentName: p.presets[5].name, ampSlotName: 'USER AMP 02' },
    { capture: { name: 'Cap', pedal_slot: 1 }, converted: { data: nam, factor: 1 }, onBackup: async () => {} }), /no ack/, 'dropped ack stops the install');
  ok(S.asciiField(sim.st.presets[5].slice(94, 110)) !== 'Y', 'preset not written after a failed upload');
}

// 6. fault: corrupted NAM read-back
{
  const { sim, p } = await fresh();
  sim.faults.corruptAmpReadback = true;
  await throwsLike(() => p.install(patchFrom(p, 6, 'Z', S.USER_BASE + 2), 6, { currentName: p.presets[6].name, ampSlotName: 'USER AMP 03' },
    { capture: { name: 'Cap', pedal_slot: 2 }, converted: { data: nam, factor: 1 }, onBackup: async () => {} }), /did not read back identically/, 'corrupted read-back stops before the preset write');
  ok(S.asciiField(sim.st.presets[6].slice(94, 110)) !== 'Z', 'preset not written after a bad read-back');
}

// 7. fault: pedal acks but does not store the preset -> caught, nothing to roll back
{
  const { sim, p } = await fresh();
  sim.faults.ignorePresetWrites = true;
  const before = sim.st.presets[7].slice();
  await throwsLike(() => p.install(patchFrom(p, 7, 'Ghost'), 7, { currentName: p.presets[7].name }, { onBackup: async () => {} }), /did not read back.*Rolled back/, 'unstored write caught');
  ok(sim.st.presets[7].every((x, i) => x === before[i]), 'slot still holds the old preset');
}

// 9. fault: a garbled preset write is rolled back, and the capture upload is undone
{
  const { sim, p } = await fresh();
  const oldAmp = Float32Array.from({ length: 2048 }, (_, i) => Math.cos(i / 9) * 0.02);
  sim.st.userAmps[3] = { name: 'Old Capture', data: new Uint8Array(oldAmp.buffer.slice(0)), factor: 1 };
  await p.sync();
  const before = sim.st.presets[30].slice();
  sim.faults.garbleNextPresetWrite = true;
  await throwsLike(() => p.install(patchFrom(p, 30, 'Garbled', S.USER_BASE + 3), 30, { currentName: p.presets[30].name, ampSlotName: 'Old Capture' },
    { capture: { name: 'New Capture', pedal_slot: 3 }, converted: { data: nam, factor: 1 }, onBackup: async () => {} }), /Rolled back/, 'garbled write rolled back');
  ok(sim.st.presets[30].every((x, i) => x === before[i]), 'preset restored byte for byte');
  ok(sim.st.userAmps[3].name === 'Old Capture' && new Float32Array(sim.st.userAmps[3].data.buffer.slice(0)).every((v, i) => v === oldAmp[i]), 'old capture restored');
}

// 10. guard: amp names unreadable -> no stale cache, nothing written
{
  const { sim, p } = await fresh();
  sim.faults.silentAmpReads = true;
  await throwsLike(() => p.install(patchFrom(p, 8, 'Q', S.USER_BASE + 5), 8, { currentName: p.presets[8].name, ampSlotName: 'USER AMP 06' },
    { capture: { name: 'Cap', pedal_slot: 5 }, converted: { data: nam, factor: 1 }, onBackup: async () => {} }), /could not be read.*nothing written/, 'unanswered amp read refused (no stale name)');
  await throwsLike(() => p.backup(), /backup incomplete/, 'backup refuses unreadable amp slots');
}

// 11. guard: a capture slot shared by other presets needs explicit approval of exactly those presets
{
  const { sim, p } = await fresh();
  sim.st.userAmps[6] = { name: 'Shared Cap', data: new Uint8Array(8192), factor: 1 };
  for (const i of [40, 41]) sim.st.presets[i][13] = S.USER_BASE + 6;      // AMP head -> USER AMP 07 (on)
  await p.sync();
  const args = (shared) => [patchFrom(p, 50, 'Shares', S.USER_BASE + 6), 50, { currentName: p.presets[50].name, ampSlotName: 'Shared Cap', sharedAmpUsers: shared },
    { capture: { name: 'Newer Cap', pedal_slot: 6 }, converted: { data: nam, factor: 1 }, onBackup: async () => {} }];
  await throwsLike(() => p.install(...args(undefined)), /used by P41, P42.*nothing written/, 'shared slot refused without approval');
  ok(sim.st.userAmps[6].name === 'Shared Cap', 'shared slot untouched');
  const res = await p.install(...args([40, 41]));
  ok(res.preset_verified && res.amp_verified, 'shared slot replaced once those presets are approved');
}

// 8. silent pedal: connect works (port exists), sync reports misses
{
  const sim = new PedalSim(factoryState()); sim.faults.silent = true; wire(sim);
  const p = new Pedal(); await p.connect();
  const r = await p.sync();
  ok(r.presets === 0 && r.missed > 0, `silent pedal: nothing read (${r.missed} misses)`);
}

console.log(`${n - fail}/${n} virtual-pedal checks passed`);
process.exit(fail ? 1 : 0);
