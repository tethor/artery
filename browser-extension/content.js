// Content script: collects downloadable links on the current page for the Artery popup and the
// "Download all links on page" context menu. Runs in the isolated world; answers messages only.
(() => {
  // Keep the main-world hook (hook.js) in sync with the interception setting, and relay the
  // single-use download URLs it catches before the browser's own request consumes them.
  function broadcastConfig(cfg) {
    try {
      window.postMessage({ __arteryConfig: true, interceptDownloads: !!(cfg && cfg.interceptDownloads) }, "*");
    } catch (e) {
      // Messaging is best-effort.
    }
  }
  try {
    chrome.storage.local.get({ interceptDownloads: true }).then(broadcastConfig).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.interceptDownloads) {
        broadcastConfig({ interceptDownloads: changes.interceptDownloads.newValue });
      }
    });
  } catch (e) {
    // Storage may be unavailable on restricted pages.
  }
  window.addEventListener("message", (ev) => {
    if (ev.source !== window || !ev.data || !ev.data.__arteryHandoff) return;
    const url = String(ev.data.url || "");
    if (!/^https?:\/\//i.test(url)) return;
    try {
      chrome.runtime.sendMessage({ type: "artery-handoff", url, referrer: location.href }).catch(() => {});
    } catch (e) {
      // Extension context may have been invalidated.
    }
  });

  const EXT_RE =
    /\.(m3u8|mpd|zip|rar|7z|tar|gz|tgz|bz2|xz|pdf|exe|msi|dmg|pkg|iso|img|apk|deb|rpm|mp4|mkv|avi|mov|webm|mp3|flac|wav|m4a|ogg|jpg|jpeg|png|gif|webp|bmp|svg|doc|docx|xls|xlsx|ppt|pptx|csv|epub|bin|dat|torrent)(\?|#|$)/i;

  function absUrl(raw) {
    try {
      return new URL(raw, document.baseURI).href;
    } catch (e) {
      return null;
    }
  }

  function isDownloadable(url) {
    if (!url || !/^https?:\/\//i.test(url)) return false;
    return EXT_RE.test(url.split("#")[0]);
  }

  function labelFor(el) {
    const text = (el.textContent || "").trim().replace(/\s+/g, " ");
    if (text && text.length <= 160) return text;
    return el.getAttribute("aria-label") || el.getAttribute("title") || "";
  }

  function visibleSize(el) {
    let node = el;
    for (let depth = 0; depth < 3 && node; depth++, node = node.parentElement) {
      const m = (node.textContent || "").match(/(\d+(?:[.,]\d+)?)\s*(B|KB|MB|GB|TB)\b/i);
      if (m) return `${m[1]} ${m[2].toUpperCase()}`;
    }
    return "";
  }

  function collectLinks() {
    const seen = new Set();
    const out = [];
    function add(raw, label, size) {
      const url = absUrl(raw);
      if (!isDownloadable(url)) return;
      if (seen.has(url)) return;
      seen.add(url);
      out.push({ url, label: label || "", size: size || "" });
    }

    for (const a of document.querySelectorAll("a[href]")) {
      add(a.getAttribute("href"), labelFor(a), visibleSize(a));
    }
    for (const m of document.querySelectorAll("video[src], audio[src], source[src], img[src]")) {
      add(m.getAttribute("src"), m.getAttribute("alt") || m.getAttribute("title") || "", "");
    }
    try {
      for (const e of performance.getEntriesByType("resource")) {
        if (e && e.name) add(e.name, "", "");
      }
    } catch (e) {
      // performance entries are best-effort
    }
    return out;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === "artery-collect-links") {
      try {
        sendResponse({ ok: true, links: collectLinks(), pageUrl: location.href });
      } catch (e) {
        sendResponse({ ok: false, links: [], error: String(e && e.message ? e.message : e) });
      }
    }
    return false;
  });
})();
