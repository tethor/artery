# Engine and UI architecture

Artery is one native process: a worker-pool engine plus a desktop UI on Blood's retained `pkg/ui` toolkit. The file map and contracts live in [`AGENTS.md`](../AGENTS.md); this document explains how the pieces fit.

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
│                                                                     │ fork / chunk    │
│                                                    ┌────────────────▼──────────────┐ │
│                                                    │ chunk_worker (HttpStream,     │ │
│                                                    │ 16–64 KB pieces, write_at)    │ │
│                                                    └───────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

## Engine (`artery/engine.blood`)

- **Probe:** `GET` with `Range: bytes=0-0` and manual redirect following (up to 8 hops). `206` gives the total from `Content-Range` and marks the file resumable; `200` means the server ignores ranges → single-stream mode with `Content-Length` (or unknown length). An HLS content type or `.m3u8` URL selects the HLS path.
- **Plan** (`plan_segments` + `plan_chunks`, pure and unit-tested): resumable files ≥ 1 MiB are split into work-stealing chunks of `clamp(total / (connections × 8), 256 KiB, 8 MiB)` (at least one chunk per worker); smaller or non-resumable files use one segment. Existing progress is reused on resume and capped to segment length.
- **Adaptive chunked engine** (`chunk_worker`, `claim_chunk`): `connections` workers steal chunks from the shared segment list — each worker claims the next unfinished chunk that no other worker owns (a busy set prevents double writes), streams it with `Range: bytes=<start+done>-<end>` and `Accept-Encoding: identity`, writes 16–64 KiB pieces at absolute offsets and reports progress under the core mutex. A slow connection only delays its current small chunk, never the tail of the file.
- **Endgame:** when every unfinished chunk is owned and one has more than 256 KiB left, `split_chunk` halves it — the owner keeps the first half (its next range request and writes are clamped to the new end) and an idle worker takes the second half, so connections stay busy until the last bytes. Completed chunks are coalesced (`coalesce_segs`) when the job finishes so `state.json` stays small.
- **Retries and HTTP policy:** transient failures retry up to 6 attempts with 250 ms → 4 s backoff; an idle read (1.5 s) lets the worker observe pause/cancel. `429`/`503`/`408` honor `Retry-After` (delta-seconds or HTTP-date, capped at 30 s plus ≤150 ms jitter); `401`/`403`/`410` are terminal — the job fails fast with `HTTP <status>: <body snippet>` and is never retried.
- **Cancellation:** each job carries a `cancel_gen`; Pause/Cancel/Remove bump it. Workers check it before every open and after every chunk (and on idle timeout), close their streams and return — partial bytes stay in the file and in `segs[].done`.
- **Persistence:** `PersistState { settings, jobs, next_id }` is JSON-encoded and written via `Fs.write_atomic`; the history archive is a separate `history.json` (`Vec<HistoryEntry>`, cap 500, newest first) written whenever a job reaches a terminal state (2 s cadence and shutdown). On load, `Downloading`/`Connecting` jobs become `Paused` and keep their segment map; `Queued` jobs auto-start.
- **Resume validation:** the probe's `ETag` (preferred) or `Last-Modified` and total are stored on the job; on resume they must match the new probe (`resume_valid`), otherwise the partial file is discarded and the download restarts from zero. Ranged resume requests send `If-Range: <etag|last-modified>`, and a `200` answer to a range request triggers the same clean restart.
- **Scheduler:** the loop only offers queued jobs to `next_to_start` when `job_ready(job, now_ms)` (status `Queued` and `start_at_ms == 0 || start_at_ms <= now_ms`), so a scheduled job waits in `Queued` and starts on the first tick after its time when a slot is free.
- **Disk space and checksum:** before creating/truncating a destination file the engine checks `total + 64 MiB` free on the destination volume and fails clearly when it does not fit. `sha256` is verified after a plain HTTP(S) job completes; a mismatch fails the job and keeps the file.
- **Categories and reveal:** when a job has no explicit destination, `Settings.categories` rules pick a folder by extension (absolute `dir` as-is, relative under `settings.dir`); `open_folder_when_done` reveals the finished file. Explicit `dir` always wins.
- **Metrics:** a 100 ms tick computes per-job instant speed, EMA-smoothed speed (α = 0.2), ETA, total speed, peak, session bytes and a 60-sample history (one sample per 200 ms). Snapshots are published only when the version changes.

## UI (`artery/ui_theme.blood`, `artery/ui_screen.blood`, `artery/ui.blood`)

- `ui_screen` is a pure state machine: `UiState`, `Msg`, `draw`, `update`, `on_snapshot`, `take_commands`. It never touches the network, files, or the engine; it emits `model.Command` values and consumes `model.Snapshot` values.
- `ui_theme` holds design tokens (zinc dark/light palettes, five accent schemes, emerald/amber/red status colors, radii, typography) and widgets built directly on `ui.View` (cards, buttons, badges, progress bars, canvas icons, sparklines, inputs, segmented controls).
- `ui_screen` also owns the pure English/Español string table (`t`, `i18n_keys`), accent selection, and the Settings categories editor; the engine persists `Settings.categories`, `open_folder_when_done`, `locale` and `accent`.
- `ui.blood` pumps `ui.app.Runner` turns, pushes pending commands into the shared queue, feeds fresh snapshots into `on_snapshot`, implements “Reveal in folder” (`explorer.exe /select,<path>` on Windows, `open -R` on macOS, `xdg-open` on Linux), and runs the native folder chooser (`artery/picker.blood` + `native/picker_*.c|.m`).
- `artery/api.blood` is the loopback transport; request routing, pairing decisions, payload validation and JSON builders are pure and unit-tested. `artery/native_host.blood` is the native-messaging stdio host used for browser auto-launch.

## Blood APIs used

| Blood component | Used for |
| --- | --- |
| `pkg/ui` (`ui.View`, `ui.Style`, `ui.canvas`, `ui.TextField`, `ui.KeyIn`, …) | native retained UI rendering, input and focus |
| `ui.app.Runner` | multi-turn desktop event loop, timers (`Cmds.after`), focus, shortcuts |
| `pkg/http` (`HttpStream`, `ClientRequest`, `http.parse_url` / `resolve_location`) | streaming HTTPS, ranged GET, manual redirect following, TLS via `http.tls.Live` |
| `std.tasks` (`scope`, `fork`, `Task.join`, `PoolTasks`, `sleep`) | worker fan-out and engine loop |
| `std.sync` (`Shared<Mutex<T>>`, `Channel`, `Sink`) | engine state, command queue, completion channel |
| `std.json` + `std.sys.Fs.write_atomic` | persistent job table and history archive |
| `std.hash.Blake3` | integrity checks in the bench harness |
| `std.perf.now_ns`, `std.time.wall_ns` | monotonic ticks and wall-clock timestamps |

## HLS path

`artery/hls.blood` holds pure playlist parsers and variant/audio selection; `run_hls_job` downloads media segments in parallel, concatenates them in order and handles live re-fetch. See [HLS.md](HLS.md) for the supported/unsupported matrix.

## Related documents

- [API.md](API.md) — loopback API, pairing, diagnostics, native messaging, JSON-RPC.
- [CLI.md](CLI.md) — every flag and example.
- [BROWSER.md](BROWSER.md) — extension, interception, site adapters, Blood Browser helper.
- [HLS.md](HLS.md) — HLS and live recording.
- [BENCHMARKS.md](BENCHMARKS.md) — measured throughput, pause/resume and footprint.
- [COMPETITIVE.md](COMPETITIVE.md) — comparison with Rayburst, AB Download Manager and Gopeed.
