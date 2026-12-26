# Command-line interface

`artery.exe --help` prints the full list. Flags are parsed by `artery/cli.blood`; URLs and `--add` targets are handed to a running instance through the loopback API, or start the UI and queue the downloads when no instance is running.

## Download and queue

```powershell
artery.exe https://example.com/file.zip
artery.exe --add https://example.com/a.zip https://example.com/b.zip
artery.exe --add https://example.com/file.zip --dir D:\Downloads --conns 8
artery.exe --add https://example.com/file.zip --limit-kbps 512 --sha256 <64-hex>
artery.exe --add https://example.com/file.zip --start-at +30m
```

| Flag | Meaning |
| --- | --- |
| `<url> ...` | Positional `http(s)://` URLs; same as `--add` |
| `--add <url>` | Queue one URL; repeat for several URLs |
| `--dir <path>` | Destination directory for the following `--add` URLs (explicit `dir` wins over categories) |
| `--conns <1-16>` | Connections per download (clamped to 16; default from Settings) |
| `--limit-kbps <N>` | Per-task speed limit in KiB/s (`0` = only the global limit) |
| `--sha256 <hex>` | Expected SHA-256 of the downloaded file; mismatch fails the job and keeps the file |
| `--start-at <when>` | Schedule the added URLs: epoch milliseconds or `+Nm` for N minutes from now |

The same options are available in `POST /v1/add`; see [API.md](API.md).

## History and diagnostics

```powershell
artery.exe --history
artery.exe --history --limit 50
artery.exe --logs --tail 50
artery.exe --doctor
artery.exe --unpair
```

- `--history [--limit N]` prints the last N finished jobs (default 20) from `history.json` as `YYYY-MM-DD HH:MM:SS  Status  Size  name  -> path` (UTC; errors in parentheses).
- `--logs [--tail N]` prints the last N lines of `artery.log` (default 100).
- `--doctor` checks the API, pairing, job counts, failed jobs and log tail; it prints `[OK]`/`[FAIL]` and exits 1 when any check fails.
- `--unpair` resets the paired browser extension through the running instance when present and always removes `paired.json`.

## Browser auto-launch

```powershell
artery.exe --install-native-host
artery.exe --uninstall-native-host
```

`--install-native-host` registers `com.artery.host` for Chrome/Edge/Chromium/Brave and Firefox so the extension can launch Artery when it is closed. `--uninstall-native-host` removes the manifests and registry entries. `--native-host` is the stdio entry point started by the browser; run it only for debugging. See [API.md](API.md#native-messaging-auto-launch) and [BROWSER.md](BROWSER.md).

## Headless and API-only

```powershell
artery.exe --api-only
```

Runs the engine and loopback API with no window; the extension, CLI handoff and scripts keep working. Useful for background/automation and for the browser native host.

## Site adapters and resolution

```powershell
artery.exe --resolve "https://www.rakuten-drive.com/transfer/download/<KEY>"
```

`--resolve` prints the catalog (file count, total size, first 20 files) of a supported multi-file transfer link and exits. It does not queue anything; pass the link to the API with `indices`/`path`, or use `tools/rakuten-drive.mjs --add <index|all>`. Pasting the link into **New download** opens the in-app file picker. See [BROWSER.md](BROWSER.md#site-adapters).

```powershell
artery.exe --add "https://www.rakuten-drive.com/transfer/download/<KEY>" --zip --dir D:\IAN
```

`--zip` queues the whole transfer as one ZIP (single stream, like the page's "Save to Computer"); without a running instance it starts the GUI and queues the job. `POST /v1/add {"url": "...", "zip": true}` is the API equivalent.

## UI/CI helpers

```powershell
artery.exe --headless-render preview.png --frames 12
```

`--headless-render <png>` renders the UI headlessly (used by previews and CI); `--frames N` sets the number of frames. These are development helpers, not normal user commands.

## Exit behavior and single instance

- When another Artery instance is running, `--add`/positional URLs and `--history`/`--logs`/`--unpair` talk to it over `api.json`; the CLI process exits after the handoff.
- With no running instance, `--add` starts the GUI, queues the URLs and keeps running; `--api-only` starts the engine/API without a window.
- `--help` prints usage and exits 0. `--doctor` exits 1 when any check fails.
