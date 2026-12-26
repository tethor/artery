// Options page logic for Artery Download Helper.
const portInput = document.getElementById("port");
const tokenInput = document.getElementById("token");
const interceptInput = document.getElementById("intercept");
const statusEl = document.getElementById("status");

function setStatus(text) {
  statusEl.textContent = text;
}

async function load() {
  const cfg = await chrome.storage.local.get({
    port: 17890,
    token: "",
    interceptDownloads: false,
  });
  portInput.value = cfg.port;
  tokenInput.value = cfg.token;
  interceptInput.checked = !!cfg.interceptDownloads;
}

async function save() {
  const port = Number(portInput.value) || 17890;
  const token = tokenInput.value.trim();
  const interceptDownloads = interceptInput.checked;
  await chrome.storage.local.set({ port, token, interceptDownloads });
  setStatus(`Saved. Using http://127.0.0.1:${port}`);
  return { port, token };
}

document.getElementById("save").addEventListener("click", () => {
  save().catch((e) => setStatus(`Save failed: ${e}`));
});

document.getElementById("test").addEventListener("click", async () => {
  const { port } = await save();
  setStatus(`Checking http://127.0.0.1:${port}/v1/health ...`);
  try {
    const resp = await chrome.runtime.sendMessage({ type: "artery-health", port });
    if (resp && resp.ok) {
      setStatus(`Connected (HTTP ${resp.status}): ${resp.body}`);
    } else {
      setStatus(`Not reachable: ${resp ? resp.body : "no response"}`);
    }
  } catch (e) {
    setStatus(`Not reachable: ${e}`);
  }
});

load().catch((e) => setStatus(`Could not load settings: ${e}`));
