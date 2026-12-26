// Artery Download Helper - background service worker (MV3).
//
// Connection manager: discovers the local Artery loopback API on ports 17890..17899, pairs once
// via POST /v1/pair (persisted by Artery in paired.json), and stores the current port + per-run
// token in chrome.storage.local. Every request re-pairs automatically on a network error or 401,
// so the user never copies a token from api.json.

const PORT_START = 17890;
const PORT_END = 17899;
const CONTEXT_MENU_ID = "artery-download-link";
const CONTEXT_MENU_PAGE_ID = "artery-download-page-links";
const PAGE_LINK_CAP = 50;
const HEALTH_TIMEOUT_MS = 600;
const PAIR_TIMEOUT_MS = 4000;
const API_TIMEOUT_MS = 15000;
const NOTIFY_ICON =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function getConfig() {
  return chrome.storage.local.get({
    port: 0,
    token: "",
    pairedExtensionId: "",
    connection: "",
    interceptDownloads: true,
    lastError: "",
    lastErrorHint: "",
    lastErrorAt: 0,
    lastOk: "",
    lastOkAt: 0,
  });
}

async function setError(message, hint) {
  const text = String(message || "Unknown error");
  const hintText = String(hint || "");
  await chrome.storage.local.set({
    lastError: text,
    lastErrorHint: hintText,
    lastErrorAt: Date.now(),
    connection: hintText ? `Not connected — ${text} (${hintText})` : `Not connected — ${text}`,
  });
  showBadge(false);
  showNotification("Artery: download not queued", hintText ? `${text}\n${hintText}` : text);
}

async function setOk(port, version) {
  await chrome.storage.local.set({
    lastError: "",
    lastErrorHint: "",
    lastErrorAt: 0,
    connection: `Connected to Artery ${version || ""} (port ${port})`.replace(/\s+/g, " ").trim(),
  });
}

function basename(name) {
  const parts = String(name || "").split(/[\\/]/);
  return parts[parts.length - 1] || "";
}

// Suggested filename for link handoffs: only when the URL path basename looks like a file name.
function filenameFromUrl(url) {
  try {
    const u = new URL(url);
    const base = decodeURIComponent(u.pathname.split("/").pop() || "");
    return /\.[A-Za-z0-9]{1,8}$/.test(base) ? base : "";
  } catch (e) {
    return "";
  }
}

function showBadge(ok) {
  try {
    chrome.action.setBadgeBackgroundColor({ color: ok ? "#1f9d55" : "#c53030" });
    chrome.action.setBadgeText({ text: ok ? "\u2713" : "!" });
    setTimeout(() => {
      chrome.action.setBadgeText({ text: "" }).catch(() => {});
    }, 4000);
  } catch (e) {
    // Badge is best-effort feedback only.
  }
}

function showNotification(title, message) {
  try {
    chrome.notifications.create("", {
      type: "basic",
      iconUrl: NOTIFY_ICON,
      title,
      message: String(message || "").slice(0, 400),
    });
  } catch (e) {
    // Notifications are best-effort; the popup/options show the same error.
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = API_TIMEOUT_MS) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function discover() {
  for (let port = PORT_START; port <= PORT_END; port++) {
    try {
      const r = await fetchWithTimeout(`http://127.0.0.1:${port}/v1/health`, {}, HEALTH_TIMEOUT_MS);
      if (!r.ok) continue;
      const j = await r.json();
      if (j && j.ok && j.name === "artery") return { port, health: j };
    } catch (e) {
      // try the next port
    }
  }
  return null;
}

// ── Native-messaging auto-launch ─────────────────────────────────────────────
// When Artery is not running, ask the com.artery.host native host (installed once with
// `artery.exe --install-native-host`) to start it. Attempts are throttled so a missing host or a
// failed launch never turns into a spawn loop.
const NATIVE_HOST = "com.artery.host";
const NATIVE_LAUNCH_COOLDOWN_MS = 6000;
let nativeLaunchAt = 0;

function notRunningHint(hostMissing) {
  return hostMissing
    ? "Run `artery.exe --install-native-host` once so the extension can start Artery automatically, or start artery.exe manually."
    : "Start Artery (artery.exe) or run artery.exe --api-only, then click Connect.";
}

function nativeLaunchOnce() {
  return new Promise((resolve) => {
    let port;
    try {
      port = chrome.runtime.connectNative(NATIVE_HOST);
    } catch (e) {
      resolve({ ok: false, missing: true, error: String(e && e.message ? e.message : e) });
      return;
    }
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        port.disconnect();
      } catch (e) {
        // already disconnected
      }
      resolve(res);
    };
    const timer = setTimeout(() => finish({ ok: false, error: "native host timed out" }), 12000);
    port.onMessage.addListener((msg) => {
      if (msg && msg.ok) finish({ ok: true, port: msg.port, paired: !!msg.paired, already: !!msg.already });
      else finish({ ok: false, error: (msg && msg.error) || "native host launch failed" });
    });
    port.onDisconnect.addListener(() => {
      const le = chrome.runtime.lastError;
      const err = le && le.message ? le.message : "native host disconnected";
      finish({ ok: false, missing: /not found|native messaging host/i.test(err), error: err });
    });
    try {
      port.postMessage({ type: "launch" });
    } catch (e) {
      finish({ ok: false, missing: true, error: String(e && e.message ? e.message : e) });
    }
  });
}

// Tries to start Artery through the native host (throttled). Returns { ok, missing, error }.
async function tryNativeLaunch() {
  const now = Date.now();
  if (now - nativeLaunchAt < NATIVE_LAUNCH_COOLDOWN_MS) return { ok: false, cached: true };
  nativeLaunchAt = now;
  const res = await nativeLaunchOnce();
  if (!res.ok) nativeLaunchAt = now - NATIVE_LAUNCH_COOLDOWN_MS + 2000; // retry sooner after a failure
  return res;
}

async function pair(port) {
  const manifest = chrome.runtime.getManifest();
  const body = JSON.stringify({
    name: manifest.name,
    version: manifest.version,
    extension_id: chrome.runtime.id,
  });
  let r;
  let j = null;
  try {
    r = await fetchWithTimeout(
      `http://127.0.0.1:${port}/v1/pair`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Artery-Extension-Id": chrome.runtime.id },
        body,
      },
      PAIR_TIMEOUT_MS
    );
    j = await r.json().catch(() => null);
  } catch (e) {
    await setError("Artery is not running", notRunningHint(false));
    return { ok: false, error: "Artery is not running", hint: notRunningHint(false) };
  }
  if (r.ok && j && j.ok && j.token) {
    const outPort = j.port || port;
    await chrome.storage.local.set({ port: outPort, token: j.token, pairedExtensionId: chrome.runtime.id });
    await setOk(outPort, j.version);
    return { ok: true, port: outPort, token: j.token, version: j.version };
  }
  const err = j && j.error ? j.error : { message: `Pairing failed (HTTP ${r.status})`, hint: "" };
  await setError(err.message, err.hint);
  return { ok: false, error: err.message, hint: err.hint };
}

// Returns a working { ok, port, token } for the API. Uses the stored pair unless `force` is set;
// on force (or missing credentials) discovers the port and pairs again (same extension id is
// re-approved with a fresh per-run token).
async function ensureConnection(force = false) {
  const cfg = await getConfig();
  if (!force && cfg.port && cfg.token) return { ok: true, port: cfg.port, token: cfg.token };
  let found = await discover();
  let hostMissing = false;
  if (!found) {
    // Not running: ask the native host to launch Artery, then rediscover for a few seconds.
    const launched = await tryNativeLaunch();
    hostMissing = !!launched.missing;
    if (launched.ok || launched.already) {
      for (let i = 0; i < 12 && !found; i++) {
        found = await discover();
        if (!found) await new Promise((r) => setTimeout(r, 300));
      }
    }
    if (!found) {
      const hint = notRunningHint(hostMissing);
      await setError("Artery is not running", hint);
      return { ok: false, error: "Artery is not running", hint };
    }
  }
  return pair(found.port);
}

// POSTs JSON to the API, re-pairing and retrying once on 401 or network failure.
async function apiPost(path, payload, forceFirst = false) {
  let conn = await ensureConnection(forceFirst);
  if (!conn.ok) return { ok: false, error: conn.error || "not connected" };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetchWithTimeout(`http://127.0.0.1:${conn.port}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Artery-Token": conn.token },
        body: JSON.stringify(payload || {}),
      });
      const j = await r.json().catch(() => null);
      if (r.status === 401 && attempt === 0) {
        conn = await ensureConnection(true);
        if (!conn.ok) return { ok: false, error: conn.error || "not paired" };
        continue;
      }
      if (!r.ok || !j || j.ok === false) {
        const err = j && j.error ? j.error : { message: `HTTP ${r.status}`, hint: "" };
        await setError(err.message, err.hint);
        return { ok: false, error: err.message, hint: err.hint };
      }
      await chrome.storage.local.set({ lastError: "", lastErrorHint: "", lastErrorAt: 0 });
      return { ok: true, data: j };
    } catch (e) {
      if (attempt === 0) {
        conn = await ensureConnection(true);
        if (!conn.ok) return { ok: false, error: conn.error || "not connected" };
        continue;
      }
      await setError("Artery is not running", notRunningHint(false));
      return { ok: false, error: "Artery is not running", hint: notRunningHint(false) };
    }
  }
  return { ok: false, error: "request failed" };
}

function buildCookieHeader(cookies) {
  return (cookies || [])
    .filter((c) => c && c.name)
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
}

function isHttpUrl(url) {
  return typeof url === "string" && /^https?:\/\//i.test(url);
}

function shortUrl(url) {
  try {
    const u = new URL(url);
    const p = u.pathname.length > 40 ? `${u.pathname.slice(0, 40)}...` : u.pathname;
    return `${u.host}${p}`;
  } catch (e) {
    return String(url).slice(0, 60);
  }
}

function basenameOf(p) {
  if (!p) return "";
  const parts = String(p).replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || "";
}

// Suggested filename for link handoffs: only when the URL path basename looks like a file name.
function filenameFromUrl(url) {
  try {
    const u = new URL(url);
    const base = decodeURIComponent(u.pathname.split("/").pop() || "");
    return /\.[A-Za-z0-9]{1,8}$/.test(base) ? base : "";
  } catch (e) {
    return "";
  }
}

async function pushRecent(url, ok, error) {
  try {
    const cur = await chrome.storage.local.get({ recent: [] });
    const list = Array.isArray(cur.recent) ? cur.recent.slice() : [];
    list.unshift({ url, name: shortUrl(url), ok: !!ok, at: Date.now(), error: error || "" });
    await chrome.storage.local.set({ recent: list.slice(0, 20) });
  } catch (e) {
    // recent history is best-effort
  }
}

async function handoff(url, opts = {}) {
  if (!isHttpUrl(url)) {
    await setError("Not an http(s) URL", "Only http:// and https:// links can be sent to Artery.");
    return { ok: false, error: "not an http(s) url" };
  }
  let cookies = [];
  try {
    cookies = await chrome.cookies.getAll({ url });
  } catch (e) {
    cookies = [];
  }
  let referrer = isHttpUrl(opts.referrer) ? opts.referrer : "";
  if (!referrer) {
    try {
      const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (tabs && tabs[0] && isHttpUrl(tabs[0].url)) referrer = tabs[0].url;
    } catch (e) {
      // Best-effort referrer fallback.
    }
  }
  const payload = {
    url,
    referrer,
    user_agent: navigator.userAgent,
    cookies: buildCookieHeader(cookies),
  };
  if (opts.filename) payload.filename = basenameOf(opts.filename);
  const res = await apiPost("/v1/add", payload);
  if (res.ok) {
    showBadge(true);
    await chrome.storage.local.set({ lastOk: `Queued ${shortUrl(url)}`, lastOkAt: Date.now() });
    await pushRecent(url, true, "");
    return { ok: true, result: res.data };
  }
  await pushRecent(url, false, res.error || "failed");
  return { ok: false, error: res.error };
}

async function collectFromTab(tabId) {
  try {
    let resp = await chrome.tabs.sendMessage(tabId, { type: "artery-collect-links" });
    if (!resp || !resp.ok) {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
      resp = await chrome.tabs.sendMessage(tabId, { type: "artery-collect-links" });
    }
    return (resp && resp.links) || [];
  } catch (e) {
    return [];
  }
}

async function handoffBatch(urls, referrer) {
  let queued = 0;
  let failed = 0;
  let lastError = "";
  for (const url of urls) {
    const r = await handoff(url, { referrer, filename: filenameFromUrl(url) });
    if (r.ok) queued += 1;
    else {
      failed += 1;
      lastError = r.error || lastError;
    }
  }
  return { queued, failed, error: lastError };
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: "Download with Artery",
      contexts: ["link"],
    });
    chrome.contextMenus.create({
      id: CONTEXT_MENU_PAGE_ID,
      title: "Download all links on page with Artery",
      contexts: ["page"],
    });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === CONTEXT_MENU_ID && info.linkUrl) {
    await handoff(info.linkUrl, { referrer: tab && tab.url ? tab.url : "", filename: filenameFromUrl(info.linkUrl) });
    return;
  }
  if (info.menuItemId === CONTEXT_MENU_PAGE_ID && tab && tab.id) {
    const found = await collectFromTab(tab.id);
    const urls = found.slice(0, PAGE_LINK_CAP).map((l) => l.url);
    if (urls.length === 0) {
      showBadge(false);
      return;
    }
    await handoffBatch(urls, tab.url || "");
  }
});

// Download interception (enabled by default): cancel the browser's own download and hand the URL
// to Artery with the session cookies, referrer, suggested filename and browser User-Agent
// attached. Each download id is handled once: `onDeterminingFilename` has the resolved filename,
// `onCreated` is the fallback when that event does not fire for a download.
let interceptEnabled = true;
chrome.storage.local
  .get({ interceptDownloads: true })
  .then((cfg) => { interceptEnabled = !!cfg.interceptDownloads; })
  .catch(() => {});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.interceptDownloads) {
    interceptEnabled = !!changes.interceptDownloads.newValue;
  }
});

const handledIds = new Set();

function markHandled(id) {
  handledIds.add(id);
  setTimeout(() => handledIds.delete(id), 30000);
}

async function takeOverDownload(item, filename) {
  try {
    await chrome.downloads.cancel(item.id);
    await chrome.downloads.erase({ id: item.id });
  } catch (e) {
    // The download may already have finished or been erased.
  }
  const target = item.finalUrl || item.url;
  const ref = item.referrer || item.finalUrl || "";
  await handoff(target, { referrer: isHttpUrl(ref) ? ref : "", filename: basenameOf(filename) });
}

chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  suggest();
  if (!interceptEnabled || !item || !isHttpUrl(item.url)) return;
  if (item.byExtensionId === chrome.runtime.id) return;
  if (handledIds.has(item.id)) return;
  markHandled(item.id);
  takeOverDownload(item, item.filename || "");
});

chrome.downloads.onCreated.addListener((item) => {
  if (!interceptEnabled || !item || !isHttpUrl(item.url)) return;
  if (item.byExtensionId === chrome.runtime.id) return;
  if (handledIds.has(item.id)) return;
  // Give `onDeterminingFilename` a moment to fire with the resolved filename first.
  setTimeout(async () => {
    if (!interceptEnabled || handledIds.has(item.id)) return;
    markHandled(item.id);
    let filename = item.filename || "";
    try {
      const found = await chrome.downloads.search({ id: item.id });
      if (found && found[0] && found[0].filename) filename = found[0].filename;
    } catch (e) {
      // Fall back to the item's own fields.
    }
    await takeOverDownload(item, filename);
  }, 250);
});

async function statusSnapshot() {
  const cfg = await getConfig();
  const manifest = chrome.runtime.getManifest();
  return {
    connected: !!(cfg.port && cfg.token && !cfg.lastError),
    port: cfg.port,
    token: cfg.token,
    pairedExtensionId: cfg.pairedExtensionId,
    connection: cfg.connection || "",
    interceptDownloads: !!cfg.interceptDownloads,
    lastError: cfg.lastError || "",
    lastErrorHint: cfg.lastErrorHint || "",
    lastErrorAt: cfg.lastErrorAt || 0,
    lastOk: cfg.lastOk || "",
    lastOkAt: cfg.lastOkAt || 0,
    extensionId: chrome.runtime.id,
    version: manifest.version,
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return false;
  if (msg.type === "artery-handoff" && isHttpUrl(msg.url)) {
    (async () => {
      const referrer = isHttpUrl(msg.referrer) ? msg.referrer : "";
      const result = await handoff(msg.url, { referrer, filename: filenameFromUrl(msg.url) });
      sendResponse(result);
    })();
    return true;
  }
  if (msg.type === "artery-status") {
    statusSnapshot().then(sendResponse);
    return true;
  }
  if (msg.type === "artery-connect") {
    (async () => {
      const conn = await ensureConnection(true);
      const st = await statusSnapshot();
      st.connectOk = conn.ok;
      sendResponse(st);
    })();
    return true;
  }
  if (msg.type === "artery-unpair") {
    (async () => {
      const cfg = await getConfig();
      if (cfg.port && cfg.token) {
        try {
          await fetchWithTimeout(`http://127.0.0.1:${cfg.port}/v1/unpair`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Artery-Token": cfg.token },
            body: "{}",
          });
        } catch (e) {
          // app not running: local reset below is enough
        }
      }
      await chrome.storage.local.set({
        port: 0,
        token: "",
        pairedExtensionId: "",
        connection: "",
        lastError: "",
        lastErrorHint: "",
        lastErrorAt: 0,
      });
      const conn = await ensureConnection(true);
      const st = await statusSnapshot();
      st.connectOk = conn.ok;
      sendResponse(st);
    })();
    return true;
  }
  if (msg.type === "artery-health") {
    (async () => {
      const port = msg.port || (await getConfig()).port || PORT_START;
      try {
        const res = await fetchWithTimeout(`http://127.0.0.1:${port}/v1/health`, {}, HEALTH_TIMEOUT_MS * 2);
        const text = await res.text();
        sendResponse({ ok: res.ok, status: res.status, body: text });
      } catch (e) {
        sendResponse({ ok: false, status: 0, body: String(e && e.message ? e.message : e) });
      }
    })();
    return true;
  }
  if (msg.type === "artery-add-batch") {
    (async () => {
      const urls = Array.isArray(msg.urls) ? msg.urls.filter(isHttpUrl) : [];
      const result = await handoffBatch(urls, isHttpUrl(msg.referrer) ? msg.referrer : "");
      showBadge(result.failed === 0 && result.queued > 0);
      sendResponse(result);
    })();
    return true;
  }
  if (msg.type === "artery-set-intercept") {
    chrome.storage.local.set({ interceptDownloads: !!msg.value }).then(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
});
