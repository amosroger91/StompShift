// NAM loader/converter (open-stomp-lib's Rust code compiled to WebAssembly, no wasm-bindgen).
// Works in browsers, Web Workers and Node: pass the .wasm bytes or let it fetch nam.wasm.

export async function loadNamWasm(bytes, onProgress) {
  if (!bytes) {
    const url = new URL('../nam.wasm', import.meta.url);
    bytes = await (await fetch(url)).arrayBuffer();
  }
  const state = { onProgress: onProgress || (() => true) };
  const { instance } = await WebAssembly.instantiate(bytes, {
    env: { progress: (d, t) => (state.onProgress(d, t) === false ? 0 : 1) },
  });
  const x = instance.exports;
  const mem = () => x.memory.buffer;
  const err = () => new TextDecoder().decode(new Uint8Array(mem(), x.error_ptr(), x.error_len()));

  function withF32(n, fn) {
    const p = x.alloc(n * 4);
    try { return fn(p); } finally { x.dealloc(p, n * 4); }
  }

  class NamModel {
    constructor(text) {
      const b = new TextEncoder().encode(text);
      const p = x.alloc(b.length);
      new Uint8Array(mem(), p, b.length).set(b);
      this.h = x.nam_load(p, b.length);
      x.dealloc(p, b.length);
      if (!this.h) throw new Error('NAM load failed: ' + err());
      const meta = JSON.parse(text);
      this.name = meta.metadata?.name || null;
      this.architecture = meta.architecture;
      this.metadata = meta.metadata || {};
    }
    get sampleRate() { return x.nam_sample_rate(this.h) || null; }
    reset() { x.nam_reset(this.h); }
    process(input) {
      const n = input.length;
      const out = new Float32Array(n);
      const pi = x.alloc(n * 4), po = x.alloc(n * 4);
      try {
        new Float32Array(mem(), pi, n).set(input);
        x.nam_process(this.h, pi, po, n);
        out.set(new Float32Array(mem(), po, n));
      } finally { x.dealloc(pi, n * 4); x.dealloc(po, n * 4); }
      return out;
    }
    // measure: 'app' | 'clean' | 'optimised'
    convert(measure = 'optimised', normalise = true, onProgress) {
      if (onProgress) state.onProgress = onProgress;
      const m = { app: 0, clean: 1, optimised: 2 }[measure];
      if (m === undefined) throw new Error('measure must be app, clean or optimised');
      x.nam_convert(this.h, m, normalise ? 1 : 0);
      const r = new Float32Array(mem(), x.result_ptr(), x.result_len()).slice();
      return { data: r.slice(0, 2048), factor: r[2048], normaliseGainDb: r[2049] };
    }
    // the optimiser's objective for 2048 floats of upload data (lower = closer to the model)
    objective(data) {
      const p = x.alloc(2048 * 4);
      try { new Float32Array(mem(), p, 2048).set(data); return x.nam_objective(this.h, p); }
      finally { x.dealloc(p, 2048 * 4); }
    }
    free() { if (this.h) x.nam_free(this.h); this.h = 0; }
  }
  return { NamModel, withF32 };
}
