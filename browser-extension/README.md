# Artery Download Helper (browser extension)

A small Manifest V3 extension that hands links and browser downloads to the local
[Artery](../README.md) download manager over its loopback API (`http://127.0.0.1:17890`).

## What it does

- **Context menu** — right-click a link → **Download with Artery**. The link URL, the tab URL as
  `Referer`, the browser `User-Agent` and the cookies for the link's domain are sent to Artery.
- **Optional download interception** — when enabled on the options page, downloads started by the
  browser are cancelled and handed off to Artery with the same cookies/referrer/User-Agent. This is
  what makes session-protected flows (for example a site's "Download ZIP" button) work: the browser
  already computed the session URL and cookies, and Artery reuses them.
- **Badge feedback** — a green `✓` or red `!` appears on the toolbar icon after a handoff.

## Install (Chrome / Edge / Brave)

1. Start Artery (or `artery.exe --api-only`). It writes `api.json` next to `state.json`:
   - Windows: `%LOCALAPPDATA%\Artery\api.json`
   - macOS/Linux: `~/.artery/api.json`

   The file looks like `{"port":17890,"token":"<32 hex characters>"}`.
2. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select this `browser-extension/` directory.
4. Open the extension's **Options** page, paste the `port` and `token` from `api.json`, optionally
   enable download interception, and click **Test connection**. You should see
   `Connected (HTTP 200): {"ok":true,"name":"artery","version":"0.1.0"}`.

The token changes every time Artery restarts, so update it on the options page after a restart
(Artery removes `api.json` on a clean exit and rewrites it on the next start).

## Firefox

Firefox MV3 support differs slightly:

- In `manifest.json`, replace `"background": { "service_worker": "background.js" }` with
  `"background": { "scripts": ["background.js"] }`, and add
  `"browser_specific_settings": { "gecko": { "id": "artery-download-helper@local" } }`.
- `chrome.*` APIs work in Firefox (it also exposes `browser.*`).
- `chrome.downloads.erase` and `chrome.action.setBadgeText` are supported.

Then load it temporarily from `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on**
and pick `manifest.json`.

## Security notes

- The API binds to `127.0.0.1` only and requires the per-run `X-Artery-Token` header.
- Requests that carry an `Origin` header are only accepted from `chrome-extension://` or
  `moz-extension://` origins, so ordinary web pages cannot enqueue downloads in your Artery.
- Cookies are forwarded only to Artery on loopback and are never echoed back in API responses.
- The extension needs the listed permissions for its features: `contextMenus` (menu item),
  `cookies` (session handoff), `downloads` (interception), `webRequest` (download detection),
  `storage` (port/token/toggle), `activeTab` (current tab URL as referrer).
- Only download content you are entitled to.
