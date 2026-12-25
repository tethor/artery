# Artery — a download manager written in Blood

Artery is a lightweight, native, multi-connection download manager (an IDM-class accelerator) built
entirely in [Blood](https://github.com/anomalyco/blood) `v0.0.23` ([blood-lang.org](https://blood-lang.org),
created by Kit Langton / Anomaly), with a polished shadcn-style desktop interface on Blood's own
retained UI toolkit (`pkg/ui`).

- **Native binary, 3.4 MB** — one executable, zero runtime, zero GC, zero `unsafe`.
- **Parallel ranged downloads** — probes the URL, splits the file into up to 16 byte-range segments
  on OS worker threads, writes at absolute offsets into one preallocated file (no part-file merge).
- **Resume & persistence** — per-segment progress is saved every 2 s to
  `%LOCALAPPDATA%\Artery\state.json`; pause, crash or restart and it resumes from the last saved
  offset. Cancelled jobs can be retried with **Retry**.
- **Robustness** — redirect following (signed CDN URLs), `Content-Disposition` / percent-decoded
  filenames with sanitization and collision suffixes, retries with backoff on `429`/`5xx`/early EOF,
  cooperative pause/cancel, single-stream fallback for servers without range support.
- **Desktop UI** — sidebar filters, KPI strip with sparkline, download rows with inline actions,
  detail inspector with per-connection progress, New Download / Settings dialogs, toasts, status bar,
  dark + light themes.

[![Release](https://img.shields.io/github/v/release/tethor/artery?label=release&color=c81e32)](https://github.com/tethor/artery/releases/latest)
[![Platform: Windows x64](https://img.shields.io/badge/platform-Windows%20x64-0078d4)](#download)
[![Linux · macOS: coming soon](https://img.shields.io/badge/Linux%20%C2%B7%20macOS-coming%20soon-6b7280)](#download)
[![CI](https://github.com/tethor/artery/actions/workflows/ci.yml/badge.svg)](https://github.com/tethor/artery/actions/workflows/ci.yml)
[![AI Review](https://github.com/tethor/artery/actions/workflows/ai-review.yml/badge.svg)](https://github.com/tethor/artery/actions/workflows/ai-review.yml)
[![License: MITNC-1.1](https://img.shields.io/badge/license-MITNC--1.1-c81e32)](LICENSE)
[![Blood v0.0.23](https://img.shields.io/badge/Blood-v0.0.23-18181b)](https://github.com/anomalyco/blood)

## Download

| Platform | Status | Package |
| --- | --- | --- |
| **Windows x64** (10/11, Direct3D 12) | ✅ **Available — v0.1.0** | [`artery-0.1.0-windows-x64.zip`](https://github.com/tethor/artery/releases/download/v0.1.0/artery-0.1.0-windows-x64.zip) — portable (`artery.exe` + docs) · [`artery.exe`](https://github.com/tethor/artery/releases/download/v0.1.0/artery.exe) · [`SHA256SUMS.txt`](https://github.com/tethor/artery/releases/download/v0.1.0/SHA256SUMS.txt) |
| **Linux x86_64** | 🚧 **Coming soon** | Builds and passes all tests in CI; no release package yet |
| **macOS arm64** | 🚧 **Coming soon** | Not verified yet — no macOS toolchain or host build tested |

Unzip and run `artery.exe`. Verify the download with `SHA256SUMS.txt`
(`Get-FileHash artery.exe -Algorithm SHA256`).

Linux and macOS packages are coming soon: the engine and UI are portable Blood (`pkg/ui` ships
Wayland/X11 and Metal hosts) and the non-Windows path/reveal fallbacks are in place
(`$HOME/.artery`, `$HOME/Downloads/Artery`, `xdg-open`, `open -R`). See the
[Roadmap](#roadmap) and [CONTRIBUTING.md](CONTRIBUTING.md#where-to-help) to help.

## Screenshots

![Artery — main window](preview.png)
![Artery — light theme](preview_light.png)
![Artery — new download dialog](preview_dialog.png)

More previews: `preview_empty.png`, `preview_settings.png`, `preview_detail.png`,
`preview_toast.png`, `preview_dialog_empty.png` (generated headlessly by `artery.ui_preview.*`).

## Usage

1. Run `artery.exe` (portable, no installer).
2. Press **Ctrl+N** (or **New Download**), paste a URL, pick connections (1 / 4 / 8 / 16, default 8)
   and Start. Up to 3 downloads run at once; the rest queue.
3. Files go to `%USERPROFILE%\Downloads\Artery`. Use the **Browse** button next to *Destination
   folder* (New Download) or *Download folder* (Settings) to pick a folder with the native folder
   chooser instead of typing it. Queue state lives in `%LOCALAPPDATA%\Artery\state.json`.
4. Click a row to open the inspector: per-connection segment bars, transfer speed chart, metadata,
   Pause / Resume / Cancel / Retry / Reveal / Remove.
5. Close the window and reopen it: active downloads come back as **Paused** with their progress and
   resume where they stopped.

Shortcuts: **Ctrl+N** new download · **Ctrl+F** search · **Space** pause/resume selected ·
**Delete** remove selected · **Esc** close dialog / clear selection / clear search.

Statuses: `Queued` → `Connecting` → `Downloading` → `Completed` / `Failed` / `Paused` / `Cancelled`
(failed, paused and cancelled jobs can be resumed or retried; partial files are kept for resume).

## Architecture

```
┌──────────────────────────── artery.exe (single process) ────────────────────────────┐
│                                                                                     │
│  UI thread (ui.app.Runner, 50 ms idle wait)          Worker pool (std.tasks.PoolTasks)│
│  ┌──────────────────────────────┐                    ┌─────────────────────────────┐ │
│  │ artery.ui_screen (pure)      │                    │ artery.engine.engine_main   │ │
│  │  draw(UiState) -> View<Msg>  │   Command (Mutex)  │  - drains command queue     │ │
│  │  update(UiState, Msg, Cmds)  │ ─────────────────▶ │  - starts up to max_active  │ │
│  │  on_snapshot(UiState)        │                    │  - reaps supervisors        │ │
│  └──────────────▲───────────────┘   Snapshot (Mutex) │  - 10 Hz metrics + publish  │ │
│                 │                                   │  - 2 s persistence          │ │
│  artery.ui ─────┘ (polls snapshot, pushes commands) └──────────────┬──────────────┘ │
│                                                                     │ fork / job      │
│                                                    ┌────────────────▼──────────────┐ │
│                                                    │ supervisor (1 per active job) │ │
│                                                    │  probe → plan → fan out       │ │
│                                                    └────────────────┬──────────────┘ │
│                                                                     │ fork / segment  │
│                                                    ┌────────────────▼──────────────┐ │
│                                                    │ seg_worker (HttpStream, 64 KB │ │
│                                                    │ chunks, write_at, retries)    │ │
│                                                    └───────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

The file map and contracts live in [`AGENTS.md`](AGENTS.md); the short version:

### Engine (`artery/engine.blood`)

- **Probe**: `GET` with `Range: bytes=0-0` and manual redirect following (up to 8 hops). `206` gives
  the total from `Content-Range` and marks the file resumable; `200` means the server ignores ranges
  → single-stream mode with `Content-Length` (or unknown length).
- **Plan** (`plan_segments`, pure and unit-tested): resumable files ≥ 1 MiB are split into
  `min(connections, total / 256 KiB)` contiguous ranges; otherwise one segment. Existing progress is
  reused on resume and capped to segment length.
- **Workers**: each segment opens its own HTTP stream with `Range: bytes=<start+done>-<end>` and
  `Accept-Encoding: identity`, writes 64 KiB chunks at absolute offsets, and reports progress under
  the core mutex. Transient failures retry up to 6 attempts with 250 ms → 4 s backoff; an idle read
  (1.5 s) lets the worker observe pause/cancel.
- **Cancellation**: each job carries a `cancel_gen`; Pause/Cancel/Remove bump it. Workers check it
  before every open and after every chunk (and on idle timeout), close their streams, and return —
  partial bytes stay in the file and in `segs[].done`.
- **Persistence**: `PersistState { settings, jobs, next_id }` is JSON-encoded and written via
  `Fs.write_atomic`. On load, `Downloading`/`Connecting` jobs become `Paused` and keep their segment
  map; `Queued` jobs auto-start. The file is re-validated on resume (exists, size == total) and
  restarted from zero if it was modified.
- **Metrics**: 100 ms tick computes per-job instant speed, EMA-smoothed speed (α = 0.2), ETA, total
  speed, peak, session bytes and a 60-sample history (one sample per 200 ms). Snapshots are published
  only when the version changes.

### UI (`artery/ui_theme.blood`, `artery/ui_screen.blood`, `artery/ui.blood`)

- `ui_screen` is a pure state machine: `UiState`, `Msg`, `draw`, `update`, `on_snapshot`,
  `take_commands`. It never touches the network, files, or the engine; it emits `model.Command`
  values and consumes `model.Snapshot` values.
- `ui_theme` holds the design tokens (zinc dark/light palettes, crimson accent `#dc2626`, emerald/
  amber/red status colors, radii, typography) and the widgets built directly on `ui.View` (cards,
  buttons, badges, progress bars, canvas icons, sparklines, inputs, segmented controls).
- `ui.blood` pumps `ui.app.Runner` turns, pushes pending commands into the shared queue, feeds fresh
  snapshots into `on_snapshot`, implements “Reveal in folder” (`explorer.exe /select,<path>` on
  Windows, `open -R` on macOS, `xdg-open` on Linux), and runs the native folder chooser
  (`artery/picker.blood` + `native/picker_*.c|.m`) when a dialog requests one.

### Blood APIs used

| Blood component | Used for |
| --- | --- |
| `pkg/ui` (`ui.View`, `ui.Style`, `ui.canvas`, `ui.TextField`, `ui.KeyIn`, …) | native retained UI rendering, input and focus |
| `ui.app.Runner` | multi-turn desktop event loop, timers (`Cmds.after`), focus, shortcuts |
| `pkg/http` (`HttpStream`, `ClientRequest`, `http.parse_url` / `resolve_location`) | streaming HTTPS, ranged GET, manual redirect following, TLS via `http.tls.Live` |
| `std.tasks` (`scope`, `fork`, `Task.join`, `PoolTasks`, `sleep`) | worker fan-out and engine loop |
| `std.sync` (`Shared<Mutex<T>>`, `Channel`, `Sink`) | engine state, command queue, completion channel |
| `std.json` + `std.sys.Fs.write_atomic` | persistent job table |
| `std.hash.Blake3` | integrity checks in the bench harness |
| `std.perf.now_ns`, `std.time.wall_ns` | monotonic ticks and wall-clock timestamps |

## Benchmarks

Measured on one host on 2026-12-25 (sequential runs, same network). `curl` = `curl -sL -o file <url>`
(single stream, no range splitting), Artery = `bench.exe <url> <connections>`. The test network was
the bottleneck (single-stream curl varied between 6 and 25 MB/s across runs), so read this as
parallel-scaling evidence, not a controlled lab result.

**`mirrors.edge.kernel.org/.../linux-6.11.tar.xz` — 146.9 MB**

| Downloader | Connections | Time | Avg speed |
| --- | --- | --- | --- |
| curl (single stream) | 1 | 10.72 s | 13.7 MB/s |
| Artery | 1 | 10.62 s | 13.1 MB/s |
| Artery | 4 | 7.62 s | 18.3 MB/s |
| Artery | 8 | 8.74 s | 16.0 MB/s |
| Artery | 16 | **6.95 s** | **20.1 MB/s** |
| Artery, second window (slower link) | 1 / 4 / 8 / 16 | 23.0 / 16.8 / 21.0 / **15.2 s** | 6.0 / 8.3 / 6.6 / **9.2 MB/s** |

→ 16 connections were **1.54× faster than single-stream curl** (6.95 s vs 10.72 s; 20.1 vs
13.7 MB/s) and **1.53× the 1-connection Artery speed** in the second window (9.2 vs 6.0 MB/s), with
byte-identical output (SHA-256 and BLAKE3 verified).

**Where parallel wins — and where it does not:** on per-connection-throttled mirrors the 16-way split
wins; on CDNs that already deliver full bandwidth per connection (GitHub releases) one connection is
optimal and matches `curl` (~3.3 s for 134 MB). Artery lets you pick 1/4/8/16 per download and
defaults to 8. Hetzner's speed test rate-limits concurrent connections (`HTTP 429` at 8); the engine
surfaces the error after bounded retries.

Full tables (all hosts, pause/resume/restart verification, footprint) are in
[`docs/BENCHMARKS.md`](docs/BENCHMARKS.md).

## Contributing

Read [`CONTRIBUTING.md`](CONTRIBUTING.md) (humans) and [`AGENTS.md`](AGENTS.md) (coding agents) first.
Before pushing:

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

### Roadmap

- **Linux x86_64 (coming soon)** — ✅ CI (`ubuntu-latest`) already builds `artery-linux` and passes
  `engine_tests` + `ui_tests`; remaining: `tar.gz` release package, real Wayland/X11 + Vulkan GUI
  run, `xdg-open` reveal check, default folders verified on a real distro.
- **macOS arm64 (coming soon)** — not verified yet: Metal UI host build, `open -R` reveal check,
  `.app` bundle / zip release package, default folders on Apple Silicon.
- **Engine** — `If-Range`/ETag resume validation, keep-alive connection reuse, proxy support,
  configurable retry policy, checksum verification after completion, queue priorities.
- **UI** — column sorting, multi-select + bulk actions, keyboard list navigation, queue reordering,
  more file-type glyphs.
- **Persistence** — schema version + migrations, crash-safe journaling, import/export of the queue.
- **Packaging** — winget/scoop manifests for Windows, automated benchmark host matrix.

See [`CONTRIBUTING.md`](CONTRIBUTING.md#where-to-help) for the full "where to help" table.

## Building from source

Requires **Blood `v0.0.23`** (the exact version used by CI) plus LLVM clang (`BLOOD_CC`). On
Windows:

```powershell
$env:PATH = "<blood>\bin;<llvm>\bin;$env:PATH"
$env:BLOOD_CC = "<llvm>\bin\clang.exe"
blood pkg lock
blood build artery.main -o artery.exe
```

Linux build steps (clang wrapper workaround for `pkg/ui`'s inline asm), entry points (`bench`,
`smoke`, `ui_preview`), tests and live checks are documented in
[`CONTRIBUTING.md`](CONTRIBUTING.md#build-test-and-run) and [`AGENTS.md`](AGENTS.md).

## Known limitations

- **Platforms**: Windows x64 is the tested, packaged target. Linux builds and passes tests in CI but
  has no release package and its Wayland/X11 GUI run is not verified; macOS is unverified.
- No HTTP/2 multiplexing (one TCP+TLS connection per segment, as IDM does), no proxy/auth/headers
  UI, no browser-extension integration.
- Resume assumes the remote file did not change (`ETag`/`Last-Modified` are not sent as `If-Range`;
  a changed size triggers a clean restart).
- No checksum verification in the app (the bench harness computes BLAKE3; the UI does not).

## License

[MIT + No Capture License (MITNC-1.1)](LICENSE) — MIT-style permissive terms for everyone except
Anthropic, PBC and other Excluded Parties, with text/data-mining rights reserved. License text by
The Shop: <https://github.com/the-shop/mitnc>. This is a source-available license, not OSI open
source; every copy or substantial portion must keep the copyright notice, the SPDX identifier and
the full license text.
