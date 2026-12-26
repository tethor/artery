// Pure unit tests for tools/blood-resolve.mjs (no browser, no network, no dependencies).
// Run with: node --test tools/blood-resolve.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";

import {
  parseContentDisposition,
  filenameFromUrl,
  urlExtension,
  normalizeHeaders,
  isDirectContentType,
  isDocumentContentType,
  responseToCandidate,
  linkToCandidate,
  buildCookieHeader,
  extractCandidates,
  buildAddBody,
  parseActions,
  parseArgs,
  splitCommand,
  normalizeBbCommand,
  clickExpression,
  fillExpression,
} from "./blood-resolve.mjs";

const PAGE = "https://files.example.com/transfer/ABC123";

test("parseContentDisposition: RFC 5987 filename* wins and is percent-decoded", () => {
  const cd = parseContentDisposition("attachment; filename*=UTF-8''demo%20file.zip");
  assert.deepEqual(cd, { type: "attachment", filename: "demo file.zip" });
});

test("parseContentDisposition: quoted filename, spaces, escapes and semicolons", () => {
  assert.deepEqual(parseContentDisposition('attachment; filename="plain doc.pdf"'), { type: "attachment", filename: "plain doc.pdf" });
  assert.deepEqual(parseContentDisposition('attachment; filename="a;b \\"c\\".zip"'), { type: "attachment", filename: 'a;b "c".zip' });
  assert.deepEqual(parseContentDisposition("attachment; filename=simple.bin"), { type: "attachment", filename: "simple.bin" });
  assert.deepEqual(parseContentDisposition('inline; filename="pic.jpg"'), { type: "inline", filename: "pic.jpg" });
  assert.deepEqual(parseContentDisposition("attachment"), { type: "attachment", filename: "" });
  assert.deepEqual(parseContentDisposition(""), { type: "", filename: "" });
  assert.deepEqual(parseContentDisposition(null), { type: "", filename: "" });
});

test("parseContentDisposition: filename* preferred over filename", () => {
  const cd = parseContentDisposition("attachment; filename=\"fallback.zip\"; filename*=UTF-8''real%20name.zip");
  assert.equal(cd.filename, "real name.zip");
});

test("filenameFromUrl decodes the last path segment and ignores query/hash", () => {
  assert.equal(filenameFromUrl("https://x.test/files/demo%20file.zip"), "demo file.zip");
  assert.equal(filenameFromUrl("https://x.test/files/a.bin?token=1#frag"), "a.bin");
  assert.equal(filenameFromUrl("https://x.test/"), "");
  assert.equal(filenameFromUrl("https://x.test/dir/"), "");
  assert.equal(filenameFromUrl("not a url"), "");
  assert.equal(filenameFromUrl("https://x.test/bad%zz.txt"), "bad%zz.txt");
});

test("urlExtension handles queries, case and dots in directories", () => {
  assert.equal(urlExtension("https://x.test/a/b.ZIP?x=1"), ".zip");
  assert.equal(urlExtension("https://x.test/a.v2/file"), "");
  assert.equal(urlExtension("https://x.test/a/file.tar.gz"), ".gz");
  assert.equal(urlExtension("https://x.test/a/file."), "");
  assert.equal(urlExtension("https://x.test/a/.hidden"), "");
});

test("content-type classification", () => {
  assert.equal(isDirectContentType("application/zip"), true);
  assert.equal(isDirectContentType("application/zip; charset=binary"), true);
  assert.equal(isDirectContentType("application/octet-stream"), true);
  assert.equal(isDirectContentType("application/pdf"), true);
  assert.equal(isDirectContentType("video/mp4"), true);
  assert.equal(isDirectContentType("audio/mpeg"), true);
  assert.equal(isDirectContentType("image/png"), true);
  assert.equal(isDirectContentType("application/vnd.openxmlformats-officedocument.wordprocessingml.document"), true);
  assert.equal(isDirectContentType("text/html"), false);
  assert.equal(isDirectContentType("application/json"), false);
  assert.equal(isDirectContentType("application/javascript"), false);
  assert.equal(isDirectContentType("text/css"), false);
  assert.equal(isDirectContentType("image/svg+xml"), false);
  assert.equal(isDirectContentType("application/problem+json"), false);
  assert.equal(isDirectContentType(""), false);

  assert.equal(isDocumentContentType("text/html; charset=utf-8"), true);
  assert.equal(isDocumentContentType("application/json"), true);
  assert.equal(isDocumentContentType("application/xml"), true);
  assert.equal(isDocumentContentType("application/ld+json"), true);
  assert.equal(isDocumentContentType("application/zip"), false);
  assert.equal(isDocumentContentType(""), false);
});

test("normalizeHeaders accepts CDP header arrays and plain objects", () => {
  assert.deepEqual(normalizeHeaders([{ name: "Content-Type", value: "application/zip" }, { name: "Content-Length", value: "10" }]), {
    "content-type": "application/zip",
    "content-length": "10",
  });
  assert.deepEqual(normalizeHeaders({ "Content-Disposition": 'attachment; filename="a.zip"' }), {
    "content-disposition": 'attachment; filename="a.zip"',
  });
  assert.deepEqual(normalizeHeaders(null), {});
});

test("responseToCandidate: attachment disposition yields filename and size", () => {
  const c = responseToCandidate(
    {
      url: "https://cdn.example.com/download?id=42",
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": "attachment; filename*=UTF-8''demo%20file.zip",
        "Content-Length": "1048576",
      },
    },
    PAGE,
  );
  assert.equal(c.url, "https://cdn.example.com/download?id=42");
  assert.equal(c.filename, "demo file.zip");
  assert.equal(c.size, 1048576);
  assert.equal(c.contentType, "application/octet-stream");
  assert.equal(c.method, "GET");
  assert.equal(c.referrer, PAGE);
  assert.equal(c.source, "network");
  assert.equal(c.reason, "disposition");
});

test("responseToCandidate: direct content types, extensions and non-files", () => {
  const zip = responseToCandidate({ url: "/files/a.zip", status: 200, headers: { "content-type": "application/zip" } }, PAGE);
  assert.equal(zip.url, "https://files.example.com/files/a.zip");
  assert.equal(zip.filename, "a.zip");
  assert.equal(zip.size, null);
  assert.equal(zip.reason, "content-type");

  const pdf = responseToCandidate({ url: "https://files.example.com/doc", status: 206, headers: { "content-type": "application/pdf" } }, PAGE);
  assert.equal(pdf.filename, "doc");
  assert.equal(pdf.reason, "content-type");

  const noType = responseToCandidate({ url: "https://files.example.com/archive.7z", status: 200, headers: {} }, PAGE);
  assert.equal(noType.reason, "extension");

  const htmlError = responseToCandidate({ url: "https://files.example.com/archive.7z", status: 200, headers: { "content-type": "text/html" } }, PAGE);
  assert.equal(htmlError, null);

  assert.equal(responseToCandidate({ url: "https://files.example.com/page", status: 200, headers: { "content-type": "text/html" } }, PAGE), null);
  assert.equal(responseToCandidate({ url: "https://files.example.com/api", status: 200, headers: { "content-type": "application/json" } }, PAGE), null);
  assert.equal(responseToCandidate({ url: "https://files.example.com/app.js", status: 200, headers: { "content-type": "application/javascript" } }, PAGE), null);
  assert.equal(responseToCandidate({ url: "https://files.example.com/missing.zip", status: 404, headers: { "content-type": "application/zip" } }, PAGE), null);
  assert.equal(responseToCandidate({ url: "https://files.example.com/old.zip", status: 302, headers: {} }, PAGE), null);
  assert.equal(responseToCandidate({ url: "data:application/zip;base64,AAAA", status: 200, headers: {} }, PAGE), null);
  assert.equal(responseToCandidate({ url: "blob:https://files.example.com/abc", status: 200, headers: {} }, PAGE), null);
  assert.equal(responseToCandidate({ url: "https://files.example.com/x.zip", status: 200, headers: [["bad"]] }, PAGE)?.url, "https://files.example.com/x.zip");
});

test("responseToCandidate: a disposition on a document type needs a real file extension", () => {
  const beacon = responseToCandidate(
    { url: "https://ads.example.com/pagead/conversion?id=1", status: 200, headers: { "content-type": "text/javascript", "content-disposition": 'attachment; filename="f.txt"' } },
    PAGE,
  );
  assert.equal(beacon, null);

  const beaconJson = responseToCandidate(
    { url: "https://ads.example.com/conversion?id=1", status: 200, headers: { "content-type": "application/json", "content-disposition": 'attachment; filename="f.json"' } },
    PAGE,
  );
  assert.equal(beaconJson, null);

  const zipFromHtmlEndpoint = responseToCandidate(
    { url: "https://files.example.com/get", status: 200, headers: { "content-type": "text/html", "content-disposition": 'attachment; filename="report.zip"' } },
    PAGE,
  );
  assert.equal(zipFromHtmlEndpoint.reason, "disposition");
  assert.equal(zipFromHtmlEndpoint.filename, "report.zip");

  const plainAttachment = responseToCandidate(
    { url: "https://files.example.com/download", status: 200, headers: { "content-disposition": "attachment" } },
    PAGE,
  );
  assert.equal(plainAttachment.reason, "disposition");
});

test("responseToCandidate: a direct file navigated to as the page itself is still a candidate", () => {
  const c = responseToCandidate(
    { url: "https://files.example.com/files/x.iso", status: 200, headers: { "content-type": "application/octet-stream", "content-length": "99" } },
    "https://files.example.com/files/x.iso",
  );
  assert.equal(c.url, "https://files.example.com/files/x.iso");
  assert.equal(c.size, 99);
});

test("linkToCandidate resolves relative URLs and uses download attributes", () => {
  const rel = linkToCandidate({ href: "../files/demo%20file.zip", download: "", text: "Download" }, PAGE);
  assert.equal(rel.url, "https://files.example.com/files/demo%20file.zip");
  assert.equal(rel.filename, "demo file.zip");
  assert.equal(rel.source, "dom");
  assert.equal(rel.reason, "download-attribute");

  const named = linkToCandidate({ href: "/get?id=1", download: "report.pdf" }, PAGE);
  assert.equal(named.url, "https://files.example.com/get?id=1");
  assert.equal(named.filename, "report.pdf");

  const byExt = linkToCandidate({ href: "https://cdn.example.com/video.mp4", download: null }, PAGE);
  assert.equal(byExt.reason, "extension");
  assert.equal(byExt.filename, "video.mp4");

  assert.equal(linkToCandidate({ href: "/about", download: null }, PAGE), null);
  assert.equal(linkToCandidate({ href: "javascript:void(0)", download: "" }, PAGE), null);
  assert.equal(linkToCandidate({ href: "mailto:a@b.c" }, PAGE), null);
  assert.equal(linkToCandidate({ href: "/x.zip" }, PAGE).url, "https://files.example.com/x.zip");
  assert.equal(linkToCandidate({ href: "" }, PAGE), null);
});

test("buildCookieHeader filters by domain, path, secure and expiry", () => {
  const now = 1_700_000_000_000;
  const cookies = [
    { name: "host", value: "1", domain: "files.example.com", path: "/", expires: -1 },
    { name: "parent", value: "2", domain: ".example.com", path: "/", expires: -1 },
    { name: "other", value: "3", domain: ".other.com", path: "/", expires: -1 },
    { name: "path", value: "4", domain: ".example.com", path: "/transfer", expires: -1 },
    { name: "nopath", value: "5", domain: ".example.com", path: "/downloads", expires: -1 },
    { name: "secure", value: "6", domain: ".example.com", path: "/", secure: true, expires: -1 },
    { name: "expired", value: "7", domain: ".example.com", path: "/", expires: 1_600_000_000 },
  ];
  assert.equal(buildCookieHeader(cookies, "https://files.example.com/transfer/ABC123", now), "host=1; parent=2; path=4; secure=6");
  assert.equal(buildCookieHeader(cookies, "http://files.example.com/transfer/ABC123", now), "host=1; parent=2; path=4");
  assert.equal(buildCookieHeader(cookies, "https://example.com/", now), "parent=2; secure=6");
  assert.equal(buildCookieHeader(cookies, "https://notexample.com/", now), "");
  assert.equal(buildCookieHeader([], "https://files.example.com/"), "");
  assert.equal(buildCookieHeader(null, "https://files.example.com/"), "");
  assert.equal(buildCookieHeader(cookies, "not a url"), "");
});

test("buildCookieHeader handles host-only cookies without a leading dot", () => {
  const cookies = [{ name: "s", value: "v", domain: "cdn.example.com", path: "/" }];
  assert.equal(buildCookieHeader(cookies, "https://cdn.example.com/a.zip", 0), "s=v");
  assert.equal(buildCookieHeader(cookies, "https://sub.cdn.example.com/a.zip", 0), "");
});

test("extractCandidates dedupes and merges network + DOM entries with cookies", () => {
  const cookies = [{ name: "sid", value: "xyz", domain: ".example.com", path: "/" }];
  const responses = [
    { url: "https://files.example.com/files/demo%20file.zip", status: 200, headers: { "content-type": "application/zip", "content-disposition": "attachment; filename*=UTF-8''demo%20file.zip", "content-length": "1048576" } },
    { url: "https://files.example.com/api/link", status: 200, headers: { "content-type": "application/json" } },
    { url: "https://files.example.com/", status: 200, headers: { "content-type": "text/html" } },
    { url: "https://files.example.com/files/demo%20file.zip", status: 200, headers: { "content-type": "application/zip" } },
  ];
  const links = [
    { href: "https://files.example.com/files/demo%20file.zip", download: "custom-name.zip" },
    { href: "/files/other.pdf", download: null },
    { href: "/docs/readme", download: null },
  ];
  const list = extractCandidates({ pageUrl: PAGE, responses, links, cookies, now: 0 });
  assert.equal(list.length, 2);

  const zip = list.find((c) => c.url.endsWith("demo%20file.zip"));
  assert.equal(zip.filename, "demo file.zip");
  assert.equal(zip.size, 1048576);
  assert.equal(zip.contentType, "application/zip");
  assert.equal(zip.cookies, "sid=xyz");
  assert.equal(zip.referrer, PAGE);
  assert.equal(zip.source, "network");

  const pdf = list.find((c) => c.url.endsWith("other.pdf"));
  assert.equal(pdf.filename, "other.pdf");
  assert.equal(pdf.source, "dom");
  assert.equal(pdf.reason, "extension");
  assert.equal(pdf.cookies, "sid=xyz");
  assert.equal(pdf.size, null);
});

test("extractCandidates: DOM link fills missing filename of a network candidate", () => {
  const responses = [{ url: "https://files.example.com/download?id=1", status: 200, headers: { "content-type": "application/octet-stream" } }];
  const links = [{ href: "https://files.example.com/download?id=1", download: "report.pdf" }];
  const list = extractCandidates({ pageUrl: PAGE, responses, links });
  assert.equal(list.length, 1);
  assert.equal(list[0].filename, "report.pdf");
  assert.equal(list[0].source, "network");
  assert.equal(list[0].cookies, "");
});

test("extractCandidates returns an empty list when nothing is a file", () => {
  const list = extractCandidates({
    pageUrl: PAGE,
    responses: [{ url: "https://files.example.com/", status: 200, headers: { "content-type": "text/html" } }],
    links: [{ href: "/login", download: null }],
  });
  assert.deepEqual(list, []);
});

test("buildAddBody carries the five Artery fields", () => {
  const candidate = { url: "https://cdn.example.com/f.zip", filename: "f.zip", referrer: PAGE, cookies: "a=b" };
  assert.deepEqual(buildAddBody(candidate, "TestUA/1.0", PAGE), {
    url: "https://cdn.example.com/f.zip",
    filename: "f.zip",
    referrer: PAGE,
    user_agent: "TestUA/1.0",
    cookies: "a=b",
  });
  assert.deepEqual(buildAddBody({ url: "https://cdn.example.com/x.rar" }, "", ""), {
    url: "https://cdn.example.com/x.rar",
    filename: "x.rar",
    referrer: "",
    user_agent: "",
    cookies: "",
  });
});

test("parseActions normalizes click, wait, fill, eval and navigate actions", () => {
  const actions = parseActions(
    JSON.stringify([
      { click: "text=Download" },
      { click: "css=#go" },
      { click: { selector: "button.primary" } },
      { click: { role: "button", name: "Save to Computer" } },
      "Proceed",
      { wait: 500 },
      { wait: { selector: "#ready", timeoutMs: 3000 } },
      { wait: { text: "Ready" } },
      { fill: { selector: "#q", value: "hello" } },
      { eval: "document.title" },
      { navigate: "https://example.com/next" },
    ]),
  );
  assert.deepEqual(actions, [
    { type: "click", text: "Download" },
    { type: "click", selector: "#go" },
    { type: "click", selector: "button.primary" },
    { type: "click", text: "Save to Computer" },
    { type: "click", text: "Proceed" },
    { type: "wait", ms: 500 },
    { type: "wait", selector: "#ready", timeoutMs: 3000 },
    { type: "wait", text: "Ready", timeoutMs: 10000 },
    { type: "fill", selector: "#q", value: "hello" },
    { type: "eval", script: "document.title" },
    { type: "navigate", url: "https://example.com/next" },
  ]);
});

test("parseActions rejects malformed input", () => {
  assert.throws(() => parseActions("{not json"), /not valid JSON/);
  assert.throws(() => parseActions('{"click":"x"}'), /must be a JSON array/);
  assert.deepEqual(parseActions("[]"), []);
  assert.throws(() => parseActions('[{"click":""}]'), /click target is empty/);
  assert.throws(() => parseActions('[{"click":42}]'), /click needs/);
  assert.throws(() => parseActions('[{"fill":{"selector":"#a"}}]'), /string value/);
  assert.throws(() => parseActions('[{"eval":""}]'), /JavaScript string/);
  assert.throws(() => parseActions('[{"dance":true}]'), /unsupported action/);
  assert.throws(() => parseActions('[{"wait":{"nope":1}}]'), /wait needs/);
});

test("parseArgs parses the full CLI surface", () => {
  const opts = parseArgs([
    "https://www.rakuten-drive.com/transfer/download/KEY",
    "--add",
    "--json",
    "--actions",
    '[{"click":"text=Download"}]',
    "--bb",
    "wsl -e ~/.local/bin/blood-browser",
    "--timeout",
    "90000",
    "--settle",
    "0",
    "--api",
    "http://127.0.0.1:17891",
    "--token",
    "deadbeef",
  ]);
  assert.equal(opts.url, "https://www.rakuten-drive.com/transfer/download/KEY");
  assert.equal(opts.add, true);
  assert.equal(opts.json, true);
  assert.equal(opts.list, false);
  assert.deepEqual(opts.actions, [{ type: "click", text: "Download" }]);
  assert.equal(opts.bb, "wsl -e ~/.local/bin/blood-browser");
  assert.equal(opts.timeout, 90000);
  assert.equal(opts.settle, 0);
  assert.equal(opts.api, "http://127.0.0.1:17891");
  assert.equal(opts.token, "deadbeef");
  assert.equal(opts.help, false);
});

test("parseArgs defaults and errors", () => {
  const d = parseArgs(["http://127.0.0.1:8080/"]);
  assert.equal(d.url, "http://127.0.0.1:8080/");
  assert.equal(d.add, false);
  assert.equal(d.timeout, 60000);
  assert.equal(d.settle, 1500);
  assert.deepEqual(d.actions, []);
  assert.equal(parseArgs(["--help"]).help, true);
  assert.equal(parseArgs(["--list", "http://x.test/"]).list, true);

  assert.throws(() => parseArgs(["--nope"]), /unknown option/);
  assert.throws(() => parseArgs(["http://a/", "http://b/"]), /unexpected argument/);
  assert.throws(() => parseArgs(["--actions"]), /needs a value/);
  assert.throws(() => parseArgs(["--timeout", "abc"]), /positive number/);
  assert.throws(() => parseArgs(["--timeout", "0"]), /positive number/);
  assert.throws(() => parseArgs(["--settle", "-5"]), /non-negative/);
  assert.throws(() => parseArgs(["--actions", "[{\"dance\":1}]"]), /unsupported action/);
});

test("splitCommand respects quotes and escapes", () => {
  assert.deepEqual(splitCommand("wsl -e ~/.local/bin/blood-browser"), ["wsl", "-e", "~/.local/bin/blood-browser"]);
  assert.deepEqual(splitCommand('docker run --rm -i ghcr.io/context-dot-dev/blood-browser'), ["docker", "run", "--rm", "-i", "ghcr.io/context-dot-dev/blood-browser"]);
  assert.deepEqual(splitCommand('bash -lc "exec \\"$HOME/bin/bb\\" \\"$@\\"" bb'), ["bash", "-lc", 'exec "$HOME/bin/bb" "$@"', "bb"]);
  assert.deepEqual(splitCommand("  spaced   out  "), ["spaced", "out"]);
  assert.throws(() => splitCommand('"unterminated'), /unterminated quote/);
});

test("normalizeBbCommand routes WSL home paths through bash", () => {
  const argv = normalizeBbCommand(["wsl", "-e", "~/.local/bin/blood-browser"]);
  assert.equal(argv[0], "wsl");
  assert.ok(argv.includes("bash"));
  assert.equal(argv[argv.indexOf("-lc") + 1], 'exec "$HOME/.local/bin/blood-browser" "$@"');
  assert.equal(argv[argv.indexOf("-lc") + 2], "blood-browser");

  const withArgs = normalizeBbCommand(["wsl", "-e", "~/.local/bin/blood-browser", "--port", "9222"]);
  assert.deepEqual(withArgs.slice(-2), ["--port", "9222"]);

  assert.deepEqual(normalizeBbCommand(["blood-browser"]), ["blood-browser"]);
  const local = normalizeBbCommand(["~/.local/bin/blood-browser"]);
  assert.equal(local[0], path.join(os.homedir(), ".local", "bin", "blood-browser"));
});

test("click and fill expressions are valid JavaScript that embed their targets", () => {
  const click = clickExpression({ text: 'Save "to" Computer' });
  assert.doesNotThrow(() => new Function(`return ${click};`));
  assert.ok(click.includes('Save \\"to\\" Computer'));
  assert.ok(click.includes("querySelectorAll"));

  const css = clickExpression({ selector: "#go" });
  assert.ok(css.includes('"#go"'));
  assert.doesNotThrow(() => new Function(`return ${css};`));

  const fill = fillExpression({ selector: "#q", value: "a b" });
  assert.ok(fill.includes('"#q"'));
  assert.ok(fill.includes('"a b"'));
  assert.doesNotThrow(() => new Function(`return ${fill};`));
});
