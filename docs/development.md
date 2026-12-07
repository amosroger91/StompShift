# Development

## Layout

```
web/site/              static app served by GitHub Pages
  index.html, style.css, config.js, assets/ (logo, icons)
  js/app.js            UI: one flow (drop → pick slot → replace), options inline
  js/hlx.js            .hlx parser                 (port of hlx2soran/hlx.py)
  js/translate.js      block translation + report  (port of translate.py)
  js/gain.js           gain target + THD measure   (port of gain.py)
  js/select.js         capture ranking             (port of nam_select.py scoring)
  js/soran.js          records, SysEx framing, upload frames (port of soran.py + open-stomp-lib)
  js/ospreset.js       .ospreset writer + checks
  js/pedal.js          Web MIDI: sync, backup, guarded install
  js/nam.js, worker.js NAM WebAssembly wrapper, run in a Web Worker
  js/tone3000.js       TONE3000 OAuth (PKCE) + search
  data/*.json          tables exported from the Python package
  nam.wasm             built from web/wasm
web/wasm/              Rust crate wrapping open-stomp-lib's NAM converter (C ABI, no wasm-bindgen)
web/build.py           exports data/*.json, builds nam.wasm, writes test vectors
web/test/              JS tests
hlx2soran/, tests/     Python package and tests
```

## Run locally

```powershell
python -m http.server 8790 --bind 127.0.0.1 --directory web/site
```

Open http://127.0.0.1:8790 in Chrome or Edge. Web MIDI needs `https://` or `localhost`; `file://` pages can't use it.

## Rebuild data and WebAssembly

Rebuild after changing the Python tables or the Rust crate:

```powershell
python web/build.py --toolchain stable-x86_64-pc-windows-gnu --vectors-from <folder of .hlx files>
```

- Needs Rust with the `wasm32-unknown-unknown` target. On Windows, use the GNU toolchain: the MSVC one fails for this
  crate.
- `web/wasm/sync_nam.py` re-copies the nam module from a local open-stomp-lib checkout and re-applies the two patches
  (single-threaded `par_map`, exported objective). Each patch is recorded in `web/wasm/src/nam/UPSTREAM.txt`.

## Tests

| Command | What it checks | Needs |
|---|---|---|
| `node web/test/smoke.mjs` | golden synthetic preset vs Python output, SysEx framing vs open-stomp-lib's documented bytes, `.ospreset` checks | nothing (runs in CI) |
| `node web/test/crosscheck.mjs` | JS vs Python on real presets: patches, records, reports, warnings, gain | `.build/vectors.json` from `build.py` |
| `node web/test/nam_check.mjs` | WebAssembly NAM conversion vs Python | a `.nam` file |
| `node web/test/pedal_readonly.mjs` | reads the connected pedal through the site's code and compares with the newest backup (read-only) | the pedal, `jzz` npm package |
| `python -m pytest tests -q` | Python package | open-stomp-lib |

`crosscheck.mjs` has a self-test: with `MUTATE=1` it must fail.

## Deploy

`.github/workflows/pages.yml` runs the smoke test and publishes `web/site` on every push to `main`. In the repository
settings, set **Pages → Source: GitHub Actions**.

The site is plain static files (`.nojekyll` included), so you can also copy `web/site/` to any static host.

## TONE3000 sign-in

In-app search needs a public OAuth client id registered with TONE3000 for the site's URL. Put it in
`web/site/config.js`:

```js
window.HLX2SORAN_CONFIG = { tone3000ClientId: 'your-public-client-id' };
```

Secret keys (`t3k_cs_…`) are refused in the browser. Without a client id, the app links to TONE3000 search and users
add downloaded `.nam` files themselves.

## Adding another pedal

The device side is `soran.py` + `device_io.py` (Python) and `soran.js` + `pedal.js` (web). A new target needs the same
pair with the `SoranPatch`-style contract: a translation target, a record patcher that keeps unknown bytes, and a
guarded install with read-back.

## Contributing

- Don't invent effect IDs, ranges or features: every mapping should trace to a source (helix-viewer,
  open-stomp-lib, the official app's tables, or a measurement).
- Mark unmeasured scales as UNVERIFIED in the report.
- Don't commit third-party presets, captures or pedal backups.
