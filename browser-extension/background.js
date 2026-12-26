// Artery Download Helper - background service worker (MV3).
//
// Reads the local Artery loopback API port/token from chrome.storage.local (filled in on the
// options page from api.json) and hands downloads over to POST http://127.0.0.1:<port>/v1/add.
// Cookies, the tab URL as Referer and the browser User-Agent are forwarded so servers that
// require a session work the same way they do in the browser.

const DEFAULT_PORT = 17890;
const CONTEXT_MENU_ID = "artery-download-link";

async function getConfig() {
  const cfg = await chrome.storage.local.get({
    port: DEFAULT_PORT,
    token: "",
    interceptDownloads: false,
  });
  return cfg;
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

async function postAdd(cfg, payload) {
  const res = await fetch(`http://127.0.0.1:${cfg.port}/v1/add`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Artery-Token": cfg.token,
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Artery API HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  return JSON.parse(text);
}

async function handoff(url, opts = {}) {
  if (!isHttpUrl(url)) {
    showBadge(false);
    return { ok: false, error: "not an http(s) url" };
  }
  const cfg = await getConfig();
  if (!cfg.token) {
    showBadge(false);
    return { ok: false, error: "missing token (set it on the extension options page)" };
  }
  let cookies = [];
  try {
    cookies = await chrome.cookies.getAll({ url });
  } catch (e) {
    cookies = [];
  }
  const payload = {
    url,
    referrer: isHttpUrl(opts.referrer) ? opts.referrer : "",
    user_agent: navigator.userAgent,
    cookies: buildCookieHeader(cookies),
  };
  if (opts.filename) payload.filename = opts.filename;
  try {
    const result = await postAdd(cfg, payload);
    showBadge(true);
    return { ok: true, result };
  } catch (e) {
    showBadge(false);
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: "Download with Artery",
      contexts: ["link"],
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID || !info.linkUrl) return;
  handoff(info.linkUrl, { referrer: tab && tab.url ? tab.url : "" });
});

// Optional interception: cancel the browser's own download and hand the URL to Artery with the
// session cookies and referrer attached. Disabled by default (toggle on the options page).
const recentlyHandled = new Set();

chrome.downloads.onCreated.addListener(async (item) => {
  if (!item || !isHttpUrl(item.url)) return;
  const cfg = await getConfig();
  if (!cfg.interceptDownloads) return;
  if (item.byExtensionId === chrome.runtime.id) return;
  if (recentlyHandled.has(item.url)) {
    recentlyHandled.delete(item.url);
    return;
  }
  recentlyHandled.add(item.url);
  setTimeout(() => recentlyHandled.delete(item.url), 15000);
  try {
    await chrome.downloads.cancel(item.id);
    await chrome.downloads.erase({ id: item.id });
  } catch (e) {
    // The download may already have finished or been erased.
  }
  await handoff(item.url, { referrer: item.referrer || "", filename: item.filename ? "" : "" });
});

// Messages from the options page (connection test runs in the background so it is not blocked
// by the options page's own origin rules).
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "artery-health") {
    (async () => {
      try {
        const res = await fetch(`http://127.0.0.1:${msg.port}/v1/health`);
        const text = await res.text();
        sendResponse({ ok: res.ok, status: res.status, body: text });
      } catch (e) {
        sendResponse({ ok: false, status: 0, body: String(e && e.message ? e.message : e) });
      }
    })();
    return true;
  }
  return false;
});
