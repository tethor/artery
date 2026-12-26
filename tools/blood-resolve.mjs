#!/usr/bin/env node
// Browser-assisted link resolver for Artery, powered by Blood Browser.
//
// Many "landing" pages (transfer sites, SPA download portals, anything whose real file URL is
// produced by JavaScript or an API call) are rejected by Artery as HTML pages. This tool drives a
// real browser session through Blood Browser's DevTools (CDP) endpoint, captures the network
// responses and DOM links that appear while the page loads (and while optional scripted actions
// click through it), and prints or queues the direct file URLs it finds, together with the
// filename, size, referrer and the browser session cookies Artery needs to fetch them.
//
// Usage:
//   node tools/blood-resolve.mjs <page-url> [options]
//
//   --add                  Queue every candidate with the local Artery API (POST /v1/add).
//   --json                 Machine-readable JSON output.
//   --list                 Print candidates (default).
//   --actions '<json>'     Blood Browser-style actions to run on the page before collecting,
//                          e.g. '[{"click":"text=Download"},{"click":"text=Save to Computer"}]'.
//   --bb <cmd>             Command that runs Blood Browser (default: auto-detect `blood-browser`
//                          on PATH, or `~/.local/bin/blood-browser` inside WSL on Windows).
//   --cdp <url|port>       Attach to an already running `blood-browser serve --cdp` listener
//                          instead of starting one.
//   --timeout <ms>         Overall deadline in milliseconds (default: 60000).
//   --settle <ms>          Extra quiet time after load/actions to let requests appear (default: 1500).
//   --api <url>            Artery API base URL (default: from api.json, else http://127.0.0.1:17890).
//   --token <hex>          Artery API token (default: from api.json).
//   --help                 Show this help.
//
// Token/port default to the api.json that a running Artery writes next to state.json:
//   Windows: %LOCALAPPDATA%\Artery\api.json
//   macOS/Linux: ~/.artery/api.json
//
// Requires Node 22+ (built-in WebSocket for the CDP connection) and Blood Browser 0.1+.
// No third-party dependencies.

import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const DEFAULT_TIMEOUT = 60000;
const DEFAULT_SETTLE = 1500;
const IDLE_MS = 500;

// ---------------------------------------------------------------------------------------------
// Classification data
// ---------------------------------------------------------------------------------------------

export const DIRECT_EXTENSIONS = new Set([
  ".zip", ".rar", ".7z", ".tar", ".gz", ".tgz", ".bz2", ".xz", ".zst",
  ".exe", ".msi", ".dmg", ".iso", ".img", ".pkg", ".apk", ".ipa", ".deb", ".rpm", ".appimage",
  ".pdf", ".epub", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".rtf",
  ".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v", ".mpg", ".mpeg", ".wmv",
  ".mp3", ".flac", ".wav", ".m4a", ".ogg", ".opus", ".aac", ".m3u8",
  ".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".tif", ".tiff", ".psd",
  ".bin", ".dat", ".torrent",
]);

export const DIRECT_MIME_TYPES = new Set([
  "application/octet-stream", "binary/octet-stream", "application/binary",
  "application/zip", "application/x-zip-compressed", "application/x-zip",
  "application/x-rar-compressed", "application/vnd.rar", "application/x-rar",
  "application/x-7z-compressed", "application/x-7z", "application/x-tar",
  "application/gzip", "application/x-gzip", "application/x-bzip2", "application/x-xz",
  "application/x-compress", "application/zstd", "application/x-archive",
  "application/pdf", "application/x-pdf", "application/epub+zip", "application/x-mobipocket-ebook",
  "application/x-msdownload", "application/x-msdos-program", "application/x-msi",
  "application/vnd.microsoft.portable-executable", "application/x-apple-diskimage",
  "application/x-iso9660-image", "application/vnd.android.package-archive",
  "application/java-archive", "application/vnd.debian.binary-package",
  "application/x-debian-package", "application/x-rpm", "application/x-redhat-package-manager",
  "application/x-mpegurl", "application/vnd.apple.mpegurl", "application/mpegurl",
  "application/msword", "application/vnd.ms-excel", "application/vnd.ms-powerpoint",
  "application/rtf",
]);

const DOCUMENT_MIME_EXACT = new Set([
  "application/json", "application/xml", "application/javascript", "application/x-javascript",
  "application/ecmascript", "application/wasm", "application/x-www-form-urlencoded",
  "application/multipart/form-data", "multipart/form-data", "image/svg+xml",
  "application/ld+json", "application/xhtml+xml", "application/rss+xml", "application/atom+xml",
]);

// ---------------------------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------------------------

export function normalizeContentType(value) {
  return String(value || "").split(";")[0].trim().toLowerCase();
}

export function normalizeHeaders(headers) {
  const out = {};
  if (!headers) return out;
  if (Array.isArray(headers)) {
    for (const h of headers) {
      if (!h || !h.name) continue;
      out[String(h.name).toLowerCase()] = String(h.value ?? "");
    }
    return out;
  }
  if (typeof headers === "object") {
    for (const [k, v] of Object.entries(headers)) out[String(k).toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v ?? "");
  }
  return out;
}

export function parseContentDisposition(value) {
  const result = { type: "", filename: "" };
  if (!value || typeof value !== "string") return result;
  const text = value.trim();
  if (!text) return result;
  const semi = text.indexOf(";");
  result.type = (semi === -1 ? text : text.slice(0, semi)).trim().toLowerCase();
  if (semi === -1) return result;
  const rest = text.slice(semi + 1);
  const params = {};
  let i = 0;
  while (i < rest.length) {
    while (i < rest.length && /[\s;]/.test(rest[i])) i++;
    if (i >= rest.length) break;
    const eq = rest.indexOf("=", i);
    if (eq === -1) break;
    const key = rest.slice(i, eq).trim().toLowerCase();
    i = eq + 1;
    while (i < rest.length && /\s/.test(rest[i])) i++;
    let val = "";
    if (rest[i] === '"') {
      i++;
      while (i < rest.length) {
        const ch = rest[i];
        if (ch === "\\" && i + 1 < rest.length) {
          val += rest[i + 1];
          i += 2;
          continue;
        }
        if (ch === '"') {
          i++;
          break;
        }
        val += ch;
        i++;
      }
    } else {
      const start = i;
      while (i < rest.length && rest[i] !== ";") i++;
      val = rest.slice(start, i).trim();
    }
    if (key) params[key] = val;
    while (i < rest.length && rest[i] !== ";") i++;
  }
  if (params["filename*"]) {
    const raw = params["filename*"];
    const m = raw.match(/^[^']*'[^']*'(.*)$/);
    const encoded = m ? m[1] : raw;
    try {
      result.filename = decodeURIComponent(encoded);
    } catch {
      result.filename = encoded;
    }
  }
  if (!result.filename && params["filename"]) result.filename = params["filename"];
  return result;
}

export function filenameFromUrl(url) {
  try {
    const u = new URL(url);
    if (u.pathname.endsWith("/")) return "";
    const seg = u.pathname.split("/").filter(Boolean).pop() || "";
    if (!seg) return "";
    try {
      return decodeURIComponent(seg);
    } catch {
      return seg;
    }
  } catch {
    return "";
  }
}

export function extensionOf(name) {
  const base = String(name || "").split(/[\\/]/).pop() || "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot).toLowerCase();
}

export function urlExtension(url) {
  try {
    const u = new URL(url);
    const seg = u.pathname.split("/").filter(Boolean).pop() || "";
    return extensionOf(seg);
  } catch {
    return "";
  }
}

export function isDocumentContentType(contentType) {
  const base = normalizeContentType(contentType);
  if (!base) return false;
  if (base.startsWith("text/")) return true;
  if (DOCUMENT_MIME_EXACT.has(base)) return true;
  if (base.endsWith("+json") || base.endsWith("+xml")) return true;
  return false;
}

export function isDirectContentType(contentType) {
  const base = normalizeContentType(contentType);
  if (!base) return false;
  if (isDocumentContentType(base)) return false;
  if (base.startsWith("video/") || base.startsWith("audio/")) return true;
  if (base.startsWith("image/")) return true;
  if (DIRECT_MIME_TYPES.has(base)) return true;
  if (base.startsWith("application/vnd.openxmlformats-officedocument.")) return true;
  if (base.startsWith("application/vnd.oasis.opendocument.")) return true;
  return false;
}

function statusOk(status) {
  const n = Number(status);
  return Number.isFinite(n) && n >= 200 && n < 300;
}

export function responseToCandidate(entry, pageUrl = "") {
  if (!entry || !entry.url) return null;
  let url;
  try {
    url = new URL(entry.url, pageUrl || undefined);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!statusOk(entry.status ?? 200)) return null;
  const headers = normalizeHeaders(entry.headers);
  const contentType = normalizeContentType(headers["content-type"] || entry.mimeType || "");
  const disposition = parseContentDisposition(headers["content-disposition"] || "");
  const ext = urlExtension(url.href);
  let reason = "";
  if (disposition.type === "attachment" || disposition.filename) {
    // Ad/tracking beacons often force a download of a script/JSON blob with a generic name
    // (`Content-Disposition: attachment; filename=f.txt`). Only trust a disposition on a
    // document content type when the filename or URL names a real file type.
    const docType = contentType && isDocumentContentType(contentType);
    if (!docType || DIRECT_EXTENSIONS.has(extensionOf(disposition.filename)) || DIRECT_EXTENSIONS.has(ext)) reason = "disposition";
  } else if (contentType && isDirectContentType(contentType)) reason = "content-type";
  else if (DIRECT_EXTENSIONS.has(ext) && (!contentType || !isDocumentContentType(contentType))) reason = "extension";
  if (!reason) return null;
  const rawLength = headers["content-length"];
  const size = rawLength && /^\d+$/.test(String(rawLength).trim()) ? Number(rawLength) : null;
  return {
    url: url.href,
    filename: disposition.filename || filenameFromUrl(url.href),
    size,
    contentType: contentType || null,
    method: String(entry.method || "GET").toUpperCase(),
    referrer: pageUrl || "",
    source: "network",
    reason,
  };
}

export function linkToCandidate(link, pageUrl = "") {
  const href = typeof link === "string" ? link : link && link.href;
  if (!href) return null;
  let url;
  try {
    url = new URL(href, pageUrl || undefined);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const rawDownload = typeof link === "object" && link ? link.download : null;
  const hasDownload = rawDownload !== null && rawDownload !== undefined && rawDownload !== false;
  let reason = "";
  if (hasDownload) reason = "download-attribute";
  else if (DIRECT_EXTENSIONS.has(urlExtension(url.href))) reason = "extension";
  if (!reason) return null;
  const downloadName = typeof rawDownload === "string" ? rawDownload.trim() : "";
  const filename = downloadName && downloadName.toLowerCase() !== "true" ? downloadName : filenameFromUrl(url.href);
  return {
    url: url.href,
    filename,
    fromDownload: Boolean(downloadName && downloadName.toLowerCase() !== "true"),
    size: null,
    contentType: null,
    method: "GET",
    referrer: pageUrl || "",
    source: "dom",
    reason,
  };
}

export function buildCookieHeader(cookies, url, now = Date.now()) {
  if (!Array.isArray(cookies) || cookies.length === 0) return "";
  let u;
  try {
    u = new URL(url);
  } catch {
    return "";
  }
  const host = u.hostname.toLowerCase();
  const reqPath = u.pathname || "/";
  const secureTransport = u.protocol === "https:";
  const parts = [];
  for (const c of cookies) {
    if (!c || !c.name) continue;
    if (c.secure && !secureTransport) continue;
    const expires = Number(c.expires);
    if (Number.isFinite(expires) && expires > 0 && expires * 1000 <= now) continue;
    const domain = String(c.domain || "").toLowerCase();
    if (domain) {
      const bare = domain.replace(/^\./, "");
      const matches = domain.startsWith(".") ? host === bare || host.endsWith("." + bare) : host === bare;
      if (!matches) continue;
    }
    const cookiePath = String(c.path || "/");
    if (cookiePath !== "/") {
      const prefix = cookiePath.endsWith("/") ? cookiePath : cookiePath + "/";
      if (reqPath !== cookiePath && !reqPath.startsWith(prefix)) continue;
    }
    parts.push(`${c.name}=${c.value ?? ""}`);
  }
  return parts.join("; ");
}

export function extractCandidates({ pageUrl = "", responses = [], links = [], cookies = [], now = Date.now() } = {}) {
  const byUrl = new Map();
  for (const response of responses) {
    const candidate = responseToCandidate(response, pageUrl);
    if (!candidate) continue;
    const existing = byUrl.get(candidate.url);
    if (!existing) {
      byUrl.set(candidate.url, candidate);
      continue;
    }
    // Prefer response metadata (disposition/content-length) over an earlier partial entry.
    existing.filename = candidate.filename || existing.filename;
    existing.size = candidate.size ?? existing.size;
    existing.contentType = candidate.contentType || existing.contentType;
    if (candidate.reason === "disposition" || !existing.reason) existing.reason = candidate.reason || existing.reason;
  }
  for (const link of links) {
    const candidate = linkToCandidate(link, pageUrl);
    if (!candidate) continue;
    const existing = byUrl.get(candidate.url);
    if (!existing) {
      byUrl.set(candidate.url, candidate);
      continue;
    }
    // A download attribute names the file better than a URL path, unless the server sent a
    // Content-Disposition filename (which is authoritative).
    if (candidate.fromDownload && existing.reason !== "disposition") existing.filename = candidate.filename;
    else if (!existing.filename && candidate.filename) existing.filename = candidate.filename;
    if (candidate.reason === "download-attribute" && existing.reason === "extension") existing.reason = candidate.reason;
  }
  return [...byUrl.values()].map((c) => ({
    url: c.url,
    filename: c.filename || "download",
    size: c.size ?? null,
    contentType: c.contentType || null,
    method: "GET",
    referrer: pageUrl || c.referrer || "",
    cookies: buildCookieHeader(cookies, c.url, now),
    source: c.source,
    reason: c.reason,
  }));
}

export function buildAddBody(candidate, userAgent = "", pageUrl = "") {
  return {
    url: candidate.url,
    filename: candidate.filename || filenameFromUrl(candidate.url) || "download",
    referrer: candidate.referrer || pageUrl || "",
    user_agent: userAgent || "",
    cookies: candidate.cookies || "",
  };
}

// ---------------------------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------------------------

function normalizeClick(value, where) {
  if (typeof value === "string") {
    const s = value.trim();
    if (!s) throw new Error(`${where}: click target is empty`);
    if (s.startsWith("css=")) return { type: "click", selector: s.slice(4) };
    if (s.startsWith("selector=")) return { type: "click", selector: s.slice(9) };
    if (s.startsWith("text=")) return { type: "click", text: s.slice(5) };
    return { type: "click", text: s };
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    if (typeof value.selector === "string" && value.selector.trim()) return { type: "click", selector: value.selector.trim() };
    const text = value.text ?? value.name ?? value.label;
    if (typeof text === "string" && text.trim()) return { type: "click", text: text.trim() };
  }
  throw new Error(`${where}: click needs a text label, "text=...", "css=..." or {selector|text}`);
}

function normalizeAction(item, idx) {
  const where = `actions[${idx}]`;
  if (typeof item === "string") return normalizeClick(item, where);
  if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error(`${where} must be an object or string`);
  if ("click" in item) return normalizeClick(item.click, where);
  if ("wait" in item || "sleep" in item) {
    const w = "wait" in item ? item.wait : item.sleep;
    if (typeof w === "number") {
      if (!Number.isFinite(w) || w < 0) throw new Error(`${where}: wait needs a non-negative number of milliseconds`);
      return { type: "wait", ms: w };
    }
    if (typeof w === "string") {
      const s = w.trim();
      if (/^\d+$/.test(s)) return { type: "wait", ms: Number(s) };
      if (s.startsWith("text=")) return { type: "wait", text: s.slice(5), timeoutMs: 10000 };
      return { type: "wait", selector: s, timeoutMs: 10000 };
    }
    if (w && typeof w === "object") {
      const timeoutMs = Number(w.timeoutMs ?? w.timeout ?? 10000);
      if (typeof w.selector === "string" && w.selector.trim()) return { type: "wait", selector: w.selector.trim(), timeoutMs };
      if (typeof w.text === "string" && w.text.trim()) return { type: "wait", text: w.text.trim(), timeoutMs };
      if (w.ms !== undefined || w.sleep !== undefined) {
        const ms = Number(w.ms ?? w.sleep);
        if (Number.isFinite(ms) && ms >= 0) return { type: "wait", ms };
      }
    }
    throw new Error(`${where}: wait needs {ms}, {selector} or {text}`);
  }
  if ("fill" in item) {
    const f = item.fill;
    if (!f || typeof f !== "object" || Array.isArray(f)) throw new Error(`${where}: fill needs {"selector":"...","value":"..."}`);
    const selector = typeof f.selector === "string" ? f.selector.trim() : "";
    if (!selector) throw new Error(`${where}: fill needs a selector`);
    if (typeof f.value !== "string") throw new Error(`${where}: fill needs a string value`);
    return { type: "fill", selector, value: f.value };
  }
  if ("eval" in item || "evaluate" in item) {
    const script = "eval" in item ? item.eval : item.evaluate;
    if (typeof script !== "string" || !script.trim()) throw new Error(`${where}: eval needs a JavaScript string`);
    return { type: "eval", script };
  }
  if ("navigate" in item) {
    if (typeof item.navigate !== "string" || !item.navigate.trim()) throw new Error(`${where}: navigate needs a URL`);
    return { type: "navigate", url: item.navigate.trim() };
  }
  throw new Error(`${where}: unsupported action (use click, wait, fill, eval or navigate)`);
}

export function parseActions(input) {
  let raw = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch (e) {
      throw new Error(`--actions is not valid JSON: ${e.message}`);
    }
  }
  if (!Array.isArray(raw)) throw new Error("--actions must be a JSON array of actions");
  return raw.map((item, idx) => normalizeAction(item, idx));
}

export function clickExpression(action) {
  const selector = action.selector ? JSON.stringify(action.selector) : "null";
  const text = action.text ? JSON.stringify(action.text) : "null";
  return `(() => {
  const selector = ${selector};
  const wanted = ${text};
  const norm = (s) => String(s == null ? "" : s).replace(/\\s+/g, " ").trim().toLowerCase();
  const label = (e) => norm([e.textContent, e.value, e.getAttribute && e.getAttribute("aria-label"), e.getAttribute && e.getAttribute("title")].filter(Boolean).join(" "));
  let el = null;
  if (selector) {
    try { el = document.querySelector(selector); } catch (e) { return JSON.stringify({ ok: false, error: "bad selector: " + selector }); }
  } else if (wanted) {
    const want = norm(wanted);
    const CLICKABLE = 'a,button,[role="button"],[role="menuitem"],[role="option"],[role="link"],[role="tab"],input[type="submit"],input[type="button"],input[type="reset"],summary,label,[onclick]';
    const nodes = [...document.querySelectorAll(CLICKABLE)];
    el = nodes.find((e) => label(e) === want) || nodes.find((e) => label(e).includes(want));
    if (!el) {
      const all = [...document.querySelectorAll("body *")];
      const matches = all.filter((e) => norm(e.textContent).includes(want)).sort((a, b) => norm(a.textContent).length - norm(b.textContent).length);
      const match = matches.find((e) => norm(e.textContent) === want) || matches[0];
      if (match) el = match.closest(CLICKABLE) || match;
    }
    if (!el) return JSON.stringify({ ok: false, error: "no element matching " + wanted, seen: nodes.slice(0, 20).map(label).filter(Boolean) });
  }
  if (!el) return JSON.stringify({ ok: false, error: "no element found" });
  try { el.scrollIntoView && el.scrollIntoView({ block: "center" }); } catch (e) {}
  try { el.click(); } catch (e) {
    try { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window })); } catch (e2) { return JSON.stringify({ ok: false, error: "click failed: " + e }); }
  }
  return JSON.stringify({ ok: true, tag: el.tagName, text: norm(el.textContent || el.value).slice(0, 80) });
})()`;
}

export function fillExpression(action) {
  return `(() => {
  const selector = ${JSON.stringify(action.selector)};
  const value = ${JSON.stringify(action.value)};
  let el = null;
  try { el = document.querySelector(selector); } catch (e) { return JSON.stringify({ ok: false, error: "bad selector: " + selector }); }
  if (!el) return JSON.stringify({ ok: false, error: "no element matching " + selector });
  try {
    el.focus && el.focus();
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  } catch (e) { return JSON.stringify({ ok: false, error: "fill failed: " + e }); }
  return JSON.stringify({ ok: true, tag: el.tagName });
})()`;
}

// ---------------------------------------------------------------------------------------------
// CLI parsing
// ---------------------------------------------------------------------------------------------

export function parseArgs(argv) {
  const opts = {
    url: "",
    add: false,
    json: false,
    list: false,
    actions: [],
    bb: "",
    cdp: "",
    timeout: DEFAULT_TIMEOUT,
    settle: DEFAULT_SETTLE,
    api: "",
    token: "",
    help: false,
  };
  const takeValue = (i, flag) => {
    if (i + 1 >= argv.length) throw new Error(`${flag} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--add") opts.add = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--list") opts.list = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else if (a === "--actions") {
      opts.actions = parseActions(takeValue(i, a));
      i++;
    } else if (a === "--bb") {
      opts.bb = takeValue(i, a).trim();
      i++;
    } else if (a === "--cdp") {
      opts.cdp = takeValue(i, a).trim();
      i++;
    } else if (a === "--timeout") {
      const n = Number(takeValue(i, a));
      i++;
      if (!Number.isFinite(n) || n <= 0) throw new Error("--timeout needs a positive number of milliseconds");
      opts.timeout = n;
    } else if (a === "--settle") {
      const n = Number(takeValue(i, a));
      i++;
      if (!Number.isFinite(n) || n < 0) throw new Error("--settle needs a non-negative number of milliseconds");
      opts.settle = n;
    } else if (a === "--api") {
      opts.api = takeValue(i, a);
      i++;
    } else if (a === "--token") {
      opts.token = takeValue(i, a);
      i++;
    } else if (a.startsWith("-") && a !== "-") {
      throw new Error(`unknown option: ${a}`);
    } else if (!opts.url) {
      opts.url = a;
    } else {
      throw new Error(`unexpected argument: ${a}`);
    }
  }
  return opts;
}

export function usage() {
  console.log(`Usage: node tools/blood-resolve.mjs <page-url> [options]

  --add                  Queue every candidate with the local Artery API (POST /v1/add).
  --json                 Print machine-readable JSON instead of text.
  --list                 Print candidates (default).
  --actions '<json>'     Actions to run on the page before collecting candidates, as a JSON
                         array. Supported: {"click":"text=Download"} (or "css=#id" / {selector}),
                         {"wait":1000} / {"wait":{"selector":"#x"}} / {"wait":{"text":"..."}},
                         {"fill":{"selector":"#q","value":"..."}}, {"eval":"..."},
                         {"navigate":"https://..."}.
  --bb <cmd>             Command that runs Blood Browser (e.g. "wsl -e ~/.local/bin/blood-browser"
                         on Windows, or "blood-browser"). Auto-detected when omitted.
  --cdp <url|port>       Attach to an already running "blood-browser serve --cdp" listener
                         instead of starting one.
  --timeout <ms>         Overall deadline in milliseconds (default: ${DEFAULT_TIMEOUT}).
  --settle <ms>          Quiet time after load/actions to let requests appear (default: ${DEFAULT_SETTLE}).
  --api <url>            Artery API base URL (default: from api.json, else http://127.0.0.1:17890).
  --token <hex>          Artery API token (default: from api.json).
  --help                 Show this help.

Drives a real browser session through Blood Browser's DevTools endpoint (CDP), captures the
network responses and DOM links produced by JavaScript/SPA pages, and prints or queues the direct
file URLs (with filename, size, referrer and session cookies) that Artery can download.
Requires Node 22+ (built-in WebSocket) and Blood Browser (Linux, macOS, WSL or Docker).
Only download content you are entitled to.`);
}

// ---------------------------------------------------------------------------------------------
// Command handling
// ---------------------------------------------------------------------------------------------

export function splitCommand(cmd) {
  const out = [];
  let cur = "";
  let quote = null;
  let has = false;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
        continue;
      }
      if (quote === '"' && ch === "\\" && i + 1 < cmd.length && (cmd[i + 1] === '"' || cmd[i + 1] === "\\")) {
        cur += cmd[++i];
        continue;
      }
      cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (has || cur) {
        out.push(cur);
        cur = "";
        has = false;
      }
      continue;
    }
    cur += ch;
  }
  if (quote) throw new Error("unterminated quote in command");
  if (has || cur) out.push(cur);
  return out;
}

// `wsl -e ~/.local/bin/blood-browser` passes "~" literally to execvpe, so route it through bash.
export function normalizeBbCommand(argv) {
  if (!Array.isArray(argv) || argv.length === 0) return argv;
  if (/^wsl(\.exe)?$/i.test(argv[0])) {
    const idx = argv.findIndex((a, i) => i > 0 && (a.startsWith("~/") || a.startsWith("~\\")));
    if (idx !== -1) {
      const rel = argv[idx].slice(2).replace(/\\/g, "/");
      const before = argv.slice(1, idx);
      const after = argv.slice(idx + 1);
      return ["wsl", ...before, "bash", "-lc", `exec "$HOME/${rel}" "$@"`, "blood-browser", ...after];
    }
    return argv;
  }
  if (argv[0].startsWith("~/")) {
    return [path.join(os.homedir(), argv[0].slice(2)), ...argv.slice(1)];
  }
  return argv;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

function runCapture(argv, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    let output = "";
    let child;
    try {
      child = spawn(argv[0], [...argv.slice(1), ...args], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    } catch (e) {
      reject(e);
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      reject(new Error(`timed out running ${argv[0]}`));
    }, timeoutMs);
    const onData = (chunk) => {
      output += chunk.toString("utf8");
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(output);
      else reject(new Error(`${argv[0]} exited with ${code}: ${output.trim().slice(0, 200)}`));
    });
  });
}

async function detectBloodBrowser(opts) {
  if (opts.bb) return normalizeBbCommand(splitCommand(opts.bb));
  const candidates = [];
  if (process.platform === "win32") {
    candidates.push(["blood-browser"]);
    candidates.push(["wsl", "-e", "bash", "-lc", 'exec "$HOME/.local/bin/blood-browser" "$@"', "blood-browser"]);
  } else {
    candidates.push(["blood-browser"]);
    const local = path.join(os.homedir(), ".local", "bin", "blood-browser");
    if (fs.existsSync(local)) candidates.push([local]);
  }
  for (const candidate of candidates) {
    try {
      const out = await runCapture(candidate, ["version"], 8000);
      if (/blood-browser/i.test(out)) return candidate;
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

function pickFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

async function fetchJson(url, timeoutMs = 5000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function discoverCdp(portOrUrl, timeoutMs = 5000) {
  let bases = [];
  if (/^https?:\/\//.test(portOrUrl)) bases = [portOrUrl.replace(/\/+$/, "")];
  else if (/^ws:\/\//.test(portOrUrl)) return { wsUrl: portOrUrl, httpBase: "", info: {} };
  else {
    const p = Number(portOrUrl);
    if (!Number.isInteger(p) || p <= 0) throw new Error(`invalid --cdp value: ${portOrUrl}`);
    bases = [`http://127.0.0.1:${p}`, `http://localhost:${p}`];
  }
  let lastError = null;
  for (const base of bases) {
    try {
      const info = await fetchJson(`${base}/json/version`, timeoutMs);
      let wsUrl = info.webSocketDebuggerUrl;
      if (!wsUrl) throw new Error("CDP discovery returned no webSocketDebuggerUrl");
      const u = new URL(wsUrl);
      const b = new URL(base);
      // On Windows + WSL only `localhost` is forwarded to the WSL loopback listener.
      if (u.hostname === "127.0.0.1" && b.hostname === "localhost") u.hostname = "localhost";
      return { wsUrl: u.href, httpBase: base, info };
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError || new Error("CDP endpoint not reachable");
}

// ---------------------------------------------------------------------------------------------
// CDP client (raw WebSocket, no dependencies)
// ---------------------------------------------------------------------------------------------

class CdpConnection {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.closed = false;
    ws.addEventListener("message", (ev) => this.onMessage(ev.data));
    ws.addEventListener("close", () => {
      this.closed = true;
      for (const p of this.pending.values()) p.reject(new Error("CDP connection closed"));
      this.pending.clear();
    });
    ws.addEventListener("error", () => {});
  }

  static connect(wsUrl, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      let ws;
      try {
        ws = new WebSocket(wsUrl);
      } catch (e) {
        reject(new Error(`cannot open CDP WebSocket ${wsUrl}: ${e.message || e}`));
        return;
      }
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {}
        reject(new Error(`timed out connecting to CDP at ${wsUrl}`));
      }, timeoutMs);
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve(new CdpConnection(ws));
      });
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error(`cannot connect to CDP at ${wsUrl}`));
      });
    });
  }

  on(method, fn) {
    let set = this.handlers.get(method);
    if (!set) this.handlers.set(method, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  }

  onMessage(data) {
    let msg;
    try {
      msg = JSON.parse(typeof data === "string" ? data : Buffer.from(data).toString("utf8"));
    } catch {
      return;
    }
    if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message || JSON.stringify(msg.error)}`));
      else p.resolve(msg.result ?? {});
      return;
    }
    if (msg.method) {
      const set = this.handlers.get(msg.method);
      if (!set) return;
      for (const fn of [...set]) {
        try {
          fn(msg.params || {}, msg.sessionId);
        } catch {
          // Listener errors must never break the CDP stream.
        }
      }
    }
  }

  send(method, params = {}, sessionId, timeoutMs = 15000) {
    if (this.closed) return Promise.reject(new Error("CDP connection closed"));
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, {
        method,
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      try {
        this.ws.send(JSON.stringify(payload));
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  }

  close() {
    this.closed = true;
    try {
      this.ws.close();
    } catch {}
  }
}

async function openBrowser(opts) {
  if (opts.cdp) {
    const disc = await discoverCdp(opts.cdp, 8000);
    const conn = await CdpConnection.connect(disc.wsUrl, 10000);
    return { conn, info: disc.info, spawned: false, close: async () => conn.close() };
  }
  const cmd = await detectBloodBrowser(opts);
  if (!cmd) {
    const err = new Error(
      "Blood Browser not found. Install it (Linux/macOS/WSL: curl -fsSL https://raw.githubusercontent.com/context-dot-dev/blood-browser/main/install.sh | sh; Docker: ghcr.io/context-dot-dev/blood-browser), " +
        "or point --bb at the command that runs it (e.g. --bb \"wsl -e ~/.local/bin/blood-browser\"), or attach to a running listener with --cdp <port>.",
    );
    err.exitCode = 2;
    throw err;
  }
  const port = await pickFreePort();
  let child;
  let output = "";
  try {
    child = spawn(cmd[0], [...cmd.slice(1), "serve", "--cdp", "--port", String(port)], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
  } catch (e) {
    const err = new Error(`cannot run Blood Browser (${cmd[0]}): ${e.message || e}`);
    err.exitCode = 2;
    throw err;
  }
  const onData = (chunk) => {
    output += chunk.toString("utf8");
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  let exited = null;
  let spawnError = null;
  child.on("error", (e) => {
    spawnError = e;
  });
  child.on("exit", (code, signal) => {
    exited = code ?? signal ?? "unknown";
  });
  const startDeadline = Date.now() + Math.min(20000, opts.timeout);
  let disc = null;
  let lastError = null;
  while (Date.now() < startDeadline) {
    if (spawnError) {
      const err = new Error(`cannot run Blood Browser (${cmd[0]}): ${spawnError.message || spawnError}`);
      err.exitCode = 2;
      throw err;
    }
    if (exited !== null) {
      const err = new Error(`Blood Browser exited (${exited}) before opening CDP${output.trim() ? `: ${output.trim().slice(0, 400)}` : ""}`);
      err.exitCode = 2;
      throw err;
    }
    try {
      disc = await discoverCdp(String(port), 1500);
      break;
    } catch (e) {
      lastError = e;
    }
    await sleep(200);
  }
  if (!disc) {
    try {
      child.kill();
    } catch {}
    const err = new Error(`Blood Browser did not open a CDP listener on port ${port}${output.trim() ? `: ${output.trim().slice(0, 400)}` : lastError ? `: ${lastError.message}` : ""}`);
    err.exitCode = 2;
    throw err;
  }
  let conn;
  try {
    conn = await CdpConnection.connect(disc.wsUrl, 10000);
  } catch (e) {
    try {
      child.kill();
    } catch {}
    throw e;
  }
  return {
    conn,
    info: disc.info,
    spawned: true,
    close: async () => {
      try {
        await conn.send("Browser.close", {}, undefined, 1500);
      } catch {
        // Best effort: the child process is killed below.
      }
      conn.close();
      await sleep(150);
      try {
        child.kill();
      } catch {}
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Page resolution
// ---------------------------------------------------------------------------------------------

const PAGE_INFO_EXPR = `(() => {
  let links = [];
  try {
    links = [...document.querySelectorAll("a[href]")].map((a) => ({
      href: a.href,
      text: (a.textContent || "").trim().slice(0, 200),
      download: a.getAttribute("download"),
      rel: a.getAttribute("rel") || ""
    }));
  } catch (e) {}
  let bodyText = "";
  try { bodyText = String(document.body ? document.body.innerText : "").slice(0, 400); } catch (e) {}
  return JSON.stringify({
    url: String(location.href),
    title: String(document.title || ""),
    userAgent: String(navigator.userAgent || ""),
    text: bodyText,
    links
  });
})()`;

function pageInfoEval(session, timeoutMs) {
  return session("Runtime.evaluate", { expression: PAGE_INFO_EXPR, returnByValue: true }, timeoutMs);
}

function parsePageInfo(reply) {
  if (!reply || reply.exceptionDetails) return null;
  const value = reply.result && reply.result.value;
  if (typeof value !== "string") return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

async function waitForIdle(state, idleMs, maxMs) {
  const end = Date.now() + Math.max(0, maxMs);
  while (Date.now() < end) {
    if (Date.now() - state.lastActivity >= idleMs) return;
    await sleep(Math.min(100, Math.max(0, end - Date.now())));
  }
}

async function resolvePage(conn, opts, state) {
  const deadline = Date.now() + opts.timeout;
  const remaining = () => Math.max(0, deadline - Date.now());
  const budget = (want) => Math.max(1000, Math.min(want, remaining() || 1000));

  let targetId = null;
  let sessionId = null;
  const offs = [];
  try {
    const created = await conn.send("Target.createTarget", { url: "about:blank" }, undefined, budget(10000));
    targetId = created.targetId;
    const attached = await conn.send("Target.attachToTarget", { targetId, flatten: true }, undefined, budget(10000));
    sessionId = attached.sessionId;
    const s = (method, params = {}, timeoutMs = 15000) => conn.send(method, params, sessionId, timeoutMs);

    const mine = (sid) => !sid || sid === sessionId;
    offs.push(
      conn.on("Page.loadEventFired", (p, sid) => {
        if (!mine(sid)) return;
        state.loadFired = true;
        state.lastActivity = Date.now();
      }),
      conn.on("Network.requestWillBeSent", (p, sid) => {
        if (!mine(sid)) return;
        state.lastActivity = Date.now();
        state.requests.set(p.requestId, {
          url: p.request && p.request.url,
          method: p.request && p.request.method,
          type: p.type,
        });
        if (p.redirectResponse) {
          state.responses.push({
            url: p.redirectResponse.url,
            status: p.redirectResponse.status,
            headers: p.redirectResponse.headers,
            mimeType: p.redirectResponse.mimeType,
            requestId: p.requestId,
            via: "network",
          });
        }
      }),
      conn.on("Network.responseReceived", (p, sid) => {
        if (!mine(sid)) return;
        state.lastActivity = Date.now();
        if (p.response) {
          state.responses.push({
            url: p.response.url,
            status: p.response.status,
            headers: p.response.headers,
            mimeType: p.response.mimeType,
            requestId: p.requestId,
            via: "network",
          });
        }
      }),
      conn.on("Network.loadingFinished", (p, sid) => {
        if (mine(sid)) state.lastActivity = Date.now();
      }),
      conn.on("Network.loadingFailed", (p, sid) => {
        if (mine(sid)) state.lastActivity = Date.now();
      }),
    );

    await s("Page.enable", {}, budget(10000));
    await s("Network.enable", {}, budget(10000));
    await s("Runtime.enable", {}, budget(10000)).catch(() => {});

    // Response-stage interception lets us read candidate headers and answer with an empty body,
    // so resolving a large file does not download it through the browser. Fall back to plain
    // Network events when Fetch is unavailable.
    let fetchEnabled = false;
    try {
      await s("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Response" }] }, budget(10000));
      fetchEnabled = true;
    } catch {
      fetchEnabled = false;
    }

    const onPaused = async (p, sid) => {
      if (!mine(sid)) return;
      state.lastActivity = Date.now();
      const headers = normalizeHeaders(p.responseHeaders);
      const entry = {
        url: (p.request && p.request.url) || "",
        status: p.responseStatusCode ?? 0,
        headers,
        mimeType: headers["content-type"] || "",
        method: (p.request && p.request.method) || "GET",
        requestId: p.requestId,
        via: "fetch",
      };
      state.responses.push(entry);
      let candidate = null;
      try {
        candidate = responseToCandidate(entry, state.pageUrl);
      } catch {
        candidate = null;
      }
      try {
        if (candidate) {
          await s(
            "Fetch.fulfillRequest",
            { requestId: p.requestId, responseCode: entry.status || 200, responseHeaders: p.responseHeaders || [], body: "" },
            budget(8000),
          );
        } else {
          await s("Fetch.continueRequest", { requestId: p.requestId }, budget(8000));
        }
      } catch {
        try {
          await s("Fetch.continueRequest", { requestId: p.requestId }, 3000);
        } catch {
          // The target may already be gone.
        }
      }
    };
    if (fetchEnabled) {
      offs.push(
        conn.on("Fetch.requestPaused", (p, sid) => {
          onPaused(p, sid);
        }),
      );
    }

    // Navigate. A navigation that ends in a download (or a fulfilled file response) reports
    // net::ERR_ABORTED even though the response was already captured, so errors are non-fatal.
    const nav = await s("Page.navigate", { url: opts.url }, budget(15000));
    if (nav && nav.errorText) state.navError = nav.errorText;
    const loadEnd = Date.now() + Math.min(20000, remaining());
    while (!state.loadFired && Date.now() < loadEnd) await sleep(100);
    await waitForIdle(state, IDLE_MS, Math.min(opts.settle, remaining()));

    const refreshInfo = async () => {
      try {
        const info = parsePageInfo(await pageInfoEval(s, budget(8000)));
        if (info) {
          state.pageInfo = info;
          if (info.url && info.url !== "about:blank") state.pageUrl = info.url;
          if (info.userAgent) state.userAgent = info.userAgent;
          if (Array.isArray(info.links)) state.links = info.links;
        }
      } catch {
        // Keep the last known page info.
      }
    };
    await refreshInfo();

    // Scripted actions.
    for (const action of opts.actions) {
      if (remaining() <= 500) break;
      if (action.type === "click") {
        try {
          const reply = await s("Runtime.evaluate", { expression: clickExpression(action), returnByValue: true }, budget(10000));
          if (reply && !reply.exceptionDetails && typeof reply.result?.value === "string") {
            state.actionLog.push({ action: action.selector ? `click ${action.selector}` : `click ${action.text}`, result: JSON.parse(reply.result.value) });
          }
        } catch (e) {
          state.actionLog.push({ action: `click ${action.selector || action.text}`, error: String(e.message || e) });
        }
        await waitForIdle(state, 400, Math.min(3000, remaining()));
      } else if (action.type === "fill") {
        try {
          const reply = await s("Runtime.evaluate", { expression: fillExpression(action), returnByValue: true }, budget(10000));
          if (reply && !reply.exceptionDetails && typeof reply.result?.value === "string") {
            state.actionLog.push({ action: `fill ${action.selector}`, result: JSON.parse(reply.result.value) });
          }
        } catch (e) {
          state.actionLog.push({ action: `fill ${action.selector}`, error: String(e.message || e) });
        }
      } else if (action.type === "eval") {
        try {
          await s("Runtime.evaluate", { expression: action.script, returnByValue: true }, budget(10000));
        } catch {
          // Action script errors are non-fatal.
        }
        await waitForIdle(state, 400, Math.min(3000, remaining()));
      } else if (action.type === "navigate") {
        try {
          state.loadFired = false;
          await s("Page.navigate", { url: action.url }, budget(15000));
          const end = Date.now() + Math.min(15000, remaining());
          while (!state.loadFired && Date.now() < end) await sleep(100);
        } catch {
          // Non-fatal: collect what was captured.
        }
        await waitForIdle(state, IDLE_MS, Math.min(opts.settle, remaining()));
      } else if (action.type === "wait") {
        if (typeof action.ms === "number") {
          await sleep(Math.min(action.ms, remaining()));
        } else {
          const end = Date.now() + Math.min(action.timeoutMs || 10000, remaining());
          const expr = action.selector
            ? `(() => { try { return !!document.querySelector(${JSON.stringify(action.selector)}); } catch (e) { return false; } })()`
            : `(() => { try { return (document.body ? document.body.innerText : "").toLowerCase().includes(${JSON.stringify(String(action.text || "").toLowerCase())}); } catch (e) { return false; } })()`;
          while (Date.now() < end) {
            try {
              const reply = await s("Runtime.evaluate", { expression: expr, returnByValue: true }, budget(4000));
              if (reply && reply.result && reply.result.value === true) break;
            } catch {
              break;
            }
            await sleep(200);
          }
        }
        await waitForIdle(state, 300, Math.min(1500, remaining()));
      }
    }

    await waitForIdle(state, IDLE_MS, Math.min(opts.settle, remaining()));
    await refreshInfo();

    // Session cookies for the candidate hosts.
    try {
      let ck = await s("Network.getAllCookies", {}, budget(5000));
      if (!ck || !Array.isArray(ck.cookies)) ck = await s("Storage.getCookies", {}, budget(5000));
      if (ck && Array.isArray(ck.cookies)) state.cookies = ck.cookies;
    } catch {
      // No cookie access: candidates still resolve, just without a Cookie header.
    }

    state.completed = true;
  } finally {
    for (const off of offs) {
      try {
        off();
      } catch {}
    }
    if (targetId) {
      try {
        await conn.send("Target.closeTarget", { targetId }, undefined, 2000);
      } catch {}
    }
  }
}

function summarizeSeen(responses, pageUrl) {
  const counts = new Map();
  const rows = [];
  const seenUrls = new Set();
  let skippedPage = 0;
  for (const r of responses) {
    if (!r || !r.url || seenUrls.has(r.url)) continue;
    seenUrls.add(r.url);
    if (pageUrl && r.url === pageUrl) {
      skippedPage++;
      continue;
    }
    const type = normalizeContentType((r.headers && r.headers["content-type"]) || r.mimeType || "");
    const label = type || "unknown";
    counts.set(label, (counts.get(label) || 0) + 1);
    if (rows.length < 20) rows.push({ url: r.url, status: r.status ?? 0, contentType: label });
  }
  const summary = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([contentType, count]) => ({ contentType, count }));
  return { responses: rows, summary, skippedPage };
}

// ---------------------------------------------------------------------------------------------
// Artery API
// ---------------------------------------------------------------------------------------------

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
      throw new Error(`invalid --api URL: ${opts.api}`);
    }
  } else {
    base = `http://127.0.0.1:${port}`;
  }
  if (opts.token) token = opts.token;
  return { base, port, token };
}

async function addCandidates(opts, result) {
  const cfg = loadApiConfig(opts);
  if (!cfg.token) {
    console.error(`error: no Artery API token; read ${apiJsonPath()} or pass --token`);
    return 1;
  }
  try {
    const health = await fetchJson(`${cfg.base}/v1/health`, 5000);
    if (!health || health.ok !== true) throw new Error("health check did not return ok:true");
  } catch (e) {
    console.error(`error: Artery API not reachable at ${cfg.base}: ${e.message || e}`);
    console.error("       Start Artery (artery.exe or artery.exe --api-only) and retry.");
    return 1;
  }
  const results = [];
  for (const candidate of result.candidates) {
    const body = buildAddBody(candidate, result.userAgent, result.pageUrl);
    try {
      const res = await fetch(`${cfg.base}/v1/add`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Artery-Token": cfg.token },
        body: JSON.stringify(body),
      });
      const text = await res.text();
      if (!res.ok) {
        const error = `HTTP ${res.status}: ${text.slice(0, 300)}`;
        results.push({ ...candidate, ok: false, status: res.status, error });
        if (!opts.json) console.error(`error: ${body.filename}: ${error}`);
        continue;
      }
      let response = null;
      try {
        response = JSON.parse(text);
      } catch {
        response = text;
      }
      results.push({ ...candidate, ok: true, status: res.status, response });
      if (!opts.json) console.log(`queued: ${body.filename} -> HTTP ${res.status}`);
    } catch (e) {
      const error = String(e.message || e);
      results.push({ ...candidate, ok: false, error });
      if (!opts.json) console.error(`error: ${body.filename}: ${error}`);
    }
  }
  if (opts.json) console.log(JSON.stringify(results, null, 2));
  return results.every((r) => r.ok) ? 0 : 1;
}

// ---------------------------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------------------------

function formatBytes(n) {
  const num = Number(n) || 0;
  if (num >= 1024 ** 3) return `${(num / 1024 ** 3).toFixed(2)} GiB`;
  if (num >= 1024 ** 2) return `${(num / 1024 ** 2).toFixed(2)} MiB`;
  if (num >= 1024) return `${(num / 1024).toFixed(1)} KiB`;
  return `${num} B`;
}

function printCandidates(result, opts) {
  if (opts.json) {
    console.log(JSON.stringify(result.candidates, null, 2));
    return;
  }
  if (result.candidates.length === 0) {
    console.log(`No direct file candidates found on ${result.pageUrl}`);
    if (result.title) console.log(`Page title: ${result.title}`);
    if (result.navError) console.log(`Navigation ended with: ${result.navError}`);
    const { responses, summary, skippedPage } = summarizeSeen(result.seenResponses || [], result.pageUrl);
    if (summary.length > 0) {
      console.log("Responses seen (not direct files):");
      for (const s of summary) console.log(`  ${s.contentType} x${s.count}`);
      for (const r of responses) console.log(`  [${r.status}] ${r.contentType}  ${r.url}`);
      if ((result.seenResponses || []).length > responses.length) console.log(`  ... ${(result.seenResponses || []).length - responses.length} more`);
    } else if (skippedPage > 0) {
      console.log("Only the page document itself was captured (not a direct file).");
    } else {
      console.log("No network responses were captured.");
    }
    console.log("If the download link appears after interacting with the page, pass --actions, e.g.");
    console.log(`  --actions '[{"click":"text=Download"},{"click":"text=Save to Computer"}]'`);
    return;
  }
  console.log(`${result.candidates.length} candidate${result.candidates.length === 1 ? "" : "s"} on ${result.pageUrl}`);
  result.candidates.forEach((c, i) => {
    const meta = [c.contentType || "unknown type", c.size != null ? formatBytes(c.size) : "size unknown", c.cookies ? "with cookies" : "no cookies", c.source];
    console.log(`[${i + 1}] ${c.filename}  (${meta.join(", ")})`);
    console.log(`    ${c.url}`);
  });
}

// ---------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(2);
  }
  if (opts.help) {
    usage();
    return;
  }
  if (!opts.url) {
    usage();
    process.exit(2);
  }
  try {
    const u = new URL(opts.url);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("not http(s)");
  } catch {
    console.error(`error: invalid page URL: ${opts.url}`);
    process.exit(2);
  }
  if (typeof WebSocket === "undefined") {
    console.error(`error: Blood Browser resolution needs Node 22+ (built-in WebSocket); this is Node ${process.version}`);
    process.exit(2);
  }

  let browser;
  try {
    browser = await openBrowser(opts);
  } catch (e) {
    console.error(`error: ${e.message || e}`);
    process.exit(e.exitCode || 2);
  }

  const state = {
    pageUrl: opts.url,
    userAgent: "",
    pageInfo: null,
    links: [],
    responses: [],
    cookies: [],
    requests: new Map(),
    actionLog: [],
    loadFired: false,
    lastActivity: Date.now(),
    completed: false,
    navError: "",
  };

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
  }, opts.timeout + 3000);
  try {
    const work = resolvePage(browser.conn, opts, state);
    // Closing the connection unblocks any in-flight CDP call when the deadline expires.
    const guard = new Promise((_, reject) => {
      const check = setInterval(() => {
        if (timedOut) {
          clearInterval(check);
          reject(new Error(`timed out after ${opts.timeout} ms`));
        }
      }, 100);
      work.finally(() => clearInterval(check)).catch(() => {});
    });
    await Promise.race([work, guard]);
  } catch (e) {
    if (timedOut) {
      console.error(`warning: timed out after ${opts.timeout} ms; using what was captured so far`);
    } else {
      console.error(`error: ${e.message || e}`);
      try {
        await browser.close();
      } catch {}
      process.exit(1);
    }
  } finally {
    clearTimeout(timer);
    try {
      await browser.close();
    } catch {}
  }

  for (const entry of state.actionLog) {
    if (entry.error || (entry.result && entry.result.ok === false)) {
      const detail = entry.error || entry.result.error || "failed";
      console.error(`warning: action "${entry.action}" ${detail}`);
    }
  }

  const pageUrl = (state.pageInfo && state.pageInfo.url && state.pageInfo.url !== "about:blank" ? state.pageInfo.url : state.pageUrl) || opts.url;
  const candidates = extractCandidates({
    pageUrl,
    responses: state.responses,
    links: state.links,
    cookies: state.cookies,
  });
  const result = {
    pageUrl,
    title: state.pageInfo ? state.pageInfo.title : "",
    userAgent: state.userAgent || (browser.info && browser.info["User-Agent"]) || "",
    candidates,
    seenResponses: state.responses,
    actions: state.actionLog,
    navError: state.navError || "",
  };

  if (opts.add && candidates.length > 0) {
    const code = await addCandidates(opts, result);
    if (opts.json) {
      // addCandidates already printed the results array.
    }
    process.exit(code);
  }
  if (opts.json) {
    console.log(JSON.stringify(opts.add ? [] : candidates, null, 2));
    if (candidates.length === 0) {
      console.error(`No direct file candidates found on ${pageUrl}`);
      if (state.actionLog.length > 0) console.error(`Actions: ${JSON.stringify(state.actionLog)}`);
    }
  } else {
    printCandidates(result, opts);
  }
  if (timedOut) process.exit(1);
  if (candidates.length === 0) process.exit(1);
}

function isMainModule() {
  try {
    const entry = process.argv[1];
    if (!entry) return false;
    let a = path.resolve(entry);
    let b = path.resolve(fileURLToPath(import.meta.url));
    try {
      a = fs.realpathSync(a);
      b = fs.realpathSync(b);
    } catch {}
    if (process.platform === "win32") {
      a = a.toLowerCase();
      b = b.toLowerCase();
    }
    return a === b;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main().catch((e) => {
    console.error(`error: ${e && e.stack ? e.stack : e}`);
    process.exit(1);
  });
}
