#!/usr/bin/env node
// Rakuten Drive transfer helper for Artery.
//
// Resolves a public transfer link (https://www.rakuten-drive.com/transfer/download/<KEY>)
// through Rakuten Drive's public web API (no browser session needed), asks for a signed CDN
// URL per file, and hands each URL to the local Artery loopback API. The signed CDN URLs
// support HTTP Range, so Artery downloads each file in parallel with multiple connections.
//
// Usage:
//   node tools/rakuten-drive.mjs <transfer-url> [--list] [--add <index|name-substring|all>]
//        [--api http://127.0.0.1:17890] [--token <hex>] [--json]
//
// Token/port default to the api.json that a running Artery writes next to state.json:
//   Windows: %LOCALAPPDATA%\Artery\api.json
//   macOS/Linux: ~/.artery/api.json
//
// Requires Node 18+ (global fetch). No third-party dependencies.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SITE = "https://www.rakuten-drive.com";
const API_ORIGIN = "https://api.rakuten-drive.com";
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const baseHeaders = {
  Origin: SITE,
  Referer: `${SITE}/`,
  "User-Agent": BROWSER_UA,
  Accept: "application/json, text/plain, */*",
};

function usage() {
  console.log(`Usage: node tools/rakuten-drive.mjs <transfer-url> [options]

  --list                 Print the file count/total size and the first 20 files.
  --add <selector>       Queue files with Artery: a 1-based index (as shown by --list),
                         a case-insensitive name substring, or "all".
  --api <url>            Artery API base URL (default: from api.json, else http://127.0.0.1:17890).
  --token <hex>          Artery API token (default: from api.json).
  --json                 Print machine-readable JSON instead of text.
  --help                 Show this help.

The transfer link is a single-page app; this tool calls the same JSON API the page uses.
Only download content you are entitled to.`);
}

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const opts = { url: "", list: false, add: null, api: "", token: "", json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--list") opts.list = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else if (a === "--add") {
      if (i + 1 >= argv.length) fail("--add needs a value (index, name substring, or all)");
      opts.add = argv[++i];
    } else if (a === "--api") {
      if (i + 1 >= argv.length) fail("--api needs a URL");
      opts.api = argv[++i];
    } else if (a === "--token") {
      if (i + 1 >= argv.length) fail("--token needs a value");
      opts.token = argv[++i];
    } else if (a.startsWith("--")) {
      fail(`unknown option: ${a}`);
    } else if (!opts.url) {
      opts.url = a;
    } else {
      fail(`unexpected argument: ${a}`);
    }
  }
  return opts;
}

function apiJsonPath() {
  if (process.platform === "win32") {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(base, "Artery", "api.json");
  }
  return path.join(os.homedir(), ".artery", "api.json");
}

function loadApiConfig(opts) {
  let port = 17890;
  let token = "";
  let base = opts.api;
  try {
    const info = JSON.parse(fs.readFileSync(apiJsonPath(), "utf8"));
    if (info && typeof info.port === "number") port = info.port;
    if (info && typeof info.token === "string") token = info.token;
  } catch {
    // No api.json yet: fall back to defaults / explicit flags.
  }
  if (base) {
    try {
      const u = new URL(base);
      if (u.port) port = Number(u.port);
      base = `${u.protocol}//${u.host}`;
    } catch {
      fail(`invalid --api URL: ${opts.api}`);
    }
  } else {
    base = `http://127.0.0.1:${port}`;
  }
  if (opts.token) token = opts.token;
  return { base, port, token };
}

function transferKey(url) {
  let m = url.match(/\/transfer\/download\/([A-Za-z0-9]+)/);
  if (m) return m[1];
  if (/^[A-Za-z0-9]{6,}$/.test(url)) return url;
  return "";
}

function formatBytes(n) {
  const num = Number(n) || 0;
  if (num >= 1024 ** 3) return `${(num / 1024 ** 3).toFixed(2)} GiB`;
  if (num >= 1024 ** 2) return `${(num / 1024 ** 2).toFixed(2)} MiB`;
  if (num >= 1024) return `${(num / 1024).toFixed(1)} KiB`;
  return `${num} B`;
}

function basename(p) {
  const parts = String(p).split(/[\\/]/);
  return parts[parts.length - 1] || "download.bin";
}

async function readJson(res, what) {
  const text = await res.text();
  if (!res.ok) throw new Error(`${what} failed: HTTP ${res.status} ${text.slice(0, 300)}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${what} returned invalid JSON: ${text.slice(0, 200)}`);
  }
}

async function queryTransfer(key) {
  const res = await fetch(`${API_ORIGIN}/transfer/v1/key/relay/query/${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { ...baseHeaders, "Content-Type": "application/json" },
    body: "{}",
  });
  return readJson(res, "transfer query");
}

async function listFiles(key, meta) {
  const server = String(meta.server || "").endsWith("/") ? meta.server : `${meta.server}/`;
  const count = Number(meta.file_count) || 0;
  const pageSize = 200;
  const files = [];
  let start = 0;
  while (start < count) {
    const end = Math.min(start + pageSize - 1, count - 1);
    const url = `${server}v1/link/${encodeURIComponent(key)}/list?start_pos=${start}&end_pos=${end}&transfer_id=${encodeURIComponent(meta.transfer_id)}`;
    const res = await fetch(url, { headers: baseHeaders });
    const data = await readJson(res, "file list");
    const batch = Array.isArray(data.files) ? data.files : [];
    if (batch.length === 0) break;
    for (const f of batch) files.push(f);
    start += batch.length;
  }
  return files;
}

async function viewFile(key, meta, file) {
  const server = String(meta.server || "").endsWith("/") ? meta.server : `${meta.server}/`;
  const res = await fetch(`${server}v1/link/${encodeURIComponent(key)}/view`, {
    method: "POST",
    headers: { ...baseHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({
      path: file.path,
      size: file.size,
      user_id: meta.user_id,
      app_version: "v21.11.10",
      os_type: "web",
    }),
  });
  const data = await readJson(res, "file view");
  if (!data || !data.url) throw new Error("file view returned no signed url");
  return data.url;
}

async function addToArtery(cfg, signedUrl, filename) {
  if (!cfg.token) fail(`no Artery API token; read ${apiJsonPath()} or pass --token`);
  const res = await fetch(`${cfg.base}/v1/add`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Artery-Token": cfg.token },
    body: JSON.stringify({
      url: signedUrl,
      filename,
      referrer: `${SITE}/`,
      user_agent: BROWSER_UA,
      headers: [
        { name: "Origin", value: SITE },
        { name: "Referer", value: `${SITE}/` },
      ],
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Artery API HTTP ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

function selectFiles(files, selector) {
  const sel = String(selector).trim();
  if (sel.toLowerCase() === "all") return files.slice();
  if (/^\d+$/.test(sel)) {
    const idx = Number(sel) - 1;
    if (idx < 0 || idx >= files.length) fail(`index ${sel} is out of range (1..${files.length})`);
    return [files[idx]];
  }
  const needle = sel.toLowerCase();
  return files.filter((f) => String(f.path).toLowerCase().includes(needle));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    usage();
    return;
  }
  if (!opts.url) {
    usage();
    process.exit(2);
  }
  const key = transferKey(opts.url);
  if (!key) fail(`cannot extract a transfer key from: ${opts.url}`);

  let meta;
  try {
    meta = await queryTransfer(key);
  } catch (e) {
    fail(String(e.message || e));
  }
  if (!meta || !meta.server) fail("transfer query returned no server URL (link expired or invalid?)");

  let files;
  try {
    files = await listFiles(key, meta);
  } catch (e) {
    fail(String(e.message || e));
  }

  if (opts.json && !opts.add) {
    console.log(JSON.stringify({ key, transfer_id: meta.transfer_id, file_count: files.length, total: files.reduce((a, f) => a + (Number(f.size) || 0), 0), files }, null, 2));
    return;
  }

  if (opts.list || !opts.add) {
    const total = files.reduce((a, f) => a + (Number(f.size) || 0), 0);
    console.log(`${files.length} files, ${formatBytes(total)} (${total} bytes)`);
    const shown = files.slice(0, 20);
    shown.forEach((f, i) => {
      console.log(`[${i + 1}] ${basename(f.path)}  ${formatBytes(f.size)}  ${f.path}`);
    });
    if (files.length > shown.length) console.log(`... ${files.length - shown.length} more`);
  }

  if (!opts.add) return;

  const chosen = selectFiles(files, opts.add);
  if (chosen.length === 0) fail(`no files match "${opts.add}"`);
  const cfg = loadApiConfig(opts);
  const results = [];
  for (const f of chosen) {
    const name = basename(f.path);
    let signed;
    try {
      signed = await viewFile(key, meta, f);
    } catch (e) {
      if (opts.json) results.push({ path: f.path, ok: false, error: String(e.message || e) });
      else console.error(`error: ${name}: ${e.message || e}`);
      continue;
    }
    try {
      const resp = await addToArtery(cfg, signed, name);
      results.push({ path: f.path, name, size: f.size, ok: true, response: resp });
      if (!opts.json) console.log(`queued: ${name} -> job ${resp.id}`);
    } catch (e) {
      results.push({ path: f.path, name, size: f.size, ok: false, error: String(e.message || e) });
      if (!opts.json) console.error(`error: ${name}: ${e.message || e}`);
    }
  }
  if (opts.json) console.log(JSON.stringify(results, null, 2));
  const failed = results.filter((r) => !r.ok).length;
  if (failed > 0) process.exit(1);
}

main().catch((e) => fail(String(e && e.stack ? e.stack : e)));
