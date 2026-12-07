/**
 * Loads SheetJS (utils/xlsx.full.min.js, ~900 KB) off the page's loading path.
 *
 * As a plain <script> in <head> it was evaluated before anything else on the page could run
 * (~80-150ms of main-thread work on each load), although it is only used once somebody picks a
 * file or downloads a template. Now:
 *   - it is fetched once the page has settled (idle, after load), so it is normally ready long
 *     before anyone gets to an upload;
 *   - a file picked or dropped before it arrives is held, and handed on to the page's own
 *     handlers as soon as it has loaded, so nothing sees XLSX missing;
 *   - window.loadXLSX() returns a promise of the library, for code that wants to wait for it.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function' || typeof document === 'undefined') return;
  var SRC = 'utils/xlsx.full.min.js';
  var pending = null;

  function loadXLSX() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (pending) return pending;
    pending = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = SRC;
      s.onload = function () { resolve(window.XLSX); };
      s.onerror = function () { pending = null; reject(new Error('The spreadsheet reader could not be loaded. Check the connection and try again.')); };
      document.head.appendChild(s);
    });
    return pending;
  }
  window.loadXLSX = loadXLSX;

  var REPLAY = '__xlsxReplay';
  function replay(target, make) {
    loadXLSX().then(function () { var ev = make(); ev[REPLAY] = true; target.dispatchEvent(ev); })
      .catch(function (err) { if (window.showAlert) window.showAlert(err.message); else alert(err.message); });
  }

  // A file chosen in a picker before the library is here: stop the event, replay it once loaded.
  window.addEventListener('change', function (e) {
    var t = e.target;
    if (window.XLSX || e[REPLAY] || !t || t.type !== 'file') return;
    e.stopImmediatePropagation();
    replay(t, function () { return new Event('change', { bubbles: true }); });
  }, true);

  // A file dropped on a drop zone: the browser empties the drop's file list once the event is
  // over, so copy the files now and replay the drop with the copy.
  window.addEventListener('drop', function (e) {
    if (window.XLSX || e[REPLAY] || !e.dataTransfer || !e.dataTransfer.files.length) return;
    var dt;
    try { dt = new DataTransfer(); for (var i = 0; i < e.dataTransfer.files.length; i++) dt.items.add(e.dataTransfer.files[i]); }
    catch (_) { return; }   // no DataTransfer constructor: let the page handle it as before
    e.preventDefault();
    e.stopImmediatePropagation();
    var t = e.target;
    replay(t, function () { return new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }); });
  }, true);

  function preload() {
    var go = function () { loadXLSX().catch(function () { /* retried on demand */ }); };
    if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 3000 }); else setTimeout(go, 1500);
  }
  if (document.readyState === 'complete') preload(); else window.addEventListener('load', preload);
})();
