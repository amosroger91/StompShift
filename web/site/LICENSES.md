# Third-party notices

This site bundles:

- **open-stomp-lib** (https://github.com/JackMechem/open-stomp-lib), MIT OR Apache-2.0. Its NAM converter
  (`src/nam`) is compiled into `nam.wasm` (with a small patch so it runs without threads; see
  `web/wasm/sync_nam.py` in the source repository). The SORAN model/parameter catalogue in
  `data/catalog.json` and the SysEx protocol in `js/soran.js` follow it.
- **helix-viewer** (https://github.com/adman234/helix-viewer), MIT. `data/helix_models.json` holds the Helix model
  names, categories and parameter ranges from its model database.

`data/soran_tables.json` lists the cab low/high-cut frequencies shown by the official SORAN Stomp Manager
(numeric display values). `samples/synthetic_worship.hlx` is a synthetic test preset written for this project.

Line 6, Helix, HX Stomp, POD Go, SORAN, TONE3000 and all amp/pedal names are trademarks of their owners and are used
only to describe compatibility and what models are based on. This project is not affiliated with any of them.

---

MIT License

Copyright (c) 2026 adman234

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

---

MIT License

Copyright (c) 2026 The open-stomp contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
