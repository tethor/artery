# Browser integration and site adapters

Artery ships a Manifest V3 extension in [`browser-extension/`](../browser-extension/) that hands browser downloads and page links to the local Artery API with the browser's cookies, referrer and User-Agent. The extension has no build step; see [`browser-extension/README.md`](../browser-extension/README.md) for Firefox notes, permissions rationale and troubleshooting.

## Install and connect

1. Start Artery (`artery.exe` or `artery.exe --api-only`).
2. Open `chrome://extensions` (or `edge://extensions`), enable **Developer mode**, click **Load unpacked** and select `browser-extension/`.
3. Click the toolbar icon → **Connect**. No token copying is needed: the extension discovers the API on `127.0.0.1:17890..17899`, pairs once through `POST /v1/pair`, and refreshes the per-run token automatically after restarts. The options page also connects on first open.
4. Optional: run `artery.exe --install-native-host` so the extension can launch Artery when it is closed. Without it, the popup shows “Artery is not running” and the hint to install the host.

The extension is versioned independently (currently 0.4.0) and pairs with Artery 0.4.0+. See [API.md](API.md#automatic-pairing) for pairing rules and [API.md](API.md#native-messaging-auto-launch) for the native host.

## Download interception

**Intercept browser downloads** is on by default in the popup/options. When the browser starts an HTTP(S) download, the extension cancels it and posts `{url, referrer, user_agent, cookie, filename}` to `/v1/add`; the browser's own request context (session cookies, referrer, suggested filename) is preserved, so session-protected and single-use links behave like the original click.

A main-world hook (`hook.js`) catches single-use download URLs that a page loads in a hidden iframe (for example a “Save to Computer” ZIP endpoint) before the browser consumes the one-time token. It only runs while interception is enabled. If Artery is not running and the native host is not installed, the download stays in the browser.

Disable interception per browser in the popup/options when you want normal browser downloads. Right-click actions still work independently.

## Link grabber and context menus

The popup scans the active tab for downloadable links — archives, media, documents, installers, `video`/`audio`/`img` sources and media resources seen by the browser — labels each one **HLS / Video / Audio / Image / Archive / Document / File**, and offers filter chips (**All / HLS / Video / Audio / Files**). Tick the links you want and queue them in one batch. **Recent handoffs** keeps the last 20 results (ok/fail, time, error tooltip, **Again**).

Right-click a link → **Download with Artery**, or right-click the page → **Download all links on page with Artery** (up to 50). Failures show a red `!` badge and a browser notification with the app's `message` + `hint`.

## Site adapters

Artery's local API + extension handle session-protected pages generically: the browser resolves the final URL and Artery reuses its cookies. For JavaScript/SPA transfer portals that expose a file catalog rather than a direct link, there is one optional in-app file picker (Rakuten Drive) plus two helper scripts. Nothing in the core depends on a particular site.

### Rakuten Drive

Paste a `https://www.rakuten-drive.com/transfer/download/<KEY>` link into **New download** and click **Resolve transfer**; the **LinkPicker** shows the catalog (search, Select all/None, per-file checkboxes, sizes) and queues only the selected files. The same catalog is available through `POST /v1/resolve` + `POST /v1/add` with `indices`/`path`, and `artery.exe --resolve <url>` prints it without queueing. Jobs store the transfer metadata, not the expiring signed URL, and re-resolve on resume or expiry. Only download content you are entitled to.

```bash
node tools/rakuten-drive.mjs "https://www.rakuten-drive.com/transfer/download/<KEY>" --list
node tools/rakuten-drive.mjs "https://www.rakuten-drive.com/transfer/download/<KEY>" --add 1
node tools/rakuten-drive.mjs "https://www.rakuten-drive.com/transfer/download/<KEY>" --add all --json
```

`--list` prints the file count, total size and first 20 files; `--add` accepts a 1-based index (from `--list`), a case-insensitive name substring, or `all`. The port/token come from `api.json` unless `--api`/`--token` are given. Requires Node 18+ and no dependencies. Old transfer links may expire or be deleted by the sender; the helper and the in-app adapter both report an expired/unknown key clearly.

**Whole transfer as one ZIP:** the LinkPicker's **All as ZIP** button (also `artery.exe --add <transfer-link> --zip` and `POST /v1/add {"url":"<transfer-link>","zip":true}`) calls the page's bulk endpoint (`POST .../download/web` with no file list) and downloads the signed single-use URL in one stream. The server builds the ZIP on the fly, ignores `Range` and caps a single stream at a few MB/s, so the ZIP is not parallelized; the file name comes from `Content-Disposition` (`Rakuten Drive(YYYY-MM-DD HH-MM-SS).zip`). For fast parallel downloads of large transfers, pick files individually instead.

### Blood Browser-assisted resolution

Some pages only reveal a file URL after JavaScript runs or after a few clicks. [`tools/blood-resolve.mjs`](../tools/blood-resolve.mjs) drives a real browser session through [Blood Browser](https://bloodbrowser.context.dev), captures network responses and DOM links, and prints or queues direct file URLs with filename, size, referrer and session cookies.

Blood Browser has no native Windows binary yet: install it on Linux/macOS/WSL (`curl -fsSL https://raw.githubusercontent.com/context-dot-dev/blood-browser/main/install.sh | sh`) or use `ghcr.io/context-dot-dev/blood-browser`. On Windows the helper auto-detects `~/.local/bin/blood-browser` inside WSL (or pass `--bb`); it needs Node 22+ (built-in WebSocket) and has no npm dependencies. Attach to an existing CDP listener with `--cdp 9222`.

```bash
# List direct file URLs found while the page loads
node tools/blood-resolve.mjs "https://example.com/transfer/ABC123" --json

# Click through a JavaScript flow, then queue the files
node tools/blood-resolve.mjs "https://example.com/transfer/ABC123" \
  --actions '[{"click":"text=Download"},{"click":"text=Save to Computer"}]' \
  --add
```

`--actions` accepts `{"click":"text=..."}` (or `"css=#id"` / `{selector}`), `{"wait":1000}` / `{"wait":{"selector":"#ready"}}` / `{"wait":{"text":"..."}}`, `{"fill":{"selector":"#q","value":"..."}}`, `{"eval":"..."}` and `{"navigate":"https://..."}`. `--add` posts each candidate to `POST /v1/add` (`url`, `filename`, `referrer`, `user_agent`, `cookies`); port/token come from `api.json` unless `--api`/`--token` are given.

Limitations: candidates include any direct file the page itself loads (images, media, assets), so review the list before `--add`; Blood Browser's JS/DOM engine is pre-alpha (heavy frameworks, bot protection or reCAPTCHA gates may need extra `--actions`); on Windows the browser runs in WSL/Docker and cannot reach Windows `127.0.0.1` pages (use the machine's LAN address or serve the page inside WSL). `--bb` overrides the browser command, e.g. `--bb "wsl -e ~/.local/bin/blood-browser"`.

## Permissions and safety

| Permission | Why |
| --- | --- |
| `contextMenus` | Link and page context-menu items |
| `cookies` | Read cookies for the target domain and forward them to Artery |
| `downloads` | Detect and cancel browser downloads when interception is enabled |
| `webRequest` | Observe download requests for interception |
| `storage` | Keep port, token, pairing and the interception toggle |
| `activeTab`, `scripting` | Read the current tab URL and scan page links |
| `notifications` | Show the app's error message and hint when a handoff fails |
| `host_permissions` (`http://127.0.0.1/*`) | Call the local Artery API |

The API binds to loopback only and requires the per-run token; web origins are rejected except on `/v1/pair` from an extension origin. Cookies are forwarded only to Artery and are never echoed or logged. Only download content you are entitled to.
