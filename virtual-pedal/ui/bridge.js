// The page's side of the desktop app's virtual USB cable. In the app (WebView2) messages go to and from the
// C# host, which owns the Windows MIDI Services virtual device. Opened in a plain browser there is no device:
// the pedal still works on screen but nothing can connect to it.
const wv = globalThis.chrome?.webview;
const handlers = new Set();

export const native = !!wv;
export function post(msg) { if (wv) wv.postMessage(msg); }
export function sendMidi(bytes) { post({ type: 'midi', data: Array.from(bytes) }); }
export function onMessage(f) { handlers.add(f); return () => handlers.delete(f); }
export function ready() { post({ type: 'ready' }); }

if (wv) {
  wv.addEventListener('message', (e) => {
    for (const f of handlers) { try { f(e.data); } catch (err) { post({ type: 'log', text: `!! page error: ${err && err.stack || err}` }); } }
  });
  window.addEventListener('error', (e) => post({ type: 'log', text: `!! page error: ${e.message} ${e.filename}:${e.lineno}` }));
}
