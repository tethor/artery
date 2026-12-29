# Artery — a download manager written in Blood

<p align="center"><img src="assets/icon.png" width="96" alt="Artery icon"></p>

Artery is a lightweight, native, multi-connection download manager (an IDM-class accelerator) built
entirely in [Blood](https://github.com/anomalyco/blood) `v0.0.23` ([blood-lang.org](https://blood-lang.org)),
with a shadcn-style desktop interface on Blood's own retained UI toolkit (`pkg/ui`). One executable,
zero runtime, zero GC, zero `unsafe`.

[![Release](https://img.shields.io/github/v/release/tethor/artery?label=release&color=c81e32)](https://github.com/tethor/artery/releases/latest)
[![Platform: Windows x64 · Linux x64 · macOS arm64](https://img.shields.io/badge/platform-Windows%20x64%20%C2%B7%20Linux%20x64%20%C2%B7%20macOS%20arm64-0078d4)](#download)
[![CI](https://github.com/tethor/artery/actions/workflows/ci.yml/badge.svg)](https://github.com/tethor/artery/actions/workflows/ci.yml)
[![AI Review](https://github.com/tethor/artery/actions/workflows/ai-review.yml/badge.svg)](https://github.com/tethor/artery/actions/workflows/ai-review.yml)
[![License: MITNC-1.1](https://img.shields.io/badge/license-MITNC--1.1-c81e32)](LICENSE)
[![Blood v0.0.23](https://img.shields.io/badge/Blood-v0.0.23-18181b)](https://github.com/anomalyco/blood)

## Download

| Platform | Status | Package |
| --- | --- | --- |
| **Windows x64** (10/11, Direct3D 12) | ✅ **Available — v0.4.0** | [`artery-0.4.0-windows-x64.zip`](https://github.com/tethor/artery/releases/download/v0.4.0/artery-0.4.0-windows-x64.zip) — portable (`artery.exe` + docs) · [`artery.exe`](https://github.com/tethor/artery/releases/download/v0.4.0/artery.exe) |
| **Linux x86_64** (Wayland/X11, Vulkan) | ✅ **Available — v0.4.0** | [`artery-0.4.0-linux-x64.tar.gz`](https://github.com/tethor/artery/releases/download/v0.4.0/artery-0.4.0-linux-x64.tar.gz) — `artery` + bundled `libwgpu_native.so` + docs |
| **macOS arm64** (15+, Metal) | ✅ **Available — v0.4.0** | [`artery-0.4.0-macos-arm64.tar.gz`](https://github.com/tethor/artery/releases/download/v0.4.0/artery-0.4.0-macos-arm64.tar.gz) — `artery` + docs · [`artery-macos-arm64`](https://github.com/tethor/artery/releases/download/v0.4.0/artery-macos-arm64) |

Every package is built natively on its platform in CI (`windows-latest`, `ubuntu-latest`,
`macos-latest`: unit/UI tests, type-check, build and a headless UI render). Verify downloads with
[`SHA256SUMS.txt`](https://github.com/tethor/artery/releases/download/v0.4.0/SHA256SUMS.txt)
(`Get-FileHash artery.exe -Algorithm SHA256` on Windows; compare `sha256sum <file>` with
`SHA256SUMS.txt` on Linux/macOS).

**Windows:** unzip and run `artery.exe` (~4 MB, no installer, no runtime). Downloads go to
`%USERPROFILE%\Downloads\Artery`; state lives in `%LOCALAPPDATA%\Artery\state.json`.

**Linux:** extract `artery-<ver>-linux-x64.tar.gz` and run `./artery` (it loads the bundled
`libwgpu_native.so` from its own directory). Runtime packages on Debian/Ubuntu:
`sudo apt install libwayland-client0 libxkbcommon0 libx11-6 libxcb1 libxcb-randr0 libharfbuzz0b libfreetype6 libfontconfig1 libdbus-1-3 libvulkan1`
plus a Vulkan driver (`mesa-vulkan-drivers`). Downloads go to `~/Downloads/Artery`; state lives in
`~/.artery/state.json`.

**macOS (Apple Silicon, 15+):** extract `artery-<ver>-macos-arm64.tar.gz` and run `./artery` (or
the standalone `artery-macos-arm64`). It is ad-hoc signed; if Gatekeeper quarantines a
browser-downloaded copy, run `xattr -dr com.apple.quarantine artery`. Downloads go to
`~/Downloads/Artery`; state lives in `~/.artery/state.json`.

## Screenshots

![Artery — main window](preview.png)
![Artery — light theme](preview_light.png)
![Artery — new download dialog](preview_dialog.png)
![Artery — file picker](preview_picker.png)

More previews: `preview_empty.png`, `preview_settings.png`, `preview_detail.png`,
`preview_toast.png`, `preview_dialog_empty.png` (generated headlessly by `artery.ui_preview.*`).

## Features

### Engine

- **Adaptive parallel ranged downloads** — probes the URL, then work-stealing chunk workers split
  the file into up to 16 ranged connections and halve the last chunks near completion (endgame), so
  a slow connection never stalls the tail. Files are written at absolute offsets into one
  preallocated file (no part-file merge).
- **Resume that validates the remote** — per-segment progress is saved every 2 s. Resume compares
  `ETag`/`Last-Modified` and total size against a fresh probe, sends `If-Range`, and restarts
  cleanly if the file changed. Servers without validators fall back to a size check.
- **HTTP policy that behaves** — `Retry-After` (seconds or HTTP date) on 429/503/408, bounded
  backoff and early-EOF retries; `401`/`403`/`410` fail fast instead of looping. Manual redirects
  keep cookies on same-site hops and strip `Cookie`/`Authorization` across hosts.
- **Safe files and disk checks** — RFC 6266/5987 `Content-Disposition` (`filename*`), sanitized
  names and `(1)` collision suffixes; re-adding an active URL to the same folder is ignored; a
  free-space preflight fails early with a clear message when the volume is too small.
- **SHA-256 verification** — optional expected digest checked after the download; a mismatch fails
  the job and keeps the file on disk. Computed digests are shown in the inspector and `/v1/jobs`.
- **HLS / live streams** — `.m3u8` VOD and live recording, highest-bandwidth variant, fMP4/TS
  output, `#EXT-X-MAP`/`BYTERANGE`, default audio rendition. See [docs/HLS.md](docs/HLS.md).

### Queue and control

- **Queue and concurrency** — `max_concurrent` active downloads (default 3); the rest wait in FIFO
  order and a finished, failed or cancelled job frees its slot.
- **Speed limits** — global cap plus a per-task limit (KiB/s); the tighter one wins. Set per task
  in **Advanced**, from the inspector, with `--limit-kbps` or `POST /v1/speed`.
- **Scheduler ("download later")** — start a job at an epoch time or `+Nm`; scheduled jobs stay
  queued, can be delayed by an hour from the inspector, and start when due and a slot is free.
- **History archive** — every completed/failed/cancelled job is appended to `history.json` (newest
  first, capped at 500) and survives `Clear completed` and restarts; browse, search, reveal and
  download again from the **History** dialog, `--history` or `GET /v1/history`.
- **Categories and post-download reveal** — `Settings.categories` rules pick a folder by extension
  when no destination is given (first match wins; relative folders join the download folder);
  `open_folder_when_done` reveals finished files. Both are editable in **Settings** and persisted in
  `state.json` (exposed by `GET /v1/status`).
- **Lifecycle** — pause, resume, cancel, retry, pause all, resume all, retry all failed and clear
  completed; partial files stay for resume.

### Browser integration

- **Local loopback API with automatic pairing** — the extension discovers the API on
  `127.0.0.1:17890..17899`, pairs once, and refreshes the per-run token after restarts; no token
  copying. Bind is loopback-only with extension-origin checks.
- **Native-messaging auto-launch** — `artery.exe --install-native-host` lets the extension start
  Artery when it is closed; the host only launches the local executable and reports port/pairing.
- **MV3 extension** — download interception on by default (session cookies, referrer, suggested
  filename), link-grabber popup with type badges/filters and recent handoffs, link/page context
  menus, and a main-world hook for single-use download URLs.
- **aria2-compatible JSON-RPC** — `POST /jsonrpc` for AriaNg and aria2 clients (addUri, status,
  pause/unpause/remove, global stat, multicall). See [docs/API.md](docs/API.md).

### Automation

- **CLI** — `--add`/positional URLs, `--dir`, `--conns`, `--limit-kbps`, `--sha256`,
  `--start-at`, `--history`, `--resolve`, `--api-only`, `--doctor`, `--logs`, `--unpair`,
  `--install-native-host`, single-instance handoff and `artery://` links. Full reference:
  [docs/CLI.md](docs/CLI.md).
- **Diagnostics** — JSONL request/job log (`artery.log`, rotated at 512 KiB), `--doctor` OK/FAIL
  report, `--logs`, `--unpair`, and a uniform API error envelope with `code`/`message`/`hint`.
- **Headless mode** — `--api-only` runs the engine and API with no window for scripts, the
  extension and the native host.

### Desktop UI

- **Sidebar and KPIs** — All / Active / Completed / Failed filters plus **History**; KPI strip with
  total speed, active count and a 60-sample sparkline.
- **Rows and inspector** — inline pause/resume/cancel/retry, per-connection progress bars, speed
  chart, source and header-name chips, SHA-256, error box, per-task limit control and Open/Reveal.
- **New download** — multi-URL paste (up to 100, deduplicated), **Paste** button, destination free
  space, HLS hint, **Advanced** headers/SHA-256/per-task limit, and schedule chips
  (Now / +15 min / +1 hour / +6 hours).
- **Settings** — scrollable sections for connections & speed, behaviour (open folder when done,
  notifications, clipboard watch, shutdown, `artery://` registration), appearance (dark/light,
  five accent themes, English/Español), a **Categories** editor (name, extensions, folder; add /
  edit / remove with validation) and a **Browser & diagnostics** card (paired extension, API
  port/state, last API error).
- **History and polish** — History dialog with search/status pills/reveal/download again, toasts
  with TTL, dark and light themes, accent themes (Crimson, Azure, Emerald, Amber, Violet) and
  English/Español (Settings → Appearance → Language).

### Site adapters and helpers

The local API and extension handle session-protected pages generically. For JavaScript/SPA
transfer portals there is one optional in-app file picker (Rakuten Drive, with **All as ZIP** for a
single-stream whole-transfer ZIP) and two helper scripts: `tools/rakuten-drive.mjs` (Node helper
for that site) and `tools/blood-resolve.mjs` (Blood Browser-assisted resolver for pages that only
reveal files after JavaScript/clicks). Nothing in the core depends on a particular site; see
[docs/BROWSER.md](docs/BROWSER.md#site-adapters).

## Usage

1. Run `artery.exe`. Press **Ctrl+N** (or **New download**), paste one or more URLs (newline/space
   separated), pick connections (1 / 4 / 8 / 16, default 8), optionally set a schedule and expand
   **Advanced** for headers, SHA-256 or a per-task speed limit. Start.
2. Choose the destination folder with **Browse**; by default files go to
   `%USERPROFILE%\Downloads\Artery`. The dialog shows free space on that volume.
3. Click a row for the inspector: segment bars, speed chart, SHA-256, error details, per-task limit
   and Pause / Resume / Cancel / Retry / Open file / Show in folder / Remove. The toolbar has
   **Pause all**, **Resume all**, **Retry all failed** and **Clear completed**.
4. Open **Settings** for concurrency, global speed limit, notifications, clipboard watch, shutdown
   when done, **Open folder when done**, theme, accent colour, language (English / Español),
   `artery://` registration and **Browser & diagnostics**. Expand **Categories** to add rules
   (name, extensions like `zip,rar,7z`, folder — relative or absolute) that pick a destination by
   extension when none is chosen; Apply saves everything.
5. Close and reopen: active downloads come back paused with their progress and resume where they
   stopped. History keeps finished jobs in `history.json`.

Shortcuts: **Ctrl+N** new download · **Ctrl+F** search · **Space** pause/resume selected ·
**Delete** remove selected (asks before deleting partial files) · **Esc** close dialog / clear
selection / clear search.

Statuses: `Queued` → `Connecting` → `Downloading` → `Completed` / `Failed` / `Paused` / `Cancelled`
(failed, paused and cancelled jobs can be resumed or retried; partial files are kept for resume).

Command line: `artery.exe --help` lists every flag. For example:

```powershell
artery.exe --add https://example.com/file.zip --dir D:\Downloads --conns 8 --limit-kbps 512
artery.exe --add https://example.com/file.zip --sha256 <64-hex> --start-at +30m
artery.exe --history --limit 20
```

## Architecture

```
┌──────────────────────────── artery.exe (single process) ────────────────────────────┐
│  UI thread (ui.app.Runner)                    Worker pool (std.tasks.PoolTasks)       │
│  ┌──────────────────────────────┐             ┌─────────────────────────────┐        │
│  │ artery.ui_screen (pure)      │  Command    │ artery.engine.engine_main   │        │
│  │  draw(UiState) -> View<Msg>  │ ──────────▶ │  queue, supervisors, 10 Hz  │        │
│  │  update(UiState, Msg, Cmds)  │  Snapshot   │  metrics, 2 s persistence   │        │
│  └──────────────▲───────────────┘ ◀────────── └──────────────┬──────────────┘        │
│  artery.ui ─────┘ (polls snapshot, pushes commands)          │ fork / job            │
│                                              ┌───────────────▼──────────────┐        │
│                                              │ supervisor: probe → plan →   │        │
│                                              │ fan out chunk workers        │        │
│                                              └───────────────┬──────────────┘        │
│                                              ┌───────────────▼──────────────┐        │
│                                              │ chunk_worker: HttpStream,    │        │
│                                              │ 16–64 KB pieces, write_at    │        │
│                                              └──────────────────────────────┘        │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

- `artery/ui_screen.blood` is pure: `draw`/`update`/`on_snapshot` never touch the network, files
  or the engine; it emits `model.Command` and consumes `model.Snapshot`.
- `artery/engine.blood` owns all I/O: probe, chunk planner, work-stealing workers, endgame,
  retries, resume validation, scheduler, disk/checksum checks, persistence and metrics.
- `artery/ui_theme.blood` owns tokens and widgets; `artery/ui.blood` pumps the runner, folder
  picker, reveal/open and other native effects.
- `artery/api.blood` is the loopback transport; routing, pairing and payload validation are pure
  and unit-tested. `artery/native_host.blood` implements browser auto-launch.
- Detailed internals, file map and contracts: [docs/ENGINE.md](docs/ENGINE.md) and
  [AGENTS.md](AGENTS.md).

## Benchmarks

On a 146.9 MB kernel mirror, 16 connections were **1.54× faster than single-stream curl** (6.95 s
vs 10.72 s) with byte-identical output; on CDNs that already saturate one connection, one
connection matches curl. Full tables, pause/resume/restart checks and footprint:
[docs/BENCHMARKS.md](docs/BENCHMARKS.md).

## Browser integration

Artery ships a local loopback API and a Manifest V3 extension so links and browser downloads can be
handed to Artery the way IDM does it — with the browser's cookies, referrer and User-Agent attached.

1. Start Artery (`artery.exe` or `artery.exe --api-only`).
2. Open `chrome://extensions` (or `edge://extensions`), enable **Developer mode**, **Load unpacked**
   and pick `browser-extension/`.
3. Click the toolbar icon → **Connect**. Pairing is automatic; no token copying.
4. Optional: run `artery.exe --install-native-host` so the extension can launch Artery when closed.

**Intercept browser downloads** is on by default; the popup toggles it and shows the link grabber
with type filters and recent handoffs. The API binds to `127.0.0.1` only, requires the per-run token
and rejects web origins. Endpoints, pairing and native messaging: [docs/API.md](docs/API.md).
Extension behavior, site adapters and the Blood Browser helper: [docs/BROWSER.md](docs/BROWSER.md)
and [browser-extension/README.md](browser-extension/README.md).

## Roadmap

- **Platforms** — interactive desktop runs on real Wayland/X11 (Vulkan) and Metal desktops, a macOS
  `.app` bundle with `artery://` registration (needs a bundle), and Linux arm64 packages.
- **Engine** — proxy support, mirrors/multi-source, keep-alive connection reuse, configurable retry
  policy, queue priorities and reordering.
- **UI** — tray/background mode and native OS notifications.
- **Persistence** — schema version + migrations, crash-safe journaling, queue import/export.
- **Packaging** — installer, code signing, auto-update, winget/scoop manifests.
- **Later protocols** — DASH, FTP/FTPS, Metalink.

See [`CONTRIBUTING.md`](CONTRIBUTING.md#where-to-help) for the full "where to help" table.

## Contributing

Read [`CONTRIBUTING.md`](CONTRIBUTING.md) (humans) and [`AGENTS.md`](AGENTS.md) (coding agents)
first. Before pushing:

```powershell
blood check artery/main.blood
blood test artery/engine_tests.blood
blood test artery/ui_tests.blood
blood build artery.main -o artery.exe
.\artery.exe --headless-render ci-shot.png --frames 12
```

Open the PR with the template. The **PR autopilot** labels it (`size/*`, `area/*`), welcomes
first-time contributors, runs an AI review when an `OPENAI_API_KEY` secret is configured, and
squash-merges it once CI is green and the PR is owner-authored or labeled `automerge`. Maintainers
can drive PRs from comments: `/agent review`, `/agent explain`, `/agent tests`, `/agent fix`,
`/merge`. Workflow details, secrets and fork notes are in
[CONTRIBUTING.md](CONTRIBUTING.md#pr-automation-workflows--secrets).

## Building from source

Requires **Blood `v0.0.23`** (the exact version used by CI) plus LLVM clang (`BLOOD_CC`). On
Windows:

```powershell
$env:PATH = "<blood>\bin;<llvm>\bin;$env:PATH"
$env:BLOOD_CC = "<llvm>\bin\clang.exe"
blood pkg lock
blood build artery.main -o artery.exe
```

Linux and macOS build steps (clang wrapper workaround for `pkg/ui`'s inline asm, `wgpu-native` v29
for the Linux Vulkan renderer), entry points (`bench`, `smoke`, `ui_preview`), tests and live checks
are documented in [`CONTRIBUTING.md`](CONTRIBUTING.md#build-test-and-run) and [`AGENTS.md`](AGENTS.md).

## Known limitations

- **Platforms:** Windows x64, Linux x86_64 and macOS arm64 build, pass the test suites and render
  headlessly in CI. Interactive GUI runs on real Linux/macOS desktops are still lightly tested (CI
  uses Xvfb + software Vulkan on Linux and a headless Metal host on macOS). `artery://` registration
  returns `false` on macOS because it needs an app bundle; native-messaging auto-launch is
  Windows-focused; other platforms write manifests but are not verified.
- No proxy support or HTTP/2 multiplexing (one TCP+TLS connection per chunk, as IDM does). UI
  custom headers are limited to `Referer`, `User-Agent` and `Cookie`; the local API accepts
  arbitrary headers.
- Clipboard watch polls the OS clipboard only while the app is running (about every 800 ms) and
  reacts to the first `http(s)://` URL. `artery://` registration is Windows-focused; shutdown when
  done uses the OS power-off command and is skipped when any job failed.
- Categories match by file extension only (first rule wins); duplicate rule names get a numeric
  suffix. The UI ships English and Español (other locales fall back to English) and shows dates in
  UTC (`YYYY-MM-DD HH:MM`). Accent themes recolor buttons, progress and highlights; the brand mark
  keeps its crimson bolt.
- Resume validates stored `ETag`/`Last-Modified` and total against a new probe; servers that send
  no validators can only be checked by size. SHA-256 verification covers plain HTTP(S) downloads
  (HLS skips it); file-picker selections do not carry `sha256`/per-task limit at add time — set a
  limit from the inspector afterwards.
- The per-task limit is a cooperative 1 s rate window (brief bursts are possible); the UI offers
  0 / 1 / 5 / 10 MB/s presets, arbitrary values via `--limit-kbps` or `POST /v1/speed`.
- HLS: AES-128/SAMPLE-AES encryption is unsupported, jobs are not resumable, and `#EXT-X-DISCONTINUITY`
  is concatenated as-is. See [docs/HLS.md](docs/HLS.md).
- JSON-RPC is an aria2 adapter, not a full aria2: `changeOption`, BitTorrent and Metalink are not
  implemented, and extra fields are returned rather than filtered. See [docs/API.md](docs/API.md).

## License

[MIT + No Capture License (MITNC-1.1)](LICENSE) — MIT-style permissive terms for everyone except
Anthropic, PBC and other Excluded Parties, with text/data-mining rights reserved. License text by
The Shop: <https://github.com/the-shop/mitnc>. This is a source-available license, not OSI open
source; every copy or substantial portion must keep the copyright notice, the SPDX identifier and
the full license text.
