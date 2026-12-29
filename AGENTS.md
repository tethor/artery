# AGENTS.md — working on Artery with a coding agent

This file is the contract for **any** coding agent (Codex, OpenCode, Copilot, Cursor, Gemini CLI, or
a human driving one) that opens a PR against this repository. The PR Autopilot workflows read the
same rules when reviewing.

## What this project is

Artery is a native, multi-connection download manager (IDM-class) written 100% in
[Blood](https://github.com/anomalyco/blood) `v0.0.23` with Blood's own retained UI toolkit
(`pkg/ui`). One process: a worker-pool engine plus a 60 fps-capable D3D12 desktop UI.

```
artery/
  model.blood        Shared contract: Status, Settings (max_concurrent, speed_limit_kbps, ...), Header, DownloadView, SegmentView, Snapshot, Command
  engine.blood       Download engine: probe, segment planner, FIFO scheduler, global speed limit, filename dedupe, duplicate URLs, workers, retries, persistence, metrics
  api.blood          Local loopback HTTP API (127.0.0.1:17890..17899; /v1/health, /v1/pair, /v1/unpair, /v1/status, /v1/jobs, /v1/logs, /v1/add, /v1/resolve) + CLI handoff client
  pairing.blood      Persistent extension pairing (paired.json): origin/id validation + pair_decision
  log.blood          JSONL diagnostics log (artery.log, 512 KiB rotation), json_escape, log_line, tail
  cli.blood          Pure CLI parser: Gui | ApiOnly | Add | Resolve | Logs | Doctor | Unpair | Help | HeadlessRender
  rakuten.blood      Rakuten Drive transfer adapter: URL/JSON parsers, catalog fetch (query + paginated list), signed /view URLs, binary http_get_bytes
  hls.blood          HLS playlists: master/media parsers, variant/audio pick, URI resolution, output naming
  rpc.blood          aria2-compatible JSON-RPC 2.0 (/jsonrpc): auth, gid formatting, method dispatch, batch/multicall
  native_host.blood  Browser native-messaging host: stdio framing, manifests, install/uninstall, launch/ping handling
  engine_tests.blood Pure unit tests for engine helpers, CLI parsing, API validation and Rakuten parsing (no network, no fs)
  ui_theme.blood     Design tokens (dark/light palettes), canvas icons, styled primitives, formatters
  ui_screen.blood    Pure UI state machine: UiState, Msg, draw, update, on_snapshot, take_commands
  ui_tests.blood     Headless interaction tests (ui.Scene + FakeShell)
  ui_preview.blood   Preview entry points with rich demo data (headless PNG renders)
  ui.blood           Runner wiring: pumps ui.app.Runner, bridges Snapshot/Command, reveal + picker
  picker.blood       Native folder chooser wrapper (Windows SHBrowseForFolderW, macOS NSOpenPanel,
                     Linux zenity/kdialog) behind the `artery.picker.PickerSys` extern service
  sys.blood          Native desktop integration wrapper (open/reveal file, open URL, clipboard,
                     shutdown, artery:// protocol registration, file hashing, free disk space)
                     behind `artery.sys.SysNative`
  sys_tests.blood    Pure unit tests for `first_url` / `protocol_arg` and hash algo ids/lengths
  sys_smoke.blood    Smoke check for clipboard FFI, file hashing (test vectors), free space and
                     URL helpers (`artery.sys_smoke.main`)
  main.blood         Entry point: boots engine on a worker task, then runs the UI
native/              C/ObjC FFI sources: folder picker (picker_win.c, picker_mac.m, picker_linux.c),
                     desktop integration (sys_win.c, sys_mac.m, sys_linux.c) and portable
                     streaming hashing (hash.c: SHA-256/512, SHA-1, MD5, 64 KiB chunks)
assets/              App icon: icon.svg (source), icon.png (512), icon-256.png (256), icon.ico (256 PNG)
  bench.blood        Engine CLI: benchmark + pause/resume/restart verification (prints BLAKE3)
  smoke.blood        Headless end-to-end: UI state machine -> Command.Add -> engine -> toasts
browser-extension/   MV3 browser extension (background.js, hook.js, content.js, options.html/js, README): handoff + interception
tools/               Helper scripts (Node, no deps): rakuten-drive.mjs resolves Rakuten transfer links to /v1/add;
                     blood-resolve.mjs drives Blood Browser (CDP) to resolve JS/SPA landing pages into direct
                     file URLs for /v1/add (tests: blood-resolve.test.mjs, `node --test`)
docs/                Reference docs: API.md (loopback API, pairing, JSON-RPC), CLI.md (all flags),
                     BROWSER.md (extension, site adapters, Blood Browser helper), HLS.md,
                     ENGINE.md (engine/UI architecture), BENCHMARKS.md, COMPETITIVE.md
package.blood        Blood package manifest (deps: ui, ui.app, http, http.tls)
package.lock         Verified dependency lock (commit changes when deps change)
```

The root `package.blood` declares the `blood_artery_*` FFI symbols and per-platform `Link` entries for
`native/`. `ui_screen` stays pure: a Browse click sets `UiState.browse_request: Option<BrowseTarget>`;
`ui.blood` calls `artery.picker.pick_folder(...)` and feeds the result back with
`artery.ui_screen.apply_browse(mut state, picked)`. Desktop integration (`artery/sys.blood`) uses the
same ABI conventions: strings cross as UTF-8 (`const uint8_t*` + length), booleans return `i32` 0/1,
and `blood_artery_clipboard_text` writes into a caller buffer and returns its byte length (0 empty,
<0 error); the Blood wrapper copies it into an owned `str`. `blood_artery_hash_file` uses the same
pattern (lowercase hex + NUL, returns hex length, `out_cap >= 129`); `blood_artery_free_space`
returns `u64` free bytes (0 on error).

Rakuten Drive links stay in-app: `ui_screen` emits `Command.ResolveLink` for a single Rakuten
transfer URL, opens `DialogKind.LinkPicker` when `Snapshot.link_catalog_url` matches the resolving URL
(or shows `link_catalog_error`), and emits `Command.AddResolved` + `Command.ClearCatalog` when the
user confirms the selection. `artery/ui_preview.blood` exposes a `picker` preview
(`artery.ui_preview.picker.main`, `preview_picker.png`).

`main.blood` provides `artery.sys.SysNative` alongside `PickerSys`; `ui.blood` performs all native
effects (reveal/open, clipboard read for Paste and clipboard watch, protocol registration, shutdown,
destination free space) and feeds results back through pure hooks: `apply_browse`,
`apply_pasted_url`, `on_clipboard`, `apply_protocol`, `apply_free_space`, plus one-shot request
flags (`free_request`, `reveal_request`, `open_request`, `paste_request`, `protocol_request`,
`shutdown_request`) and timer messages (`Msg.Tick`, `Msg.ClipboardPoll`) armed from the runner loop.
The New download dialog requests `free_request` on open and whenever the folder changes; `ui.blood`
calls `artery.sys.free_space(path)` and returns the bytes (0 hides the hint).

Checksum, per-task limits and HLS hints stay in `ui_screen`: `is_hls_url`, `parse_sha256` /
`sha256_valid` / `sha256_invalid`, `free_space_label`, `detail_limit_choice`. `add_cmd_for` emits
`Command.AddChecked` when `sha256`, `speed_limit_kbps` or `start_at_ms` is set (headers still
included), otherwise `AddRequest` / `Add`; the detail inspector's Limit segmented control emits
`Command.SetSpeedLimit` for active/paused/queued jobs and is disabled for terminal jobs; completed
jobs with `DownloadView.checksum` show a SHA-256 row. `ui_theme.segmented` takes a `disabled` flag.

i18n, accents and the categories editor also stay pure in `ui_screen`:
- **i18n**: `t(locale, key)` / `tf(locale, key, "{name}", value)` / `replace_all` with `t_en` and
  `t_es` tables; `norm_locale` maps `es*` → `"es"` and anything else → `"en"` (unknown keys return
  the key, Spanish misses fall back to English). `i18n_keys()` lists every key for tests. All draw
  and toast strings go through `t(s.locale, ...)`; engine error messages stay as sent.
- **Accents**: `ui_theme.accent_tokens(dark, index)` / `accent_spec` define 5 schemes (Crimson
  `#dc2626`, Azure `#2563eb`, Emerald `#047857`, Amber `#b45309`, Violet `#7c3aed`; hover/pressed
  per dark/light, soft tint, on-accent ink, focus ring, accent text) and `palette(dark, accent)`
  takes the index. `relative_luminance(hex)` / `contrast_ratio(a, b)` verify WCAG ratios (white on
  accent ≥ 4.5:1 for every scheme). `UiState.accent` mirrors `settings.accent`; the Settings
  swatches (`Msg.SetAccent`) emit `UpdateSettings` immediately with `build_settings`.
- **Categories editor**: pure `parse_category_extensions` (trims, strips dots, lowercases, dedupes),
  `validate_category_rule` (returns "" or an error key), `unique_category_name`,
  `add_category_rule`, `update_category_rule`, `remove_category_rule`, `category_rule_label`.
  `UiState.set_categories` is the working list; the Settings `Categories` section is collapsible,
  lists rules with Edit/Remove, opens an inline form (`Msg.CatAdd` / `CatEdit` / `CatSave` /
  `CatCancel`, folder Browse via `BrowseTarget.CatDir`) and persists on Apply through
  `UpdateSettings`. `Msg.SetLang` / `Msg.SetAccent` also emit `UpdateSettings` right away.

History and scheduling also stay pure in `ui_screen`: `filter_history`, `history_counts`,
`history_time_label` (UTC `YYYY-MM-DD HH:MM`), `history_clear_prompt`, `start_offset_ms`,
`new_start_at_ms`. `DialogKind.History` (`draw_history_dialog`) lists `Snapshot.history` with
search, Reveal (via `reveal_request`), Download again (`Command.Add`) and an inline clear
confirmation (`history_confirm` → `Command.ClearHistory`). Wall-clock time is never read inside
`ui_screen`: `ui.blood` samples `std.time.wall_ns()` (`std.sys.Clock`) at startup, on every fresh
snapshot and when `UiState.wall_request` is set (opening New download, picking a Start chip,
selecting a row) and feeds it through `apply_wall_now`; `Msg.NewStart` stores a chip index and
`SubmitNew` passes `new_start_at_ms(s)` into `AddChecked.start_at_ms`. Queued rows read
"Scheduled" when `start_at_ms > 0`; the detail inspector shows "Scheduled for <time>" with
**Start now** (`SetStartAt at_ms: 0`) and **Delay 1h** (`SetStartAt at_ms: wall_now_ms + 3_600_000`).

Rules of the architecture:

1. **`model.blood` is the shared contract.** Change it only with a matching update in both the
   engine and the UI; bump nothing else.
2. **`ui_screen.blood` is pure.** No `needs`, no filesystem, no network, no shared memory. It
   emits `artery.model.Command` and renders `artery.model.Snapshot`.
3. **`engine.blood` owns all I/O.** Network, files, persistence, clocks. It never imports UI code.
4. **`ui_theme.blood` owns visual tokens.** Do not hard-code colors/sizes in `ui_screen.blood`.
5. `ui.blood` is the only place that talks to both sides.

## Toolchain & commands

Blood `v0.0.23` + LLVM clang are required. On a dev machine:

```powershell
$env:PATH = "D:\Downloader\.toolchain\llvm\clang\bin;D:\Downloader\.toolchain\blood\bin;$env:PATH"
$env:BLOOD_CC = "D:\Downloader\.toolchain\llvm\clang\bin\clang.exe"
```

On CI the same layout comes from `blood-0.0.23-windows-x86_64.zip` plus the runner's clang
(`BLOOD_CC`). Always run these before opening a PR:

```powershell
blood pkg lock                              # only if package.blood changed
blood check artery/main.blood               # whole-program type/ownership check
blood test artery/engine_tests.blood        # 88 pure tests, < 10 s
blood test artery/ui_tests.blood            # 38 headless UI interaction tests, < 10 s
blood build artery.main -o artery.exe       # release build (must succeed)
.\artery.exe --headless-render ci-shot.png --frames 12   # UI must render without trapping
```

Optional live checks (need internet; not part of CI):

```powershell
blood build artery.bench.main -o bench.exe
.\bench.exe https://mirrors.edge.kernel.org/pub/linux/kernel/v6.x/linux-6.11.tar.xz 16
.\bench.exe <url> 8 .bench-out pause 2500     # pause/resume; prints BLAKE3
.\bench.exe <url> 8 .bench-out restart 2500   # pause -> engine restart -> resume
.\bench.exe <url> 8 .bench-out plain 1500 2000  # global speed limit: 2000 KB/s
blood build artery.smoke.main -o smoke.exe
.\smoke.exe https://proof.ovh.net/files/10Mb.dat 4
```

Visual iteration on the UI:

```powershell
blood build artery.ui_preview.main -o preview.exe
.\preview.exe --headless-render preview.png --frames 8
```

Then **look at the PNG** (agents with image input: read the file) and fix clipping, contrast,
alignment or overflow before claiming the UI is done.

## Blood v0.0.23 survival notes (things that cost us time)

- No `let mut`: locals are mutable; parameters are read borrows unless `mut`/`move`.
- No `as` casts: `x.to_u64()`, `x.to_f64()`, `x.to_i64()`.
- `str` concatenation: `"${a}b$c"` or `std.text.push(mut s, x)`; `+` does not work on strings.
- Slices `s[a..b]` are views: `.clone()` before storing/returning them.
- `std.text.find` / `rfind` **fail** with `NotFound` (they do not return `Result`):
  `let i = std.text.find(s, "x") catch { _ => s.len() }`.
- Fallible calls: `expr catch { e => fallback }`, `try expr` (turns into `Result`), `match try expr { .Ok(v) => ..., .Err(e) => ... }`, or `?` inside a `fails { E }` function. A `catch` arm
  must produce the success type; use `match try ...` when you need `return`/`break`.
- `match` on enum variants uses leading dots: `.Some(v)`, `.Ok(x)`, `.Downloading`.
- Namespaces are fully qualified: `artery.model.Snapshot`, never `model.Snapshot`.
- Linear values (`Task`, `Shared`, `Mutex`, `Channel`, `Sink`, `HttpStream`, `CancelSource`, `Fd`)
  must be consumed on every path: `.join()`, `Shared.release_*`, `Channel.into_vec`, `Sink.release`,
  `HttpStream.close`, `Fs.close_quiet`.
- `fork { ... }` must be inside a `scope { ... }` block, and its `Task` must be joined/cancelled
  before that scope exits. Inside a fork, get handles with `core.share()` / `done_sink.share()` on
  captured bindings — never move a linear outer local into the fork.
- `Vec` of linear values: `Vec.new_linear<T>()`, `push_linear`, `pop_linear`, and consume the vec
  with `drain_with { move t => ... }`.
- Arithmetic traps on overflow (checked): use `.wrapping_mul()` / `.wrapping_add()` for hashes.
- `@derive(std.Json)` requires every nested field type to also implement `Json`; there is no skip
  attribute, so runtime-only fields are still serialized (reset them on load).
- `std.text.show(x)` renders enum/struct values for debug output.
- The UI does not use `ui.kit`; it builds its primitives directly over `ui.View` in
  `artery.ui_theme` (`v.col`, `v.row`, `v.stack`, `v.style`, `v.canvas`, `v.text_box`, `v.on_click`,
  `v.key`, ...).
- UI dialogs use `overlay: true, blocks_input: false` with a click-absorbing backdrop because
  `blocks_input: true` overlays did not show in headless D3D12 captures.
- `ui.desktop` fails to link on MSVC targets (`__asm__` in `desktop_win.c`); do not re-add it.
  "Reveal in folder" uses `explorer.exe /select,<path>` through `std.sys.Process`.
- `HttpStream` does not follow redirects and does not decompress: send `Accept-Encoding: identity`
  and resolve `Location` yourself (`http.parse_url` + `http.resolve_location`).
- **Linux builds:** Blood 0.0.23 passes `-fno-gnu-inline-asm` to clang, which breaks `pkg/ui`'s
  Linux host (it uses `__asm__` for `.deplibs`). CI wraps clang in `BLOOD_CC` to strip that flag
  (see the `linux` job in `.github/workflows/ci.yml`); reuse that wrapper locally. Blood's Linux
  tarball extracts `blood`/`blood-dev` at the archive root (no `bin/` dir). The Linux Vulkan
  renderer needs `wgpu-native` v29 (`wgpu-linux-x86_64-release.zip`) unpacked into `/usr/local`;
  CI installs it. Without it the build still succeeds and tests pass, but the binary prints
  `built without the wgpu-native v29 renderer` and cannot open a window or render PNGs.
- **Cross-platform packaging:** one `package.blood` covers all targets — its `ffi` block already
  has `windows`, `macos` and `linux` `Link` entries with the matching `native/` sources; there are
  no per-platform package files. Each OS binary must be built on that OS: `.github/workflows/release.yml`
  runs `windows-latest`, `ubuntu-latest` (bundles `libwgpu_native.so`, rpath `$ORIGIN`) and
  `macos-latest` (ad-hoc codesign) jobs, then a `publish` job writes `SHA256SUMS.txt` and creates
  or updates the release. `workflow_dispatch` with a `tag` input rebuilds all assets for an
  existing release.

## Engineering rules

- **Correctness first, then speed.** Every behavior change needs a test in `engine_tests.blood`
  (pure) or `ui_tests.blood` (headless interaction). Live network tests belong in `bench`/`smoke`,
  not in `blood test`.
- **No new dependencies** unless the PR explains why the standard library / `pkg/http` / `pkg/ui`
  cannot do it. Never commit `.toolchain/`, binaries, or build caches.
- **Keep the binary small** (currently ~3.4 MB): prefer std over new FFI.
- **No unsafe**, no blocking I/O on the UI thread, no file/network access inside `ui_screen.blood`.
- **Persistence is a public contract**: `state.json` must stay backward compatible — add fields with
  defaults, never rename/remove existing ones. `Job.headers` (custom request headers) is persisted
  and defaults to `[]` for older state files.
- **The loopback API (`artery/api.blood`) is a public contract**: `GET /v1/health`,
  `POST /v1/pair`, `POST /v1/unpair`, `GET /v1/status`, `GET /v1/jobs`, `GET /v1/logs`,
  `POST /v1/add` and `POST /v1/resolve` are consumed by `browser-extension/` and
  `tools/rakuten-drive.mjs`; `api.json` (`{"port":<n>,"token":"<hex>"}`) sits next to `state.json`.
  Keep token + Origin allowlist + body cap checks in the pure `validate_add`/`route` helpers and
  cover changes in `engine_tests.blood`.
- **Uniform API errors**: every error body is `{"ok":false,"error":{"code","message","hint"}}`
  built by `error_body`/`error_response`. Never echo tokens or cookie values. `/v1/pair` is the
  only unauthenticated write endpoint: it requires an extension origin (`chrome-extension://<id>`
  or `moz-extension://<uuid>`) or `X-Artery-Extension-Id: <32 chars [a-p]>` when `Origin` is absent;
  first extension wins, the same id re-pairs (`paired: "known"`), another id gets `403
  ALREADY_PAIRED`. Pairing lives in `paired.json` (`artery/pairing.blood`); the token stays per-run.
- **Logging & diagnostics**: `artery/log.blood` appends JSONL to `artery.log` (rotated to `.1` at
  512 KiB) from the API (`request`, `add accepted`, `pair`, `listening`, `shutdown`), the engine
  (`engine started/stopped`, `job queued/started/completed/failed/requeued`, `catalog ...`) and the
  CLI. Log header names only, never values. `--doctor` prints OK/FAIL checks and exits 1 on FAIL;
  `--logs [--tail N]` prints the tail; `--unpair` resets pairing via the running instance when
  present and always removes `paired.json`. `Snapshot.api_port`/`api_online`/`paired_extension`/
  `last_api_error` mirror API state for the UI (all defaulted).
- **Custom headers**: `Command.Add` keeps its old shape (no headers); `Command.AddRequest` carries
  `Vec<Header>`. `Range` and `Accept-Encoding: identity` are always applied after custom headers,
  and `redirect_headers` strips `Cookie`/`Authorization` only when a redirect crosses sites
  (same registrable domain, e.g. `a.sendycloud.com` -> `b.sendycloud.com`, keeps them).
- **Filenames & non-resumable responses**: `effective_file_name(explicit, disposition, url)` resolves
  the saved name (explicit name -> RFC 6266/5987 `Content-Disposition` with `filename*` -> URL
  basename with an extension -> `download.bin`). `probe` keeps the open response stream for a
  non-resumable `200` (single-use signed URLs, chunked responses without `Content-Length`) and
  `run_job` streams it directly instead of requesting the URL a second time.
- **Scheduler & speed limit**: the engine loop starts queued jobs with `next_to_start(queued_ids,
  running, settings.max_concurrent)` (FIFO, `max_concurrent` authoritative; `max_active` is kept in
  sync for older state files). `max_concurrent` and `speed_limit_kbps` are `Settings` fields
  (edited in the Settings dialog); `speed_limit_kbps` is enforced by
  `throttle_delay_ns` over a shared rate window in `Core` (`rate_start_ns`/`rate_bytes`), slept
  outside the core mutex.
- **Filename safety & duplicates**: `dedupe_name(name, taken)` is pure and tested; `run_job` picks
  the destination via `choose_path` (other jobs' reserved paths + existing files on disk) and
  re-checks/reserves under the core lock before publishing the plan. `find_duplicate(jobs, url,
  dir)` (same URL + normalized dir in Queued/Connecting/Downloading/Paused) makes `.Add` and
  `.AddRequest` ignore re-adds.
- **CLI**: `artery/cli.blood` is pure (`parse_cli_args`, `usage_text`); `artery/main.blood` handles
  `--help`, `--api-only`, `--add`/positional URLs (`handoff_to_running` POSTs to a live instance, or
  the UI starts and queues them), `--dir`, `--conns`, `--resolve <url>` (prints a Rakuten Drive
  catalog and exits), and passes `--headless-render`/`--frames` through to the native UI host. A
  Rakuten transfer link passed to `--add`/positionally prints the catalog + hint and never queues
  every file. Keep `--help` output in `usage_text`.
- **Rakuten Drive** (`artery/rakuten.blood`): pure helpers (`parse_transfer_url`, `parse_query_json`,
  `parse_list_json`, `parse_view_json`, `basename`, `build_list_url`, `build_view_url`,
  `format_catalog`) + IO (`fetch_catalog`, `view_url`, `view_for`, `http_request`). The API's
  `/v1/resolve` and `/v1/add` (transfer URLs -> `indices`/`path`) and `Command.ResolveLink` /
  `Command.AddResolved` / `Command.ClearCatalog` use it. `Job.source: Source` defaults to
  `.Direct`; `Source.Rakuten { key, transfer_id, user_id, server, path, size }` is persisted instead
  of the expiring signed URL, and `run_job` re-resolves via `view_for` before probing (plus one
  requeue, at most twice via `Job.re_resolves`, when a probe/worker sees HTTP 403/410).
  `Snapshot.link_catalog`/`link_catalog_error`/`link_catalog_url` expose the catalog to the UI
  (picker UI is a separate PR; do not edit `ui_screen.blood` for engine-only changes).
- **HLS** (`artery/hls.blood` + `run_hls_job` in `engine.blood`): detected by `.m3u8` URL suffix or
  an HLS `Content-Type` in `probe` (`Probe.hls`); the job's `Source.Hls { playlist_url }` is
  persisted (resume restarts from scratch). Segments go to `<path>.hls/seg_N.part` via parallel
  strided workers (`hls_download_segments`), then `hls_concat` prepends `init.part` and concatenates
  in order; live playlists re-fetch until `#EXT-X-ENDLIST`/cancel/6 h; a default AUDIO rendition is
  saved as `<stem>.audio.m4a`/`.aac`. `POST /v1/cancel {"id":N}` maps to `Command.Cancel`. Keep the
  parsers pure and tested; encrypted playlists must fail with the clear `encrypted HLS (METHOD=…)`
  message. HLS jobs are not resumable.
- **HTTP retry/resume policy** (`engine.blood`): `parse_retry_after_ms` (delta-seconds or HTTP-date,
  via `days_from_civil`) + `retry_wait_ms` (max(backoff, Retry-After) capped at 30 s + ≤150 ms
  jitter) for `408`/`429`/5xx in probe and segment workers; `is_terminal_http_status` makes
  `401`/`403`/`410` fail fast with `http_error_message` (`HTTP <status>: <body snippet>`), never
  retried. `Job.etag`/`last_modified` come from the probe; `resume_valid` decides whether saved
  progress may be resumed (total must match, ETag preferred over Last-Modified), `open_stream`
  sends `If-Range` on resume, and a `200` answer to a range request resets and requeues the job
  (max 2). `/v1/add` with `urls` routes to `Action.AddBatch` (`{"ok":true,"queued":n}`);
  `/v1/pause` and `/v1/resume` enqueue `Command.Pause`/`Resume`.
- **Disk space, per-task limit and checksum** (`engine.blood`): `space_ok(free, need)` requires
  `need + 64 MiB` free (`free == 0` = unknown, allow); `run_job` calls `artery.sys.free_space(dir)`
  before creating/truncating the file and fails with `Not enough disk space: need <fmt> free in
  <dir>`. `Job.speed_limit_kbps` paces a job via `throttle_sleep_job` (`rate_delay_ms` pure helper,
  per-job `rate_start_ns`/`rate_bytes` window); the tighter of global/per-job wait wins.
  `Command.AddChecked` (via `enqueue_job`) carries `sha256` + `speed_limit_kbps`;
  `Command.SetSpeedLimit` updates a job's limit (`POST /v1/speed`). `Job.checksum_expected` is
  validated on completion with `artery.sys.sha256_file(path)` + `checksum_matches` (case-insensitive
  hex): mismatch → Failed `checksum mismatch: expected <exp>, got <act>`; the computed digest is
  `Job.checksum_actual` → `DownloadView.checksum` → `/v1/jobs` `checksum`. `artery.sys.SysNative`
  is `shareable` so workers may call `free_space`/`hash_file`. `/v1/status` includes `free_space`.
  CLI: `--limit-kbps N`, `--sha256 <hex>`.
- **Native messaging auto-launch** (`artery/native_host.blood` + `cli.blood` + `main.blood` +
  `sys.blood` + `native/sys_*.c`): `com.artery.host` is a Chrome/Firefox native-messaging host.
  Framing is 4-byte little-endian length + UTF-8 JSON (`encode_native_message` /
  `decode_native_message` — the latter returns `Option<NativeFrame{message, rest}>`, `None` on
  partial buffers or invalid length 0/>1 MiB). `CHROME_EXTENSION_ID` (`jhloablmkhkpcfibnfhldjmhkgmaakdd`)
  is pinned: it is derived from `browser-extension/manifest.json`'s `key` (first 32 hex chars of
  SHA-256 of the base64-decoded SPKI DER, mapped 0-9a-f→a-p; `extension_id_from_hex`); Firefox uses
  `browser_specific_settings.gecko.id = artery@tethor.dev`. `--install-native-host` writes
  `%LOCALAPPDATA%\Artery\native-host\com.artery.host.json` (+ `-firefox.json`) and registers
  `HKCU\Software\{Google\Chrome,Microsoft\Edge,Chromium,BraveSoftware\Brave-Browser,Mozilla}\NativeMessagingHosts\com.artery.host` via `artery.sys.set_registry_string`; on Linux/macOS it
  writes `NativeMessagingHosts` folders under `$HOME`. `--uninstall-native-host` removes both.
  `--native-host` runs `run_native_host(exe, sdir)`: reads frames from stdin with
  `std.sys.Stdio.read_in_max`, answers `ping` → `{"ok":true}` and `launch` → probes `api.json` +
  `/v1/health`, spawns `artery.exe` detached (`artery.sys.spawn_detached`), waits up to 10 s and
  replies `{"ok":true,"port":N,"paired":bool}` (plus `"already":true` when running); nothing but
  framed responses goes to stdout. Keep stdout clean: diagnostics go to stderr. The extension
  (`background.js` `tryNativeLaunch`) throttles attempts and keeps the "not running" error with the
  `--install-native-host` hint when the host is missing.
- **Settings: categories, reveal, locale/accent** (`model.blood` + `engine.blood` + `api.blood`):
  `Settings` gains defaulted `categories: Vec<CategoryRule>` (`{name, extensions, dir}`),
  `open_folder_when_done: bool`, `locale: str = "en"`, `accent: u64 = 0` — old `state.json` decodes
  with defaults and UI `Settings` literals that omit them get defaults, so `ui_screen`'s
  `build_settings` clones `s.snap.settings` and overrides the working fields (and `ToggleTheme`
  clones it too) to avoid wiping persisted values. Pure helpers in `engine.blood`: `extension_of_name` (lowercase ext of a
  URL path or file name, query/fragment stripped, 1..=16 ASCII alnum), `split_extensions`,
  `sanitize_categories` (trims, drops rules with empty dir/extensions; applied in `UpdateSettings`
  and `load_state`), `pick_category(settings, url, file_name) -> Option<CategoryRule>` (first
  match in order, URL ext then file-name ext), `category_dir` (absolute rule dir as-is, relative
  joined with `join_path(settings.dir, dir)`, `""` no match), `should_reveal(settings, status)`
  (`open_folder_when_done && Completed`) and private `job_dir(settings, explicit, url, file_name)`
  (explicit dir wins → category → `settings.dir`) used by `enqueue_job` and the legacy `.Add`
  handler. Completion calls `artery.sys.reveal_file(path)` outside the core mutex (run_job and
  run_hls_job) and logs `reveal requested`. `UpdateSettings` normalizes locale (empty → `"en"`),
  clamps accent ≤ 1000 and sanitizes categories; `load_state` does the same for persisted state.
  `StatusData.settings` → `GET /v1/status` includes the encoded `settings` object.
- **Adaptive chunk engine** (`engine.blood`): resumable downloads plan chunks with `plan_chunks`
  (`chunk_size_for` = clamp(total/(conns*8), 256 KiB, 8 MiB), at least `conns` chunks);
  `plan_segments` uses it for the fresh multi-segment case and still reuses old `Seg`s on resume
  (chunks are `Seg`s, so `state.json` from older plans loads unchanged). `run_job` forks `conns`
  `chunk_worker`s; each calls `claim_chunk(mut c, job_id, gen)` under the core mutex to get the
  next unfinished, non-busy `Seg` (the `Core.busy: Vec<BusySeg>` set prevents double writes) or,
  in the endgame, to split a busy chunk with > 256 KiB left (`split_chunk`) — the owner's
  `chunk_end` shrinks and its writes are clamped to `expected_now - done` so the halves never
  overlap; `release_busy` after each chunk. Workers with nothing claimable wait 25 ms and retry
  until every chunk is done (so idle workers can help the tail). `report_progress` clamps `done`
  to the segment length; `coalesce_segs` merges adjacent fully-done chunks after all workers join
  (never while workers run — indices are live). `seg_worker` keeps the retry/Retry-After/terminal
  policy and refreshes the chunk end from the core on every request/loop; non-resumable 200 and
  HLS paths are unchanged. Pure tests cover `chunk_size_for`, `plan_chunks`, `split_chunk`,
  `coalesce_segs` and the updated `plan_segments`.
- **Scheduler** (`model.blood` + `engine.blood` + `api.blood` + `cli.blood`): `Job.start_at_ms` /
  `DownloadView.start_at_ms` (epoch ms, `0` = now); pure `job_ready(job, now_ms)` filters the
  queued ids offered to `next_to_start` in the engine loop (re-checked every 40 ms tick, so
  scheduled jobs start on time without extra timers). `Command.AddChecked` carries a defaulted
  `start_at_ms` (omitted fields stay valid); `Command.SetStartAt { id, at_ms }` updates a queued
  job (ignored for other statuses; `at_ms = 0` unschedules). API `POST /v1/add` accepts
  `start_at_ms` and `start_in` (seconds; resolved by pure `resolve_start(p, now_ms)` in the
  transport); `POST /v1/schedule {"id","at_ms"}` → `Action.SetStartAt`; `job_json` includes
  `start_at_ms`. CLI `--start-at <epoch_ms | +Nm>` (the `+Nm` form is converted with
  `std.time.wall_ns()` before building commands or calling `handoff_to_running`).
- **History archive** (`engine.blood` + `api.blood` + `cli.blood`): `HistoryEntry` (model.blood,
  `@derive(std.Json)`) lives in `history.json` next to `state.json` (`history_path_for`); `Core.history`
  + `history_dirty`, saved by `save_history` every 2 s and at shutdown. `record_history(mut c, ji)`
  is called wherever a job becomes `Completed`/`Failed`/`Cancelled` (run_job, run_hls_job,
  fail_or_requeue, set_status, checksum mismatch, Cancel) and appends via
  `history_add(entries, e, 500)` (newest first, dedupe by id, cap). `Snapshot.history` is published
  for the API (`GET /v1/history?limit=N` → `history_json` with `short_url`, `POST
  /v1/history/clear` → `Command.ClearHistory`). CLI `--history [--limit N]` reads `history.json`
  directly and prints via `format_history`/`format_epoch_ms` (UTC). `DownloadView.speed_limit_kbps`
  mirrors `Job.speed_limit_kbps`.
- **JSON-RPC** (`artery/rpc.blood` + `POST /jsonrpc` in `api.blood`): pure `rpc_handle(body,
  header_token, token, RpcState) -> RpcResult` using `std.json.Value` DOM access (params can be a
  mixed-type array or object), returning JSON-RPC errors (never the API error envelope). Auth is
  the token header or `token:` param; any Origin is allowed when the token matches. Gids are
  16-hex job ids (`gid_of`/`parse_gid`); `addUri` returns `max job id + 1` as the next expected gid.
  Commands map to `Command.AddRequest/Pause/Resume/Cancel/ClearCompleted`. Keep dispatch pure and
  tested; the transport only enqueues `RpcResult.commands` and logs an `rpc` event.
- **UTF-8 names**: `std.text.push_byte` requires bytes < 128. When sanitizing/lowercasing strings
  that may contain non-ASCII UTF-8 (file names, directories, JSON), push ASCII runs with
  `std.text.push` and only use `push_byte` for ASCII bytes (`sanitize_file_name`, `norm_dir`,
  `basename`, `json_escape`, `percent_decode` all follow this).
- **UI changes**: update the affected preview in `ui_preview.blood`, re-render the PNGs referenced by
  the README (`preview*.png`), and keep both dark and light themes working.
- **Engine changes**: keep `plan_segments` pure and tested; keep retries bounded; never hold the core
  mutex across I/O.
- Commit messages: Conventional Commits (`feat(engine): ...`, `fix(ui): ...`, `docs: ...`). One
  logical change per PR.

## PR automation (what happens to your PR)

- **Triage** (`pr-autopilot.yml`): labels `size/*` and `area/*` (engine, ui, docs, ci), welcomes
  first-time contributors, and marks owner PRs with `automerge`.
- **AI review** (`pr-autopilot.yml`): when the `OPENAI_API_KEY` repository secret is configured, an
  agent reviews the diff in a read-only sandbox and posts a review comment with concrete findings.
- **Commands** (`agent-commands.yml`) — comment on a PR as a maintainer/collaborator:
  - `/agent review` — review the current diff against `AGENTS.md`.
  - `/agent explain` — explain what the PR changes and any risks.
  - `/agent tests` — run the test suite and report failures with suggested fixes.
  - `/agent fix` — let the agent edit the PR branch to fix review findings (pushes a commit).
  - any other `/agent <instruction>` — custom read-only task; output is posted as a comment.
- **Auto-merge** (`automerge.yml`): when CI is green and the PR is authored by the maintainer (or
  labeled `automerge`), has no `needs-changes` / `do-not-merge` label, and is not a draft, it is
  squash-merged and the branch deleted. A maintainer `/merge` comment forces the same path.
- **Release** (`release.yml`): pushing a `v*` tag (or manual dispatch with `tag`) builds Windows,
  Linux and macOS packages in parallel and publishes a GitHub release with the packages,
  standalone binaries, `SHA256SUMS.txt` and platform notes.

## Definition of done for a PR

- [ ] `blood check artery/main.blood` passes.
- [ ] `blood test artery/engine_tests.blood` and `blood test artery/ui_tests.blood` pass.
- [ ] `blood build artery.main -o artery.exe` succeeds and `--headless-render` produces a PNG.
- [ ] New behavior is covered by a test (pure or headless), or the PR explains why it cannot be.
- [ ] `README.md` / `AGENTS.md` updated when user-visible behavior, commands, or contracts change.
- [ ] No binaries, `.toolchain/`, secrets, or unrelated formatting churn in the diff.
