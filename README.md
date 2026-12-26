# Artery — a download manager written in Blood

<p align="center"><img src="assets/icon.png" width="96" alt="Artery icon"></p>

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
- **Queue & concurrency control** — `max_concurrent` downloads run at once (default 3); the rest
  wait in `Status.Queued` in FIFO order and a finished, failed or cancelled job frees its slot for
  the next queued one.
- **Global speed limit** — `speed_limit_kbps` (0 = unlimited) caps aggregate throughput across all
  segment workers with a shared rate window, so a 10 MiB file at `2000` KB/s completes in ~5 s
  regardless of connection count.
- **Per-task speed limit** — `Job.speed_limit_kbps` (KiB/s, 0 = none) paces a single job against
  its own rate window; the tighter of the global and per-task limits wins. Set it at add time
  (`speed_limit_kbps` in `POST /v1/add`, `--limit-kbps N`) or later with `POST /v1/speed`
  (`{"id":<n>,"kbps":<n>}`; 0 clears it).
- **Disk-space preflight** — before creating/truncating a destination file the engine checks the
  destination drive has `total + 64 MiB` free and fails the job with
  `Not enough disk space: need <size> free in <dir>` when it does not. `GET /v1/status` reports
  `free_space` for the default download folder.
- **SHA-256 verification** — `sha256` in `POST /v1/add` (or `--sha256 <hex>`) makes the engine hash
  the finished file; a mismatch fails the job with `checksum mismatch: expected <exp>, got <act>`
  and keeps the file on disk. The computed digest is exposed as `checksum` in `/v1/jobs` and
  `/v1/status` (HLS jobs skip verification).
- **Scheduler ("download later")** — `Job.start_at_ms` (epoch ms, `0` = now) holds a queued job
  until its start time; the supervisor re-checks queued jobs every tick (`job_ready`) and starts
  them when due and a slot is free. Set it at add time (`start_at_ms`, or `start_in` seconds in
  `POST /v1/add`, `--start-at <epoch_ms | +Nm>` in the CLI) or later on a queued job with
  `POST /v1/schedule {"id":<n>,"at_ms":<n>}` (`at_ms: 0` clears the schedule). `start_at_ms` is
  exposed in `/v1/jobs`. In the UI, **New download** has a **Start** row with `Now / +15 min /
  +1 hour / +6 hours` chips (the hint shows "Starts at <time>") that send `Command.AddChecked` with
  `start_at_ms`; a scheduled queued row reads **Scheduled**, and the inspector shows
  "Scheduled for <time>" with **Start now** and **Delay 1h** buttons (`Command.SetStartAt`).
- **History archive** — every job that ends in `Completed`, `Failed` or `Cancelled` is appended to
  `history.json` next to `state.json` (newest first, capped at 500, deduplicated by job id, survives
  `ClearCompleted` and app restarts). Entries keep id, url, file name, path, dir, bytes, status,
  error, timestamps, checksum, source and host. Read it with `GET /v1/history?limit=N` or
  `artery.exe --history [--limit N]` (UTC time, status, size, name, path/error); clear it with
  `POST /v1/history/clear` (the UI Clear-completed action does not touch history). The sidebar
  **LIBRARY → History** entry (with the archive count) opens the in-app **History** dialog: a
  search box (file name, host or status), status pills, host/size/finished time, error snippets for
  failed jobs, **Reveal** and **Download again** row actions, and an inline **Clear history**
  confirmation (`Clear N entries?` → `Command.ClearHistory`).
- **Categories (auto folders by type)** — `Settings.categories` is a list of `{name, extensions,
  dir}` rules. When a job is added **without an explicit destination** (`dir` empty — the UI "use
  default folder" path, `POST /v1/add` without `dir`, or the CLI without `--dir`), the first rule
  whose comma-separated `extensions` list matches the URL path extension or the explicit file name
  extension (case-insensitive, e.g. `"zip,rar,7z,tar,gz"`) picks the job's folder: an absolute
  `dir` is used as-is, a relative one is joined under `settings.dir`. An explicit `dir` always
  wins; rules with an empty `dir` or no extensions are ignored. The rules live in `state.json`
  (and are exposed by `GET /v1/status` under `settings`); the UI editor comes in a later wave.
- **Post-download reveal** — `Settings.open_folder_when_done` (default `false`): when a job reaches
  `Completed` (plain downloads and HLS), the engine reveals the finished file in the OS file
  manager (`artery.sys.reveal_file`; Windows-focused, best-effort) and logs a `reveal requested`
  event. `Settings.locale` (default `"en"`) and `Settings.accent` (default `0`) are persisted by the
  engine for the UI i18n/accent waves.
- **Expert controls in the UI** — Settings exposes max concurrent downloads (1/2/3/4/6/8), the
  global speed limit (Unlimited / 1 / 5 / 10 MB/s, with a hint that per-task limits are set per
  download), clipboard watch, shut down when done and one-click `artery://` protocol registration,
  plus a **Browser & diagnostics** card (paired extension, local API port/state, last API error).
  New download shows the destination volume's free space, an HLS hint for `.m3u8` links, a **Paste**
  button, multi-URL paste (one command per link, deduplicated, up to 100) and an in-app **Rakuten
  Drive LinkPicker**. Its collapsible **Advanced** section groups custom `Referer` / `User-Agent` /
  `Cookie` headers, an optional **SHA-256** expectation (64 hex characters, verified after the
  download) and a per-task **Speed limit** (Default / 1 / 5 / 10 MB/s); when any of those are set
  the UI sends `Command.AddChecked`. The list toolbar offers **Pause all**, **Resume all**,
  **Retry all failed** and **Clear completed**. The inspector shows a source chip (`Rakuten Drive` /
  `HLS`), the custom header names sent with the request, a visible error box for failed transfers,
  the computed **SHA-256** for completed jobs and a per-task **Limit** control (Off / 1 / 5 / 10
  MB/s, disabled for finished jobs) that emits `Command.SetSpeedLimit`; queued jobs also get
  **Start now** / **Delay 1h** scheduling controls.
- **Safe filenames & duplicate detection** — existing files and other jobs' reserved paths are never
  overwritten (`file.zip`, `file (1).zip`, `file (2).zip`, keeping the extension); re-adding a URL
  that is already queued, downloading or paused in the same folder is ignored.
- **CLI & single instance** — `artery.exe <url>` / `--add <url> [--dir <folder>] [--conns N]
  [--limit-kbps N] [--sha256 <hex>]` hands URLs to a running instance over the loopback API, or
  opens the UI and queues them when no instance is running; `--help` prints usage.
- **Robustness** — redirect following (signed CDN URLs; cookies kept on same-site hops), RFC 6266/5987
  `Content-Disposition` (`filename*`) and percent-decoded filenames with sanitization and collision
  suffixes, single-request streaming for single-use signed URLs and chunked responses without
  `Content-Length`, retries with backoff on `429`/`5xx`/early EOF, cooperative pause/cancel,
  single-stream fallback for servers without range support.
- **Browser integration** — local loopback API, MV3 extension (automatic pairing, download
  interception on by default, link-grabber popup, context menus) and the Rakuten Drive helper; see
  [Browser integration](#browser-integration-download-with-artery).
- **HLS streams** — `.m3u8` URLs (or any response with an HLS content type) are recorded
  segment-by-segment in parallel: master playlists pick the highest-bandwidth variant, `#EXT-X-MAP`
  init segments make fMP4 (`.mp4`), otherwise MPEG-TS (`.ts`), live playlists are re-fetched until
  `#EXT-X-ENDLIST` or cancel, and a default `AUDIO` rendition is saved as `<stem>.audio.m4a`/`.aac`.
- **Diagnostics** — JSONL request/job log (`artery.log`), `--doctor` OK/FAIL report, `--logs`,
  `--unpair` and a uniform API error envelope (`code`/`message`/`hint`).
- **Desktop UI** — sidebar filters, KPI strip with sparkline, download rows with inline actions,
  detail inspector with per-connection progress, New download / Settings / Rakuten Drive LinkPicker
  dialogs, toasts, status bar, dark + light themes.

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
`preview_toast.png`, `preview_dialog_empty.png`, `preview_picker.png` (generated headlessly by
`artery.ui_preview.*`).

## Usage

1. Run `artery.exe` (portable, no installer).
2. Press **Ctrl+N** (or **New download**), paste one or more URLs (newline/space separated — each
   becomes its own download; or click **Paste** to pull the first link from the clipboard), pick
   connections (1 / 4 / 8 / 16, default 8) and Start. Up to 3 downloads run at once by default; the
   rest queue. The destination row shows how much space is free on that volume, and `.m3u8` links
   get a small "HLS stream — recorded segment by segment (VOD or live)" hint. The **Start** row
   schedules the download with `Now` / `+15 min` / `+1 hour` / `+6 hours` chips (the hint reads
   "Starts at <time>" and the primary button becomes **Schedule download**). Expand **Advanced** to
   send custom `Referer`, `User-Agent` or `Cookie` headers, require a **SHA-256** (64 hex chars —
   an invalid digest shows a red hint and disables Start) or cap this download with a per-task
   **Speed limit** (Default = global cap, 1 / 5 / 10 MB/s); the dialog body scrolls while Advanced
   is open. A Rakuten Drive transfer link resolves in place and opens the **LinkPicker** (search,
   Select all / None, per-file checkboxes, selected size, Add N files) before anything is queued.
3. Files go to `%USERPROFILE%\Downloads\Artery`. Use the **Browse** button next to *Destination
   folder* (New download) or *Download folder* (Settings) to pick a folder with the native folder
   chooser instead of typing it. Queue state lives in `%LOCALAPPDATA%\Artery\state.json`.
4. Click a row to open the inspector: per-connection segment bars, transfer speed chart, metadata
   (source chip for Rakuten Drive / HLS, custom header names, the computed **SHA-256** once a
   completed job has one, and a visible error box when a transfer failed), Pause / Resume / Cancel /
   Retry / Open file / Show in folder / Remove. A compact **Limit** segmented control (Off / 1 / 5 /
   10 MB/s) sets or clears the job's per-task speed limit on the fly; it is disabled for completed,
   failed and cancelled jobs. For a **Queued** job, **Delay 1h** pushes its start out by an hour and
   a scheduled job shows "Scheduled for <time>" with **Start now**; the row itself reads
   **Scheduled** instead of "Waiting in queue". The list toolbar can **Pause all** active/queued
   jobs, **Resume all** paused/failed/cancelled jobs, **Retry all failed** and **Clear completed**
   rows (finished files stay on disk).
5. Open **Settings** to change max concurrent downloads, the global speed limit (shown as
   `limit N MB/s` in the status bar; the hint notes that per-task limits are set per download),
   theme, notifications, **Watch clipboard for links** (copying a new link opens New download
   prefilled), **Shut down PC when queue finishes** (only when the queue drains with at least one
   completed job and no failed jobs) and **Register artery:// links** (adds the `artery://` protocol
   handler for the current executable; Windows-focused). `open_folder_when_done` reveals finished
   files in the file manager, and `locale`/`accent` are persisted for the UI i18n/theme waves. The
   **Browser & diagnostics** card shows
   whether the browser extension is paired, whether the local API is listening (and on which port)
   and the last API error.
6. Open **History** in the sidebar **LIBRARY** section (the badge shows the archive count) to browse
   finished jobs newest first: status pill, file name, host, size and finished time, plus the error
   snippet for failed transfers. Filter with the search box (file name, host or status), use
   **Reveal** to show a file in its folder or **Download again** to re-queue it, and **Clear
   history** to wipe the archive (asks "Clear N entries?" inline first).
7. Close the window and reopen it: active downloads come back as **Paused** with their progress and
   resume where they stopped.

### Categories (auto folders by type)

Auto-folder rules live in `Settings.categories` in `state.json`
(`%LOCALAPPDATA%\Artery\state.json`). Each rule has `name`, `extensions` (comma-separated,
lowercase, without dots) and `dir` (a folder name relative to `settings.dir`, or an absolute path):

```json
{
  "settings": {
    "dir": "D:\\Downloads",
    "categories": [
      {"name": "Archives", "extensions": "zip,rar,7z,tar,gz", "dir": "Archives"},
      {"name": "Videos", "extensions": "mp4,mkv,avi,mov", "dir": "Media\\Videos"},
      {"name": "ISOs", "extensions": "iso,img", "dir": "E:\\ISOs"}
    ]
  },
  "jobs": [],
  "next_id": 1
}
```

With these rules, adding `https://example.com/a.ZIP` without a destination saves it to
`D:\Downloads\Archives\a.zip`, `clip.mkv` to `D:\Downloads\Media\Videos\clip.mkv`, `disk.iso`
to `E:\ISOs\disk.iso`, and an unmatched `notes.txt` to `D:\Downloads`. Explicit destinations
(New download "Folder", `POST /v1/add` with `dir`, `artery.exe --dir`) always win. Rules are
matched in order against the URL path extension first, then the explicit file name; the first
matching rule applies. `GET /v1/status` returns the current `settings` (including `categories`,
`open_folder_when_done`, `locale` and `accent`) so tools can inspect them.

Shortcuts: **Ctrl+N** new download · **Ctrl+F** search · **Space** pause/resume selected ·
**Delete** remove selected (asks before deleting partial files) · **Esc** close dialog / clear
selection / clear search.

Statuses: `Queued` → `Connecting` → `Downloading` → `Completed` / `Failed` / `Paused` / `Cancelled`
(failed, paused and cancelled jobs can be resumed or retried; partial files are kept for resume).

Command line: `artery.exe --help` lists all flags. `artery.exe https://example.com/file.zip` or
`artery.exe --add <url> [--dir <folder>] [--conns 1-16] [--limit-kbps N] [--sha256 <hex>]
[--start-at <epoch_ms | +Nm>]` queues the URL in the running instance through the loopback API and
exits, or starts the UI and queues it when no instance is running (`--limit-kbps` sets a per-task
speed limit, `--sha256` verifies the finished file, `--start-at` schedules the download: an
absolute epoch in milliseconds or `+Nm` for N minutes from now).
`artery.exe --install-native-host` / `--uninstall-native-host` register or remove the browser
native-messaging host (auto-launch); `artery.exe --native-host` runs that host on stdio (started by
Chrome/Firefox, not by hand). `artery.exe --history [--limit N]` prints the last N finished jobs
(default 20) from `history.json`
as `YYYY-MM-DD HH:MM:SS  Status  Size  name  -> path` (UTC, with the error in parentheses when
present). `artery.exe --api-only` runs the engine and local API with no window.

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
- **Plan** (`plan_segments` + `plan_chunks`, pure and unit-tested): resumable files ≥ 1 MiB are
  split into work-stealing chunks of `clamp(total / (connections × 8), 256 KiB, 8 MiB)` (at least
  one chunk per worker); smaller or non-resumable files use one segment. Existing progress is
  reused on resume and capped to segment length.
- **Adaptive chunked engine** (`chunk_worker`, `claim_chunk`): `connections` workers steal chunks
  from the shared segment list — each worker claims the next unfinished chunk that no other worker
  owns (a busy set prevents double writes), streams it with `Range: bytes=<start+done>-<end>` and
  `Accept-Encoding: identity`, writes 16–64 KiB pieces at absolute offsets and reports progress
  under the core mutex. A slow connection therefore only delays its current small chunk, never the
  tail of the file.
- **Endgame**: when every unfinished chunk is already owned by a worker and one has more than
  256 KiB left, `split_chunk` halves it — the owner keeps the first half (its next range request
  and writes are clamped to the new end) and an idle worker takes the second half, so all
  connections stay busy until the last bytes. Completed chunks are coalesced (`coalesce_segs`) when
  the job finishes so `state.json` stays small.
- **Workers**: transient failures retry up to 6 attempts with 250 ms → 4 s backoff; an idle read
  (1.5 s) lets the worker observe pause/cancel. `429`/`503`/`408` responses honor `Retry-After`
  (delta-seconds or an HTTP-date, capped at 30 s plus ≤ 150 ms jitter); `401`/`403`/`410` are
  terminal — the job fails fast with `HTTP <status>: <body snippet>` and is never retried.
- **Cancellation**: each job carries a `cancel_gen`; Pause/Cancel/Remove bump it. Workers check it
  before every open and after every chunk (and on idle timeout), close their streams, and return —
  partial bytes stay in the file and in `segs[].done`.
- **Persistence**: `PersistState { settings, jobs, next_id }` is JSON-encoded and written via
  `Fs.write_atomic`; the history archive is a separate `history.json` (`Vec<HistoryEntry>`, cap
  500, newest first) written whenever a job reaches a terminal state (2 s cadence and shutdown). On load, `Downloading`/`Connecting` jobs become `Paused` and keep their segment
  map; `Queued` jobs auto-start. The file is re-validated on resume (exists, size == total) and
  restarted from zero if it was modified. The probe's `ETag` (preferred) or `Last-Modified` and
  total are stored on the job; on resume they must match the new probe (`resume_valid`), otherwise
  the partial file is discarded and the download restarts from zero. Ranged resume requests send
  `If-Range: <etag|last-modified>`, and a `200` answer to a range request triggers the same clean
  restart.
- **Scheduler**: the loop only offers queued jobs to `next_to_start` when `job_ready(job, now_ms)`
  (status `Queued` and `start_at_ms == 0 || start_at_ms <= now_ms`), so a scheduled job waits in
  `Queued` and starts on the first tick after its time when a slot is free.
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

**Speed limit check:** `bench.exe https://proof.ovh.net/files/10Mb.dat 8 <out_dir> plain 1500 2000`
(10 MiB, 8 connections, global limit 2000 KB/s) completed in **6.3 s** with a steady-state
**1.9 MB/s** (theoretical minimum 5.1 s; the rest is probe/startup). Without a limit the same file
finishes in well under a second.

Full tables (all hosts, pause/resume/restart verification, footprint) are in
[`docs/BENCHMARKS.md`](docs/BENCHMARKS.md).

## Browser integration (Download with Artery)

Artery ships a local loopback API and a Manifest V3 browser extension so links and browser
downloads can be handed to Artery the way IDM does it — with the browser's cookies, referrer and
User-Agent attached so session-protected servers behave the same as in the browser.

### Local API

When Artery starts (GUI or `--api-only`) it listens on `127.0.0.1:17890` (or the next free port in
`17891..17899`) and writes the bound port and a per-run token to `api.json` next to `state.json`:

- Windows: `%LOCALAPPDATA%\Artery\api.json`
- macOS/Linux: `~/.artery/api.json`

```json
{"port":17890,"token":"0123456789abcdef0123456789abcdef"}
```

Endpoints:

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/v1/health` | none | `{"ok":true,"name":"artery","version":"0.1.0","port":<n>,"paired":<bool>,"active":<n>,"queued":<n>}` |
| `POST` | `/v1/pair` | extension origin (or `X-Artery-Extension-Id`) | Pair the browser extension; returns the current token + `"paired":"new"\|"known"` |
| `POST` | `/v1/unpair` | `X-Artery-Token` | Forget the paired extension (`paired.json`) |
| `GET` | `/v1/status` | `X-Artery-Token` | Paths, pairing, counts, jobs, `free_space`, `last_error`, last 30 log lines |
| `GET` | `/v1/jobs` | `X-Artery-Token` | `{"ok":true,"jobs":[...]}` (status, bytes, error, source, header names, checksum, speed_limit_kbps, start_at_ms) |
| `GET` | `/v1/logs?tail=N` | `X-Artery-Token` | Last `N` lines of `artery.log` (default 100, cap 500) |
| `POST` | `/v1/add` | `X-Artery-Token` | Enqueue a download; returns `201 {"id":0,"queued":true}`. Batch: `{"urls":[...]}` (same options for every URL) → `200 {"ok":true,"queued":<n>}` |
| `POST` | `/v1/cancel` | `X-Artery-Token` | Cancel a job by id: `{"id":<n>}` → `{"ok":true,"cancelled":true}` |
| `POST` | `/v1/pause` | `X-Artery-Token` | Pause a job by id: `{"id":<n>}` → `{"ok":true,"paused":true}` |
| `POST` | `/v1/resume` | `X-Artery-Token` | Resume a paused job by id: `{"id":<n>}` → `{"ok":true,"resumed":true}` |
| `POST` | `/v1/speed` | `X-Artery-Token` | Set a job's per-task speed limit: `{"id":<n>,"kbps":<n>}` (0 = unlimited) |
| `POST` | `/v1/schedule` | `X-Artery-Token` | Schedule/unschedule a queued job: `{"id":<n>,"at_ms":<epoch_ms>}` (`0` = start now) → `{"ok":true,"id":<n>,"start_at_ms":<ms>}` |
| `GET` | `/v1/history?limit=N` | `X-Artery-Token` | `{"ok":true,"history":[...]}` — finished jobs, newest first (default 100, cap 500) |
| `POST` | `/v1/history/clear` | `X-Artery-Token` | Clear the history archive → `{"ok":true,"cleared":true}` |
| `POST` | `/v1/resolve` | `X-Artery-Token` | Resolve a Rakuten Drive transfer link into its file catalog |

All errors share one envelope (with the usual HTTP status):

```json
{"ok":false,"error":{"code":"UNAUTHORIZED","message":"Not paired. Open the Artery extension popup and click Connect.","hint":"Is Artery running? Pair with POST /v1/pair or copy the token from api.json."}}
```

Codes: `UNAUTHORIZED` (401), `FORBIDDEN_ORIGIN` / `ALREADY_PAIRED` (403), `BAD_REQUEST` (400),
`NOT_FOUND` (404), `METHOD_NOT_ALLOWED` (405), `PAYLOAD_TOO_LARGE` (413),
`UNSUPPORTED_MEDIA_TYPE` (415), `INTERNAL` (500/502).

`POST /v1/add` body (`Content-Type: application/json`, at most 64 KiB):

```json
{
  "url": "https://example.com/file.zip",
  "filename": "optional-name.zip",
  "referrer": "https://example.com/page",
  "user_agent": "Mozilla/5.0 ...",
  "cookies": "session=abc; theme=dark",
  "headers": [{"name": "X-Api-Key", "value": "..."}],
  "dir": "optional destination folder",
  "connections": 8,
  "indices": [0, 3],
  "path": "optional catalog path or file name",
  "urls": ["optional", "batch of http(s) urls; url is ignored when non-empty"],
  "speed_limit_kbps": 0,
  "sha256": "optional 64-hex expected SHA-256; job fails with checksum mismatch on difference",
  "start_at_ms": 0,
  "start_in": 0
}
```

`start_at_ms` (epoch ms) schedules the job; `start_in` (seconds from now, max 31536000) is a
relative alternative that is ignored when `start_at_ms` is non-zero. Jobs with a future start time
stay `Queued` (and keep their FIFO position) until the engine's supervisor sees them due.

When `url` is a Rakuten Drive transfer link, `/v1/add` enqueues the selected catalog entries
(`indices`, 0-based, or `path`); at least one is required, so a link never expands to every file
by accident (`400` with code `BAD_REQUEST` and message `specify indices (or path)` otherwise).

`referrer`, `user_agent` and `cookies` become the `Referer`, `User-Agent` and `Cookie` request
headers; `headers` are added on top. Custom headers are sent on the probe and every segment request
(`Range` and `Accept-Encoding: identity` always win), and `Cookie`/`Authorization` are stripped when
a redirect crosses to a different host so credentials never leak to a third-party origin.

Security: the API binds to loopback only; the token must match exactly (`401` otherwise). An
`Origin` header, when present, must be a browser extension origin (`chrome-extension://` or
`moz-extension://`, `403` otherwise) so ordinary web pages cannot enqueue downloads. Requests
without `Origin` (curl, scripts) are allowed with a valid token. Cookies are never echoed back and
never written to the log.

### Auto-launch with a native messaging host (optional)

The extension can start Artery itself when you click **Download with Artery** and nothing is
listening. Run once (per user):

```bash
artery.exe --install-native-host
```

On Windows this writes `%LOCALAPPDATA%\Artery\native-host\com.artery.host.json` (Chrome/Edge/
Chromium/Brave, `allowed_origins` pinned to the extension's fixed ID) and
`com.artery.host-firefox.json` (Firefox, `allowed_extensions: ["artery@tethor.dev"]`), then registers
them under `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.artery.host`,
`HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.artery.host`,
`HKCU\Software\Chromium\NativeMessagingHosts\com.artery.host`,
`HKCU\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.artery.host` and
`HKCU\Software\Mozilla\NativeMessagingHosts\com.artery.host` (default value = manifest path). On
Linux/macOS it writes the same manifests into `~/.config/google-chrome/NativeMessagingHosts/`,
`~/.config/chromium/NativeMessagingHosts/`, `~/.mozilla/native-messaging-hosts/` (or the
`~/Library/Application Support/...` equivalents on macOS). `artery.exe --uninstall-native-host`
removes the manifests and registry keys.

How it works: when the extension cannot discover Artery it connects to `com.artery.host`
(`chrome.runtime.connectNative`) and sends `{"type":"launch"}`. `artery.exe --native-host` (the
stdio host Chrome starts) checks `api.json` + `/v1/health`; if Artery is already running it answers
`{"ok":true,"port":<p>,"paired":<bool>,"already":true}`, otherwise it starts `artery.exe` detached,
waits up to 10 s for `/v1/health` and answers `{"ok":true,"port":<p>,"paired":<bool>}`. The
extension then re-discovers and pairs. If the host is not installed the extension keeps the
"Artery is not running" error and its hint tells you to run `artery.exe --install-native-host`.
Security: the manifest pins the extension origin (`chrome-extension://<id>/`) and the host only
launches the local Artery executable and reports its loopback port/pairing state — it never accepts
URLs or file paths from the browser.

### Automatic pairing (no token copying)

The browser extension pairs itself: it discovers the API on `127.0.0.1:17890..17899` and calls
`POST /v1/pair` with `{name, version, extension_id}`. Artery approves the **first** extension
automatically and persists it in `paired.json` next to `state.json`:

```json
{"extension_id":"chrome-extension://<id>","name":"Artery Download Helper","version":"0.3.0","secret":"<32 hex>","paired_at_ms":1798248610719}
```

- Same extension id later (after an Artery restart, a browser restart or an extension reload) →
  approved again with `"paired":"known"` and the current per-run token.
- A different extension id while paired → `403 ALREADY_PAIRED` with a hint to run
  `artery.exe --unpair` (or **Reset pairing** in the extension options).
- `POST /v1/pair` requires an extension origin (`chrome-extension://<id>` or `moz-extension://<uuid>`);
  with no `Origin` header it only accepts `X-Artery-Extension-Id: <32 chars [a-p]>` (Chrome's
  extension id alphabet). Web origins (`https://...`, `null`) are rejected with `FORBIDDEN_ORIGIN`.
- The extension re-pairs automatically when a request returns `401` (token rotated by an Artery
  restart) or the connection fails (app restarted on another port).
- `api.json` still holds the per-run token for scripts and helpers (`tools/rakuten-drive.mjs`).

### Diagnostics (`--doctor`, `--logs`, `--unpair`)

Every request, pairing decision, add, job lifecycle event (queued → started → completed/failed, plus
requeues) and CLI handoff is appended as JSONL to `artery.log` next to `state.json` (rotated to
`artery.log.1` past 512 KiB). Tokens, cookies and `Authorization` values are never logged.

```powershell
.\artery.exe --doctor          # OK/FAIL report: API, pairing, counts, failed jobs, log tail; exit 1 on FAIL
.\artery.exe --logs --tail 50  # print the last 50 log lines
.\artery.exe --unpair          # reset pairing (via the running instance when present, always removes paired.json)
```

`--doctor` output looks like:

```
[OK] artery 0.1.0
[OK] state dir: C:\Users\<you>\AppData\Local\Artery
[OK] api.json: C:\Users\<you>\AppData\Local\Artery\api.json (port 17890)
[OK] api: http://127.0.0.1:17890 (paired: yes)
[OK] paired extension: Artery Download Helper (chrome-extension://<id>)
[OK] jobs: 1 completed, 0 failed, 0 active, 0 queued
[OK] log: C:\Users\<you>\AppData\Local\Artery\artery.log
  | {"ts":...,"level":"info","src":"engine","msg":"job completed","detail":{"id":1,"bytes":10485760,"elapsed_ms":2314}}
```

Typical fixes: `[FAIL] api: not reachable` → start `artery.exe` (or `artery.exe --api-only`);
`[FAIL] pairing` → open the extension popup and click **Connect**; `[FAIL] job …` → read the
error message in the log.

Headless mode (no window; useful for scripts and the extension):

```powershell
.\artery.exe --api-only
# stderr: API listening on http://127.0.0.1:17890 token=<hex>
#         api.json: C:\Users\<you>\AppData\Local\Artery\api.json
```

```bash
curl -s http://127.0.0.1:17890/v1/health
curl -s -X POST http://127.0.0.1:17890/v1/add \
  -H "X-Artery-Token: <token>" -H "Content-Type: application/json" \
  -d '{"url":"https://proof.ovh.net/files/10Mb.dat","user_agent":"ArteryTest/1.0"}'
```

### Browser extension

[`browser-extension/`](browser-extension/) is a plain MV3 extension (no build step):

1. Start Artery (`artery.exe` or `artery.exe --api-only`). Optionally run
   `artery.exe --install-native-host` once so the extension can start Artery by itself later
   (see [Auto-launch with a native messaging host](#auto-launch-with-a-native-messaging-host-optional)).
2. Open `chrome://extensions` (or `edge://extensions`), enable **Developer mode**, click
   **Load unpacked** and pick `browser-extension/` (the manifest pins a `key`, so the extension ID
   is fixed across unpacked installs and matches the native host manifest).
3. Click the toolbar icon → **Connect**. No token copying: the extension discovers the port and
   pairs automatically (the options page also connects on first open).

**Intercept browser downloads** is on by default: downloads the browser starts are cancelled and
handed to Artery with the session cookies, referrer and User-Agent attached. The popup shows the
connection status, the last handoff result, the intercept toggle and the **popup link grabber** —
it scans the active tab for downloadable links (archives, media, documents, installers,
`video`/`audio`/`img` sources and media resources seen by the browser), labels each one
**HLS / Video / Audio / Image / Archive / Document / File** with filter chips (**All / HLS / Video /
Audio / Files**), lets you tick the ones you want and queues them in one batch. A **Recent
handoffs** section keeps the last 20 handoffs (ok/fail, time, error tooltip, **Again** button).
Right-click a link → **Download with Artery**, or right-click the page → **Download all links on
page with Artery** (up to 50). Failures show a notification with the app's error message and hint.
See [`browser-extension/README.md`](browser-extension/README.md) for Firefox notes, troubleshooting,
permissions rationale and security details.

### Rakuten Drive helper (`tools/rakuten-drive.mjs`)

A transfer link such as `https://www.rakuten-drive.com/transfer/download/<KEY>` opens a
single-page app. Its per-file API works **without a browser session**: the helper queries the
transfer, lists files, asks for a signed CDN URL per file and posts that URL to Artery. The signed
CDN URLs support HTTP Range, so Artery downloads each file in parallel with multiple connections.
The page's bulk **Download ZIP** button is a different, chunked flow that needs the browser's
session cookies — use the extension's download interception for that one.

Requires Node 18+ (no dependencies):

```bash
node tools/rakuten-drive.mjs "https://www.rakuten-drive.com/transfer/download/<KEY>" --list
node tools/rakuten-drive.mjs "https://www.rakuten-drive.com/transfer/download/<KEY>" --add 1
node tools/rakuten-drive.mjs "https://www.rakuten-drive.com/transfer/download/<KEY>" --add "IMG_2024" --api http://127.0.0.1:17890 --token <hex>
node tools/rakuten-drive.mjs "https://www.rakuten-drive.com/transfer/download/<KEY>" --add all --json
```

`--list` prints the file count, total size and the first 20 files; `--add` accepts a 1-based index
(from `--list`), a case-insensitive name substring, or `all`. The port/token are read from `api.json`
unless `--api` / `--token` are given. Only download content you are entitled to.

### Rakuten Drive transfers (in-app)

Artery resolves Rakuten Drive transfer links itself (no browser session and no helper script
needed) through `artery/rakuten.blood`. A transfer link is queried through Rakuten's JSON API, the
file catalog is paginated 200 files at a time (up to 5000 entries), and each selected file gets a
fresh signed CDN URL from `/view` right before it is probed, so Artery downloads it with the normal
parallel ranged engine.

```bash
# Print the catalog summary (count, total size, first 20 files) and exit
.\artery.exe --resolve "https://www.rakuten-drive.com/transfer/download/<KEY>"

# Or use the loopback API: resolve, then pick 0-based indices
curl -s -X POST http://127.0.0.1:17890/v1/resolve \
  -H "X-Artery-Token: <token>" -H "Content-Type: application/json" \
  -d '{"url":"https://www.rakuten-drive.com/transfer/download/<KEY>"}'
# -> {"key":"...","total_files":1763,"total_size":20744367773,"expires_at":...,"files":[{"path":"...","size":...},...]}

curl -s -X POST http://127.0.0.1:17890/v1/add \
  -H "X-Artery-Token: <token>" -H "Content-Type: application/json" \
  -d '{"url":"https://www.rakuten-drive.com/transfer/download/<KEY>","indices":[0],"dir":"C:\\Downloads\\Artery"}'
# -> {"id":0,"queued":true,"count":1}
```

Passing a transfer link to `--add`/positionally without indices never queues every file: it prints
the catalog and a hint to use `indices` or `tools/rakuten-drive.mjs --add <index|all>`.

Jobs keep the transfer metadata (`Source.Rakuten { key, transfer_id, user_id, server, path, size }`)
in `state.json`, never the expiring signed URL, so a paused job re-resolves on resume. If a signed
URL expires while a job is running (HTTP 403/410), the engine re-resolves it and requeues the job
once (at most twice) and resumes from the preserved segment progress.

Expired or unknown keys return `404` with code `NOT_FOUND` and message `This transfer link has
expired or does not exist.`. The catalog is also exposed to the UI as `Snapshot.link_catalog` /
`link_catalog_error` / `link_catalog_url` via `Command.ResolveLink`, `Command.AddResolved` and
`Command.ClearCatalog`.

In the desktop UI, pasting a Rakuten Drive transfer link into **New download** and pressing
**Resolve transfer** shows a resolving state (`Resolving transfer…` with the buttons disabled) and
then opens the **LinkPicker** dialog: transfer title, file count and total size, expiry date, a
name/folder search box, Select all / None, per-file checkboxes with folder and size, the selected
count and size, and **Add N files**. **Add** emits `Command.AddResolved` with the chosen 0-based
indices (using the destination folder and connection count from Settings) followed by
`Command.ClearCatalog`; resolution errors show the message with **Retry** / **Close**, and
**Cancel** / **Esc** clears the catalog. No browser session or helper script is needed.

### Browser-assisted resolution (optional, Blood Browser)

Some landing pages only reveal their file URL after JavaScript runs or after a few clicks (SPA
transfer portals, "Download" → "Save to Computer" menus, ...). Artery rejects HTML pages as
non-files, so [`tools/blood-resolve.mjs`](tools/blood-resolve.mjs) drives a real browser session
through [Blood Browser](https://bloodbrowser.context.dev) (an independent headless browser with a
DevTools/CDP endpoint), captures the network responses and DOM links the page produces, and prints
or queues the direct file URLs it finds — with filename, size, referrer and the browser session
cookies Artery needs.

Blood Browser has no native Windows binary yet: install it on Linux/macOS/WSL
(`curl -fsSL https://raw.githubusercontent.com/context-dot-dev/blood-browser/main/install.sh | sh`)
or use the Docker image `ghcr.io/context-dot-dev/blood-browser`. On Windows the helper
auto-detects `~/.local/bin/blood-browser` inside WSL (or pass `--bb`); it needs Node 22+ (built-in
WebSocket) and has no npm dependencies. You can also attach to a listener you started yourself
(`blood-browser serve --cdp --port 9222`) with `--cdp 9222`.

```bash
# List the direct file URLs found while the page loads
node tools/blood-resolve.mjs "https://example.com/transfer/ABC123" --json

# Click through a JavaScript flow, then queue the files with Artery
node tools/blood-resolve.mjs "https://www.rakuten-drive.com/transfer/download/<KEY>" \
  --actions '[{"click":"text=Accept All Cookies"},{"click":"text=Download"},{"click":"text=Save to Computer"}]' \
  --add
# queued: rakuten-drive.zip -> HTTP 201
```

`--actions` is a JSON array of `{"click":"text=..."}` (or `"css=#id"` / `{selector}`),
`{"wait":1000}` / `{"wait":{"selector":"#ready"}}` / `{"wait":{"text":"..."}}`,
`{"fill":{"selector":"#q","value":"..."}}`, `{"eval":"..."}` and `{"navigate":"https://..."}`.
`--add` posts each candidate to `POST /v1/add` (`url`, `filename`, `referrer`, `user_agent`,
`cookies`); port/token come from `api.json` unless `--api` / `--token` are given.

Limitations: candidates include any direct file the page itself loads (images, media, assets), so
review the list before `--add`; Blood Browser's JS/DOM engine is still pre-alpha (heavy frameworks,
bot protection or reCAPTCHA gates may not render or may need extra `--actions`); on Windows the
browser runs in WSL/Docker and cannot reach Windows `127.0.0.1` pages (use the machine's LAN
address or serve the page inside WSL). `--bb` overrides the browser command, e.g.
`--bb "wsl -e ~/.local/bin/blood-browser"`.
## aria2-compatible JSON-RPC (AriaNg)

Artery exposes an aria2-style JSON-RPC 2.0 endpoint at `POST http://127.0.0.1:<port>/jsonrpc`, so
AriaNg and other aria2 clients can drive it (point AriaNg at `http://127.0.0.1:17890/jsonrpc` and
use the current token from `api.json` as the RPC secret):

```bash
curl -s -X POST http://127.0.0.1:17890/jsonrpc -H "Content-Type: application/json" -d '{
  "jsonrpc":"2.0","id":"1","method":"aria2.addUri",
  "params":["token:<token>",["https://proof.ovh.net/files/10Mb.dat"],{"dir":"C:\\Downloads\\Artery","split":"4","header":["Referer: https://example.com/"]}]
}'
# -> {"jsonrpc":"2.0","id":"1","result":"0000000000000001"}
curl -s -X POST http://127.0.0.1:17890/jsonrpc -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":"2","method":"aria2.tellStatus","params":["token:<token>","0000000000000001"]}'
```

- **Auth**: `X-Artery-Token: <token>` header, or aria2-style `"token:<token>"` as the first param
  (object params may carry `"token"`). Because the token is the credential and JSON-RPC never uses
  browser cookies, any `Origin` is accepted when the token matches (AriaNg runs on a web origin).
  A missing/wrong token returns a JSON-RPC error `{"code":1,"message":"Unauthorized"}`.
- **Methods**: `aria2.getVersion`, `aria2.addUri` (`dir`, `out`, `header` array of `"Name: value"`,
  `split` / `max-connection-per-server`, `referer`, `user-agent`), `aria2.tellStatus`,
  `aria2.tellActive`, `aria2.tellWaiting`, `aria2.tellStopped`, `aria2.getGlobalStat`,
  `aria2.pause`, `aria2.forcePause`, `aria2.unpause`, `aria2.remove`, `aria2.forceRemove`,
  `aria2.purgeDownloadResult`. `keys` filters are accepted and ignored (extra fields are returned).
- **Gids**: job ids formatted as 16 lowercase hex digits (`0000000000000001`); decimal ids and
  `0x`-hex are accepted on input. `aria2.addUri` returns the next expected gid (`max job id + 1`);
  the job shows up in `tellStatus`/`tellActive` once the engine picks it up.
- **Status mapping**: `Queued` → `waiting`, `Connecting`/`Downloading` → `active`, `Paused` →
  `paused`, `Completed` → `complete`, `Failed` → `error` (errorCode `12`, errorMessage = job error),
  `Cancelled` → `removed`. `purgeDownloadResult` maps to `ClearCompleted` (failed/cancelled rows
  stay until removed in the UI).
- **Batches & `system.multicall`** are supported; unknown methods return JSON-RPC `-32601`,
  malformed JSON returns `-32700` (HTTP 400).

## HLS / live streams

Artery records HLS (`.m3u8`) streams itself — pass the playlist URL to `--add`, the UI, the
extension popup or `POST /v1/add`:

```bash
curl -s -X POST http://127.0.0.1:17890/v1/add \
  -H "X-Artery-Token: <token>" -H "Content-Type: application/json" \
  -d '{"url":"https://cdn.example/live/index.m3u8","dir":"C:\\Downloads\\Artery"}'
```

- **Detection**: URL path ending in `.m3u8` (query/fragment ignored) or a probe response whose
  `Content-Type` is `application/vnd.apple.mpegurl`, `application/x-mpegurl` or `audio/mpegurl`.
- **Master playlists**: the highest-`BANDWIDTH` `#EXT-X-STREAM-INF` variant is used (first on ties).
  A default `AUDIO` rendition (`#EXT-X-MEDIA:TYPE=AUDIO,DEFAULT=YES`) is downloaded as a second
  file next to the video (`<stem>.audio.m4a` when it has an `#EXT-X-MAP`, else `<stem>.audio.aac`);
  other renditions (subtitles, alternate audio) are ignored.
- **Media playlists**: segments are downloaded in parallel (up to the job's `connections`, subject
  to `max_concurrent` and the global speed limit) into `<path>.hls/seg_N.part`, then concatenated
  in playlist order into the output file. `#EXT-X-MAP` init segments are prepended (fMP4 → `.mp4`);
  without a map the output is MPEG-TS (`.ts`). `#EXT-X-BYTERANGE` segments are fetched with `Range`.
  The output name comes from the playlist URL (`index.m3u8` → `index.mp4`/`index.ts`), with the
  usual collision suffixing (`index (1).ts`).
- **Live playlists** (no `#EXT-X-ENDLIST`): the playlist is re-fetched every `min(target/2, 3 s)`
  and new segments are downloaded as they appear, until `#EXT-X-ENDLIST` (then the job completes),
  the job is cancelled (then the segments recorded so far are concatenated and kept; status
  `Cancelled`) or a 6 hour cap is reached. Recording a live stream is cancelable with
  `POST /v1/cancel {"id":<n>}` (or Pause/Cancel in the UI).
- **Not supported**: encrypted playlists (`#EXT-X-KEY:METHOD=AES-128` / `SAMPLE-AES` fail with
  `encrypted HLS (METHOD=…) is not supported`), re-encoding/muxing, and `#EXT-X-DISCONTINUITY`
  remuxing (segments are concatenated as-is). HLS jobs are not resumable: resuming restarts the
  stream from the first segment. While recording, `total` stays `0` (unknown) and becomes the final
  byte count on completion.
- The extension's link collector flags `.m3u8` links with an `HLS` label in the popup.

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
- **Browser integration** — site-specific helpers on top of the local API, clipboard URL watching,
  and more transfer-site helpers like `tools/rakuten-drive.mjs`.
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

- **Platforms**: Windows x64 is the tested, packaged target. Linux builds and passes tests (the
  Linux/macOS CI jobs are paused behind the `ARTERY_CROSS_PLATFORM` repository variable while the
  engine stabilises) but has no release package and its Wayland/X11 GUI run is not verified; macOS
  is unverified.
- No HTTP/2 multiplexing (one TCP+TLS connection per segment, as IDM does) and no proxy/auth UI.
  Custom request headers in the UI are limited to `Referer`, `User-Agent` and `Cookie` (the local
  API accepts arbitrary headers).
- Clipboard watch polls the OS clipboard only while the app is running (about every 800 ms) and
  reacts to the first `http(s)://` URL in the text; `artery://` protocol registration is
  Windows-focused (other platforms report `Failed` in Settings). Shut down when done uses the OS
  power-off command and is skipped when any job failed.
- Resume validates the stored `ETag`/`Last-Modified` and total against the new probe and sends
  `If-Range` on ranged requests; a changed remote restarts from zero (servers that send no
  validators at all can only be checked by size).
- SHA-256 verification only covers plain HTTP(S) downloads (HLS jobs skip it). The New download
  dialog sends `sha256` / `speed_limit_kbps` for direct and multi-URL links; Rakuten LinkPicker
  selections (`AddResolved`) do not carry them (use the local API or set a per-task limit from the
  inspector afterwards).
- The per-task speed limit is a cooperative token-bucket-style window (1 s window); expect brief
  bursts at the start of a window rather than strict shaping. The UI offers the 0 / 1 / 5 / 10 MB/s
  presets; arbitrary values are available through the CLI (`--limit-kbps`) and `POST /v1/speed`.
- The New download **Start** chips offer `Now / +15 min / +1 hour / +6 hours` and **Delay 1h** adds
  one hour; arbitrary start times are available through `POST /v1/schedule`, `start_at_ms` /
  `start_in` in `POST /v1/add` and `--start-at` on the CLI. Scheduled times are displayed in UTC
  (`YYYY-MM-DD HH:MM`). The History dialog lists the newest 100 matching entries (the archive keeps
  up to 500; `GET /v1/history` and `--history` expose the rest).

## License

[MIT + No Capture License (MITNC-1.1)](LICENSE) — MIT-style permissive terms for everyone except
Anthropic, PBC and other Excluded Parties, with text/data-mining rights reserved. License text by
The Shop: <https://github.com/the-shop/mitnc>. This is a source-available license, not OSI open
source; every copy or substantial portion must keep the copyright notice, the SPDX identifier and
the full license text.
