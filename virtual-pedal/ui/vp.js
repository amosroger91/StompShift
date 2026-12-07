// Virtual pedal page: the simulator (pedal-sim.js) behind a clickable pedal with a screen. In the desktop app
// (virtual-pedal/app) its USB cable is a Windows MIDI Services virtual device that StompShift sees as a MIDI port.
import { loadData } from '../../web/site/js/data.js';
import * as S from '../../web/site/js/soran.js';
import * as usb from './bridge.js';
import { PedalSim, factoryState, stateFromBackup, ampLabel } from './pedal-sim.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pslot = (i) => `P${String(i + 1).padStart(2, '0')}`;
const KEY = 'stompshift.virtualPedal';
// screen chips: text and colour as the real unit shows them (colours sampled from a photo of it)
const SHORT = { GATE: 'GATE', 'OD/FX': 'OD/FX', AMP: 'AMP', CAB: 'CAB', EQ: 'EQ', MOD: 'MOD', DELAY: 'DEL', REVERB: 'REV', LOOP: 'LOOP', DRUM: 'DRUM' };
const CHIP = { GATE: '#b2ac18', 'OD/FX': '#e4c022', AMP: '#d74b16', CAB: '#db8217', EQ: '#c08ae4', MOD: '#55be12', DELAY: '#108ecd', REVERB: '#343cd0', LOOP: '#d674a0', DRUM: '#a57e4c' };
// module-button icons (yellow when the module is on), drawn to match the unit's key caps
const G = (d) => `<svg viewBox="0 0 36 36" aria-hidden="true">${d}</svg>`;
const ICON = {
  GATE: G('<rect x="5" y="7" width="26" height="22" rx="1" fill="none" stroke="currentColor" stroke-width="2"/><rect x="5" y="7" width="6" height="22" fill="currentColor"/><path d="M13 8v20M15.5 8v20M18 8v20M20.5 8v20M23 8v20M25.5 8v20M28 8v20M11 18h20" stroke="currentColor" stroke-width="1.1"/><path d="M20 11l1.6 4.6 4.4-1.4-2.8 3.8 2.8 3.8-4.4-1.4L20 25l-1.6-4.6-4.4 1.4 2.8-3.8-2.8-3.8 4.4 1.4z" fill="currentColor"/>'),
  'OD/FX': G('<g fill="currentColor"><circle cx="7" cy="9" r="2"/><circle cx="12" cy="9" r="2"/><circle cx="17" cy="9" r="2"/><circle cx="7" cy="27" r="2"/><circle cx="12" cy="27" r="2"/><circle cx="17" cy="27" r="2"/></g><path d="M5 18h5l2-4 2 8 2-6 1 2h2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M22 6v10M25 6v10M28 6v10M31 6v10M22 20v10M25 20v10M28 20v10M31 20v10" stroke="currentColor" stroke-width="2"/><path d="M21 18h11" stroke="currentColor" stroke-width="2"/>'),
  AMP: G('<g fill="currentColor"><path d="M5 9a3.5 3.5 0 0 1 7 0v13l-3.5 6-3.5-6z"/><path d="M14.5 9a3.5 3.5 0 0 1 7 0v13l-3.5 6-3.5-6z"/><path d="M24 9a3.5 3.5 0 0 1 7 0v13l-3.5 6-3.5-6z"/></g><path d="M18 10v9" stroke="#000" stroke-width="1.6" stroke-linecap="round"/><g fill="#000"><circle cx="8.5" cy="26" r="1"/><circle cx="18" cy="26" r="1"/><circle cx="27.5" cy="26" r="1"/></g>'),
  CAB: G('<path d="M18 13l9 4v12l-9 4-9-4V17z" fill="currentColor"/><path d="M18 17v16M9 17l9 4 9-4" fill="none" stroke="#000" stroke-width="1.4"/><rect x="11.5" y="21" width="4" height="7" fill="#000" transform="skewY(24) translate(0 -5.5)"/><path d="M6 10q4-4 8-3M30 10q-4-4-8-3M8 13q3-3 6-2.4M28 13q-3-3-6-2.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>'),
  EQ: G('<rect x="6" y="6" width="24" height="24" rx="2" fill="currentColor"/><path d="M11 8v20M16 8v20M21 8v20M26 8v20" stroke="#000" stroke-width="1.3"/><g fill="#000"><rect x="9" y="12" width="4" height="2.4" rx=".6"/><rect x="14" y="19" width="4" height="2.4" rx=".6"/><rect x="19" y="15" width="4" height="2.4" rx=".6"/><rect x="24" y="22" width="4" height="2.4" rx=".6"/></g>'),
  MOD: G('<rect x="6" y="6" width="24" height="24" fill="currentColor"/><circle cx="18" cy="18" r="9.5" fill="#000"/><path d="M8.5 18h4l1.5-3 2 7 2-9 2 8 1.5-3h6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>'),
  DELAY: G('<path d="M7 9l22-4v24L7 31z" fill="currentColor"/><path d="M7 14l22-6M7 31l22-7" stroke="#000" stroke-width="1.4"/><path d="M8 19.5h20" stroke="#000" stroke-width="1.4"/><circle cx="18" cy="19.5" r="2" fill="#000"/><circle cx="12" cy="19.5" r="1.2" fill="#000"/><circle cx="24" cy="19.5" r="1.2" fill="#000"/>'),
  REVERB: G('<path d="M12 6h12l6 6v12l-6 6H12l-6-6V12z" fill="currentColor"/><path d="M7 15l5 5 3-8 3 6 3-6 3 8 5-5M12 6v6h12V6M12 30v-5h12v5M6 24h4M26 24h4" fill="none" stroke="#000" stroke-width="1.3" stroke-linejoin="round"/>'),
};

let sim; let memSource = 'synthetic factory presets';
const written = new Set();
let hostSeen = false;
let usbState = usb.native ? 'checking' : 'browser';
let master = 80; let expVal = 0;
const BUTTONS = [['GATE', 'GATE'], ['OD/FX', 'OD/FX'], ['AMP', 'AMP'], ['CAB', 'CAB'], ['EQ', 'EQ'], ['MOD', 'MOD'], ['DELAY', 'DEL'], ['REVERB', 'REV']];

function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3500); }
function download(name, text) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ------------------------------------------------------------------------------------ persistence
let saveT = null;
function save() { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify({ src: memSource, backup: sim.toBackup(), current: sim.st.current })); } catch { /* quota */ } }, 300); }
function boot(state, src) {
  const faults = sim ? sim.faults : null;
  sim = new PedalSim(state);
  if (faults) Object.assign(sim.faults, faults);
  memSource = src; written.clear();
  sim.on(onSimEvent);
  renderAll();
}
function loadSaved() {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (j && j.backup) { const st = stateFromBackup(j.backup); st.current = j.current ?? 0; return [st, j.src || 'saved memory']; }
  } catch { /* ignore */ }
  return [factoryState(), 'synthetic factory presets'];
}

// ------------------------------------------------------------------------------------ screen
let overlayT = null;
function overlay(text, progress = null, ms = 0) {
  $('lcd-overlay').hidden = false; $('lcd-ov-text').innerHTML = text;
  $('lcd-ov-bar').parentElement.hidden = progress === null;
  if (progress !== null) $('lcd-ov-bar').style.width = `${Math.round(progress * 100)}%`;
  clearTimeout(overlayT);
  if (ms) overlayT = setTimeout(() => { $('lcd-overlay').hidden = true; }, ms);
}
function flash() { const l = $('lcd'); l.classList.remove('flash'); void l.offsetWidth; l.classList.add('flash'); }

const portUp = () => usbState === 'ready' && $('cable').checked;
function renderScreen() {
  const raw = sim.edit; const p = S.decodeRecord(raw);
  $('lcd-num').textContent = pslot(sim.st.current);
  $('lcd-num').classList.toggle('edited', sim.isEdited());
  $('lcd-name').textContent = p.name || '(no name)';
  const amp = p.modules[1];
  const cab = p.modules[2];
  $('lcd-amp').textContent = `${amp.on ? '' : '(off) '}${ampLabel(sim, raw)} · CAB ${cab.on ? S.modelName('CAB', cab.model) : 'off'}`;
  const fx = ['OD/FX', 'MOD', 'DELAY', 'REVERB'].filter((l) => p.modules[S.mod(l).index].on).map((l) => S.modelName(l, p.modules[S.mod(l).index].model));
  $('lcd-fx').textContent = fx.length ? fx.join(' · ') : 'no effects on';
  // two rows of five chips along the signal wire, in chain order; LOOP and DRUM (not in the preset record) close the row
  const chips = p.chain.map((i) => { const m = S.modByIndex(i); return { label: m.label, on: p.modules[i].on, tip: `${m.label}: ${S.modelName(m.label, p.modules[i].model)}` }; });
  chips.push({ label: 'LOOP', on: false, tip: 'LOOP: not simulated' }, { label: 'DRUM', on: false, tip: 'DRUM: not simulated' });
  $('lcd-chain').innerHTML = chips.map((c, k) => `<span class="${c.on ? '' : 'off'}" style="--chip:${CHIP[c.label]};left:${50 + (k % 5) * 42}px;top:${k < 5 ? 160 : 190}px" title="${esc(c.tip)} (${c.on ? 'on' : 'off'})">${SHORT[c.label]}</span>`).join('');
  $('lcd-vol').textContent = `VOL: ${p.volume}`;
  $('lcd-usb').title = portUp() ? (hostSeen ? 'Power on · USB: a host is talking to the pedal' : 'Power on · USB port open') : 'Power on · no USB connection';
  for (const b of $('mods').children) {
    const m = S.mod(b.dataset.label); const st = p.modules[m.index];
    b.classList.toggle('on', st.on);
    b.title = `${m.label}: ${S.modelName(m.label, st.model)} (${st.on ? 'on' : 'off'})`;
  }
  $('knob-edit').firstElementChild.style.setProperty('--a', `${-135 + (sim.st.current / 98) * 270}deg`);
  $('knob-master').firstElementChild.style.setProperty('--a', `${-135 + (master / 100) * 270}deg`);
}

function renderPresets() {
  const f = $('preset-filter').value.trim().toLowerCase();
  const rows = [];
  sim.st.presets.forEach((r, i) => {
    const name = S.asciiField(r.slice(94, 110));
    if (f && !`${pslot(i)} ${name}`.toLowerCase().includes(f)) return;
    rows.push(`<div class="it${i === sim.st.current ? ' cur' : ''}${written.has(i) ? ' new' : ''}" data-i="${i}"><b>${pslot(i)}</b>${esc(name)}<span class="r">${esc(ampLabel(sim, r).replace(/^USER (\d+) .*/, 'USER $1'))}</span></div>`);
  });
  $('preset-list').innerHTML = rows.join('') || '<p class="muted small" style="padding:8px">No match.</p>';
  $('preset-list').querySelectorAll('[data-i]').forEach((el) => { el.onclick = () => { sendToHost(sim.select(parseInt(el.dataset.i, 10))); }; });
  $('preset-count').textContent = written.size ? `${written.size} written by StompShift this session` : '';
}

function renderAmps() {
  $('amp-list').innerHTML = sim.st.userAmps.map((a, i) => {
    const users = sim.st.presets.filter((r) => (r[13] & 0x3f) === S.USER_BASE + i).length;
    return `<div class="it"><b>${String(i + 1).padStart(2, '0')}</b>${esc(a.name)}<span class="r">${a.data ? 'model data' : 'empty'}${users ? ` · used by ${users}` : ''}</span></div>`;
  }).join('');
}

function renderAll() {
  renderScreen(); renderPresets(); renderAmps();
  $('mem-src').textContent = `Holding: ${memSource}.`;
  document.querySelectorAll('[data-fault]').forEach((c) => { const v = sim.faults[c.dataset.fault]; c.checked = typeof v === 'number' ? v > 0 : !!v; });
}

// ------------------------------------------------------------------------------------ events from the simulator
function onSimEvent(type, d) {
  if (type === 'select') { renderScreen(); renderPresets(); save(); }
  else if (type === 'edit') renderScreen();
  else if (type === 'upload') overlay(`RECEIVING NAM<br>USER ${String(d.slot + 1).padStart(2, '0')} ${esc(d.name)}`, d.progress);
  else if (type === 'stored') {
    if (d.amp !== undefined) { overlay(`NAM STORED ✓<br>USER ${String(d.amp + 1).padStart(2, '0')}`, 1, 1300); renderAmps(); }
    if (d.index !== undefined) {
      if (d.local) { overlay(`SAVED ✓<br>${pslot(d.index)}`, null, 1200); }
      else if (!d.rename) { written.add(d.index); overlay(`SAVED ✓<br>${pslot(d.index)} ${esc(S.asciiField(sim.st.presets[d.index].slice(94, 110)))}`, null, 1600); flash(); }
      renderPresets(); renderScreen(); renderAmps();
    }
    save();
  } else if (type === 'fault') { log(`!! fault: ${d.what}`); renderAll(); }
}

// ------------------------------------------------------------------------------------ USB cable
let dataT = null;
function blink() { $('led-data').classList.add('on'); clearTimeout(dataT); dataT = setTimeout(() => $('led-data').classList.remove('on'), 120); }

// Replies go out at once: timers are throttled to 1 s in background tabs, which would make the pedal miss
// StompShift's 1 s request timeout whenever this page is not the visible tab.
function sendToHost(msgs) {
  if (!portUp()) return;
  for (const m of msgs) { usb.sendMidi(m); logMsg('←', m); }
  if (msgs.length) blink();
}

function setStatus(state, text) {
  usbState = state;
  const el = $('usb-status');
  el.textContent = text;
  el.className = `vp-status ${state === 'ready' ? 'ok' : state === 'checking' || state === 'restarting' ? '' : 'bad'}`;
  $('usb-setup').hidden = !(state === 'no-midi' || state === 'runtime-missing');
  $('led-usb').classList.toggle('on', portUp());
  renderScreen();
}

usb.onMessage((m) => {
  if (!m) return;
  if (m.type === 'status') { setStatus(m.state, m.text); log(`== ${m.text}`); if (m.state === 'ready') overlay(`USB PORT OPEN<br><small>${esc(m.port)}</small>`, null, 1400); return; }
  if (m.type !== 'midi' || !$('cable').checked) return;
  if (!hostSeen) { hostSeen = true; renderScreen(); log('== a host is talking to the pedal'); }
  blink(); logMsg('→', m.data);
  sendToHost(sim.receive(m.data));
  if (sim.faults.dropAcks === 0) { const c = document.querySelector('[data-fault=dropAcks]'); if (c && c.checked) c.checked = false; }
});

// ------------------------------------------------------------------------------------ MIDI log
const CMDN = Object.fromEntries(Object.entries(S.CMD).map(([k, v]) => [v, k]));
const DIRN = ['read', 'write', 'reply', 'ack'];
const lines = [];
function describe(bytes) {
  const m = S.parseMsg(bytes);
  if (m.type === 'short') return { t: m.kind === 0x00 ? 'version?' : m.kind === 0x60 ? 'product?' : m.kind === 0x10 ? `version "${S.asciiField(m.payload.slice(0, 32))}"` : 'product name', routine: true };
  if (m.type === 'pc') return { t: `program change → ${pslot(m.prog)}`, routine: false };
  if (m.type === 'cc') return { t: `CC ${m.cc} = ${m.val}`, routine: false };
  if (m.type !== 'nep') return { t: `${bytes.length} bytes`, routine: true };
  const name = CMDN[m.cmd] || `0x${m.cmd.toString(16)}`;
  let extra = '';
  if (m.cmd === S.CMD.Preset && (m.dir === 0 || m.dir === 2 || m.dir === 1)) { const raw = S.unpack(m.payload); extra = ` ${pslot(raw[0])}${m.dir !== 0 && raw.length >= 110 ? ` "${S.asciiField(raw.slice(94, 110))}"` : ''}`; }
  if (m.cmd === S.CMD.UserAmp) { const c = S.parseChunk(m.payload); if (c) extra = ` USER ${c.slot + 1} sub ${c.sub}${c.sub <= 1 ? ` @${c.offset}` : ''}`; }
  if (m.cmd === S.CMD.PresetName) extra = ` "${S.asciiField(m.payload.slice(1, 17))}"`;
  const routine = m.dir === 0 || m.dir === 2 || (m.cmd === S.CMD.UserAmp && m.dir === 3);
  return { t: `${name} ${DIRN[m.dir] || m.dir}${extra}`, routine };
}
function logMsg(arrow, bytes) {
  const d = describe(bytes);
  if (d.routine && !$('log-reads').checked) return;
  log(`${arrow} ${d.t}`);
}
function log(text) {
  usb.post({ type: 'log', text });
  lines.push(`${new Date().toLocaleTimeString()}  ${text}`);
  if (lines.length > 300) lines.splice(0, lines.length - 300);
  $('log').textContent = lines.slice(-150).join('\n');
  $('log').scrollTop = $('log').scrollHeight;
  $('log-count').textContent = `${lines.length} lines`;
}

// ------------------------------------------------------------------------------------ init
async function init() {
  await loadData();
  $('mods').innerHTML = BUTTONS.map(([label, text]) => `<button type="button" data-label="${label}"><span class="key">${ICON[label]}</span><span class="lbl">${text}</span></button>`).join('');
  // the unit is drawn at 1178 x 668 (2x the reference photo); scale it to the column
  const fit = () => { $('unit').style.zoom = String(Math.min(1, $('unit-fit').clientWidth / 1178)); };
  new ResizeObserver(fit).observe($('unit-fit')); fit();
  $('mods').querySelectorAll('[data-label]').forEach((b) => { b.onclick = () => { sendToHost(sim.toggleModule(S.mod(b.dataset.label).index)); renderScreen(); }; });
  const [st, src] = loadSaved();
  boot(st, src);
  $('cable').onchange = () => {
    $('led-usb').classList.toggle('on', portUp());
    if (!$('cable').checked) { hostSeen = false; log('== cable unplugged (the pedal stops answering)'); } else log('== cable plugged in');
    renderScreen();
  };
  // footswitches: A down, B up; both together within 300 ms = tuner (shown, not simulated).
  // Their rings are lit while the pedal has power, as on the real unit; a press flashes the ring.
  let lastA = 0; let lastB = 0;
  const lit = (id) => { const el = $(id); el.classList.add('press'); clearTimeout(el.pressT); el.pressT = setTimeout(() => el.classList.remove('press'), 180); };
  const tuner = () => overlay('TUNER<br><small>not simulated (no audio)</small>', null, 1500);
  $('fsw-a').onclick = () => { lastA = Date.now(); lit('fsw-a'); if (lastA - lastB < 300) return tuner(); sendToHost(sim.select(sim.st.current - 1)); };
  $('fsw-b').onclick = () => { lastB = Date.now(); lit('fsw-b'); if (lastB - lastA < 300) return tuner(); sendToHost(sim.select(sim.st.current + 1)); };
  // EDIT knob: wheel or click left/right half changes preset. MASTER: wheel (display only).
  const step = (e) => (e.deltaY > 0 ? 1 : -1);
  $('knob-edit').onwheel = (e) => { e.preventDefault(); sendToHost(sim.select(sim.st.current + step(e))); };
  $('knob-edit').onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); sendToHost(sim.select(sim.st.current + (e.clientX < r.left + r.width / 2 ? -1 : 1))); };
  $('knob-master').onwheel = (e) => { e.preventDefault(); master = Math.max(0, Math.min(100, master - step(e) * 2)); overlay(`MASTER ${master}`, master / 100, 800); renderScreen(); };
  const setExp = (v) => { expVal = Math.max(0, Math.min(100, v)); $('exp').value = expVal; $('tread').style.setProperty('--t', expVal / 100); overlay(`EXP: VOL<br>${expVal}`, expVal / 100, 700); };
  $('exp').oninput = () => setExp(parseInt($('exp').value, 10));
  $('tread').onwheel = (e) => { e.preventDefault(); setExp(expVal - step(e) * 5); };
  document.querySelectorAll('[data-func]').forEach((b) => {
    b.onclick = () => {
      const f = b.dataset.func;
      if (f === 'home') { $('lcd-overlay').hidden = true; return; }
      if (f === 'save') { if (sim.isEdited()) sim.saveEdit(); else overlay('NOTHING TO SAVE', null, 900); return; }
      overlay(`${f === 'geq' ? 'GLOBAL EQ' : 'SYSTEM'}<br><small>not simulated</small>`, null, 1200);
    };
  });
  $('usb-setup').onclick = () => usb.post({ type: 'setup' });
  if (!usb.native) setStatus('browser', 'Opened in a browser: no USB port. Run the desktop app to connect StompShift.');
  $('preset-filter').oninput = renderPresets;
  $('rename').onclick = () => {
    const cur = S.asciiField(sim.st.presets[sim.st.current].slice(94, 110));
    const n = prompt(`New name for ${pslot(sim.st.current)} (16 characters)`, cur);
    if (n !== null) { sim.renamePreset(sim.st.current, S.asciiName(n)); renderAll(); save(); }
  };
  document.querySelectorAll('[data-fault]').forEach((c) => {
    c.onchange = () => { const k = c.dataset.fault; sim.faults[k] = k === 'dropAcks' ? (c.checked ? 1 : 0) : c.checked; log(`== fault "${c.parentElement.textContent.trim()}" ${c.checked ? 'on' : 'off'}`); };
  });
  $('load-backup').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (d.format !== 'open-stomp-presets') throw new Error('not an .ospreset backup');
      boot(stateFromBackup(d), `backup ${f.name}`); save(); toast(`Loaded ${f.name}`);
    } catch (err) { toast(`Could not load: ${err.message}`); }
    e.target.value = '';
  };
  $('export').onclick = () => download(`virtual pedal ${new Date().toISOString().slice(0, 10)}.ospreset`, JSON.stringify(sim.toBackup(), null, 1));
  $('reset').onclick = () => { if (confirm('Reset the virtual pedal to its synthetic factory presets? (Only this virtual pedal is affected.)')) { boot(factoryState(), 'synthetic factory presets'); save(); } };
  $('log-clear').onclick = () => { lines.length = 0; $('log').textContent = ''; $('log-count').textContent = ''; };
  log('== virtual pedal ready');
  window.vp = { get sim() { return sim; } };
  usb.ready();
}
init();
