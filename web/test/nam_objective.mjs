// Score upload data with the optimiser's objective: node test/nam_objective.mjs model.nam a.json b.ospreset ...
import { readFileSync } from 'node:fs';
import { loadNamWasm } from '../site/js/nam.js';
import { b64ToFloats } from '../site/js/data.js';
const [,, namPath, ...files] = process.argv;
const { NamModel } = await loadNamWasm(readFileSync(new URL('../site/nam.wasm', import.meta.url)));
const m = new NamModel(readFileSync(namPath, 'utf8'));
for (const f of files) {
  const j = JSON.parse(readFileSync(f, 'utf8'));
  const data = j.data ? Float32Array.from(j.data) : b64ToFloats(j.models.find((x) => x.converted).converted.data);
  console.log(f.replace(/^.*[\/]/, ''), m.objective(data).toFixed(5));
}
const app = m.convert('app', true); console.log('app (official algorithm)', m.objective(app.data).toFixed(5));
const clean = m.convert('clean', true); console.log('clean', m.objective(clean.data).toFixed(5));
