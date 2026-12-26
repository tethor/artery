// Popup logic: shows the connection status (auto-paired, no token copy), lists downloadable links
// found on the active tab and queues the checked ones.
const connCard = document.getElementById("connCard");
const connTitle = document.getElementById("connTitle");
const connHint = document.getElementById("connHint");
const connectBtn = document.getElementById("connect");
const listEl = document.getElementById("list");
const countEl = document.getElementById("count");
const resultEl = document.getElementById("result");
const downloadBtn = document.getElementById("download");
const interceptEl = document.getElementById("intercept");

let links = [];

function fileName(url) {
  try {
    const u = new URL(url);
    const last = u.pathname.split("/").filter(Boolean).pop() || u.hostname;
    return decodeURIComponent(last);
  } catch (e) {
    return url;
  }
}

function renderStatus(st) {
  if (!st) return;
  if (st.connected) {
    connCard.className = "card ok";
    connTitle.textContent = st.connection || `Connected to Artery (port ${st.port})`;
    const okLine = st.lastOk ? `Last handoff: ${st.lastOk}` : "";
    connHint.textContent = okLine;
    connectBtn.textContent = "Reconnect";
  } else {
    connCard.className = "card bad";
    connTitle.textContent = st.lastError ? `Not connected — ${st.lastError}` : "Not connected";
    connHint.textContent = st.lastErrorHint || "Start Artery (artery.exe) or run artery.exe --api-only, then click Connect.";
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
  if (links.length === 0) {
    const div = document.createElement("div");
    div.className = "empty";
    div.textContent = "No downloadable links found on this page.";
    listEl.appendChild(div);
  }
  for (const link of links) {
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
    name.textContent = fileName(link.url);
    const sub = document.createElement("div");
    sub.className = "sub";
    const isHls = /\.m3u8(\?|#|$)/i.test(link.url);
    sub.textContent = [isHls ? "HLS" : "", link.label, link.size, link.url].filter(Boolean).join(" · ");
    meta.appendChild(name);
    meta.appendChild(sub);
    row.appendChild(cb);
    row.appendChild(meta);
    listEl.appendChild(row);
  }
  countEl.textContent = `${links.length} found`;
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
  } catch (e) {
    resultEl.textContent = `Failed: ${e}`;
  }
  updateButton();
});

(async () => {
  await refreshStatus();
  refresh().catch((e) => (resultEl.textContent = `Scan failed: ${e}`));
})();
