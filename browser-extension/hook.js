// Main-world hook: catches single-use download links that a page loads in a hidden iframe
// (e.g. Rakuten Drive's "Save to Computer" ZIP) before the browser's own request consumes the
// one-time token, and asks the extension to hand the URL to Artery instead. Only active while
// the user enabled download interception on the options page; disabled, it does nothing.
(() => {
  // Single-use signed download endpoints look like `/v1/download/<token>` (Rakuten Drive's
  // sendycloud URLs are `/cloud/service/transfer/v1/download/<token>`).
  const SINGLE_USE_RE = /\/v1\/download\/[A-Za-z0-9_-]{16,}/;
  let enabled = false;

  window.addEventListener("message", (ev) => {
    if (ev.source !== window || !ev.data || !ev.data.__arteryConfig) return;
    enabled = !!ev.data.interceptDownloads;
  });

  const desc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src");
  if (!desc || !desc.set || !desc.get) return;

  function maybeHandoff(value) {
    const url = String(value);
    if (!enabled || !/^https?:\/\//i.test(url) || !SINGLE_USE_RE.test(url)) return false;
    window.postMessage({ __arteryHandoff: true, url }, "*");
    return true;
  }

  Object.defineProperty(HTMLIFrameElement.prototype, "src", {
    configurable: true,
    enumerable: desc.enumerable,
    get() {
      return desc.get.call(this);
    },
    set(value) {
      if (maybeHandoff(value)) return;
      desc.set.call(this, value);
    },
  });

  const origSetAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (this instanceof HTMLIFrameElement && String(name).toLowerCase() === "src" && maybeHandoff(value)) {
      return;
    }
    return origSetAttribute.call(this, name, value);
  };
})();
