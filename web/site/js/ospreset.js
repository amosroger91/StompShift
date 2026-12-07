// .ospreset files (Open Stomp Manager's preset/backup format) and software-only validation.
import { b64encode, b64decode, floatsToB64, hex, unhex } from './data.js';
import * as S from './soran.js';

export const VERSION = 'StompShift-web 0.2';

// rec: decoded record (S.buildRecord). capture: {name, pedal_slot, fileName?, fileBytes?}. converted: {data, factor}
export function makeOspreset(rec, capture, converted, settings = {}) {
  const models = [];
  if (capture && capture.pedal_slot !== null && capture.pedal_slot !== undefined) {
    const m = { kind: 'amp', slot: capture.pedal_slot, name: capture.name.slice(0, 31) };
    if (capture.fileBytes) {
      m.source = { fileName: capture.fileName, data: b64encode(capture.fileBytes), optimised: true, normalise: true };
    }
    if (converted) m.converted = { data: floatsToB64(converted.data), factor: converted.factor };
    models.push(m);
  }
  return {
    format: 'open-stomp-presets', version: 1, createdBy: VERSION,
    created: new Date().toISOString(),
    device: { product: 'JME STOMPBOX', firmware: null },
    presets: [{ index: rec.index, name: rec.name, record: hex(S.encodeRecord(rec)) }],
    models, settings,
  };
}

// Replay the install frames the way the pedal would store them (name, record, program change).
export function replaySave(frames) {
  let name = null; let rec = null; let selected = null;
  for (const f of frames) {
    const m = S.parseMsg(f);
    if (m.type === 'nep' && m.cmd === S.CMD.PresetName && m.dir === 1) name = S.asciiField(m.payload.slice(1, 17));
    else if (m.type === 'nep' && m.cmd === S.CMD.Preset && m.dir === 1) rec = S.decodeRecord(S.unpack(m.payload));
    else if (m.type === 'pc') selected = m.prog;
  }
  return { name, rec, selected };
}

export function checkOspreset(d, { userAmps = null, targetSlot = null, sourceSlot = 0 } = {}) {
  const res = { checks: [], ok: true };
  const check = (name, ok, detail = '') => { res.checks.push({ check: name, ok: Boolean(ok), detail: String(detail) }); res.ok = res.ok && Boolean(ok); };
  check('format', d.format === 'open-stomp-presets' && d.version === 1, `${d.format} v${d.version}`);
  check('one preset', Array.isArray(d.presets) && d.presets.length >= 1);
  for (const fp of d.presets || []) {
    const raw = unhex(fp.record);
    check('record length 110', raw.length === 110, raw.length);
    const p = S.decodeRecord(raw);
    check('round trip', hex(S.encodeRecord(p)) === hex(raw));
    check('constant byte 8 = 0x62', raw[8] === 0x62, `0x${raw[8].toString(16)}`);
    check('valid chain', S.validChain(Array.from(raw.slice(82, 90))), hex(raw.slice(82, 90)));
    check('name', p.name === fp.name && /^[ -~]*$/.test(p.name), JSON.stringify(p.name));
    for (const m of S.modules()) {
      const ms = p.modules[m.index];
      let ok = ms.model >= 0 && ms.model < m.models.length;
      for (const pd of m.params[ms.model] || []) {
        const hi = pd.choices.length ? pd.choices.length - 1 : 100;
        ok = ok && ms.params[pd.slot] >= 0 && ms.params[pd.slot] <= hi;
      }
      check(`${m.label} in catalogue`, ok, S.modelName(m.label, ms.model));
    }
    const amp = p.modules[S.mod('AMP').index];
    if (amp.model >= S.USER_BASE) {
      const slot = amp.model - S.USER_BASE;
      const names = Object.fromEntries((d.models || []).filter((x) => x.kind === 'amp').map((x) => [x.slot, x.name]));
      const sn = String(slot + 1).padStart(2, '0');
      check('user amp listed in models[]', slot in names, `USER AMP ${sn}`);
      if (userAmps && slot in names) {
        const on = (userAmps[slot] || '').trim();
        if (on === names[slot].trim()) check('capture present on pedal (by name)', true, on);
        else {
          const hasData = (d.models || []).some((x) => x.slot === slot && (x.converted || x.source));
          check('capture uploadable (data in file)', hasData, `pedal slot holds '${on}'; file ${hasData ? 'has' : 'lacks'} model data`);
        }
      }
    }
    const slot = targetSlot === null ? fp.index : targetSlot;
    const q = { ...p, index: slot };
    const frames = S.host.savePreset(sourceSlot, q);
    const got = replaySave(frames);
    check('save frames decode to this preset', got.rec && S.sameSound(got.rec, q) && got.rec.index === slot && got.selected === slot,
      `${frames.length} frames (0x12 name, 0x0b record, program change) -> P${String(slot + 1).padStart(2, '0')}`);
    check('save frames carry the name', got.name === q.name && got.rec && got.rec.name === q.name, JSON.stringify(got.name));
    res.describe = S.describeRecord(q);
  }
  for (const m of d.models || []) {
    check(`model entry ${m.kind} ${m.slot}`, ['amp', 'ir'].includes(m.kind) && m.slot >= 0 && m.slot <= 9
      && typeof m.name === 'string' && m.name.length <= 31, m.name || '');
    if (m.converted) {
      const n = b64decode(m.converted.data).length / 4;
      check('converted model = 2048 floats', n === 2048, n);
    }
  }
  return res;
}
