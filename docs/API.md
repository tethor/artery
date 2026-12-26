# Local API, pairing and automation

Artery exposes a loopback HTTP API for the browser extension, scripts and aria2-compatible clients. It listens on `127.0.0.1:17890` (or the next free port in `17891..17899`) whenever the GUI or `--api-only` is running. The bound port and per-run token are written to `api.json` next to `state.json`:

- Windows: `%LOCALAPPDATA%\Artery\api.json`
- macOS/Linux: `~/.artery/api.json`

```json
{"port":17890,"token":"0123456789abcdef0123456789abcdef"}
```

## Authentication and security

- The API binds to loopback only. `X-Artery-Token: <token>` must match exactly on authenticated endpoints; a wrong or missing token returns `401`.
- An `Origin` header, when present, must be a browser-extension origin (`chrome-extension://` or `moz-extension://`). Ordinary web pages get `403 FORBIDDEN_ORIGIN`. Requests without `Origin` (curl, scripts) are accepted with a valid token.
- `POST /v1/pair` is the only endpoint that accepts an extension origin without a token. It approves the first extension automatically, remembers it in `paired.json`, and re-approves the same extension after restarts. A different extension gets `403 ALREADY_PAIRED` until `--unpair` or **Reset pairing** in the extension.
- `/jsonrpc` accepts the token as a header or as aria2's `token:<token>` parameter. Because JSON-RPC clients (for example AriaNg) run on web origins, any `Origin` is accepted when the token is valid.
- Tokens, cookies and `Authorization` values are never logged or echoed in API responses. `GET /v1/jobs` and `/v1/status` expose header names only.

Every non-RPC error uses one envelope:

```json
{"ok":false,"error":{"code":"UNAUTHORIZED","message":"Not paired. Open the Artery extension popup and click Connect.","hint":"Is Artery running? Pair with POST /v1/pair or copy the token from api.json."}}
```

Codes: `UNAUTHORIZED` (401), `FORBIDDEN_ORIGIN` / `ALREADY_PAIRED` (403), `BAD_REQUEST` (400), `NOT_FOUND` (404), `METHOD_NOT_ALLOWED` (405), `PAYLOAD_TOO_LARGE` (413), `UNSUPPORTED_MEDIA_TYPE` (415), `INTERNAL` (500/502).

## Endpoints

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/v1/health` | none | `{"ok":true,"name":"artery","version":"0.4.0","port":<n>,"paired":<bool>,"active":<n>,"queued":<n>}` |
| `POST` | `/v1/pair` | extension origin or `X-Artery-Extension-Id` | Pair the extension; returns the current token and `"paired":"new"\|"known"` |
| `POST` | `/v1/unpair` | `X-Artery-Token` | Forget the paired extension (`paired.json`) |
| `GET` | `/v1/status` | `X-Artery-Token` | Paths, pairing, counts, jobs, `free_space`, `last_error`, settings and the last 30 log lines |
| `GET` | `/v1/jobs` | `X-Artery-Token` | `{"ok":true,"jobs":[...]}`: status, bytes, error, source, header names, checksum, speed limit, start time |
| `GET` | `/v1/logs?tail=N` | `X-Artery-Token` | Last `N` lines of `artery.log` (default 100, cap 500) |
| `POST` | `/v1/add` | `X-Artery-Token` | Enqueue a download; returns `201 {"id":0,"queued":true}`. Batch: `{"urls":[...]}` returns `200 {"ok":true,"queued":<n>}` |
| `POST` | `/v1/cancel` | `X-Artery-Token` | Cancel a job: `{"id":<n>}` |
| `POST` | `/v1/pause` | `X-Artery-Token` | Pause a job: `{"id":<n>}` |
| `POST` | `/v1/resume` | `X-Artery-Token` | Resume a paused/failed/cancelled job: `{"id":<n>}` |
| `POST` | `/v1/speed` | `X-Artery-Token` | Per-task speed limit: `{"id":<n>,"kbps":<n>}` (0 clears it) |
| `POST` | `/v1/schedule` | `X-Artery-Token` | Schedule a queued job: `{"id":<n>,"at_ms":<epoch_ms>}` (0 = now) |
| `POST` | `/v1/priority` | `X-Artery-Token` | Move a queued job to the front (`priority > 0`) or back (`0`) of the queue: `{"id":<n>,"priority":<n>}` |
| `POST` | `/v1/move` | `X-Artery-Token` | Move a queued job one position earlier/later: `{"id":<n>,"up":true}` |
| `GET` | `/v1/history?limit=N` | `X-Artery-Token` | Finished jobs, newest first (default 100, cap 500) |
| `POST` | `/v1/history/clear` | `X-Artery-Token` | Clear the history archive |
| `POST` | `/v1/resolve` | `X-Artery-Token` | Resolve a supported multi-file transfer link into its catalog |
| `POST` | `/jsonrpc` | token header or `token:` param | aria2-compatible JSON-RPC 2.0 |

### `POST /v1/add`

Body (`Content-Type: application/json`, at most 64 KiB):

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
  "zip": false,
  "urls": ["optional", "batch of http(s) urls; url is ignored when non-empty"],
  "speed_limit_kbps": 0,
  "sha256": "optional 64-hex expected SHA-256; job fails on mismatch",
  "start_at_ms": 0,
  "start_in": 0
}
```

- `referrer`, `user_agent` and `cookies` become `Referer`, `User-Agent` and `Cookie`; `headers` are added on top. Custom headers are sent on the probe and every segment request. `Range` and `Accept-Encoding: identity` always win, and `Cookie`/`Authorization` are stripped when a redirect crosses to another host.
- `start_at_ms` is epoch milliseconds; `start_in` is seconds from now (max 31,536,000) and is ignored when `start_at_ms` is non-zero. Scheduled jobs stay `Queued` and keep their FIFO position until due.
- `speed_limit_kbps` is KiB/s for this job (0 = only the global limit). The tighter of the global and per-task limits wins.
- `sha256` is checked after completion; a mismatch fails the job and keeps the file on disk.
- `urls` queues every URL with the same options and returns `{"ok":true,"queued":<n>}`.
- When `url` is a supported multi-file transfer link, `indices` (0-based) or `path` select catalog entries. A link never expands to every file by accident; omitting both returns `400 BAD_REQUEST` with `specify indices (or path)`.
- `zip: true` on a transfer link queues the **whole transfer as one ZIP** (the page's "Save to Computer" flow: `POST .../download/web` returns a single-use signed URL, downloaded in one stream; the file name comes from `Content-Disposition`). Returns `201 {"id":0,"queued":true,"zip":true}`. `zip` is only accepted for transfer links (`400` otherwise).

Examples:

```bash
curl -s http://127.0.0.1:17890/v1/health
curl -s -X POST http://127.0.0.1:17890/v1/add \
  -H "X-Artery-Token: <token>" -H "Content-Type: application/json" \
  -d '{"url":"https://proof.ovh.net/files/10Mb.dat","user_agent":"ArteryTest/1.0"}'
curl -s -X POST http://127.0.0.1:17890/v1/add \
  -H "X-Artery-Token: <token>" -H "Content-Type: application/json" \
  -d '{"url":"https://example.com/a.zip","start_in":300,"speed_limit_kbps":512}'
```

## Automatic pairing

The extension discovers the API on `127.0.0.1:17890..17899` and calls `POST /v1/pair` with `{name, version, extension_id}`. Artery approves the first extension and persists it in `paired.json`:

```json
{"extension_id":"chrome-extension://<id>","name":"Artery Download Helper","version":"0.4.0","secret":"<32 hex>","paired_at_ms":1798248610719}
```

- The same extension id later (after an Artery restart, browser restart or extension reload) is approved with `"paired":"known"` and receives the current per-run token.
- A different extension id while paired gets `403 ALREADY_PAIRED`; reset with `artery.exe --unpair` or **Reset pairing** in the extension options.
- `POST /v1/pair` requires an extension origin; without `Origin` it accepts `X-Artery-Extension-Id: <32 chars [a-p]>`. Web origins and `null` are rejected.
- The extension re-pairs automatically on `401` or a connection failure (for example after an Artery restart on another port).
- `api.json` remains for scripts and helpers; browser users do not need to copy its token.

## Native-messaging auto-launch

`artery.exe --install-native-host` registers the `com.artery.host` native-messaging host so the extension can start Artery when it is not running; `--uninstall-native-host` removes it. `--native-host` is the stdio entry point Chrome/Firefox launches, not a user command.

On Windows the installer writes manifests under `%LOCALAPPDATA%\Artery\native-host\` (`com.artery.host.json` for Chrome/Edge/Chromium/Brave and `com.artery.host-firefox.json` for Firefox) and registers them under `HKCU\Software\...\NativeMessagingHosts\com.artery.host`. Linux/macOS use the browser `NativeMessagingHosts` directories. The manifest pins the extension origin (Chromium) or `artery@tethor.dev` (Firefox).

When the extension cannot discover Artery, it connects to `com.artery.host` and sends `{"type":"launch"}`. The host checks `api.json` and `/v1/health`; if Artery is already running it answers `{"ok":true,"port":<p>,"paired":<bool>,"already":true}`, otherwise it starts `artery.exe` detached, waits up to 10 seconds for `/v1/health` and answers with the port and pairing state. The host only launches the local executable and reports loopback state; it never accepts URLs or file paths from the browser. If the host is not installed the extension shows “Artery is not running” and suggests `artery.exe --install-native-host`.

## Diagnostics

Every request, pairing decision, add, job lifecycle event (queued → started → completed/failed, plus requeues) and CLI handoff is appended as JSONL to `artery.log` next to `state.json` (rotated to `artery.log.1` past 512 KiB). Tokens, cookies and `Authorization` values are never logged.

```powershell
.\artery.exe --doctor          # OK/FAIL report: API, pairing, counts, failed jobs, log tail; exit 1 on FAIL
.\artery.exe --logs --tail 50  # print the last 50 log lines
.\artery.exe --unpair          # reset pairing (via the running instance when present, always removes paired.json)
```

`--doctor` prints `[OK]`/`[FAIL]` lines for the API, state paths, pairing, job counts, failed jobs and the log tail. Typical fixes: `[FAIL] api: not reachable` → start Artery or `--api-only`; `[FAIL] pairing` → open the extension popup and click **Connect**; `[FAIL] job …` → read the error in the log.

Headless mode:

```powershell
.\artery.exe --api-only
# stderr: API listening on http://127.0.0.1:17890 token=<hex>
#         api.json: C:\Users\<you>\AppData\Local\Artery\api.json
```

## aria2-compatible JSON-RPC

`POST http://127.0.0.1:<port>/jsonrpc` implements aria2-style JSON-RPC 2.0 so AriaNg and other aria2 clients can drive Artery. Point AriaNg at `http://127.0.0.1:17890/jsonrpc` and use the current token from `api.json` as the RPC secret.

```bash
curl -s -X POST http://127.0.0.1:17890/jsonrpc -H "Content-Type: application/json" -d '{
  "jsonrpc":"2.0","id":"1","method":"aria2.addUri",
  "params":["token:<token>",["https://proof.ovh.net/files/10Mb.dat"],{"dir":"C:\\Downloads\\Artery","split":"4","header":["Referer: https://example.com/"]}]
}'
# -> {"jsonrpc":"2.0","id":"1","result":"0000000000000001"}
curl -s -X POST http://127.0.0.1:17890/jsonrpc -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":"2","method":"aria2.tellStatus","params":["token:<token>","0000000000000001"]}'
```

- **Auth:** `X-Artery-Token: <token>` or aria2-style `"token:<token>"` as the first param (object params may carry `"token"`). Missing/wrong token returns JSON-RPC error `{"code":1,"message":"Unauthorized"}`.
- **Methods:** `aria2.getVersion`, `aria2.addUri` (`dir`, `out`, `header` array of `"Name: value"`, `split` / `max-connection-per-server`, `referer`, `user-agent`), `aria2.tellStatus`, `aria2.tellActive`, `aria2.tellWaiting`, `aria2.tellStopped`, `aria2.getGlobalStat`, `aria2.pause`, `aria2.forcePause`, `aria2.unpause`, `aria2.remove`, `aria2.forceRemove`, `aria2.purgeDownloadResult`. `keys` filters are accepted and ignored.
- **Gids:** 16 lowercase hex digits (`0000000000000001`); decimal and `0x` hex are accepted on input. `aria2.addUri` returns the next expected gid; the job appears once the engine picks it up.
- **Status mapping:** `Queued` → `waiting`, `Connecting`/`Downloading` → `active`, `Paused` → `paused`, `Completed` → `complete`, `Failed` → `error` (errorCode 12), `Cancelled` → `removed`. `purgeDownloadResult` maps to `ClearCompleted` (failed/cancelled rows stay until removed in the UI).
- **Batches and `system.multicall`** are supported; unknown methods return `-32601`, malformed JSON returns `-32700` (HTTP 400).
- **Quirks:** this is an adapter, not a complete aria2: `changeOption`, BitTorrent, metalink and aria2's full option set are not implemented; extra fields are returned rather than filtered.
