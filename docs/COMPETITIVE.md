# Competitive analysis: Rayburst, AB Download Manager, Gopeed

_As of 2026-12-25. Inspected releases: Rayburst v4.1.4, AB Download Manager v1.12.0, Gopeed v2.0.0. Sources are the repositories, READMEs, docs, release notes and issue trackers linked below; no code was copied._

The three projects are mature, full-suite download managers. Rayburst is the closest to Artery's "IDM-class + native desktop" positioning; AB Download Manager is the strongest task/queue organizer; Gopeed is the broadest protocol and automation platform. None is lightweight in Artery's sense (single ~4 MB native binary, no runtime).

## At a glance

| | **Rayburst** | **AB Download Manager** | **Gopeed** | **Artery (baseline)** |
|---|---|---|---|---|
| License | MIT (app/extension); bundled aria2-next is GPL-2.0 | Apache-2.0 (app/extension) | GPL-3.0; extension repo has no declared license | MITNC-1.1 |
| Stack | Tauri 2 + Rust backend, Vue 3/TS/Pinia UI, aria2-next C++ sidecar, SQLite | Kotlin Multiplatform + Compose Desktop/Android, JBR, OkHttp, Ktor integration server | Go core + Flutter UI via FFI/gomobile; REST, CLI, web/Docker | Blood 0.0.23, native `pkg/ui`, single process |
| Protocols | HTTP(S), SFTP, BT/magnet/.torrent, ED2K, HLS/DASH, Thunder | HTTP(S), HLS | HTTP(S), FTP/FTPS/FTPES, HLS, BT/magnet, ED2K | HTTP(S) ranged; HLS in flight |
| Browser | Rayburst Connect MV3: interception, media sniffer, site rules, cookies/headers, native-messaging auto-launch | Separate MV3 extension: interception, context menu, selection grabber; native messaging + HTTP + deep link | Separate extension: interception, context menu, resource sniffer, remote servers; native host/TCP | MV3: context menu, interception, link grabber, sniffer v3/pairing in flight |
| Queue/scheduler | Queues, per-task limits, global + per-task speed schedules | Multiple queues, per-queue concurrency, day/time start-stop schedules | Task groups, categories, pause/continue batch; no scheduler found | FIFO queue, `max_concurrent`; no scheduler |
| Limits | Global + per-task up/down limits; BT peers; day/time schedule | Global + "limit while other apps"; per-queue concurrency; thread count/min part size | Per-task options; global speed tool/MCP; connection expansion | Global speed limit; per-job connections |
| Organization | Favorite/recent folders, file-type category rules, SQLite history | Categories, queues, per-host settings, table columns, QR share | Auto-categorize by extension, task groups, extensions, archive extraction | Per-job folder; no categories/history |
| Network | Scoped proxy + system proxy detection, UPnP | Proxy strategies + DoH, per-host settings | Proxy, headers/UA, GitHub mirrors | Custom headers/cookies/referer/UA; no proxy/mirrors |
| Integrity | Checksums on demand; expected-length check; expiring-link handling | Checksum UI; resume-change guards; disk-full errors | Checksum verification; retry tests; disk-full/sparse files | HTML rejection, size check, BLAKE3 bench; no ETag/Last-Modified or SHA-256 UI |
| Desktop | Tray + lightweight mode, notifications, keep-awake, shutdown, deep links, auto-update, 10 colors, 27 languages | Tray, notifications, themes, Open With, clipboard, QR, i18n via Crowdin | Tray, notifications with actions, 8 accents, 20+ languages, multi-window, auto-update | Toasts, clipboard watch, shutdown, `artery://`, reveal/open, dark/light, English |
| CLI/API | aria2-compatible JSON-RPC, authenticated extension HTTP API | CLI, REST (`/add`, `/queues`, `/start-headless-download`), API key | CLI (JSON), REST v1 (tasks/batch/extensions/webhooks/mirrors), MCP | CLI (`--add`, `--api-only`), loopback `/v1/health|add|resolve`; aria2 JSON-RPC in flight |
| Footprint | WebView + Rust + six C++ sidecars; not portable | JVM/Compose + JBR; heavy memory/startup reports | Go + Flutter + cgo; BT/ED2K/JS/WASM/FFmpeg surface | One native exe, no runtime/GC |

### Feature inventory

| Feature | Rayburst | AB Download Manager | Gopeed | Artery |
|---|---|---|---|---|
| Queue / concurrency | Yes, independent task/stream/peer limits | Yes, multiple queues + per-queue concurrency | Yes, task groups; batch pause/continue | Yes, FIFO `max_concurrent` |
| Scheduler | Day-of-week/time speed schedule; no start-at queue window found | Yes, per-queue start/stop day/time | None found | No |
| Per-task speed limit | Yes | Yes, plus "limit while other apps" | Task options / global tool | No (global only) |
| Categories / folders | File-type category rules, favorite/recent folders | Categories, per-host settings | Auto-categorize by extension, task groups | Per-job folder only |
| Proxy / DoH | Scoped proxy + system proxy; no DoH found | Proxy strategies + DoH | Proxy + system proxy | No |
| Mirrors / multi-source | Second checked source for browser handoff | No | GitHub mirrors + mirror candidates | No |
| Checksum | SHA-256/512/SHA-1/MD5 on demand | Checksum UI | Checksum verification | BLAKE3 bench only |
| Resume validation | Expected length; expiring links | File-change / resume-support guards | Checksum retry; disk-full handling | Size check only |
| Disk-space check | Yes (dialog warning) | Yes (`NoSpaceInStorageException`) | Yes (disk-full fetcher) | No |
| Notifications / tray | Native notifications + tray + lightweight mode | Tray + notifications + actions | Tray + notifications with actions | Toasts only |
| Themes / i18n | 10 colors, 27 languages | Multiple themes, Crowdin i18n | 8 accents, 20+ languages | Dark/light, English |
| CLI / API | aria2 JSON-RPC + extension API | CLI + small REST API | CLI + REST v1 + MCP + webhooks | CLI + loopback API; aria2 RPC in flight |
| Packaging / updates | NSIS/DMG/deb/rpm/AppImage; auto-update; macOS unsigned | Winget/Scoop/brew/install script; updater | All desktop/mobile/web/Docker/QNAP; auto-update | Portable zip; no installer/update/signing |
| Browser auto-launch | Native-messaging launcher | Native messaging + deep link | Native host / remote TCP | Manual `api.json` token (auto-pairing in flight) |
| Media sniffing | HLS/DASH manifests, tracks, live capture | HLS checker | HLS + JS extensions + browser anchors | HLS in flight; sniffer v3 in flight |

## 1. Rayburst

- **Stack/architecture.** Tauri 2 + Rust backend, Vue 3/TS/Pinia frontend, SQLite history, and a bundled **aria2-next** sidecar (C++ fork of aria2) launched at runtime. Engine RPC is aria2 JSON-RPC plus native extensions (`aria2.probe`, `finishMedia`, `retryMedia`). [README](https://github.com/AnInsomniacy/rayburst), [DOWNLOADS.md](https://github.com/AnInsomniacy/rayburst/blob/main/docs/DOWNLOADS.md), [aria2-next](https://github.com/AnInsomniacy/aria2-next).
- **Protocols.** HTTP(S), SFTP, BitTorrent/magnet/.torrent, ED2K, HLS/DASH with track/subtitle selection, live recording, MP4/MKV muxing; Thunder/magnet/ED2K protocol handlers. [MEDIA.md](https://github.com/AnInsomniacy/rayburst/blob/main/docs/MEDIA.md).
- **Browser handoff.** Rayburst Connect (MIT) uses an authenticated local API on `127.0.0.1:29110` and an allowlisted native-messaging launcher for auto-start. Protocol v3 has a capabilities check, origin allowlist, cookie/header forwarding, optional confirm dialog, first-byte `verify` with the browser's request context, and fallback reasons (`web-page`, `size-mismatch`, `unreachable`). This is the strongest handoff design of the three. [Connect README](https://github.com/AnInsomniacy/rayburst-connect), [DOWNLOADS.md](https://github.com/AnInsomniacy/rayburst/blob/main/docs/DOWNLOADS.md).
- **Good.** Real protocol breadth; native media selection and live recording; robust browser verification against HTML/session-expired substitutions; filename precedence (`Content-Disposition filename*`, browser hint, URL basename, RFC 2047/6266); checksums; rename placeholders; per-task and scheduled speed limits; scoped proxy; tray/lightweight mode; 27 languages/10 colors; auto-update channels; diagnostics. [v4.1.4 notes](https://github.com/AnInsomniacy/rayburst/releases/tag/v4.1.4).
- **Weak.** Heavy for a "lightweight" app: WebView2 + Rust + C++ sidecar; issue [#876](https://github.com/AnInsomniacy/rayburst/issues/876) reports ~2.2 GB memory; the sidecar model blocks a portable build and macOS builds are ad-hoc/unsigned. Settings/tasks are not migrated from Motrix Next. Open bugs include resume creating `(1)` copies ([#869](https://github.com/AnInsomniacy/rayburst/issues/869)), speed limit sometimes ignored ([#889](https://github.com/AnInsomniacy/rayburst/issues/889)), pause/remove timing out during 429/retry loops ([#832](https://github.com/AnInsomniacy/rayburst/issues/832)), extension handoffs hard-coded to `split=16` ([#875](https://github.com/AnInsomniacy/rayburst/issues/875)), and UI freezes with shell replacements ([#884](https://github.com/AnInsomniacy/rayburst/issues/884)). The GPL-2.0 aria2-next engine is not reusable in Artery.

## 2. AB Download Manager

- **Stack/architecture.** Kotlin Multiplatform: `downloader:core` (OkHttp, coroutine `DownloadManager`, part list persisted to file, `SpeedLimiter`, `QueueManager`/`DownloadQueue`/`ScheduleTimes`), Compose Desktop/Android UI, Ktor integration server, JBR runtime. [README](https://github.com/amir1376/ab-download-manager), [settings.gradle.kts](https://github.com/amir1376/ab-download-manager/blob/master/settings.gradle.kts), [DownloadManager.kt](https://github.com/amir1376/ab-download-manager/blob/master/downloader/core/src/commonMain/kotlin/ir/amirab/downloader/DownloadManager.kt), [DownloadQueue.kt](https://github.com/amir1376/ab-download-manager/blob/master/downloader/core/src/commonMain/kotlin/ir/amirab/downloader/queue/DownloadQueue.kt).
- **Protocols.** HTTP(S) and HLS; no BT/ED2K/FTP/SFTP/DASH (torrent requests remain open: [#851](https://github.com/amir1376/ab-download-manager/issues/851), [#829](https://github.com/amir1376/ab-download-manager/issues/829)). Defaults: 8 threads, 512 KiB minimum part size, configurable 1 KiB–2 GiB. [DownloadSettings.kt](https://github.com/amir1376/ab-download-manager/blob/master/downloader/core/src/commonMain/kotlin/ir/amirab/downloader/DownloadSettings.kt).
- **Good.** Best task organization of the three: multiple queues with per-queue concurrency, queue reordering, `stopQueueOnEmpty`, and day-of-week start/stop schedules (`ScheduleTimes`). Also proxies + DoH, per-host settings, checksum UI, "limit speed while using other apps", categories, QR credential sharing, clipboard import, tray, notifications, Open With, themes, Crowdin i18n, Android app. [CHANGELOG](https://github.com/amir1376/ab-download-manager/blob/master/CHANGELOG.md), [ScheduleTimes.kt](https://github.com/amir1376/ab-download-manager/blob/master/downloader/core/src/commonMain/kotlin/ir/amirab/downloader/queue/ScheduleTimes.kt).
- **Integration.** Separate Apache-2.0 extension: context menu, download capture, selected-links popup; native messaging to launch the app when closed, HTTP API and deep-link fallback. REST API is deliberately small: `/add`, `/queues`, `/start-headless-download`, with API-key auth. [extension repo](https://github.com/amir1376/ab-download-manager-browser-integration), [REST-API.yml](https://github.com/amir1376/ab-download-manager/blob/master/REST-API.yml).
- **Weak.** JVM/Compose footprint and startup: memory ([#123](https://github.com/amir1376/ab-download-manager/issues/123)), slow Linux startup ([#613](https://github.com/amir1376/ab-download-manager/issues/613)), black window on Arch/Linux ([#291](https://github.com/amir1376/ab-download-manager/issues/291), [#778](https://github.com/amir1376/ab-download-manager/issues/778)), WinTray crash on old CPUs ([#1218](https://github.com/amir1376/ab-download-manager/issues/1218)). Speed/proxy reliability issues ([#773](https://github.com/amir1376/ab-download-manager/issues/773), [#238](https://github.com/amir1376/ab-download-manager/issues/238), [#399](https://github.com/amir1376/ab-download-manager/issues/399)), mid-download crashes ([#570](https://github.com/amir1376/ab-download-manager/issues/570)), Vivaldi capture conflict ([#527](https://github.com/amir1376/ab-download-manager/issues/527)). 502 open issues; API is not a full task-control surface; no Flatpak/RPM ([#175](https://github.com/amir1376/ab-download-manager/issues/175), [#30](https://github.com/amir1376/ab-download-manager/issues/30)).

## 3. Gopeed

- **Stack/architecture.** Go core (`pkg/download`, `pkg/protocol/{http,bt,ed2k,ftp,hls}`, `internal/fetcher`, `pkg/api`, `pkg/rest`, `pkg/mcpserver`) with Flutter UI via Dart FFI/gomobile; CLI, web UI and Docker targets. [README](https://github.com/GopeedLab/gopeed), [go.mod](https://github.com/GopeedLab/gopeed/blob/main/go.mod), [service.go](https://github.com/GopeedLab/gopeed/blob/main/pkg/api/service.go).
- **Protocols.** HTTP(S), FTP/FTPS/FTPES (files and directories), HLS, BitTorrent/magnet with DHT/uTP/WebSeed/selective files/seeding limits, ED2K. No DASH/SFTP found in `pkg/protocol`; GPL-3.0.
- **Good.** Broadest protocol and automation coverage: JS/WASM extension engine (goja + wazero, bundled FFmpeg for muxing), browser anchors and per-file previews/options, batch/group task API, REST v1, CLI with JSON output, MCP endpoint, webhooks, post-download scripts, GitHub mirrors, auto archive extraction, checksum verification, disk-full handling, sparse files, path-traversal tests, multi-window UI, 8 accents, 20+ languages, desktop/mobile/web/Docker/QNAP. [v2.0.0 notes](https://github.com/GopeedLab/gopeed/releases/tag/v2.0.0), [task batch API](https://github.com/GopeedLab/gopeed/blob/main/_docs/task-batch-api.md).
- **Browser.** Separate extension (no declared license): interception, context menu, resource sniffer, remote-server configuration, and native host/TCP integration; site extensions can add in-page buttons and resolve pages into file trees. [browser-extension](https://github.com/GopeedLab/browser-extension).
- **Weak.** Enormous surface for a download manager: Go + Flutter + cgo + BT/ED2K/JS/WASM/FFmpeg; 378 open issues, including Docker high CPU ([#1330](https://github.com/GopeedLab/gopeed/issues/1330)), Windows ARM64 background CPU ([#1292](https://github.com/GopeedLab/gopeed/issues/1292)), CPU pegged ([#809](https://github.com/GopeedLab/gopeed/issues/809)), crashes/incomplete downloads ([#652](https://github.com/GopeedLab/gopeed/issues/652), [#655](https://github.com/GopeedLab/gopeed/issues/655), [#997](https://github.com/GopeedLab/gopeed/issues/997), [#1724](https://github.com/GopeedLab/gopeed/issues/1724)), Windows settings/tasks invisible ([#1063](https://github.com/GopeedLab/gopeed/issues/1063)), Defender warning ([#929](https://github.com/GopeedLab/gopeed/issues/929)), Linux/Flatpak popup breakage ([#1800](https://github.com/GopeedLab/gopeed/issues/1800)). No aria2-compatible RPC ([#594](https://github.com/GopeedLab/gopeed/issues/594) open); extension capture issues ([#1147](https://github.com/GopeedLab/gopeed/issues/1147)); GPL-3.0 blocks code reuse.

## 4. What Artery should take (and not take)

**Copy the behavior, not the code.** Rayburst's handoff protocol and expected-length verification; AB's queue/scheduler model, per-host rules, checksum UI and disk-full handling; Gopeed's batch/resolve API, checksum verification, mirrors, task groups and CLI JSON are the best ideas. Do **not** copy GPL code (Gopeed, aria2-next) or the unlicensed Gopeed extension; AB is Apache-2.0 but Artery is Blood, so reimplement patterns. Do **not** import WebView/Electron/JVM runtimes, BT/ED2K stacks, a JS/WASM extension runtime, MCP/AI, or `rpc-listen-all`-style network exposure into the ~4 MB core.

## 5. Artery gap analysis

Artery already wins on footprint, startup and simplicity: one ~4 MB Blood binary, no runtime/GC, native retained UI, token + extension-origin loopback API, HTML-landing rejection, safe filenames, duplicate detection, resume and in-flight HLS/aria2-RPC/Rakuten work. The gaps below are therefore about depth, not basic capability.

- **Engine correctness (v0.2.0 update):** adaptive work-stealing chunks + endgame, `Retry-After`/terminal HTTP policy, `ETag`/`Last-Modified` + `If-Range` resume validation, disk-space preflight, SHA-256 verification and per-task limits are now shipped. Remaining: proxy, mirrors/multi-source, keep-alive reuse, configurable retry policy, DASH/FTP/Metalink.
- **Task model (v0.2.0 update):** scheduler, history archive, categories rules, multi-URL paste, per-task speed limit and post-download reveal are shipped. Remaining: categories editor, queue priorities/reordering, queue import/export, tray/background mode and native OS notifications.
- **Desktop/platform:** no tray/background mode or OS notifications; English and Español only; dark/light only; no installer or macOS app bundle (ad-hoc signed binary, no notarization); no auto-update. Releases ship Windows x64, Linux x86_64 and macOS arm64 packages; interactive GUI runs on real Linux/macOS desktops are still lightly tested.
- **Browser (v0.2.0 update):** automatic pairing, native-messaging auto-launch, interception hook and sniffer v3 are shipped. Remaining: per-site allow/skip rules, Alt-click bypass, broader media capture; the in-app transfer picker/helpers are optional site adapters.
- **What not to chase:** BT/ED2K, embedded JS/WASM extension runtime, bundled FFmpeg, WebView/JVM shells, MCP/AI and QR sharing would erase Artery's footprint advantage and multiply maintenance/security cost.

## 6. Prioritized roadmap for Artery

Impact/effort are for Artery's current Blood engine; S ≈ 1–2 days, M ≈ 3–5, L ≈ 1–2+ weeks. **Status after v0.2.0:** most P0 items and several P1 items (per-task limit, scheduler, history, checksum, categories rules, auto-pairing, native host) are shipped; the list below is the remaining backlog, kept for prioritization.

### P0 — correctness and speed of the existing HTTP engine

1. **Retry-After and terminal HTTP policy (M).** Parse `Retry-After` on 429/503; cap/retry with jitter; stop retrying expired signed links (401/403/410) and re-resolve through the adapter instead. Rayburst lowers connections on 429 and marks expired links; Gopeed has a retry policy. Feasible in `engine.blood` without new APIs.
2. **Resume integrity (M).** Persist `ETag`, `Last-Modified`, and expected length; send `If-Range`/`If-Match`; restart from zero on mismatch, not only on size mismatch. Rayburst enforces expected length; AB has `FileChangedException`/resume-change guards; Gopeed tests checksum retry. Additive `Job` fields keep `state.json` compatible.
3. **Adaptive connections/endgame (L).** Split/merge segments dynamically, duplicate the last straggler ranges near completion, and lower concurrency on repeated 429s. Gopeed's "squared batches" and aria2's adaptive behavior show the win; the risk is duplicate writes, so gate with deterministic unit tests and per-segment accounting.
4. **Disk-space check and clean no-space errors (S–M).** Check free space before reserving the file and surface a clear failure; show free space in New Download. AB/Gopeed/Rayburst all handle this. Blood has no free-space API today, so add one small FFI (`GetDiskFreeSpaceExW`/`statvfs`) in `artery/sys.blood` or a native helper.
5. **Per-task speed limit (M).** Keep the global limiter, add a per-job bucket and an edit control; per-task connections already exist at add time. Rayburst has global + per-task limits; AB/Gopeed expose task/queue limits.

### P1 — the biggest capability gaps

6. **Proxy support (L).** HTTP CONNECT and SOCKS5, optional system proxy, per-host rules. `pkg/http` exposes no proxy dialer today; this needs a CONNECT/absolute-URI transport or a native dialer. Every competitor has proxy support; this is the largest practical gap.
7. **Mirrors/multi-source (M–L).** Accept multiple URLs per job; fall back on 404/5xx/timeout; validate size/ETag before switching; optional GitHub mirror rules. Gopeed has mirror candidates; Rayburst keeps a second checked source.
8. **Checksum verification (M).** SHA-256/SHA-512/SHA-1/MD5 after completion and optional expected-hash check. Blood only ships BLAKE3/Xxh64/CRC32C; add a small native hash FFI (BCrypt/CommonCrypto/OpenSSL) or pure SHA-256, then a details action.
9. **Categories, folders and rules (M).** Extension-based category folders, per-host rules, category sidebar; reuse the existing `choose_path`/dedupe logic. Rayburst category rules and AB per-host settings are the reference.
10. **Scheduler and "download later" (M).** Per-queue start/stop windows by day/time and per-task `start_at`; AB's `ScheduleTimes`/`DownloadQueue` is the clearest model. Keep `Queued` as the persisted state and add a timer in the engine loop.
11. **Tray/background, OS notifications, close-to-tray (M).** `--api-only` exists; add tray icon/menu, minimize-to-tray, native completion/failure notifications, and a setting to keep the engine alive. `pkg/ui` has no tray API, so this is native FFI per OS; start Windows.
12. **Multi-URL paste/import and batch (S–M).** Newline-separated URLs, clipboard/file import, batch add through `/v1/add`; Gopeed's batch API and AB/Gopeed multi-add are the reference.
13. **History/archive (M).** Keep completed/failed records after `ClearCompleted`, with search/filter and retention; Rayburst's SQLite history and Gopeed's task groups are the reference. Start as an append-only JSON/NDJSON archive to avoid a DB dependency.
14. **Native-messaging auto-launch and auto-pairing (M).** Artery's loopback API is sound; the missing piece is launching Artery when closed and pairing without copying `api.json` (in flight). Rayburst/AB use an allowlisted native host; implement one launcher host per OS/browser and keep the token/origin checks.
15. **Extension polish (M).** Per-site allow/skip rules, Alt-click bypass, hide download bar, media sniffing (v3 in flight), and consistent filename hints. Rayburst Connect is the best UX reference; AB/Gopeed cover capture and remote servers.

### P2 — breadth and polish

16. **i18n EN/ES (M) and accent themes (S).** Move UI strings to a small table + locale setting; add 4–8 accent tokens. Competitors ship 20–27 languages and 8–10 accents; start with EN/ES and keep the binary small.
17. **Installer, code signing, auto-update (M–L).** Windows NSIS/MSI + optional Authenticode, then update check/download/atomic replace with channel policy; Rayburst's Tauri updater and AB's winget/brew packaging are the reference. Signing is a cost/trust issue, not an engine one.
18. **Post-download actions / Open With (S–M).** Run a user-configured program with argv, or open with a chosen app; Gopeed has post-download scripts, AB has Open With. Keep argv unescaped and opt-in; never shell-interpolate URLs.
19. **DASH, FTP/FTPS, SFTP, Metalink (L each).** DASH reuses the HLS manifest/segment pipeline; FTP is feasible over `std.sys.Net`; SFTP is a large SSH/crypto lift; Metalink is a small XML parser plus multi-source (depends on P1 mirrors). Do DASH first.
20. **WebSocket RPC / DoH / MCP (defer).** aria2-compatible JSON-RPC (in flight) covers AriaNg/aria2 clients better than a new WebSocket API; Gopeed's MCP is out of scope for a lightweight core. DoH is useful privacy polish after proxy/DNS work.

### Recommended sequence

1. **Sprint 1 (P0 1–4):** Retry-After/expired-link policy, ETag/Last-Modified resume validation, disk-space check, adaptive/endgame prototype behind a setting.
2. **Sprint 2 (P0 5 + P1 6–7):** per-task speed limit, proxy transport spike, multi-source/mirror model; measure binary/startup impact.
3. **Sprint 3 (P1 8–11):** checksum FFI, categories/rules, scheduler, tray + native notifications.
4. **Sprint 4 (P1 12–15):** multi-URL/batch, history archive, native-messaging auto-launch/pairing, extension site rules + media capture.
5. **Then P2:** i18n EN/ES + accents, installer/signing/auto-update, post-download actions, DASH/FTP/Metalink; defer SFTP and RPC experiments.

## 7. License and scope guardrails

- **Rayburst:** MIT app/extension; **aria2-next is GPL-2.0** and is a separate sidecar. Study the handoff protocol and UX, do not copy engine code.
- **AB Download Manager:** Apache-2.0 app/extension; any direct code reuse needs NOTICE/attribution. Artery is Blood, so prefer behavioral reimplementation.
- **Gopeed:** GPL-3.0; **browser-extension declares no license** (GitHub API and `package.json`). Treat both as no-copy; use only ideas and public behavior.
- **Artery:** MITNC-1.1 (source-available, not OSI). Keep new code original and avoid adding GPL/unknown-license dependencies.
- **Out of scope for the lightweight core:** BitTorrent/DHT, ED2K, embedded JS/WASM extension runtime, bundled FFmpeg, WebView/Electron/JVM shells, MCP/AI, QR/credential sharing. These are the main sources of bloat, attack surface and maintenance load in the reviewed projects.
