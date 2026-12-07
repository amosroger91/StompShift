"""Minimal local web UI (127.0.0.1 only, standard library): browse, convert, preview and install presets."""
from __future__ import annotations

import html
import json
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from . import hlx, library, nam_select, soran
from .cli import DOWNLOAD_FOLDERS, find_candidates, load_config

HLX_FOLDERS = [library.ROOT / "downloads" / "hlx", Path.home() / "Downloads", Path.home() / "Documents"]
LOCK = threading.Lock()

CSS = """body{font:14px/1.45 system-ui,sans-serif;margin:0;background:#f6f5f2;color:#222}
header{background:#1f2933;color:#fff;padding:12px 20px}header a{color:#fff;margin-right:16px}
main{padding:16px 20px;max-width:1100px}table{border-collapse:collapse;width:100%;background:#fff}
td,th{border:1px solid #ddd;padding:5px 8px;vertical-align:top;text-align:left}th{background:#eee}
.card{background:#fff;border:1px solid #ddd;padding:12px 16px;margin:12px 0;border-radius:6px}
input,select{font:inherit;padding:4px}button{font:inherit;padding:5px 12px;cursor:pointer}
pre{background:#fff;border:1px solid #ddd;padding:10px;overflow:auto}.warn{color:#a33}.ok{color:#272}"""


def page(title: str, body: str) -> bytes:
    return (f"<!DOCTYPE html><html><head><meta charset=utf-8><title>{html.escape(title)}</title><style>{CSS}</style>"
            f"</head><body><header><b>stompshift</b> &nbsp; <a href='/'>Library</a><a href='/files'>Helix files</a>"
            f"</header><main>{body}</main></body></html>").encode()


def hlx_files() -> list[Path]:
    out = []
    for f in HLX_FOLDERS:
        if f.exists():
            out += sorted(f.rglob("*.hlx"))
    return out


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, body: bytes, ctype="text/html; charset=utf-8", code=200):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        q = dict(urllib.parse.parse_qsl(u.query))
        try:
            if u.path == "/":
                return self.send(self.library_page())
            if u.path == "/files":
                return self.send(self.files_page())
            if u.path == "/preview":
                return self.send(self.preview_page(q["f"]))
            if u.path == "/entry":
                return self.send(self.entry_page(q["slug"]))
            if u.path == "/download":
                e = library.Library().get(q["slug"])
                p = library.DEFAULT_LIBRARY / q["slug"] / e["ospreset"]
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Disposition", f'attachment; filename="{e["ospreset"]}"')
                self.end_headers()
                self.wfile.write(p.read_bytes())
                return
        except Exception as ex:  # noqa: BLE001
            return self.send(page("error", f"<p class=warn>{html.escape(repr(ex))}</p>"), code=500)
        self.send(page("not found", "not found"), code=404)

    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0))
        form = dict(urllib.parse.parse_qsl(self.rfile.read(n).decode()))
        try:
            if self.path == "/convert":
                return self.send(self.do_convert(form))
            if self.path == "/install":
                return self.send(self.do_install(form))
        except Exception as ex:  # noqa: BLE001
            return self.send(page("error", f"<p class=warn>{html.escape(str(ex))}</p>"), code=500)
        self.send(page("not found", "not found"), code=404)

    # ------------------------------------------------------------------ pages
    def library_page(self) -> bytes:
        rows = "".join(
            f"<tr><td><a href='/entry?slug={urllib.parse.quote(e['slug'])}'>{html.escape(e['song'])}</a></td>"
            f"<td>{html.escape(e['artist'] or '')}</td><td>{html.escape(e['preset_name'] or '')}</td>"
            f"<td>{html.escape(e['capture_name'] or 'stock amp')}</td><td>{e['status']}</td></tr>"
            for e in library.Library().index())
        return page("Library", "<h2>Converted presets</h2><table><tr><th>Song</th><th>Artist</th><th>Preset</th>"
                               f"<th>Amp capture</th><th>Status</th></tr>{rows}</table>"
                               "<p><a href='/files'>Convert a Helix preset…</a></p>")

    def files_page(self) -> bytes:
        rows = "".join(f"<li><a href='/preview?f={urllib.parse.quote(str(f))}'>{html.escape(f.name)}</a> "
                       f"<small>{html.escape(str(f.parent))}</small></li>" for f in hlx_files())
        return page("Helix files", f"<h2>.hlx files found</h2><p>Folders: {', '.join(map(str, HLX_FOLDERS))}</p>"
                                   f"<ul>{rows}</ul>")

    def preview_page(self, f: str) -> bytes:
        p = hlx.parse(f)
        chain = "".join(f"<tr><td>{'ON' if b.enabled else 'off'}</td><td>{html.escape(b.name)}</td><td>{b.category}</td>"
                        f"<td>{html.escape(b.cab.name) if b.cab else ''}</td></tr>" for b in p.blocks)
        blk, info, cands, msgs = find_candidates(f, online=True)
        copts = "<option value=''>stock SORAN amp</option>" + "".join(
            f"<option value='{n}' {'selected' if n == 0 else ''}>{html.escape(c.name)} — {c.source} "
            f"({c.score:.0f})</option>" for n, c in enumerate(cands))
        snaps = "".join(f"<option value='{s.index + 1}'>{html.escape(s.name)}</option>" for s in p.snapshots) or \
                "<option value='0'>stored states</option>"
        amp = f"Helix {html.escape(blk.name)} → <b>{html.escape(info.real)}</b> (stock SORAN {info.soran_amp})" if info else "no amp"
        return page(p.name, f"""<h2>{html.escape(p.name)}</h2><p>{p.device} · author {html.escape(p.author or '?')} ·
        tempo {p.tempo}</p><table><tr><th></th><th>Block</th><th>Type</th><th>Cab</th></tr>{chain}</table>
        <div class=card><p>{amp}</p><p>{'<br>'.join(html.escape(m) for m in msgs)}</p>
        <form method=post action=/convert><input type=hidden name=f value="{html.escape(f)}">
        Song <input name=song required> Artist <input name=artist> Preset name <input name=name maxlength=16><br><br>
        Snapshot <select name=snapshot>{snaps}</select> Capture <select name=capture>{copts}</select>
        Intended slot <input name=slot type=number min=1 max=99 value=99 style=width:60px>
        <button>Convert</button></form><p><small>Converting a new NAM capture takes about a minute.</small></p></div>""")

    def entry_page(self, slug: str) -> bytes:
        e = library.Library().get(slug)
        rep = (library.DEFAULT_LIBRARY / slug / "report.md").read_text(encoding="utf-8")
        cap = e["conversion"].get("capture") or {}
        return page(e["song"], f"""<h2>{html.escape(e['song'])} — {html.escape(e['artist'] or '')}</h2>
        <p><a href='/download?slug={urllib.parse.quote(slug)}'>Download {html.escape(e['ospreset'])}</a>
        (Open Stomp Manager → Import…)</p><pre>{html.escape(rep)}</pre>
        <div class=card><h3>Install on the pedal</h3><p class=warn>Writes to the pedal. Type the target slot's
        <b>current</b> name exactly as the pedal shows it; nothing is written if it differs. The slot is backed up
        first and everything is read back afterwards.</p>
        <form method=post action=/install><input type=hidden name=slug value="{html.escape(slug)}">
        Slot <input name=slot type=number min=1 max=99 required style=width:60px>
        Current name <input name=approve_name required>
        {'USER AMP slot current name <input name=approve_amp placeholder="e.g. USER AMP 05">' if cap.get('path') else ''}
        <button>Install</button></form></div>""")

    def do_convert(self, form) -> bytes:
        f = form["f"]
        cap = None
        if form.get("capture"):
            _, _, cands, _ = find_candidates(f, online=True)
            pick = cands[int(form["capture"])]
            free = library.free_amp_slots(library.pedal_user_amps())
            if pick.source == "TONE3000":
                models = nam_select.tone3000_models(pick.tone_id, load_config())
                pick.path = str(nam_select.download(models[0], library.DEFAULT_LIBRARY / "_downloads", load_config()))
            cap = pick.to_capture(free[0] if free else None)
        snap = int(form.get("snapshot") or 0)
        with LOCK:
            e = library.Library().convert(f, form["song"], form.get("artist", ""), snapshot=None if snap == 0 else snap - 1,
                                          capture=cap, target_slot=int(form.get("slot") or 99) - 1,
                                          preset_name=form.get("name") or None)
        return self.entry_page(e["slug"])

    def do_install(self, form) -> bytes:
        from . import device_io
        lib = library.Library()
        e = lib.get(form["slug"])
        d = library.DEFAULT_LIBRARY / form["slug"]
        cap = e["conversion"].get("capture")
        conv = None
        if cap and cap.get("path"):
            cache = d / "capture" / (Path(cap["path"]).stem + ".converted.json")
            conv = json.loads(cache.read_text()) if cache.exists() else None
        with LOCK:
            r = device_io.install_preset(e["conversion"]["patch"], int(form["slot"]) - 1, form["approve_name"],
                                         capture=cap, converted=conv, approved_amp_slot_name=form.get("approve_amp"),
                                         backup_dir=library.DEFAULT_BACKUPS / "before-install", log=lambda *_: None)
        e["install_history"].append({"slot": int(form["slot"]), **{k: v for k, v in r.items()
                                                                     if k not in ("read_back", "record")}})
        e["status"] = "installed" if r.get("preset_verified") else "install-unverified"
        lib.save(e)
        return page("installed", f"<pre>{html.escape(json.dumps(r, indent=1)[:4000])}</pre>"
                                 f"<p><a href='/entry?slug={urllib.parse.quote(form['slug'])}'>back</a></p>")


def serve(port: int = 8765) -> None:
    srv = ThreadingHTTPServer(("127.0.0.1", port), H)
    print(f"stompshift UI on http://127.0.0.1:{port}  (Ctrl+C to stop)")
    srv.serve_forever()
