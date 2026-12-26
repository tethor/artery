// Options page logic: automatic pairing (Connect / Reset pairing / Test connection) plus a
// collapsed manual port/token fallback.
const connCard = document.getElementById("connCard");
const connTitle = document.getElementById("connTitle");
const connDetail = document.getElementById("connDetail");
const portInput = document.getElementById("port");
const tokenInput = document.getElementById("token");
const interceptInput = document.getElementById("intercept");
const statusEl = document.getElementById("status");

function setStatus(text) {
  statusEl.textContent = text;
}

function renderStatus(st) {
  if (!st) return;
  portInput.value = st.port || "";
  tokenInput.value = st.token || "";
  interceptInput.checked = !!st.interceptDownloads;
  if (st.connected) {
    connCard.className = "card ok";
    connTitle.textContent = st.connection || `Connected to Artery (port ${st.port})`;
    const lines = [];
    if (st.lastOk) lines.push(`Last handoff: ${st.lastOk}`);
    if (st.pairedExtensionId) lines.push(`Paired extension id: ${st.pairedExtensionId}`);
    connDetail.textContent = lines.join(" · ");
  } else {
    connCard.className = "card bad";
    connTitle.textContent = st.lastError ? `Not connected — ${st.lastError}` : "Not connected";
    connDetail.textContent =
      st.lastErrorHint ||
      "Start Artery (artery.exe) or run artery.exe --api-only, then click Connect. Run `artery.exe --install-native-host` once so the extension can start Artery automatically; run artery.exe --doctor for details.";
  }
}

async function refreshStatus() {
  try {
    const st = await chrome.runtime.sendMessage({ type: "artery-status" });
    renderStatus(st);
  } catch (e) {
    connCard.className = "card bad";
    connTitle.textContent = "Not connected";
    connDetail.textContent = String(e && e.message ? e.message : e);
  }
}

async function connect(force) {
  connTitle.textContent = "Connecting...";
  connDetail.textContent = "Looking for Artery on 127.0.0.1:17890..17899";
  try {
    const st = await chrome.runtime.sendMessage({ type: force ? "artery-connect" : "artery-status" });
    renderStatus(st);
    if (st && st.connected) setStatus(`Connected to Artery on port ${st.port}.`);
    else setStatus(`Not connected: ${(st && st.lastError) || "Artery is not running"}`);
  } catch (e) {
    setStatus(`Connection failed: ${e}`);
  }
}

document.getElementById("connect").addEventListener("click", async () => {
  await connect(true);
});

document.getElementById("reset").addEventListener("click", async () => {
  setStatus("Resetting pairing...");
  try {
    const st = await chrome.runtime.sendMessage({ type: "artery-unpair" });
    renderStatus(st);
    if (st && st.connected) setStatus(`Pairing reset and re-paired on port ${st.port}.`);
    else setStatus(`Pairing reset. ${(st && st.lastError) || "Start Artery and click Connect."}`);
  } catch (e) {
    setStatus(`Reset failed: ${e}`);
  }
});

document.getElementById("test").addEventListener("click", async () => {
  setStatus("Testing connection...");
  try {
    const st = await chrome.runtime.sendMessage({ type: "artery-status" });
    renderStatus(st);
    const port = st.port || Number(portInput.value) || 17890;
    const resp = await chrome.runtime.sendMessage({ type: "artery-health", port });
    if (resp && resp.ok) setStatus(`Connected (HTTP ${resp.status}): ${resp.body}`);
    else setStatus(`Not reachable on port ${port}: ${resp ? resp.body : "no response"}. Run artery.exe --doctor.`);
  } catch (e) {
    setStatus(`Not reachable: ${e}`);
  }
});

document.getElementById("save").addEventListener("click", async () => {
  const port = Number(portInput.value) || 17890;
  const token = tokenInput.value.trim();
  await chrome.storage.local.set({ port, token, connection: token ? `Connected to Artery (port ${port})` : "", lastError: "", lastErrorHint: "", lastErrorAt: 0 });
  setStatus(`Saved manual values. Using http://127.0.0.1:${port}`);
  await refreshStatus();
});

interceptInput.addEventListener("change", async () => {
  await chrome.runtime.sendMessage({ type: "artery-set-intercept", value: interceptInput.checked });
});

(async () => {
  await refreshStatus();
  // First run with no stored pairing: try to connect right away.
  const st = await chrome.runtime.sendMessage({ type: "artery-status" }).catch(() => null);
  if (st && !st.connected) await connect(true);
})();
