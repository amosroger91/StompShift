# Command-line tool (`hlx2soran`)

The Python package is where StompShift started. It does everything the web app does, plus a local preset library on
disk. Most people should use the [live app](https://amosroger91.github.io/StompShift/).

## Requirements

- Python 3.10+
- [open-stomp-lib](https://github.com/JackMechem/open-stomp-lib) 0.7.1 (`open_stomp` module), for the pedal protocol
  and NAM conversion
- The pedal on USB, with the official Stomp Manager closed

## Commands

Run from the repository root:

```powershell
python -m hlx2soran inspect                     # identify the connected pedal
python -m hlx2soran backup                      # read-only full pedal backup (--no-models skips user amp data)
python -m hlx2soran parse  FILE.hlx             # list blocks and snapshots
python -m hlx2soran captures FILE.hlx --snapshot 2   # gain target + ranked NAM candidates (--offline: no TONE3000)
python -m hlx2soran convert FILE.hlx --song "So Will I (100 Billion X)" --artist "Hillsong UNITED" --capture 1 --slot 99
python -m hlx2soran library                     # list converted entries
python -m hlx2soran show SLUG                   # print an entry's report
python -m hlx2soran validate SLUG               # software-only checks
python -m hlx2soran install SLUG --slot 99 --approve-name "Boutique Bass"
python -m hlx2soran serve                       # older local web UI at http://127.0.0.1:8765
python -m pytest tests -q
```

`convert` options:

| Option | Meaning |
|---|---|
| `--snapshot N` | 1-based Helix snapshot; `0` = stored block states. Convert once per snapshot for verse and lead presets. |
| `--capture N` | candidate N from `captures` |
| `--capture-file PATH` | use a specific `.nam` |
| `--no-capture` | use the built-in SORAN amp |
| `--amp-slot N` | USER AMP slot 1–10 for a new capture |
| `--name`, `--volume`, `--slot` | name on the pedal (16 characters), preset volume, intended slot |

`install` requires `--approve-name` to equal the slot's current name on the pedal. Uploading a capture into a used
amp slot also needs `--approve-amp-slot "<current name>"`. It takes a backup first and reads back what it wrote.

## Where files go

The tool expects to sit two folders below a workspace that contains:

| Folder | Contents |
|---|---|
| `backups/soran/` | `soran-backup-<time>/` with an `.ospreset` (restorable with Open Stomp Manager) and `pedal-raw.json` |
| `presets/soran-library/<slug>/` | `entry.json`, `source.hlx`, `report.md`, `*.ospreset`, `capture/` |

Both stay local. Third-party presets and captures are never committed or redistributed.

## TONE3000 search (optional)

Set `TONE3000_API_KEY`, or create `config.json` (git-ignored) next to `hlx2soran/` with:

```json
{ "tone3000_api_key": "…" }
```

TONE3000's API terms apply. Downloads happen only for the capture you pick.
