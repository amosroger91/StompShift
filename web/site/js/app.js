// StompShift web UI (stompshift). All processing is local; nothing is uploaded.
// One flow: drop a preset -> pick the pedal preset to replace -> confirm. Every option stays reachable inline.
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
const LIB = 'hlx2soran.library';   // storage key kept from the old name so saved libraries survive

const st = {
  hlxText: null, fileName: null, preset: null, conv: null, target: null,
  captures: [], selected: 'stock', userPicked: false, uploadSlot: null, converted: {},
  base: null, backupFile: null, pedal: null, synced: false, fullBackupDone: false, fullBackupData: null, fullBackupFile: '',
  targetSlot: null, rec: null, osp: null, validation: null, busy: false,
};

function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 4000); }
function download(name, text, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const safeName = (s) => s.replace(/[^A-Za-z0-9 _.-]+/g, '_');

// ------------------------------------------------------------------------------------ NAM worker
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

// ------------------------------------------------------------------------------------ files: one drop zone for everything
async function routeFiles(files) {
  const items = await Promise.all(files.map(async (f) => ({ f, text: await f.text() })));
  const kind = ({ f, text }) => {
    if (/\.nam$/i.test(f.name)) return 'nam';
    if (/\.hlx$/i.test(f.name)) return 'hlx';
    try {
      const d = JSON.parse(text);
      if (d.format === 'open-stomp-presets') return 'backup';
      if (d.data && d.data.tone) return 'hlx';
      if (d.architecture && d.weights) return 'nam';
    } catch { /* fallthrough */ }
    return 'unknown';
  };
  const order = { backup: 0, hlx: 1, nam: 2, unknown: 3 };
  for (const it of items.map((x) => ({ ...x, k: kind(x) })).sort((a, b) => order[a.k] - order[b.k])) {
    if (it.k === 'hlx') await loadHlx(it.f, it.text);
    else if (it.k === 'nam') await addNamText(it.f.name, it.text);
    else if (it.k === 'backup') loadBackupFile(it.f, it.text);
    else toast(`${it.f.name}: not a .hlx preset, .nam capture or .ospreset backup`);
  }
}

function dropZone(zone, onFiles) {
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('over'); if (e.dataTransfer.files.length) onFiles([...e.dataTransfer.files]); });
}
function picker(buttonId, inputId, onFiles) {
  const inp = $(inputId);
  $(buttonId).addEventListener('click', (e) => { e.stopPropagation(); inp.click(); });
  inp.addEventListener('change', () => { if (inp.files.length) onFiles([...inp.files]); inp.value = ''; });
}

// ------------------------------------------------------------------------------------ preset
async function loadHlx(file, text) {
  text = text ?? await file.text();
  let p;
  try { p = parse(text, file.name); } catch (e) { toast(`Not a readable .hlx: ${e.message}`); return; }
  st.hlxText = text; st.fileName = file.name; st.preset = p;
  st.captures = st.captures.filter((c) => c.source !== 'TONE3000');
  st.userPicked = false;
  $('song').value = p.name.replace(/^[A-Z]{2,4}:/, '').trim();
  delete $('pname').dataset.touched;
  $('pname').value = S.asciiName($('song').value || p.name);
  const sel = $('snapshot');
  sel.innerHTML = p.snapshots.length
    ? p.snapshots.map((s) => `<option value="${s.index}">${s.index + 1}: ${esc(s.name)}</option>`).join('')
    : '<option value="">(as saved)</option>';
  $('snapshot-row').hidden = p.snapshots.length < 2;
  $('src-line').textContent = `${file.name} · ${p.device}${p.author ? ` · by ${p.author}` : ''}`;
  $('drop-title').textContent = `${p.name}`; $('drop').classList.add('loaded');
  $('chain-list').innerHTML = `<p class="small muted">${esc(p.name)}: ${esc(p.device)}, author ${esc(p.author || '?')}, tempo ${p.tempo ?? '?'} BPM</p><ol class="small">`
    + p.blocks.map((b) => `<li>${esc(b.name)} <span class="muted">[${esc(b.category)}]${b.enabled ? '' : ' off'}${b.path ? ' path B' : ''}</span>${b.cab ? ` + ${esc(b.cab.name)}` : ''}</li>`).join('') + '</ol>';
  update();
}

function snapshotIndex() { const v = $('snapshot').value; return v === '' ? null : parseInt(v, 10); }
const isFree = (n) => !n || n.trim().toUpperCase().startsWith('USER AMP');
function knownUserAmps() { return st.synced ? st.pedal.userAmps : (st.backupFile ? st.backupFile.userAmps : null); }
function selectedRow() { return st.captures.find((x) => x.id === st.selected) || null; }
function needsUploadRow(c) { return c && c.source !== 'pedal slot'; }

function currentCapture() {
  const c = selectedRow();
  if (!c) return null;
  const slot = c.pedal_slot ?? st.uploadSlot;
  if (slot === null || slot === undefined) return null;
  return { name: c.name.slice(0, 31), source: c.source, pedal_slot: slot, fileName: c.fileName, fileBytes: c.fileBytes, license: c.license, creator: c.creator, tone_id: c.tone_id, id: c.id };
}

function pedalCandidates() {
  if (!st.pedal || !st.synced) return [];
  return st.pedal.userAmps.map((n, i) => ({ n, i })).filter(({ n }) => n && n.trim() && !isFree(n))
    .map(({ n, i }) => ({ id: `pedal-${i}`, name: n, source: 'pedal slot', pedal_slot: i, baseScore: 5, extraReasons: ['already on the pedal: no upload'] }));
}

function translateWith(cap) {
  return translate(st.preset, { snapshot: snapshotIndex(), capture: cap, name: $('pname').value || $('song').value || st.preset.name, volume: Math.max(0, Math.min(100, parseInt($('volume').value, 10) || 80)) });
}

function defaultUploadSlot() {
  const c = selectedRow();
  if (!needsUploadRow(c) || st.uploadSlot !== null) return;
  const names = knownUserAmps();
  if (names) {
    const unused = (i) => !st.synced || !st.pedal.presetsUsingAmpSlot(i, st.targetSlot ?? -1).length;
    let i = names.findIndex((n, k) => isFree(n) && unused(k));
    if (i < 0) i = names.findIndex(isFree);
    st.uploadSlot = i >= 0 ? i : null;
  }
}

let ranked = [];
function update() {
  if (!st.preset) return;
  st.captures = [...pedalCandidates(), ...st.captures.filter((c) => c.source !== 'pedal slot')];
  if (st.selected !== 'stock' && !st.captures.some((c) => c.id === st.selected)) { st.selected = 'stock'; st.userPicked = false; }
  let base;
  try { base = translateWith(null); } catch (e) { toast(e.message); return; }
  const sname = (st.preset.snapshots.find((s) => s.index === snapshotIndex()) || {}).name || null;
  st.target = targetGain(base.preset, base.ampBlock, base.ampInfo, sname);
  ranked = base.ampInfo ? rank(st.captures, base.ampInfo, st.target) : [];
  if (!st.userPicked) {   // best usable capture that actually matches the amp, else the built-in amp
    const best = ranked.find((c) => !c.unsupported && !(c.source === 'TONE3000' && !c.fileText) && c.reasons.some((r) => r.startsWith('matches')));
    st.selected = best ? best.id : 'stock';
  }
  defaultUploadSlot();
  try { st.conv = translateWith(currentCapture()); } catch (e) { toast(e.message); return; }
  $('s-preset').hidden = false; $('s-slot').hidden = false; $('s-go').hidden = false;
  renderAmp(); renderCaptures(); renderReport(); renderSlots(); renderBuild(); renderGo();
}

// ------------------------------------------------------------------------------------ amp + captures
function gainTag(g) {
  if (!g || Number.isNaN(g.value)) return '<span class="tag">gain ?</span>';
  const cls = { clean: 'g-clean', 'edge of breakup': 'g-edge', crunch: 'g-crunch', 'high gain': 'g-high', saturated: 'g-sat' }[g.class] || '';
  return `<span class="tag ${cls}" title="${esc((g.reasons || []).join('; '))}">${esc(g.class)}${g.source === 'measured' || g.source === undefined ? '' : ' (guess)'}</span>`;
}

function renderAmp() {
  const a = st.conv.amp;
  if (!a) {
    $('amp-line').innerHTML = '<span class="muted">no guitar amp in this preset: the pedal amp is switched off</span>';
    $('gain-target').innerHTML = ''; return;
  }
  const row = selectedRow(); const cap = currentCapture();
  let using;
  if (!row) using = `built-in <strong>${esc(a.soran_stock)}</strong>${st.captures.length ? '' : ' <span class="muted small">(add a .nam capture of this amp for a closer sound)</span>'}`;
  else if (row.source === 'pedal slot') using = `capture <strong>${esc(row.name)}</strong> already on the pedal (${aslot(row.pedal_slot)})`;
  else using = `capture <strong>${esc(row.name)}</strong> ${cap ? `→ ${aslot(cap.pedal_slot)}` : '<span class="st-dropped">(choose a user amp slot)</span>'}`;
  const g = ranked.find((c) => c.id === st.selected)?.gain;
  $('amp-line').innerHTML = `${esc(a.helix_name)} → ${esc(a.real)} ${st.target ? gainTag({ ...st.target, source: 'measured' }) : ''} · using ${using} ${g ? gainTag(g) : ''}`;
  const t = st.target;
  $('gain-target').innerHTML = t ? `<div><strong>Preset gain:</strong> ${gainTag({ ...t, source: 'measured' })} <span class="muted small">${t.value.toFixed(2)}, estimated from the .hlx</span>
    <div class="gain-bar"><i style="left:calc(${(t.value * 100).toFixed(1)}% - 1px)"></i></div>
    <div class="gain-scale"><span>clean</span><span>edge</span><span>crunch</span><span>high gain</span><span>saturated</span></div>
    <ul class="small muted">${t.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    <p class="small muted">Built-in SORAN amp: ${esc(a.soran_stock)} (match confidence ${esc(a.confidence)}).</p></div>` : '';
}

function renderCaptures() {
  const info = st.conv.ampInfo;
  const stockSel = st.selected === 'stock';
  let html = `<div class="cap ${stockSel ? 'sel' : ''}" data-id="stock"><input type="radio" name="cap" ${stockSel ? 'checked' : ''} aria-label="Built-in amp">
    <div><strong>Built-in SORAN amp</strong> ${info ? `(${esc(info.soran_amp)})` : ''}<span class="tag">no upload</span></div><div></div>
    <div class="why">Helix Drive and tone knobs copied to the pedal's own amp model.</div></div>`;
  for (const c of ranked) {
    const sel = st.selected === c.id;
    const where = c.source === 'pedal slot' ? aslot(c.pedal_slot) : c.source === 'TONE3000' ? 'TONE3000' : 'your file';
    const action = c.source === 'TONE3000' && !c.fileText ? `<button class="link" data-t3k="${esc(c.tone_id)}" type="button">get files</button>` : '';
    html += `<div class="cap ${sel ? 'sel' : ''}" data-id="${esc(c.id)}"><input type="radio" name="cap" ${sel ? 'checked' : ''} ${c.source === 'TONE3000' && !c.fileText ? 'disabled' : ''} aria-label="${esc(c.name)}">
      <div><strong>${esc(c.name)}</strong> <span class="tag">${esc(where)}</span>${gainTag(c.gain)}${c.creator ? ` <span class="muted small">by ${esc(c.creator)}${c.license ? `, ${esc(c.license)}` : ''}</span>` : ''} ${action}</div>
      <div class="score">score ${c.score.toFixed(1)}</div>
      <div class="why">${esc(c.reasons.join(' · '))}${c.error ? ` · <span class="st-dropped">${esc(c.error)}</span>` : ''}</div></div>`;
  }
  $('captures').innerHTML = html;
  $('captures').querySelectorAll('.cap').forEach((el) => el.addEventListener('click', (e) => {
    if (e.target.dataset.t3k) { pickToneModels(e.target.dataset.t3k); return; }
    const c = st.captures.find((x) => x.id === el.dataset.id);
    if (c && c.source === 'TONE3000' && !c.fileText) return;
    if (c && c.unsupported) { toast(c.error); return; }
    st.selected = el.dataset.id; st.userPicked = true;
    update();
  }));
  renderUploadSlot(); renderT3K(info); renderConvertBox();
}

function renderUploadSlot() {
  const c = selectedRow();
  $('upload-slot-box').hidden = !needsUploadRow(c);
  if (!needsUploadRow(c)) return;
  const names = knownUserAmps();
  const opts = [];
  for (let i = 0; i < 10; i++) {
    const n = names ? names[i] : null;
    const users = st.synced ? st.pedal.presetsUsingAmpSlot(i, st.targetSlot ?? -1).length : 0;
    opts.push(`<option value="${i}" ${st.uploadSlot === i ? 'selected' : ''}>${aslot(i)}${n && !isFree(n) ? `: ${esc(n)} (will be replaced${users ? `; used by ${users} preset${users > 1 ? 's' : ''}` : ''})` : ' (empty)'}</option>`);
  }
  $('upload-slot').innerHTML = `<option value="">choose a slot…</option>${opts.join('')}`;
  $('upload-slot').value = st.uploadSlot === null ? '' : String(st.uploadSlot);
  $('upload-slot-note').textContent = names ? '' : 'Connect the pedal to see which slots are empty.';
}

function renderT3K(info) {
  if (!info) { $('t3k-box').innerHTML = ''; return; }
  const link = `<a href="${T3K.searchUrl(info.query)}" target="_blank" rel="noopener">Find “${esc(info.query)}” captures on TONE3000</a>`;
  if (!T3K.clientId()) {
    $('t3k-box').innerHTML = `${link} <span class="muted small">(download a .nam, respect its license, then add it here)</span>`;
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
  if (!st.preset) toast(`Capture ${c.name} added. Now drop the .hlx preset.`);
  update();
  try {
    const r = await nam('analyse', { text });
    c.measured = r.gain;
    if (!['WaveNet', 'SlimmableContainer'].includes(r.architecture)) { c.unsupported = true; c.error = `architecture ${r.architecture} cannot be converted for the pedal`; }
  } catch (e) { c.unsupported = true; c.error = e.message; }
  update();
}

// ------------------------------------------------------------------------------------ report
function renderReport() {
  const c = st.conv;
  const w = [...c.warnings.map((x) => `<div class="note warn">${esc(x)}</div>`), ...c.unverified_units.map((x) => `<div class="note warn">UNVERIFIED: ${esc(x)}</div>`)];
  $('warnings').innerHTML = w.join('');
  $('report-table').querySelector('tbody').innerHTML = c.report.map((r) => `<tr><td>${esc(r.helix)}</td><td class="st-${esc(r.status)}">${esc(r.status)}</td><td>${esc(r.target || '—')}</td><td><ul>${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></td></tr>`).join('');
  const FRIENDLY = { 'OD/FX': 'drive', AMP: null, CAB: 'cab', MOD: 'modulation', DELAY: 'delay', REVERB: 'reverb', EQ: 'EQ', GATE: 'gate' };
  const kept = c.report.filter((r) => r.status !== 'dropped' && r.target).map((r) => r.target.split(/[ :(]/)[0]);
  const uniq = [...new Set(kept)].map((k) => (k in FRIENDLY ? FRIENDLY[k] : k)).filter(Boolean);
  const dropped = c.report.filter((r) => r.status === 'dropped').length;
  const approx = c.report.filter((r) => r.status === 'approximate').length;
  $('fx-line').innerHTML = `${esc(uniq.join(', ') || 'none')}${approx ? ` · <span class="muted">${approx} ${approx === 1 ? 'block' : 'blocks'} approximated</span>` : ''}${dropped ? ` · <span class="st-dropped">${dropped} ${dropped === 1 ? 'block' : 'blocks'} left out (see Details)</span>` : ''}`;
}

// ------------------------------------------------------------------------------------ where: pedal slots
function slotNames() {
  if (st.synced) return st.pedal.presets.map((p) => p?.name ?? null);
  if (st.backupFile) return Array.from({ length: 99 }, (_, i) => st.backupFile.names[i] ?? null);
  return null;
}

function renderSlots() {
  const names = slotNames();
  $('slot-empty').hidden = !!names;
  $('slot-filter').hidden = !names;
  if (!names) { $('slots').innerHTML = ''; return; }
  const f = $('slot-filter').value.trim().toLowerCase();
  const html = [];
  for (let i = 0; i < 99; i++) {
    const n = names[i] ?? '?';
    if (f && !`${pslot(i)} ${n}`.toLowerCase().includes(f)) continue;
    html.push(`<button type="button" class="slot ${st.targetSlot === i ? 'sel' : ''}" data-slot="${i}"${st.pedal?.current === i && st.synced ? ' title="active on the pedal now"' : ''}><b>${pslot(i)}</b> ${esc(n)}</button>`);
  }
  $('slots').innerHTML = html.join('') || '<p class="muted small">No preset matches.</p>';
  $('slots').querySelectorAll('[data-slot]').forEach((b) => b.onclick = () => { st.targetSlot = parseInt(b.dataset.slot, 10); update(); $('s-go').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); });
}

// ------------------------------------------------------------------------------------ build
function baseFor(slot) {
  if (slot === null) return null;
  if (st.synced && st.pedal.presets[slot]) return { raw: S.encodeRecord(st.pedal.presets[slot]), src: `pedal ${pslot(slot)} '${st.pedal.presets[slot].name}'` };
  if (st.backupFile && st.backupFile.records[slot]) return { raw: st.backupFile.records[slot], src: `backup ${st.backupFile.name} ${pslot(slot)}` };
  return null;
}

function renderBuild() {
  st.rec = null; st.osp = null; st.validation = null;
  $('validation').innerHTML = ''; $('record-desc').textContent = '';
  const base = baseFor(st.targetSlot);
  if (!base) return;
  const cap = currentCapture();
  const row = selectedRow();
  if (row && !cap) return;
  try { st.rec = S.buildRecord(st.conv.patch, base.raw, st.targetSlot); } catch (e) { $('validation').innerHTML = `<div class="note bad">${esc(e.message)}</div>`; return; }
  const conv = needsUploadRow(row) ? st.converted[row.id] : null;
  st.osp = makeOspreset(st.rec, cap, conv, { snapshot: snapshotIndex(), target_slot: st.targetSlot, base: base.src, nam_measure: conv?.measure || null });
  st.validation = checkOspreset(st.osp, { userAmps: knownUserAmps(), targetSlot: st.targetSlot });
  const v = st.validation;
  $('validation').innerHTML = `<h3>Checks ${v.ok ? '<span class="tag g-edge">all passed</span>' : '<span class="tag g-high">problems</span>'}</h3>
    <ul class="checks">${v.checks.map((c) => `<li class="${c.ok ? '' : 'fail'}">${esc(c.check)}${c.detail ? ` <span class="muted">(${esc(c.detail)})</span>` : ''}</li>`).join('')}</ul>
    <p class="muted small">Built on ${esc(base.src)}. Modules the Helix preset does not use are switched off; their settings are kept.</p>`;
  $('record-desc').textContent = (v.describe || []).join('\n');
}

function renderConvertBox() {
  const row = selectedRow();
  if (!needsUploadRow(row)) { $('convert-box').innerHTML = ''; return; }
  const conv = st.converted[row.id];
  if (conv) {
    $('convert-box').innerHTML = `<div class="note good">Converted for the pedal (${conv.measure === 'optimised' ? 'best' : 'fast'}, ${conv.seconds.toFixed(0)} s, fit ${conv.objective.toFixed(3)}; lower is closer).</div>`;
    return;
  }
  $('convert-box').innerHTML = `<p class="muted small">The capture is converted for the pedal when you install.
    <button class="link" id="convert-now" type="button">Convert now</button> (so the downloaded preset file carries it too).</p>`;
  $('convert-now').onclick = () => convertSelected().then(update).catch((e) => toast(e.message));
}

async function convertSelected() {
  const row = selectedRow();
  if (!needsUploadRow(row) || st.converted[row.id]) return;
  const measure = $('quality').value;
  const prog = $('go-prog'); prog.hidden = false; prog.value = 0;
  const t0 = Date.now();
  try {
    st.converted[row.id] = await nam('convert', { text: row.fileText, measure }, (d, t) => {
      prog.value = d / t;
      const el = (Date.now() - t0) / 1000; const eta = d ? el / d * (t - d) : 0;
      $('go-msg').textContent = `Converting the capture for the pedal… ${d ? `about ${Math.max(1, Math.ceil(eta / 60))} min left` : ''}`;
    });
  } finally { prog.hidden = true; $('go-msg').textContent = ''; }
}

// ------------------------------------------------------------------------------------ go
function sharedText(p) {
  const names = p.shared.map((i) => `${pslot(i)} “${st.pedal.presets[i]?.name ?? '?'}”`);
  return `${aslot(p.cap.pedal_slot)} is also used by ${names.slice(0, 6).join(', ')}${names.length > 6 ? ` and ${names.length - 6} more` : ''}. Replacing it changes how ${names.length === 1 ? 'that preset sounds' : 'those presets sound'}. Pick an empty slot under Amp → Change to avoid this.`;
}

function plan() {
  const cur = st.synced ? st.pedal.presets[st.targetSlot] : null;
  const row = selectedRow(); const cap = currentCapture();
  const onPedal = cap && st.synced ? (st.pedal.userAmps[cap.pedal_slot] || '') : '';
  const upload = needsUploadRow(row) && cap && onPedal.trim() !== cap.name.trim();
  const shared = upload && st.synced ? st.pedal.presetsUsingAmpSlot(cap.pedal_slot, st.targetSlot) : [];
  return { cur, row, cap, upload, ampOld: onPedal, shared };
}

function renderGo() {
  const go = $('go'); const hint = [];
  let ready = false;
  if (st.targetSlot === null) go.textContent = slotNames() ? 'Choose a preset to replace above' : 'Connect the pedal to choose where it goes';
  else {
    const name = slotNames()?.[st.targetSlot] ?? '?';
    go.textContent = `Replace ${pslot(st.targetSlot)} “${name}” with “${st.rec ? st.rec.name : $('pname').value}”`;
    const row = selectedRow();
    if (row && !currentCapture()) hint.push('All 10 user amp slots are in use: choose which one the capture replaces (Amp → Change).');
    if (!st.synced) hint.push('Connect the pedal to install, or download the preset file below.');
    if (st.validation && !st.validation.ok) hint.push('Some checks failed: see Effects → Details.');
    ready = st.synced && st.rec && st.validation?.ok && (!row || currentCapture());
    const p = plan();
    if (ready && p.upload) hint.push(`The capture also goes into ${aslot(p.cap.pedal_slot)}${isFree(p.ampOld) ? ' (empty)' : `, replacing “${p.ampOld}”`}.`);
    if (ready && p.shared.length) hint.push(`⚠ ${sharedText(p)}`);
    if (ready && !st.fullBackupDone) hint.push('A full backup of the pedal is read first (you can download it afterwards).');
  }
  go.disabled = !ready || st.busy;
  $('go-hint').innerHTML = hint.map(esc).join('<br>');
  $('dl-ospreset').disabled = !st.osp;
}

// Reads a full backup of the pedal. It is downloaded only when asked for: the "Back up the whole pedal" button
// (save = true) or the download buttons shown after an install. The install itself only keeps it in memory.
async function fullBackup(msgEl = $('sync-progress'), { save = true } = {}) {
  const b = await st.pedal.backup({ onProgress: (i, n) => { msgEl.textContent = `Backing up the pedal: user amp ${i + 1}/${n}…`; } });
  st.fullBackupData = b; st.fullBackupFile = `Soran full backup ${stamp()}.ospreset`;
  st.fullBackupDone = true;
  if (save) download(st.fullBackupFile, JSON.stringify(b, null, 1));
  msgEl.textContent = `Backup ${save ? 'downloaded' : 'read'} (${b.presets.length} presets, ${b.models.length} user amp slots).`;
}
// download buttons for the backups an install made (nothing is saved unless the user clicks)
function backupButtons(slotBk, slotFile) {
  const out = [];
  if (st.fullBackupData) out.push('<button type="button" class="secondary small" data-dl="full">Download full backup (.ospreset)</button>');
  if (slotBk) out.push(`<button type="button" class="secondary small" data-dl="slot">Download the replaced preset (.json)</button>`);
  if (!out.length) return '';
  setTimeout(() => {
    const box = $('install-result');
    box.querySelectorAll('[data-dl]').forEach((b) => {
      b.onclick = () => (b.dataset.dl === 'full' ? download(st.fullBackupFile, JSON.stringify(st.fullBackupData, null, 1)) : download(slotFile, JSON.stringify(slotBk, null, 1)));
    });
  }, 0);
  return `<p class="small row gap wrap-row">${out.join(' ')}</p><p class="small muted">Optional: keep these to undo the change later with Open Stomp Manager.</p>`;
}

async function go() {
  const p = plan();
  if (!p.cur) { toast('That preset could not be read from the pedal'); return; }
  const lines = [`Replace ${pslot(st.targetSlot)} “${p.cur.name}” on the pedal with “${st.rec.name}”?`];
  if (p.upload) lines.push(`The amp capture “${p.cap.name}” goes into ${aslot(p.cap.pedal_slot)}${isFree(p.ampOld) ? ' (empty).' : `, replacing “${p.ampOld}”.`}`);
  if (p.shared.length) lines.push(`WARNING: ${sharedText(p)}`);
  if (!st.fullBackupDone) lines.push('A full backup of the pedal is read first. Nothing is downloaded unless you choose to afterwards.');
  lines.push('Everything written is read back and checked.');
  if (!confirm(lines.join('\n\n'))) return;
  st.busy = true; renderGo();
  const msg = $('go-msg'); $('install-result').innerHTML = '';
  let slotBk = null; const slotFile = `before-install-${pslot(st.targetSlot)}-${stamp()}.json`;
  try {
    if (!st.fullBackupDone) await fullBackup(msg, { save: false });
    if (p.upload) { await convertSelected(); update(); }
    if (!st.validation?.ok) throw new Error('checks failed after conversion: nothing written (see Effects → Details)');
    msg.textContent = 'Writing… don’t unplug the pedal.';
    const row = selectedRow(); const cap = currentCapture();
    const conv = row && st.converted[row.id] ? { data: Float32Array.from(st.converted[row.id].data), factor: st.converted[row.id].factor } : null;
    const res = await st.pedal.install(st.conv.patch, st.targetSlot,
      { currentName: p.cur.name, ampSlotName: cap ? st.pedal.userAmps[cap.pedal_slot] : null, sharedAmpUsers: p.shared },
      { capture: cap, converted: conv, onBackup: async (bk) => { slotBk = bk; } });
    const good = res.preset_verified && (res.amp_verified !== false);
    msg.textContent = '';
    $('install-result').innerHTML = `<div class="note ${good ? 'good' : 'bad'}"><strong>${good ? `Done. ${pslot(st.targetSlot)} is now “${esc(st.rec.name)}”, checked by reading it back.` : 'The read-back did not match. Restore the backup with Open Stomp Manager.'}</strong>
      <details><summary>Steps</summary>${res.steps.map(esc).join('<br>')}</details>${backupButtons(slotBk, slotFile)}</div>`;
    libraryAdd({ installed: { slot: pslot(st.targetSlot), replaced: p.cur.name, at: new Date().toISOString(), verified: good } });
    await st.pedal.readUserAmpName(cap ? cap.pedal_slot : 0);
  } catch (e) {
    msg.textContent = '';
    const rb = e.result && e.result.rollback;
    $('install-result').innerHTML = `<div class="note ${rb && rb.ok ? 'warn' : 'bad'}"><strong>${esc(e.message)}</strong>${e.result ? `<details><summary>Steps</summary>${e.result.steps.map(esc).join('<br>')}</details>` : ''}${backupButtons(slotBk, slotFile)}</div>`;
  }
  st.busy = false; renderPedal(); update();
}

// ------------------------------------------------------------------------------------ report file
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
  L.push('', '_Generated by StompShift (stompshift web). Approximate values were translated to the closest SORAN control; listen and adjust._');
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
  toast(`Backup loaded: ${records.filter(Boolean).length} presets. You can download converted presets without the pedal.`);
  update();
}

// ------------------------------------------------------------------------------------ pedal
function renderPedal() {
  const p = st.pedal;
  $('pedal-status').textContent = st.synced ? `Pedal connected${p.firmware ? ` · ${p.firmware}` : ''}` : 'Pedal: not connected';
  $('pedal-status').classList.toggle('ok', st.synced);
  $('pedal-status').title = st.synced ? `${p.port} · ${p.modelId || ''} · ${p.presets.filter(Boolean).length}/99 presets · user amps: ${p.userAmps.map((n, i) => `${i + 1} ${n || '?'}`).join(', ')}` : '';
  $('backup').disabled = !st.synced;
  $('connect').textContent = st.synced ? 'Re-read pedal' : 'Connect pedal';
}

async function connectPedal() {
  $('connect').disabled = $('connect2').disabled = true;
  try {
    if (st.pedal) await st.pedal.disconnect();
    st.pedal = new Pedal((m) => { $('sync-progress').textContent = m; });
    await st.pedal.connect();
    await st.pedal.sync((d, t) => { $('sync-progress').textContent = `Reading the pedal ${d}/${t}…`; });
    st.synced = true;
    $('sync-progress').textContent = 'Pedal read (nothing was written).';
  } catch (e) { toast(e.message); $('sync-progress').textContent = e.message; st.synced = false; }
  $('connect').disabled = $('connect2').disabled = false;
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
  if (!extra.installed) toast('Saved to your library (this browser)');
}
function renderLibrary() {
  const l = libLoad();
  $('library').innerHTML = l.length ? l.map((e) => `<div class="lib-item"><div><strong>${esc(e.song || e.preset_name)}</strong>${e.artist ? ` — ${esc(e.artist)}` : ''}
    <div class="muted small">${esc(e.source_file)} · ${e.capture ? `capture ${esc(e.capture.name)}` : 'built-in amp'}${e.target_gain ? ` · ${esc(e.target_gain.class)}` : ''}${e.target_slot !== null && e.target_slot !== undefined ? ` · ${pslot(e.target_slot)}` : ''}${e.installs.length ? ` · installed ${esc(e.installs[e.installs.length - 1].at.slice(0, 10))}${e.installs[e.installs.length - 1].verified ? ' (verified)' : ''}` : ''}</div></div>
    <div><button class="secondary" data-open="${esc(e.id)}" type="button">Open</button> <button class="secondary" data-del="${esc(e.id)}" type="button">Remove</button></div></div>`).join('')
    : '<p class="muted small">Nothing saved yet. Installed presets are saved here automatically.</p>';
  $('library').querySelectorAll('[data-open]').forEach((b) => b.onclick = () => openEntry(l.find((e) => e.id === b.dataset.open)));
  $('library').querySelectorAll('[data-del]').forEach((b) => b.onclick = () => { if (confirm('Remove this entry from the browser library?')) libSave(libLoad().filter((e) => e.id !== b.dataset.del)); });
}
async function openEntry(e) {
  st.targetSlot = e.target_slot ?? null;
  await loadHlx(new File([e.hlx], e.source_file || 'preset.hlx'), e.hlx);
  $('song').value = e.song || ''; $('artist').value = e.artist || ''; $('volume').value = e.volume ?? 80;
  if (e.snapshot !== null && e.snapshot !== undefined) $('snapshot').value = String(e.snapshot);
  $('pname').value = e.preset_name || ''; $('pname').dataset.touched = '1';
  if (e.capture) toast(`This entry used capture '${e.capture.name}': add that .nam again (or connect the pedal) to use it.`);
  update(); window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ------------------------------------------------------------------------------------ init
async function init() {
  await loadData();
  try { if (await T3K.finishSignIn()) toast('Signed in to TONE3000'); } catch (e) { toast(e.message); }
  const drop = $('drop');
  dropZone(drop, routeFiles);
  dropZone(document.body, routeFiles);   // dropping anywhere on the page works too
  picker('pick', 'file', routeFiles);
  drop.addEventListener('click', (e) => { if (e.target === drop || e.target.id === 'drop-title') $('file').click(); });
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } });
  picker('pick-nam', 'file-nam', routeFiles);
  $('sample-hlx').onclick = async (e) => {
    e.stopPropagation();
    const r = await fetch(new URL('../samples/synthetic_worship.hlx', import.meta.url));
    const text = await r.text();
    await loadHlx(new File([text], 'synthetic_worship.hlx'), text);
  };
  for (const id of ['snapshot', 'volume', 'pname', 'quality']) $(id).addEventListener('change', update);
  $('song').addEventListener('change', () => { if (!$('pname').dataset.touched) $('pname').value = S.asciiName($('song').value); update(); });
  $('pname').addEventListener('input', () => { $('pname').dataset.touched = '1'; });
  $('upload-slot').addEventListener('change', () => { st.uploadSlot = $('upload-slot').value === '' ? null : parseInt($('upload-slot').value, 10); update(); });
  $('slot-filter').addEventListener('input', renderSlots);
  document.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', () => { const d = $(b.dataset.toggle); d.open = !d.open; if (d.open) d.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }));
  $('dl-ospreset').onclick = () => download(`${safeName(st.rec.name)}.ospreset`, JSON.stringify(st.osp, null, 1));
  $('dl-report').onclick = () => download(`${safeName($('song').value || st.preset.name)} report.md`, reportMd(), 'text/markdown');
  $('save-lib').onclick = () => libraryAdd();
  $('connect').onclick = connectPedal; $('connect2').onclick = connectPedal;
  $('backup').onclick = async () => { $('backup').disabled = true; try { await fullBackup(); } catch (e) { toast(e.message); } $('backup').disabled = !st.synced; renderGo(); };
  $('go').onclick = go;
  $('lib-export').onclick = () => download(`stompshift-library-${stamp()}.json`, JSON.stringify(libLoad(), null, 1));
  $('lib-import').addEventListener('change', async (e) => {
    try { const add = JSON.parse(await e.target.files[0].text()); const l = libLoad(); libSave([...add.filter((a) => !l.some((x) => x.id === a.id)), ...l]); toast(`Imported ${add.length} entries`); } catch (err) { toast(`Import failed: ${err.message}`); }
  });
  if (!Pedal.supported()) {
    $('connect').disabled = $('connect2').disabled = true;
    $('connect').title = 'Needs Chrome or Edge on a computer';
    $('slot-empty').querySelector('p').innerHTML = 'Installing on the pedal needs <strong>Chrome or Edge on a computer</strong> (this browser has no Web MIDI). You can still drop a backup <code>.ospreset</code> above and download the converted preset.';
  }
  renderLibrary();
  // Quietly fetch and compile the NAM wasm in the worker now, so it's ready before the first capture needs it.
  const warm = () => nam('warm', {}).catch(() => {});   // a failure here resurfaces (with a message) on first real use
  if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 2000 }); else setTimeout(warm, 500);
  window.stompshift = { st, D, S };   // for debugging in the console
}
init();
