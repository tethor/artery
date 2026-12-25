# Artery — a download manager written in Blood

Artery is a lightweight, native, multi-connection download manager (an IDM-class accelerator) built
entirely in [Blood](https://github.com/anomalyco/blood) `v0.0.23`, with a polished shadcn-style
desktop interface on Blood's own retained UI toolkit (`pkg/ui` + `ui.kit`).

- **Native binary, 3.4 MB**, zero runtime, zero GC, zero `unsafe`.
- **Parallel ranged downloads**: probes the URL (`GET Range: bytes=0-0`), splits the file into up to
  16 byte-range segments, streams them concurrently on OS worker threads, and writes at absolute
  offsets with `write_at` (one preallocated sparse file, no part-file concatenation).
- **Resume everywhere**: per-segment progress is persisted to JSON (`%LOCALAPPDATA%\Artery\state.json`)
  every 2 s and on exit. Pause, cancel, crash, or restart the app — the download resumes from the
  exact byte offset of every segment.
- **Robustness**: redirect following (incl. signed CDN URLs), `Content-Disposition` / percent-decoded
  filenames with Windows sanitization and collision suffixes, retry with exponential backoff on
  transient network errors, `429`/`5xx`, early EOF and short reads, cooperative cancellation with a
  per-job generation counter, and non-resumable-server fallback to a single stream.
- **Live metrics**: per-job and total speed (EMA), ETA, 60-sample speed history (sparkline + detail
  chart), peak speed, session bytes, per-connection segment bars.
- **Desktop UI**: sidebar filters, KPI strip, download rows with inline actions, detail inspector
  with per-connection progress, New Download / Settings dialogs, toasts, status bar, dark + light
  themes, keyboard shortcuts (`Ctrl+N`, `Ctrl+F`, `Esc`, `Space`, `Delete`).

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
| **Windows x64** (10/11, Direct3D 12) | ✅ **Available — v0.1.0** | [`artery-0.1.0-windows-x64.zip`](https://github.com/tethor/artery/releases/download/v0.1.0/artery-0.1.0-windows-x64.zip) — portable package (`artery.exe` + docs) · [`artery.exe`](https://github.com/tethor/artery/releases/download/v0.1.0/artery.exe) · [`SHA256SUMS.txt`](https://github.com/tethor/artery/releases/download/v0.1.0/SHA256SUMS.txt) |
| **Linux x86_64** | 🚧 **Coming soon** — compiles and passes all tests in CI | Build from source today (see [Build & run](#build--run)); prebuilt package + GUI runtime check on Wayland/X11 pending |
| **macOS arm64** | 🚧 **Coming soon** | Not verified yet — build from source with Blood 0.0.23 for macOS |

**Windows x64** is the current release: a single 3.4 MB native executable, no installer, no runtime
dependencies — unzip and run `artery.exe`. Verify the download with `SHA256SUMS.txt`
(`Get-FileHash artery.exe -Algorithm SHA256`).

**Linux and macOS packages are coming soon.** The engine and UI are portable Blood (`pkg/ui` ships
Wayland/X11 and Metal hosts); paths and reveal-in-folder already have non-Windows fallbacks
(`$HOME/.artery`, `$HOME/Downloads/Artery`, `xdg-open`, `open -R`).

Current Linux status: the `Linux build & tests` CI job (`ubuntu-latest`) installs Blood 0.0.23 +
clang + the UI host libraries, runs the 11 engine tests and 10 UI tests, type-checks the app and
builds `artery-linux` — **all green**. Still missing for a Linux package: a release tarball and a
real Wayland/X11 + Vulkan GUI run. macOS has not been verified yet. Track progress in the
[Platform issues](https://github.com/tethor/artery/issues?q=label%3Aplatform) or help with the
[Roadmap](#roadmap--where-to-help).

![Artery — main window](preview.png)
![Artery — light theme](preview_light.png)
![Artery — new download dialog](preview_dialog.png)

More screenshots: `preview_empty.png`, `preview_settings.png`, `preview_detail.png`,
`preview_toast.png`, `preview_dialog_empty.png`, and `app_shot.png` (the real app booting with the
live engine in headless D3D12).

## Build & run

Requires the Blood `v0.0.23` toolchain (this repo was built with the Windows x64 toolchain in
`.toolchain/`; any Blood 0.0.23+ install works).

```powershell
$env:PATH = "D:\Downloader\.toolchain\llvm\clang\bin;D:\Downloader\.toolchain\blood\bin;$env:PATH"
$env:BLOOD_CC = "D:\Downloader\.toolchain\llvm\clang\bin\clang.exe"
blood pkg lock
blood build artery.main -o artery.exe
.\artery.exe
```

**Building on Linux** (what CI does, see the `linux` job in `.github/workflows/ci.yml`):
Blood 0.0.23's clang invocation passes `-fno-gnu-inline-asm`, but `pkg/ui`'s Linux host uses
`__asm__` for its `.deplibs` section, so wrap clang in `BLOOD_CC` to strip that flag:

```sh
sudo apt-get install -y clang libwayland-dev libxkbcommon-dev libx11-dev libxcb1-dev \
  libxcb-randr0-dev libharfbuzz-dev libfreetype-dev libfontconfig1-dev libdbus-1-dev libvulkan-dev
curl -sSL https://github.com/anomalyco/blood/releases/download/v0.0.23/blood-0.0.23-linux-x86_64.tar.gz \
  | tar -xz -C /tmp/blood && export PATH="/tmp/blood:$PATH"
cat > /tmp/blood-cc <<'SH'
#!/bin/sh
i=1; n=$#
while [ $i -le $n ]; do a=$1; shift; [ "$a" != "-fno-gnu-inline-asm" ] && set -- "$@" "$a"; i=$((i+1)); done
exec clang "$@"
SH
chmod +x /tmp/blood-cc && export BLOOD_CC=/tmp/blood-cc
blood build artery.main -o artery-linux
```

Other entry points:

| Entry | Purpose |
| --- | --- |
| `artery.main` | The app (engine + desktop UI) |
| `artery.bench.main` | Engine CLI: `bench.exe <url> [conns] [dir] [plain\|pause\|restart] [pause_ms]` |
| `artery.smoke.main` | Headless end-to-end smoke: UI state machine → `Command.Add` → engine → completed row + toast |
| `artery.ui_preview.main` (+ `.empty`, `.dialog`, `.dialog_empty`, `.settings`, `.light`, `.detail`, `.toast`) | UI previews with rich demo data |

Headless render of any UI entry (used for visual verification):

```powershell
.\artery.exe --headless-render app_shot.png --frames 20
```

## Tests

```powershell
blood test artery/engine_tests.blood   # 11 pure tests: URL/file parsing, path helpers, segment planner
blood test artery/ui_tests.blood       # 10 headless interaction tests: dialog, filters, search, actions, settings
```

Live verification performed during development (see `bench.exe`):

| Check | Result |
| --- | --- |
| 146.9 MB `linux-6.11.tar.xz` via 8 connections | Completed; BLAKE3 `318e8e57…f451` identical to a fresh `curl` download (SHA-256 `55d2c6c0…` matches `curl`) |
| Pause at 2.7 s (3.99 MB) → Resume | Completed, same hash |
| Pause → engine shutdown → engine restart → Resume | Job restored `Paused` with exact byte count (`3469922/146900704`), resumed to completion, same hash |
| 10 MB `proof.ovh.net` through the UI state machine (`smoke.exe`) | `Status.Completed 10485760/10485760`, toasts: “Added to queue”, “Download complete” |
| Real app headless boot (`artery.exe --headless-render`) | Renders empty state with live engine snapshot; 26 quads, 50 text runs; D3D12 submit p50 ≈ 0.20 ms/frame |
| Real app live launch (`artery.exe`) | Window loop stayed alive for the full 6 s probe (exit 124 from timeout, no trap) |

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

### Engine (`artery/engine.blood`)

- **Probe**: `GET` with `Range: bytes=0-0` and manual redirect following (up to 8 hops). A `206`
  yields the total from `Content-Range` and marks the file resumable; a `200` means the server
  ignores ranges → single-stream mode with `Content-Length` (or unknown length).
- **Plan** (`plan_segments`, pure and unit-tested): resumable files ≥ 1 MiB are split into
  `min(connections, total / 256 KiB)` contiguous ranges; otherwise one segment. Existing progress is
  reused on resume and capped to segment length.
- **Workers**: each segment opens its own HTTP stream with `Range: bytes=<start+done>-<end>` and
  `Accept-Encoding: identity`, writes 64 KiB chunks at absolute offsets, and reports progress under
  the core mutex. Transient failures retry up to 6 times with 250 ms → 4 s backoff; an idle read
  (1.5 s) lets the worker observe pause/cancel.
- **Cancellation**: each job carries a `cancel_gen`; Pause/Cancel/Remove bump it. Workers check it
  before every open and after every chunk (and on idle timeout), close their streams, and return —
  partial bytes stay in the file and in `segs[].done`.
- **Persistence**: `PersistState { settings, jobs, next_id }` is JSON-encoded and written with
  `Fs.write_atomic`. On load, `Downloading`/`Connecting` jobs become `Paused` and keep their segment
  map; `Queued` jobs auto-start. The file is re-validated on resume (exists, size == total) and
  restarted from zero if it was modified.
- **Metrics**: 100 ms tick computes per-job instant speed, EMA-smoothed speed (α = 0.2), ETA, total
  speed, peak, session bytes and a 60-sample history (one sample per 200 ms). A snapshot is published
  only when the version changes.

### UI (`artery/ui_theme.blood`, `artery/ui_screen.blood`, `artery/ui.blood`)

- `ui_screen` is a pure state machine: `UiState`, `Msg`, `draw`, `update`, `on_snapshot`,
  `take_commands`. It never touches the network, files, or the engine; it emits `model.Command`
  values and consumes `model.Snapshot` values.
- `ui_theme` holds the design tokens (zinc dark/light palettes, crimson accent `#dc2626`, emerald/
  amber/red status colors, radii, typography) and reusable primitives (cards, buttons, badges,
  progress bars, canvas icons, sparklines).
- `ui.blood` pumps `ui.app.Runner` turns, pushes pending commands into the shared queue, feeds fresh
  snapshots into `on_snapshot`, and implements “Reveal in folder” via `explorer.exe /select,<path>`.

## Benchmarks (measured on this machine, 2026-12-25)

Same host, same network, sequential runs; `curl` = `curl -sL -o file <url>` (single stream, no
range splitting), Artery = `bench.exe <url> <connections>`. Network throughput to these mirrors
varied between runs (see caveat), so treat the table as an indication of parallel scaling, not a
controlled lab result.

**`https://mirrors.edge.kernel.org/pub/linux/kernel/v6.x/linux-6.11.tar.xz` — 146.9 MB**

| Downloader | Connections | Time | Avg speed | Peak (EMA) |
| --- | --- | --- | --- | --- |
| curl (single stream) | 1 | 10.72 s | 13.7 MB/s | — |
| Artery run 1 | 1 | 10.62 s | 13.1 MB/s | 25.6 MB/s |
| Artery run 1 | 4 | 7.62 s | 18.3 MB/s | 73.8 MB/s |
| Artery run 1 | 8 | 8.74 s | 16.0 MB/s | 44.6 MB/s |
| Artery run 1 | 16 | **6.95 s** | **20.1 MB/s** | 45.6 MB/s |
| Artery run 2 (slower network window) | 1 / 4 / 8 / 16 | 23.0 / 16.8 / 21.0 / **15.2 s** | 6.0 / 8.3 / 6.6 / **9.2 MB/s** | — |

→ 16 parallel connections reached **1.54×** the single-stream `curl` speed in run 1 and **1.52×**
the 1-connection Artery speed in run 2, with byte-identical output.

**Other hosts**

| Host / file | curl single | Artery 1 conn | Artery 2–4 conns | Artery 8–16 conns | Notes |
| --- | --- | --- | --- | --- | --- |
| GitHub release asset, 134.3 MB | 3.21 s | 3.32 s | 4.01 s (4) | 5.42 s (8), 5.30 s (16) | GitHub's CDN throttles per connection; parallel gives no benefit, single stream matches curl |
| Hetzner `100MB.bin` | 3.84 s | 5.57 s | 4.00 s (2), 7.56 s (4) | 429 at 8 | Server rate-limits concurrent connections; engine surfaces `HTTP 429` after retries |
| `proof.ovh.net/10Mb.dat` | — | — | 2.4–2.5 s (4) | — | Used for smoke/pause tests |

**Footprint**

| Metric | Value |
| --- | --- |
| `artery.exe` size | 3.38 MB (statically includes UI, D3D12/DirectWrite host, TLS roots) |
| UI frame cost (headless D3D12, 1200×780 @2×) | main preview: 79 quads, 111 text runs, 233 strokes; GPU submit p50 ≈ 0.18 ms/frame |
| Idle UI wakeups | Runner idle wait 50 ms; engine loop 40 ms; metrics tick 100 ms |
| Worker threads | `std.tasks.PoolTasks` (OS thread pool, width = CPU count) |

Caveat: the test network here was the bottleneck (single-stream curl fluctuated between 6 and
25 MB/s across runs). On a per-connection-throttled link the engine's 16-way split is the win; on
CDNs that already deliver full bandwidth per connection (GitHub) a single connection is optimal —
Artery lets you pick 1/4/8/16 per download and defaults to 8.

## Research notes — Blood community & ecosystem (X / GitHub)

Blood is created by Kit Langton ([@kitlangton](https://x.com/kitlangton), Anomaly) and open-sourced
at [anomalyco/blood](https://github.com/anomalyco/blood) (site: [blood-lang.org](https://blood-lang.org)).

What the community is building / saying (X search, Dec 2026):

- **@kitlangton — “first blood”** (2w): “a programming language called blood. Faster than rust, a
  powerful type system, all the power of effect systems, metaprogramming, zero-cost worktrees,
  semantic merging, sqlite-stored content-addressable code.” — <https://x.com/kitlangton/status/2131179770339836297>
- **Self-hosting the compiler** (3d): “the best way to prove blood out was to self-host the compiler
  and see if that would speed things up … the flywheel began spinning.” — <https://x.com/kitlangton/status/2135472602982600947>
- **LLVM backend** (1mo): “you can write programs 100% in blood. This is the LLVM backend. It's
  pretty snappy.” — <https://x.com/kitlangton/status/2119668198891213068>
- **blood lens** (1mo): “a little tui for exploring blood projects, written in blood.” — <https://x.com/kitlangton/status/2119667786230480976>
- **Ambition** (1mo): “most of anomaly's software rewritten in blood within 6 months time.” — <https://x.com/kitlangton/status/2119140999624904888>
- **Effect / agents discussion**: John A. De Goes, “Does Your Coding Agent Need Its Own Programming
  Language?” — <https://x.com/jdegoes/status/2126322477395562615>; Joel Hooks podcast chat with Kit — <https://x.com/joelhooks/status/2125669675216629846>
- **Account**: [@blood_lang](https://x.com/blood_lang) · First hands-on review:
  <https://www.bitdoze.com/blood-programming-language>

Projects/parts of the Blood repo that accelerated Artery (all first-party, no third-party code):

| Blood component | Used for |
| --- | --- |
| `pkg/ui` + `ui.kit` (button, badge, card, dialog, field, segments, switch, tabs, progress, toast, empty_state) | shadcn-style native widgets |
| `ui.app.Runner` | multi-turn desktop event loop, timers (`Cmds.after`), focus, keyboard shortcuts |
| `pkg/http` (`HttpStream`, `ClientRequest`, `http.parse_url` / `resolve_location`) | streaming HTTPS, ranged GET, manual redirect following, TLS via `http.tls.Live` |
| `std.tasks` (`scope`, `fork`, `Task.join`, `PoolTasks`, `sleep`) | worker fan-out and engine loop |
| `std.sync` (`Shared<Mutex<T>>`, `Channel`, `Sink`) | engine state, command queue, completion channel |
| `std.json` + `std.sys.Fs.write_atomic` | persistent job table |
| `std.hash.Blake3` | integrity checks in the bench harness |
| `std.perf.now_ns`, `std.time.wall_ns` | monotonic ticks and wall-clock timestamps |

Notes from the integration: `ui.desktop`'s Windows C source uses `__asm__`, which the MSVC-target
build rejects, so “Reveal in folder” is implemented with `explorer.exe /select,<path>` through
`std.sys.Process` instead; `pkg/http` `HttpStream` does not follow redirects, so Artery resolves
`Location` itself (needed anyway to pin the final CDN URL for segment requests).

## Repository layout

```
artery/
  model.blood        Shared contract: Status, Settings, DownloadView, SegmentView, Snapshot, Command
  engine.blood       Download engine: probe, segment planner, workers, retries, persistence, metrics
  engine_tests.blood Pure unit tests (no network, no fs) — 11 tests
  ui_theme.blood     Design tokens (dark/light), canvas icons, styled primitives, formatters
  ui_screen.blood    Pure UI state machine: UiState, Msg, draw, update, on_snapshot, take_commands
  ui_tests.blood     Headless interaction tests — 10 tests
  ui_preview.blood   Preview entries with demo data (headless PNG renders)
  ui.blood           Runner wiring: pumps ui.app.Runner, bridges Snapshot/Command, explorer reveal
  main.blood         Entry point: boots engine on a worker task, then runs the UI
  bench.blood        Engine CLI: benchmark + pause/resume/restart verification (prints BLAKE3)
  smoke.blood        Headless end-to-end: UI state machine -> Command.Add -> engine -> toasts
package.blood        Blood package manifest (deps: ui, ui.app, http, http.tls)
package.lock         Verified dependency lock
AGENTS.md            Contract for coding agents: architecture rules, Blood gotchas, definition of done
CONTRIBUTING.md      Human + agent contribution guide, labels, testing expectations
.github/workflows/   ci.yml, ai-review.yml, agent-commands.yml, pr-autopilot.yml, automerge.yml, release.yml
```

## Contributing

Read [`CONTRIBUTING.md`](CONTRIBUTING.md) (humans) and [`AGENTS.md`](AGENTS.md) (coding agents) first.
Short version:

1. Branch from `main` (`feat/…`, `fix/…`, `docs/…`), Conventional Commits, one logical change per PR.
2. Run before pushing: `blood check artery/main.blood`, `blood test artery/engine_tests.blood`,
   `blood test artery/ui_tests.blood`, `blood build artery.main -o artery.exe`, and
   `artery.exe --headless-render ci-shot.png --frames 12`. CI runs the same on `windows-latest`.
3. Open the PR with the template. The autopilot labels it (`size/*`, `area/*`), welcomes first-time
   contributors, runs an AI review when configured, and squash-merges it once CI is green and the
   PR is approved / owner-authored (or labeled `automerge`).

### How the PRs manage themselves (GitHub + agents)

No third-party app or paid bot is required — everything is in `.github/workflows/`:

| Workflow | Trigger | What it does |
| --- | --- | --- |
| `ci.yml` | push to `main`, every PR, manual | Installs Blood 0.0.23 + clang on `windows-latest`, runs `blood pkg lock`, engine tests, UI tests, type-check, release build, headless UI render; uploads `artery.exe` and the screenshot |
| `pr-autopilot.yml` | `pull_request_target`, review submitted | Path/size labels (`area/engine`, `area/ui`, `area/tests`, `area/docs`, `area/ci`, `size/*`), one-time welcome comment for newcomers, marks owner PRs `automerge`; a `changes_requested` review adds `needs-changes` and blocks auto-merge, an `approved` review clears it |
| `ai-review.yml` | PR opened/synchronized, manual | Runs an AI reviewer (OpenAI Codex Action, read-only sandbox, `AGENTS.md` as contract), posts/updates one review comment with a verdict, and sets/clears `needs-changes` accordingly |
| `agent-commands.yml` | PR comment `/agent …` (owner/collaborator) | `/agent review`, `/agent explain`, `/agent tests` (runs the Blood checks on Linux and reports), `/agent fix` (edits the PR branch, verifies, commits and pushes), or any custom read-only instruction |
| `automerge.yml` | CI completion, `/merge` comment | Squash-merges green PRs that are owner-authored or labeled `automerge`, with no `needs-changes` / `do-not-merge` labels and not drafts; deletes the branch and comments; `/merge` by a maintainer clears blockers and queues the merge |
| `release.yml` | tag `v*` | Builds `artery.exe`, packages `artery-windows-x64.zip` + `SHA256SUMS.txt`, publishes the GitHub release |

The agent loop: a PR gets an AI review → `REQUEST_CHANGES` adds `needs-changes` → a maintainer
comments `/agent fix` → the agent edits, runs the Blood checks, pushes a commit → CI and the review
re-run → `APPROVE` clears the label → `automerge` merges when CI is green. To enable the AI parts,
add an `OPENAI_API_KEY` repository secret (Settings → Secrets and variables → Actions → New
repository secret). Without it, CI, triage, labels and `/merge` still work; `/agent` replies that the
agent is not configured. The reviewer is the official `openai/codex-action@v1`; swap in any other
agent action (Gemini CLI, Copilot, etc.) in `ai-review.yml` / `agent-commands.yml` if you prefer.

> **Workflow-file PRs:** `GITHUB_TOKEN` cannot merge a PR that modifies `.github/workflows/*`
> (GitHub App restriction). When that happens the automerge job comments the reason and adds
> `needs-manual-merge` instead of failing silently. To let it merge those PRs automatically, add an
> optional `AUTOMERGE_TOKEN` secret — a fine-grained PAT with **Contents**, **Pull requests** and
> **Workflows** write access. Dependabot PRs can also be merged with `@dependabot merge` in a comment.

> **Note for forks:** since December 2026 GitHub blocks `pull_request_target` in public repositories
> by default, which makes `pr-autopilot.yml` fail at startup with `startup_failure`. This repository
> has a repository Actions policy allowing the event (Settings → Actions → Policies, or
> `POST /repos/{owner}/{repo}/actions/policies` with a `restrict_action_events` rule that includes
> `pull_request_target`). The triage job never checks out or executes PR code — it only reads PR
> metadata through the API. If you fork Artery and do not want that policy, switch the triage
> trigger to `workflow_run` on `CI` or drop the workflow; nothing else depends on it.

### Roadmap — where to help

- **Engine**: `If-Range`/ETag resume validation, keep-alive connection reuse, proxy support,
  per-job speed history in snapshots, configurable retry policy, checksum verification after
  completion, scheduler/queue priorities.
- **UI**: column sorting, multi-select + bulk actions, keyboard list navigation, per-row tooltips,
  queue reordering, more file-type glyphs.
- **Persistence**: schema version + migrations, crash-safe journaling, import/export of the queue.
- **Platforms**:
  - **Linux x86_64 (coming soon)** — ✅ CI job (`ubuntu-latest`) already builds `artery-linux` and
    passes `engine_tests` + `ui_tests`; remaining: `tar.gz` release package, real Wayland/X11 +
    Vulkan GUI run, `xdg-open` reveal check, default folders (`$HOME/Downloads/Artery`,
    `$HOME/.artery`) verified on a real distro.
  - **macOS arm64 (coming soon)** — not verified yet: Metal UI host build, `open -R` reveal check,
    `.app` bundle / zip release package, default folders (`~/Downloads/Artery`, `~/.artery`) on
    Apple Silicon.
  - Cross-platform packaging polish and platform-specific release notes.
- **Benchmarks**: automated host matrix, CSV output, comparison harness against `curl`.
- **Packaging**: winget/scoop manifests, portable zip with README, release notes automation.

Open an issue with the **Feature request** template (or comment on an existing one) to claim a
topic — the autopilot labels it and helps scope it.

## License

[MIT + No Capture License (MITNC-1.1)](LICENSE) — MIT-style permissive terms for everyone except
Anthropic, PBC and other Excluded Parties, with text/data-mining rights reserved. License text by
The Shop: <https://github.com/the-shop/mitnc>. This is a source-available license, not OSI open
source; every copy or substantial portion must keep the copyright notice, the SPDX identifier and
the full license text.

## Known limitations

- **Platform support:** Windows x64 is the tested, packaged target (v0.1.0). Linux x86_64 and
  macOS arm64 builds are coming soon — the code is portable Blood and the reveal/default-path
  fallbacks are in place, but CI, packaging and a platform test pass are not done yet.
- No HTTP/2 multiplexing (one TCP+TLS connection per segment, as IDM does), no proxy/auth/headers
  UI, no scheduling, no browser-extension integration.
- Resume assumes the remote file did not change (`ETag`/`Last-Modified` are not sent as `If-Range`;
  a changed size triggers a clean restart).
- No CRC/checksum verification in the app (the bench harness computes BLAKE3; the UI does not).
