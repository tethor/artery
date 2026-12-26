// Popup logic: connection status (auto-paired, no token copy), classified link list with filter
// chips (All / HLS / Video / Audio / Files), batch handoff and a Recent handoffs section.
const connCard = document.getElementById("connCard");
const connTitle = document.getElementById("connTitle");
const connHint = document.getElementById("connHint");
const connectBtn = document.getElementById("connect");
const listEl = document.getElementById("list");
const countEl = document.getElementById("count");
const resultEl = document.getElementById("result");
const downloadBtn = document.getElementById("download");
const interceptEl = document.getElementById("intercept");
const filtersEl = document.getElementById("filters");
const recentListEl = document.getElementById("recentList");

let links = [];
let activeFilter = "All";

function fileName(url) {
  try {
    const u = new URL(url);
    const last = u.pathname.split("/").filter(Boolean).pop() || u.hostname;
    return decodeURIComponent(last);
  } catch (e) {
    return url;
  }
}

function typeOf(link) {
  if (link.type) return link.type;
  const u = String(link.url).split("#")[0];
  if (/\.m3u8(\?|#|$)/i.test(u)) return "HLS";
  if (/\.(mp4|mkv|avi|mov|webm|m4v|ts|m4s|mpd|flv)(\?|#|$)/i.test(u)) return "Video";
  if (/\.(mp3|flac|wav|m4a|aac|ogg|opus)(\?|#|$)/i.test(u)) return "Audio";
  if (/\.(jpg|jpeg|png|gif|webp|bmp|svg)(\?|#|$)/i.test(u)) return "Image";
  if (/\.(zip|rar|7z|tar|gz|tgz|bz2|xz|iso)(\?|#|$)/i.test(u)) return "Archive";
  if (/\.(pdf|docx?|xlsx?|pptx?|csv|epub|txt)(\?|#|$)/i.test(u)) return "Document";
  return "File";
}

function matchesFilter(link, filter) {
  const t = typeOf(link);
  if (filter === "All") return true;
  if (filter === "HLS") return t === "HLS";
  if (filter === "Video") return t === "Video";
  if (filter === "Audio") return t === "Audio";
  return t === "Image" || t === "Archive" || t === "Document" || t === "File";
}

function renderStatus(st) {
  if (!st) return;
  if (st.connected) {
    connCard.className = "card ok";
    connTitle.textContent = st.connection || `Connected to Artery (port ${st.port})`;
    connHint.textContent = st.lastOk ? `Last handoff: ${st.lastOk}` : "";
    connectBtn.textContent = "Reconnect";
  } else {
    connCard.className = "card bad";
    connTitle.textContent = st.lastError ? `Not connected — ${st.lastError}` : "Not connected";
    connHint.textContent = st.lastErrorHint || "Start Artery (artery.exe) or run artery.exe --api-only, then click Connect. Run `artery.exe --install-native-host` once so the extension can start Artery automatically.";
    connectBtn.textContent = "Connect";
  }
  interceptEl.checked = !!st.interceptDownloads;
}

async function refreshStatus() {
  try {
    const st = await chrome.runtime.sendMessage({ type: "artery-status" });
    renderStatus(st);
  } catch (e) {
    connCard.className = "card bad";
    connTitle.textContent = "Not connected";
    connHint.textContent = String(e && e.message ? e.message : e);
  }
}

async function collectFromActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs && tabs[0];
  if (!tab || !tab.id) return { ok: false, links: [] };
  try {
    let resp = await chrome.tabs.sendMessage(tab.id, { type: "artery-collect-links" });
    if (!resp || !resp.ok) {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
      resp = await chrome.tabs.sendMessage(tab.id, { type: "artery-collect-links" });
    }
    return resp || { ok: false, links: [] };
  } catch (e) {
    return { ok: false, links: [], error: String(e && e.message ? e.message : e) };
  }
}

function render() {
  listEl.textContent = "";
  const visible = links.filter((l) => matchesFilter(l, activeFilter));
  if (visible.length === 0) {
    const div = document.createElement("div");
    div.className = "empty";
    div.textContent = links.length === 0 ? "No downloadable links found on this page." : `No ${activeFilter} links on this page.`;
    listEl.appendChild(div);
  }
  for (const link of visible) {
    const t = typeOf(link);
    const row = document.createElement("label");
    row.className = "row";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = true;
    cb.dataset.url = link.url;
    const meta = document.createElement("div");
    meta.className = "meta";
    const name = document.createElement("div");
    name.className = "name";
    const badge = document.createElement("span");
    badge.className = `badge ${t}`;
    badge.textContent = t;
    const title = document.createElement("span");
    title.textContent = fileName(link.url);
    title.style.overflow = "hidden";
    title.style.textOverflow = "ellipsis";
    name.appendChild(badge);
    name.appendChild(title);
    const sub = document.createElement("div");
    sub.className = "sub";
    sub.textContent = [link.label, link.size, link.url].filter(Boolean).join(" · ");
    meta.appendChild(name);
    meta.appendChild(sub);
    row.appendChild(cb);
    row.appendChild(meta);
    listEl.appendChild(row);
  }
  countEl.textContent = `${visible.length} of ${links.length} found`;
  updateButton();
}

function selectedUrls() {
  return Array.from(listEl.querySelectorAll('input[type="checkbox"]:checked')).map((cb) => cb.dataset.url);
}

function updateButton() {
  const n = selectedUrls().length;
  downloadBtn.disabled = n === 0;
  downloadBtn.textContent = n > 0 ? `Download ${n} selected with Artery` : "Download selected with Artery";
}

function timeAgo(ms) {
  const s = Math.max(0, Math.floor((Date.now() - Number(ms || 0)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

async function refreshRecent() {
  const cur = await chrome.storage.local.get({ recent: [] });
  const list = Array.isArray(cur.recent) ? cur.recent : [];
  recentListEl.textContent = "";
  if (list.length === 0) {
    const div = document.createElement("div");
    div.className = "empty";
    div.textContent = "Nothing handed off yet.";
    recentListEl.appendChild(div);
    return;
  }
  for (const item of list) {
    const row = document.createElement("div");
    row.className = "recent-row";
    const dot = document.createElement("span");
    dot.className = `dot ${item.ok ? "ok" : "fail"}`;
    dot.textContent = item.ok ? "\u2713" : "\u2717";
    const rname = document.createElement("span");
    rname.className = "rname";
    rname.textContent = item.name || item.url;
    rname.title = item.error ? `${item.url}\n${item.error}` : item.url;
    const rtime = document.createElement("span");
    rtime.className = "rtime";
    rtime.textContent = timeAgo(item.at);
    const again = document.createElement("button");
    again.type = "button";
    again.textContent = "Again";
    again.addEventListener("click", async () => {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const referrer = tabs && tabs[0] && tabs[0].url ? tabs[0].url : "";
      resultEl.textContent = `Queueing ${item.name || item.url}...`;
      const resp = await chrome.runtime.sendMessage({ type: "artery-add-batch", urls: [item.url], referrer });
      resultEl.textContent = resp.queued ? `Queued ${item.name || item.url}` : `Failed: ${resp.error || "unknown error"}`;
      await refreshStatus();
      await refreshRecent();
    });
    row.appendChild(dot);
    row.appendChild(rname);
    row.appendChild(rtime);
    row.appendChild(again);
    recentListEl.appendChild(row);
  }
}

async function refresh() {
  const resp = await collectFromActiveTab();
  links = (resp && resp.links) || [];
  if (links.length > 300) links = links.slice(0, 300);
  render();
}

connectBtn.addEventListener("click", async () => {
  connectBtn.disabled = true;
  connTitle.textContent = "Connecting...";
  connHint.textContent = "Looking for Artery on 127.0.0.1:17890..17899";
  try {
    const st = await chrome.runtime.sendMessage({ type: "artery-connect" });
    renderStatus(st);
    if (st && st.connected) resultEl.textContent = "Connected. Ready to hand off downloads.";
  } catch (e) {
    connTitle.textContent = "Not connected";
    connHint.textContent = String(e && e.message ? e.message : e);
  }
  connectBtn.disabled = false;
});

filtersEl.addEventListener("click", (e) => {
  const btn = e.target && e.target.closest ? e.target.closest("button.chip") : null;
  if (!btn) return;
  activeFilter = btn.dataset.filter || "All";
  for (const chip of filtersEl.querySelectorAll("button.chip")) {
    chip.classList.toggle("active", chip === btn);
  }
  render();
});

document.getElementById("refresh").addEventListener("click", () => {
  refresh().catch((e) => (resultEl.textContent = `Scan failed: ${e}`));
});
document.getElementById("selectAll").addEventListener("click", () => {
  for (const cb of listEl.querySelectorAll('input[type="checkbox"]')) cb.checked = true;
  updateButton();
});
document.getElementById("selectNone").addEventListener("click", () => {
  for (const cb of listEl.querySelectorAll('input[type="checkbox"]')) cb.checked = false;
  updateButton();
});
listEl.addEventListener("change", updateButton);
interceptEl.addEventListener("change", async () => {
  await chrome.runtime.sendMessage({ type: "artery-set-intercept", value: interceptEl.checked });
});
document.getElementById("options").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

downloadBtn.addEventListener("click", async () => {
  const urls = selectedUrls();
  if (urls.length === 0) return;
  downloadBtn.disabled = true;
  resultEl.textContent = `Queueing ${urls.length} link(s)...`;
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const referrer = tabs && tabs[0] && tabs[0].url ? tabs[0].url : "";
    const resp = await chrome.runtime.sendMessage({ type: "artery-add-batch", urls, referrer });
    resultEl.textContent = `Queued ${resp.queued} link(s)` + (resp.failed ? `, ${resp.failed} failed${resp.error ? ` (${resp.error})` : ""}` : "");
    await refreshStatus();
    await refreshRecent();
  } catch (e) {
    resultEl.textContent = `Failed: ${e}`;
  }
  updateButton();
});

(async () => {
  await refreshStatus();
  await refreshRecent();
  refresh().catch((e) => (resultEl.textContent = `Scan failed: ${e}`));
})();
