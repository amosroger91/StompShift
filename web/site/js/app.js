// hlx2soran web UI. All processing is local; nothing is uploaded.
import { loadData, D, unhex, hex } from './data.js';
import { parse } from './hlx.js';
import { translate } from './translate.js';
import { targetGain } from './gain.js';
import { rank } from './select.js';
import * as S from './soran.js';
import { makeOspreset, checkOspreset } from './ospreset.js';
import { Pedal } from './pedal.js';
import * as T3K from './tone3000.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pslot = (i) => `P${String(i + 1).padStart(2, '0')}`;
const aslot = (i) => `USER AMP ${String(i + 1).padStart(2, '0')}`;
const LIB = 'hlx2soran.library';

const st = {
  hlxText: null, fileName: null, preset: null, conv: null, target: null,
  captures: [], selected: 'stock', uploadSlot: null, converted: {},
  base: null, backupFile: null, pedal: null, synced: false, fullBackupDone: false,
  targetSlot: 98, rec: null, osp: null, validation: null,
};

function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3500); }
function download(name, text, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const safeName = (s) => s.replace(/[^A-Za-z0-9 _.-]+/g, '_');

// ------------------------------------------------------------------------------------ worker
let worker = null; let wid = 0; const pending = new Map();
function nam(type, payload, onProgress) {
  if (!worker) {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const p = pending.get(e.data.id); if (!p) return;
      if (e.data.progress) { p.onProgress && p.onProgress(...e.data.progress); return; }
      pending.delete(e.data.id);
      e.data.ok ? p.resolve(e.data.result) : p.reject(new Error(e.data.error));
    };
  }
  const id = ++wid;
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject, onProgress }); worker.postMessage({ id, type, ...payload }); });
}

// ------------------------------------------------------------------------------------ drop zones
function dropZone(zoneId, inputId, pickId, onFiles) {
  const z = $(zoneId); const inp = $(inputId);
  $(pickId).addEventListener('click', () => inp.click());
  z.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); } });
  inp.addEventListener('change', () => { if (inp.files.length) onFiles([...inp.files]); inp.value = ''; });
  z.addEventListener('dragover', (e) => { e.preventDefault(); z.classList.add('over'); });
  z.addEventListener('dragleave', () => z.classList.remove('over'));
  z.addEventListener('drop', (e) => { e.preventDefault(); z.classList.remove('over'); if (e.dataTransfer.files.length) onFiles([...e.dataTransfer.files]); });
}

// ------------------------------------------------------------------------------------ step 1
async function loadHlx(file) {
  const text = await file.text();
  let p;
  try { p = parse(text, file.name); } catch (e) { toast(`Not a readable .hlx: ${e.message}`); return; }
  st.hlxText = text; st.fileName = file.name; st.preset = p;
  st.captures = st.captures.filter((c) => c.source !== 'TONE3000');
  $('preset-info').hidden = false;
  if (!$('song').value) $('song').value = p.name.replace(/^[A-Z]{2,4}:/, '').trim();
  $('pname').value = S.asciiName($('song').value || p.name);
  const sel = $('snapshot');
  sel.innerHTML = p.snapshots.length
    ? p.snapshots.map((s) => `<option value="${s.index}">${s.index + 1}: ${esc(s.name)}</option>`).join('')
    : '<option value="">(no snapshots: stored block states)</option>';
  $('chain-list').innerHTML = `<p class="small muted">${esc(p.name)}: ${esc(p.device)}, author ${esc(p.author || '?')}, tempo ${p.tempo ?? '?'} BPM</p><ol class="small">`
    + p.blocks.map((b) => `<li>${esc(b.name)} <span class="muted">[${esc(b.category)}]${b.enabled ? '' : ' off'}${b.path ? ' path B' : ''}</span>${b.cab ? ` + ${esc(b.cab.name)}` : ''}</li>`).join('') + '</ol>';
  update();
}

function snapshotIndex() { const v = $('snapshot').value; return v === '' ? null : parseInt(v, 10); }

// ------------------------------------------------------------------------------------ main update
function currentCapture() {
  if (st.selected === 'stock') return null;
  const c = st.captures.find((x) => x.id === st.selected);
  if (!c) return null;
  const slot = c.pedal_slot ?? st.uploadSlot;
  if (slot === null || slot === undefined) return null;
  return { name: c.name.slice(0, 31), source: c.source, pedal_slot: slot, fileName: c.fileName, fileBytes: c.fileBytes, license: c.license, creator: c.creator, tone_id: c.tone_id, id: c.id };
}

function update() {
  if (!st.preset) return;
  st.captures = [...pedalCandidates(), ...st.captures.filter((c) => c.source !== 'pedal slot')];
  if (st.selected !== 'stock' && !st.captures.some((c) => c.id === st.selected)) st.selected = 'stock';
  defaultUploadSlot();
  const snap = snapshotIndex();
  const cap = currentCapture();
  try {
    st.conv = translate(st.preset, { snapshot: snap, capture: cap, name: $('pname').value || $('song').value || st.preset.name, volume: Math.max(0, Math.min(100, parseInt($('volume').value, 10) || 80)) });
  } catch (e) { toast(e.message); return; }
  const sname = (st.preset.snapshots.find((s) => s.index === snap) || {}).name || null;
  st.target = targetGain(st.conv.preset, st.conv.ampBlock, st.conv.ampInfo, sname);
  renderAmp(); renderCaptures(); renderReport(); renderBuild(); renderInstall();
  ['s-amp', 's-report', 's-build'].forEach((id) => { $(id).hidden = false; });
}

function gainTag(g) {
  if (!g || Number.isNaN(g.value)) return '<span class="tag">gain ?</span>';
  const cls = { clean: 'g-clean', 'edge of breakup': 'g-edge', crunch: 'g-crunch', 'high gain': 'g-high', saturated: 'g-sat' }[g.class] || '';
  return `<span class="tag ${cls}" title="${esc(g.reasons.join('; '))}">${esc(g.class)} ${g.value.toFixed(2)}${g.source === 'measured' ? '' : ' (guess)'}</span>`;
}

function renderAmp() {
  const a = st.conv.amp;
  if (!a) {
    $('amp-summary').innerHTML = '<div class="note warn">No mappable amp in this preset (bass/mic preamp, or none): the pedal keeps its stock amp settings off.</div>';
    $('gain-target').innerHTML = ''; return;
  }
  $('amp-summary').innerHTML = `<p>Helix <strong>${esc(a.helix_name)}</strong> is based on the <strong>${esc(a.real)}</strong>.
    Closest stock SORAN amp: <strong>${esc(a.soran_stock)}</strong> <span class="muted small">(confidence ${esc(a.confidence)})</span>.</p>`;
  const t = st.target;
  $('gain-target').innerHTML = t ? `<div><strong>Target gain:</strong> ${gainTag({ ...t, source: 'measured' })} <span class="muted small">estimated from the .hlx</span>
    <div class="gain-bar"><i style="left:calc(${(t.value * 100).toFixed(1)}% - 1px)"></i></div>
    <div class="gain-scale"><span>clean</span><span>edge</span><span>crunch</span><span>high gain</span><span>saturated</span></div>
    <ul class="small muted">${t.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>` : '';
}

function pedalCandidates() {
  if (!st.pedal || !st.synced) return [];
  return st.pedal.userAmps.map((n, i) => ({ n, i })).filter(({ n }) => n && n.trim() && !n.toUpperCase().startsWith('USER AMP'))
    .map(({ n, i }) => ({ id: `pedal-${i}`, name: n, source: 'pedal slot', pedal_slot: i, baseScore: 5, extraReasons: ['already on the pedal: no upload'] }));
}

function renderCaptures() {
  const info = st.conv.ampInfo;
  const list = info ? rank(st.captures, info, st.target) : [];
  const stockSel = st.selected === 'stock';
  let html = `<div class="cap ${stockSel ? 'sel' : ''}" data-id="stock"><input type="radio" name="cap" ${stockSel ? 'checked' : ''} aria-label="Stock amp">
    <div><strong>Stock SORAN amp</strong> ${info ? `(${esc(info.soran_amp)})` : ''}<span class="tag">no upload</span></div><div></div>
    <div class="why">Helix Drive and tone knobs copied to the pedal's own amp model.</div></div>`;
  for (const c of list) {
    const sel = st.selected === c.id;
    const where = c.source === 'pedal slot' ? aslot(c.pedal_slot) : c.source === 'TONE3000' ? 'TONE3000' : 'your file';
    const action = c.source === 'TONE3000' && !c.fileText ? `<button class="link" data-t3k="${esc(c.tone_id)}" type="button">get files</button>` : '';
    html += `<div class="cap ${sel ? 'sel' : ''}" data-id="${esc(c.id)}"><input type="radio" name="cap" ${sel ? 'checked' : ''} ${c.source === 'TONE3000' && !c.fileText ? 'disabled' : ''} aria-label="${esc(c.name)}">
      <div><strong>${esc(c.name)}</strong> <span class="tag">${esc(where)}</span>${gainTag(c.gain)}${c.creator ? ` <span class="muted small">by ${esc(c.creator)}${c.license ? `, ${esc(c.license)}` : ''}</span>` : ''} ${action}</div>
      <div class="score">score ${c.score.toFixed(1)}</div>
      <div class="why">${esc(c.reasons.join(' · '))}${c.error ? ` · <span class="st-dropped">${esc(c.error)}</span>` : ''}</div></div>`;
  }
  if (info && !list.length) html += '<p class="muted small">No captures yet: add .nam files, connect the pedal to see its user amps, or search TONE3000.</p>';
  $('captures').innerHTML = html;
  $('captures').querySelectorAll('.cap').forEach((el) => el.addEventListener('click', (e) => {
    if (e.target.dataset.t3k) { pickToneModels(e.target.dataset.t3k); return; }
    const id = el.dataset.id;
    const c = st.captures.find((x) => x.id === id);
    if (c && c.source === 'TONE3000' && !c.fileText) return;
    if (c && c.unsupported) { toast(c.error); return; }
    st.selected = id;
    update();
  }));
  renderUploadSlot(); renderT3K(info);
}

function knownUserAmps() { return st.synced ? st.pedal.userAmps : (st.backupFile ? st.backupFile.userAmps : null); }
const isFree = (n) => !n || n.trim().toUpperCase().startsWith('USER AMP');
function defaultUploadSlot() {
  const c = st.captures.find((x) => x.id === st.selected);
  if (!c || c.source === 'pedal slot' || st.uploadSlot !== null) return;
  const names = knownUserAmps();
  if (names) { const i = names.findIndex(isFree); st.uploadSlot = i >= 0 ? i : null; }
}

function renderUploadSlot() {
  const c = st.captures.find((x) => x.id === st.selected);
  const needs = c && c.source !== 'pedal slot';
  $('upload-slot-box').hidden = !needs;
  if (!needs) return;
  const names = knownUserAmps();
  const opts = [];
  for (let i = 0; i < 10; i++) {
    const n = names ? names[i] : null;
    const free = isFree(n);
    opts.push(`<option value="${i}" ${st.uploadSlot === i ? 'selected' : ''}>${aslot(i)}${n ? `: ${esc(n)}` : ''}${names && !free ? ' (in use: would be replaced)' : ''}</option>`);
  }
  $('upload-slot').innerHTML = `<option value="">choose a slot…</option>${opts.join('')}`;
  $('upload-slot').value = st.uploadSlot === null ? '' : String(st.uploadSlot);
  $('upload-slot-note').textContent = names ? 'Free slots are listed by their default name.' : 'Connect the pedal or load a backup to see which slots are free.';
}

function renderT3K(info) {
  if (!info) { $('t3k-box').innerHTML = ''; return; }
  const link = `<a href="${T3K.searchUrl(info.query)}" target="_blank" rel="noopener">Search TONE3000 for “${esc(info.query)}”</a>`;
  if (!T3K.clientId()) {
    $('t3k-box').innerHTML = `${link} <span class="muted small">then download a .nam you like (respect its license) and drop it here.</span>`;
  } else if (!T3K.signedIn()) {
    $('t3k-box').innerHTML = `${link} · <button class="link" id="t3k-signin" type="button">sign in to search here</button>`;
    $('t3k-signin').onclick = () => T3K.signIn().catch((e) => toast(e.message));
  } else {
    $('t3k-box').innerHTML = `${link} · <button class="link" id="t3k-search" type="button">search here</button> · <button class="link" id="t3k-out" type="button">sign out</button>`;
    $('t3k-search').onclick = () => searchT3K(info);
    $('t3k-out').onclick = () => { T3K.signOut(); renderT3K(info); };
  }
}

async function searchT3K(info) {
  try {
    const res = await T3K.searchTones(info.query);
    st.captures = st.captures.filter((c) => !(c.source === 'TONE3000' && !c.fileText));
    for (const r of res) st.captures.push({ ...r, id: `t3k-${r.tone_id}` });
    toast(`TONE3000: ${res.length} tones`); update();
  } catch (e) { toast(e.message); }
}

async function pickToneModels(toneId) {
  try {
    const models = await T3K.toneModels(toneId);
    const nams = models.filter((m) => /\.nam$/i.test(m.name || '') || m.model_url);
    if (!nams.length) { toast('No downloadable models in this tone'); return; }
    const names = nams.map((m, i) => `${i + 1}: ${m.name}`).join('\n');
    const pick = prompt(`Download which model? (one file, for your own use)\n${names}`, '1');
    const m = nams[parseInt(pick, 10) - 1];
    if (!m) return;
    const f = await T3K.downloadModel(m);
    const tone = st.captures.find((c) => c.id === `t3k-${toneId}`);
    await addNamText(f.fileName, f.text, { source: 'TONE3000', creator: tone?.creator, license: tone?.license, tone_id: Number(toneId) });
  } catch (e) { toast(e.message); }
}

async function addNamText(fileName, text, extra = {}) {
  let meta = {};
  try { meta = JSON.parse(text).metadata || {}; } catch { toast(`${fileName}: not a NAM file`); return; }
  const id = `file-${fileName}-${text.length}`;
  if (st.captures.some((c) => c.id === id)) return;
  const label = [meta.name, meta.gear_make, meta.gear_model, meta.tone_type, fileName.replace(/\.nam$/i, '')].filter(Boolean).join(' ');
  const c = { id, name: meta.name || fileName.replace(/\.nam$/i, ''), label, source: extra.source || 'local file', fileName, fileText: text, fileBytes: new TextEncoder().encode(text), toneType: meta.tone_type, creator: extra.creator || meta.modeled_by, license: extra.license, tone_id: extra.tone_id };
  st.captures.push(c);
  update();
  try {
    const r = await nam('analyse', { text });
    c.measured = r.gain;
    if (!['WaveNet', 'SlimmableContainer'].includes(r.architecture)) { c.unsupported = true; c.error = `architecture ${r.architecture} cannot be converted for the pedal`; }
  } catch (e) { c.unsupported = true; c.error = e.message; }
  update();
}

// ------------------------------------------------------------------------------------ step 3
function renderReport() {
  const c = st.conv;
  const w = [...c.warnings.map((x) => `<div class="note warn">${esc(x)}</div>`), ...c.unverified_units.map((x) => `<div class="note warn">UNVERIFIED: ${esc(x)}</div>`)];
  $('warnings').innerHTML = w.join('');
  $('report-table').querySelector('tbody').innerHTML = c.report.map((r) => `<tr><td>${esc(r.helix)}</td><td class="st-${esc(r.status)}">${esc(r.status)}</td><td>${esc(r.target || '—')}</td><td><ul>${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></td></tr>`).join('');
}

// ------------------------------------------------------------------------------------ step 4
function baseFor(slot) {
  if (st.synced && st.pedal.presets[slot]) return { raw: S.encodeRecord(st.pedal.presets[slot]), src: `pedal ${pslot(slot)} '${st.pedal.presets[slot].name}'` };
  if (st.backupFile && st.backupFile.records[slot]) return { raw: st.backupFile.records[slot], src: `backup ${st.backupFile.name} ${pslot(slot)}` };
  return null;
}

function renderBuild() {
  const sel = $('target-slot');
  if (!sel.options.length) sel.innerHTML = Array.from({ length: 99 }, (_, i) => `<option value="${i}">${pslot(i)}</option>`).join('');
  for (let i = 0; i < 99; i++) {
    const n = st.synced ? st.pedal.presets[i]?.name : st.backupFile ? st.backupFile.names[i] : null;
    sel.options[i].textContent = `${pslot(i)}${n ? `: ${n}` : ''}`;
  }
  sel.value = String(st.targetSlot);
  const base = baseFor(st.targetSlot);
  st.rec = null; st.osp = null;
  const cap = currentCapture();
  const capRow = st.captures.find((x) => x.id === st.selected);
  const needsUpload = capRow && capRow.source !== 'pedal slot';
  if (!base) {
    $('base-info').innerHTML = 'No base record yet: connect the pedal or load a backup.';
    $('validation').innerHTML = ''; $('convert-box').innerHTML = '';
    ['dl-ospreset', 'dl-report', 'save-lib'].forEach((id) => { $(id).disabled = id !== 'dl-report' && id !== 'save-lib'; });
    return;
  }
  $('base-info').textContent = `Base record: ${base.src}. Modules the Helix preset does not use are switched off; their settings are kept.`;
  if (capRow && !cap) {
    $('validation').innerHTML = '<div class="note warn">Choose a user AMP slot for the capture (step 2).</div>';
    $('convert-box').innerHTML = ''; $('dl-ospreset').disabled = true; return;
  }
  try { st.rec = S.buildRecord(st.conv.patch, base.raw, st.targetSlot); } catch (e) { $('validation').innerHTML = `<div class="note bad">${esc(e.message)}</div>`; return; }
  const conv = needsUpload ? st.converted[capRow.id] : null;
  renderConvertBox(capRow, needsUpload, conv);
  st.osp = makeOspreset(st.rec, cap, conv, { snapshot: snapshotIndex(), target_slot: st.targetSlot, base: base.src, nam_measure: conv?.measure || null });
  const userAmps = st.synced ? st.pedal.userAmps : st.backupFile ? st.backupFile.userAmps : null;
  st.validation = checkOspreset(st.osp, { userAmps, targetSlot: st.targetSlot });
  const v = st.validation;
  $('validation').innerHTML = `<h3>Checks ${v.ok ? '<span class="tag g-edge">all passed</span>' : '<span class="tag g-high">problems</span>'}</h3>
    <ul class="checks">${v.checks.map((c) => `<li class="${c.ok ? '' : 'fail'}">${esc(c.check)}${c.detail ? ` <span class="muted">(${esc(c.detail)})</span>` : ''}</li>`).join('')}</ul>`;
  $('record-desc').textContent = (v.describe || []).join('\n');
  $('dl-ospreset').disabled = false; $('dl-report').disabled = false; $('save-lib').disabled = false;
}

function renderConvertBox(capRow, needsUpload, conv) {
  if (!needsUpload) { $('convert-box').innerHTML = ''; return; }
  if (conv) {
    $('convert-box').innerHTML = `<div class="note good">Capture converted for the pedal (${esc(conv.measure)}, ${conv.seconds.toFixed(0)} s, fit ${conv.objective.toFixed(3)}; lower is closer). The .ospreset carries the converted data and the source file.</div>`;
    return;
  }
  $('convert-box').innerHTML = `<div class="note warn">The capture is not converted yet. Open Stomp Manager can convert it on import (the file is included), but installing from this page needs it converted here.</div>
    <div class="row gap wrap-row"><button id="convert-opt" type="button">Convert (optimised, best: several minutes)</button>
    <button id="convert-quick" type="button" class="secondary">Quick convert (~10 s, less accurate)</button> <progress id="conv-prog" max="1" value="0" hidden></progress> <span id="conv-msg" class="muted small"></span></div>`;
  const go = async (measure) => {
    $('convert-opt').disabled = $('convert-quick').disabled = true; $('conv-prog').hidden = false;
    const t0 = Date.now();
    try {
      const r = await nam('convert', { text: capRow.fileText, measure }, (d, t) => {
        $('conv-prog').value = d / t;
        const el = (Date.now() - t0) / 1000; const eta = d ? el / d * (t - d) : 0;
        $('conv-msg').textContent = `step ${d}/${t}${d ? ` · about ${Math.ceil(eta / 60)} min left` : ''}`;
      });
      st.converted[capRow.id] = r; toast('Capture converted'); update();
    } catch (e) { toast(e.message); $('convert-opt').disabled = $('convert-quick').disabled = false; }
  };
  $('convert-opt').onclick = () => go('optimised');
  $('convert-quick').onclick = () => go('clean');
}

function reportMd() {
  const c = st.conv; const a = c.amp; const cap = currentCapture();
  const L = [`# ${$('song').value || st.preset.name}${$('artist').value ? ` — ${$('artist').value}` : ''}`, '',
    `Source: \`${st.fileName}\` (${st.preset.device}, author ${st.preset.author || '?'})`,
    `Snapshot: ${snapshotIndex() === null ? 'stored block states' : snapshotIndex() + 1} · tempo ${st.conv.preset.tempo ?? '?'} BPM`, ''];
  if (a) L.push(`**Amp:** Helix ${a.helix_name} → based on the **${a.real}** → SORAN stock ${a.soran_stock} (confidence ${a.confidence})`);
  if (st.target) L.push(`**Target gain (heuristic):** ${st.target.class} ${st.target.value.toFixed(2)} — ${st.target.reasons.join('; ')}`);
  if (cap) L.push(`**NAM capture:** ${cap.name} (${cap.source}${cap.creator ? `, ${cap.creator}` : ''}${cap.license ? `, license ${cap.license}` : ''}) → ${aslot(cap.pedal_slot)}`);
  if (st.validation) L.push('', '## SORAN preset', '', '```', ...(st.validation.describe || []), '```');
  L.push('', '## Block mapping', '', '| Helix block | Result | SORAN | Notes |', '|---|---|---|---|');
  for (const r of c.report) L.push(`| ${r.helix} | ${r.status} | ${r.target || '—'} | ${r.notes.join('<br>')} |`);
  if (c.warnings.length || c.unverified_units.length) L.push('', '## Warnings', '', ...c.warnings.map((w) => `- ${w}`), ...c.unverified_units.map((u) => `- UNVERIFIED: ${u}`));
  L.push('', '_Generated by hlx2soran (web). Approximate values were translated to the closest SORAN control; listen and adjust._');
  return `${L.join('\n')}\n`;
}

function loadBackupFile(file, text) {
  let d;
  try { d = JSON.parse(text); } catch { toast('Not a JSON .ospreset'); return; }
  if (d.format !== 'open-stomp-presets' || !Array.isArray(d.presets)) { toast('Not an Open Stomp Manager .ospreset'); return; }
  const records = []; const names = [];
  for (const p of d.presets) { const raw = unhex(p.record); if (raw.length === 110 && p.index < 99) { records[p.index] = raw; names[p.index] = p.name; } }
  const userAmps = new Array(10).fill(null);
  for (const m of d.models || []) if (m.kind === 'amp' && m.slot < 10) userAmps[m.slot] = m.name;
  st.backupFile = { name: file.name, records, names, userAmps };
  toast(`Backup loaded: ${records.filter(Boolean).length} presets`);
  update();
}

// ------------------------------------------------------------------------------------ step 5
function renderPedal() {
  const p = st.pedal;
  $('pedal-status').textContent = st.synced ? `Pedal: ${p.product || 'connected'} ${p.firmware || ''}` : 'Pedal: not connected';
  $('pedal-status').classList.toggle('ok', st.synced);
  $('backup').disabled = !st.synced;
  if (st.synced) {
    const amps = p.userAmps.map((n, i) => `${String(i + 1).padStart(2, '0')} ${n || '?'}`).join(' · ');
    $('pedal-info').innerHTML = `${esc(p.port)} · firmware ${esc(p.firmware || '?')} ${esc(p.modelId || '')} · ${p.presets.filter(Boolean).length}/99 presets read${p.current !== null ? ` · active ${pslot(p.current)}` : ''}<br>User amps: ${esc(amps)}`;
  }
}

function renderInstall() {
  const box = $('install-box');
  box.hidden = !(st.synced && st.rec);
  if (box.hidden) return;
  const cur = st.pedal.presets[st.targetSlot];
  const cap = currentCapture();
  const capRow = st.captures.find((x) => x.id === st.selected);
  const needsUpload = capRow && capRow.source !== 'pedal slot' && cap && (st.pedal.userAmps[cap.pedal_slot] || '').trim() !== cap.name.trim();
  const plan = [`Replace <strong>${pslot(st.targetSlot)}</strong> (now '${esc(cur ? cur.name : '?')}') with '${esc(st.rec.name)}'.`];
  if (cap && needsUpload) plan.push(`Upload capture '${esc(cap.name)}' into <strong>${aslot(cap.pedal_slot)}</strong> (now '${esc(st.pedal.userAmps[cap.pedal_slot] || '?')}').`);
  else if (cap) plan.push(`Use ${aslot(cap.pedal_slot)} '${esc(st.pedal.userAmps[cap.pedal_slot])}' already on the pedal (no upload).`);
  if (!st.fullBackupDone) plan.push('<span class="st-dropped">Download a full backup first (button above).</span>');
  if (needsUpload && !st.converted[capRow.id]) plan.push('<span class="st-dropped">Convert the capture first (step 4).</span>');
  if (!st.validation?.ok) plan.push('<span class="st-dropped">Validation in step 4 must pass.</span>');
  $('install-plan').innerHTML = `<ul class="small">${plan.map((x) => `<li>${x}</li>`).join('')}</ul>`;
  $('approve-amp-row').hidden = !needsUpload;
  if (needsUpload) $('approve-amp-text').textContent = `I approve overwriting ${aslot(cap.pedal_slot)} (currently '${st.pedal.userAmps[cap.pedal_slot] || '?'}')`;
  const ok = st.fullBackupDone && st.validation?.ok && cur && $('approve-name').value === cur.name
    && (!needsUpload || ($('approve-amp').checked && st.converted[capRow.id]));
  $('install').disabled = !ok;
}

async function connectPedal() {
  $('connect').disabled = true;
  try {
    if (st.pedal) await st.pedal.disconnect();
    st.pedal = new Pedal((m) => { $('sync-progress').textContent = m; });
    await st.pedal.connect();
    await st.pedal.sync((d, t) => { $('sync-progress').textContent = `reading ${d}/${t}…`; });
    st.synced = true;
    $('sync-progress').textContent = 'read complete (nothing was written)';
  } catch (e) { toast(e.message); $('sync-progress').textContent = e.message; st.synced = false; }
  $('connect').disabled = false; $('connect').textContent = 'Reconnect and re-read';
  renderPedal(); update();
}

async function fullBackup() {
  $('backup').disabled = true;
  try {
    const b = await st.pedal.backup({ onProgress: (i, n) => { $('sync-progress').textContent = `reading user amp ${i + 1}/${n}…`; } });
    download(`Soran full backup ${stamp()}.ospreset`, JSON.stringify(b, null, 1));
    st.fullBackupDone = true;
    $('sync-progress').textContent = `backup downloaded: ${b.presets.length} presets, ${b.models.length} user amp slots`;
  } catch (e) { toast(e.message); }
  $('backup').disabled = false; renderInstall();
}

async function install() {
  const cur = st.pedal.presets[st.targetSlot];
  const cap = currentCapture();
  const capRow = st.captures.find((x) => x.id === st.selected);
  $('install').disabled = true;
  $('install-result').innerHTML = '<p class="muted small">Writing… do not unplug the pedal.</p>';
  try {
    const conv = capRow && st.converted[capRow.id] ? { data: Float32Array.from(st.converted[capRow.id].data), factor: st.converted[capRow.id].factor } : null;
    const res = await st.pedal.install(st.conv.patch, st.targetSlot,
      { currentName: $('approve-name').value, ampSlotName: cap ? st.pedal.userAmps[cap.pedal_slot] : null },
      { capture: cap, converted: conv, onBackup: async (bk) => { download(`before-install-${pslot(st.targetSlot)}-${stamp()}.json`, JSON.stringify(bk, null, 1)); } });
    const good = res.preset_verified && (res.amp_verified !== false);
    $('install-result').innerHTML = `<div class="note ${good ? 'good' : 'bad'}">${res.steps.map(esc).join('<br>')}</div>`;
    libraryAdd({ installed: { slot: pslot(st.targetSlot), replaced: cur.name, at: new Date().toISOString(), verified: good } });
    await st.pedal.readUserAmpName(cap ? cap.pedal_slot : 0);
  } catch (e) { $('install-result').innerHTML = `<div class="note bad">${esc(e.message)}</div>`; }
  $('approve-name').value = ''; $('approve-amp').checked = false;
  renderPedal(); update();
}

// ------------------------------------------------------------------------------------ library
function libLoad() { try { return JSON.parse(localStorage.getItem(LIB) || '[]'); } catch { return []; } }
function libSave(l) { localStorage.setItem(LIB, JSON.stringify(l)); renderLibrary(); }
function libraryAdd(extra = {}) {
  if (!st.preset) return;
  const l = libLoad();
  const id = `${($('song').value || st.preset.name).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${snapshotIndex() ?? 'x'}`;
  const old = l.find((e) => e.id === id);
  const cap = currentCapture();
  const e = {
    id, song: $('song').value, artist: $('artist').value, preset_name: st.rec ? st.rec.name : $('pname').value,
    created: old?.created || new Date().toISOString(), updated: new Date().toISOString(),
    source_file: st.fileName, hlx: st.hlxText, snapshot: snapshotIndex(), volume: parseInt($('volume').value, 10) || 80,
    target_slot: st.targetSlot, capture: cap ? { name: cap.name, source: cap.source, slot: cap.pedal_slot, creator: cap.creator || null, license: cap.license || null } : null,
    amp: st.conv.amp, target_gain: st.target ? { value: st.target.value, class: st.target.class } : null,
    record_hex: st.rec ? hex(S.encodeRecord(st.rec)) : null,
    installs: [...(old?.installs || []), ...(extra.installed ? [extra.installed] : [])],
  };
  libSave([e, ...l.filter((x) => x.id !== id)]);
  if (!extra.installed) toast('Saved to the library (this browser)');
}
function renderLibrary() {
  const l = libLoad();
  $('library').innerHTML = l.length ? l.map((e) => `<div class="lib-item"><div><strong>${esc(e.song || e.preset_name)}</strong>${e.artist ? ` — ${esc(e.artist)}` : ''}
    <div class="muted small">${esc(e.source_file)} · ${e.capture ? `capture ${esc(e.capture.name)}` : 'stock amp'}${e.target_gain ? ` · target ${esc(e.target_gain.class)}` : ''} · ${pslot(e.target_slot)}${e.installs.length ? ` · installed ${esc(e.installs[e.installs.length - 1].at.slice(0, 10))}${e.installs[e.installs.length - 1].verified ? ' (verified)' : ''}` : ''}</div></div>
    <div><button class="secondary" data-open="${esc(e.id)}" type="button">Open</button> <button class="secondary" data-del="${esc(e.id)}" type="button">Remove</button></div></div>`).join('')
    : '<p class="muted small">Nothing saved yet.</p>';
  $('library').querySelectorAll('[data-open]').forEach((b) => b.onclick = () => openEntry(l.find((e) => e.id === b.dataset.open)));
  $('library').querySelectorAll('[data-del]').forEach((b) => b.onclick = () => { if (confirm('Remove this entry from the browser library?')) libSave(libLoad().filter((e) => e.id !== b.dataset.del)); });
}
async function openEntry(e) {
  $('song').value = e.song || ''; $('artist').value = e.artist || ''; $('volume').value = e.volume ?? 80;
  st.targetSlot = e.target_slot ?? 98;
  await loadHlx(new File([e.hlx], e.source_file || 'preset.hlx'));
  if (e.snapshot !== null && e.snapshot !== undefined) $('snapshot').value = String(e.snapshot);
  $('pname').value = e.preset_name || '';
  if (e.capture) toast(`This entry used capture '${e.capture.name}': add that .nam again (or connect the pedal) to select it.`);
  update(); window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ------------------------------------------------------------------------------------ init
async function init() {
  await loadData();
  try { if (await T3K.finishSignIn()) toast('Signed in to TONE3000'); } catch (e) { toast(e.message); }
  dropZone('drop-hlx', 'file-hlx', 'pick-hlx', (fs) => loadHlx(fs[0]));
  $('sample-hlx').onclick = async (e) => {
    e.stopPropagation();
    const r = await fetch(new URL('../samples/synthetic_worship.hlx', import.meta.url));
    await loadHlx(new File([await r.text()], 'synthetic_worship.hlx'));
  };
  dropZone('drop-nam', 'file-nam', 'pick-nam', async (fs) => { for (const f of fs) await addNamText(f.name, await f.text()); });
  dropZone('drop-backup', 'file-backup', 'pick-backup', async (fs) => loadBackupFile(fs[0], await fs[0].text()));
  for (const id of ['snapshot', 'volume', 'pname']) $(id).addEventListener('change', update);
  $('song').addEventListener('change', () => { if (!$('pname').dataset.touched) $('pname').value = S.asciiName($('song').value); update(); });
  $('pname').addEventListener('input', () => { $('pname').dataset.touched = '1'; });
  $('upload-slot').addEventListener('change', () => { st.uploadSlot = $('upload-slot').value === '' ? null : parseInt($('upload-slot').value, 10); update(); });
  $('target-slot').addEventListener('change', () => { st.targetSlot = parseInt($('target-slot').value, 10); $('approve-name').value = ''; update(); });
  $('dl-ospreset').onclick = () => download(`${safeName(st.rec.name)}.ospreset`, JSON.stringify(st.osp, null, 1));
  $('dl-report').onclick = () => download(`${safeName($('song').value || st.preset.name)} report.md`, reportMd(), 'text/markdown');
  $('save-lib').onclick = () => libraryAdd();
  $('connect').onclick = connectPedal;
  $('backup').onclick = fullBackup;
  $('approve-name').addEventListener('input', renderInstall);
  $('approve-amp').addEventListener('change', renderInstall);
  $('install').onclick = install;
  $('lib-export').onclick = () => download(`hlx2soran-library-${stamp()}.json`, JSON.stringify(libLoad(), null, 1));
  $('lib-import').addEventListener('change', async (e) => {
    try { const add = JSON.parse(await e.target.files[0].text()); const l = libLoad(); libSave([...add.filter((a) => !l.some((x) => x.id === a.id)), ...l]); toast(`Imported ${add.length} entries`); } catch (err) { toast(`Import failed: ${err.message}`); }
  });
  if (!Pedal.supported()) { $('connect').disabled = true; $('sync-progress').textContent = 'Web MIDI is not available in this browser (Chrome or Edge on desktop needed).'; }
  renderLibrary();
  window.hlx2soran = { st, D, S };   // for debugging in the console
}
init();
