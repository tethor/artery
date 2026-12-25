# Benchmarks & verification

Measured on a single Windows 11 x64 host on 2026-12-25. Same host, same network, sequential runs;
`curl` = `curl -sL -o file <url>` (single stream, no range splitting), Artery =
`bench.exe <url> <connections>` (the engine CLI in `artery/bench.blood`).

> **Caveat:** the test network was the bottleneck — single-stream `curl` fluctuated between 6 and
> 25 MB/s across runs. Treat these numbers as evidence of parallel scaling and of correctness, not
> as a controlled lab result.

## `mirrors.edge.kernel.org/pub/linux/kernel/v6.x/linux-6.11.tar.xz` — 146.9 MB

| Downloader | Connections | Time | Avg speed | Peak (EMA) |
| --- | --- | --- | --- | --- |
| curl (single stream) | 1 | 10.72 s | 13.7 MB/s | — |
| Artery run 1 | 1 | 10.62 s | 13.1 MB/s | 25.6 MB/s |
| Artery run 1 | 4 | 7.62 s | 18.3 MB/s | 73.8 MB/s |
| Artery run 1 | 8 | 8.74 s | 16.0 MB/s | 44.6 MB/s |
| Artery run 1 | 16 | **6.95 s** | **20.1 MB/s** | 45.6 MB/s |
| Artery run 2 (slower network window) | 1 / 4 / 8 / 16 | 23.0 / 16.8 / 21.0 / **15.2 s** | 6.0 / 8.3 / 6.6 / **9.2 MB/s** | — |

- Run 1: 16 connections were **1.54× faster** than single-stream `curl` (6.95 s vs 10.72 s; 20.1 vs
  13.7 MB/s). Byte-identical output: SHA-256 `55d2c6c0…` matched a fresh `curl` download and BLAKE3
  `318e8e57…f451` matched across runs.
- Run 2: 16 connections reached **1.53×** the 1-connection Artery speed (9.2 vs 6.0 MB/s).

## Other hosts

| Host / file | curl single | Artery 1 conn | Artery 2–4 conns | Artery 8–16 conns | Notes |
| --- | --- | --- | --- | --- | --- |
| GitHub release asset, 134.3 MB | 3.21 s | 3.32 s | 4.01 s (4) | 5.42 s (8), 5.30 s (16) | GitHub's CDN throttles per connection; parallel gives no benefit, single stream matches curl |
| Hetzner `100MB.bin` | 3.84 s | 5.57 s | 4.00 s (2), 7.56 s (4) | 429 at 8 | Server rate-limits concurrent connections; engine surfaces `HTTP 429` after bounded retries |
| `proof.ovh.net/10Mb.dat` | — | — | 2.4–2.5 s (4) | — | Used for smoke/pause tests |

## Correctness checks (`bench.exe <url> 8 .bench-out <mode> [pause_ms]`)

| Check | Result |
| --- | --- |
| 146.9 MB `linux-6.11.tar.xz` via 8 connections | Completed; BLAKE3 `318e8e57…f451` identical to a fresh `curl` download (SHA-256 `55d2c6c0…` matches `curl`) |
| Pause at 2.7 s (3.99 MB) → Resume | Completed, same BLAKE3 |
| Pause → engine shutdown → engine restart → Resume | Job restored `Paused` with exact byte count (`3469922/146900704`), resumed to completion, same BLAKE3 |
| 10 MB `proof.ovh.net` through the UI state machine (`smoke.exe`) | `Status.Completed 10485760/10485760`; toasts: “Added to queue”, “Download complete” |
| Real app headless boot (`artery.exe --headless-render ci-shot.png --frames 12`) | Renders empty state with live engine snapshot; 26 quads, 50 text runs; D3D12 submit p50 ≈ 0.20 ms/frame |
| Real app live launch (`artery.exe`) | Window loop stayed alive for the full 6 s probe (exit 124 from timeout, no trap) |
| Release v0.1.0 asset `artery.exe` | SHA-256 matches `SHA256SUMS.txt` (`379d7bd6…`); zip contains `artery.exe` + docs |

## Footprint

| Metric | Value |
| --- | --- |
| `artery.exe` size | 3.39 MB (statically includes UI, D3D12/DirectWrite host, TLS roots) |
| UI frame cost (headless D3D12, 1200×780 @2×) | main preview: 79 quads, 111 text runs, 233 strokes; GPU submit p50 ≈ 0.18 ms/frame |
| Idle UI wakeups | Runner idle wait 50 ms; engine loop 40 ms; metrics tick 100 ms |
| Worker threads | `std.tasks.PoolTasks` (OS thread pool, width = CPU count) |
