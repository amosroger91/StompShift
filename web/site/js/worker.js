// Web Worker: NAM analysis (gain) and conversion for the pedal, off the UI thread.
import { loadNamWasm } from './nam.js';
import { loadData } from './data.js';
import { measureCapture } from './gain.js';

let nam = null;
let progressCb = () => true;
async function ready() {
  if (!nam) {
    await loadData();
    nam = await loadNamWasm(null, (d, t) => progressCb(d, t));
  }
  return nam;
}

self.onmessage = async (e) => {
  const { id, type, text, measure } = e.data;
  try {
    const { NamModel } = await ready();
    const m = new NamModel(text);
    try {
      if (type === 'analyse') {
        const g = measureCapture(m, m.metadata);
        self.postMessage({ id, ok: true, result: { gain: g, name: m.name, architecture: m.architecture, sampleRate: m.sampleRate, metadata: m.metadata } });
      } else if (type === 'convert') {
        let last = 0;
        progressCb = (d, t) => {
          const now = Date.now();
          if (now - last > 250 || d === t) { last = now; self.postMessage({ id, progress: [d, t] }); }
          return true;
        };
        const t0 = Date.now();
        const c = m.convert(measure || 'optimised', true);
        const objective = m.objective(c.data);
        self.postMessage({ id, ok: true, result: { data: c.data, factor: c.factor, normaliseGainDb: c.normaliseGainDb, measure: measure || 'optimised', seconds: (Date.now() - t0) / 1000, objective } });
      }
    } finally { m.free(); }
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message || err) });
  }
};
