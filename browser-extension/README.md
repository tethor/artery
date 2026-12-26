# Artery Download Helper (browser extension)

A Manifest V3 extension that hands links and browser downloads to the local
[Artery](../README.md) download manager over its loopback API (`http://127.0.0.1:17890`).

No token copying is needed: the extension discovers the API on ports `17890..17899`, pairs once
through `POST /v1/pair` (Artery remembers the extension in `paired.json`) and refreshes the per-run
token automatically.

## What it does

- **Automatic pairing** — click the toolbar icon → **Connect** (or just use any menu item). Artery
  approves the first extension automatically and re-approves the same extension after restarts. A
  different extension is rejected with `ALREADY_PAIRED` until you reset pairing.
- **Download interception (on by default)** — downloads the browser starts are cancelled and handed
  to Artery with the session cookies, `Referer` and browser `User-Agent` attached, the way IDM
  does. Toggle it in the popup or options page.
- **Popup link grabber** — click the toolbar icon to scan the active tab for downloadable links
  (`a[href]` to archives, media, documents and installers; `video`/`audio`/`source`/`img` sources;
  and media/archive resources seen by `performance.getEntriesByType("resource")`). Each link is
  classified **HLS / Video / Audio / Image / Archive / Document / File** with a type badge, and
  filter chips (**All / HLS / Video / Audio / Files**) narrow the list. Pick the ones you want and
  click **Download N selected with Artery**. A **Recent handoffs** section lists the last 20
  handoffs (ok/fail, time, error tooltip, **Again** button).
- **Context menu** — right-click a link → **Download with Artery**, or right-click the page →
  **Download all links on page with Artery** (up to 50 links).
- **Error surfacing** — failures show a red `!` badge, a browser notification with the app's
  `message` + `hint` (for example "Another browser extension is already paired… Reset pairing…"), and
  the same text in the popup/options connection card. Every request is logged by Artery in
  `artery.log`.
- **Download interception** (enabled by default) — downloads started by the browser are cancelled
  and handed off to Artery with the same cookies/referrer/User-Agent and the browser's suggested
  filename (`downloads.onDeterminingFilename`, with an `onCreated` fallback). Single-use signed
  links that a page loads in a hidden iframe (for example Rakuten Drive's "Save to Computer" ZIP)
  are caught by the main-world `hook.js` *before* the browser's own request consumes the one-time
  token, then handed off with the page URL as `Referer`. This is what makes session-protected flows
  work: the browser already computed the session URL and cookies, and Artery reuses them.
- **Badge feedback** — a green `✓` or red `!` appears on the toolbar icon after a handoff.

## Install (Chrome / Edge / Brave)

1. Start Artery: `artery.exe` (desktop UI) or `artery.exe --api-only` (no window).
2. **Optional — let the extension launch Artery for you**: run `artery.exe --install-native-host`
   once. It writes the `com.artery.host` native-messaging manifest (pinned to this extension's ID
   `jhloablmkhkpcfibnfhldjmhkgmaakdd`; `artery@tethor.dev` for Firefox) and registers it under the
   Chrome/Edge/Chromium/Brave/Firefox native-messaging registry keys (or the per-user
   `NativeMessagingHosts` folders on Linux/macOS). `artery.exe --uninstall-native-host` removes it.
3. Open `chrome://extensions` (or `edge://extensions`), enable **Developer mode**, click
   **Load unpacked** and pick this `browser-extension/` directory. The manifest pins a `key`, so
   the extension ID is stable across unpacked installs.
4. Click the toolbar icon → **Connect** (or open **Options**; it connects automatically on first
   open). The card shows `Connected to Artery 0.4.0 (port 17890)`.
4. Download something in the browser (or right-click a link) and it appears in Artery.

The pairing survives restarts of both Artery and the browser; after an Artery restart the extension
re-pairs on the first request (`401` → discover + pair → retry), so you normally never touch it
again. When Artery is **not running** and the native host is installed, the extension connects to
`com.artery.host`, sends `{"type":"launch"}` and waits up to ~12 s for the host to start
`artery.exe`, wait for `/v1/health` and report the port — then it discovers and pairs as usual
(attempts are throttled for a few seconds to avoid loops). Without the host you keep the
"Artery is not running" error and its hint tells you to run `artery.exe --install-native-host`. If you ever see "Another browser extension is already paired", reset with
`artery.exe --unpair` or **Reset pairing** on the options page.

## Firefox

Firefox MV3 support differs slightly:

- In `manifest.json`, replace `"background": { "service_worker": "background.js" }` with
  `"background": { "scripts": ["background.js"] }`. The gecko id (`artery@tethor.dev`) is already
  pinned in `browser_specific_settings`; run `artery.exe --install-native-host` to register the
  Firefox native-messaging manifest (`allowed_extensions: ["artery@tethor.dev"]`).
- `chrome.*` APIs work in Firefox (it also exposes `browser.*`).
- `chrome.downloads.erase`, `chrome.action.setBadgeText`, `chrome.notifications.create` and
  `chrome.scripting.executeScript` are supported.
- Firefox extension ids are UUIDs; `POST /v1/pair` accepts `moz-extension://<uuid>` origins.

Then load it temporarily from `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on**
and pick `manifest.json`.

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| Popup says "Not connected — Artery is not running" | Start `artery.exe` or `artery.exe --api-only`, then click **Connect** — or run `artery.exe --install-native-host` once so the extension can start Artery automatically. |
| Popup says "ALREADY_PAIRED" | Run `artery.exe --unpair` (or **Reset pairing**) and click **Connect**. |
| Download sits in the browser instead of Artery | Enable **Intercept browser downloads** in the popup/options. |
| Nothing works and you want details | `artery.exe --doctor` prints OK/FAIL checks (API, pairing, jobs, log tail); `artery.exe --logs --tail 50` prints recent log lines. |
| Rakuten Drive transfer page | Use the site's own **Download** button (interception hands it to Artery), not the link context menu on the SPA page. For per-file downloads use `artery.exe --resolve <url>` or `tools/rakuten-drive.mjs`. |

## Permissions rationale

| Permission | Why |
| --- | --- |
| `contextMenus` | Link and page context-menu items |
| `cookies` | Read cookies for the link's domain and forward them to Artery |
| `downloads` | Detect and cancel browser downloads when interception is enabled |
| `webRequest` | Observe download requests (reserved for richer interception) |
| `storage` | Keep the paired port/token, interception toggle and last result |
| `activeTab` | Read the current tab URL as `Referer` and talk to the tab |
| `scripting` | Inject the link collector into tabs opened before the extension was installed |
| `notifications` | Show a desktop notification with the error message + hint when a handoff fails |
| `content_scripts` (`<all_urls>`) | Collect downloadable links on the active page; relay single-use download URLs caught by `hook.js` |
| `host_permissions` (`http://127.0.0.1/*`) | Call the local Artery API |

## Security notes

- The API binds to `127.0.0.1` only. Token-protected endpoints require `X-Artery-Token`; an `Origin`
  header, when present, must be an extension origin (`chrome-extension://` / `moz-extension://`).
- `POST /v1/pair` is the only unauthenticated write endpoint: it requires an extension origin (or
  `X-Artery-Extension-Id` when `Origin` is absent), approves only the first extension, and never
  echoes the token to web pages.
- Cookies are forwarded only to Artery on loopback and are never echoed back in API responses or
  written to the log.
- The native host (`com.artery.host`) manifest pins `allowed_origins: ["chrome-extension://<fixed
  id>/"]` (or `allowed_extensions` for Firefox). The host only answers `ping`, reports the loopback
  port/pairing state and launches the local `artery.exe`; it accepts no URLs, paths or commands
  from the browser.
- Only download content you are entitled to.
